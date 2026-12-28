import { FrameWork } from "./frame-work.ts";

/**
 * Auto Scale's governor on WebGPU, over a ladder of rungs (0: the sharpest). It finds the scale that gives the most frames a second and keeps the picture as sharp as that allows:
 * probe the top rung; scan down in coarse strides while each step still buys frames; settle on the sharpest rung that keeps the peak (one rung at a time between the best
 * coarse step and the one above it); hold there on a watermark, the frame rate the settled rung showed. A fall of more than `dropBand` under it, while the GPU is the limit,
 * drops the scale at once, for as long as the fall lasts: when the rate has been back for `RETURN_WINDOWS` it tries the settled rung again, and only a fall that outlasts
 * `SUSTAIN_WINDOWS` makes the lower rung the new watermark. A held rung that leaves the GPU room climbs again (`climb`): the heavy street that lowered it is behind him. A fall the main thread causes (a smaller picture cannot help it) never lowers the scale, and a drop that buys no
 * frames is undone at once. A new match (a scene or course change), or a drop that even the lowest rung cannot bring back above half the watermark, scans again. The rate is
 * the median frame interval of a one-second window (`FrameWork`), none counted for a moment after a step (the upscaler reallocates its targets and starts its history over on
 * one) and none for `WARMUP_MS` after a match begins (loading, shader links and the other Auto knobs settling).
 */
type Phase = "probe" | "scan" | "settle" | "hold" | "climb" | "drop" | "return";

/** Rungs a scan step goes down: coarse, so the peak is found in a few steps. */
const SCAN_STRIDE = 3;
/** A scan step must raise the rate by this share of the peak to be worth going on: under it the display's refresh (or the CPU) is the cap. A drop that gains less is undone. */
const PLATEAU_GAIN = 0.04;
/** A rung holds the peak when its rate is within this share of it. */
const PEAK_MARGIN = 0.05;
/** The fall under the watermark that is a drop: 25 fps (the owner's 20 to 30 at 120 to 240 Hz), or a fifth of the watermark where that is less (12 fps at 60 Hz). */
const DROP_BAND_FPS = 25;
const DROP_BAND_SHARE = 0.2;
/** A rate under this share of the watermark that the lowest rung cannot lift is a collapse (a different scene): scan again. */
const COLLAPSE_SHARE = 0.5;
/** The GPU is the limit when its time (or, with no GPU timer, the wall less the main thread's) is this share of the frame interval. */
const GPU_BOUND = 0.7;
/** Windows back inside the band at a lowered rung before the settled rung is tried again: a crash's burst is over by then. */
const RETURN_WINDOWS = 3;
/** Windows a drop may last (counting its tries of the settled rung) before it is a new scene's cost and its rung becomes the watermark. */
const SUSTAIN_WINDOWS = 10;
/** Windows in a row with room before a sharper rung is tried, doubled (to the most) by each try that lost frames until one holds. */
const CLIMB_WINDOWS = 5;
const MAX_CLIMB_WINDOWS = 80;
/** Ms of frames not counted after a match begins. */
const WARMUP_MS = 6000;

export class ScaleGovernor {
  /** The rung in force. */
  level = 0;
  phase: Phase = "probe";
  /** The frame rate the settled rung showed: what a fall is measured from. */
  watermark = 0;
  private readonly win = new FrameWork("gpu");
  private readonly last: number;
  private readonly rungPixels: number;
  /** The rate each rung showed in this scan (0: not measured). */
  private readonly fpsAt: Float32Array;
  private peak = 0;
  /** While settling: the sharpest rung that has held the peak, and the sharper rung known to fail it. */
  private holding = 0;
  private failedAbove = -1;
  /** While dropped: the settled rung, the rate that began the drop, windows since, and windows in a row back inside the band. */
  private settledLevel = 0;
  private droppedFps = 0;
  private dropWindows = 0;
  private backInside = 0;
  /** While holding: the rung the scan found, windows in a row with room, and how many of them a climb takes. */
  private scannedLevel = 0;
  private roomy = 0;
  private climbAfter = CLIMB_WINDOWS;
  /** While climbing: the rung held before it, and the rate it showed. */
  private climbedFrom = 0;
  private climbFps = 0;
  /** A drop bought nothing: no more drops until the rate is back inside the band. */
  private futile = false;
  private matching = false;

  /** `last`: the ladder's last rung; `rungPixels`: how many times more pixels each rung up draws, to size a drop. */
  constructor(last: number, rungPixels: number) {
    this.last = last;
    this.rungPixels = rungPixels;
    this.fpsAt = new Float32Array(last + 1);
  }

  /** One rendered frame (`DetailGovernor.frame`'s inputs): the rung to switch to, or null. */
  frame(ms: number, workMs: number, renderMs: number, gpuMs: number, matching: boolean): number | null {
    if (!matching) {
      this.matching = false;
      this.win.restart();
      return null;
    }
    if (!this.matching) {
      this.matching = true;
      if (this.rescan(WARMUP_MS)) return this.level;
    }
    return this.win.add(ms, workMs, renderMs, gpuMs) ? this.judge() : null;
  }

  /** Drop the window under way (a lost context's frames that drew nothing). */
  restart(): void {
    this.win.restart();
  }

  private judge(): number | null {
    const fps = 1000 / this.win.wallMedMs;
    const gpuBound = this.win.gpuMs >= 0 ? this.win.gpuMs >= GPU_BOUND * this.win.wallMedMs : this.win.wallMedMs - this.win.workMs >= GPU_BOUND * this.win.wallMedMs;
    if (this.phase === "probe") return this.probed(fps, gpuBound);
    if (this.phase === "scan") return this.scanned(fps);
    if (this.phase === "settle") return this.settled(fps);
    if (this.phase === "climb") return this.climbed(fps);
    if (this.phase === "drop") return this.dropped(fps, gpuBound);
    if (this.phase === "return") return this.returned(fps, gpuBound);
    return this.held(fps, gpuBound);
  }

  private probed(fps: number, gpuBound: boolean): number | null {
    this.peak = this.fpsAt[this.level] = fps;
    this.scannedLevel = this.level;
    if (!gpuBound || this.level >= this.last) return this.hold(fps);
    this.phase = "scan";
    return this.move(this.level + SCAN_STRIDE);
  }

  private scanned(fps: number): number | null {
    this.fpsAt[this.level] = fps;
    const worthIt = fps > this.peak * (1 + PLATEAU_GAIN);
    this.peak = Math.max(this.peak, fps);
    if (worthIt && this.level < this.last) return this.move(this.level + SCAN_STRIDE);
    return this.beginSettle();
  }

  /** The sharpest scanned rung within the margin of the peak is the one to beat; the rungs between it and the failing one above are tried. */
  private beginSettle(): number | null {
    let best = this.level;
    for (let rung = 0; rung <= this.last; rung += SCAN_STRIDE) if (this.fpsAt[rung]! >= this.peak * (1 - PEAK_MARGIN) && rung < best) best = rung;
    this.holding = best;
    this.failedAbove = best - SCAN_STRIDE;
    return this.tryNextSharper();
  }

  private settled(fps: number): number | null {
    this.fpsAt[this.level] = fps;
    if (fps >= this.peak * (1 - PEAK_MARGIN)) this.holding = this.level;
    else this.failedAbove = this.level;
    return this.tryNextSharper();
  }

  private tryNextSharper(): number | null {
    if (this.holding - 1 > this.failedAbove && this.holding > 0) {
      this.phase = "settle";
      return this.move(this.holding - 1);
    }
    this.hold(this.fpsAt[this.holding]!);
    this.scannedLevel = this.holding;
    return this.move(this.holding);
  }

  private held(fps: number, gpuBound: boolean): number | null {
    if (fps >= this.watermark - this.dropBand()) {
      this.futile = false;
      return this.climb(fps, this.hasRoom(gpuBound));
    }
    this.roomy = 0;
    if (!gpuBound || this.futile) return null;
    this.phase = "drop";
    this.settledLevel = this.level;
    this.droppedFps = fps;
    this.dropWindows = this.backInside = 0;
    return this.lowerFor(fps);
  }

  /** Whether the GPU could draw one rung more: by its timer, the rung's cost still fits the frame interval. With no timer an idle GPU looks like a full one (both wait for the display): then only up to the rung the scan found. */
  private hasRoom(gpuBound: boolean): boolean {
    const { gpuMs, wallMedMs } = this.win;
    if (this.level === 0) return false;
    return gpuMs >= 0 ? gpuMs * this.rungPixels <= wallMedMs : !gpuBound || this.level > this.scannedLevel;
  }

  /** The rate holds: after `climbAfter` windows in a row with room it tries a sharper rung, the first time as many up as leave the GPU short of full. */
  private climb(fps: number, room: boolean): number | null {
    const { gpuMs, wallMedMs } = this.win;
    this.roomy = room ? this.roomy + 1 : 0;
    if (this.roomy < this.climbAfter) return null;
    this.phase = "climb";
    this.climbedFrom = this.level;
    this.climbFps = fps;
    // After a try that lost frames the GPU's time has shown to say too little: one rung then.
    const sized = gpuMs > 0 && this.climbAfter === CLIMB_WINDOWS ? Math.floor(Math.log((GPU_BOUND * wallMedMs) / gpuMs) / Math.log(this.rungPixels)) : 1;
    return this.move(this.level - Math.max(1, sized));
  }

  /** The sharper rung stays if the rate does; otherwise back, and the next try waits twice as long. */
  private climbed(fps: number): number | null {
    if (fps >= this.climbFps * (1 - PEAK_MARGIN)) {
      this.climbAfter = CLIMB_WINDOWS;
      return this.hold(Math.max(this.watermark, fps));
    }
    this.climbAfter = Math.min(MAX_CLIMB_WINDOWS, 2 * this.climbAfter);
    this.hold(this.watermark);
    return this.move(this.climbedFrom);
  }

  private dropped(fps: number, gpuBound: boolean): number | null {
    this.dropWindows++;
    const inBand = fps >= this.watermark - this.dropBand();
    // A rate back inside the band is the burst ending (the lowered rung leaves the GPU idle on vsync): it counts toward the return, it is not the main thread's.
    if ((!gpuBound && !inBand) || (this.dropWindows === 1 && fps < this.droppedFps * (1 + PLATEAU_GAIN))) return this.giveUp();
    if (inBand) {
      if (this.dropWindows >= SUSTAIN_WINDOWS) return this.hold(fps);
      if (++this.backInside < RETURN_WINDOWS) return null;
      this.phase = "return";
      return this.move(this.settledLevel);
    }
    this.backInside = 0;
    if (this.level < this.last) return this.lowerFor(fps);
    return fps < COLLAPSE_SHARE * this.watermark && this.rescan() ? this.level : this.hold(fps);
  }

  /** The settled rung is back: inside the band the burst is over; otherwise the lower rung again (a sustained load is told by `dropWindows`). */
  private returned(fps: number, gpuBound: boolean): number | null {
    this.dropWindows++;
    if (fps >= this.watermark - this.dropBand()) {
      this.futile = false;
      return this.hold(this.watermark);
    }
    if (!gpuBound) return this.giveUp();
    this.phase = "drop";
    this.backInside = 0;
    return this.lowerFor(fps);
  }

  /** The drop bought nothing, or the main thread is the limit: back to the settled rung, and no more drops until the rate recovers. */
  private giveUp(): number | null {
    this.futile = true;
    this.hold(this.watermark);
    return this.move(this.settledLevel);
  }

  /** As many rungs down as the frame time must fall to bring the rate back to the watermark (one at least). */
  private lowerFor(fps: number): number | null {
    return this.move(this.level + Math.max(1, Math.round(Math.log(this.watermark / fps) / Math.log(this.rungPixels))));
  }

  private hold(watermark: number): null {
    this.phase = "hold";
    this.roomy = 0;
    this.watermark = watermark;
    return null;
  }

  private dropBand(): number {
    return Math.min(DROP_BAND_FPS, DROP_BAND_SHARE * this.watermark);
  }

  /** Back to the top rung and a fresh probe after `settleMs` of frames not counted: true when that moved the scale. */
  private rescan(settleMs?: number): boolean {
    this.phase = "probe";
    this.climbAfter = CLIMB_WINDOWS;
    this.peak = 0;
    this.futile = false;
    this.fpsAt.fill(0);
    this.win.restart(settleMs);
    const moved = this.level !== 0;
    this.level = 0;
    return moved;
  }

  /** To rung `to` (null when it is the rung in force, which keeps the window going), the next windows not counted for a moment. */
  private move(to: number): number | null {
    const rung = Math.min(this.last, Math.max(0, to));
    if (rung === this.level) return null;
    this.level = rung;
    this.win.restart();
    return rung;
  }
}
