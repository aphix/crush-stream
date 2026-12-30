import { describe, expect, it } from "vitest";
import { MOURNER_WAY, mournerWay, mournerWays } from "../../world/openworld/graveyard.ts";
import { layOutLots } from "../../world/openworld/openworld-lots.ts";
import { buildOpenWorldMap } from "../../world/openworld/openworld-map.ts";
import { SEAT_DRIVER } from "../../vehicle/car-seats.ts";
import { BED_STRIDE } from "../../world/openworld/walk-graph.ts";
import { ACTIVITY } from "./civilian-activity.ts";
import { ADULT_AGE, ALONE_AGE, OLD_AGE, SCHOOL_AGE } from "./civilian-ages.ts";
import { PLACE_NAMES } from "./civilian-cast.ts";
import { dayOf } from "./civilian-clock.ts";
import { CRIME_KIND, DECISION_HZ, FLAG, FRIDAY, GRAVE_FIELD, LAST_BIRTH_AGE, MAX_PATH_NODES, NEED, NEVER_TICK, NO_PLACE, NO_SEAT, PURPOSE, RESIDENT_FLOAT, RESIDENT_FLOAT_STRIDE, RESIDENT_INT, RESIDENT_INT_STRIDE, SPECIES, TICKS_PER_GAME_DAY, TICKS_PER_GAME_HOUR } from "./civilian-constants.ts";
import { EVENT_CODE } from "./civilian-names.ts";
import { homeLeaveTick, sendResidentTo } from "./civilian-plan.ts";
import { runTicks, stateDigest, tickOfHour } from "./civilian-run.test-util.ts";
import { ageOf, type CityState } from "./civilian-state.ts";
import { weekdayOf } from "./civilian-story.ts";
import { computeTick } from "./civilian-tick.ts";
import { applyAnswer, buildAnswer } from "./civilian-wire.ts";
import { ActivityReading, readActivity } from "./society-activity.ts";
import { homeByTick, keepsLateHours } from "./society-awake.ts";
import { carSeatOf, walkMetres } from "./society-cars.ts";
import { areChildrenAlone } from "./society-children.ts";
import { crimeKindOf } from "./society-crime.ts";
import { diesOfWounds, runGameDay } from "./society-day.ts";
import { isExpecting, isMourning } from "./society-family.ts";
import { funeralEnd, graveRow, holdFuneral, isFuneralDay, isFuneralToday } from "./society-funerals.ts";
import { GROUP } from "./society-groups.ts";
import { schoolOutTick } from "./society-school.ts";
import { isForAdults, isOutdoorPurpose } from "./society-venues.ts";
import { createCityState } from "./society.ts";
import { heldClear, intAt, placeIn, stageResident } from "./society.test-util.ts";

const map = buildOpenWorldMap(layOutLots());
const SCHOOL = placeIn(map, PLACE_NAMES.school);
const GRAVEYARD = placeIn(map, PLACE_NAMES.graveyard);
const PEOPLE = 150;

/** Whether home `place` has a room anybody can be seen in; a flat or the shelter in a building with none has no bed to be drawn in either. */
function hasRoom(place: number): boolean {
  const home = map.places[place]!;
  return home.host === undefined ? home.interior !== undefined : map.places[home.host]!.interior !== undefined;
}

/** What keeps people out at three: an evening with others that ends in a race down the street, a lift for one of them or the way home together, a night of games at a friend's, and having no home. */
const REASONS_TO_BE_OUT: ReadonlySet<number> = new Set([PURPOSE.race, PURPOSE.lift, PURPOSE.homeward, PURPOSE.sleepRough, PURPOSE.gamerNight]);

/** Whether `resident` works at the club, the card room or the red lamp door: her night is the morning (`NIGHT_SHIFT_HOURS`; society-tenants.test.ts asks for her sleep then). */
function worksNights(state: CityState, resident: number): boolean {
  const work = intAt(state, resident, RESIDENT_INT.work);
  return work !== NO_PLACE && isForAdults(state.venues.venueOf[work]!);
}

/** The living people of `state` who are not named residents. */
function peopleOf(state: CityState): number[] {
  const people: number[] = [];
  for (let resident = state.cast.length; resident < state.capacity; resident++) {
    if (intAt(state, resident, RESIDENT_INT.alive) === 1 && intAt(state, resident, RESIDENT_INT.species) === SPECIES.person) people.push(resident);
  }
  return people;
}

function runTo(state: CityState, tick: number): void {
  runTicks(state, tick - state.nextTick);
}

function isThere(state: CityState, resident: number, place: number, tick: number): boolean {
  return intAt(state, resident, RESIDENT_INT.place) === place && intAt(state, resident, RESIDENT_INT.arriveTick) <= tick;
}

/** The first game day from `from` on that is a school day. */
function schoolDay(state: CityState, from: number): number {
  let day = from;
  while (weekdayOf(state, day) > FRIDAY) day++;
  return day;
}

describe("given a city whose people are born, grow old and die for sixty game days", () => {
  for (const seed of [1, 2, 3]) {
    it(`when seed ${seed}'s days have passed, then on each of them the city is as full as it was, neither full of children nor of the old, and everybody in a home with rooms has a bed and every child a grown-up at home`, () => {
      const state = createCityState(seed, map, PEOPLE);
      for (let day = 1; day <= 60; day++) {
        runGameDay(state, tickOfHour(state, day, 0));
        buildAnswer(state, tickOfHour(state, day, 0));
        const people = peopleOf(state);
        const ages = people.map((resident) => ageOf(state, resident, day));
        expect(people.filter((resident, at) => isExpecting(state, resident) && ages[at]! > LAST_BIRTH_AGE + 1), `day ${day}: women past the age for it who still wait for their baby`).toHaveLength(0);
        const share = (count: number): number => count / people.length;
        expect(state.alive / state.targetPopulation, `day ${day}: people for each the city was made for`).toBeGreaterThanOrEqual(0.98);
        expect(state.alive / state.targetPopulation, `day ${day}: people for each the city was made for`).toBeLessThanOrEqual(1.1);
        expect(share(ages.filter((age) => age < ADULT_AGE).length), `day ${day}: share under age`).toBeLessThan(0.3);
        expect(share(ages.filter((age) => age < ADULT_AGE).length), `day ${day}: share under age`).toBeGreaterThan(0.08);
        expect(share(ages.filter((age) => age >= OLD_AGE).length), `day ${day}: share of the old`).toBeLessThan(0.3);
        expect(people.filter((resident) => (intAt(state, resident, RESIDENT_INT.bed) === NO_SEAT) === hasRoom(intAt(state, resident, RESIDENT_INT.home))), `day ${day}: without a bed in a home with rooms, or with one in a home without`).toHaveLength(0);
        const grownUpAt = new Set(people.filter((_, at) => ages[at]! >= ADULT_AGE).map((resident) => intAt(state, resident, RESIDENT_INT.home)));
        expect(people.filter((resident, at) => ages[at]! < ADULT_AGE && !grownUpAt.has(intAt(state, resident, RESIDENT_INT.home))), `day ${day}: children with no grown-up at home`).toHaveLength(0);
      }
    });
  }
});

describe("given a city in which small children live for a fortnight", () => {
  /** What people under age were seen to do that none should, each once a decision: `seed`'s first fourteen game days. */
  function mischief(seed: number): { sights: string[]; outings: number } {
    const state = createCityState(seed, map, PEOPLE);
    const decided = new Int32Array(state.capacity).fill(-1);
    const sights: string[] = [];
    let outings = 0;
    while (state.nextTick < 14 * TICKS_PER_GAME_DAY) {
      computeTick(state, state.nextTick);
      const tick = state.nextTick - 1;
      const day = dayOf(tick, state.startHour);
      for (const resident of peopleOf(state)) {
        const count = intAt(state, resident, RESIDENT_INT.decisionCount);
        if (count === decided[resident]) continue;
        decided[resident] = count;
        const age = ageOf(state, resident, day);
        const purpose = intAt(state, resident, RESIDENT_INT.legPurpose);
        const place = intAt(state, resident, RESIDENT_INT.place);
        const who = `day ${day}: ${resident} aged ${age}`;
        if (age < ALONE_AGE && crimeKindOf(purpose) !== CRIME_KIND.none) sights.push(`${who} commits a crime`);
        if (age < ALONE_AGE && (purpose === PURPOSE.argue || purpose === PURPOSE.stoopTalk)) sights.push(`${who} is called to the door`);
        if (age < ADULT_AGE && intAt(state, resident, RESIDENT_INT.driveLeaveTick) !== NEVER_TICK && intAt(state, resident, RESIDENT_INT.carOwner) >= 0 && carSeatOf(state, resident) === SEAT_DRIVER) sights.push(`${who} drives a car`);
        const child = intAt(state, resident, RESIDENT_INT.charge);
        const home = intAt(state, resident, RESIDENT_INT.home);
        if (child === NO_PLACE || place === home || purpose === PURPOSE.mealOut || purpose === PURPOSE.schoolRun || purpose === PURPOSE.school || intAt(state, child, RESIDENT_INT.place) !== place || intAt(state, resident, RESIDENT_INT.fromPlace) !== home) continue;
        outings++;
        if (areChildrenAlone(state, home, tick)) sights.push(`${who} takes ${child} along and leaves another alone at home`);
      }
    }
    return { sights, outings };
  }

  // mutation: in society-duties.ts `childToTake`, leave out the crime or `(othersIn === 0 && smallIn > 1)`; in society-table.ts `neighbourDoor`, the age; in society-cars.ts `chooseCar`, the age
  it("when everybody has gone about their days, then no small child stole, argued or chatted at the door, nobody under age drove, and nobody who took one small child along left another alone", () => {
    const { sights, outings } = mischief(3);
    expect(outings, "control: outings with a small child along").toBeGreaterThan(20);
    expect(sights).toEqual([]);
  });
});

describe("given a city on a school day", () => {
  const state = createCityState(1, map, PEOPLE);
  const day = schoolDay(state, 1);
  runTo(state, tickOfHour(state, day, 12));
  const noon = state.nextTick - 1;
  const pupils = peopleOf(state).filter((resident) => {
    const age = ageOf(state, resident, day);
    return age >= SCHOOL_AGE && age < ADULT_AGE && (intAt(state, resident, RESIDENT_INT.flags) & (FLAG.injured | FLAG.hurt)) === 0 && !isFuneralDay(state, resident, noon);
  });

  it("when it is noon, then every child of school age who is well and has nobody to bury is in school, and on Sunday at noon none is", () => {
    expect(pupils.length, "pupils").toBeGreaterThan(5);
    expect(pupils.filter((pupil) => !isThere(state, pupil, SCHOOL, noon)).map((pupil) => `${pupil} aged ${ageOf(state, pupil, day)}, purpose ${intAt(state, pupil, RESIDENT_INT.legPurpose)}`), "not in school").toHaveLength(0);
    const weekend = createCityState(1, map, PEOPLE);
    let sunday = 1;
    while (weekdayOf(weekend, sunday) !== FRIDAY + 2) sunday++;
    runTo(weekend, tickOfHour(weekend, sunday, 12));
    expect(peopleOf(weekend).filter((resident) => intAt(weekend, resident, RESIDENT_INT.legPurpose) === PURPOSE.school), "at school on Sunday").toHaveLength(0);
  });

  it("when it is ten in the evening, then every one of them is at home", () => {
    runTo(state, tickOfHour(state, day, 22));
    const evening = state.nextTick - 1;
    const out = pupils.filter((pupil) => (intAt(state, pupil, RESIDENT_INT.flags) & FLAG.hurt) === 0 && !isThere(state, pupil, intAt(state, pupil, RESIDENT_INT.home), evening));
    expect(out.map((pupil) => `${pupil} aged ${ageOf(state, pupil, day)}, purpose ${intAt(state, pupil, RESIDENT_INT.legPurpose)}, there in ${intAt(state, pupil, RESIDENT_INT.arriveTick) - evening} ticks`).join("; "), "still out").toBe("");
  });
});

/** Where `small` is walked to by the hand of `leader` until tick `until`, as she is drawn. */
function walksLed(state: CityState, small: number, leader: number, until: number): string {
  const walks: string[] = [];
  const reading = new ActivityReading();
  while (state.nextTick < until) {
    const tick = state.nextTick;
    computeTick(state, tick);
    if (tick < intAt(state, small, RESIDENT_INT.departTick) || tick >= intAt(state, small, RESIDENT_INT.arriveTick)) continue;
    readActivity(state, small, tick / DECISION_HZ, reading);
    if (reading.code !== ACTIVITY.ledByHand || reading.partner !== leader) continue;
    const walk = `to ${map.places[intAt(state, small, RESIDENT_INT.place)]!.name}`;
    if (walks.at(-1) !== walk) walks.push(walk);
  }
  return walks.join(", ");
}

describe("given a child of seven and one of fourteen who live together and have no grown-up at home", () => {
  it("when a school day has passed, then the older one led the small one there by the hand and home again, and neither walked alone", () => {
    const state = createCityState(1, map, PEOPLE);
    const day = schoolDay(state, 1);
    const dawn = tickOfHour(state, day, 4);
    runTo(state, dawn);
    const home = state.index.homes.find((place) => state.occupants[place] === 0)!;
    const [older, small] = peopleOf(state).slice(-2) as [number, number];
    for (const [resident, age] of [[older, 14], [small, 7]] as const) stageResident(state, resident, { place: home, tick: dawn, age, dwell: 1 });
    expect(walksLed(state, small, older, tickOfHour(state, day, 21)), "her walks by the older one's hand").toBe(`to ${PLACE_NAMES.school}, to ${map.places[home]!.name}`);
  });
});

describe("given a child of seven and one of fourteen of one home at school, who did not come there together", () => {
  it("when school is out, then the older one leads the small one home by the hand", () => {
    const state = createCityState(1, map, PEOPLE);
    const day = schoolDay(state, 1);
    const noon = tickOfHour(state, day, 12);
    runTo(state, noon);
    const home = state.index.homes.find((place) => state.occupants[place] === 0)!;
    const [older, small] = peopleOf(state).slice(-2) as [number, number];
    const out = schoolOutTick(state, older, SCHOOL, noon);
    for (const [resident, age] of [[older, 14], [small, 7]] as const) stageResident(state, resident, { place: SCHOOL, home, tick: noon, age, dwell: 1, purpose: PURPOSE.school, nextDecision: out });
    expect(walksLed(state, small, older, tickOfHour(state, day, 21)), "her walks by the older one's hand").toBe(`to ${map.places[home]!.name}`);
  });
});

describe("given a child of seven whose only grown-up at home has no job", () => {
  it("when a school day has passed, then that grown-up brought her there and fetched her home, by the hand both ways", () => {
    const state = createCityState(1, map, PEOPLE);
    const day = schoolDay(state, 1);
    const dawn = tickOfHour(state, day, 4);
    runTo(state, dawn);
    const home = state.index.homes.find((place) => state.occupants[place] === 0)!;
    const [grownUp, small] = peopleOf(state).slice(-2) as [number, number];
    for (const [resident, age] of [[grownUp, 35], [small, 7]] as const) stageResident(state, resident, { place: home, tick: dawn, age, dwell: 1 });
    expect(walksLed(state, small, grownUp, tickOfHour(state, day, 21)), "her walks by the grown-up's hand").toBe(`to ${PLACE_NAMES.school}, to ${map.places[home]!.name}`);
  });
});

describe("given a grown-up out in the evening and a child of seven at home", () => {
  /** Whether the grown-up sets out for home as she decides what comes next, with somebody of `otherAge` in there too. */
  function goesHome(otherAge: number): boolean {
    const state = createCityState(1, map, PEOPLE);
    const evening = tickOfHour(state, schoolDay(state, 1), 19);
    runTo(state, evening);
    const home = state.index.homes.find((place) => state.occupants[place] === 0)!;
    const shop = map.places.findIndex((place) => place.name === "Bodega Supreme");
    const [grownUp, other, small] = peopleOf(state).slice(-3) as [number, number, number];
    stageResident(state, other, { place: home, tick: evening, age: otherAge, dwell: 1, nextDecision: evening + TICKS_PER_GAME_HOUR });
    stageResident(state, small, { place: home, tick: evening, age: 7, dwell: 1, nextDecision: evening + TICKS_PER_GAME_HOUR });
    stageResident(state, grownUp, { place: shop, home, tick: evening, age: 35, dwell: 1 });
    computeTick(state, evening);
    return intAt(state, grownUp, RESIDENT_INT.place) === home;
  }

  // mutation: sed -i 's/^    if (age >= ADULT_AGE) return false;/    if (age >= 0) return false;/' src/game/ai/civilians/society-children.ts
  it("when only a twelve-year-old is in with the child, then she goes home; when somebody of forty is, then she stays out", () => {
    expect(goesHome(12), "with a twelve-year-old").toBe(true);
    expect(goesHome(40), "with somebody of forty").toBe(false);
  });
});

/** Someone living alone with a job, who dies of wounds at `tick`; the serial of the grave dug. */
function killOneAlone(state: CityState, tick: number): { dead: number; home: number; work: number; serial: number } {
  const dead = peopleOf(state).find((resident) => intAt(state, resident, RESIDENT_INT.work) !== NO_PLACE && state.occupants[intAt(state, resident, RESIDENT_INT.home)] === 1);
  if (dead === undefined) throw new Error("nobody with a job lives alone");
  const found = { dead, home: intAt(state, dead, RESIDENT_INT.home), work: intAt(state, dead, RESIDENT_INT.work), serial: state.graveCount };
  let knock = 0;
  do state.ints[dead * RESIDENT_INT_STRIDE + RESIDENT_INT.knockTick] = knock++;
  while (!diesOfWounds(state, dead, tick));
  return found;
}

describe("given someone with a job who lives alone and dies of their wounds", () => {
  const state = createCityState(2, map, PEOPLE);
  runTo(state, tickOfHour(state, 1, 15));
  const staff = state.headcount.slice();
  const { dead, home, work, serial } = killOneAlone(state, state.nextTick);
  const begins = state.graves[graveRow(serial) + GRAVE_FIELD.funeralTick]!;

  it("when they have died, then there is one grave more with their name on it, its funeral is on a later day, and the home and the job are free", () => {
    expect(state.graveCount, "graves dug").toBe(serial + 1);
    expect(intAt(state, dead, RESIDENT_INT.alive), "their row").toBe(0);
    expect(begins, "the funeral").toBeGreaterThanOrEqual(tickOfHour(state, 2, 0));
    expect(state.occupants[home], "people in the home").toBe(0);
    expect(state.headcount[work], "staff").toBe(staff[work]! - 1);
  });

  it("when the funeral is half over, then those who were asked stand at the grave with bowed heads, each at a spot of their own, and no other funeral is held", () => {
    const asked = peopleOf(state).filter((resident) => intAt(state, resident, RESIDENT_INT.funeral) === serial);
    expect(asked.length, "asked").toBeGreaterThan(0);
    const half = Math.floor((begins + funeralEnd(begins)) / 2);
    runTo(state, half + 1);
    const ways = mournerWays(map.places[GRAVEYARD]!);
    const reading = new ActivityReading();
    const spots = new Set<string>();
    for (const mourner of asked) {
      if (!isThere(state, mourner, GRAVEYARD, half)) continue;
      readActivity(state, mourner, half / DECISION_HZ, reading);
      if (reading.code !== ACTIVITY.mourn) continue;
      const way = mournerWay(serial, intAt(state, mourner, RESIDENT_INT.funeralSpot));
      expect(reading.x, `mourner ${mourner}: x`).toBe(ways[way + MOURNER_WAY.x]);
      expect(reading.z, `mourner ${mourner}: z`).toBe(ways[way + MOURNER_WAY.z]);
      spots.add(`${reading.x} ${reading.z}`);
    }
    expect(spots.size, "people at the grave").toBeGreaterThanOrEqual(Math.ceil(asked.length / 2));
    const others = Array.from({ length: state.graveCount - serial - 1 }, (_, at) => state.graves[graveRow(serial + 1 + at) + GRAVE_FIELD.funeralTick]!);
    expect(others.filter((other) => other === begins), "funerals at the same hour").toHaveLength(0);
  });

  // mutation: sed -i 's/^  if (serial === NO_PLACE || serial < state.graveCount - GRAVE_MAX) return false;/  if (serial === NO_PLACE || !isMourning(state, resident, tick)) return false;/' src/game/ai/civilians/society-funerals.ts
  it("when the day of the funeral is looked at from morning to night, then everybody asked to it, friends too, dresses for it whenever she sets out, nobody who is asked to none does, and not on the days beside it", () => {
    const funeralOf = (resident: number): number => intAt(state, resident, RESIDENT_INT.funeral);
    const asked = peopleOf(state).filter((resident) => funeralOf(resident) === serial);
    const day = dayOf(begins, state.startHour);
    expect(asked.some((resident) => !isMourning(state, resident, begins)), "control: a friend among them, who is not of the family").toBe(true);
    for (const hour of [1, 9, 13, 23]) {
      const tick = tickOfHour(state, day, hour);
      expect(asked.filter((resident) => !isFuneralToday(state, resident, tick)), `asked and not dressed for it at ${hour}`).toHaveLength(0);
      expect(peopleOf(state).filter((resident) => funeralOf(resident) === NO_PLACE && isFuneralToday(state, resident, tick)), `not asked and dressed for it at ${hour}`).toHaveLength(0);
    }
    for (const beside of [day - 1, day + 1]) expect(asked.filter((resident) => isFuneralToday(state, resident, tickOfHour(state, beside, 13))), `on day ${beside}`).toHaveLength(0);
  });

  it("when the days go on, then somebody new moves into the home, and the stone stands on", () => {
    let day = 3;
    while (state.occupants[home] === 0 && day < 40) {
      const tick = tickOfHour(state, day++, 0);
      runGameDay(state, tick);
      buildAnswer(state, tick);
    }
    expect(state.occupants[home], `people in the home on day ${day}`).toBeGreaterThan(0);
    expect(state.graves[graveRow(serial) + GRAVE_FIELD.funeralTick], "the grave's own row").toBe(begins);
  });
});

describe("given a day on which more people die than one morning has room to bury", () => {
  it("when their graves are dug, then each funeral begins an hour or more after the one before it, none before the next day", () => {
    const state = createCityState(2, map, PEOPLE);
    runTo(state, tickOfHour(state, 1, 15));
    const first = state.graveCount;
    for (const dead of peopleOf(state).slice(0, 12)) holdFuneral(state, dead, state.nextTick);
    const begins = Array.from({ length: 12 }, (_, at) => state.graves[graveRow(first + at) + GRAVE_FIELD.funeralTick]!);
    expect(begins[0], "the first").toBeGreaterThanOrEqual(tickOfHour(state, 2, 0));
    for (const [at, begin] of begins.entries()) if (at > 0) expect(begin - begins[at - 1]!, `ticks from funeral ${at} to the next`).toBeGreaterThanOrEqual(TICKS_PER_GAME_HOUR);
  });
});

describe("given somebody at a bar whose short way home leads past what frightens people", () => {
  // mutation: sed -i 's/^  const metres = wayMetres(state, from, home, homeBy);/  const metres = walkMetres(state, from, home);/' src/game/ai/civilians/civilian-plan.ts
  it("when the time to leave is reckoned and she leaves by it, then she is home in time by the way round she takes", () => {
    const state = createCityState(2, map, PEOPLE);
    const tick = tickOfHour(state, 1, 18);
    const bar = placeIn(map, PLACE_NAMES.bar);
    const home = placeIn(map, "916 Moore St #3");
    const resident = peopleOf(state).find((each) => ageOf(state, each, 1) >= ADULT_AGE && !keepsLateHours(state, each, tick))!;
    stageResident(state, resident, { place: bar, home, tick, age: 30, nextDecision: tick + 40, purpose: PURPOSE.drink });
    const short = walkMetres(state, bar, home);
    // Fear along the short way, but not at the two doors.
    const steps = state.finder.find(state.index.doorNode[bar]!, state.index.doorNode[home]!, state.noFear, 1, state.scratchPath, 0, MAX_PATH_NODES);
    for (let step = 2; step < steps - 2; step++) state.fear[state.scratchPath[step]!] = 1;
    const leave = homeLeaveTick(state, resident, bar, tick, NEVER_TICK);
    expect(leave, "control: there is time yet").toBeGreaterThan(tick);
    expect(sendResidentTo(state, resident, leave, home, NEED.rest, 100), "control: she sets out").toBe(true);
    const walked = (intAt(state, resident, RESIDENT_INT.arriveTick) - intAt(state, resident, RESIDENT_INT.departTick)) / DECISION_HZ;
    expect(walked * state.floats[resident * RESIDENT_FLOAT_STRIDE + RESIDENT_FLOAT.pace]!, "control: metres of the way round").toBeGreaterThan(1.3 * short);
    expect(intAt(state, resident, RESIDENT_INT.arriveTick), "home").toBeLessThanOrEqual(homeByTick(state, resident, tick, true));
  });
});

describe("given a city at three in the night", () => {
  for (const seed of [1, 2, 3]) {
    it(`when everybody in seed ${seed}'s homes is read, then whoever is home lies in a bed of that home where it has rooms, two never in the same one, and whoever is still out works, comes from work or is out late, at or from the club or the card room, at a friend's for a night of games, on the way home from an evening with others (or in a race there, or seeing them home by car, or after a nap on a bench), or with no home to go to; whoever has just come in hungry eats first; the few with work at a night place aside`, () => {
      const state = heldClear(createCityState(seed, map, PEOPLE));
      const three = tickOfHour(state, 2, 3);
      runTo(state, tickOfHour(state, 1, 20));
      // Asked in the evening: the day's chances at midnight make a criminal, or an honest man of one, who is out already.
      const late = new Set(peopleOf(state).filter((resident) => keepsLateHours(state, resident, state.nextTick)));
      const jobs = new Map(peopleOf(state).map((resident) => [resident, intAt(state, resident, RESIDENT_INT.work)]));
      const homes = new Map(peopleOf(state).map((resident) => [resident, intAt(state, resident, RESIDENT_INT.home)]));
      // Out with friends still at one: their evening ends together, maybe with a race to the door of whoever leads, and each goes home from there.
      runTo(state, tickOfHour(state, 2, 1));
      for (const resident of peopleOf(state)) if ([GROUP.friends, GROUP.gamers].some((kind) => kind === intAt(state, resident, RESIDENT_INT.groupKind)) && ageOf(state, resident, 2) >= ADULT_AGE) late.add(resident);
      runTo(state, three + 1);
      for (const resident of peopleOf(state)) if (keepsLateHours(state, resident, three)) late.add(resident);
      const reading = new ActivityReading();
      const taken = new Set<string>();
      const out: string[] = [];
      let home = 0;
      let unseen = 0;
      let eating = 0;
      const nightStaff = peopleOf(state).filter((resident) => worksNights(state, resident)).length;
      expect(nightStaff, "people with work at a night place").toBeLessThan(0.12 * PEOPLE);
      for (const resident of peopleOf(state)) {
        const house = intAt(state, resident, RESIDENT_INT.home);
        if ((intAt(state, resident, RESIDENT_INT.flags) & (FLAG.hurt | FLAG.custody)) !== 0 || worksNights(state, resident)) continue;
        // Standing about at its door in the street is not being home.
        if (!isThere(state, resident, house, three) || isOutdoorPurpose(intAt(state, resident, RESIDENT_INT.legPurpose))) {
          // Whoever lost the job at midnight has still been at work.
          const work = jobs.get(resident) ?? NO_PLACE;
          const works = work !== NO_PLACE && (intAt(state, resident, RESIDENT_INT.place) === work || intAt(state, resident, RESIDENT_INT.fromPlace) === work);
          const purpose = intAt(state, resident, RESIDENT_INT.legPurpose);
          const isNightPlace = [RESIDENT_INT.place, RESIDENT_INT.fromPlace].some((field) => isForAdults(state.venues.venueOf[intAt(state, resident, field)]!));
          // Whoever moved house at midnight, to marry, set out by when the old one was near enough.
          const hasReason = isNightPlace || homes.get(resident) !== house || REASONS_TO_BE_OUT.has(purpose) || intAt(state, resident, RESIDENT_INT.moodEvent) === EVENT_CODE.sleptOnBench;
          if (!works && !late.has(resident) && !hasReason) out.push(`${resident} aged ${ageOf(state, resident, 2)} for ${intAt(state, resident, RESIDENT_INT.legPurpose)}, home in ${intAt(state, resident, RESIDENT_INT.arriveTick) - three} ticks`);
          continue;
        }
        // Just in from an evening out, or with friends in for games, and not in bed yet.
        if (intAt(state, resident, RESIDENT_INT.legPurpose) === PURPOSE.homeward || intAt(state, resident, RESIDENT_INT.legPurpose) === PURPOSE.gamerNight) continue;
        home++;
        if (!hasRoom(house)) {
          unseen++;
          continue;
        }
        // Just in and hungry: a bite first, then bed.
        if (intAt(state, resident, RESIDENT_INT.legPurpose) === NEED.food) {
          eating++;
          continue;
        }
        readActivity(state, resident, three / DECISION_HZ, reading);
        expect(reading.code, `resident ${resident}, purpose ${intAt(state, resident, RESIDENT_INT.legPurpose)}`).toBe(ACTIVITY.asleep);
        const beds = map.places[house]!.beds!;
        const at = Array.from({ length: beds.length / BED_STRIDE }, (_, bed) => bed * BED_STRIDE).filter((bed) => beds[bed] === reading.x && beds[bed + 1] === reading.z && beds[bed + 3] === reading.surfaceY);
        expect(at, `resident ${resident}: beds of that home at the spot she lies`).toHaveLength(1);
        taken.add(`${house} ${at[0]}`);
      }
      expect(taken.size, "beds slept in").toBe(home - unseen - eating);
      expect(home, "people at home, of those with no work at a night place").toBeGreaterThan(0.7 * (PEOPLE - nightStaff));
      expect(out.join("; "), "still out for no reason").toBe("");
    });
  }

  it("when five cities are read, then on average fewer than one in twenty is at a late meal at home", () => {
    const seeds = [3, 4, 5, 6, 7];
    let eating = 0;
    for (const seed of seeds) {
      const state = heldClear(createCityState(seed, map, PEOPLE));
      const three = tickOfHour(state, 2, 3);
      runTo(state, three + 1);
      const isEating = (resident: number): boolean => isThere(state, resident, intAt(state, resident, RESIDENT_INT.home), three) && !worksNights(state, resident) && intAt(state, resident, RESIDENT_INT.legPurpose) === NEED.food;
      eating += peopleOf(state).filter(isEating).length;
    }
    expect(eating / seeds.length, "people a city").toBeGreaterThan(0);
    expect(eating / seeds.length, "people a city").toBeLessThan(0.05 * PEOPLE);
  });
});

describe("given two machines that run the same city, and one that only hears of it", () => {
  it("when two game days have passed, with their births, deaths, school and funerals, then all three hold the same city", () => {
    const [here, there, mirror] = [createCityState(3, map, PEOPLE), createCityState(3, map, PEOPLE), createCityState(3, map, PEOPLE)];
    const wounds = 20 * TICKS_PER_GAME_HOUR;
    const digest = (state: CityState): string => {
      const alive = peopleOf(state);
      return `${stateDigest(state)} ${alive.length}`;
    };
    for (let tick = 0; tick < 2 * TICKS_PER_GAME_DAY; tick++) {
      if (tick === wounds) for (const state of [here, there]) killOneAlone(state, tick);
      applyAnswer(mirror, computeTick(here, tick));
      computeTick(there, tick);
    }
    expect(digest(there), "the other machine").toBe(digest(here));
    expect(mirror.graveCount, "graves the listener knows of").toBe(here.graveCount);
    expect(mirror.graves.every((value, at) => value === here.graves[at]), "the graves' rows").toBe(true);
    const rows = [RESIDENT_INT.bed, RESIDENT_INT.guardian, RESIDENT_INT.charge, RESIDENT_INT.funeral, RESIDENT_INT.funeralSpot, RESIDENT_INT.mournUntil, RESIDENT_INT.birthDay, RESIDENT_INT.home, RESIDENT_INT.place, RESIDENT_INT.legPurpose];
    for (const resident of peopleOf(here)) for (const field of rows) expect(intAt(mirror, resident, field), `resident ${resident}, field ${field}`).toBe(intAt(here, resident, field));
    expect(peopleOf(here).some((resident) => intAt(here, resident, RESIDENT_INT.legPurpose) === NEED.rest), "control: people came home").toBe(true);
  });
});
