import { afterAll, beforeAll, describe, expect, it } from "vitest";
import "../kernel/rapier-node.test-util.ts";
import { allocatedBytes, untilQuiet } from "../kernel/alloc-sample.test-util.ts";
import { FRAME_HZ, QUIET_HZ } from "../kernel/constants.ts";
import type { CrashEngine } from "./engine.ts";
import { bootEngine, stubBrowser } from "./engine-headless.test-util.ts";

const FRAME = 1 / FRAME_HZ;
/** Frames the springs move as the pacer's slices do (every third) before they are read as a reel's (-1). */
const STEPPED_FRAMES = 1000;
const SLICE_S = 1 / QUIET_HZ;
/** Frames run before the first reading: the allocation showed only after tens of thousands of frames. */
const WARM_FRAMES = 40000;
/** Frames of one allocation reading, and what one frame may allocate (B): a boxed double or so. */
const READ_FRAMES = 4000;
const FRAME_BOUND_B = 16;
/** Readings taken and dropped first: the first after the warm-up reads 0 whatever the code does. */
const SETTLING_READS = 3;

let engine: CrashEngine;

// Its own file with the engine's real cars and sink: a stand-in car or sink compiles the wheel loop differently, and did not show the allocation.
beforeAll(async () => {
  stubBrowser();
  engine = await bootEngine({ pacer: true });
  engine.setFxTier("high");
  for (let f = 0; f < 120; f++) engine.advance(FRAME, { frameDt: FRAME });
});
afterAll(() => engine.dispose());

describe("given the feed hearing the engine's real cars frame after frame", () => {
  it("when the springs move on every third frame for 1000 frames and then as a reel does (-1), then a frame allocates nothing", () => {
    const effects = engine["audioEffects"];
    const cars = engine["live"]();
    const wheels = engine["cine"].marks.wheels;
    const sparks = engine["sparks"];
    const bodies = engine["ragdolls"];
    const run = (from: number, to: number): void => {
      for (let at = from; at < to; at++) {
        effects.moved[0] = at >= STEPPED_FRAMES ? -1 : at % 3 === 2 ? SLICE_S : 0;
        effects.frame(FRAME, 0.5 + 0.01 * (at % 9), cars, wheels, sparks, bodies);
      }
    };
    run(0, WARM_FRAMES);
    let call = WARM_FRAMES;
    const read = (): number => {
      const from = call;
      call += READ_FRAMES;
      return allocatedBytes(() => run(from, call), { fn: "frame", file: "engine-audio-effects.ts" }) / READ_FRAMES;
    };
    for (let k = 0; k < SETTLING_READS; k++) read();
    expect(untilQuiet(read, FRAME_BOUND_B), "bytes a frame").toBeLessThanOrEqual(FRAME_BOUND_B);
  });
});
