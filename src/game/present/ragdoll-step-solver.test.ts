import { afterEach, describe, expect, it } from "vitest";
import * as THREE from "three";
import { FRAME_HZ } from "../kernel/constants.ts";
import { driverLook } from "./driver-look.ts";
import type { RagdollSystem } from "./engine-ragdoll.ts";
import { ITERATIONS } from "./ragdoll-pool.ts";
import { flatSystem } from "./ragdoll-throws.test-util.ts";

const FRAME = 1 / FRAME_HZ;
const THROWN_SLOT = 0;

let system: RagdollSystem | null = null;

afterEach(() => {
  system?.dispose();
  system = null;
});

/** A walker standing on flat ground, and a thrown dummy 8 m off, still in the air. */
async function walkerAndThrownDummy(): Promise<RagdollSystem> {
  const sys = await flatSystem();
  system = sys;
  expect(sys.startWalker(new THREE.Vector3(0, 0, 0), 0, { cop: false, look: driverLook(0, 0) }), "the walker is placed").toBeGreaterThanOrEqual(0);
  sys["spawn"]({ car: 0, p: new THREE.Vector3(8, 0.5, 0), q: new THREE.Quaternion(), v: new THREE.Vector3(), w: new THREE.Vector3(), age: 0, cop: false, rides: true });
  return sys;
}

describe("given a walker on the ground and a thrown dummy 8 m from him", () => {
  it("when the dummy is in the air, then the world steps on the finer thrown-dummy solver", async () => {
    const sys = await walkerAndThrownDummy();
    sys.update(FRAME, [], true, false, null);
    expect(sys["world"]!.numSolverIterations).toBeGreaterThan(ITERATIONS);
  });

  it("when the dummy lies asleep, then the walker's steps cost no more than with nobody thrown: the ordinary solver", async () => {
    const sys = await walkerAndThrownDummy();
    sys.update(FRAME, [], true, false, null);
    const thrown = sys["dolls"][THROWN_SLOT]!;
    for (const body of thrown.bodies) body.sleep();
    sys.update(FRAME, [], true, false, null);
    expect(thrown.bodies[0]!.isSleeping(), "control: he stayed asleep").toBe(true);
    expect(sys["world"]!.numSolverIterations).toBe(ITERATIONS);
  });

  it("when the dummy lying asleep is woken by the first step of a frame, then the next step of that same frame runs on the finer solver", async () => {
    const sys = await walkerAndThrownDummy();
    sys.update(FRAME, [], true, false, null);
    const thrown = sys["dolls"][THROWN_SLOT]!;
    for (const body of thrown.bodies) body.sleep();
    const world = sys["world"]!;
    const untangle = sys["untangle"];
    const step = untangle.step.bind(untangle);
    const solverAtStep: number[] = [];
    untangle.step = (w) => {
      solverAtStep.push(world.numSolverIterations);
      step(w);
      if (solverAtStep.length === 1) thrown.bodies[0]!.wakeUp();
    };
    sys.update(FRAME, [], true, false, null);
    expect(solverAtStep.length, "control: the frame ran several steps").toBeGreaterThan(2);
    expect(solverAtStep[0], "while he lay asleep: the ordinary solver").toBe(ITERATIONS);
    expect(solverAtStep[1], "the step after he was woken: the finer solver").toBeGreaterThan(ITERATIONS);
  });
});
