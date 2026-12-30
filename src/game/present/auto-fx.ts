// Automatic FX tier (docs/HIGHLIGHTS.md "FX tier"), decided by how full the frame's RENDER is, not by the frame rate or the sim
// (`present/frame-work.ts`): a quick check after boot lifts a device with a hardware GPU and render time to spare to "high"; three
// windows too full step it down high → low → minimal; a run of windows with room climbs back one tier (never into "ultra": that
// one is the user's pick, on every device class); a match keeps the tier and is not judged until 3 s after green. A
// manual pick turns it off. Whether the device may host a public match is judged on the main thread's total, sim included.
import type { FxTier } from "./engine-post.ts";
import { deviceHint } from "./gpu-adapter.ts";
import { CLIMB_OVERHEAD, climbFits, FRAME_BUDGET_MS, FrameWork, type Judge } from "./frame-work.ts";

const SOFTWARE_GPU = /swiftshader|llvmpipe|softpipe|basic render/i;

/**
 * What the device is, from the signals the browser gives: `software` (no GPU named, or a software rasterizer: Auto stays on
 * minimal), `mobile` (a coarse primary pointer, or the user agent says mobile: Auto judges its render, it never hosts a match,
 * and its memory-heavy tier items are capped, `RIVAL_SPRAY_MAX_SCALE`), else `desktop`. The one place the class is decided.
 */
export type DeviceClass = "desktop" | "mobile" | "software";

export function deviceClass(renderer: string | null, pointerFine: boolean, uaMobile: boolean): DeviceClass {
  if (renderer === null || SOFTWARE_GPU.test(renderer)) return "software";
  return pointerFine && !uaMobile ? "desktop" : "mobile";
}

/** This page's class, drawn by the GPU `renderer`. */
export function pageDeviceClass(renderer: string | null): DeviceClass {
  return deviceClass(renderer, window.matchMedia("(pointer: fine)").matches, deviceHint("mobile") === true);
}

/** What `gl.RENDERER` says when the browser withholds the GPU (Chrome, a fingerprint-resistant Firefox). */
const MASKED_RENDERER = /^(webkit webgl|mozilla|)$/i;

/**
 * The GPU's name, or null when the browser gives none. `gl.RENDERER` is the real name in Firefox, which deprecates
 * `WEBGL_debug_renderer_info` (a console warning on the lookup), so the extension is asked only where `RENDERER` is masked.
 */
export function gpuRenderer(gl: WebGLRenderingContext | WebGL2RenderingContext): string | null {
  const plain = String(gl.getParameter(gl.RENDERER));
  if (!MASKED_RENDERER.test(plain)) return plain;
  const info = gl.getExtension("WEBGL_debug_renderer_info");
  return info ? String(gl.getParameter(info.UNMASKED_RENDERER_WEBGL)) : null;
}

/** A tier holds while its windows can hold this wall rate where no GPU reading exists: the owner's 60 fps less 10. */
const DROP_FPS = 50;
/** Windows with room in a row that climb one tier. */
const UP_STREAK = 8;
/** Windows too full in a row that step one tier down: the recorded race-start burst runs two windows past green + 3 s. */
const MISS_WINDOWS = 3;
/** Windows after a step down before any climb (a reversal inside it is hunting a boundary), and the windows a climb has to survive. */
const REVERSAL_WINDOWS = 20;
/** A climb that is dropped again inside `REVERSAL_WINDOWS` doubles the streak the next climb needs, up to this. */
const MAX_UP_STREAK = 64;
/** A match is judged from this long (s) after its green light (match clock 0): the seconds before are a burst of first-use load. */
const MATCH_SETTLE_S = 3;
/** A fall within this many windows of a climb is that climb's: the climb's cost is read from it. */
const LEARN_WINDOWS = 90;
/** The most a measured climb cost may raise `CLIMB_OVERHEAD` to, and how much of it is forgotten each window (so a spell of heavy content does not bar a climb for the session). */
const MAX_OVERHEAD = 3;
/** A fall teaches the climb's cost only when the tier's own present work (`kernel/tier-work.ts`) was this share of the window's render: other load is not the tier's cost. */
const TIER_SHARE = 0.25;
const OVERHEAD_DECAY = 0.003;
const STEP_DOWN: Partial<Record<FxTier, FxTier>> = { high: "low", low: "minimal" };
/** "ultra" is never among the tiers auto climbs to. */
const STEP_UP: Partial<Record<FxTier, FxTier>> = { minimal: "low", low: "high" };

export class AutoFx {
  /** False for the rest of the session once the user picks a tier (or passes `?fx=`). */
  auto: boolean;
  /** The last finished window's fps (0 before one). */
  fps = 0;
  /** The last finished window's busier side (render main-thread or GPU median) as a share of the render budget (`frame-work.ts`). */
  busy = 0;
  /** The last finished window's render ms and the rest of its main-thread ms (the sim), each as a share of the 60 fps frame budget. */
  renderShare = 0;
  simShare = 0;
  /** The tier auto settled on, where a manual pick's resume returns; null until the load check decides. */
  private ceiling: FxTier | null;
  private readonly capable: boolean;
  /** The same policy fed the same frames but judged on the main thread's total (sim included): its ceiling is `canHost`'s. Null in itself. */
  private readonly host: AutoFx | null;
  private tier: FxTier = "minimal";
  /** The last frame's match state; null forces the next frame to apply the target tier. */
  private match: boolean | null = null;
  private readonly win: FrameWork;
  private slow = 0;
  private upRun = 0;
  /** The busier sides summed over `upRun`'s windows: a climb needs their mean to fit `climbFits`. */
  private upBusy = 0;
  private upNeed = UP_STREAK;
  /** Finished windows so far, and the counts at the last step down and the last climb (-1000: never). */
  private windows = 0;
  private downAt = -1000;
  private climbedAt = -1000;
  /** The busier side's mean over the windows before the last climb, and the factor a climb must now clear: `CLIMB_OVERHEAD`, or what the last fall after a climb showed that tier costs over the one below it. */
  private climbBusy = 0;
  /** The window count at the last lift (the load check's or a climb): `LEARN_WINDOWS` counts from it. */
  private liftedAt = -1000;
  private overhead = CLIMB_OVERHEAD;

  /**
   * `capable`: the load check runs (not a software GPU). `hostable`: may host a public match (a desktop; a phone never does).
   * `judge` is the basis the tiers are judged on; only the policy's own host copy passes "work".
   */
  constructor(capable: boolean, auto: boolean, hostable = capable, judge: Judge = "render") {
    this.auto = auto;
    this.capable = capable;
    this.ceiling = capable ? null : "minimal";
    this.win = new FrameWork(judge);
    this.host = judge === "render" ? new AutoFx(hostable, auto, hostable, "work") : null;
  }

  /**
   * Fit to host a public match for others (docs/MULTIPLAYER.md "Matchmaking"): the highest tier this session held on the main
   * thread's TOTAL (sim included: a phone whose render has room still has no room to host) is "high" or "low", or the load
   * check has not yet judged a hostable desktop. A phone, a software GPU, and a desktop that measured or fell to minimal are
   * not: they search longer and host a smaller field.
   */
  canHost(): boolean {
    return (this.host ?? this).ceiling !== "minimal";
  }

  /**
   * Every rendered frame after boot: its wall interval (ms), the main thread's ms for the last frame, the draw submit's ms inside
   * it, the newest GPU ms (-1: no timer or no reading yet); returns the tier to switch to, or null. `matchTime` is the race's or
   * derby's clock (s, negative before green, 0 at green), null outside a match.
   */
  frame(ms: number, workMs: number, renderMs: number, gpuMs: number, matchTime: number | null, tierMs = 0): FxTier | null {
    if (!this.auto) return null;
    this.host?.frame(ms, workMs, renderMs, gpuMs, matchTime, tierMs);
    const match = matchTime !== null;
    if (match !== this.match) {
      this.match = match;
      return this.switch(this.ceiling ?? "minimal");
    }
    if (match && matchTime < MATCH_SETTLE_S) {
      this.win.restart(0);
      return null;
    }
    if (!this.capable || !this.win.add(ms, workMs, renderMs, gpuMs, tierMs)) return null;
    return this.verdict();
  }

  /** The load check and every later window: step down when too full, climb when there is room. */
  private verdict(): FxTier | null {
    const w = this.win;
    this.record();
    this.windows++;
    this.overhead = Math.max(CLIMB_OVERHEAD, this.overhead - OVERHEAD_DECAY);
    const roomy = w.roomy();
    if (this.ceiling === null) {
      // A load burst is not the device: minimal is decided only by `MISS_WINDOWS` windows without room in a row. The tier policy
      // lifts only with the climb overhead to spare (an unfit window counts as one without room); its host judge (`host` null in
      // itself) reads plain room.
      const lift = roomy && (this.host === null || climbFits(w.busy));
      if (!lift && ++this.slow < MISS_WINDOWS) return null;
      this.ceiling = lift ? "high" : "minimal";
      if (lift) {
        this.climbBusy = w.busy;
        this.liftedAt = this.windows;
      }
      return this.switch(this.ceiling);
    }
    if (w.slow(DROP_FPS)) {
      this.upRun = this.upBusy = 0;
      const down = STEP_DOWN[this.tier];
      if (++this.slow < MISS_WINDOWS || down === undefined) return null;
      if (this.windows - this.climbedAt <= REVERSAL_WINDOWS) this.upNeed = Math.min(MAX_UP_STREAK, this.upNeed * 2);
      // What the tier we climbed to cost over the one below, as the window that fell from it shows: the next climb needs that much room, not the fixed overhead (a crash's dents cost a tier far more than the measured calm).
      if (this.windows - this.liftedAt <= LEARN_WINDOWS && this.climbBusy > 0 && w.tierMs >= TIER_SHARE * w.renderMs) this.overhead = Math.min(MAX_OVERHEAD, Math.max(this.overhead, w.busy / this.climbBusy));
      // One lift is learned from once: a second fall in the same spell is the content's weight, not the tier's.
      this.liftedAt = -1000;
      this.downAt = this.windows;
      this.ceiling = down;
      return this.switch(down);
    }
    this.slow = 0;
    const up = STEP_UP[this.tier];
    if (up === undefined || !roomy) {
      this.upRun = this.upBusy = 0;
      return null;
    }
    this.upBusy += w.busy;
    if (++this.upRun < this.upNeed || this.windows - this.downAt < REVERSAL_WINDOWS || !climbFits(this.upBusy / this.upRun, this.overhead)) return null;
    this.climbBusy = this.upBusy / this.upRun;
    this.liftedAt = this.windows;
    this.climbedAt = this.windows;
    this.ceiling = up;
    return this.switch(up);
  }

  /** Publishes the window that just finished (the console line and the HUD read it). */
  private record(): void {
    const w = this.win;
    this.fps = w.fps;
    this.busy = w.busy;
    this.renderShare = w.renderMs / FRAME_BUDGET_MS;
    this.simShare = w.simMs / FRAME_BUDGET_MS;
  }

  /** Auto back on from tier `current`; the next frame applies its target. */
  resume(current: FxTier): void {
    this.auto = true;
    this.tier = current;
    this.match = null;
    this.liftedAt = -1000;
    this.host?.resume(current);
  }

  /** Drop the window under way and the streaks it fed (a lost context's frames drew nothing): the next window starts after a settle. */
  restart(): void {
    this.dropWindow();
    this.host?.restart();
  }

  private dropWindow(): void {
    this.win.restart();
    this.slow = 0;
    this.upRun = this.upBusy = 0;
  }

  private switch(to: FxTier): FxTier | null {
    this.dropWindow();
    if (to === this.tier) return null;
    this.tier = to;
    return to;
  }
}
