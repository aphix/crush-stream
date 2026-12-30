import * as THREE from "three";
import { describe, expect, it } from "vitest";
import { makeCar } from "../contact/crash-scenarios.test-util.ts";
import { FRAME_HZ } from "../kernel/constants.ts";
import type { DeformableCar } from "../vehicle/car.ts";
import { CarFades } from "./car-fades.ts";
import { FADE_SECONDS, FadeDoors } from "./fade-doors.ts";

const FRAME = 1 / FRAME_HZ;
const EYE = new THREE.Vector3(0, 2, -10);
const NOBODY = -1;
const never = (): number => Infinity;

/** Cars `spawns` (x, z) m from the middle, seen once as they stand. `step` runs drawn frames and says whether `mine` was put elsewhere; `drawn` is the x a car is drawn at (NaN: not drawn), `shut` each door's share. */
function world(spawns: readonly (readonly [number, number])[], mine = NOBODY, dueIn: (car: number) => number = never) {
  const cars = spawns.map(([x, z]) => {
    const car = makeCar("shape");
    car.spawnFacing(x, z, 0, 0);
    return car;
  });
  const doors = new FadeDoors(() => cars.map((car) => car.group));
  const fades = new CarFades(doors);
  const step = (frames = 1): boolean => {
    let isPut = false;
    for (let f = 0; f < frames; f++) {
      doors.begin();
      isPut = fades.frame(cars, FRAME, EYE, mine, dueIn) || isPut;
      doors.end();
    }
    return isPut;
  };
  const shut = (): number[] => Array.from({ length: doors.mesh.count }, (_, at) => doors.mesh.instanceColor!.array[at * 3]!);
  const drawnX = (car: DeformableCar): number => {
    fades.lend(cars);
    const x = car.group.visible ? car.group.position.x : NaN;
    fades.takeBack(cars);
    return x;
  };
  step();
  return { cars, doors, fades, step, shut, drawnX };
}

const FADE_FRAMES = Math.round(FADE_SECONDS / FRAME);

describe("given a car somebody looks at", () => {
  it("when it stands or drives, then no door is drawn and it is drawn in its usual order", () => {
    const { cars, doors, step } = world([[0, 0]]);
    cars[0]!.velocity.set(30, 0, 0);
    for (let f = 0; f < 10; f++) {
      cars[0]!.group.position.x += 30 * FRAME;
      step();
      expect(doors.mesh.visible).toBe(false);
    }
    expect(cars[0]!.lookMeshes().body.renderOrder).toBe(0);
  });

  // mutation: sed -i 's/          this.start(i, PHASE.going);/          this.start(i, PHASE.coming);/' src/game/present/car-fades.ts
  it("when it is put 30 m away, then it is drawn on where it stood as it goes, then where it stands now as it comes, and the sim's pose is untouched to the bit", () => {
    const { cars, doors, step, shut, drawnX } = world([[0, 0]]);
    const car = cars[0]!;
    car.spawnFacing(30, 0, 0.3, 0);
    const own = [...car.group.position.toArray(), ...car.group.quaternion.toArray(), car.group.rotation.x, car.group.rotation.y, car.group.rotation.z];
    step(2);
    expect(drawnX(car), "drawn where it stood").toBeCloseTo(0, 6);
    const early = shut()[0]!;
    step(FADE_FRAMES / 2);
    expect(shut()[0]!, "the door shuts").toBeGreaterThan(early + 0.3);
    expect(car.lookMeshes().body.renderOrder, "drawn after the door").toBeGreaterThan(doors.mesh.renderOrder);
    expect([...car.group.position.toArray(), ...car.group.quaternion.toArray(), car.group.rotation.x, car.group.rotation.y, car.group.rotation.z].every((value, at) => value === own[at]), "the sim's pose").toBe(true);
    step(FADE_FRAMES / 2 + 2);
    expect(drawnX(car), "drawn where it is").toBeCloseTo(30, 6);
    expect(shut()[0]!, "and coming").toBeGreaterThan(0.5);
    step(FADE_FRAMES + 2);
    expect(doors.mesh.visible, "done").toBe(false);
    expect(car.lookMeshes().body.renderOrder).toBe(0);
  });

  // mutation: sed -i 's/      group.visible = true;/      void group;/' src/game/present/car-fades.ts
  it("when it is put away, then it is drawn on for a third of a second and is hidden again after each draw", () => {
    const { cars, step, drawnX } = world([[0, 0]]);
    const car = cars[0]!;
    car.group.visible = false;
    car.spawnFacing(500, 0, 0, 0);
    step(FADE_FRAMES / 2);
    expect(drawnX(car)).toBeCloseTo(0, 6);
    expect(car.group.visible).toBe(false);
    step(FADE_FRAMES);
    expect(Number.isNaN(drawnX(car)), "hidden").toBe(true);
  });

  // mutation: sed -i 's/this.standsIn(i, x, z, cars, count, wallDt)/false/' src/game/present/car-fades.ts
  it("when another is stood on its spot as it is put away, then neither fades: it stands in for it", () => {
    const { cars, doors, step } = world([[0, 0], [400, 0]]);
    cars[1]!.group.visible = false;
    step();
    cars[0]!.group.visible = false;
    step();
    cars[1]!.group.visible = true;
    cars[1]!.spawnFacing(0.2, 0, 0, 0);
    step();
    expect(doors.mesh.visible).toBe(false);
  });

  // mutation: sed -i 's/^      this.replaced\[j\] = 1;$//' src/game/present/car-fades.ts
  // mutation: sed -i 's/^      if (j < i || this.wasShown/      if (j > -1 || this.wasShown/' src/game/present/car-fades.ts
  it.each([["hidden till then", false], ["drawn somewhere else till then", true]])("when one of a lower number, %s, is stood on its spot in the frame it goes, put away or far off, then neither fades: it is one car to the eye", (_how, wasDrawn) => {
    for (const isPutFarOff of [false, true]) {
      const { cars, doors, step } = world([[30, 0], [0, 0]]);
      cars[0]!.group.visible = wasDrawn;
      step();
      cars[0]!.group.visible = true;
      cars[0]!.spawnFacing(0.2, 0, 0, 0);
      if (isPutFarOff) cars[1]!.spawnFacing(2000, 0, 0, 0);
      else cars[1]!.group.visible = false;
      for (let f = 0; f < FADE_FRAMES; f++) {
        step();
        expect(doors.mesh.visible, `a door in frame ${f}`).toBe(false);
      }
    }
  });

  // mutation: sed -i 's/if (this.due\[i\]! > 0.5 || /if (/' src/game/present/car-fades.ts
  it("when its way back to the road is known ahead, then it goes before it is put there and only comes after", () => {
    let due = Infinity;
    const { cars, step, shut, drawnX } = world([[0, 0]], NOBODY, () => due);
    due = FADE_SECONDS / 4;
    step();
    expect(shut()[0]!).toBeCloseTo(0.75, 5);
    due = Infinity;
    cars[0]!.spawnFacing(30, 0, 0, 0);
    step();
    expect(drawnX(cars[0]!), "at once where it is").toBeCloseTo(30, 6);
  });

  it("when it is the one the viewer drives, then he is told his view jumps, and it is drawn where it is at once", () => {
    const { cars, step, drawnX } = world([[0, 0], [8, 0]], 0);
    cars[1]!.spawnFacing(40, 0, 0, 0);
    expect(step(), "another's").toBe(false);
    cars[0]!.spawnFacing(30, 0, 0, 0);
    expect(step(), "his own").toBe(true);
    expect(drawnX(cars[0]!)).toBeCloseTo(30, 6);
  });

  // mutation: sed -i 's/      car.ghost = true;/      void car;/' src/game/present/car-fades.ts
  it("when it is a wreck towed away, then it may be put away once it has gone, others passing through it meanwhile; if nobody does, it comes back", () => {
    const { cars, fades, step, shut } = world([[0, 0]]);
    const car = cars[0]!;
    car.disable();
    expect(fades.clear(0, car), "still going").toBe(true);
    expect(car.ghost).toBe(true);
    step(FADE_FRAMES + 1);
    expect(shut()[0], "gone").toBe(1);
    expect(fades.clear(0, car), "may go").toBe(false);
    step(3 * FADE_FRAMES + FADE_FRAMES + 10);
    expect(car.ghost, "solid again").toBe(false);
  });

  // mutation: sed -i 's/^const SEEN_M = 160;/const SEEN_M = 1600;/' src/game/present/car-fades.ts
  it("when it is put from one far street to another, then nothing is drawn for it", () => {
    const { cars, doors, step } = world([[300, 0]]);
    cars[0]!.spawnFacing(400, 0, 0, 0);
    step(3);
    expect(doors.mesh.visible).toBe(false);
  });
});
