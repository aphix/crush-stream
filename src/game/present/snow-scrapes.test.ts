import { afterEach, beforeEach, describe, expect, it } from "vitest";
import * as THREE from "three";
import type { LooseShape } from "../vehicle/car-core.ts";
import { MATERIAL_SNOW } from "../vehicle/material-class.ts";
import { FLAT_GROUND, setGround } from "../world/ground.ts";
import { SnowScrapes } from "./snow-scrapes.ts";
import { FOOTPRINT, FP, KIND } from "./snow-tracks.ts";

beforeEach(() => {
  setGround(FLAT_GROUND);
  MATERIAL_SNOW.value = 1;
});
afterEach(() => {
  MATERIAL_SNOW.value = 0;
});

/** A torn door: a sheet 1 m long and 0.8 m high, bent so that it touches the ground along one long edge, in the middle of its box. */
const HALF = new THREE.Vector3(0.5, 0.1, 0.4);
const POINTS = Float64Array.from([-0.5, 0, 0.5].flatMap((x) => [-0.4, 0, 0.4].flatMap((z) => [x, z < 0 ? -0.1 : z * 0.25, z])));
const DOOR = { shell: true, box: true, centre: new THREE.Vector3(), half: HALF, points: POINTS, count: POINTS.length / 3 } as unknown as LooseShape;

function lying() {
  const prints: { kind: number; x: number; z: number; wide: number; long: number; deep: number }[] = [];
  const f = FOOTPRINT;
  const scrapes = new SnowScrapes(1, { print: (kind) => void prints.push({ kind, x: f[FP.x]!, z: f[FP.z]!, wide: f[FP.wide]!, long: f[FP.long]!, deep: f[FP.deep]! }) });
  const door = new THREE.Object3D();
  door.position.set(0, 0.1, 0);
  return { prints, scrapes, door };
}

/** The ground all of `prints` cover (m²). */
const area = (prints: readonly { wide: number; long: number }[]): number => prints.reduce((sum, { wide, long }) => sum + 4 * wide * long, 0);

describe("given a torn door in lying snow", () => {
  // mutation: sed -i 's/if (rows\[row + STIRRED\] === 1) this.settle(part);/void 0;/' src/game/present/snow-scrapes.ts
  it("when it comes to rest, then the edge it stands on is scratched into the snow from end to end, and no more than a fifth of its box is pressed", () => {
    const { prints, scrapes, door } = lying();
    scrapes.touch(0, door, DOOR);
    scrapes.touch(0, door, DOOR);
    for (const print of prints) {
      expect(print.kind).toBe(KIND.scrape);
      expect(print.z, "under the edge").toBeCloseTo(-0.4, 1);
    }
    expect(Math.min(...prints.map(({ x, long }) => x - long)), "its one end").toBeLessThan(-0.45);
    expect(Math.max(...prints.map(({ x, long }) => x + long)), "its other").toBeGreaterThan(0.45);
    expect(prints.some(({ long }) => long > 0.2), "the line between two points").toBe(true);
    expect(area(prints)).toBeLessThan((4 * HALF.x * HALF.z) / 4);
    const laid = prints.length;
    scrapes.touch(0, door, DOOR);
    expect(prints.length, "lying on, it presses nothing again").toBe(laid);
  });

  // mutation: sed -i 's/^const PLOUGH = 0.066;/const PLOUGH = 0.2;/' src/game/present/snow-scrapes.ts
  it("when it is dragged 2 m across its length, then the points it stands on plough scratches with snow left between them", () => {
    const { prints, scrapes, door } = lying();
    for (let step = 0; step <= 20; step++) {
      door.position.z = step * 0.1;
      scrapes.touch(0, door, DOOR);
    }
    const across = [...new Set(prints.map(({ x }) => Math.round(x * 100) / 100))];
    expect(across.length, "scratches").toBe(3);
    const ploughed = across.reduce((sum, x) => sum + 2 * prints.find((print) => Math.abs(print.x - x) < 0.01)!.wide, 0);
    expect(ploughed, "of the metre it is long").toBeLessThan(0.45);
    expect(Math.max(...prints.map(({ z, long }) => z + long)), "to where it is").toBeGreaterThan(1.55);
  });

  it("when it is over the snow, or no snow lies, then nothing is pressed (guard)", () => {
    const { prints, scrapes, door } = lying();
    door.position.y = 1;
    scrapes.touch(0, door, DOOR);
    MATERIAL_SNOW.value = 0;
    door.position.y = 0.1;
    scrapes.touch(0, door, DOOR);
    expect(prints.length).toBe(0);
  });

  // mutation: sed -i 's/^    this.press.again();/    void 0;/' src/game/present/snow-scrapes.ts
  it("when the map lost its prints, then they are laid again; back on its car, none is", () => {
    const { prints, scrapes, door } = lying();
    scrapes.touch(0, door, DOOR);
    scrapes.touch(0, door, DOOR);
    prints.length = 0;
    scrapes.again();
    expect(prints.length).toBeGreaterThanOrEqual(5);
    scrapes.lift(0);
    prints.length = 0;
    scrapes.again();
    expect(prints.length, "lifted").toBe(0);
  });
});
