import { describe, expect, it } from "vitest";
import { layOutLots } from "../../world/openworld/openworld-lots.ts";
import { buildOpenWorldMap } from "../../world/openworld/openworld-map.ts";
import { PLACE_NAMES } from "../../world/openworld/openworld-programme.ts";
import { DECISION_HZ, EVENT_KIND, FLAG, NO_PLACE, RESIDENT_INT, RESIDENT_INT_STRIDE, TICKS_PER_GAME_DAY, TICKS_PER_GAME_HOUR } from "./civilian-constants.ts";
import { queueEvents } from "./civilian-events.ts";
import { historyLines } from "./civilian-mood.ts";
import { tickOfHour } from "./civilian-run.test-util.ts";
import { isHomeless, type CityState } from "./civilian-state.ts";
import { computeTick } from "./civilian-tick.ts";
import { TRAIT } from "./civilian-traits.ts";
import { applyAnswer } from "./civilian-wire.ts";
import { CrimeDesk } from "./society-crime.ts";
import { isHeld } from "./society-custody.ts";
import { collectRents, findHome, payDay } from "./society-money.ts";
import { DEPOSIT_RENTS, RENT } from "./society-street.ts";
import { judgeAbsence } from "./society-work.ts";
import { intAt, placeIn, stageByTrait, stageResident } from "./society.test-util.ts";
import { createCityState } from "./society.ts";

const map = buildOpenWorldMap(layOutLots());
const SHOP = placeIn(map, PLACE_NAMES.bodega);
const SHELTER = placeIn(map, PLACE_NAMES.shelter);

function put(state: CityState, resident: number, fields: Readonly<Record<number, number>>): void {
  for (const [field, value] of Object.entries(fields)) state.ints[resident * RESIDENT_INT_STRIDE + Number(field)] = value;
}

/** Somebody with `purse` coins who has an empty home to herself (`also`: who lives there with her, by age), with no family and no friends, and the morning its rent is due. */
function tenant(purse: number, also: readonly number[] = []) {
  const state = createCityState(5, map, 60);
  const home = state.index.homes.find((place) => state.occupants[place] === 0 && !state.castHomes.has(place))!;
  const day = 7 + (home % 7);
  const tick = tickOfHour(state, day, 0);
  const [one, ...others] = Array.from({ length: 1 + also.length }, (_, at) => state.cast.length + at) as [number, ...number[]];
  for (const [at, who] of [one, ...others].entries()) {
    stageResident(state, who, { place: home, tick, age: at === 0 ? 40 : also[at - 1]!, nextDecision: tick + 30 * TICKS_PER_GAME_DAY });
    put(state, who, { [RESIDENT_INT.partner]: NO_PLACE, [RESIDENT_INT.parent]: NO_PLACE, [RESIDENT_INT.friend0]: NO_PLACE, [RESIDENT_INT.purse]: 0 });
  }
  put(state, one, { [RESIDENT_INT.purse]: purse });
  state.occupants[home] = 1 + also.length;
  return { state, home, day, tick, one, others };
}

/** The rents of the morning `later` days on. */
function morning({ state, day, tick }: ReturnType<typeof tenant>, later: number): void {
  collectRents(state, day + later, tick + later * TICKS_PER_GAME_DAY);
}

describe("given somebody who lives on her own", () => {
  // mutation: sed -i 's/^const RENT_DAYS = 7;/const RENT_DAYS = 1;/' src/game/ai/civilians/society-money.ts
  it("when two weeks of rents are collected from what she has put by, then she pays twice, once a week", () => {
    const flat = tenant(3 * RENT);
    const paid: number[] = [];
    for (let later = 0; later < 14; later++) {
      const before = intAt(flat.state, flat.one, RESIDENT_INT.purse);
      morning(flat, later);
      if (intAt(flat.state, flat.one, RESIDENT_INT.purse) < before) paid.push(later);
    }
    expect(paid.join(), "the mornings she paid").toBe("0,7");
    expect(intAt(flat.state, flat.one, RESIDENT_INT.purse), "left of three rents").toBe(RENT);
  });

  // mutation: sed -i 's/^const DAYS_ALLOWED = 3;/const DAYS_ALLOWED = 30;/' src/game/ai/civilians/society-money.ts
  it("when she has nothing and it is due, then she is warned that morning, lives there three days more, and on the next has no home", () => {
    const flat = tenant(0);
    const without: boolean[] = [];
    for (let later = 0; later < 4; later++) {
      morning(flat, later);
      if (later === 0) expect(historyLines(flat.state, flat.one)[0], "her newest line the first morning").toContain("could not pay the rent");
      without.push(isHomeless(flat.state, flat.one));
    }
    expect(without.join(), "without a home on each morning").toBe("false,false,false,true");
    expect(historyLines(flat.state, flat.one)[0], "her newest line").toContain("is out on the street");
  });

  // mutation: sed -i 's/^  for (const payer of PAYERS) setInt(state, payer, RESIDENT_INT.rentMissed, 0);$//' src/game/ai/civilians/society-money.ts
  it("when she comes by the money in those days, then she pays, keeps her home and owes nothing", () => {
    const flat = tenant(0);
    morning(flat, 0);
    put(flat.state, flat.one, { [RESIDENT_INT.purse]: RENT + 1 });
    for (let later = 1; later < 6; later++) morning(flat, later);
    expect(isHomeless(flat.state, flat.one), "without a home").toBe(false);
    expect([intAt(flat.state, flat.one, RESIDENT_INT.purse), intAt(flat.state, flat.one, RESIDENT_INT.rentMissed)].join(), "coins left, days behind").toBe("1,0");
  });

  // mutation: sed -i 's/^  if (host === -1) {/  if (host !== -2) {/' src/game/ai/civilians/society-money.ts
  it("when she cannot pay and a grown daughter elsewhere has room, then the daughter takes her in, and both know it", () => {
    const flat = tenant(0);
    const daughter = flat.one + 1;
    const house = flat.state.index.homes.find((place) => flat.state.occupants[place] === 0 && place !== flat.home && !flat.state.castHomes.has(place))!;
    stageResident(flat.state, daughter, { place: house, tick: flat.tick, age: 25, nextDecision: flat.tick + 30 * TICKS_PER_GAME_DAY });
    flat.state.occupants[house] = 1;
    put(flat.state, daughter, { [RESIDENT_INT.parent]: flat.one, [RESIDENT_INT.purse]: 3 * RENT });
    for (let later = 0; later < 4; later++) morning(flat, later);
    expect(intAt(flat.state, flat.one, RESIDENT_INT.home), "where she lives").toBe(house);
    expect(historyLines(flat.state, flat.one)[0], "her newest line").toContain("was taken in by");
    expect(historyLines(flat.state, daughter)[0], "her daughter's newest line").toMatch(/^took .+ in$/);
  });

  // mutation: sed -i 's/  const home = purse >= asked ? homeFor(state, 1, pick) : NO_PLACE;/  const home = homeFor(state, 1, pick);/' src/game/ai/civilians/society-money.ts
  it("when she has none and tries for a room, then with a job one rent will do, without it takes three, and what it costs is gone", () => {
    const asks = (purse: number, work: number): string => {
      const { state, one, tick } = tenant(purse);
      put(state, one, { [RESIDENT_INT.home]: SHELTER, [RESIDENT_INT.work]: work });
      findHome(state, one, 0.5, tick);
      return isHomeless(state, one) ? "none" : `a room, ${intAt(state, one, RESIDENT_INT.purse)} left`;
    };
    expect(asks(DEPOSIT_RENTS * RENT - 1, NO_PLACE), "without a job, a coin short").toBe("none");
    expect(asks(DEPOSIT_RENTS * RENT + 2, NO_PLACE), "without a job").toBe("a room, 2 left");
    expect(asks(RENT - 1, SHOP), "with a job, a coin short").toBe("none");
    expect(asks(RENT, SHOP), "with a job").toBe("a room, 0 left");
  });
});

describe("given a mother with a child of six and nothing in her purse", () => {
  // mutation: sed -i 's/missed > DAYS_ALLOWED \&\& !hasChildren/missed > DAYS_ALLOWED/' src/game/ai/civilians/society-money.ts
  it("when the rent is missed for ten days, then they still live there", () => {
    const flat = tenant(0, [6]);
    for (let later = 0; later < 10; later++) morning(flat, later);
    expect(intAt(flat.state, flat.one, RESIDENT_INT.home), "the mother's home").toBe(flat.home);
    expect(intAt(flat.state, flat.others[0]!, RESIDENT_INT.home), "the child's").toBe(flat.home);
  });
});

/** A clerk of the bodega held since `hours` hours before midnight, with `boss` the only other one who works there: by the kindest or the hardest of the city. */
function heldClerk(hours: number, soft: boolean) {
  const state = createCityState(5, map, 60);
  const tick = tickOfHour(state, 9, 0);
  for (let other = 0; other < state.capacity; other++) if (intAt(state, other, RESIDENT_INT.work) === SHOP) put(state, other, { [RESIDENT_INT.work]: NO_PLACE });
  const people = stageByTrait(state, tick - 5 * TICKS_PER_GAME_DAY, map.places.findIndex((_, place) => state.index.homes.includes(place)), TRAIT.generosity);
  const boss = soft ? people.at(-1)! : people[0]!;
  const clerk = people[people.length >> 1]!;
  for (const [who, title] of [[boss, 2], [clerk, 0]] as const) put(state, who, { [RESIDENT_INT.work]: SHOP, [RESIDENT_INT.jobTitle]: title, [RESIDENT_INT.shiftStart]: 9 });
  put(state, clerk, { [RESIDENT_INT.arriveTick]: tick - hours * TICKS_PER_GAME_HOUR, [RESIDENT_INT.nextDecisionTick]: tick + TICKS_PER_GAME_DAY, [RESIDENT_INT.cell]: 0, [RESIDENT_INT.flags]: FLAG.custody });
  return { state, tick, clerk, boss };
}

describe("given a clerk held by the police at midnight", () => {
  /** Of a hundred evenly drawn rolls, on how many she is sacked. */
  function sackedOf(hours: number, soft: boolean): number {
    const { state, tick, clerk } = heldClerk(hours, soft);
    const ints = state.ints.slice();
    let sacked = 0;
    for (let roll = 0; roll < 100; roll++) {
      state.ints.set(ints);
      judgeAbsence(state, clerk, (roll + 0.5) / 100, tick);
      if (intAt(state, clerk, RESIDENT_INT.work) === NO_PLACE) sacked++;
    }
    return sacked;
  }

  // mutation: sed -i 's/^const SACK_A_SHIFT = 0.23;/const SACK_A_SHIFT = 0;/' src/game/ai/civilians/society-work.ts
  it("when her boss hears of it, then one missed shift costs her the job sometimes and three far more often, a kind boss less often, and an evening's arrest never", () => {
    const [once, thrice, kindly] = [sackedOf(20, false), sackedOf(68, false), sackedOf(68, true)];
    expect(once, "of a hundred, after one missed shift").toBeGreaterThan(5);
    expect(once, "of a hundred, after one missed shift").toBeLessThan(60);
    expect(thrice, "after three").toBeGreaterThan(1.8 * once);
    expect(kindly, "after three, with a kind boss").toBeLessThan(thrice);
    expect(sackedOf(4, false), "taken in at eight in the evening, after work").toBe(0);
  });

  // mutation: sed -i 's/ \&\& !hasMissedShift(state, resident, tick)//' src/game/ai/civilians/society-money.ts
  it("when the day's wages are paid, then she gets none and the one who was at work does", () => {
    const { state, tick, clerk, boss } = heldClerk(20, false);
    for (const who of [clerk, boss]) {
      put(state, who, { [RESIDENT_INT.purse]: 0 });
      payDay(state, who, 40, tick);
    }
    expect([clerk, boss].map((who) => intAt(state, who, RESIDENT_INT.purse)).join(), "coins of the one held and of her boss").toBe("0,3");
  });
});

describe("given a city of 60 on the host and its guest's copy, which only hears the answers, with everybody arrested who commits a crime", () => {
  // mutation: sed -i '/^  state.ints\[at\] = value;$/{n;s/.*//;}' src/game/ai/civilians/society-money.ts
  it("when ten days have gone by, then every row of the two is the same at every look, with somebody held and somebody warned about the rent on the way", () => {
    const [host, guest] = [createCityState(2, map, 60), createCityState(2, map, 60)];
    const desk = new CrimeDesk(host.capacity);
    const due = new Int32Array(host.capacity);
    const arrests: { tick: number; who: number }[] = [];
    let apart = "";
    let held = 0;
    let behind = 0;
    for (let tick = 0; tick < 10 * TICKS_PER_GAME_DAY; tick++) {
      const events: number[] = [];
      for (let at = desk.collect(host, tick, due) - 1; at >= 0; at--) {
        events.push(EVENT_KIND.crime, due[at]!, tick / DECISION_HZ);
        arrests.push({ tick: tick + 60, who: due[at]! });
      }
      while (arrests.length > 0 && arrests[0]!.tick <= tick) events.push(EVENT_KIND.bust, arrests.shift()!.who, tick / DECISION_HZ);
      if (events.length > 0) for (const state of [host, guest]) queueEvents(state, tick, events);
      applyAnswer(guest, computeTick(host, tick));
      if (tick % TICKS_PER_GAME_HOUR !== 0) continue;
      const cell = host.ints.findIndex((value, at) => value !== guest.ints[at]);
      if (cell !== -1 && apart === "") apart = `tick ${tick}: resident ${Math.floor(cell / RESIDENT_INT_STRIDE)}, field ${cell % RESIDENT_INT_STRIDE}`;
      for (let resident = 0; resident < host.capacity; resident++) {
        if (isHeld(host, resident, tick)) held++;
        if (intAt(host, resident, RESIDENT_INT.rentMissed) > 0) behind++;
      }
    }
    expect(apart, "the first cell that differs").toBe("");
    expect(held, "control: hours somebody was held").toBeGreaterThan(0);
    expect(behind, "control: hours somebody was behind with the rent").toBeGreaterThan(0);
  });
});
