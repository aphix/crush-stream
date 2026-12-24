import { describe, expect, it, vi } from "vitest";
import * as THREE from "three";
import { carLayout } from "../net/car-pose.ts";
import { makeCarFrame } from "../net/codec.ts";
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
  /** `bareRear`: its rear bumper torn off too, so both bars are in view; else the rear one is hidden. */
  const fitted = (bareRear = false) => {
    const car = carInFitState("hatchback", "corner hard");
    if (bareRear) car["detachPart"](car["bumperParts"][1], 0, new THREE.Vector3());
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
    const wreck = fitted(true);
    expect(wreck.cabin.bars.every((bar) => bar.showIf!()), "the control: both bars are in view").toBe(true);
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

  it("when a mass of its rear bumper moves and the skin is written while that bumper hides its bar, then the bar is not fitted; when the bumper is off, then it is", () => {
    const { car, cabin, fits } = fitted();
    expect(cabin.bars[1]!.showIf!(), "the control: the rear bar is hidden").toBe(false);
    car["raiseSkin"]();
    car.deform.massLocal("bumperRL").z += 0.02;
    car.deform.skinWrites++;
    cabin.fit(car.deform, car.skinSerial);
    expect(fits(), "bars fitted while the rear one is hidden").toBe("");
    car["detachPart"](car["bumperParts"][1], 0, new THREE.Vector3());
    car.updateSkin();
    expect(fits(), "bars fitted with the rear one in view").toContain("2");
  });

  it("when its masses move by a rounding error, then no bar is fitted and no part counts as moved", () => {
    const { car, fits } = fitted();
    for (const name of ["bumperFL", "bumperFR"] as const) {
      const at = car.deform.massLocal(name);
      const was = at.clone();
      at.addScalar(1e-13);
      expect(at.x !== was.x && at.z !== was.z, `the control: ${name} is off its last place to the bit`).toBe(true);
    }
    const writes = car.partWrites;
    car["fitInterior"]();
    expect(fits(), "bars fitted").toBe("");
    expect(car.partWrites - writes, "poses counted as written").toBe(0);
  });
});

describe("given a guest's wagon drawn from its host's, its nose crushed and its front crash bar still hidden", () => {
  it("when the host's front bumper tears off with no new dent, then the guest's bar stands where a fit puts it", () => {
    const [host, guest] = [carInFitState("wagon", "corner hard"), carInFitState("wagon", "built")];
    const send = (): void => {
      const frame = makeCarFrame(carLayout(host));
      host.deform.readNetState(frame.deform);
      host.readPartNetState(frame.parts);
      guest.takeNetState(frame.deform, frame.parts);
    };
    send();
    guest.drawNetSkin();
    const [bar] = guest["cabin"].bars;
    expect(bar!.showIf!(), "the control: hidden before").toBe(false);
    host["detachPart"](host["bumperParts"][0], 0, new THREE.Vector3());
    send();
    expect([bar!.showIf!(), guest.deform.skinOwed], "the control: in view now, and no skin owed that would fit it").toEqual([true, false]);
    const [z, turn] = [bar!.position.z, bar!.rotation.y];
    guest["raiseSkin"]();
    guest["fitInterior"]();
    expect(Math.abs(bar!.rotation.y), "the control: a fit turns it (rad)").toBeGreaterThan(0.01);
    expect(Math.abs(turn - bar!.rotation.y), "how far it was turned from where a fit puts it (rad)").toBeLessThan(1e-9);
    expect(Math.abs(z - bar!.position.z), "how far it stood from where a fit puts it (m)").toBeLessThan(1e-9);
  });
});

describe("given a hatchback, whose grille stands up to 3 mm out of a dented nose", () => {
  /** How far (m) its grille stands out of where its front bumper has it. */
  const standsOut = (car: ReturnType<typeof carInFitState>): number => car["grilleStand"].position.z - new THREE.Vector3().setFromMatrixPosition(car["coverPoses"][0]).z;

  it("when its tail is hit, then its grille does not move out", () => {
    const car = carInFitState("hatchback", "rear hard");
    expect(car.deform.skinBaked, "the control: it is dented").toBe(true);
    expect(standsOut(car), "how far out (m)").toBe(0);
  });

  it("when its front bumper is a millimetre back, then its grille stands that millimetre out; 10 back, then the whole 3", () => {
    const car = carInFitState("hatchback", "built");
    const back = (m: number): number => {
      for (const name of ["bumperFL", "bumperFR"] as const) car.deform.massLocal(name).z = car.deform.massRest(name).z - m;
      car["posePart"](car["bumperParts"][0]);
      return standsOut(car);
    };
    expect(back(0.001), "out at 1 mm back (m)").toBeCloseTo(0.001, 9);
    expect(back(0.01), "out at 10 mm back (m)").toBeCloseTo(car.style.grille!.dentedOut!, 9);
  });
});

describe("given an undented hatchback with its front bumper off, its skin well before its crash bar", () => {
  it("when the left mass of its front bumper goes in alone, then the bar's left end goes in further than its right", () => {
    const car = carInFitState("hatchback", "built");
    car["detachPart"](car["bumperParts"][0], 0, new THREE.Vector3());
    const [bar] = car["cabin"].bars;
    expect(bar!.showIf!(), "the control: the bar is in view").toBe(true);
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
