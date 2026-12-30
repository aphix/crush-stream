import { afterEach, beforeEach, describe, expect, it } from "vitest";
import * as THREE from "three";
import { MATERIAL_SNOW } from "../vehicle/material-class.ts";
import { SNOW_HEIGHT } from "../vehicle/snow-relief.ts";
import { FLAT_GROUND, setGround } from "../world/ground.ts";
import { SnowPress } from "./snow-press.ts";
import { FOOTPRINT, FP, KIND } from "./snow-tracks.ts";

type Print = { kind: number; x: number; z: number; dirX: number; dirZ: number; wide: number; long: number; deep: number };

beforeEach(() => {
  setGround(FLAT_GROUND);
  MATERIAL_SNOW.value = 1;
});
afterEach(() => {
  MATERIAL_SNOW.value = 0;
});

function newPress(): { press: SnowPress; prints: Print[] } {
  const prints: Print[] = [];
  const f = FOOTPRINT;
  const press = new SnowPress(4, { print: (kind) => void prints.push({ kind, x: f[FP.x]!, z: f[FP.z]!, dirX: f[FP.dirX]!, dirZ: f[FP.dirZ]!, wide: f[FP.wide]!, long: f[FP.long]!, deep: f[FP.deep]! }) });
  return { press, prints };
}

const LEVEL = new THREE.Quaternion();
/** A forearm's box, lying along z at rest on the ground. */
const LIMB = new THREE.Vector3(0.05, 0.05, 0.14);
const at = (x: number, y: number, z: number) => new THREE.Vector3(x, y, z);
const turned = (x: number, y: number, z: number) => new THREE.Quaternion().setFromEuler(new THREE.Euler(x, y, z, "YXZ"));

describe("given a box over lying snow", () => {
  // mutation: sed -i 's/  const sunk = QUERY\[PQ_Y\]! + lying - (at.y - under);/  const sunk = QUERY[PQ_Y]! + lying - at.y;/' src/game/present/snow-press.ts
  it("when it lies on the ground, half sunk, and over the snow's top, then it presses all of the snow, half of it, and none", () => {
    const { press, prints } = newPress();
    press.touch(0, at(1, 0.05, 2), LEVEL, LIMB, false);
    press.touch(1, at(1, 0.05 + SNOW_HEIGHT.deep / 2, 2), LEVEL, LIMB, false);
    press.touch(2, at(1, 0.06 + SNOW_HEIGHT.deep, 2), LEVEL, LIMB, false);
    expect(prints.length, "prints").toBe(2);
    expect(prints[0]!.deep, "on the ground").toBeCloseTo(1, 5);
    expect(prints[1]!.deep, "half sunk").toBeCloseTo(0.5, 5);
    expect([prints[0]!.x, prints[0]!.z], "under it").toEqual([1, 2]);
  });

  // mutation: sed -i 's/  const o = reachX >= reachY \&\& reachX >= reachZ ? 0 : reachY >= reachZ ? 4 : 8;/  const o = 0;/' src/game/present/snow-press.ts
  it("when it is turned on its yaw, or stood on its end, then the print is its shadow, along its longest side", () => {
    const { press, prints } = newPress();
    press.touch(0, at(0, 0.05, 0), turned(0, 0.6, 0), LIMB, false);
    press.touch(1, at(0, 0.14, 0), turned(Math.PI / 2, 0, 0), LIMB, false);
    const [lying, stood] = prints as [Print, Print];
    expect(Math.abs(lying.dirX * Math.sin(0.6) + lying.dirZ * Math.cos(0.6)), "along its length").toBeCloseTo(1, 5);
    expect(lying.long, "half its length").toBeCloseTo(0.14, 5);
    expect(lying.wide, "half its width").toBeCloseTo(0.05, 5);
    expect(stood.long, "stood on end: its end alone").toBeCloseTo(0.05, 5);
  });

  // mutation: sed -i 's/  const cut = long \* (1 - share) \* Math.sign(rises);/  const cut = 0;/' src/game/present/snow-press.ts
  it("when a torn door leans up out of it, then only the end in the snow leaves a print, under that end", () => {
    const { press, prints } = newPress();
    const door = new THREE.Vector3(0.05, 0.4, 0.5);
    const tilt = turned(0.7, 0, 0);
    const low = Math.sin(0.7) * 0.5 + Math.cos(0.7) * 0.4;
    press.touch(0, at(0, low, 0), tilt, door, false);
    const print = prints[0]!;
    const end = at(0, -0.4, 0.5).applyQuaternion(tilt);
    expect(print.long, "shorter than the door").toBeLessThan(0.25);
    expect(Math.sign(print.z), "at its low end").toBe(Math.sign(end.z));
  });

  // mutation: sed -i 's/^  if (disk \&\& upX > ON_ITS_FACE) {/  if (false) {/' src/game/present/snow-press.ts
  // mutation: sed -i 's/    f\[FP.long\] = Math.sqrt(inSnow \* (2 \* half.y - inSnow));/    f[FP.long] = half.y;/' src/game/present/snow-press.ts
  it("when a popped wheel lies on its face it leaves a round print, and rolling on its tread a strip as long as what of it is in the snow", () => {
    const { press, prints } = newPress();
    const wheel = new THREE.Vector3(0.11, 0.33, 0.33);
    press.touch(0, at(0, 0.11, 0), turned(0, 0, Math.PI / 2), wheel, true);
    press.touch(1, at(0, 0.33, 0), turned(1.1, 0, 0), wheel, true);
    expect(prints[0]!.kind, "on its face").toBe(KIND.round);
    expect(prints[0]!.long, "its radius").toBe(0.33);
    expect(prints[1]!.kind, "on its tread").toBe(KIND.box);
    expect(prints[1]!.wide, "half its width").toBeCloseTo(0.11, 5);
    expect(prints[1]!.long, "half the chord under the snow's top").toBeCloseTo(Math.sqrt(SNOW_HEIGHT.deep * (0.66 - SNOW_HEIGHT.deep)), 5);
    expect(Math.abs(prints[1]!.dirZ), "along its way, across its axle").toBeCloseTo(1, 5);
  });
});

describe("given a body lying in the snow", () => {
  // mutation: sed -i 's/^    this.drag(kind .*/    void 0;/' src/game/present/snow-press.ts
  it("when it is dragged half a metre between two frames, then the trough runs from the one print to the other, as wide as it is across its way", () => {
    const { press, prints } = newPress();
    press.touch(0, at(0, 0.05, 0), LEVEL, LIMB, false);
    press.touch(0, at(0.5, 0.05, 0), LEVEL, LIMB, false);
    expect(prints.length, "two prints and a trough").toBe(3);
    const trough = prints[2]!;
    expect(trough.x, "between them").toBeCloseTo(0.25, 5);
    expect(trough.long, "from one to the other").toBeCloseTo(0.25, 5);
    expect(trough.wide, "the limb lies across its way").toBeCloseTo(0.14, 5);
  });

  // mutation: sed -i 's/^    if (wasDown \&\& moved < STIRRED.moved .*/    void alike;/' src/game/present/snow-press.ts
  // mutation: sed -i 's/^    if (moved <= 0 || moved >= JUMPED) return;/    if (moved <= 0) return;/' src/game/present/snow-press.ts
  it("when it lies still or stirs a centimetre, then it presses no more; put 10 m away it leaves no trough between", () => {
    const { press, prints } = newPress();
    for (let frame = 0; frame < 5; frame++) press.touch(0, at(0.002 * frame, 0.05, 0), LEVEL, LIMB, false);
    expect(prints.length, "at rest").toBe(1);
    press.touch(0, at(10, 0.05, 0), LEVEL, LIMB, false);
    expect(prints.length, "elsewhere").toBe(2);
  });

  // mutation: sed -i 's/^      if (!(rows\[row + POSE + FP.deep\]! > 0)) continue;/      continue;/' src/game/present/snow-press.ts
  // mutation: sed -i 's/^    this.rows\[key \* ROW + POSE + FP.deep\] = 0;/    void 0;/' src/game/present/snow-press.ts
  it("when the map has lost it, then what still lies there is pressed in again where it is, and what has been taken away is not", () => {
    const { press, prints } = newPress();
    press.touch(0, at(3, 0.05, 4), LEVEL, LIMB, false);
    press.touch(1, at(5, 0.05, 6), LEVEL, LIMB, false);
    press.lift(1);
    prints.length = 0;
    press.again();
    expect(prints.map(({ x, z }) => [x, z])).toEqual([[3, 4]]);
  });

  // mutation: sed -i 's/^    if (MATERIAL_SNOW.value === 0) return;/    void 0;/' src/game/present/snow-press.ts
  it("when no snow lies, then it presses nothing, and once snow lies it does", () => {
    const { press, prints } = newPress();
    MATERIAL_SNOW.value = 0;
    press.touch(0, at(0, 0.05, 0), LEVEL, LIMB, false);
    expect(prints.length, "bare ground").toBe(0);
    MATERIAL_SNOW.value = 1;
    press.touch(0, at(0, 0.05, 0), LEVEL, LIMB, false);
    expect(prints.length, "in snow").toBe(1);
  });
});
