import { describe, expect, it } from "vitest";
import { blankNerve, CASE_KIND } from "./case-table.ts";
import type { Nerve } from "./offence-source.ts";
import { beatsCop, breathOf, type Edge, fallsOver, GETAWAY, getawayOf, runPaceOf, WILL, willOf } from "./suspect-will.ts";
import { COP_RUN_SPEED, CRIME_STREAM } from "./crime-constants.ts";
import { crimeDraw } from "./crime-draw.ts";

const DRAWS = 1000;
/** How many of a thousand draws make a suspect of nerve `nerve` do `will` with `cops` cops there. */
function share(will: number, kind: number, nerve: Partial<Nerve>, cops = 1): number {
  const made = { ...blankNerve(), ...nerve };
  let count = 0;
  for (let draw = 0; draw < DRAWS; draw++) if (willOf(kind, made, cops, (draw + 0.5) / DRAWS) === will) count++;
  return count / DRAWS;
}

describe("given an average person the police want", () => {
  it("when it is for a crime, then nearly half run and about a third hold out their hands; for a red light eight in a hundred run", () => {
    expect(share(WILL.runs, CASE_KIND.crime, {})).toBeCloseTo(0.45, 2);
    expect(share(WILL.givesUp, CASE_KIND.crime, {})).toBeCloseTo(0.31, 2);
    expect(share(WILL.runs, CASE_KIND.jaywalk, {})).toBeCloseTo(0.08, 2);
  });

  // mutation: sed -i 's/^const MANY_RUN = 0.6;/const MANY_RUN = 2;/' src/game/ai/openworld-crime/suspect-will.ts
  it("when two cops stand there and not one, then fewer run, fewer fight and more give up", () => {
    expect(share(WILL.runs, CASE_KIND.crime, {}, 2)).toBeLessThan(share(WILL.runs, CASE_KIND.crime, {}) - 0.05);
    expect(share(WILL.fights, CASE_KIND.crime, {}, 2)).toBeLessThan(share(WILL.fights, CASE_KIND.crime, {}));
    expect(share(WILL.givesUp, CASE_KIND.crime, {}, 2)).toBeGreaterThan(share(WILL.givesUp, CASE_KIND.crime, {}) + 0.05);
  });
});

/** Of four thousand seeded runners of nerve `nerve` and edge `edge`, the share who go for a car. */
function driveOffShare(nerve: Partial<Nerve>, edge: Partial<Edge>): number {
  const made = { ...blankNerve(), ...nerve };
  const life = { age: 30, record: false, atEnd: false, ...edge };
  const runners = 4 * DRAWS;
  let count = 0;
  for (let runner = 0; runner < runners; runner++) if (getawayOf(made, life, crimeDraw(runner % 40, CRIME_STREAM.getaway, Math.floor(runner / 40), 100)) !== GETAWAY.onFoot) count++;
  return count / runners;
}

describe("given runners who might go for a car", () => {
  // mutation: sed -i 's/^const AT_END = 5;/const AT_END = 1;/' src/game/ai/openworld-crime/suspect-will.ts
  it("when four thousand seeded ones are asked, then about one average person in twenty does, and at least three times as many of those at the end of their rope", () => {
    const average = driveOffShare({}, {});
    expect(average, "average people").toBeGreaterThan(0.035);
    expect(average, "average people").toBeLessThan(0.065);
    expect(driveOffShare({}, { atEnd: true }), "at the end of their rope").toBeGreaterThan(3 * average);
  });

  // mutation: sed -i 's/^  if (edge.age < ADULT_AGE || nerve.drunk > TOO_DRUNK) return 0;$//' src/game/ai/openworld-crime/suspect-will.ts
  it("when they are children or can hardly walk for drink, then none does, however desperate", () => {
    expect(driveOffShare({ thrill: 1, aggression: 1 }, { age: 16, atEnd: true, record: true }), "children").toBe(0);
    expect(driveOffShare({ thrill: 1, aggression: 1, drunk: 0.8 }, { atEnd: true, record: true }), "drunk").toBe(0);
  });

  // mutation: sed -i 's/ \* (edge.age >= OLD_AGE ? OLD_DRIVES_OFF : 1));/);/' src/game/ai/openworld-crime/suspect-will.ts
  it("when they are old or disciplined, then fewer do than of the average; with a record or a taste for thrills, more", () => {
    const average = driveOffShare({}, {});
    expect(driveOffShare({}, { age: 70 }), "the old").toBeLessThan(0.6 * average);
    expect(driveOffShare({ discipline: 0.9 }, {}), "the disciplined").toBeLessThan(average);
    expect(driveOffShare({}, { record: true }), "with a record").toBeGreaterThan(average);
    expect(driveOffShare({ thrill: 0.9 }, {}), "thrill seekers").toBeGreaterThan(average);
  });
});

describe("given people of different character the police want for a crime", () => {
  // mutation: sed -i 's/ \* (1.5 - nerve.discipline) / * (0.5 + nerve.discipline) /' src/game/ai/openworld-crime/suspect-will.ts
  it("when one is a disciplined homebody and one a fit thrill seeker, then the second runs more than twice as often", () => {
    const steady = share(WILL.runs, CASE_KIND.crime, { thrill: 0.2, discipline: 0.8, fitness: 0.3 });
    const reckless = share(WILL.runs, CASE_KIND.crime, { thrill: 0.8, discipline: 0.2, fitness: 0.8 });
    expect(reckless).toBeGreaterThan(2 * steady);
  });

  // mutation: sed -i 's/ \* (1 + nerve.drunk) / * (1 - nerve.drunk) /' src/game/ai/openworld-crime/suspect-will.ts
  it("when one is hot-tempered, strong and drunk, then he fights at least five times as often as an average man", () => {
    expect(share(WILL.fights, CASE_KIND.crime, { aggression: 0.8, strength: 0.8, drunk: 0.8 })).toBeGreaterThan(5 * share(WILL.fights, CASE_KIND.crime, {}));
  });
});

describe("given a runner", () => {
  it("when she is average, then the cop is a little faster; fit, she is faster than him; blind drunk, much slower", () => {
    const pace = (nerve: Partial<Nerve>): number => runPaceOf({ ...blankNerve(), ...nerve });
    expect(pace({})).toBeLessThan(COP_RUN_SPEED);
    expect(pace({})).toBeGreaterThan(0.85 * COP_RUN_SPEED);
    expect(pace({ fitness: 0.8 })).toBeGreaterThan(COP_RUN_SPEED);
    expect(pace({ drunk: 1 })).toBeLessThan(0.7 * COP_RUN_SPEED);
  });

  it("when she has run for forty seconds, then an unfit one is out of breath and a fit one is not", () => {
    expect(breathOf(0.2, 40)).toBeLessThan(1);
    expect(breathOf(0.8, 40)).toBe(1);
  });

  it("when a second's draw is low, then the drunk one falls and the sober one never does", () => {
    expect(fallsOver(1, 0.05)).toBe(true);
    expect(fallsOver(0, 0)).toBe(false);
  });
});

describe("given somebody fighting the police", () => {
  it("when he is strong and there is one cop, then he puts him down four times in ten; against two half as often, and the weakest never", () => {
    const wins = (strength: number, cops: number): number => Array.from({ length: DRAWS }, (_, draw) => beatsCop({ ...blankNerve(), strength }, cops, (draw + 0.5) / DRAWS)).filter(Boolean).length / DRAWS;
    expect(wins(1, 1)).toBeCloseTo(0.44, 2);
    expect(wins(1, 2)).toBeCloseTo(0.22, 2);
    expect(wins(0.2, 1)).toBe(0);
  });
});
