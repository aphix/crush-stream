import { describe, expect, it } from "vitest";
import * as THREE from "three";
import { trianglesOf } from "../kernel/surface-faces.test-util.ts";
import { hollowIn } from "../kernel/surface-view.test-util.ts";
import { CAR_STYLE_IDS } from "./car-variants.ts";
import { type Hollow, ON_CAR, onCarBacks, TORN_FROM, tornBacks, wheelBacks } from "./fit-backs.test-util.ts";

/** The most (cm²) a part may be seen through from any one eye. */
const SEEN_THROUGH = 5;
/** Those with a gap of their own, off the car and on it: the most measured, rounded up. */
const KNOWN: Readonly<Record<string, number>> = {
  // A corner of the hood's turned edge.
  "off, monster hood": 8,
  "on, monster hood": 10,
  // A gap in the hatch's edge, seen from above.
  "off, hatchback trunk": 17,
  // A door bent by a hard side hit, low at its front edge.
  "on, pickup doorL": 29,
  // Snug bumpers, which draw no inside: into the hatchback's from above after a hard side hit, and behind the monster's, which stand clear of a lifted body, from low beside its wheels (the front's most after a side hit).
  "on, hatchback bumperR": 50,
  "on, monster bumperF": 184,
  "on, monster bumperR": 37,
};

const limitOf = ({ style, state, part }: Hollow): number => KNOWN[`${state.startsWith("on,") ? "on" : "off"}, ${style} ${part}`] ?? SEEN_THROUGH;
const told = (found: readonly Hollow[]): string[] => found.filter((one) => one.cm2 > limitOf(one)).map(({ part, cm2, of, at, toEye }) => `${part}: ${cm2.toFixed(0)} of ${of.toFixed(0)} cm² at ${at.map((v) => v.toFixed(2)).join()} from ${toEye.map((v) => v.toFixed(2)).join()}`);

describe("given a 10 cm box looked at from above", () => {
  const box = trianglesOf(new THREE.BoxGeometry(0.1, 0.1, 0.1));
  const up = new THREE.Vector3(0, 1, 0);
  /** The box's sides in their order: +x, -x, +y (its top), -y, +z, -z, two triangles each. */
  const open = box.filter((_, k) => Math.floor(k / 18) !== 2);

  it("when it is closed, then nothing is seen through; when its top is off, then most of its 100 cm² is; when its floor has an inside, then nothing is", () => {
    expect(hollowIn(box, box, up).cm2, "closed (cm²)").toBe(0);
    const { cm2 } = hollowIn(open, open, up);
    expect(cm2, "open (cm²)").toBeGreaterThan(75);
    expect(cm2, "open (cm²)").toBeLessThanOrEqual(110);
    const floor = open.slice(36, 54);
    const lined = [...open];
    for (let t = 0; t < floor.length; t += 9) lined.push(...floor.slice(t, t + 3), ...floor.slice(t + 6, t + 9), ...floor.slice(t + 3, t + 6));
    expect(hollowIn(lined, lined, up).cm2, "with an inside to its floor (cm²)").toBe(0);
  });
});

describe("given every part that can come off a car", () => {
  for (const id of CAR_STYLE_IDS) {
    for (const from of TORN_FROM) {
      it(`when the ${id}'s are torn off ${from === "built" ? "undented" : `after a ${from} hit`}, then none is seen through from any side by more than its limit`, () => {
        const found = tornBacks(id, from);
        expect(found.length, "the control: parts read").toBeGreaterThanOrEqual(10);
        expect(told(found)).toEqual([]);
      });
    }

    it(`when the ${id}'s wheel is off its hub, then neither the near nor the far one is seen through by more than ${SEEN_THROUGH} cm² from any side`, () => {
      expect(told(wheelBacks(id))).toEqual([]);
    });
  }
});

describe("given every part that is still on a car", () => {
  for (const id of CAR_STYLE_IDS) {
    for (const state of ON_CAR) {
      it(`when the ${id} is ${state === "stripped" ? "stripped of its lids and doors" : state === "open" ? "open" : `hit ${state}`}, then none of its parts is seen through from over the road by more than its limit`, () => {
        const found = onCarBacks(id, state);
        expect(found.length, "the control: parts read").toBeGreaterThan(0);
        expect(told(found)).toEqual([]);
      });
    }
  }
});
