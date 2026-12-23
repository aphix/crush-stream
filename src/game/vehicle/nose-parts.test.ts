import { describe, expect, it } from "vitest";
import * as THREE from "three";
import { growDrawn } from "./car-parts.ts";
import { CAR_STYLE_IDS, type CarStyleId } from "./car-variants.ts";
import { CarFit } from "./fit-read.test-util.ts";
import { carInFitState } from "./fit-states.test-util.ts";

const HITS = ["corner hard", "beaten"] as const;
type Hit = (typeof HITS)[number];

/** After each hit: the most (cm²) of a grille's opening that may be bare, and of the front crash bar that may show before the nose (null: its bumper hides it), more than as built: the measured worst, rounded up.
 * A sedan's and a police car's grille stands half in the bumper's cover and hangs with it. */
const MOST: Record<CarStyleId, Record<Hit, readonly [bare: number, bar: number | null]>> = {
  sedan: { "corner hard": [60, 1], beaten: [142, 36] },
  hatchback: { "corner hard": [1, 10], beaten: [1, 28] },
  wagon: { "corner hard": [1, null], beaten: [1, null] },
  coupe: { "corner hard": [7, 1], beaten: [113, 10] },
  pickup: { "corner hard": [92, 2], beaten: [210, 3] },
  police: { "corner hard": [238, null], beaten: [316, 6] },
  monster: { "corner hard": [5, null], beaten: [61, null] },
};
/** The same with the bumpers, lids, doors and light bar torn off after a light hit at each end: the front bar, the rear bar, the engine bay. */
const TORN: Record<CarStyleId, readonly [front: number, rear: number, bay: number]> = {
  sedan: [7, 1, 35],
  hatchback: [7, 5, 107],
  wagon: [5, 6, 34],
  coupe: [1, 8, 21],
  pickup: [2, 2, 150],
  police: [1, 1, 42],
  monster: [114, 26, 257],
};

/** What of `part` shows of `fit`'s car that should not (cm², more than as built); `at`: which of its rows. Null while the game does not draw it. */
function shown(fit: CarFit, part: string, at = 0): number | null {
  const { note, through } = fit.rows(part)[at]!;
  if (note === "not drawn, its panel shut") return null;
  expect(note, `the control: ${part} is read`).toBe("");
  return through!.fault;
}

describe("given a car of each style after a hard corner hit, and after four hits in a row", () => {
  for (const id of CAR_STYLE_IDS) {
    it(`when the ${id}'s nose is looked at, then no more of its grille's opening is bare, and no more of its crash bar shows, than its style's worst`, () => {
      for (const hit of HITS) {
        const fit = new CarFit(id, hit, carInFitState(id, hit));
        const [bare, bar] = MOST[id][hit];
        expect(shown(fit, "grille", 1), `${id}, ${hit}: cm² of the grille's opening bare`).toBeLessThanOrEqual(bare);
        const seen = shown(fit, "front crash bar");
        expect(seen === null, `the control: ${id}, ${hit}: whether its bumper hides the bar`).toBe(bar === null);
        expect(seen ?? 0, `${id}, ${hit}: cm² of crash bar before the nose`).toBeLessThanOrEqual(bar ?? 0);
      }
    });

    it(`when the ${id}'s bumpers and lids are torn off after light hits, then no more of its crash bars and engine bay shows than its style's worst`, () => {
      const fit = new CarFit(id, "torn", carInFitState(id, "torn"));
      for (const [k, part] of ["front crash bar", "rear crash bar", "engine bay"].entries()) {
        const seen = shown(fit, part);
        expect(seen, `the control: the ${part} is drawn`).not.toBeNull();
        expect(seen, `${id}: cm² of ${part} more than as built`).toBeLessThanOrEqual(TORN[id][k]!);
      }
    });
  }
});

describe("given a hatchback whose bumper hangs after four hits, its grille left on the nose", () => {
  const hung = () => {
    const car = carInFitState("hatchback", "beaten");
    const [bumper] = car["bumperParts"];
    return { car, bumper, grille: car["fittingOf"](0) };
  };
  /** How far (m) the grille's origin is drawn from where the bumper would carry it. */
  const offBumper = ({ bumper, grille }: ReturnType<typeof hung>): number =>
    new THREE.Vector3().setFromMatrixPosition(grille.matrixWorld).distanceTo(new THREE.Vector3().setFromMatrixPosition(new THREE.Matrix4().multiplyMatrices(bumper.object.matrixWorld, grille.matrix)));

  it("when the dummies' world asks for the bumper's box, then it has the grille on the bumper, and the grille is drawn on the nose after", () => {
    const { car, bumper, grille } = hung();
    car.group.updateMatrixWorld(true);
    expect(offBumper({ car, bumper, grille }), "the control: the grille is drawn off its bumper (m)").toBeGreaterThan(0.02);
    const box = new THREE.Box3();
    car.partBox(car.partList.indexOf(bumper), box);
    expect(offBumper({ car, bumper, grille }), "after the box was read (m)").toBeGreaterThan(0.02);
    grille.standOn(null);
    bumper.object.updateWorldMatrix(true, true);
    const carried = new THREE.Box3();
    growDrawn(bumper.object, carried, bumper.object.matrixWorld.clone().invert());
    expect([...box.min.toArray(), ...box.max.toArray()].join(), "the box with the grille on the bumper").toBe([...carried.min.toArray(), ...carried.max.toArray()].join());
  });

  it("when the bumper tears off, then the grille flies on it", () => {
    const { car, bumper, grille } = hung();
    expect(grille.stands, "the control: it stood on the nose").toBe(true);
    car["detachPart"](bumper, 0, new THREE.Vector3());
    bumper.object.updateMatrixWorld(true);
    expect(grille.loose && !grille.stands, "loose, on its bumper").toBe(true);
    expect(offBumper({ car, bumper, grille }), "off its bumper (m)").toBeLessThan(1e-9);
  });
});
