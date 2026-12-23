import { describe, expect, it, vi } from "vitest";
import * as THREE from "three";
import { CAR_STYLE_IDS, type CarStyleId } from "./car-variants.ts";
import { CarFit } from "./fit-read.test-util.ts";
import { carInFitState } from "./fit-states.test-util.ts";
import { CRASH_BAR_HALF } from "./interior-geometry.ts";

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
/** The same with the bumpers, lids, doors and light bar torn off after a light hit at each end: the front bar, the rear bar, the engine bay.
 * The monster's 114: nothing hides its bar from below once the bumper is gone, and a corner hit turns it 5 degrees with its masses (10 and 1 cm back), which shows more of it from low before one corner and less from its side. */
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

describe("given a hatchback whose nose corner a wall has crushed, its crash bars fitted", () => {
  const fitted = () => {
    const car = carInFitState("hatchback", "corner hard");
    car.flushDeferredSkin();
    car.updateSkin();
    const cabin = car["cabin"];
    const spied = vi.spyOn(cabin, "fitBar");
    /** The bars fitted since the last look: 1 the front one, 2 the rear. */
    const fits = (): string => {
      const which = spied.mock.calls.map(([k]) => k).join();
      spied.mockClear();
      return which;
    };
    return { car, cabin, fits };
  };
  const standing = ({ cabin }: ReturnType<typeof fitted>): string => cabin["under"].map(({ matrix }) => matrix.elements.join()).join(" ");

  it("when frames pass in which neither its masses nor its skin moved, then no bar is fitted again and each stands to the last bit where a fit puts it", () => {
    const wreck = fitted();
    for (let frame = 0; frame < 5; frame++) wreck.car.updateSkin();
    expect(wreck.fits(), "bars fitted over 5 frames").toBe("");
    const stood = standing(wreck);
    for (const { from } of wreck.cabin["fits"]) from.fill(NaN);
    wreck.car.updateSkin();
    expect(wreck.fits(), "the control: with nothing kept both are fitted").toBe("1,2");
    expect(standing(wreck), "where a fit puts them").toBe(stood);
  });

  it("when a mass of its front bumper moves, or a corner of the skin before that bar, then the front bar alone is fitted, once", () => {
    const { car, cabin, fits } = fitted();
    car.deform.massLocal("bumperFL").z -= 0.02;
    expect(cabin.bars[0]!.showIf!(), "the control: the front bar is in view").toBe(true);
    const fit = (): boolean => cabin.fit(car.deform, car.skinSerial);
    expect([fit(), fit()], "whether a bar in view moved, on each of 2 frames").toEqual([true, false]);
    expect(fits(), "after the mass moved, over 2 frames").toBe("1");
    const skin = car.body.geometry.getAttribute("position").array;
    skin[cabin["shells"][0]!.reads[0]! + 2]! -= 0.05;
    fit();
    expect(fits(), "before that write of the skin is counted: its corners are not read").toBe("");
    car.deform.skinWrites++;
    fit();
    fit();
    expect(fits(), "after the skin moved, over 2 frames").toBe("1");
  });
});

describe("given an undented hatchback, its skin well before its crash bar", () => {
  it("when the left mass of its front bumper goes in alone, then the bar's left end goes in further than its right", () => {
    const car = carInFitState("hatchback", "built");
    const [bar] = car["cabin"].bars;
    /** The z (m) of the bar's left (-x) and right end. */
    const ends = (): number[] => [-1, 1].map((side) => new THREE.Vector3(side * CRASH_BAR_HALF, 0, 0).applyMatrix4(bar!.matrix).z);
    car["cabin"].fit(car.deform, car.skinSerial);
    const before = ends();
    const [left, right] = [car.deform.massRest("bumperFL").x, car.deform.massRest("bumperFR").x];
    expect(left, "the control: that mass is the left one").toBeLessThan(right);
    car.deform.massLocal("bumperFL").z -= 0.1;
    car["cabin"].fit(car.deform, car.skinSerial);
    const wentIn = ends().map((z, side) => before[side]! - z);
    expect(wentIn[0]! - wentIn[1]!, "how much further in the left end went (m)").toBeGreaterThan(0.05);
  });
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

  it("when the bumper tears off, then the grille flies on it", () => {
    const { car, bumper, grille } = hung();
    car.group.updateMatrixWorld(true);
    expect(offBumper({ car, bumper, grille }), "the control: it was drawn on the nose, off its bumper (m)").toBeGreaterThan(0.02);
    car["detachPart"](bumper, 0, new THREE.Vector3());
    bumper.object.updateMatrixWorld(true);
    expect(grille.loose && grille["stand"] === null, "loose, on its bumper").toBe(true);
    expect(offBumper({ car, bumper, grille }), "off its bumper (m)").toBeLessThan(1e-9);
  });
});
