import { describe, expect, it } from "vitest";
import * as THREE from "three";
import { trianglesOf } from "../kernel/surface-faces.test-util.ts";
import { hollowIn } from "../kernel/surface-view.test-util.ts";
import { CAR_STYLE_IDS } from "./car-variants.ts";
import { type Hollow, ON_CAR, onCarBacks, TORN_FROM, tornBacks, wheelBacks } from "./fit-backs.test-util.ts";

/** The most (cm²) a part may be seen through from any one eye. */
const SEEN_THROUGH = 5;
/**
 * Those with a gap of their own, by part and state: what each measured, rounded up; in any other state a part has the common limit.
 * TODO-MEASURE: all were measured before the grilles and crash bars were held to the nose (round 25); `front light`, `rear light` and `beaten` are not measured yet.
 */
const KNOWN: Readonly<Record<string, number>> = {
  // A corner of the hood's turned edge.
  "monster hood, torn whole": 7,
  "monster hood, torn, corner hard": 8,
  "monster hood, torn, rear hard": 7,
  "monster hood, torn, side hard": 8,
  "monster hood, on, open": 10,
  // A gap in the hatch's edge, seen from above.
  "hatchback trunk, torn whole": 17,
  "hatchback trunk, torn, side hard": 13,
  // Bent by the hit, low at its front edge.
  "pickup doorL, on, side hard": 29,
  // Snug bumpers, which draw no inside, on a lifted body they stand clear of: seen from low beside its wheels.
  "monster bumperF, on, open": 18,
  "monster bumperF, on, rear hard": 42,
  "monster bumperR, on, open": 26,
  "monster bumperR, on, corner hard": 37,
  "monster bumperR, on, side hard": 31,
  // The same, its flank pushed in past the bumper's end.
  "monster bumperF, on, side hard": 184,
};

const limitOf = ({ style, state, part }: Hollow): number => KNOWN[`${style} ${part}, ${state}`] ?? SEEN_THROUGH;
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
