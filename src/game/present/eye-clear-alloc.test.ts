import { setFlagsFromString } from "node:v8";
import * as THREE from "three";
import { describe, expect, it } from "vitest";
import { allocatedBytes, untilQuiet } from "../kernel/alloc-sample.test-util.ts";
import { FRAME_HZ } from "../kernel/constants.ts";
import { detCos, detSin } from "../kernel/physics-core.js";
import { FLAT_GROUND } from "../world/ground.ts";
import { EyeClear } from "./eye-clear.ts";
import { occluder, type Sight } from "./spectate-cam.ts";

// Which small calls V8 inlines turns on when its background compiles land, so a loaded machine boxes the doubles an idle one does not: here it inlines none.
setFlagsFromString("--max-inlined-bytecode-size-cumulative=0");

const WARM_FRAMES = 6000;
const WINDOW_FRAMES = 2000;
/** The bar (B a frame): one boxed double a frame is 16. */
const BOUND_B = 8;
const PARKED = 6;
const RING_M = 5;
const BOOM_M = 8;

const parked = Array.from({ length: PARKED }, (_, k) => occluder(RING_M * detCos(k), RING_M * detSin(k), k, 1, 2.3, false, 0, 1.5));
const sight: Sight = { ground: FLAT_GROUND, path: null, wallTop: 0, rim: Infinity, occ: [], cars: parked };
const subject = { x: 0, y: 1, z: 0 };
const eye = new THREE.Vector3();
const clear = new EyeClear();
let frames = 0;
let lifted = 0;

function frame(): void {
  const turn = frames++ * 0.01;
  eye.set(BOOM_M * detSin(turn), 2, BOOM_M * detCos(turn));
  clear.apply(sight, parked, subject, eye, 1 / FRAME_HZ);
  if (eye.y > 2) lifted++;
}

describe("given a chase eye going round a car among six parked ones, on a machine where V8 inlines no call", () => {
  it("when 2000 frames are run, then asking whether a parked car stands on the eye's line allocates nothing", () => {
    for (let f = 0; f < WARM_FRAMES; f++) frame();
    const perFrame = untilQuiet(
      () =>
        allocatedBytes(
          () => {
            for (let f = 0; f < WINDOW_FRAMES; f++) frame();
          },
          { fn: "carReach", file: "eye-clear.ts" },
        ) / WINDOW_FRAMES,
      BOUND_B,
    );
    expect(lifted, "control: frames a parked car lifted the eye").toBeGreaterThan(WINDOW_FRAMES);
    expect(perFrame, "B a frame").toBeLessThanOrEqual(BOUND_B);
  });
});
