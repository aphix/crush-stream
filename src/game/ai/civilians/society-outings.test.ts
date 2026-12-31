import { describe, expect, it } from "vitest";
import { layOutLots } from "../../world/openworld/openworld-lots.ts";
import { buildOpenWorldMap } from "../../world/openworld/openworld-map.ts";
import { DECISION_HZ, EVENT_KIND, EVENT_LEAD_TICKS, FLAG, FRIDAY, NEED, NO_PLACE, NO_SEAT, PURPOSE, RESIDENT_INT, SPECIES, TICKS_PER_GAME_DAY, TICKS_PER_GAME_HOUR } from "./civilian-constants.ts";
import { ADULT_AGE } from "./civilian-ages.ts";
import { workOutNeeds } from "./civilian-body.ts";
import { dayOf, hourOfDay } from "./civilian-clock.ts";
import { queueEvents } from "./civilian-events.ts";
import { historyLines } from "./civilian-mood.ts";
import { runTicks, stateDigest } from "./civilian-run.test-util.ts";
import { ageOf, type CityState } from "./civilian-state.ts";
import { weekdayOf } from "./civilian-story.ts";
import { TRAIT, traitOf } from "./civilian-traits.ts";
import { computeTick } from "./civilian-tick.ts";
import { SIGN } from "./feed-shown.ts";
import { SIGN_SPOT_COUNT, signAt } from "./feed-signs.ts";
import { SIGN_SPOT } from "./resident-spine.ts";
import { createCityState } from "./society.ts";
import { GROUP, joinGroup, WAIT_TICKS } from "./society-groups.ts";
import { eatOnNightOut } from "./society-meals.ts";
import { isTogether } from "./society-seats.ts";
import { newCast, societyMap } from "./society-scenes.test-util.ts";
import { intAt, needsWith, placeIn, stageResident } from "./society.test-util.ts";
import { VENUE } from "./society-venues.ts";

const HOME = placeIn(societyMap, "Rowhome A1-1");
const HOMES = [HOME, placeIn(societyMap, "Rowhome A1-2"), placeIn(societyMap, "Rowhome B2-1")];
const EVENING = 16;
/** They meet this long after four: the walk between two of these homes takes two game hours and a half. */
const TILL_THEY_MEET = 3 * TICKS_PER_GAME_HOUR;
/** An evening out is over, with everybody home, this long after it began. */
const OVER_BY = 18 * TICKS_PER_GAME_HOUR;

/** A child who comes home between these hours comes home late. */
const LATE_HOUR = 23;
const EARLY_HOUR = 10;

/** Three friends at their homes at four who have agreed to meet at the first one's at seven, everybody else staying in, so there is room in the bar; `late` leaves the third at home until the evening is over. */
function threeFriends(late: number, kind: number = GROUP.friends) {
  const cast = newCast(EVENING);
  const { state, tick } = cast;
  const friends = [cast.resident, cast.neighbour, cast.victim];
  const sets = tick + TILL_THEY_MEET;
  for (let other = state.cast.length; other < state.capacity; other++) if (intAt(state, other, RESIDENT_INT.alive) === 1) stageResident(state, other, { place: HOME, tick, nextDecision: tick + OVER_BY });
  for (const [at, friend] of friends.entries()) {
    stageResident(state, friend, { place: HOMES[at]!, tick, nextDecision: at === 2 ? tick + 1 + late : tick + 1, age: 30 + at });
    joinGroup(state, friend, { lead: friends[0]!, kind, meet: HOME, place: NO_PLACE, tick: sets });
  }
  state.nextTick = tick;
  return { state, friends, tick, sets };
}

/** Runs `state` on until `ends`, telling `look` of each tick. */
function watch(state: CityState, ends: number, look: (tick: number) => void): void {
  while (state.nextTick < ends) {
    computeTick(state, state.nextTick);
    look(state.nextTick - 1);
  }
}

function isAt(state: CityState, resident: number, purpose: number, tick: number): boolean {
  return intAt(state, resident, RESIDENT_INT.legPurpose) === purpose && intAt(state, resident, RESIDENT_INT.arriveTick) <= tick;
}

/** The tick `resident` leaves for an evening out, running `state` until `ends`, told of each tick by `look`; -1 when she does not. */
function leftForTheBar(state: CityState, resident: number, ends: number, look: (tick: number) => void = () => {}): number {
  let left = -1;
  watch(state, ends, (now) => {
    look(now);
    if (left < 0 && intAt(state, resident, RESIDENT_INT.legPurpose) === PURPOSE.nightOut) left = now;
  });
  return left;
}

describe("given three friends who have agreed to meet", () => {
  it("when the evening is run, then all three are in the bar together, and later each is out with nobody", () => {
    const { state, friends, tick } = threeFriends(0);
    let together = 0;
    watch(state, tick + OVER_BY, (now) => {
      if (friends.every((friend) => isAt(state, friend, PURPOSE.nightOut, now) && state.venues.venueOf[intAt(state, friend, RESIDENT_INT.place)] === VENUE.bar)) together++;
    });
    expect(together, "ticks all three were in the bar").toBeGreaterThan(0);
    for (const friend of friends) expect(intAt(state, friend, RESIDENT_INT.groupLead), `friend ${friend} afterwards`).toBe(NO_PLACE);
  });

  // mutation: sed -i 's/  if (coming > 0 \&\& tick < giveUp) {/  if (coming > 0) {/' src/game/ai/civilians/society-outings.ts
  it.each([["is still on her way when they give up", 200], ["never leaves home", OVER_BY]])("when one %s, then the other two wait for her no longer than they said and go without her", (_, late) => {
    const { state, friends, tick, sets } = threeFriends(late);
    const left = leftForTheBar(state, friends[0]!, tick + OVER_BY);
    expect(left, "the tick they left for the bar").toBeGreaterThan(sets);
    expect(left, "the tick they left for the bar").toBeLessThanOrEqual(sets + WAIT_TICKS + 1);
  });
});

describe("given three friends who have agreed to play games at the home of one of them", () => {
  /** What hangs in the window and stands on the steps of that home at `tick`. */
  function seenAtHome(state: CityState, tick: number): number[] {
    const hour = hourOfDay(tick, state.startHour);
    return [SIGN_SPOT.upper, SIGN_SPOT.steps].map((spot) => signAt(state, HOME * SIGN_SPOT_COUNT + spot, tick, hour));
  }

  // mutation: sed -i 's/^const GAMES_END = \[24, 27\] as const;/const GAMES_END = [18, 19] as const;/' src/game/ai/civilians/society-outings.ts
  it("when the evening is run, then they stay in with a blue flicker in the window until after midnight, and pizza boxes are on the steps when they have parted", () => {
    const { state, friends, tick } = threeFriends(0, GROUP.gamers);
    let last = -1;
    let flickers = 0;
    watch(state, tick + OVER_BY, (now) => {
      if (!friends.every((friend) => isAt(state, friend, PURPOSE.gamerNight, now) && intAt(state, friend, RESIDENT_INT.place) === HOME)) return;
      last = now;
      if (seenAtHome(state, now)[0] === SIGN.blueFlicker) flickers++;
    });
    expect(flickers, "ticks they played by a flickering window").toBeGreaterThan(2 * TICKS_PER_GAME_HOUR);
    expect(hourOfDay(last, state.startHour), "the hour they stopped").toBeLessThan(4);
    const [window, steps] = seenAtHome(state, state.nextTick);
    expect(window, "the window afterwards").toBe(SIGN.none);
    expect(steps, "the steps afterwards").toBe(SIGN.pizzaBoxes);
    for (const friend of friends) expect(intAt(state, friend, RESIDENT_INT.groupLead), `friend ${friend} afterwards`).toBe(NO_PLACE);
  });
});

const ROWHOMES = societyMap.places.flatMap((place, at) => (place.name.startsWith("Rowhome") ? [at] : []));

/** A couple and their boy of eight, hungry at home at ten, in the first of the fixture's homes, on the first day of a week, whose family eats out; the tick they are all at one table, and where. */
function familyMeal() {
  for (let at = 0; at < 7 * ROWHOMES.length; at++) {
    const home = ROWHOMES[at % ROWHOMES.length]!;
    const cast = newCast(10);
    const { state } = cast;
    const tick = cast.tick + Math.floor(at / ROWHOMES.length) * TICKS_PER_GAME_DAY;
    const family = [cast.resident, cast.neighbour, cast.victim];
    for (let other = state.cast.length; other < state.capacity; other++) if (intAt(state, other, RESIDENT_INT.alive) === 1) stageResident(state, other, { place: HOME, tick, nextDecision: tick + OVER_BY });
    for (const [at, person] of family.entries()) stageResident(state, person, { place: home, tick, nextDecision: tick + 1 + at, age: [36, 34, 8][at]!, needs: needsWith({ [NEED.food]: 0.8 }) });
    state.nextTick = tick;
    let satAt = -1;
    watch(state, tick + 9 * TICKS_PER_GAME_HOUR, (now) => {
      if (satAt < 0 && family.every((person) => isAt(state, person, PURPOSE.mealOut, now))) satAt = now;
    });
    if (satAt >= 0) return { state, family, home, satAt };
  }
  throw new Error("no family of the fixture ate out");
}

describe("given two wild friends at the end of a night in a bar near the edge of the city, where the houses past the last street have no door", () => {
  /** How far into the night each try ends: whether they race, and to where, is drawn by the tick. */
  const TRIES = Array.from({ length: 12 }, (_, at) => at);

  it("when they race home on some nights, then it is each time to a door they can walk to", () => {
    const map = buildOpenWorldMap(layOutLots());
    let races = 0;
    for (const later of TRIES) {
      const state = createCityState(7, map, 150);
      const [bar, home] = ["Mifflin Bar", "703 Mifflin St #4"].map((name) => state.index.placeByName.get(name)!);
      const tick = (25 - state.startHour) * TICKS_PER_GAME_HOUR + later;
      const people = Array.from({ length: state.capacity }, (_, resident) => resident).filter((resident) => resident >= state.cast.length && intAt(state, resident, RESIDENT_INT.alive) === 1 && intAt(state, resident, RESIDENT_INT.species) === SPECIES.person);
      // How wild somebody is goes by her looks, which the scene gives her.
      for (const person of people) stageResident(state, person, { place: home!, tick, nextDecision: tick + TICKS_PER_GAME_DAY });
      const friends = people.sort((one, other) => traitOf(state, other, TRAIT.thrill) - traitOf(state, one, TRAIT.thrill)).slice(0, 2);
      // Whoever leads decides first.
      friends.sort((one, other) => one - other);
      for (const friend of friends) {
        stageResident(state, friend, { place: bar!, home: home!, tick, dwell: TICKS_PER_GAME_HOUR, purpose: PURPOSE.nightOut, nextDecision: tick });
        joinGroup(state, friend, { lead: friends[0]!, kind: GROUP.friends, meet: home!, place: bar!, tick: tick - 3 * TICKS_PER_GAME_HOUR });
      }
      state.nextTick = tick;
      computeTick(state, tick);
      for (const friend of friends) {
        const place = intAt(state, friend, RESIDENT_INT.groupPlace);
        if (place !== NO_PLACE) expect(state.index.doorNode[place], `the door they are off to, try ${later}: ${map.places[place]!.name}`).toBeGreaterThanOrEqual(0);
        if (intAt(state, friend, RESIDENT_INT.legPurpose) === PURPOSE.race) races++;
      }
    }
    expect(races, "control: racers").toBeGreaterThan(0);
  });
});

describe("given a family at home at midday", () => {
  // mutation: sed -i 's/  if (family || intAt(state, lead, RESIDENT_INT.legPurpose) === PURPOSE.race) {/  if (intAt(state, lead, RESIDENT_INT.legPurpose) === PURPOSE.race) {/' src/game/ai/civilians/society-outings.ts
  it("when it is a day they eat out, then all three, the boy too, are at one place for the meal, a grown-up pays, and afterwards they are out with nobody and no longer hungry", () => {
    const { state, family, home, satAt } = familyMeal();
    // Her log keeps eight lines, so the bill is looked for as they leave the table.
    watch(state, satAt + 2 * TICKS_PER_GAME_HOUR, () => {});
    const paid = family.map((person) => historyLines(state, person).filter((line) => line.startsWith("paid for everybody")).length);
    watch(state, satAt + 12 * TICKS_PER_GAME_HOUR, () => {});
    expect(paid.reduce((sum, times) => sum + times, 0), "bills paid").toBe(1);
    expect(paid[2], "by the boy").toBe(0);
    for (const person of family) expect(intAt(state, person, RESIDENT_INT.groupLead), `${person} afterwards`).toBe(NO_PLACE);
    expect(intAt(state, family[2]!, RESIDENT_INT.home), "control: the boy still lives there").toBe(home);
  });
});

describe("given somebody out for the evening who came hungry", () => {
  /** How hungry she is before and after a round that began at `hour` in a bar with a cook at work. */
  function hungerAfterRound(hour: number) {
    const { state, tick, resident } = newCast(hour);
    const bar = state.venues.byVenue[VENUE.bar!]![0]!;
    state.headcount[bar] = 1;
    stageResident(state, resident, { place: bar, home: HOME, tick, purpose: PURPOSE.nightOut, needs: needsWith({ [NEED.food]: 0.8 }) });
    eatOnNightOut(state, resident, bar, tick + 60);
    workOutNeeds(state, resident, tick + 60);
    return state.scratchNeeds[NEED.food]!;
  }

  // mutation: sed -i 's/  if (servesMeals(state, place, intAt(state, resident, RESIDENT_INT.arriveTick))) eatThere/  eatThere/' src/game/ai/civilians/society-meals.ts
  it("when the kitchen was open, then she has eaten; when it had closed, then she is as hungry as before", () => {
    expect(hungerAfterRound(18), "at six in the evening").toBeLessThan(0.05);
    expect(hungerAfterRound(23), "at eleven at night").toBeGreaterThan(0.7);
  });
});

const city = buildOpenWorldMap(layOutLots());

/** What must hold of every living person in every tick of the open world's own city: counted over `days` game days. */
function auditCity(days: number) {
  const state = createCityState(1, city, 60);
  const waited = new Int32Array(state.capacity);
  const found = { sharedSeats: 0, longestWait: 0, waits: 0, outings: 0, talks: 0, overShoulder: 0 };
  watch(state, days * TICKS_PER_GAME_DAY, (tick) => {
    const taken = new Set<number>();
    for (let resident = 0; resident < state.capacity; resident++) {
      if (intAt(state, resident, RESIDENT_INT.alive) === 0 || intAt(state, resident, RESIDENT_INT.species) !== SPECIES.person) continue;
      waited[resident] = isAt(state, resident, PURPOSE.meetUp, tick) ? waited[resident]! + 1 : 0;
      if (waited[resident] === 1) found.waits++;
      found.longestWait = Math.max(found.longestWait, waited[resident]!);
      if (isAt(state, resident, PURPOSE.nightOut, tick) || isAt(state, resident, PURPOSE.mealOut, tick)) found.outings++;
      const seat = intAt(state, resident, RESIDENT_INT.seat);
      if (seat === NO_SEAT) continue;
      const companion = intAt(state, resident, RESIDENT_INT.companion);
      if (isAt(state, resident, PURPOSE.nightOut, tick) && companion >= 0 && intAt(state, companion, RESIDENT_INT.alive) === 1 && isAt(state, companion, PURPOSE.nightOut, tick) && intAt(state, companion, RESIDENT_INT.groupLead) === intAt(state, resident, RESIDENT_INT.groupLead)) {
        found.talks++;
        if (!isTogether(state, intAt(state, resident, RESIDENT_INT.place), resident, companion)) found.overShoulder++;
      }
      const slot = state.venues.seatBase[intAt(state, resident, RESIDENT_INT.place)]! + seat;
      if (taken.has(slot)) found.sharedSeats++;
      taken.add(slot);
    }
  });
  return found;
}

describe("given a city left to itself for a game week", () => {
  // mutation: sed -i 's/  if (staysTillThen(state, resident, meet, sets, tick)) return true;//' src/game/ai/civilians/society-outings.ts
  it("when every tick is looked at, then no seat has two people, whoever is out for the evening talks with one of hers at her own table, and nobody stands at a door for friends longer than she may be early and then has to give up", () => {
    const { sharedSeats, longestWait, waits, outings, talks, overShoulder } = auditCity(7);
    expect(talks, "control: ticks somebody out for the evening talked with one of hers").toBeGreaterThan(0);
    expect(overShoulder, "of them, with somebody at another table").toBe(0);
    expect(outings, "control: ticks somebody was out with others").toBeGreaterThan(0);
    expect(waits, "control: times somebody waited at a door").toBeGreaterThan(5);
    expect(sharedSeats, "people on a seat somebody else has").toBe(0);
    // Early by `WAIT_TICKS` at most, they are waited for as long again, and those who follow decide a few ticks after.
    expect(longestWait, "the longest wait (ticks)").toBeLessThanOrEqual(2 * WAIT_TICKS + 10);
  });

  it("when two machines run it, then they agree on every tick", () => {
    const [one, two] = [createCityState(3, societyMap, 60), createCityState(3, societyMap, 60)];
    expect(runTicks(one, 3 * TICKS_PER_GAME_DAY) === runTicks(two, 3 * TICKS_PER_GAME_DAY), "the ticks' answers are the same").toBe(true);
    expect(stateDigest(one), "the states at the end").toBe(stateDigest(two));
  });
});

describe("given the school days of two cities", () => {
  // mutation: sed -i 's/^const CHILDREN_HOME_HOUR = 22;/const CHILDREN_HOME_HOUR = 34;/' src/game/ai/civilians/society-invitations.ts
  it("when households take their children out to eat, then every child is home again before eleven", () => {
    let home = 0;
    const late: string[] = [];
    for (const seed of [1, 2]) {
      const state = createCityState(seed, city, 150);
      /** The children out for a meal, and whether they set out on a school day. */
      const out = new Map<number, boolean>();
      watch(state, 7 * TICKS_PER_GAME_DAY, (tick) => {
        const day = dayOf(tick, state.startHour);
        for (let child = state.cast.length; child < state.capacity; child++) {
          if (intAt(state, child, RESIDENT_INT.alive) !== 1 || intAt(state, child, RESIDENT_INT.species) !== SPECIES.person || ageOf(state, child, day) >= ADULT_AGE) continue;
          if (intAt(state, child, RESIDENT_INT.legPurpose) === PURPOSE.mealOut) {
            if (!out.has(child)) out.set(child, weekdayOf(state, day) <= FRIDAY);
          } else if (out.has(child) && intAt(state, child, RESIDENT_INT.place) === intAt(state, child, RESIDENT_INT.home) && intAt(state, child, RESIDENT_INT.arriveTick) <= tick) {
            const wasSchoolDay = out.get(child);
            out.delete(child);
            if (wasSchoolDay !== true) continue;
            home++;
            const hour = hourOfDay(tick, state.startHour);
            if (hour >= LATE_HOUR || hour < EARLY_HOUR) late.push(`seed ${seed}: ${child}, ${hour} o'clock`);
          }
        }
      });
    }
    expect(home, "control: children home from a meal out").toBeGreaterThan(3);
    expect(late.join("; "), "children home late").toBe("");
  });
});

describe("given friends whose leader is knocked down at his door before the others are there", () => {
  // mutation: sed -i 's/  if (lead === resident || statusAt(state, lead, lead, place, tick) !== STATUS.gone) return lead;/  return lead;/' src/game/ai/civilians/society-outings.ts
  it("when the evening is run, then the other two go without him before long, and are out with nobody at the end", () => {
    const { state, friends, tick, sets } = threeFriends(0);
    const [lead, second, third] = friends as [number, number, number];
    let together = 0;
    const left = leftForTheBar(state, second, tick + OVER_BY, (now) => {
      if (now === tick + 2 * EVENT_LEAD_TICKS) queueEvents(state, now + 1, [EVENT_KIND.knock, lead, (now + 1) / DECISION_HZ]);
      if (now === sets) expect(intAt(state, lead, RESIDENT_INT.flags) & FLAG.hurt, "control: he is in hospital").not.toBe(0);
      if (isAt(state, second, PURPOSE.nightOut, now) && isAt(state, third, PURPOSE.nightOut, now)) together++;
    });
    expect(left, "the tick they left for the bar").toBeGreaterThanOrEqual(sets);
    expect(left, "the tick they left for the bar").toBeLessThanOrEqual(sets + WAIT_TICKS + 1);
    expect(together, "ticks the two were out together").toBeGreaterThan(0);
    for (const friend of [second, third]) expect(intAt(state, friend, RESIDENT_INT.groupLead), `friend ${friend} afterwards`).toBe(NO_PLACE);
  });
});
