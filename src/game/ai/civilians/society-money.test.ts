import { describe, expect, it } from "vitest";
import { layOutLots } from "../../world/openworld/openworld-lots.ts";
import { buildOpenWorldMap } from "../../world/openworld/openworld-map.ts";
import { PLACE_NAMES } from "../../world/openworld/openworld-programme.ts";
import { DECISION_HZ, EVENT_KIND, FLAG, NO_PLACE, RESIDENT_INT, RESIDENT_INT_STRIDE, TICKS_PER_GAME_DAY, TICKS_PER_GAME_HOUR, DEPOSIT_RENTS, RENT } from "./civilian-constants.ts";
import { queueEvents } from "./civilian-events.ts";
import { historyLines } from "./civilian-mood.ts";
import { tickOfHour } from "./civilian-run.test-util.ts";
import { isHomeless, type CityState } from "./civilian-state.ts";
import { computeTick } from "./civilian-tick.ts";
import { TRAIT, traitOf } from "./civilian-traits.ts";
import { applyAnswer } from "./civilian-wire.ts";
import { CrimeDesk } from "./society-crime.ts";
import { isHeld } from "./society-custody.ts";
import { runGameDay } from "./society-day.ts";
import { collectRents, findHome, payDay } from "./society-money.ts";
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

  // mutation: sed -i 's/^const DAYS_ALLOWED = 2;/const DAYS_ALLOWED = 30;/' src/game/ai/civilians/society-money.ts
  it("when she has nothing and it is due, then she is warned that morning, lives there two days more, and on the next has no home", () => {
    const flat = tenant(0);
    const without: boolean[] = [];
    for (let later = 0; later < 3; later++) {
      morning(flat, later);
      if (later === 0) expect(historyLines(flat.state, flat.one)[0], "her newest line the first morning").toContain("could not pay the rent");
      without.push(isHomeless(flat.state, flat.one));
    }
    expect(without.join(), "without a home on each morning").toBe("false,false,true");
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

  // mutation: sed -i 's/intAt(state, host, RESIDENT_INT.rentMissed) <= 0/intAt(state, host, RESIDENT_INT.rentMissed) === 0/' src/game/ai/civilians/society-money.ts
  it("when the daughter has only just paid for a room of her own, then she takes her in all the same", () => {
    const flat = tenant(0);
    const daughter = flat.one + 1;
    const { state } = flat;
    const house = state.index.homes.find((place) => state.occupants[place] === 0 && place % 7 === (flat.day + 5) % 7 && state.index.homeRoom[place]! > 1 && !state.castHomes.has(place))!;
    stageResident(state, daughter, { place: SHELTER, home: SHELTER, tick: flat.tick, age: 25, work: SHOP, nextDecision: flat.tick + 30 * TICKS_PER_GAME_DAY });
    put(state, daughter, { [RESIDENT_INT.parent]: flat.one, [RESIDENT_INT.purse]: RENT });
    for (const place of state.index.homes) if (place !== flat.home) state.occupants[place] = place === house ? 0 : state.index.homeRoom[place]!;
    findHome(state, daughter, 0, flat.tick);
    expect(intAt(state, daughter, RESIDENT_INT.home), "control: the daughter's room").toBe(house);
    for (let later = 0; later < 4; later++) morning(flat, later);
    expect(intAt(state, flat.one, RESIDENT_INT.home), "where she lives").toBe(house);
  });

  // mutation: sed -i 's/^  if (purse < asked) return;$//' src/game/ai/civilians/society-money.ts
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

  // mutation: sed -i 's/ || (intAt(state, host, RESIDENT_INT.flags) \& FLAG.custody) !== 0) return false;/) return false;/' src/game/ai/civilians/society-money.ts
  it("when she cannot pay and the daughter with room is in a cell, then nobody takes her in", () => {
    const flat = tenant(0);
    const daughter = flat.one + 1;
    const house = flat.state.index.homes.find((place) => flat.state.occupants[place] === 0 && place !== flat.home && !flat.state.castHomes.has(place))!;
    stageResident(flat.state, daughter, { place: house, tick: flat.tick, age: 25, flags: FLAG.custody, nextDecision: flat.tick + 30 * TICKS_PER_GAME_DAY });
    flat.state.occupants[house] = 1;
    put(flat.state, daughter, { [RESIDENT_INT.parent]: flat.one, [RESIDENT_INT.purse]: 3 * RENT });
    for (let later = 0; later < 4; later++) morning(flat, later);
    expect(isHomeless(flat.state, flat.one), "without a home").toBe(true);
  });
});

/** The least and the most disciplined of a city, thirty years old, and `one` set to `age` with `work` (a trait goes with the birthday, so nobody's age is changed but through `age`, and the least disciplined of that age is asked for). */
function leastDisciplined(age: number, work: number, home: number, day: number): { state: CityState; one: number } {
  const state = createCityState(5, map, 300);
  const tick = tickOfHour(state, day, 0);
  let one = -1;
  for (let resident = state.cast.length; resident < state.capacity; resident++) {
    if (intAt(state, resident, RESIDENT_INT.alive) === 0) continue;
    stageResident(state, resident, { place: home, tick, age, work, nextDecision: tick + 90 * TICKS_PER_GAME_DAY });
    if (one === -1 || traitOf(state, resident, TRAIT.discipline) < traitOf(state, one, TRAIT.discipline)) one = resident;
  }
  put(state, one, { [RESIDENT_INT.purse]: 0 });
  return { state, one };
}

describe("given the least thrifty of 300 people, out at the shelter with nothing", () => {
  /** On which of 40 days she has a room again by what she is paid, -1 for none. */
  function dayOfARoom(age: number, work: number): number {
    const { state, one } = leastDisciplined(age, work, SHELTER, 1);
    for (let day = 1; day <= 40; day++) {
      const tick = tickOfHour(state, day, 0);
      payDay(state, one, age, tick);
      findHome(state, one, 0.5, tick);
      if (!isHomeless(state, one)) return day;
    }
    return -1;
  }

  // mutation: sed -i 's/^const PUT_BY_RENTS = 1;/const PUT_BY_RENTS = 0.5;/' src/game/ai/civilians/society-money.ts
  it("when she has a job, then she has a room of her own within a week by her wages alone", () => {
    expect(dayOfARoom(30, SHOP), "the day she has a room").toBeGreaterThan(0);
    expect(dayOfARoom(30, SHOP), "the day she has a room").toBeLessThanOrEqual(7);
  });

  // mutation: sed -i 's/ || ageOf(state, resident, day) >= RETIRE_AGE;/;/' src/game/ai/civilians/society-money.ts
  it("when she lives on a pension, then she has one within two weeks", () => {
    expect(dayOfARoom(70, NO_PLACE), "the day she has a room").toBeGreaterThan(0);
    expect(dayOfARoom(70, NO_PLACE), "the day she has a room").toBeLessThanOrEqual(14);
  });

  /** For a home whose rent is due 0 to 6 nights after she moves in: how many nights of the 14 after it she has a home, by what she is paid. */
  function nightsKept(age: number, work: number, nightsToRent: number): number {
    const { state, one } = leastDisciplined(age, work, SHELTER, 1);
    const { homes, homeRoom } = state.index;
    const moved = 10;
    const home = homes.find((place) => !state.castHomes.has(place) && place % 7 === (moved + nightsToRent) % 7)!;
    for (const place of homes) state.occupants[place] = place === home ? 0 : homeRoom[place]!;
    put(state, one, { [RESIDENT_INT.purse]: RENT });
    let kept = 0;
    for (let day = moved; day <= moved + 14; day++) {
      const tick = tickOfHour(state, day, 0);
      if (day > moved) payDay(state, one, age, tick);
      else findHome(state, one, 0, tick);
      collectRents(state, day, tick);
      if (intAt(state, one, RESIDENT_INT.home) === home) kept++;
    }
    return kept;
  }

  // mutation: sed -i 's/^const PAID_AHEAD = -1;/const PAID_AHEAD = 0;/' src/game/ai/civilians/society-money.ts
  it("when she has paid for a room with her last coin, then two weeks later she still has it, whichever night its rent is due", () => {
    const nights = [0, 1, 2, 3, 4, 5, 6];
    expect(nights.map((night) => nightsKept(70, NO_PLACE, night)).join(), "nights of 15 with the room, on a pension").toBe("15,15,15,15,15,15,15");
    expect(nights.map((night) => nightsKept(30, SHOP, night)).join(), "nights of 15 with the room, on a wage").toBe("15,15,15,15,15,15,15");
  });
});

describe("given a mother with no home whose boy of eight lives with others, and the money for a room", () => {
  /** She is at the shelter with a job; only two homes have any room: a flat with one place, which is the first to be given, and a house with two. */
  function motherWithoutHome() {
    const flat = tenant(RENT, [8]);
    const { state, one, others, tick } = flat;
    const boy = others[0]!;
    put(state, boy, { [RESIDENT_INT.parent]: one });
    put(state, one, { [RESIDENT_INT.home]: SHELTER, [RESIDENT_INT.place]: SHELTER, [RESIDENT_INT.work]: SHOP });
    const { homes, homeRoom } = state.index;
    const free = homes.filter((place) => place !== flat.home && !state.castHomes.has(place));
    const small = free.find((place) => homeRoom[place] === 2)!;
    const house = free.find((place) => homeRoom[place] === 6)!;
    for (const place of homes) state.occupants[place] = homeRoom[place]!;
    state.occupants[small] = 1;
    state.occupants[house] = 4;
    return { state, one, boy, tick, small, house };
  }

  // mutation: sed -i 's/for (let people = 1 + childrenElsewhere(state, resident, day);/for (let people = 1;/' src/game/ai/civilians/society-money.ts
  it("when she looks for one, then she takes the home that has room for both", () => {
    const { state, one, tick, house } = motherWithoutHome();
    findHome(state, one, 0.5, tick);
    expect(intAt(state, one, RESIDENT_INT.home), "her home").toBe(house);
  });

  // mutation: sed -i 's/^  if (age < ADULT_AGE) goBackHome(state, resident, day, tick);$//' src/game/ai/civilians/society-day.ts
  it("when the next night has passed, then he lives with her again, and his log says so", () => {
    const { state, one, boy, tick, house } = motherWithoutHome();
    findHome(state, one, 0.5, tick);
    runGameDay(state, tick + TICKS_PER_GAME_DAY);
    expect(intAt(state, boy, RESIDENT_INT.home), "where he lives").toBe(house);
    expect(historyLines(state, boy)[0], "his newest line").toContain("is home again with");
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
    expect([clerk, boss].map((who) => intAt(state, who, RESIDENT_INT.purse)).join(), "coins of the one held and of her boss").toBe("0,2");
  });
});

describe("given a city of 60 on the host and its guest's copy, which only hears the answers, with everybody arrested who commits a crime", () => {
  /** Ten days of the city of `seed`: the first cell in which the two differ, and the hours somebody was held or behind with the rent. */
  function tenDays(seed: number): { apart: string; held: number; behind: number } {
    const [host, guest] = [createCityState(seed, map, 60), createCityState(seed, map, 60)];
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
    return { apart, held, behind };
  }

  // Every row is sent once a day anyway, so one missing `markDirty` does not show here.
  it("when ten days have gone by, then every row of the two is the same at every look, with somebody held and somebody warned about the rent on the way", () => {
    // In some cities nobody commits a crime in ten days: the first is taken in which somebody does.
    for (let seed = 2; ; seed++) {
      expect(seed, "control: a city in which somebody was held and somebody behind with the rent").toBeLessThan(12);
      const { apart, held, behind } = tenDays(seed);
      expect(apart, `city ${seed}: the first cell that differs`).toBe("");
      if (held > 0 && behind > 0) return;
    }
  });
});
