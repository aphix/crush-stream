import { describe, expect, it } from "vitest";
import * as THREE from "three";
import { runWall } from "../contact/crash-scenarios.test-util.ts";
import { firstMismatch } from "../kernel/compare-arrays.test-util.ts";
import { DeformableCar } from "./car.ts";
import { CAR_STYLE_IDS } from "./car-variants.ts";
import { restPointsPlainly, shellPoints } from "./rest-points.test-util.ts";
import { paint } from "./test-support.ts";

/** A hit on a corner of the car at this speed (km/h) over this share of its width dents its end and leaves most parts on. */
const DENT_KPH = 24;
const CORNER = 0.4;

/** The contact points of every part still on `car`, each torn off it, by its name; each held to the plain search over what it draws. */
function tornPoints(car: DeformableCar, note: string): Map<string, number[]> {
  const out = new Map<string, number[]>();
  for (const part of car["parts"]) {
    if (part.detached) continue;
    car["detachPart"](part, 0, new THREE.Vector3());
    const { shape, object } = part;
    // A mirror and the light bar fly as their box, as does a part whose box has no empty corner.
    if (!shape.shell || shape.box) continue;
    const points = Array.from(shape.points);
    expect(firstMismatch(points, restPointsPlainly(shellPoints(object), shape.centre)), `${note}, ${part.name}: its contact points against the plain search's`).toBeUndefined();
    out.set(part.name, points);
  }
  return out;
}

describe("given every part torn off a car, whose contact points are the drawn points it would rest on", () => {
  for (const id of CAR_STYLE_IDS) {
    it(`when each of the ${id}'s is torn off undented, and off one hit on a front and on a rear corner, then its points are to the bit those of the search that makes every face anew`, () => {
      const made = (hit: "front" | "rear" | null): DeformableCar => {
        const car = new DeformableCar(paint(), new THREE.Scene(), null, id);
        if (hit !== null) runWall(DENT_KPH, CORNER, hit, { car });
        return car;
      };
      const whole = tornPoints(made(null), `${id} undented`);
      // The mirrors and the light bar aside, a car has twelve parts to tear; a tailgate or a lid may fill its box.
      expect(whole.size, `${id}: parts read undented`).toBeGreaterThanOrEqual(10);
      for (const hit of ["front", "rear"] as const) {
        const dented = tornPoints(made(hit), `${id} hit on its ${hit}`);
        // One with no points undented (a flat tailgate fills its box) flies as its shell only for its dent.
        const moved = [...dented].filter(([name, points]) => {
          const before = whole.get(name);
          return before === undefined || firstMismatch(points, before) !== undefined;
        });
        expect(moved.length, `the control: parts the ${hit} hit dented, of ${dented.size} read`).toBeGreaterThan(0);
      }
    });
  }
});
