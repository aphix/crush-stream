import { describe, expect, it } from "vitest";
import { CAR_STYLE_IDS, type CarStyleId } from "./car-variants.ts";
import { builtFit, CarFit } from "./fit-read.test-util.ts";
import { carInFitState, type FitState } from "./fit-states.test-util.ts";
import { HIDDEN_CM2 } from "./fit-table.test-util.ts";

const NOSE_HITS: readonly FitState[] = ["corner light", "front hard"];
/** The most (cm²) more than as built that may show before a part after such a hit, by its kind. */
const GRILLE_CM2 = 105;
const LAMP_CM2 = 120;

const cars = new Map<string, CarFit>();

function dented(id: CarStyleId, state: FitState): CarFit {
  const known = cars.get(`${id} ${state}`);
  if (known) return known;
  const fit = new CarFit(id, state, carInFitState(id, state));
  cars.set(`${id} ${state}`, fit);
  return fit;
}

/** What shows before each `kind` of `id` after `state`, more than as built: its grille, or the lamps it binds to its body's skin, not those on a lid or a bumper. */
function shownBefore(id: CarStyleId, state: FitState, kind: string): { part: string; cm2: number; at: string }[] {
  const fit = dented(id, state);
  const parts = fit.held.filter((held) => held.kind === kind && (kind === "grille" || held.on.includes("body")));
  expect(parts.length, `the control: each ${kind} on the ${id}`).toBeGreaterThan(0);
  return parts.flatMap(({ part }) => {
    const { note, through } = fit.rows(part)[0]!;
    expect(note, `the control: ${part} is read`).toBe("");
    return through === null ? [] : [{ part, cm2: through.fault, at: through.at.map((v) => v.toFixed(3)).join() }];
  });
}

describe("given a car of each style whose nose took a light corner hit, or a hard one", () => {
  for (const [kind, most] of [["grille", GRILLE_CM2], ["lamp", LAMP_CM2]] as const) {
    for (const id of CAR_STYLE_IDS) {
      it(`when each ${kind} of the ${id} is looked at, then no more than ${most} cm² shows before it that did not as built`, () => {
        for (const state of NOSE_HITS) {
          for (const { part, cm2, at } of shownBefore(id, state, kind)) expect(cm2, `${id}, ${state}: cm² before the ${part}, first at ${at}`).toBeLessThanOrEqual(most);
        }
      });
    }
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
