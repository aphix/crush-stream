import { describe, expect, it } from "vitest";
import { CAR_STYLE_IDS, type CarStyleId } from "./car-variants.ts";
import { builtFit, CarFit } from "./fit-read.test-util.ts";
import { carInFitState } from "./fit-states.test-util.ts";
import { HIDDEN_CM2 } from "./fit-table.test-util.ts";

const HITS = ["corner light", "corner hard", "front hard", "rear hard"] as const;
type Hit = (typeof HITS)[number];
const KINDS = ["grille", "lamp", "plate"] as const;
type Kind = (typeof KINDS)[number];

/** The most skin (cm²) that may show before a grille, a lamp and a plate after each hit, more than as built: the worst measured of each style, rounded up, 1 where none was. Null: the style has no such part. */
const SHOWN_CM2: Record<CarStyleId, Record<Hit, readonly [grille: number, lamp: number, plate: number | null]>> = {
  sedan: { "corner light": [1, 1, 1], "corner hard": [1, 1, 1], "front hard": [1, 2, 1], "rear hard": [1, 45, 1] },
  hatchback: { "corner light": [1, 96, null], "corner hard": [1, 173, null], "front hard": [1, 122, null], "rear hard": [1, 1, null] },
  wagon: { "corner light": [38, 3, null], "corner hard": [160, 23, null], "front hard": [160, 24, null], "rear hard": [1, 2, null] },
  coupe: { "corner light": [1, 16, 1], "corner hard": [1, 55, 1], "front hard": [1, 1, 17], "rear hard": [1, 1, 1] },
  pickup: { "corner light": [1, 17, 1], "corner hard": [1, 61, 1], "front hard": [1, 1, 1], "rear hard": [1, 1, 1] },
  police: { "corner light": [1, 1, 1], "corner hard": [1, 2, 1], "front hard": [1, 1, 1], "rear hard": [1, 1, 1] },
  monster: { "corner light": [1, 92, 1], "corner hard": [1, 154, 1], "front hard": [1, 57, 1], "rear hard": [1, 1, 1] },
};
/** Where each style shows more than that with nothing sunk: 77, 219, 576, 173, 25, 5 and 72 cm². No plate does: none was seen to need the sinking. */
const BARE: Record<CarStyleId, readonly [Hit, Kind]> = {
  sedan: ["front hard", "lamp"],
  hatchback: ["corner hard", "lamp"],
  wagon: ["corner light", "grille"],
  coupe: ["corner light", "lamp"],
  pickup: ["front hard", "lamp"],
  police: ["front hard", "lamp"],
  monster: ["front hard", "lamp"],
};

/** The `id` after `hit`, as drawn or with nothing of its skin sunk. */
function dented(id: CarStyleId, hit: Hit, sunk: boolean): CarFit {
  const car = carInFitState(id, hit);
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

/** Each part of the `id` after `hit` shows no more than its style's figure. */
function expectHeld(id: CarStyleId, hit: Hit): void {
  const fit = dented(id, hit, true);
  for (const [k, kind] of KINDS.entries()) {
    const most = SHOWN_CM2[id][hit][k] ?? null;
    const shown = shownBefore(fit, kind);
    expect(shown.length > 0, `the control: the ${id} has a ${kind} to read`).toBe(most !== null);
    for (const { part, cm2, at } of shown) expect(cm2, `${id}, ${hit}: cm² before the ${part}, first at ${at}`).toBeLessThanOrEqual(most ?? 0);
  }
}

describe("given a car of each style after a light corner hit, or a hard one on its corner, its nose or its tail", () => {
  for (const id of CAR_STYLE_IDS) {
    it(`when the ${id}'s grille, lamps and plate are looked at, then no more skin shows before each than its style's worst, and more would with nothing sunk`, () => {
      for (const hit of HITS) expectHeld(id, hit);
      const [hit, kind] = BARE[id];
      const bare = Math.max(...shownBefore(dented(id, hit, false), kind).map(({ cm2 }) => cm2));
      expect(bare, `the control: ${id}, ${hit}: cm² before a ${kind} with nothing sunk`).toBeGreaterThan(SHOWN_CM2[id][hit][KINDS.indexOf(kind)]! + 3);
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
