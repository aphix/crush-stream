import * as THREE from "three";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { hypot2 } from "../kernel/physics-core.js";
import { FRAME, OnFootRig } from "./engine-onfoot.test-util.ts";

/** How far (m) from his parked car he stands: near enough that the wet street round him still mirrors what was drawn from the car. */
const AWAY_M = 12;

let rig: OnFootRig;

/** Where the street that wet ground and paint mirror is drawn from in the next frame. */
function mirroredFrom(): THREE.Vector3 {
  const at = new THREE.Vector3(Number.NaN, Number.NaN, Number.NaN);
  Reflect.set(rig.engine, "webgpu", {
    mirror: { aim: (_course: unknown, from: THREE.Vector3 | null) => from !== null && at.copy(from) },
    trail: { frame() {} },
  });
  try {
    rig.run(FRAME);
  } finally {
    Reflect.set(rig.engine, "webgpu", null);
  }
  return at;
}

beforeAll(async () => {
  rig = await OnFootRig.boot("#scene=openworld&seed=5");
});
afterAll(() => rig.dispose());

describe("given a player in the open world whose wet street mirrors the houses", () => {
  it("when he drives, then the houses round his car are mirrored; when he gets out and stands 12 m from it, then those round him are, from the ground he stands on", () => {
    const car = rig.cars()[0]!.group.position;
    const driving = mirroredFrom();
    expect(hypot2(driving.x - car.x, driving.z - car.z), "at the wheel: metres from his car").toBeLessThan(0.5);
    rig.getOut();
    const { x, z } = rig.torso();
    rig.standAt(x + AWAY_M, z, 0);
    const him = rig.torso();
    const walking = mirroredFrom();
    expect(hypot2(him.x - car.x, him.z - car.z), "control: he stands off from his car (m)").toBeGreaterThan(AWAY_M / 2);
    expect(hypot2(walking.x - him.x, walking.z - him.z), "on foot: metres from him").toBeLessThan(0.5);
    expect(him.y - walking.y, "his torso over the mirrored street's ground (m)").toBeGreaterThan(0.6);
  });
});
