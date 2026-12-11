import { describe, expect, it } from "vitest";
import { ScaleGovernor } from "./scale-governor.ts";

const LAST = 30;
/** Pixels each rung up draws, as `PlayerQuality`'s ladder has it (1.08 a side). */
const RUNG_PIXELS = 1.08 ** 2;
const MAIN_THREAD_MS = 3;

interface Frame {
  wall: number;
  work: number;
  gpu: number;
}

/** What a frame is at a rung, `second` seconds into the run. */
type Model = (level: number, second: number) => Frame;

/** A GPU-bound match on a `hz` display: the GPU takes `topGpuMs` at rung 0 and its fill cost falls by `RUNG_PIXELS` a rung; the frame waits for the slower of vsync, GPU and main thread. */
function gpuBound(topGpuMs: number, hz = 60): Model {
  return (level) => {
    const gpu = topGpuMs / RUNG_PIXELS ** level;
    return { wall: Math.max(1000 / hz, gpu, MAIN_THREAD_MS), work: MAIN_THREAD_MS, gpu };
  };
}

/** `during` for the first `seconds` of a run, then `after`. */
function burst(seconds: number, during: Model, after: Model): Model {
  return (level, second) => (second < seconds ? during : after)(level, second);
}

/** Feeds `seconds` of frames from `model` (a GPU timer's reading with them; none when `timer` is false); every rung the governor moved to, as [second, rung]. */
function drive(gov: ScaleGovernor, seconds: number, model: Model, matching = true, timer = true): [number, number][] {
  const moves: [number, number][] = [];
  for (let t = 0; t < seconds * 1000; ) {
    const frame = model(gov.level, t / 1000);
    t += frame.wall;
    const to = gov.frame(frame.wall, frame.work, frame.work, timer ? frame.gpu : -1, matching);
    if (to !== null) moves.push([t / 1000, to]);
  }
  return moves;
}

const rungs = (moves: [number, number][]): string => moves.map((move) => move[1]).join(",");

/** A governor that has scanned and settled on a 60 Hz display whose GPU takes 36 ms at the top (it holds rung 5 at 60 fps). */
function settled(): ScaleGovernor {
  const gov = new ScaleGovernor(LAST, RUNG_PIXELS);
  drive(gov, 60, gpuBound(36));
  return gov;
}

describe("given a GPU-bound match on a 60 Hz display (40 ms a frame at the top rung)", () => {
  // mutation: sed -i 's/^const PLATEAU_GAIN = 0.04;/const PLATEAU_GAIN = -1;/' src/game/present/scale-governor.ts
  it("when Auto scans, then it steps down three rungs at a time while frames come faster, stops once a step buys none (60 fps is the display's), and settles back on the sharpest rung that keeps 60", () => {
    const gov = new ScaleGovernor(LAST, RUNG_PIXELS);
    expect(rungs(drive(gov, 60, gpuBound(40))), "rungs moved to").toBe("3,6,9,5,6");
    expect(`${gov.level} ${gov.phase} ${Math.round(gov.watermark)}`).toBe("6 hold 60");
  });

  // mutation: sed -i 's/^const PEAK_MARGIN = 0.05;/const PEAK_MARGIN = 0.9;/' src/game/present/scale-governor.ts
  it("when the GPU takes 36 ms at the top, then settling tries the rung sharper than the coarse step found and keeps it, and stops where the next fails", () => {
    const gov = new ScaleGovernor(LAST, RUNG_PIXELS);
    expect(rungs(drive(gov, 60, gpuBound(36))), "rungs moved to").toBe("3,6,9,5,4,5");
    expect(`${gov.level} ${gov.phase} ${Math.round(gov.watermark)}`).toBe("5 hold 60");
  });

  it("when the GPU takes 15 ms at the top (the display's 60 is already reached), then the first step buys nothing and it goes back to the top and holds", () => {
    const gov = new ScaleGovernor(LAST, RUNG_PIXELS);
    expect(rungs(drive(gov, 30, gpuBound(15))), "rungs moved to").toBe("3,0");
    expect(`${gov.level} ${gov.phase} ${Math.round(gov.watermark)}`).toBe("0 hold 60");
  });

  it("when the display is 144 Hz and the GPU takes 12 ms at the top, then the scan goes on while frames come faster, past 60", () => {
    const gov = new ScaleGovernor(LAST, RUNG_PIXELS);
    drive(gov, 60, gpuBound(12, 144));
    expect(gov.level, "scanned down").toBeGreaterThan(0);
    expect(gov.watermark, "the watermark is the peak it found (fps)").toBeGreaterThan(100);
  });

  // mutation: sed -i 's/^const WARMUP_MS = 6000;/const WARMUP_MS = 0;/' src/game/present/scale-governor.ts
  it("when a match begins, then none of its first 6 s count: the scan's first step comes after them", () => {
    const gov = new ScaleGovernor(LAST, RUNG_PIXELS);
    expect(drive(gov, 6.5, gpuBound(40)).length, "moves in the first 6.5 s").toBe(0);
    expect(drive(gov, 10, gpuBound(40))[0]![1], "then the scan starts").toBe(3);
  });
});

describe("given Auto holding on a watermark of 60", () => {
  // mutation: sed -i 's/^const DROP_BAND_SHARE = 0.2;/const DROP_BAND_SHARE = 0.01;/' src/game/present/scale-governor.ts
  it("when the rate dips to 52 for 20 s (inside the 12 fps band), then it changes nothing", () => {
    const gov = settled();
    const dip = { wall: 1000 / 52, work: MAIN_THREAD_MS, gpu: 18.3 };
    expect(drive(gov, 20, () => dip).length).toBe(0);
    expect(`${gov.phase} ${Math.round(gov.watermark)}`).toBe("hold 60");
  });

  // mutation: sed -i 's/^const SUSTAIN_WINDOWS = 10;/const SUSTAIN_WINDOWS = 1e9;/' src/game/present/scale-governor.ts
  it("when the scene gets heavier for good (36 fps at the rung held), then it lowers the scale, finds the rate back inside the band, and after a few tries of the settled rung makes the lower rung the new watermark", () => {
    const gov = settled();
    const held = gov.level;
    const moves = drive(gov, 60, gpuBound(60));
    expect(gov.level, "lowered").toBeGreaterThan(held);
    expect(gov.phase, "holding again").toBe("hold");
    expect(gov.watermark, "the new watermark (fps)").toBeGreaterThan(48);
    expect(gov.watermark, "is under the old").toBeLessThan(60);
    expect(moves.at(-1)![0], "settled well inside the run (s)").toBeLessThan(40);
  });

  // mutation: sed -i 's/^const RETURN_WINDOWS = 3;/const RETURN_WINDOWS = 1e9;/' src/game/present/scale-governor.ts
  it("when a GPU-bound burst of 4 s passes (36 fps, then 60 again), then the scale drops at once, comes back to the settled rung, and the watermark has not moved", () => {
    const gov = settled();
    const before = gov.watermark;
    const moves = drive(gov, 30, burst(4, gpuBound(60), gpuBound(36)));
    expect(rungs(moves), "rungs moved to").toBe("8,5");
    expect(moves[0]![0], "the drop comes within two windows (s)").toBeLessThan(2.5);
    expect(`${gov.level} ${gov.phase} ${gov.watermark === before}`).toBe("5 hold true");
  });

  // mutation: sed -i 's/    if (!gpuBound || this.futile) return null;/    if (this.futile) return null;/' src/game/present/scale-governor.ts
  it("when a burst the main thread causes passes (25 to 33 fps with the GPU idle), then the scale does not move at all", () => {
    const gov = settled();
    const before = gov.watermark;
    const cpuBurst: Model = () => ({ wall: 30, work: 28, gpu: 4 });
    expect(drive(gov, 30, burst(4, cpuBurst, gpuBound(36))).length, "moves").toBe(0);
    expect(`${gov.level} ${gov.watermark === before}`).toBe("5 true");
  });

  // mutation: sed -i 's/(this.dropWindows === 1 \&\& fps < this.droppedFps \* (1 + PLATEAU_GAIN))/false/' src/game/present/scale-governor.ts
  it("when a burst loads the GPU time but a smaller picture does not lift the rate (28 ms of GPU at any rung), then the drop is undone after one window and not tried again for 15 s", () => {
    const gov = settled();
    const before = gov.watermark;
    const stuck: Model = () => ({ wall: 30, work: MAIN_THREAD_MS, gpu: 28 });
    const moves = drive(gov, 30, burst(15, stuck, gpuBound(36)));
    expect(rungs(moves), "rungs moved to").toBe("9,5");
    expect(`${gov.level} ${gov.watermark === before}`).toBe("5 true");
  });

  // mutation: sed -i 's/^const COLLAPSE_SHARE = 0.5;/const COLLAPSE_SHARE = 0;/' src/game/present/scale-governor.ts
  it("when the rate collapses to under half and even the lowest rung cannot lift it, then it goes back to the top rung and scans again", () => {
    const gov = settled();
    expect(rungs(drive(gov, 20, gpuBound(5000))).startsWith("30,0"), "lowest rung, then the top").toBe(true);
    expect(gov.phase, "scanning again").not.toBe("hold");
  });

  // mutation: sed -i '/^      if (this.rescan(WARMUP_MS)) return this.level;/d' src/game/present/scale-governor.ts
  it("when a new match begins (the frames stop counting, then count again), then it goes back to the top rung to scan the new scene", () => {
    const gov = settled();
    expect(gov.frame(16.7, MAIN_THREAD_MS, MAIN_THREAD_MS, 12, false), "outside a match").toBeNull();
    expect(gov.frame(16.7, MAIN_THREAD_MS, MAIN_THREAD_MS, 12, true), "the match's first frame").toBe(0);
    expect(rungs(drive(gov, 40, gpuBound(36))), "the scan runs again").toMatch(/^3,6,9/);
  });
});

describe("given a match the main thread is the limit of (22 ms of work, a 3 ms GPU)", () => {
  const cpuBound: Frame = { wall: 25, work: 22, gpu: 3 };

  // mutation: sed -i 's/    if (!gpuBound || this.level >= this.last) return this.hold(fps);/    if (this.level >= this.last) return this.hold(fps);/' src/game/present/scale-governor.ts
  it("when Auto starts, with a GPU timer or without, then it never scans down: it holds the top rung", () => {
    for (const timer of [true, false]) {
      const gov = new ScaleGovernor(LAST, RUNG_PIXELS);
      expect(drive(gov, 60, () => cpuBound, true, timer).length, `timer ${timer}`).toBe(0);
      expect(`${gov.level} ${gov.phase}`).toBe("0 hold");
    }
  });

  it("when it has settled and the main thread then falls to 25 fps for good, then it neither lowers the scale nor scans again", () => {
    const gov = settled();
    expect(drive(gov, 30, () => ({ wall: 40, work: 38, gpu: 5 })).length, "moves").toBe(0);
    expect(gov.level).toBe(5);
  });
});
