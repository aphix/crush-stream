import { describe, expect, it } from "vitest";
import * as THREE from "three";
import { makeWorld, tickWorld } from "../contact/crash-scenarios.test-util.ts";
import { FINE_HZ, FRAME_HZ } from "../kernel/constants.ts";
import { FACE_TOP, IMPRINT_NONE } from "../deform/load-crush.ts";
import { placeDrop } from "../scenes/stack-rig.ts";
import type { DeformableCar } from "./car.ts";
import { CAR_STYLE_IDS, type CarStyleId } from "./car-variants.ts";
import { buildCar, flattenRoof } from "./drawn-body.test-util.ts";
import { STYLE_CLASS } from "./vehicle-classes.ts";
import { firstMismatch } from "../kernel/compare-arrays.test-util.ts";

/** How long (s) the dropped car is followed: it lands, bounces and settles on its roof well within it. */
const DROP_S = 6;

/**
 * Pins what a 2 m drop onto the roof does to a sedan's glass, each pane's peak frame distortion read as `evaluateBreakage` reads it
 * (0.03 m shatters a pane): the reference sedan (a fastback) keeps its rear glass, whose frame stands clear of the roof the drop crushes,
 * while its windshield and side glass go. The platform sedan lost its rear glass too.
 */
describe("given a sedan dropped onto its roof from 2 m", () => {
  it("when it lands and settles, then its windshield and side glass shatter and its rear glass holds", (t) => {
    const car = buildCar("sedan", "sedan");
    car.spawnFacing(0, 0, 0, 0);
    car.group.rotation.set(Math.PI, 0, 0, "YXZ");
    car.group.updateMatrixWorld(true);
    car.group.position.y += -new THREE.Box3().setFromObject(car.group).min.y + 2;
    car.airborne = true;
    const world = makeWorld([car], false, false, null);
    const peak = new Map<string, number>();
    for (let f = 0; f < DROP_S * FRAME_HZ; f++) {
      tickWorld(world, 1 / FRAME_HZ);
      for (const g of car.glassPanes) {
        const frame = g.skin ?? (g.parts.includes("doorLeft") ? "doorLeft" : "doorRight");
        peak.set(g.name, Math.max(peak.get(g.name) ?? 0, car.deform.shatterDistortion(frame)));
      }
    }
    const states = car.glassPanes.map((g) => `${g.name} ${g.state}, peak ${(peak.get(g.name) ?? 0).toFixed(4)} m`).join("; ");
    t.annotate(states);
    const shattered = car.glassPanes.filter((g) => g.state === "shattered").map((g) => g.name).sort();
    expect(firstMismatch(shattered, ["doorL", "doorR", "quarterL", "quarterR", "windshield"]), states).toBeUndefined();
  });
});

const SIDE_PANES = ["doorL", "doorR", "quarterL", "quarterR"] as const;
const STEP = 1 / FINE_HZ;

/** A `id` whose roof went `depth` m down, under a level belly that left its imprint or (`belly` false) with none, after one step of what that breaks. */
function pressedCar(id: CarStyleId, depth: number, belly = true): DeformableCar {
  const car = buildCar(id, STYLE_CLASS[id]);
  car.spawnFacing(0, 0, 0, 0);
  if (belly) flattenRoof(car, depth);
  else {
    car.deform.crush[FACE_TOP] = depth;
    car.deform.bakeLoadCrush();
    car.deform.skinLoaded();
  }
  car.crashed = true;
  car.stepBreakage(STEP);
  return car;
}

const stateOf = (car: DeformableCar, name: string) => car.glassPanes.find((g) => g.name === name)!.state;

describe("given a car whose roof another car's belly presses flat", () => {
  for (const id of CAR_STYLE_IDS) {
    it(`when the ${id}'s roof is 8 cm down, then its side windows have burst: none stands up through the roof that held it`, () => {
      const car = pressedCar(id, 0.08);
      for (const name of SIDE_PANES) expect(stateOf(car, name), name).toBe("shattered");
    });

    it(`when the ${id}'s roof is only 1 cm down, then its side windows hold`, () => {
      const car = pressedCar(id, 0.01);
      expect(car.deform.crush[FACE_TOP], "the control: the roof is pressed").toBeGreaterThan(0);
      for (const name of SIDE_PANES) expect(stateOf(car, name), name).toBe("intact");
    });
  }

  // The styles whose rear frame still reads under 3 cm out of true with the roof this far down.
  for (const id of ["sedan", "wagon", "coupe"] as const) {
    it(`when the ${id}'s roof is 20 cm down, then its rear window has burst`, () => {
      expect(stateOf(pressedCar(id, 0.2), "rear")).toBe("shattered");
    });
  }

  // Their roof's rear edge goes down with the pane: it is still in its frame, within 3 mm.
  for (const id of ["wagon", "hatchback"] as const) {
    it(`when the ${id}'s roof is sunk 10 cm with no belly's imprint on it, then its side windows have burst and its rear window holds, still seated in its frame`, () => {
      const car = pressedCar(id, 0.1, false);
      expect(stateOf(car, "doorL"), "the control: the roof broke the side glass").toBe("shattered");
      expect(stateOf(car, "rear")).toBe("intact");
    });
  }

  it("when the wagon's liftgate stands open as its roof is pressed 20 cm down, then the glass in the gate holds: it is out of the roof's way", () => {
    const car = buildCar("wagon", STYLE_CLASS.wagon);
    car.spawnFacing(0, 0, 0, 0);
    car.setLidOpen(1);
    flattenRoof(car, 0.2);
    car.crashed = true;
    car.stepBreakage(STEP);
    expect(stateOf(car, "doorL"), "the control: the roof broke the side glass").toBe("shattered");
    expect(stateOf(car, "rear")).toBe("intact");
  });
});

describe("given a coupe standing on the pad", () => {
  it("when another coupe is set down on its roof, then the roof takes the belly's shape and every side and rear window bursts", () => {
    const [under, upper] = [buildCar("coupe", STYLE_CLASS.coupe), buildCar("coupe", STYLE_CLASS.coupe)];
    under.spawnFacing(0, 0, 0, 0);
    upper.spawnFacing(40, 0, 0, 0);
    under.parked = upper.parked = true;
    const world = makeWorld([under, upper], false, false, null);
    for (let f = 0; f < FRAME_HZ / 2; f++) tickWorld(world, 1 / FRAME_HZ);
    placeDrop([under, upper], 1, 0.02);
    for (let f = 0; f < 2 * FRAME_HZ; f++) tickWorld(world, 1 / FRAME_HZ);
    expect(under.deform.imprint[0], "the roof took the belly's shape").toBeLessThan(IMPRINT_NONE);
    for (const name of [...SIDE_PANES, "rear"]) expect(stateOf(under, name), name).toBe("shattered");
  });
});
