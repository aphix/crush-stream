import { describe, expect, it } from "vitest";
import * as THREE from "three";
import { ACTIVITY } from "../ai/civilians/civilian-activity.ts";
import { createCrowdPoses } from "../ai/civilians/crowd-poses.ts";
import { newCast } from "../ai/civilians/society-scenes.test-util.ts";
import { FRAME_HZ } from "../kernel/constants.ts";
import { hypot2 } from "../kernel/physics-core.js";
import { CHANNELS } from "./civilian-anim-channels.ts";
import { PoseSmoothing } from "./civilian-anim-smoothing.ts";
import { STANDING } from "./civilian-anim.test-util.ts";
import { LifeArt } from "./life-art.ts";
import { STRETCHER_STANDS } from "./stretcher-art.ts";

const FRAME = 1 / FRAME_HZ;
const HIGH = 0.96;
const HER = 1;

/** Three people of whom the second is carried, her back `HIGH` over the street, her feet toward +x. */
function carried() {
  const { state, tick } = newCast(12);
  const art = new LifeArt(3, []);
  const poses = createCrowdPoses(3);
  poses.shown.fill(1);
  poses.lying[HER] = 1;
  poses.activity[HER] = ACTIVITY.asleep;
  poses.surfaceY[HER] = HIGH;
  poses.yaw[HER] = Math.PI / 2;
  const { mesh } = art.stretchers;
  /** A frame of it; how many stretchers are drawn. */
  const draw = (held: Uint8Array | null = null): number => {
    art.update(poses, held, state, tick, 0, 0, FRAME);
    return mesh.visible ? mesh.count : 0;
  };
  return { poses, mesh, draw };
}

describe("given somebody the ambulance's two carry", () => {
  // mutation: sed -i 's/^    matrix\[at + 13\] = FEET_Y + poses.surfaceY\[civilian\]!;/    matrix[at + 13] = FEET_Y;/' src/game/present/stretcher-art.ts
  it("when she is drawn, then one stretcher is under her: level, its mattress at her back, its wheels under it, longer the way she lies", () => {
    const { mesh, draw } = carried();
    expect(draw(), "stretchers").toBe(1);
    const matrix = new THREE.Matrix4();
    mesh.getMatrixAt(0, matrix);
    mesh.geometry.computeBoundingBox();
    const size = mesh.geometry.boundingBox!.clone().applyMatrix4(matrix);
    expect(new THREE.Vector3().setFromMatrixPosition(matrix).y, "its mattress's top (m)").toBeCloseTo(HIGH, 5);
    expect(size.min.y, "its wheels (m)").toBeCloseTo(HIGH - STRETCHER_STANDS, 2);
    expect(size.max.x - size.min.x, "along her (m)").toBeGreaterThan(1.7);
    expect(size.max.z - size.min.z, "across her (m)").toBeLessThan(0.75);
  });

  // mutation: sed -i 's/ || poses.activity\[civilian\] !== ACTIVITY.asleep || poses.shown/ || poses.shown/' src/game/present/stretcher-art.ts
  // mutation: sed -i 's/^      if (lying\[civilian\] === 0 || /      if (/' src/game/present/stretcher-art.ts
  // mutation: sed -i 's/^    this.mesh.visible = drawn > 0;/    this.mesh.visible = true;/' src/game/present/stretcher-art.ts
  it("when she lies in the street, sleeps at home, has a body on a cable or is in the ambulance, then no stretcher is drawn, nor any mesh for one", () => {
    const { poses, mesh, draw } = carried();
    expect(draw(), "control: carried").toBe(1);
    poses.activity[HER] = ACTIVITY.none;
    expect(draw(), "in the street").toBe(0);
    poses.activity[HER] = ACTIVITY.asleep;
    poses.lying[HER] = 0;
    expect(draw(), "in her bed").toBe(0);
    poses.lying[HER] = 1;
    expect(draw(Uint8Array.of(0, 1, 0)), "on a cable").toBe(0);
    poses.shown[HER] = 0;
    expect(draw(), "gone in").toBe(0);
    expect(mesh.visible, "a draw call").toBe(false);
  });

  // mutation: sed -i 's/^    const share = isPut ? 1 : 1 - Math.exp(-wallDt \/ POS_TAU);/    const share = 1;/' src/game/present/stretcher-art.ts
  it("when they carry her down the street and round a corner, then it stays within 3 cm of where her body is drawn", () => {
    const { poses, mesh, draw } = carried();
    const smoothing = new PoseSmoothing(1);
    const channels = new Float64Array(CHANNELS);
    const matrix = new THREE.Matrix4();
    let off = 0;
    let lag = 0;
    for (let frame = 0; frame < 4 * FRAME_HZ; frame++) {
      const turned = Math.max(0, Math.min(Math.PI / 2, frame * FRAME - 2));
      poses.x[HER] = poses.x[HER]! - Math.cos(turned) * 1.6 * FRAME;
      poses.z[HER] = poses.z[HER]! + Math.sin(turned) * 1.6 * FRAME;
      poses.yaw[HER] = Math.PI / 2 + turned;
      draw();
      mesh.getMatrixAt(0, matrix);
      const body = { ...STANDING, x: poses.x[HER]!, z: poses.z[HER]!, yaw: poses.yaw[HER]! };
      smoothing.begin(frame + 1, FRAME);
      smoothing.walk(0, body);
      smoothing.apply(0, ACTIVITY.asleep, 0, channels);
      off = Math.max(off, hypot2(matrix.elements[12]! - body.x, matrix.elements[14]! - body.z));
      lag = Math.max(lag, hypot2(poses.x[HER]! - body.x, poses.z[HER]! - body.z));
    }
    expect(lag, "control: how far her drawn body is behind her row (m)").toBeGreaterThan(0.2);
    expect(off, "the stretcher off her body (m)").toBeLessThan(0.03);
  });
});
