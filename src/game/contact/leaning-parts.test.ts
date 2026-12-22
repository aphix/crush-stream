import * as THREE from "three";
import { describe, expect, it } from "vitest";
import type { DeformableCar } from "../vehicle/car.ts";
import { DEG, makeCar } from "../vehicle/ground-probe.test-util.ts";
import { type ContactBox, makeBox, partContact, partContactPair } from "./external-contact.ts";
import { section } from "./leaning-frame.ts";

/** How far (rad) the right door stands open, and how far (m) outside the body a striker or a wall meets it. */
const OPEN = 55 / DEG;
const CLEAR_OF_BODY = 0.2;
/** Half a square striker's width and height, and half its length (m); its speed (m/s) and mass (kg). */
const HALF = 0.25;
const HALF_LONG = 0.3;
const STRIKER_MPS = 2;
const STRIKER_KG = 300;
/** Seconds a slice, and the most slices the striker runs past the car. */
const SLICE_S = 0.002;
const SLICES = 3000;

/** A sedan with its right door open, heading +z and rolled `rollDeg` degrees, 5 m up. */
function openSedan(rollDeg: number): DeformableCar {
  const car = makeCar("sedan");
  car.spawnFacing(0, 0, 0, 0);
  car.group.quaternion.setFromAxisAngle(new THREE.Vector3(0, 0, 1), rollDeg / DEG);
  car.group.position.y = 5;
  car.group.updateMatrixWorld(true);
  car.refreshBasis();
  car.setDoorOpen(1, OPEN);
  return car;
}

/** `box` with its middle at the car-frame point (`x`, `y`, `z`) of `car`. */
function placed(car: DeformableCar, box: ContactBox, x: number, y: number, z: number): ContactBox {
  const at = car.group.localToWorld(new THREE.Vector3(x, y, z));
  box.x = at.x;
  box.y = at.y;
  box.z = at.z;
  return box;
}

/** A square striker run along `car`'s right flank, front to rear, at the door's height: how far (rad) it has pushed the door when it first meets it (NaN: it never does), and where (m along the car) it then is. */
function sweptDoor(car: DeformableCar): { door: number; along: number } {
  const edge = car.cage.fields.planBox[1]!;
  const box = makeBox();
  box.hx = HALF;
  box.hy = HALF;
  box.hz = HALF_LONG;
  box.vz = -STRIKER_MPS;
  box.kg = STRIKER_KG;
  for (let n = 0; n < SLICES; n++) {
    const along = 3 - n * STRIKER_MPS * SLICE_S;
    placed(car, box, edge + CLEAR_OF_BODY + HALF, car.style.door.hingeY, along);
    if (partContact(car, box, SLICE_S).touched) return { door: car.doorHinge(1).theta, along };
  }
  return { door: NaN, along: NaN };
}

describe("given a sedan with its right door open and a square striker that runs along its flank at the door's height", () => {
  const level = sweptDoor(openSedan(0));

  for (const [rollDeg, lies] of [[180, "on its roof"], [90, "on its left side"], [-90, "on its right side"]] as const) {
    it(`when the car lies ${lies}, then the striker meets the door where it does with the car level, and pushes it as far`, () => {
      expect(level.along, "control: the level car's door is met").toBeGreaterThan(-2);
      const lying = sweptDoor(openSedan(rollDeg));
      expect(lying.along, "where the striker meets it (m along the car)").toBeCloseTo(level.along, 6);
      expect(lying.door, "how far the door stands open then (rad)").toBeCloseTo(level.door, 6);
    });
  }

  it("when the car leans 45 degrees and only a corner of the striker dips to the door's height, past the door's tip, then no door is met", () => {
    const car = openSedan(45);
    const box = makeBox();
    box.hx = HALF;
    box.hy = HALF;
    box.hz = HALF_LONG;
    box.vz = -STRIKER_MPS;
    box.kg = STRIKER_KG;
    const d = car.style.door;
    // Turned 45 degrees to the car the square stands on a corner: 10 cm of it is at the door's height, 10 cm wide either side of its middle, which passes 15 cm outside the
    // door's tip; its widest, 35 cm either side, is over the door.
    const y = d.hingeY + d.halfHeight + HALF * Math.SQRT2 - 0.1;
    const tip = d.hingeX + d.length * Math.sin(OPEN);
    const meets = (x: number): boolean => {
      let touched = false;
      for (let along = 3; along > -3; along -= STRIKER_MPS * SLICE_S) touched ||= partContact(car, placed(car, box, x, y, along), SLICE_S).touched;
      return touched;
    };
    expect(meets(tip + 0.15), "its middle 15 cm outside the door's tip").toBe(false);
    expect(meets(tip), "control: its middle at the door's tip").toBe(true);
  });
});

/** How far (m) inside and outside the reach of its mirror another car passes. */
const NEAR_MISS = 0.02;

describe("given two sedans side by side on the same ground, one passing the other at 2 m/s", () => {
  /** Whether the passing car meets anything of the other when its flank runs `gap` m off the other's body, both pitched and rolled (degrees) as their ground is. */
  function meets(gap: number, pitchDeg: number, rollDeg: number): boolean {
    const [still, passing] = [makeCar("sedan"), makeCar("sedan")];
    for (const car of [still, passing]) {
      car.spawnFacing(0, 0, 0, 0);
      car.group.quaternion.setFromEuler(new THREE.Euler(pitchDeg / DEG, 0, rollDeg / DEG, "YXZ"));
      car.group.updateMatrixWorld(true);
      car.refreshBasis();
    }
    passing.velocity.copy(passing.forward).multiplyScalar(-STRIKER_MPS);
    const plan = still.cage.fields.planBox;
    const beside = plan[1]! - plan[0]! + gap;
    let touched = false;
    for (let along = 6; along > -6; along -= STRIKER_MPS * SLICE_S) {
      passing.group.position.set(beside, 0, along).applyQuaternion(still.group.quaternion);
      passing.group.updateMatrixWorld(true);
      touched ||= partContactPair(still, passing, SLICE_S);
    }
    return touched;
  }

  for (const [title, pitchDeg, rollDeg] of [["a 24 degree climb", -24, 0], ["a 24 degree bank", 0, 24], ["a 20 degree climb with a 12 degree bank", -20, 12]] as const) {
    it(`when they are on ${title}, steeper than any course's, then they are met as cars on level ground are: neither is read in its own axes`, () => {
      section.front = NaN;
      meets(NEAR_MISS, pitchDeg, rollDeg);
      expect(section.front).toBeNaN();
    });
  }

  it("when both lie 26 degrees over, then they are read in their own axes (control)", () => {
    section.front = NaN;
    meets(NEAR_MISS, 0, 26);
    expect(section.front).not.toBeNaN();
  });

  for (const [title, pitchDeg, rollDeg] of [["level ground", 0, 0], ["a 40 degree bank", 0, 40], ["a 40 degree climb", -40, 0]] as const) {
    it(`when they are on ${title}, then the mirror is met 2 cm inside its reach and not 2 cm outside it`, () => {
      const car = makeCar("sedan");
      const reach = car.mirrorBaseX + car.style.door.mirrorReach - car.cage.fields.planBox[1]!;
      expect(meets(reach - NEAR_MISS, pitchDeg, rollDeg), "2 cm inside").toBe(true);
      expect(meets(reach + NEAR_MISS, pitchDeg, rollDeg), "2 cm outside").toBe(false);
    });
  }
});

describe("given a level sedan with its right door open and another sedan on its roof that slides past it", () => {
  it("when the overturned one reaches the door, then it pushes the door", () => {
    const parked = openSedan(0);
    const slider = makeCar("sedan");
    const flank = parked.cage.fields.planBox[1]! + CLEAR_OF_BODY;
    // Rolled over, its roof stands on the ground the parked car's wheels do: its origin is a roof's height up.
    let crown = 0;
    for (let k = 0; k < slider.cage.style.vertexCount; k++) crown = Math.max(crown, slider.cage.fields.pos[k * 3 + 1]!);
    slider.spawnFacing(0, 0, 0, 0);
    slider.group.quaternion.setFromAxisAngle(new THREE.Vector3(0, 0, 1), Math.PI);
    slider.velocity.set(0, 0, -STRIKER_MPS);
    let pushed = 0;
    for (let z = 6; z > -6 && pushed === 0; z -= STRIKER_MPS * SLICE_S) {
      slider.group.position.set(flank + slider.cage.fields.planBox[1]!, 5 + crown, z);
      slider.group.updateMatrixWorld(true);
      slider.refreshBasis();
      partContactPair(parked, slider, SLICE_S);
      pushed = OPEN - parked.doorHinge(1).theta;
    }
    expect(pushed, "how far the door was pushed (rad)").toBeGreaterThan(0);
  });
});

describe("given a sedan with its right door open into a wall", () => {
  /** How far (rad) the door stands open once a wall `CLEAR_OF_BODY` m off the car's right flank has shut it, the car rolled `rollDeg` degrees. */
  function shutTo(rollDeg: number): number {
    const car = openSedan(rollDeg);
    const wall = makeBox();
    wall.hx = 0.5;
    wall.hy = 4;
    wall.hz = 5;
    wall.fixed = true;
    placed(car, wall, car.cage.fields.planBox[1]! + CLEAR_OF_BODY + wall.hx, 0, 0);
    partContact(car, wall, 10);
    return car.doorAngle(1);
  }

  it("when the car lies on its roof, then the wall shuts the door as far as it does with the car level", () => {
    const level = shutTo(0);
    expect(level, "control: the wall shuts the level car's door part way (rad)").toBeLessThan(OPEN - 0.1);
    expect(level, "control: it does not shut it whole (rad)").toBeGreaterThan(0.02);
    expect(shutTo(180)).toBeCloseTo(level, 6);
  });
});
