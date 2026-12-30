import { describe, expect, it } from "vitest";
import { firstMismatch } from "../../kernel/compare-arrays.test-util.ts";
import { Misses } from "../../kernel/misses.test-util.ts";
import { FOOT_COP_COUNT } from "../openworld-crime/crime-constants.ts";
import { newCopPoses } from "../openworld-crime/crime-poses.ts";
import { ADULT_AGE } from "./civilian-ages.ts";
import { BACKGROUND, BACKGROUND_ROWS, FAMILY_NAMES } from "./civilian-backgrounds.ts";
import { CAST, type CastMember } from "./civilian-cast.ts";
import { packCity, takeCity } from "./city-snapshot.ts";
import { FLAG, GENDER, HISTORY_FIELD, HISTORY_FIELDS, JOB_AGE, LOG_LINES, NO_PLACE, RESIDENT_INT, RESIDENT_INT_STRIDE, RETIRE_AGE, SPECIES, TICKS_PER_GAME_DAY } from "./civilian-constants.ts";
import { descentOf, hairOf, toneOf } from "./civilian-descent.ts";
import { buildFixtureMap } from "./civilian-graph.test-util.ts";
import { firstNameText, officerName } from "./civilian-names.ts";
import { runTicks, tickOfHour } from "./civilian-run.test-util.ts";
import { ageOf, isNamed, type CityState } from "./civilian-state.ts";
import { FRAME, TRAIT, traitOf } from "./civilian-traits.ts";
import { buildAnswer } from "./civilian-wire.ts";
import { createCityState } from "./society.ts";
import { runGameDay } from "./society-day.ts";
import { intAt } from "./society.test-util.ts";

const map = buildFixtureMap(4);
const SEEDS = [1, 2, 3, 4, 5, 6, 7, 8];
/** Enough cities that chance alone ties nothing to anything by a tenth. */
const MANY_SEEDS = Array.from({ length: 24 }, (_, at) => at + 1);
/** A descent's background is over its low byte. */
const BACKGROUND_STEP = 256;
/** A child's own draw takes it at most one step past its parents. */
const OWN_STEP = 1;

type Child = { label: string; mother: number; father: number; own: number };

const isPerson = (state: CityState, resident: number): boolean => intAt(state, resident, RESIDENT_INT.alive) === 1 && intAt(state, resident, RESIDENT_INT.species) === SPECIES.person;
const descentAt = (state: CityState, resident: number): number => intAt(state, resident, RESIDENT_INT.descent);

/** Everybody but the cast; once one of them is gone, somebody else is in her row. */
function generatedPeople(state: CityState): number[] {
  return Array.from({ length: state.capacity }, (_, resident) => resident).filter((resident) => isPerson(state, resident) && !isNamed(state, resident));
}

/** The children `seed`'s city begins with, the named ones too; a mother who has no partner's child takes after her alone. */
function foundedChildren(seed: number): Child[] {
  const state = createCityState(seed, map, 300);
  const out: Child[] = [];
  for (let resident = 0; resident < state.capacity; resident++) {
    if (!isPerson(state, resident)) continue;
    const mother = intAt(state, resident, RESIDENT_INT.parent);
    if (mother === NO_PLACE) continue;
    const partner = intAt(state, mother, RESIDENT_INT.partner);
    out.push({ label: `seed ${seed}, resident ${resident}`, mother: descentAt(state, mother), father: descentAt(state, partner === NO_PLACE ? mother : partner), own: descentAt(state, resident) });
  }
  return out;
}

/** The children born in `days` nights of `seed`'s city, and how many of them have a parent who moved in: the father is the man expected of at the end of the night the child was conceived in. */
function bornChildren(seed: number, days: number): { children: Child[]; ofNewcomers: number } {
  const state = createCityState(seed, map, 300);
  const founders = new Set(generatedPeople(state).map((resident) => intAt(state, resident, RESIDENT_INT.who)));
  const fathers = new Map<number, { descent: number; who: number }>();
  const children: Child[] = [];
  let ofNewcomers = 0;
  for (let day = 1; day <= days; day++) {
    const expecting = new Set(fathers.keys());
    runGameDay(state, tickOfHour(state, day, 0));
    buildAnswer(state, tickOfHour(state, day, 0));
    for (const resident of generatedPeople(state)) {
      const mother = intAt(state, resident, RESIDENT_INT.parent);
      if (intAt(state, resident, RESIDENT_INT.birthDay) !== day || mother === NO_PLACE || !expecting.has(mother)) continue;
      const father = fathers.get(mother)!;
      children.push({ label: `seed ${seed}, born on day ${day} in slot ${resident}`, mother: descentAt(state, mother), father: father.descent, own: descentAt(state, resident) });
      if (![father.who, intAt(state, mother, RESIDENT_INT.who)].every((who) => founders.has(who) || who < 0)) ofNewcomers++;
    }
    for (const resident of generatedPeople(state)) {
      const man = intAt(state, resident, RESIDENT_INT.expecting);
      if (man === NO_PLACE) fathers.delete(resident);
      else if (!expecting.has(resident)) fathers.set(resident, { descent: descentAt(state, man), who: intAt(state, man, RESIDENT_INT.who) });
    }
  }
  return { children, ofNewcomers };
}

function expectBetweenParents(children: readonly Child[], what: string): void {
  const misses = new Misses();
  for (const { label, mother, father, own } of children) {
    const [hers, his, tone] = [toneOf(mother), toneOf(father), toneOf(own)];
    if (!(tone >= Math.min(hers, his) - OWN_STEP && tone <= Math.max(hers, his) + OWN_STEP)) misses.note(`${label}: tone ${tone} of ${hers} and ${his}`);
    const hair = hairOf(own);
    if (!(hair <= Math.max(hairOf(mother), hairOf(father)) + OWN_STEP)) misses.note(`${label}: hair ${hair} of ${hairOf(mother)} and ${hairOf(father)}`);
  }
  expect(misses.count, misses.report(`${what} are between their parents`)).toBe(0);
}

/** How far the children of parents unlike each other are from the mother to the father on the skin's scale, all together: 0 hers, 1 his. */
function wayToFather(children: readonly Child[]): number {
  let way = 0;
  let whole = 0;
  for (const { mother, father, own } of children) {
    const apart = toneOf(father) - toneOf(mother);
    way += (toneOf(own) - toneOf(mother)) * Math.sign(apart);
    whole += Math.abs(apart);
  }
  return way / whole;
}

describe("given eight cities as they begin", () => {
  const children = SEEDS.flatMap(foundedChildren);
  const cities = SEEDS.map((seed) => createCityState(seed, map, 300));

  // mutation: sed -i 's/hasChildren ? childDescent(adults\[mother\]!.descent, father, birthDraws) : drawDescent(birthDraws)/drawDescent(birthDraws)/' src/game/ai/civilians/society.ts
  it("when each child is set beside its parents, then its skin is between theirs or a step outside and its hair no fairer than a step past the fairer one's", () => {
    expect(children.length, "children").toBeGreaterThan(400);
    expectBetweenParents(children, "founded children");
  });

  // mutation: sed -i 's/^  const father = lead.partner === NO_PLACE ? 0 : adults\[1 - mother\]!.descent;/  const father = 0;/' src/game/ai/civilians/society.ts
  it("when the children of two parents are taken together, then they are about half way from the mother to the father", () => {
    expect(wayToFather(children), "way to the father").toBeGreaterThan(0.4);
    expect(wayToFather(children), "way to the father").toBeLessThan(0.6);
  });

  // mutation: sed -i 's/^  const { tones, hairs } = BACKGROUND_ROWS\[background\]!;/  const { hairs } = BACKGROUND_ROWS[background]!, tones = [0, 15];/' src/game/ai/civilians/civilian-descent.ts
  it("when names are set beside skins, then nine in ten or so go together, and some do not", () => {
    let people = 0;
    let familyFits = 0;
    let firstFits = 0;
    for (const state of cities) {
      for (const resident of generatedPeople(state)) {
        const tone = toneOf(descentAt(state, resident));
        const gender = intAt(state, resident, RESIDENT_INT.gender);
        const first = firstNameText(gender, intAt(state, resident, RESIDENT_INT.firstName));
        people++;
        if (fits(FAMILY_NAMES[intAt(state, resident, RESIDENT_INT.familyName)]!, "families", tone)) familyFits++;
        if (fits(first, gender === GENDER.female ? "women" : "men", tone)) firstFits++;
      }
    }
    expect(people, "people").toBeGreaterThan(1500);
    for (const [name, count] of [["family", familyFits], ["first", firstFits]] as const) {
      expect(count / people, `share whose ${name} name goes with the skin`).toBeGreaterThan(0.8);
      expect(count / people, `share whose ${name} name goes with the skin`).toBeLessThan(0.99);
    }
  });

  // mutation: sed -i 's/^    ofCity: 0.36,/    ofCity: 0.05,/' src/game/ai/civilians/civilian-backgrounds.ts
  it("when their skins are counted, then each quarter of the scale has about a quarter of the people, as when every tone was drawn alike", () => {
    const quarters = [0, 0, 0, 0];
    for (const state of cities) for (const resident of generatedPeople(state)) quarters[Math.floor(toneOf(descentAt(state, resident)) / 4)]!++;
    const people = quarters.reduce((sum, count) => sum + count, 0);
    for (const [quarter, count] of quarters.entries()) {
      expect(count / people, `share of quarter ${quarter}`).toBeGreaterThan(0.17);
      expect(count / people, `share of quarter ${quarter}`).toBeLessThan(0.33);
    }
  });

  // mutation: sed -i 's/^  if (draw() >= CAR_SHARE ||/  if (draw() >= (CAR_SHARE * (spec.descent >> 8)) \/ 3 ||/' src/game/ai/civilians/society.ts
  it("when every background is set beside work, purse, crime, car, home, habits, build and temper, then none goes with any of them", () => {
    const strongest = strongestTie(MANY_SEEDS.map((seed) => createCityState(seed, map, 300)));
    expect(strongest.people, "grown-ups of working age").toBeGreaterThan(2000);
    expect(strongest.tie, `the strongest correlation: ${strongest.what}`).toBeLessThan(0.1);
  });
});

/** Whether `name` of `list` is one of a background's in which skin `tone` is usual. */
function fits(name: string, list: "women" | "men" | "families", tone: number): boolean {
  return BACKGROUND_ROWS.some((row) => row[list].includes(name) && tone >= row.tones[0] && tone <= row.tones[1]);
}

function correlation(xs: readonly number[], ys: readonly number[]): number {
  const mean = (values: readonly number[]): number => values.reduce((sum, value) => sum + value, 0) / values.length;
  const [mx, my] = [mean(xs), mean(ys)];
  const together = (as: readonly number[], ma: number, bs: readonly number[], mb: number): number => as.reduce((sum, a, at) => sum + (a - ma) * (bs[at]! - mb), 0);
  const spread = Math.sqrt(together(xs, mx, xs, mx) * together(ys, my, ys, my));
  return spread === 0 ? 0 : together(xs, mx, ys, my) / spread;
}

/** The strongest correlation of any background with any of what a life is made of, among the people of working age of `cities`. */
function strongestTie(cities: readonly CityState[]): { tie: number; what: string; people: number } {
  const traits = Object.entries({ ...TRAIT, ...FRAME });
  const flags = Object.entries({ jobless: FLAG.jobless, criminal: FLAG.criminal, car: FLAG.hasCar, coffee: FLAG.coffeeFan, drink: FLAG.drinker });
  const people = cities.flatMap((state) => generatedPeople(state).filter((resident) => ageOf(state, resident, 0) >= JOB_AGE && ageOf(state, resident, 0) < RETIRE_AGE).map((resident) => ({ state, resident })));
  const measures = new Map<string, number[]>();
  for (const [name, flag] of flags) measures.set(name, people.map(({ state, resident }) => (intAt(state, resident, RESIDENT_INT.flags) & flag) / flag));
  for (const [name, trait] of traits) measures.set(name, people.map(({ state, resident }) => traitOf(state, resident, trait)));
  measures.set("purse", people.map(({ state, resident }) => intAt(state, resident, RESIDENT_INT.purse)));
  measures.set("job title", people.map(({ state, resident }) => intAt(state, resident, RESIDENT_INT.jobTitle)));
  measures.set("a flat", people.map(({ state, resident }) => (state.map.places[intAt(state, resident, RESIDENT_INT.home)]!.host === undefined ? 0 : 1)));
  let strongest = { tie: 0, what: "none", people: people.length };
  for (const [name, background] of Object.entries(BACKGROUND)) {
    const from = people.map(({ state, resident }) => (Math.floor(descentAt(state, resident) / BACKGROUND_STEP) === background ? 1 : 0));
    for (const [measure, values] of measures) {
      const tie = Math.abs(correlation(from, values));
      if (tie > strongest.tie) strongest = { ...strongest, tie, what: `${name} and ${measure}` };
    }
  }
  return strongest;
}

describe("given three cities that live through 150 nights", () => {
  const lives = [11, 12, 13].map((seed) => bornChildren(seed, 150));
  const children = lives.flatMap((life) => life.children);

  // mutation: sed -i 's/^  const descent = childDescent(.*$/  const descent = drawDescent(descentDraws(state.seed, slot, day));/' src/game/ai/civilians/society-day.ts
  it("when a child is born, to people of the city or to some who moved in, then its skin and hair are between its parents'", () => {
    expect(children.length, "children born").toBeGreaterThan(30);
    expect(lives.reduce((sum, life) => sum + life.ofNewcomers, 0), "children of somebody who moved in").toBeGreaterThan(0);
    expectBetweenParents(children, "children born");
  });

  // mutation: sed -i '/^    state.ints\[woman \* RESIDENT_INT_STRIDE + RESIDENT_INT.fatherDescent\] = /d' src/game/ai/civilians/society-day.ts
  it("when the children born are taken together, then they take after the father as much as after the mother", () => {
    expect(wayToFather(children), "way to the father").toBeGreaterThan(0.35);
    expect(wayToFather(children), "way to the father").toBeLessThan(0.65);
  });
});

describe("given a city and the same city with everybody of another background and colouring", () => {
  /** `state`'s rows without names, descents and the names its life logs hold. */
  function lifeRows(state: CityState): Int32Array {
    const rows = state.ints.slice();
    for (let base = 0; base < rows.length; base += RESIDENT_INT_STRIDE) {
      for (const field of [RESIDENT_INT.firstName, RESIDENT_INT.descent, RESIDENT_INT.fatherDescent]) rows[base + field] = 0;
      for (let line = 0; line < LOG_LINES; line++) rows[base + RESIDENT_INT.history + line * HISTORY_FIELDS + HISTORY_FIELD.subject] = 0;
    }
    return rows;
  }

  // mutation: sed -i 's/  hash = Math.imul(hash ^ ints\[base + RESIDENT_INT.who\]!, MIX_SALT);/  hash = Math.imul(hash ^ ints[base + RESIDENT_INT.descent]!, MIX_SALT);/' src/game/ai/civilians/civilian-look-word.ts
  it("when both have lived two days hour by hour and forty nights, then every job, purse, crime, home, friend, need and walk is the same in both", () => {
    const [state, other] = [createCityState(21, map, 60), createCityState(21, map, 60)];
    let changed = 0;
    for (const resident of generatedPeople(other)) {
      const at = resident * RESIDENT_INT_STRIDE + RESIDENT_INT.descent;
      const descent = other.ints[at]!;
      other.ints[at] = descentOf((Math.floor(descent / BACKGROUND_STEP) + 3) % BACKGROUND_ROWS.length, 15 - toneOf(descent), 7 - Math.min(7, hairOf(descent)));
      if (other.ints[at] !== descent) changed++;
    }
    expect(changed, "people changed").toBeGreaterThan(40);
    for (const city of [state, other]) {
      runTicks(city, 2 * TICKS_PER_GAME_DAY);
      for (let day = 3; day <= 43; day++) {
        runGameDay(city, tickOfHour(city, day, 0));
        buildAnswer(city, tickOfHour(city, day, 0));
      }
    }
    expect(firstMismatch(lifeRows(other), lifeRows(state)), "what they do and have").toBeUndefined();
    expect(firstMismatch(other.floats, state.floats), "their needs, bodies and nerves").toBeUndefined();
  });
});

describe("given a host's city that has lived for some nights", () => {
  // mutation: sed -i 's/STREAM.descent, day)/STREAM.descent, Math.floor(1e6 * Math.random()))/' src/game/ai/civilians/civilian-descent.ts
  it("when a guest makes it from the seed, and when one who comes late takes it from the host, then everybody has the host's name, skin and hair in both", () => {
    const [host, guest, late] = [createCityState(31, map, 150), createCityState(31, map, 150), createCityState(31, map, 150)];
    for (const city of [host, guest]) {
      runTicks(city, 1);
      for (let day = 1; day <= 60; day++) {
        runGameDay(city, tickOfHour(city, day, 0));
        buildAnswer(city, tickOfHour(city, day, 0));
      }
    }
    const born = generatedPeople(host).filter((resident) => intAt(host, resident, RESIDENT_INT.birthDay) > 0);
    expect(born.length, "born since the start").toBeGreaterThan(0);
    const taken = takeCity(late, packCity(host, new Float64Array(0)));
    expect(typeof taken === "string" ? taken : "", "what is wrong with the city the late one takes").toBe("");
    for (const [name, city] of [["the guest", guest], ["the late one", late]] as const) {
      for (const field of ["descent", "firstName", "familyName", "who"] as const) {
        const column = (state: CityState): number[] => generatedPeople(state).map((resident) => intAt(state, resident, RESIDENT_INT[field]));
        expect(firstMismatch(column(city), column(host)), `${name}'s ${field}`).toBeUndefined();
      }
    }
  });
});

describe("given the named people of Moore Park", () => {
  // mutation: sed -i 's/descentOf(BACKGROUND.africanAmerican, 12, 0)/descentOf(BACKGROUND.africanAmerican, 1, 0)/' src/game/ai/civilians/civilian-cast.ts
  it("when each is set beside the family name and the parents, then the skin goes with both", () => {
    const people = CAST.filter((member) => member.species === SPECIES.person);
    expect(people.length, "named people").toBeGreaterThan(5);
    for (const member of people) expect(fits(member.family, "families", toneOf(member.descent)), `${member.first} ${member.family}`).toBe(true);
    const ofKey = (key: string | null): CastMember | undefined => CAST.find((member) => member.key === key);
    const children = people.filter((member) => member.parent !== null);
    expect(children.length, "named children").toBe(2);
    for (const child of children) {
      const mother = ofKey(child.parent)!;
      const father = ofKey(mother.partner) ?? mother;
      expect(child.age, `${child.first}'s age`).toBeLessThan(ADULT_AGE);
      expectBetweenParents([{ label: child.first, mother: mother.descent, father: father.descent, own: child.descent }], "named children");
    }
  });
});

describe("given the foot cops of forty cities", () => {
  // mutation: sed -i 's/ poses.colouring\[cop\] = colouringOf(officerDescent(seed, cop));/ poses.colouring[cop] = colouringOf(officerDescent(seed + 1, cop));/' src/game/ai/openworld-crime/crime-poses.ts
  it("when an officer's name is set beside the skin the officer is drawn in, then four in five or more go together", () => {
    let cops = 0;
    let fitting = 0;
    for (let seed = 1; seed <= 40; seed++) {
      const poses = newCopPoses(seed);
      for (let cop = 0; cop < FOOT_COP_COUNT; cop++) {
        expect(poses.colouring[cop], "an officer's colouring").toBeGreaterThan(0);
        cops++;
        if (fits(officerName(seed, cop, false).split(" ")[1]!, "families", toneOf(poses.colouring[cop]!))) fitting++;
      }
    }
    expect(fitting / cops, "share whose family name goes with the skin").toBeGreaterThan(0.8);
  });
});
