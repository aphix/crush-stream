import { afterEach, beforeEach, describe, expect, it } from "vitest";
import * as THREE from "three";
import { ACTIVITY } from "../ai/civilians/civilian-activity.ts";
import { createCrowdPoses } from "../ai/civilians/crowd-poses.ts";
import { newCast } from "../ai/civilians/society-scenes.test-util.ts";
import { FRAME_HZ } from "../kernel/constants.ts";
import { MATERIAL_SNOW } from "../vehicle/material-class.ts";
import { FLAT_GROUND, setGround } from "../world/ground.ts";
import { DrawnFloor } from "./civilian-pose.ts";
import { LifeArt } from "./life-art.ts";
import { SnowPress } from "./snow-press.ts";
import { FOOTPRINT, FP } from "./snow-tracks.ts";

describe("given somebody pushing a baby in a pram down the street", () => {
  const { state, tick } = newCast(12);
  const art = new LifeArt(1, []);
  const poses = createCrowdPoses(1);
  poses.shown[0] = 1;
  poses.activity[0] = ACTIVITY.pushPram;
  /** How many prams are drawn, with the body `held` says she has. */
  const drawn = (held: number): number => {
    art.update(poses, Uint8Array.of(held), state, tick, 0, 5, 1 / FRAME_HZ);
    const prams = art.group.children.find((child): child is THREE.InstancedMesh => child instanceof THREE.InstancedMesh)!;
    return prams.visible ? prams.count : 0;
  };

  // mutation: sed -i 's/ || (held !== null \&\& held\[civilian\] === 1)) return false;/) return false;/' src/game/present/life-art.ts
  it("when a cable has her, or a car has run her down, then no pram is left in the street", () => {
    expect(drawn(0), "control: as she walks").toBe(1);
    expect(drawn(1), "with a cable on her").toBe(0);
    poses.shown[0] = 0;
    expect(drawn(0), "run down").toBe(0);
  });
});

type Print = { x: number; z: number; dirX: number; dirZ: number; wide: number; long: number; deep: number };

/** One pram over a road drawn a little above the ground, in lying snow: what it presses, and where its front wheels have been drawn. */
class SnowyPram {
  readonly prints: Print[] = [];
  readonly wheels: { x: number; z: number }[] = [];
  readonly poses = createCrowdPoses(1);
  readonly press: SnowPress;
  private readonly art = new LifeArt(1, []);
  private readonly cast = newCast(12);

  constructor() {
    setGround(FLAT_GROUND);
    const f = FOOTPRINT;
    this.press = new SnowPress(0, { print: () => void this.prints.push({ x: f[FP.x]!, z: f[FP.z]!, dirX: f[FP.dirX]!, dirZ: f[FP.dirZ]!, wide: f[FP.wide]!, long: f[FP.long]!, deep: f[FP.deep]! }) });
    this.art.prams.floor = new DrawnFloor([], { halfX: 40, halfZ: 40, streetX: [0], streetZ: [], carriageway: 60 });
    this.art.prams.pressInto(this.press);
    this.poses.shown[0] = 1;
    this.poses.activity[0] = ACTIVITY.pushPram;
  }

  frame(dt: number): void {
    this.art.update(this.poses, null, this.cast.state, this.cast.tick, 0, 0, dt);
    if (!this.art.prams.mesh.visible) return;
    const matrix = new THREE.Matrix4();
    this.art.prams.mesh.getMatrixAt(0, matrix);
    for (const side of [-0.21, 0.21]) {
      const { x, z } = new THREE.Vector3(side, 0, 0.3).applyMatrix4(matrix);
      this.wheels.push({ x, z });
    }
  }

  /** She walks `metres` on the way `yaw` at `pace`, `dt` a frame. */
  walk(yaw: number, metres: number, pace: number, dt: number): void {
    this.poses.yaw[0] = yaw;
    for (let gone = 0; gone < metres; gone += pace * dt) {
      this.poses.x[0] = this.poses.x[0]! + Math.sin(yaw) * pace * dt;
      this.poses.z[0] = this.poses.z[0]! + Math.cos(yaw) * pace * dt;
      this.frame(dt);
    }
  }

  /** The furthest (m) any point of either wheel's way, between frames too, is from the middle line of a print. */
  furthestOff(): number {
    let furthest = 0;
    for (let at = 2; at < this.wheels.length; at++) {
      const from = this.wheels[at - 2]!;
      const to = this.wheels[at]!;
      for (let share = 0; share < 1; share += 0.25) furthest = Math.max(furthest, this.offPrints(from.x + (to.x - from.x) * share, from.z + (to.z - from.z) * share));
    }
    return furthest;
  }

  private offPrints(x: number, z: number): number {
    let nearest = Infinity;
    for (const print of this.prints) {
      const along = (x - print.x) * print.dirX + (z - print.z) * print.dirZ;
      const past = Math.max(0, Math.abs(along) - print.long);
      const aside = (x - print.x) * print.dirZ - (z - print.z) * print.dirX;
      nearest = Math.min(nearest, Math.hypot(past, aside));
    }
    return nearest;
  }
}

describe("given somebody pushing a baby in a pram through lying snow", () => {
  const WALK = 1.4;
  const RUN = 3.5;
  /** A wheel's half width (m). */
  const THIN = 0.02;

  beforeEach(() => {
    MATERIAL_SNOW.value = 1;
  });
  afterEach(() => {
    MATERIAL_SNOW.value = 0;
  });

  // mutation: sed -i '/^      if (this.snow !== null) this.roll(poses, civilian, at);/d' src/game/present/life-art.ts
  // mutation: sed -i 's/^      _wheel.y = feetY + PRAM_WHEEL.radius;/      _wheel.y = matrix[at + 13]! + PRAM_WHEEL.radius;/' src/game/present/life-art.ts
  it("when she goes 5 m straight on, walking or running, at 60 or 15 frames a second, then each wheel leaves one unbroken thin line down to the ground", () => {
    for (const [pace, hz] of [[WALK, FRAME_HZ], [WALK, 15], [RUN, FRAME_HZ], [RUN, 15]] as const) {
      const pram = new SnowyPram();
      pram.walk(0.4, 5, pace, 1 / hz);
      const name = `${pace} m/s at ${hz} Hz`;
      expect(pram.prints.length, `${name}: prints`).toBeGreaterThan(10);
      expect(pram.furthestOff(), `${name}: a wheel's way off its line (m)`).toBeLessThan(0.01);
      expect(Math.max(...pram.prints.map((print) => print.wide)), `${name}: the line's half width (m)`).toBeLessThan(THIN + 0.005);
      expect(Math.min(...pram.prints.map((print) => print.deep)), `${name}: how deep`).toBeCloseTo(1, 5);
    }
  });

  // mutation: sed -i 's/^        wheels\[row + 2\] = isPushed ? Math.atan2(dx, dz) : Math.atan2(sin, cos);/        wheels[row + 2] = Math.atan2(sin, cos);/' src/game/present/life-art.ts
  it("when she turns a corner, walking or running, then both lines run on through the pram's swing, no gap in them and no wider", () => {
    for (const pace of [WALK, RUN]) {
      const pram = new SnowyPram();
      pram.walk(0, 2, pace, 1 / FRAME_HZ);
      pram.walk(Math.PI / 2, 3, pace, 1 / FRAME_HZ);
      expect(pram.furthestOff(), `${pace} m/s: a wheel's way off its line (m)`).toBeLessThan(0.03);
      expect(Math.max(...pram.prints.map((print) => print.wide)), `${pace} m/s: the line's half width (m)`).toBeLessThan(THIN + 0.02);
    }
  });

  // mutation: sed -i 's/^const PRAM_JUMP = 1;/const PRAM_JUMP = 100;/' src/game/present/life-art.ts
  it("when time jumps and she is 2 m further in the next frame, then no line is drawn over the way she never went", () => {
    const pram = new SnowyPram();
    pram.walk(0, 1, WALK, 1 / FRAME_HZ);
    const before = pram.prints.length;
    pram.poses.x[0] = pram.poses.x[0]! + 2;
    pram.frame(1 / FRAME_HZ);
    const after = pram.prints.slice(before);
    expect(after.length, "a print under each wheel where she is now").toBe(2);
    expect(Math.max(...after.map((print) => print.long)), "its half length (m)").toBeLessThan(0.2);
  });

  // mutation: sed -i 's/^        if (this.snow !== null \&\& this.outAt\[civilian\] === this.frame - 1) this.lift(civilian);/        void 0;/' src/game/present/life-art.ts
  // mutation: sed -i 's/^    if (MATERIAL_SNOW.value === 0 || feetY > OFF_GROUND) {/    if (MATERIAL_SNOW.value === 0) {/' src/game/present/life-art.ts
  it("when her pram is put away, or she climbs a stoop with it, then nothing of it is pressed again and nothing anew", () => {
    const pram = new SnowyPram();
    pram.walk(0, 1, WALK, 1 / FRAME_HZ);
    pram.poses.shown[0] = 0;
    pram.frame(1 / FRAME_HZ);
    let before = pram.prints.length;
    pram.press.again();
    expect(pram.prints.length - before, "pressed again with the pram away").toBe(0);
    pram.poses.shown[0] = 1;
    pram.poses.feetY[0] = 0.12;
    before = pram.prints.length;
    pram.walk(0, 1, WALK, 1 / FRAME_HZ);
    expect(pram.prints.length - before, "pressed from the stoop's first step").toBe(0);
  });
});
