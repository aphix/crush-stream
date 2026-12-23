import { describe, expect, it } from "vitest";
import * as THREE from "three";
import { firstMismatch } from "../kernel/compare-arrays.test-util.ts";
import type { CarStyleId } from "./car-variants.ts";
import type { DeformableCar } from "./car.ts";
import { CarFit } from "./fit-read.test-util.ts";
import { carInFitState, type FitState } from "./fit-states.test-util.ts";
import { rideDoorCard } from "./seat-ride.ts";

/** A flat door face 0.6 m high and 0.9 m long at x 0.8, a vertex every 0.1 m, and it dented by `dent` (m, inward) at each y, z. */
function dentedFace(dent: (y: number, z: number) => number): { face: Int32Array; rest: number[]; now: number[] } {
  const rest: number[] = [];
  const now: number[] = [];
  for (let r = 0; r <= 6; r++) {
    for (let c = 0; c <= 9; c++) {
      const [y, z] = [r / 10, c / 10];
      rest.push(0.8, y, z);
      now.push(0.8 - dent(y, z), y, z);
    }
  }
  return { face: Int32Array.from({ length: rest.length / 3 }, (_, i) => i), rest, now };
}

/** The furthest (m) a card riding by `ride` stands out of, and in from, the dented face, more than as built. */
function cardOff({ rest, now }: { rest: number[]; now: number[] }, ride: THREE.Matrix4): { out: number; in: number } {
  let [out, inward] = [-Infinity, -Infinity];
  for (let i = 0; i < now.length; i += 3) {
    const card = new THREE.Vector3(rest[i]!, now[i + 1]!, now[i + 2]!).applyMatrix4(ride).x;
    out = Math.max(out, card - now[i]!);
    inward = Math.max(inward, now[i]! - card);
  }
  return { out, in: inward };
}

describe("given a right door's card behind its dented skin", () => {
  it("when the dent leans the skin in from 2 cm at one end to 20 cm at the other, then the card leans with it and stands within 0.1 mm of where it stood under it", () => {
    const door = dentedFace((_, z) => 0.02 + 0.2 * z);
    const ride = new THREE.Matrix4();
    rideDoorCard(door.face, 1, door.rest, door.now, 0, ride);
    const off = cardOff(door, ride);
    expect(off.out, "m the card stands out of the skin").toBeLessThanOrEqual(1e-4);
    expect(off.in, "m the card stands in from the skin").toBeLessThanOrEqual(1e-4);
  });

  it("when one spot of the skin is pushed in 15 cm, then no point of the card stands out of the skin", () => {
    const door = dentedFace((y, z) => 0.15 * Math.max(0, 1 - Math.hypot(y - 0.3, z - 0.7) / 0.25));
    const ride = new THREE.Matrix4();
    const gap = rideDoorCard(door.face, 1, door.rest, door.now, 0, ride);
    const off = cardOff(door, ride);
    expect(off.out, "m the card stands out of the skin").toBeLessThanOrEqual(1e-9);
    expect(off.in, "m it stands in: what the ride says").toBeCloseTo(gap, 9);
  });
});

/** How far (cm) a part may move off or into what it sits on in a dent. */
const RIDES_CM = 2;
/** A door card is one flat piece under a skin with a hole in it: the furthest (cm) it may stand in from that skin at the worst hit. */
const CARD_CM = 12;

const RIDERS: readonly [part: string, style: CarStyleId, state: FitState, most: number][] = [
  ["left door card", "pickup", "side hard", CARD_CM],
  ["wipers", "monster", "corner hard", RIDES_CM],
  ["wipers", "coupe", "side light", RIDES_CM],
  ["right mirror", "coupe", "side light", RIDES_CM],
  ["right mirror", "sedan", "side light", RIDES_CM],
  ["light bar", "police", "side hard", RIDES_CM],
];

describe("given a car whose parts sit on panels a crash dents", () => {
  for (const [part, style, state, most] of RIDERS) {
    it(`when the ${style} takes a ${state} hit, then its ${part} has moved no more than ${most} cm off or into what it sits on`, () => {
      const { note, fit } = new CarFit(style, state, carInFitState(style, state)).rows(part)[0]!;
      expect(note, "why it was not read").toBe("");
      expect(Math.abs(fit!.moved.cm), `cm the ${style}'s ${part} moved, at ${fit!.moved.at.join()}`).toBeLessThanOrEqual(most);
    });
  }

  it("when a mirror is torn off a dented door, then it starts where its hinge has it, to the bit, wherever the dent had carried the drawn one", () => {
    const start = (carried: boolean): number[] => {
      const car: DeformableCar = carInFitState("coupe", "side light");
      const ride = car["mirrorRides"][1]!;
      expect(ride.length(), "the control: m the dent carried the drawn mirror").toBeGreaterThan(0.01);
      if (!carried) ride.set(0, 0, 0);
      const mirror = car["mirrorParts"][1]!;
      car.breakMirror(1, new THREE.Vector3());
      expect(mirror.detached, "the control: it came off").toBe(true);
      return [...mirror.object.position.toArray(), ...mirror.object.quaternion.toArray()];
    };
    expect(firstMismatch(start(true), start(false)), "the torn mirror's start").toBeUndefined();
  });
});
