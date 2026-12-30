import { describe, expect, it } from "vitest";
import { layOutLots } from "../../world/openworld/openworld-lots.ts";
import { buildOpenWorldMap } from "../../world/openworld/openworld-map.ts";
import { ADULT_AGE, birthDayFor } from "./civilian-ages.ts";
import { packCity, takeCity } from "./city-snapshot.ts";
import { dayOf } from "./civilian-clock.ts";
import { HISTORY_FIELD, HISTORY_FIELDS, LOG_LINES, NO_PLACE, PURPOSE, RESIDENT_INT, RESIDENT_INT_STRIDE, SPECIES, TICKS_PER_GAME_DAY, TICKS_PER_GAME_HOUR } from "./civilian-constants.ts";
import { historyLines, residentNameText } from "./civilian-mood.ts";
import { EVENT_CODE, VISIT_BASE } from "./civilian-names.ts";
import { holderOf, learnerOf, learnsOf, roleOf, STAGE } from "./civilian-roles.ts";
import { runTicks, stateDigest } from "./civilian-run.test-util.ts";
import { ageOf, isNamed, type CityState } from "./civilian-state.ts";
import { SERVICE } from "./litter-table.ts";
import { SIGN } from "./feed-shown.ts";
import { isSignUp, radioHome, radioRole } from "./feed-signs.ts";
import { hostOnAir } from "./society-awake.ts";
import { worthiestFor } from "./society-heirs.ts";
import { intAt } from "./society.test-util.ts";
import { createCityState } from "./society.ts";

const map = buildOpenWorldMap(layOutLots());
const NO_LOG = new Float64Array(0);
/** Nobody lives as long: whoever is this old is gone the next morning. */
const PAST_ALL_YEARS = 130;

function cityOf(seed: number): CityState {
  return createCityState(seed, map, 150);
}

function today(state: CityState): number {
  return dayOf(state.nextTick, state.startHour);
}

function setAge(state: CityState, resident: number, age: number): void {
  state.ints[resident * RESIDENT_INT_STRIDE + RESIDENT_INT.birthDay] = birthDayFor(age, today(state));
}

function people(state: CityState): number[] {
  return Array.from({ length: state.capacity }, (_, resident) => resident).filter((resident) => intAt(state, resident, RESIDENT_INT.alive) === 1 && intAt(state, resident, RESIDENT_INT.species) === SPECIES.person);
}

/** The radio's host and heir at one hour of a run. */
type Hour = { host: number; heir: number; stage: number; onAir: number; bothUp: boolean; banner: boolean };

function hourNow(state: CityState): Hour {
  const role = radioRole(state);
  const tick = state.nextTick - 1;
  const heir = learnerOf(state, role);
  const host = holderOf(state, role);
  const isUp = (resident: number): boolean => resident !== NO_PLACE && intAt(state, resident, RESIDENT_INT.legPurpose) === PURPOSE.midnightShow && intAt(state, resident, RESIDENT_INT.arriveTick) <= tick;
  return { host, heir, stage: heir === NO_PLACE ? -1 : intAt(state, heir, RESIDENT_INT.stage), onAir: hostOnAir(state, tick), bothUp: isUp(host) && isUp(heir), banner: isSignUp(state, radioHome(state), SIGN.newHands, tick) };
}

/** Runs `state` an hour at a time until the radio is somebody else's, or `days` are over. */
function untilHandedOn(state: CityState, days: number): Hour[] {
  const first = holderOf(state, radioRole(state));
  const hours: Hour[] = [];
  for (let hour = 0; hour < days * 24 && holderOf(state, radioRole(state)) === first; hour++) {
    runTicks(state, TICKS_PER_GAME_HOUR);
    hours.push(hourNow(state));
  }
  return hours;
}

describe("given the pirate radio's host at fifty, some years before she gives it up", () => {
  const state = cityOf(1);
  const dee = holderOf(state, radioRole(state));
  setAge(state, dee, 50);
  const hours = untilHandedOn(state, 40);
  const heir = holderOf(state, radioRole(state));

  // mutation: sed -i 's/ === STAGE.alone;$/ === 9;/' src/game/ai/civilians/civilian-roles.ts
  it("when the days go by, then her heir first sits at the mast with her, then does one show alone, and only then is it handed over under a banner, the two of them up there together", () => {
    const learned = hours.filter((hour) => hour.heir === heir);
    const withHer = learned.findIndex((hour) => hour.stage === STAGE.learning && hour.bothUp);
    const alone = learned.findIndex((hour) => hour.stage === STAGE.alone && hour.onAir === heir);
    const handOver = learned.findIndex((hour) => hour.stage === STAGE.handOver && hour.bothUp && hour.banner);
    expect(withHer, "an hour with her at the mast").toBeGreaterThanOrEqual(0);
    expect(alone, "then an hour on the air without her").toBeGreaterThan(withHer);
    expect(handOver, "then the two at the hand-over").toBeGreaterThan(alone);
    expect(learned.filter((hour) => hour.stage === STAGE.alone).some((hour) => hour.bothUp), "up there with her on the night alone").toBe(false);
  });

  // mutation: sed -i 's/^  write(state, resident, RESIDENT_INT.role, -1);$//' src/game/ai/civilians/society-heirs.ts
  it("when it is handed over, then she lives on as anybody does, and the heir, a grown-up, is the one on the air", () => {
    expect(intAt(state, dee, RESIDENT_INT.alive), "she lives").toBe(1);
    expect(roleOf(state, dee), "her story").toBe(NO_PLACE);
    expect(isNamed(state, dee), "one of the cast").toBe(false);
    expect(ageOf(state, heir, today(state)), "the heir's years").toBeGreaterThanOrEqual(ADULT_AGE);
    const nights = Array.from({ length: 4 * 24 }, () => {
      runTicks(state, TICKS_PER_GAME_HOUR);
      return hourNow(state).onAir;
    }).filter((onAir) => onAir !== NO_PLACE);
    expect(nights.length, "hours on the air in the next days").toBeGreaterThan(0);
    expect(nights.every((onAir) => onAir === heir), "all of them the heir's").toBe(true);
  });
});

describe("given a host of the pirate radio who dies early", () => {
  // mutation: sed -i 's/^  let heir = learnerOf(state, role);/  let heir = NO_PLACE;/' src/game/ai/civilians/society-heirs.ts
  it("when somebody was learning it from her, then it is hers the same day, however little she had learned", () => {
    const state = cityOf(1);
    const role = radioRole(state);
    const dee = holderOf(state, role);
    const learner = worthiestFor(state, role, dee, today(state));
    state.ints[learner * RESIDENT_INT_STRIDE + RESIDENT_INT.learns] = role + 1;
    setAge(state, dee, PAST_ALL_YEARS);
    let told = "";
    for (let hour = 0; hour < 2 * 24; hour++) {
      runTicks(state, TICKS_PER_GAME_HOUR);
      told += historyLines(state, learner)[0] ?? "";
    }
    expect(intAt(state, dee, RESIDENT_INT.role), "the dead has none").toBe(-1);
    expect(holderOf(state, role), "whoever has it").toBe(learner);
    expect(learnsOf(state, learner), "and learns it no more").toBe(NO_PLACE);
    expect(told, "her log, hour by hour").toContain("carries on alone with the pirate radio");
  });

  // mutation: sed -i 's/^    raiseSign(state, home, SIGN.helpWanted, tick);$//' src/game/ai/civilians/society-heirs.ts
  it("when nobody was, then the nights are silent and the house says so until a grown-up takes it up", () => {
    const state = cityOf(2);
    const role = radioRole(state);
    setAge(state, holderOf(state, role), PAST_ALL_YEARS);
    let silent = 0;
    let isWanted = false;
    for (let hour = 0; hour < 30 * 24 && (silent === 0 || holderOf(state, role) === NO_PLACE); hour++) {
      runTicks(state, TICKS_PER_GAME_HOUR);
      if (holderOf(state, role) !== NO_PLACE) continue;
      silent++;
      expect(hostOnAir(state, state.nextTick - 1), "on the air without a host").toBe(NO_PLACE);
      isWanted ||= isSignUp(state, radioHome(state), SIGN.helpWanted, state.nextTick - 1);
    }
    expect(silent, "hours without a host").toBeGreaterThan(0);
    expect(isWanted, "HELP WANTED in its window").toBe(true);
    const host = holderOf(state, role);
    expect(host, "somebody took it up").not.toBe(NO_PLACE);
    expect(ageOf(state, host, today(state)), "her years").toBeGreaterThanOrEqual(ADULT_AGE);
  });
});

describe("given a city whose people are all of one age", () => {
  // mutation: sed -i 's/alone: "did the midnight show", from: 18,/alone: "did the midnight show", from: 10,/' src/game/ai/civilians/civilian-roles.ts
  it("when an heir for the midnight show is looked for, then nobody of seventeen is one, and somebody of eighteen is", () => {
    const state = cityOf(3);
    const role = radioRole(state);
    const heirAt = (age: number): number => {
      for (const resident of people(state)) if (resident >= state.cast.length) setAge(state, resident, age);
      return worthiestFor(state, role, holderOf(state, role), today(state));
    };
    expect(heirAt(ADULT_AGE - 1), "at seventeen").toBe(NO_PLACE);
    expect(heirAt(ADULT_AGE), "at eighteen").not.toBe(NO_PLACE);
  });
});

/** Every story's holder and learner in `state`, as one line. */
function storiesOf(state: CityState): string {
  return state.cast.map((_, role) => `${holderOf(state, role)}/${learnerOf(state, role)}`).join(" ");
}

describe("given a city in which stories are being learned", () => {
  // mutation: sed -i 's/^  learns: { least: 0, most: (state) => state.cast.length },/  learns: { least: 0, most: () => 0 },/' src/game/ai/civilians/city-fields.ts
  it("when a guest takes it from the host, then for ten days more both have the same holders and heirs, and the same city", () => {
    const host = cityOf(1);
    runTicks(host, 10 * TICKS_PER_GAME_DAY);
    expect(host.cast.some((_, role) => learnerOf(host, role) !== NO_PLACE), "control: somebody learns").toBe(true);
    const guest = cityOf(1);
    expect(typeof takeCity(guest, packCity(host, NO_LOG)), "the guest takes the city").not.toBe("string");
    for (let day = 0; day < 10; day++) {
      runTicks(host, TICKS_PER_GAME_DAY);
      runTicks(guest, TICKS_PER_GAME_DAY);
      expect(storiesOf(guest), `stories on day ${day}`).toBe(storiesOf(host));
    }
    expect(stateDigest(guest)).toBe(stateDigest(host));
  });

  // mutation: sed -i 's/^    if (heir === NO_PLACE) lookForHeir(/    if (tick > 0) lookForHeir(/' src/game/ai/civilians/society-heirs.ts
  it("when fifteen days go by, then at no hour has a story two holders or two learners, or anybody two stories to learn", () => {
    const state = cityOf(4);
    for (let hour = 0; hour < 15 * 24; hour++) {
      runTicks(state, TICKS_PER_GAME_HOUR);
      const held = people(state).map((resident) => roleOf(state, resident)).filter((role) => role !== NO_PLACE);
      const learned = people(state).map((resident) => learnsOf(state, resident)).filter((role) => role !== NO_PLACE);
      expect(new Set(held).size, `holders at hour ${hour}`).toBe(held.length);
      expect(new Set(learned).size, `learners at hour ${hour}`).toBe(learned.length);
    }
  });
});

describe("given an animal of the cast past its years", () => {
  // mutation: sed -i 's/^  state.ints\[base + RESIDENT_INT.birthDay\] = day;$//' src/game/ai/civilians/society-day.ts
  it("when the next day begins, then a young one of the same name has its place and its story", () => {
    const state = cityOf(1);
    const cat = state.cast.findIndex(({ member }) => member.key === "biscuit");
    setAge(state, cat, 20);
    const name = residentNameText(state, cat);
    runTicks(state, 2 * TICKS_PER_GAME_DAY);
    expect(ageOf(state, cat, today(state)), "its years").toBeLessThanOrEqual(2);
    expect(residentNameText(state, cat)).toBe(`${name} the 2nd`);
    expect(roleOf(state, cat), "its story").toBe(cat);
    expect(historyLines(state, cat).join("; ")).toContain(`took the place of ${name}, who died of old age`);
  });
});

/** Where each line of the life log keeps its code, and the mood's own. */
function codeSlots(state: CityState): number[] {
  return Array.from({ length: state.capacity }, (_, resident) => resident * RESIDENT_INT_STRIDE).flatMap((base) => [base + RESIDENT_INT.moodEvent, ...Array.from({ length: LOG_LINES }, (_, line) => base + RESIDENT_INT.history + line * HISTORY_FIELDS + HISTORY_FIELD.code)]);
}

/** Blanks the lines that no city had before stories were handed on. */
function forgetNewLines(state: CityState): void {
  for (const slot of codeSlots(state)) if (state.ints[slot]! > EVENT_CODE.sweptOut && state.ints[slot]! < VISIT_BASE) state.ints[slot] = EVENT_CODE.sweptOut;
}

/** Makes `state` what a city saved before stories were handed on was: a cast whose years stand still, no story in any row, the walks' codes right after the street sweeper's. */
function asSavedBefore(state: CityState): void {
  for (let resident = 0; resident < state.capacity; resident++) {
    const base = resident * RESIDENT_INT_STRIDE;
    for (const field of [RESIDENT_INT.role, RESIDENT_INT.learns, RESIDENT_INT.stage, RESIDENT_INT.lessons, RESIDENT_INT.agelessDays]) state.ints[base + field] = 0;
    if (resident < state.cast.length) state.ints[base + RESIDENT_INT.birthDay] = birthDayFor(state.cast[resident]!.member.age, 0);
  }
  for (const slot of codeSlots(state)) if (state.ints[slot]! >= VISIT_BASE) state.ints[slot]! -= VISIT_BASE - (EVENT_CODE.sweptOut + 1);
  forgetIceCream(state);
}

/** The litter table of a city saved before the ice cream truck: one service less. */
function forgetIceCream({ litter }: CityState): void {
  Object.assign(litter, { ints: litter.ints.filter((_, at) => at !== SERVICE.iceCream) });
}

describe("given a city saved on its fifth day, before stories were handed on", () => {
  const before = cityOf(1);
  runTicks(before, 5 * TICKS_PER_GAME_DAY);
  forgetNewLines(before);
  const feeds = people(before).map((resident) => historyLines(before, resident).join("; "));
  asSavedBefore(before);
  const state = cityOf(1);
  const taken = takeCity(state, packCity(before, NO_LOG));

  // mutation: sed -i 's/^    state.ints\[base + RESIDENT_INT.agelessDays\] = day;$//' src/game/ai/civilians/society-heirs.ts
  it("when it is loaded, then each of the cast has her own story and the years she was said to have, and is older a week later", () => {
    expect(typeof taken, String(taken)).not.toBe("string");
    const years = (): number[] => state.cast.map((_, resident) => ageOf(state, resident, today(state)));
    expect(state.cast.every((_, resident) => roleOf(state, resident) === resident), "each her own").toBe(true);
    expect(years().join()).toBe(state.cast.map(({ member }) => member.age).join());
    const dee = holderOf(state, radioRole(state));
    const then = years()[dee]!;
    runTicks(state, 7 * TICKS_PER_GAME_DAY);
    expect(years()[dee]! - then, "Dee's years in a week").toBe(7);
  });

  // mutation: sed -i 's/^  if (isOlder) moveVisits(state, hasNoStories ? VISITS_BEFORE_HEIRS : VISITS_BEFORE_ICE_CREAM);/  void isOlder;/' src/game/ai/civilians/society-heirs.ts
  it("when it is loaded, then every line of everybody's life reads as it did", () => {
    const loaded = cityOf(1);
    takeCity(loaded, packCity(before, NO_LOG));
    const read = people(loaded).map((resident) => historyLines(loaded, resident).join("; "));
    expect(read.filter((feed, at) => feed !== feeds[at]).slice(0, 3).join(" | ")).toBe("");
    expect(feeds.some((feed) => feed.length > 0), "control: they have lines").toBe(true);
  });
});

describe("given a city saved on its fifth day, after stories were handed on and before the ice cream truck", () => {
  // mutation: sed -i 's/^const VISITS_BEFORE_ICE_CREAM = 129;/const VISITS_BEFORE_ICE_CREAM = 114;/' src/game/ai/civilians/society-heirs.ts
  // mutation: sed -i 's/ 0, \.\.\.litter.subarray(SERVICE.iceCream));/ ...litter.subarray(SERVICE.iceCream), 0);/' src/game/ai/civilians/city-snapshot.ts
  it("when it is loaded, then every line of everybody's life reads as it did, and the bins are as full and the pieces lie where they did", () => {
    const saved = cityOf(1);
    runTicks(saved, 5 * TICKS_PER_GAME_DAY);
    const linesOf = (state: CityState): string[] => people(state).map((resident) => historyLines(state, resident).join("; "));
    const feeds = linesOf(saved);
    const streets = saved.litter.ints.slice(saved.litter.binBase).join();
    for (const slot of codeSlots(saved)) if (saved.ints[slot]! >= VISIT_BASE) saved.ints[slot]! -= 1;
    forgetIceCream(saved);
    const state = cityOf(1);
    const taken = takeCity(state, packCity(saved, NO_LOG));
    expect(typeof taken, String(taken)).not.toBe("string");
    expect(linesOf(state).filter((feed, at) => feed !== feeds[at]).slice(0, 3).join(" | ")).toBe("");
    expect(state.litter.ints.slice(state.litter.binBase).join() === streets, "the bins and the pieces").toBe(true);
  });
});
