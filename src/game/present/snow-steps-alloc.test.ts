import { describe, expect, it } from "vitest";
import { SPECIES } from "../ai/civilians/civilian-constants.ts";
import { LOOK, STRIDE_RADIANS_PER_METRE } from "../ai/civilians/civilian-crowd-constants.ts";
import { createCrowdPoses } from "../ai/civilians/crowd-poses.ts";
import { FRAME_HZ } from "../kernel/constants.ts";
import { allocatedBytes, COMPILE_WAIT_S, untilQuiet } from "../kernel/alloc-sample.test-util.ts";
import { MATERIAL_SNOW } from "../vehicle/material-class.ts";
import { FLAT_GROUND, setGround } from "../world/ground.ts";
import { CrowdSteps, DRAWN, DRAWN_AT, POSTURE } from "./snow-steps.ts";

const PEOPLE = 60;
const DOGS = 20;
/** Frames before the first read: past most of V8's tier-up. */
const WARM_FRAMES = 6000;
const WINDOW_FRAMES = 3000;
const BOUND_B = 8;
const PACE = 1.4;

const poses = createCrowdPoses(PEOPLE + DOGS);
for (let dog = 0; dog < DOGS; dog++) poses.look[dog] = (SPECIES.dog << LOOK.speciesShift) >>> 0;
let prints = 0;
const steps = new CrowdSteps(PEOPLE + DOGS, { print: () => void prints++ });
let frameAt = 0;

/** One frame: everybody walks on in lying snow. */
function frame(): void {
  frameAt++;
  if (!steps.begin()) return;
  for (let row = 0; row < PEOPLE + DOGS; row++) {
    const z = (frameAt * PACE) / FRAME_HZ + row * 0.13;
    DRAWN[DRAWN_AT.x] = row;
    DRAWN[DRAWN_AT.z] = z;
    DRAWN[DRAWN_AT.yaw] = 0;
    DRAWN[DRAWN_AT.stride] = z * STRIDE_RADIANS_PER_METRE;
    DRAWN[DRAWN_AT.speed] = PACE;
    if (row < DOGS) steps.animal(poses, row, 0, POSTURE.stands);
    else steps.person(poses, row);
  }
}

function windowPerFrame(): number {
  return (
    allocatedBytes(() => {
      for (let f = 0; f < WINDOW_FRAMES; f++) frame();
    }) / WINDOW_FRAMES
  );
}

describe("given sixty people and twenty dogs without bodies walking through snow", () => {
  // mutation: replace `TOLD[STRIDES]!` by an argument of `comesDown` in src/game/present/snow-steps.ts (its three lines): about 100 bytes a frame
  it(`when a window of frames is trodden, then their feet allocate no more than ${BOUND_B} bytes a frame`, () => {
    setGround(FLAT_GROUND);
    MATERIAL_SNOW.value = 1;
    for (let f = 0; f < WARM_FRAMES; f++) frame();
    const perFrame = untilQuiet(windowPerFrame, BOUND_B);
    MATERIAL_SNOW.value = 0;
    if (process.env.ALLOC_PRINT) console.log(`snow-steps-alloc: ${perFrame.toFixed(2)} B/frame`);
    expect(prints, "control: prints laid").toBeGreaterThan(1000);
    expect(perFrame, `${perFrame.toFixed(1)} B a frame > ${BOUND_B} in every window for ${COMPILE_WAIT_S} s: the feet allocate`).toBeLessThanOrEqual(BOUND_B);
  });
});
