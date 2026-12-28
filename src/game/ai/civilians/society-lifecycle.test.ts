import { describe, expect, it } from "vitest";
import { layOutLots } from "../../world/openworld/openworld-lots.ts";
import { buildOpenWorldMap } from "../../world/openworld/openworld-map.ts";
import { PLACE_NAMES } from "../../world/openworld/openworld-programme.ts";
import { BROKE_AFTER_DAYS, CRIME_LEAN, FLAG, GENDER, HOME_CAPACITY, JOB_AGE, NO_PLACE, REFORM_CHANCE, RESIDENT_INT, RESIDENT_INT_STRIDE, RETIRE_AGE, TICKS_PER_GAME_DAY } from "./civilian-constants.ts";
import { buildFixtureMap } from "./civilian-graph.test-util.ts";
import { EVENT_CODE } from "./civilian-names.ts";
import { tickOfHour } from "./civilian-run.test-util.ts";
import { ageOf, isHomeless, type CityState } from "./civilian-state.ts";
import { buildAnswer } from "./civilian-wire.ts";
import { createCityState } from "./society.ts";
import { runGameDay } from "./society-day.ts";
import { rollCrimeDay } from "./society-crime.ts";
import { isExpecting } from "./society-family.ts";
import { intAt, placeIn, stageResident, type Stage } from "./society.test-util.ts";

const city = buildOpenWorldMap(layOutLots());

const SEED = 7;
/** Rolls spread evenly over [0, 1): the share of them that turn a resident criminal is the day's chance, to a thousandth. */
const GRID = 2000;
const MIDDLE_AGE = 40;
const YOUNG_AGE = 20;

/** The share of an even spread of daily rolls that turn the staged resident into a criminal (or, for one who is, that leave them one). */
function stillCriminalShare(stage: Omit<Stage, "place" | "tick">, criminal: boolean): number {
  const map = buildFixtureMap();
  const state = createCityState(SEED, map, 60);
  const resident = state.cast.length;
  const tick = tickOfHour(state, 2, 12);
  let flagged = 0;
  for (let roll = 0; roll < GRID; roll++) {
    stageResident(state, resident, { ...stage, place: 0, tick, flags: (stage.flags ?? 0) | (criminal ? FLAG.criminal : 0) });
    rollCrimeDay(state, resident, stage.age ?? MIDDLE_AGE, (roll + 0.5) / GRID, tick);
    if ((intAt(state, resident, RESIDENT_INT.flags) & FLAG.criminal) !== 0) flagged++;
  }
  return flagged / GRID;
}

const EMPLOYED = { work: 1 };
const JOBLESS = {};
/** Out of work for the days before the roll that make the roll's day the one that makes them broke. */
const NEARLY_BROKE = { joblessDays: BROKE_AFTER_DAYS - 1 };

describe("given daily rolls spread evenly over a resident of each circumstance", () => {
  it("when an employed adult in middle age is rolled, then the chance of turning to crime is the base", () => {
    expect(stillCriminalShare(EMPLOYED, false), "share turned").toBeCloseTo(CRIME_LEAN.base, 3);
  });

  it("when the adult is out of work, then being unemployed adds its part", () => {
    expect(stillCriminalShare(JOBLESS, false), "share turned").toBeCloseTo(CRIME_LEAN.base + CRIME_LEAN.unemployed, 3);
  });

  it("when they have been out of work long enough to be broke, then being broke adds its part", () => {
    const share = stillCriminalShare(NEARLY_BROKE, false);
    expect(share, "share turned").toBeCloseTo(CRIME_LEAN.base + CRIME_LEAN.unemployed + CRIME_LEAN.broke, 3);
  });

  it("when an employed adult is angry, then being angry adds its part", () => {
    expect(stillCriminalShare({ ...EMPLOYED, moodEvent: EVENT_CODE.stoopWrecked }, false), "share turned").toBeCloseTo(CRIME_LEAN.base + CRIME_LEAN.angry, 3);
  });

  it("when an employed adult is young, then being young adds its part", () => {
    expect(stillCriminalShare({ ...EMPLOYED, age: YOUNG_AGE }, false), "share turned").toBeCloseTo(CRIME_LEAN.base + CRIME_LEAN.young, 3);
  });

  it("when someone is all of them at once, then the parts add up", () => {
    const all = CRIME_LEAN.base + CRIME_LEAN.unemployed + CRIME_LEAN.broke + CRIME_LEAN.angry + CRIME_LEAN.young;
    expect(stillCriminalShare({ ...NEARLY_BROKE, moodEvent: EVENT_CODE.stoopWrecked, age: YOUNG_AGE }, false), "share turned").toBeCloseTo(all, 3);
  });

  it("when criminals are rolled, then they give it up sooner with a job: twice the chance", () => {
    expect(1 - stillCriminalShare(JOBLESS, true), "share who gave up out of work").toBeCloseTo(REFORM_CHANCE, 3);
    expect(1 - stillCriminalShare(EMPLOYED, true), "share who gave up in work").toBeCloseTo(2 * REFORM_CHANCE, 3);
  });
});

/** The share of working-age generated residents who are criminals, among those with a job and those without, over several seeds' cities as they start. */
function startingShares(seeds: readonly number[]): { employed: number; jobless: number } {
  const counts = { employed: [0, 0], jobless: [0, 0] };
  for (const seed of seeds) {
    const state = createCityState(seed, buildFixtureMap(4), 300);
    for (let resident = state.cast.length; resident < state.capacity; resident++) {
      const age = ageOf(state, resident, 0);
      if (intAt(state, resident, RESIDENT_INT.alive) === 0 || age < JOB_AGE || age >= RETIRE_AGE) continue;
      const group = intAt(state, resident, RESIDENT_INT.work) !== NO_PLACE ? counts.employed : counts.jobless;
      group[0]!++;
      if ((intAt(state, resident, RESIDENT_INT.flags) & FLAG.criminal) !== 0) group[1]!++;
    }
  }
  return { employed: counts.employed[1]! / counts.employed[0]!, jobless: counts.jobless[1]! / counts.jobless[0]! };
}

/** How many of a city of 150 are expecting a baby after one night's chances on each of sixty days, everybody as at the start on each; `heldGender`: with all grown-ups of that gender in the police's hands. */
function expectingAfter(heldGender: number | null): number {
  let expecting = 0;
  for (let day = 1; day <= 60; day++) {
    const state = createCityState(5, buildFixtureMap(4), 150);
    for (let resident = state.cast.length; resident < state.capacity; resident++) if (ageOf(state, resident, day) >= JOB_AGE && intAt(state, resident, RESIDENT_INT.gender) === heldGender) state.ints[resident * RESIDENT_INT_STRIDE + RESIDENT_INT.flags] |= FLAG.custody;
    runGameDay(state, tickOfHour(state, day, 0));
    for (let resident = state.cast.length; resident < state.capacity; resident++) if (intAt(state, resident, RESIDENT_INT.alive) === 1 && isExpecting(state, resident)) expecting++;
  }
  return expecting;
}

describe("given a city whose grown-ups are held by the police", () => {
  // mutation: sed -i 's/  if (age >= JOB_AGE \&\& !held \&\& /  if (age >= JOB_AGE \&\& /' src/game/ai/civilians/society-day.ts
  it("when all its women are, then none of them conceives a child in there, as some do with nobody held", () => {
    expect(expectingAfter(null), "expecting with nobody held").toBeGreaterThan(3);
    expect(expectingAfter(GENDER.female), "expecting in a cell").toBe(0);
  });

  // mutation: sed -i 's/  if (mate !== NO_PLACE \&\& (intAt(state, mate, RESIDENT_INT.flags) \& FLAG.custody) === 0 \&\& /  if (mate !== NO_PLACE \&\& /' src/game/ai/civilians/society-day.ts
  it("when all its men are, then nobody conceives a child by one of them", () => {
    expect(expectingAfter(GENDER.male), "expecting by somebody in a cell").toBe(0);
  });
});

describe("given a woman who expects a baby and lives alone", () => {
  /** She is at `home` on the night of day 5, held by the police or not, with nobody else there; `rooms`: only one other home has room, for so many. */
  function expectingAt(home: number, held: boolean, rooms?: number) {
    const state = createCityState(5, city, 60);
    const tick = tickOfHour(state, 5, 0);
    const [mother, father] = [state.cast.length, state.cast.length + 1];
    for (let other = state.cast.length; other < state.capacity; other++) if (other !== mother && intAt(state, other, RESIDENT_INT.home) === home) state.ints[other * RESIDENT_INT_STRIDE + RESIDENT_INT.home] = NO_PLACE;
    stageResident(state, mother, { place: home, tick, age: 30, flags: held ? FLAG.custody : 0, nextDecision: tick + 9 * TICKS_PER_GAME_DAY });
    state.ints[mother * RESIDENT_INT_STRIDE + RESIDENT_INT.expecting] = father;
    state.ints[mother * RESIDENT_INT_STRIDE + RESIDENT_INT.partner] = NO_PLACE;
    state.occupants[home] = 1;
    if (rooms !== undefined) {
      for (const place of state.index.homes) state.occupants[place] = state.index.homeRoom[place]!;
      state.occupants[state.index.homes.find((place) => state.index.homeRoom[place]! >= rooms && !state.castHomes.has(place))!] -= rooms;
      state.occupants[home] = 5;
    }
    const isBorn = (day: number): boolean => {
      runGameDay(state, tickOfHour(state, day, 0));
      return !isExpecting(state, mother);
    };
    return { state, mother, isBorn };
  }
  const HOUSE = placeIn(city, "938 Morris St");

  // mutation: sed -i 's/  if (isExpecting(state, resident) \&\& !held) bearChild/  if (isExpecting(state, resident)) bearChild/' src/game/ai/civilians/society-day.ts
  it("when she is held the night it is due, then it is not born into the empty home, but on the first night after she is out", () => {
    expect(expectingAt(HOUSE, false).isBorn(5), "control: born on the night with her at home").toBe(true);
    const { state, mother, isBorn } = expectingAt(HOUSE, true);
    expect(isBorn(5), "born while she is held").toBe(false);
    state.ints[mother * RESIDENT_INT_STRIDE + RESIDENT_INT.flags] &= ~FLAG.custody;
    expect(isBorn(6), "born the night after she is out").toBe(true);
  });

  // mutation: sed -i 's/  const people = homeless ? (together ? 3 : 2) : /  const people = /' src/game/ai/civilians/society-day.ts
  it("when she has no home and five live at the shelter, then a room for two is enough for her and the baby", () => {
    const { state, mother, isBorn } = expectingAt(placeIn(city, PLACE_NAMES.shelter), false, 2);
    expect(isBorn(5), "born").toBe(true);
    expect(isHomeless(state, mother), "without a home").toBe(false);
  });

  // mutation: sed -i 's/  if (!homeless \&\& (\(.*\))) return;$/  if (\1) return;/' src/game/ai/civilians/society-day.ts
  it("when she has no home and sleeps in a shop's doorway that night, then it is born all the same, in a home", () => {
    const { state, mother, isBorn } = expectingAt(placeIn(city, PLACE_NAMES.shelter), false, 2);
    state.ints[mother * RESIDENT_INT_STRIDE + RESIDENT_INT.place] = placeIn(city, PLACE_NAMES.bodega);
    expect(isBorn(5), "born").toBe(true);
    expect(isHomeless(state, mother), "without a home").toBe(false);
  });

  // mutation: sed -i 's/homeless ? (together ? 3 : 2) : /homeless ? 2 : /' src/game/ai/civilians/society-day.ts
  it("when her partner is at the shelter with her, then they take a house for three and not a flat for two, and it is born there that night", () => {
    const { state, mother, isBorn } = expectingAt(placeIn(city, PLACE_NAMES.shelter), false, 2);
    const partner = mother + 1;
    stageResident(state, partner, { place: placeIn(city, PLACE_NAMES.shelter), tick: tickOfHour(state, 5, 0), age: 32, nextDecision: tickOfHour(state, 14, 0) });
    for (const [one, other] of [[mother, partner], [partner, mother]] as const) state.ints[one * RESIDENT_INT_STRIDE + RESIDENT_INT.partner] = other;
    const { homes, homeRoom } = state.index;
    const free = homes.filter((place) => !state.castHomes.has(place));
    const flat = free.find((place) => homeRoom[place] === 2)!;
    const house = free.find((place) => homeRoom[place] === HOME_CAPACITY)!;
    for (const place of homes) state.occupants[place] = homeRoom[place]!;
    state.occupants[flat] = 0;
    state.occupants[house] = HOME_CAPACITY - 3;
    expect(isBorn(5), "born").toBe(true);
    expect([mother, partner].map((who) => intAt(state, who, RESIDENT_INT.home)).join(), "where they live").toBe(`${house},${house}`);
  });
});

describe("given eight cities as they start", () => {
  const shares = startingShares([1, 2, 3, 4, 5, 6, 7, 8]);

  it("when the criminals among the working-age are counted, then a few percent of the jobless are and far fewer of those in work", () => {
    expect(shares.jobless, "share of the jobless who are criminals").toBeGreaterThan(0.03);
    expect(shares.jobless, "share of the jobless who are criminals").toBeLessThan(0.2);
    expect(shares.employed, "share of the employed who are criminals").toBeLessThan(shares.jobless / 3);
  });
});

/** A city's working-age criminals and its broke, counted. */
function countCriminals(state: CityState, day: number): Set<number> {
  const criminals = new Set<number>();
  for (let resident = state.cast.length; resident < state.capacity; resident++) {
    const age = ageOf(state, resident, day);
    if (intAt(state, resident, RESIDENT_INT.alive) === 1 && age >= JOB_AGE && age < RETIRE_AGE && (intAt(state, resident, RESIDENT_INT.flags) & FLAG.criminal) !== 0) criminals.add(resident);
  }
  return criminals;
}

describe("given a city of 200 living forty game days of the daily chances", () => {
  const state = createCityState(2024, buildFixtureMap(4), 200);
  const started = countCriminals(state, 0);
  let turned = 0;
  let gaveUp = 0;
  let before = started;
  for (let day = 1; day <= 40; day++) {
    runGameDay(state, tickOfHour(state, day, 0));
    buildAnswer(state, tickOfHour(state, day, 0));
    const now = countCriminals(state, day);
    for (const resident of now) if (!before.has(resident)) turned++;
    for (const resident of before) if (!now.has(resident)) gaveUp++;
    before = now;
  }

  it("when the days have passed, then people have turned to crime and others have given it up, and the criminals are a few in a hundred", () => {
    expect(turned, "residents who turned to crime").toBeGreaterThan(0);
    expect(gaveUp, "residents who gave it up").toBeGreaterThan(0);
    expect(before.size / state.alive, "share of the city that are criminals").toBeGreaterThan(0.002);
    expect(before.size / state.alive, "share of the city that are criminals").toBeLessThan(0.15);
  });

  it("when the days have passed, then everyone out of work for the days that make someone broke is broke, and nobody else is", () => {
    for (let resident = state.cast.length; resident < state.capacity; resident++) {
      const age = ageOf(state, resident, 40);
      if (intAt(state, resident, RESIDENT_INT.alive) === 0 || age < JOB_AGE || age >= RETIRE_AGE) continue;
      const days = intAt(state, resident, RESIDENT_INT.joblessDays);
      expect((intAt(state, resident, RESIDENT_INT.flags) & FLAG.broke) !== 0, `resident ${resident} out of work ${days} days`).toBe(days >= BROKE_AFTER_DAYS);
    }
  });
});
