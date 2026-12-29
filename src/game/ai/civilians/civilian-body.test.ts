import { describe, expect, it } from "vitest";
import { firstMismatch } from "../../kernel/compare-arrays.test-util.ts";
import { PLACE_NAMES } from "./civilian-cast.ts";
import { addStress, bandage, drink, drunkOf, eat, exert, fitnessOf, settleBody, strainOf, strengthOf, stressOf, weightOf } from "./civilian-body.ts";
import { FLAG, NEED, NO_PLACE, PURPOSE, RESIDENT_FLOAT, RESIDENT_FLOAT_STRIDE, RESIDENT_INT, RESIDENT_INT_STRIDE, SPECIES, TICKS_PER_GAME_DAY, TICKS_PER_GAME_HOUR } from "./civilian-constants.ts";
import { buildFixtureMap } from "./civilian-graph.test-util.ts";
import { stateDigest } from "./civilian-run.test-util.ts";
import { MARK, marksAge, marksDrunk, marksSpirits, marksStrength, marksWeight, marksWord } from "./civilian-marks.ts";
import { historyLines, moodOf } from "./civilian-mood.ts";
import { MOOD } from "./civilian-names.ts";
import type { CityState } from "./civilian-state.ts";
import { computeTick } from "./civilian-tick.ts";
import { applyAnswer } from "./civilian-wire.ts";
import { TRAIT, traitOf } from "./civilian-traits.ts";
import { evolveNeeds } from "./needs.ts";
import { createCityState } from "./society.ts";
import { newCast, societyMap, type Cast } from "./society-scenes.test-util.ts";
import { decideAs, intAt, needsWith, placeIn, stageResident } from "./society.test-util.ts";
import { snapLimitOf } from "./society-work.ts";

const map = buildFixtureMap();
const HOME = placeIn(societyMap, "Rowhome B2-1");
const SHOP = placeIn(societyMap, "Mifflin Mini Mart");
const BAR = placeIn(societyMap, PLACE_NAMES.bar);
const TRAITS = Object.values(TRAIT);
const BEDTIME = 23;
const DAYS = 40;

function people(state: CityState): number[] {
  return Array.from({ length: state.capacity }, (_, resident) => resident).filter((resident) => intAt(state, resident, RESIDENT_INT.alive) === 1 && intAt(state, resident, RESIDENT_INT.species) === SPECIES.person);
}

/** Every person's traits, body and state at `tick`, in one row of numbers. */
function readings(state: CityState, tick: number): number[] {
  return people(state).flatMap((resident) => [
    ...TRAITS.map((trait) => traitOf(state, resident, trait)),
    drunkOf(state, resident, tick),
    stressOf(state, resident, tick),
    strainOf(state, resident),
    weightOf(state, resident),
    strengthOf(state, resident),
    fitnessOf(state, resident),
    marksWord(state, resident, tick),
  ]);
}

function setFloat(state: CityState, resident: number, field: number, value: number): void {
  state.floats[resident * RESIDENT_FLOAT_STRIDE + field] = value;
}

function setBodyTick(state: CityState, resident: number, tick: number): void {
  state.ints[resident * RESIDENT_INT_STRIDE + RESIDENT_INT.bodyTick] = tick;
}

const mean = (values: readonly number[]): number => values.reduce((sum, value) => sum + value, 0) / values.length;

describe("given two machines with the same city, one that steps it and one that only hears the answers", () => {
  it("when three game days have passed on both, then everyone has the same traits, body and state on both, to the bit", () => {
    const state = createCityState(5, map, 60);
    const mirror = createCityState(5, map, 60);
    const until = 3 * TICKS_PER_GAME_DAY;
    for (let tick = 0; tick < until; tick++) applyAnswer(mirror, computeTick(state, tick));
    const here = readings(state, until + 7);
    expect(firstMismatch(readings(mirror, until + 7), here), "traits, body and state by person").toBeUndefined();
    expect(here.length, "readings compared").toBeGreaterThan(500);
    expect(people(state).filter((resident) => stressOf(state, resident, until) !== stressOf(createCityState(5, map, 60), resident, 0)).length, "people whose stress has moved").toBeGreaterThan(50);
  });
});

/** The scene's resident comes home from a shift at bedtime with `drunk` in the body and goes to bed; the tick they wake at. */
function sleepItOff(cast: Cast, drunk: number): number {
  const { state, resident, tick } = cast;
  stageResident(state, resident, { place: HOME, tick, needs: needsWith({ [NEED.rest]: 1 }), risePerHour: [1 / 16, 0, 0, 0, 0, 0] });
  setFloat(state, resident, RESIDENT_FLOAT.drunk, drunk);
  setBodyTick(state, resident, tick);
  decideAs(state, resident, tick, 0);
  expect(intAt(state, resident, RESIDENT_INT.legPurpose), "control: they went to bed").toBe(NEED.rest);
  return intAt(state, resident, RESIDENT_INT.nextDecisionTick);
}

/** How tired the scene's resident is four hours into the night. */
function tiredAfterFourHours(cast: Cast): number {
  const { state, resident, tick } = cast;
  const needs = new Float32Array(state.scratchNeeds.length);
  evolveNeeds(state.floats, resident * RESIDENT_FLOAT_STRIDE, intAt(state, resident, RESIDENT_INT.departTick), intAt(state, resident, RESIDENT_INT.arriveTick), tick + 4 * TICKS_PER_GAME_HOUR, state.index.kindOf[HOME]!, needs);
  return needs[NEED.rest]!;
}

describe("given someone who goes to bed", () => {
  // mutation: sed -i 's/(need === NEED.rest ? 1 - floats\[floatBase + RESIDENT_FLOAT.sleepLoss\]! : 1)/1/' src/game/ai/civilians/needs.ts
  it("when they had more to drink, then the same hours in bed leave them more tired", () => {
    const tired = [0, 0.3, 0.7].map((drunk) => {
      const cast = newCast(BEDTIME);
      sleepItOff(cast, drunk);
      return tiredAfterFourHours(cast);
    }) as [number, number, number];
    expect(tired[1] - tired[0], "after three drinks over none").toBeGreaterThan(0.1);
    expect(tired[2] - tired[1], "after seven drinks over three").toBeGreaterThan(0.08);
  });

  // mutation: sed -i 's/^  if (wakesHungover(state, resident, tick)) {/  if (false) {/' src/game/ai/civilians/civilian-plan.ts
  it("when they wake after seven drinks, then their log says so and their mood shows it; after none it does not", () => {
    for (const [drunk, hungover] of [[0.7, true], [0, false]] as const) {
      const cast = newCast(BEDTIME);
      const wake = sleepItOff(cast, drunk);
      decideAs(cast.state, cast.resident, wake, 1);
      expect(historyLines(cast.state, cast.resident).includes("woke with a hangover"), `a line about a hangover after drinking to ${drunk}`).toBe(hungover);
      if (hungover) expect(moodOf(cast.state, cast.resident, wake), "mood in the morning").toBe(MOOD.exhausted);
    }
  });
});

describe("given someone who sits down in a bar for a drink", () => {
  it("when two hours pass, then they are drunker by the hour, and a day after they are sober", () => {
    const { state, resident, tick } = newCast(20);
    stageResident(state, resident, { place: BAR, home: HOME, tick, nextDecision: tick + 2 * TICKS_PER_GAME_HOUR, purpose: PURPOSE.drink });
    setBodyTick(state, resident, tick);
    const hourly = [0, 1, 2].map((hour) => drunkOf(state, resident, tick + hour * TICKS_PER_GAME_HOUR)) as [number, number, number];
    expect(hourly[0], "as they sit down").toBe(0);
    expect(hourly[1], "after an hour").toBeGreaterThan(0);
    expect(hourly[2], "after two").toBeGreaterThan(hourly[1]);
    settleBody(state, resident, tick + 2 * TICKS_PER_GAME_HOUR);
    state.ints[resident * RESIDENT_INT_STRIDE + RESIDENT_INT.legPurpose] = NEED.rest;
    expect(drunkOf(state, resident, tick + 2 * TICKS_PER_GAME_HOUR), "as they get up from it: worked out and read alike").toBeCloseTo(hourly[2], 6);
    expect(drunkOf(state, resident, tick + TICKS_PER_GAME_DAY), "the day after").toBe(0);
  });
});

/** The scene's resident at the end of a shift at the mini mart, this far over (under 0: short of) what they bear today, and with this `strain` from the last days; whether they still work there after deciding what to do. */
function worksOn(over: number, strain: number): { works: boolean; cast: Cast } {
  const cast = newCast(16);
  const { state, resident, neighbour, tick } = cast;
  for (const person of [resident, neighbour]) stageResident(state, person, { place: SHOP, home: HOME, work: SHOP, tick, dwell: 480, shiftStart: 8, nextDecision: person === resident ? tick : tick + 200, purpose: NEED.work });
  setBodyTick(state, resident, tick);
  setFloat(state, resident, RESIDENT_FLOAT.stress, snapLimitOf(state, resident) + over);
  setFloat(state, resident, RESIDENT_FLOAT.strain, strain);
  decideAs(state, resident, tick, 0);
  return { works: intAt(state, resident, RESIDENT_INT.work) === SHOP, cast };
}

describe("given someone at work", () => {
  // mutation: sed -i 's/^  return stressOf(state, resident, tick) >= limit \&\& strainOf/  return strainOf/' src/game/ai/civilians/society-work.ts
  it("when their stress is short of their limit, or is over it on one bad day alone, then they stay; when today and the last days are both over, then they quit on the spot", () => {
    expect(worksOn(-0.01, 1).works, "short of the limit").toBe(true);
    expect(worksOn(0.05, 0.3).works, "one bad day after easy ones").toBe(true);
    expect(worksOn(0.01, 1).works, "over it, after days of it").toBe(false);
  });

  it("when they quit, then they stand out at the door for all to see, out of work, calmer, with a line in their log and one in a workmate's", () => {
    const { cast } = worksOn(0.01, 1);
    const { state, resident, neighbour, tick } = cast;
    expect(intAt(state, resident, RESIDENT_INT.work), "their workplace").toBe(NO_PLACE);
    expect(intAt(state, resident, RESIDENT_INT.flags) & FLAG.jobless, "out of work").toBe(FLAG.jobless);
    expect(intAt(state, resident, RESIDENT_INT.legPurpose), "what they do").toBe(PURPOSE.stormOut);
    expect(intAt(state, resident, RESIDENT_INT.place), "where").toBe(SHOP);
    expect(stressOf(state, resident, tick), "stress once out").toBeLessThan(0.75);
    expect(historyLines(state, resident)[0], "the newest line of their log").toBe("had enough and walked out of the job at Mifflin Mini Mart");
    expect(historyLines(state, neighbour)[0], "the newest line of a workmate's").toContain("walk out of the job");
  });
});

describe("given someone of the usual build", () => {
  it("when they eat, drink or work hard, then their weight goes up by the first two and down by the last, which makes them stronger and fitter", () => {
    const { state, resident, tick } = newCast(12);
    for (const field of [RESIDENT_FLOAT.weight, RESIDENT_FLOAT.strength, RESIDENT_FLOAT.fitness]) setFloat(state, resident, field, 0.5);
    setBodyTick(state, resident, tick);
    eat(state, resident, 1, tick);
    const fed = weightOf(state, resident);
    drink(state, resident, 2, tick);
    const drunk = weightOf(state, resident);
    exert(state, resident, 1, tick);
    expect(fed, "weight after a meal").toBeGreaterThan(0.5);
    expect(drunk, "weight after two drinks more").toBeGreaterThan(fed);
    expect(weightOf(state, resident), "weight after an hour's hard work").toBeLessThan(drunk);
    expect(strengthOf(state, resident), "strength after it").toBeGreaterThan(0.5);
    expect(fitnessOf(state, resident), "fitness after it").toBeGreaterThan(0.5);
  });

  it("when nothing shows on them, then their marks word is 0, as a figure's nobody marks; when things do, then the drawing's readers give each back", () => {
    const { state, resident, tick } = newCast(12);
    stageResident(state, resident, { place: HOME, tick, nextDecision: tick + 100 });
    for (const field of [RESIDENT_FLOAT.weight, RESIDENT_FLOAT.strength]) setFloat(state, resident, field, 0.5);
    setFloat(state, resident, RESIDENT_FLOAT.stress, 0.2);
    setBodyTick(state, resident, tick);
    expect(marksWord(state, resident, tick), "a plain adult's word").toBe(0);
    expect(marksWeight(0), "the weight it reads").toBe(0.5);
    expect(marksAge(0), "the age band it reads").toBe(3);
    setFloat(state, resident, RESIDENT_FLOAT.weight, 0.9);
    setFloat(state, resident, RESIDENT_FLOAT.strength, 0.1);
    state.ints[resident * RESIDENT_INT_STRIDE + RESIDENT_INT.birthDay] -= 50;
    drink(state, resident, 100, tick);
    bandage(state, resident, tick);
    const word = marksWord(state, resident, tick);
    expect(marksWeight(word), "heavy").toBeCloseTo(0.9, 1);
    expect(marksStrength(word), "weak").toBeCloseTo(0.1, 1);
    expect(marksDrunk(word), "hardly stands").toBe(1);
    expect(marksAge(word), "eighty: the band to 84").toBe(6);
    expect(marksSpirits(word), "in plain spirits").toBe(0);
    expect(word & (MARK.bandage | MARK.blackEye), "bandaged, no black eye").toBe(MARK.bandage);
  });
});

describe("given a host's city and a guest's that only hears its answers", () => {
  // mutation: sed -i '/^  \/\/ Also when nothing comes of what she was worked out for/,+1d' src/game/ai/civilians/civilian-body.ts
  it("when somebody's body is worked out and nothing else comes of it, then the guest has it as the host does", () => {
    const [host, guest] = [createCityState(3, map, 60), createCityState(3, map, 60)];
    const hear = (tick: number): void => applyAnswer(guest, computeTick(host, tick));
    while (host.nextTick < TICKS_PER_GAME_HOUR) hear(host.nextTick);
    expect(stateDigest(guest), "control: they are the same until then").toBe(stateDigest(host));
    const tick = host.nextTick;
    const resident = people(host).find((person) => intAt(host, person, RESIDENT_INT.bodyTick) < tick && intAt(host, person, RESIDENT_INT.nextDecisionTick) > tick + TICKS_PER_GAME_HOUR)!;
    settleBody(host, resident, tick);
    hear(tick);
    expect(intAt(host, resident, RESIDENT_INT.bodyTick), "control: it was worked out").toBe(tick);
    expect(stateDigest(guest), "the guest's city").toBe(stateDigest(host));
  });
});

describe("given a city of 150 that lives forty game days", () => {
  const state = createCityState(7, map, 150);
  const start = 0;
  // Strain begins low and climbs for some 25 days before it stands: from the second ten days to the third it was read on its way up.
  const end = DAYS * TICKS_PER_GAME_DAY;
  const read = { weight: weightOf, strength: strengthOf, fitness: fitnessOf, strain: strainOf } as const;
  const daily: Record<keyof typeof read, number[]> = { weight: [], strength: [], fitness: [], strain: [] };
  const names = Object.keys(read) as (keyof typeof read)[];
  let least = 1;
  let most = 0;
  let widest = 0;
  for (let tick = start; tick < end; tick++) {
    computeTick(state, tick);
    if ((tick + 1) % TICKS_PER_GAME_DAY !== 0) continue;
    const living = people(state);
    for (const name of names) {
      const values = living.map((resident) => read[name](state, resident));
      daily[name].push(mean(values));
      least = Math.min(least, ...values);
      most = Math.max(most, ...values);
      if (name === "weight") widest = Math.max(...values) - Math.min(...values);
    }
  }

  it("when the days have passed, then no body value ever left 0..1 or came to an end of it, and people still differ", () => {
    expect(least, "the least of any").toBeGreaterThan(0.02);
    expect(most, "the most of any").toBeLessThan(0.98);
    expect(widest, "heaviest over lightest on the last day").toBeGreaterThan(0.4);
  });

  it("when the days have passed, then the city's means are where they settled: the last ten days as the ten before, near the usual build", () => {
    for (const name of names) {
      expect(daily[name], `${name}: days read`).toHaveLength(DAYS);
      expect(Math.abs(mean(daily[name].slice(-10)) - mean(daily[name].slice(-20, -10))), `${name}: drift from the last ten days but one to the last`).toBeLessThan(0.03);
    }
    for (const name of ["weight", "strength", "fitness"] as const) expect(Math.abs(mean(daily[name].slice(-10)) - 0.5), `${name}: the last ten days' mean from the usual build`).toBeLessThan(0.07);
  });
});

describe("given a nervous person and a steady one", () => {
  it("when the same thing upsets both, then the nervous one is the more stressed for it, and the same relief does the steady one more good", () => {
    const { state, tick } = newCast(12);
    const byNerves = people(state).filter((resident) => resident >= state.cast.length).sort((first, second) => traitOf(state, first, TRAIT.neuroticism) - traitOf(state, second, TRAIT.neuroticism));
    const [steady, nervous] = [byNerves[0]!, byNerves[byNerves.length - 1]!];
    const after = (resident: number, share: number): number => {
      setFloat(state, resident, RESIDENT_FLOAT.stress, 0.5);
      setBodyTick(state, resident, tick);
      addStress(state, resident, share, tick);
      return stressOf(state, resident, tick);
    };
    expect(after(nervous, 0.3), "the nervous one upset").toBeGreaterThan(after(steady, 0.3));
    expect(after(steady, -0.3), "the steady one relieved").toBeLessThan(after(nervous, -0.3));
  });
});
