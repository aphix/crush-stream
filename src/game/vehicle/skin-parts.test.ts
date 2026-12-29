import { describe, expect, it } from "vitest";
import * as THREE from "three";
import { DeformableCar } from "./car.ts";
import { CAR_STYLE_IDS, type CarStyleId } from "./car-variants.ts";
import { builtFit, CarFit } from "./fit-read.test-util.ts";
import { carInFitState } from "./fit-states.test-util.ts";
import { HIDDEN_CM2 } from "./fit-table.test-util.ts";
import { paint } from "./test-support.ts";
import { assignClass, STYLE_CLASS } from "./vehicle-classes.ts";

const HITS = ["corner light", "corner hard", "front hard", "rear hard", "side light", "beaten"] as const;
type Hit = (typeof HITS)[number];
const KINDS = ["grille", "lamp", "plate"] as const;
type Kind = (typeof KINDS)[number];

/** The most skin (cm²) that may show before a grille, a lamp and a plate after each hit, more than as built: the worst measured of each style, rounded up, 1 where none was. Null: the style has no such part. */
const SHOWN_CM2: Record<CarStyleId, Partial<Record<Hit, readonly [grille: number, lamp: number, plate: number | null]>>> = {
  sedan: { "corner light": [1, 1, 1], "corner hard": [1, 1, 1], "front hard": [1, 1, 1], "rear hard": [1, 1, 1], beaten: [1, 1, 1] },
  hatchback: { "corner light": [1, 1, null], "corner hard": [1, 1, null], "front hard": [1, 1, null], "rear hard": [1, 1, null] },
  wagon: { "corner light": [1, 1, null], "corner hard": [1, 1, null], "front hard": [1, 1, null], "rear hard": [1, 1, null] },
  coupe: { "corner light": [1, 1, 1], "corner hard": [1, 6, 1], "front hard": [1, 1, 1], "rear hard": [1, 1, 1] },
  pickup: { "corner light": [1, 1, 1], "corner hard": [1, 1, 1], "front hard": [1, 1, 1], "rear hard": [1, 1, 1] },
  police: { "corner light": [1, 1, 1], "corner hard": [1, 1, 1], "front hard": [1, 1, 1], "rear hard": [1, 1, 1], beaten: [1, 1, 1] },
  monster: { "corner light": [1, 1, 1], "corner hard": [1, 1, 1], "front hard": [1, 1, 1], "rear hard": [1, 1, 1] },
};
/** The most of a head or tail lamp's lens (cm²) that may stand over 8 mm off the skin under it after each hit: the worst measured, rounded up. Rigid, the worst were 132, 12, 26, 149, 74, 44 and 125. */
const GAP_CM2: Record<CarStyleId, Partial<Record<Hit, number>>> = {
  sedan: { "corner light": 1, "corner hard": 1, "front hard": 1, "rear hard": 1, "side light": 1, beaten: 1 },
  hatchback: { "corner light": 1, "corner hard": 1, "front hard": 1, "rear hard": 1 },
  wagon: { "corner light": 1, "corner hard": 1, "front hard": 1, "rear hard": 1, beaten: 1 },
  coupe: { "corner light": 1, "corner hard": 1, "front hard": 1, "rear hard": 1 },
  pickup: { "corner light": 1, "corner hard": 1, "front hard": 1, "rear hard": 1 },
  police: { "corner light": 1, "corner hard": 1, "front hard": 1, "rear hard": 1, beaten: 1 },
  monster: { "corner light": 1, "corner hard": 1, "front hard": 1, "rear hard": 2 },
};
/** The furthest (mm) any vertex of a head and of a tail lamp's lens, its corners among them, may have come off or gone into the skin drawn nearest it since built, over the same hits: the worst measured, rounded up. The sedan's head lamps lie in a fold of the skin, that far under its other side. */
const CORNER_MM: Record<CarStyleId, readonly [head: number, tail: number]> = { sedan: [9, 7], hatchback: [1, 3], wagon: [1, 2], coupe: [1, 3], pickup: [1, 2], police: [2, 4], monster: [1, 9] };
/** Where each style shows more than that with nothing sunk. No plate does: none was seen to need the sinking. */
const BARE: Record<CarStyleId, readonly [Hit, Kind]> = {
  sedan: ["front hard", "lamp"],
  hatchback: ["corner hard", "lamp"],
  wagon: ["corner light", "grille"],
  coupe: ["corner hard", "lamp"],
  pickup: ["corner hard", "lamp"],
  police: ["beaten", "lamp"],
  monster: ["corner hard", "lamp"],
};

/**
 * The `id` after `hit`, as drawn or with nothing of its skin sunk. `classed`: lifted on its class's wheels; in none the monster lies on the road, which pushes its rear bumper up over the tail lamps.
 */
function dented(id: CarStyleId, hit: Hit, sunk: boolean, classed = false): CarFit {
  const built = new DeformableCar(paint(), new THREE.Scene(), null, id);
  if (classed) assignClass(built, STYLE_CLASS[id]);
  const car = carInFitState(id, hit, built);
  if (!sunk) {
    car["sink"].raise();
    car["sink"].lay = () => {};
  }
  return new CarFit(id, hit, car);
}

/** What shows before each `kind` of `fit`'s car, more than as built: its grille, its plate, or the lamps it binds to its body's skin, not those on a lid or a bumper. */
function shownBefore(fit: CarFit, kind: Kind): { part: string; cm2: number; at: string }[] {
  return fit.held
    .filter((held) => held.kind === kind && (kind !== "lamp" || held.on.includes("body")))
    .map(({ part }) => {
      const { note, through } = fit.rows(part)[0]!;
      expect(note, `the control: ${part} is read`).toBe("");
      return { part, cm2: through?.fault ?? 0, at: through?.at.map((v) => v.toFixed(3)).join() ?? "" };
    });
}

const LAMPED = new Map<string, CarFit>();
/** The `id` after `hit` as its lamps are read, once for all rows: the monster in its class. */
function lampedFit(id: CarStyleId, hit: Hit): CarFit {
  const known = LAMPED.get(`${id} ${hit}`) ?? dented(id, hit, true, id === "monster");
  LAMPED.set(`${id} ${hit}`, known);
  return known;
}

/** Each part of the `id` after `hit` shows no more than its style's figure. */
function expectHeld(id: CarStyleId, hit: Hit): void {
  const ofLamps = lampedFit(id, hit);
  const fit = id === "monster" ? dented(id, hit, true) : ofLamps;
  for (const [k, kind] of KINDS.entries()) {
    const most = SHOWN_CM2[id][hit]![k] ?? null;
    const shown = shownBefore(kind === "lamp" ? ofLamps : fit, kind);
    expect(shown.length > 0, `the control: the ${id} has a ${kind} to read`).toBe(most !== null);
    for (const { part, cm2, at } of shown) expect(cm2, `${id}, ${hit}: cm² before the ${part}, first at ${at}`).toBeLessThanOrEqual(most ?? 0);
  }
}

describe("given a car of each style after a light corner hit, or a hard one on its corner, its nose or its tail, the sedan and the police car after four in a row too", () => {
  for (const id of CAR_STYLE_IDS) {
    // mutation: sed -i 's/^const TAIL_PROUD_M = 0.0054;/const TAIL_PROUD_M = 0;/' src/game/vehicle/car.ts
    it(`when the ${id}'s grille, lamps and plate are looked at, then no more skin shows before each than its style's worst, and more would with nothing sunk`, () => {
      for (const hit of HITS) if (SHOWN_CM2[id][hit]) expectHeld(id, hit);
      const [hit, kind] = BARE[id];
      const bare = Math.max(...shownBefore(dented(id, hit, false, id === "monster" && kind === "lamp"), kind).map(({ cm2 }) => cm2));
      expect(bare, `the control: ${id}, ${hit}: cm² before a ${kind} with nothing sunk`).toBeGreaterThan(SHOWN_CM2[id][hit]![KINDS.indexOf(kind)]! + 3);
    });
  }
});

describe("given a car of each style after the same hits, the sedan after a light one on its flank and the wagon after four in a row too", () => {
  for (const id of CAR_STYLE_IDS) {
    // mutation: sed -i '/^    this.bendLamps("head");/d; /^    this.bendLamps("tail");/d' src/game/vehicle/car.ts
    it(`when the ${id}'s lenses are looked at, then no more of any stands over 8 mm off the skin under it than its style's worst, nor any corner further off than its worst`, () => {
      for (const [hit, most] of Object.entries(GAP_CM2[id]) as [Hit, number][]) {
        const fit = lampedFit(id, hit);
        const lamps = fit.held.filter(({ part }) => /^(head|tail) /.test(part));
        expect(lamps.length, "the control: a head and a tail lamp a side").toBe(4);
        for (const { part } of lamps) {
          const { through, off } = fit.rows(part)[1]!;
          expect(through, `the control: the ${part}'s lens is looked at`).not.toBeNull();
          expect(through!.fault, `${id}, ${hit}: cm² of the ${part}'s lens off its skin`).toBeLessThanOrEqual(most);
          expect(off * 10, `${id}, ${hit}: mm the worst corner of the ${part}'s lens is off its skin`).toBeLessThanOrEqual(CORNER_MM[id][part.startsWith("head") ? 0 : 1]);
        }
      }
    });
  }
});

describe("given a coupe after a light hit on its left front corner", () => {
  // mutation: sed -i 's/^const RIM_RUN = 0.012;/const RIM_RUN = Infinity;/' src/game/vehicle/part-variants.ts
  it("when its head lamps are looked at, then at most 1 cm² of the skin shows between each lens and its bezel: the bezel bends with the lens", () => {
    const fit = lampedFit("coupe", "corner light");
    for (const lamp of ["head l", "head r"]) {
      const { part, through } = fit.rows(`${lamp} lamp`)[2]!;
      expect(part, "the control: the lamp's own layers are read").toBe(`${lamp} lamp, its layers`);
      expect(through!.fault, `cm² between the ${lamp} lens and its bezel`).toBeLessThanOrEqual(1);
    }
  });
});

describe("given a wagon and a sedan hit on the nose, a corner, the nose again and the flank", () => {
  for (const [id, most] of [["wagon", 1], ["sedan", 5]] as const) {
    it(`when the tail lamps' shares on the ${id}'s boot lid are looked at, then at most ${most} cm² of the lid shows before each: held by one facet of it, one of the wagon's had 24`, () => {
      const fit = lampedFit(id, "beaten");
      const shares = fit.held.filter(({ part }) => /^boot [lr] lamp$/.test(part));
      expect(shares.length, "the control: a share a side").toBe(2);
      for (const { part } of shares) expect(fit.rows(part)[0]!.through?.fault ?? 0, `${id}: cm² of the lid before the ${part}`).toBeLessThanOrEqual(most);
    });
  }
});

describe("given a car of each style as built", () => {
  for (const id of CAR_STYLE_IDS) {
    it(`when the ${id}'s grille is looked at from straight ahead, then no skin shows between its bars`, () => {
      const { through } = builtFit(id).rows("grille")[0]!;
      expect(through, "the control: the grille is looked at").not.toBeNull();
      expect(through!.cm2, `${id} grille as built: cm² of skin before it`).toBeLessThanOrEqual(HIDDEN_CM2);
    });
  }
});
