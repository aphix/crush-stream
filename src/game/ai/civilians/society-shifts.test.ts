import { describe, expect, it } from "vitest";
import { hypot2 } from "../../kernel/physics-core.js";
import { buildOpenWorldMap } from "../../world/openworld/openworld-map.ts";
import { layOutLots } from "../../world/openworld/openworld-lots.ts";
import { PLACE_KIND } from "../../world/openworld/walk-graph.ts";
import { PLACE_NAMES } from "./civilian-cast.ts";
import { hourOfDay } from "./civilian-clock.ts";
import { DECISION_HZ, EVENT_KIND, EVENT_LEAD_TICKS, FLAG, HOURS_PER_GAME_DAY, NEED, NO_PLACE, NO_SEAT, RESIDENT_INT, RESIDENT_INT_STRIDE, STAY_MINUTES, TICKS_PER_GAME_DAY, TICKS_PER_GAME_HOUR, TICKS_PER_GAME_MINUTE } from "./civilian-constants.ts";
import { applyReactionEvents, queueEvents } from "./civilian-events.ts";
import { decideResident } from "./civilian-plan.ts";
import type { CityState } from "./civilian-state.ts";
import { computeTick } from "./civilian-tick.ts";
import { createCityState } from "./society.ts";
import { walkMetres } from "./society-cars.ts";
import { newCast, societyMap, type Cast } from "./society-scenes.test-util.ts";
import { claimStand } from "./society-seats.ts";
import { COFFEE_SHOP, intAt, needsWith, placeIn, stageResident, withoutOtherCars } from "./society.test-util.ts";
import { VENUE } from "./society-venues.ts";

const map = buildOpenWorldMap(layOutLots());
/** The middle tier's crowd. */
const RESIDENTS = 150;
const DAYS = 2;
/** Looked at every game quarter hour. */
const SAMPLE_EVERY = 15 * TICKS_PER_GAME_MINUTE;
/** A sign that reads shut half an hour either side of a moment: past any opening or closing margin. */
const MARGIN_TICKS = 30 * TICKS_PER_GAME_MINUTE;

const signShut = (state: CityState, place: number, tick: number): boolean => state.venues.hourWeight[place * HOURS_PER_GAME_DAY + hourOfDay(tick, state.startHour)]! < 1;

/** Staff seen in at their workplace over the run: those while its sign has read shut for half an hour and will for half an hour more, and those at a bar. */
function staffSeen(seed: number): { atWork: number; inShut: string[]; atBar: number } {
  const state = createCityState(seed, map, RESIDENTS);
  const inShut: string[] = [];
  let atWork = 0;
  let atBar = 0;
  for (let tick = 0; tick < DAYS * TICKS_PER_GAME_DAY; tick++) {
    computeTick(state, tick);
    if (tick % SAMPLE_EVERY !== 0) continue;
    for (let resident = 0; resident < state.capacity; resident++) {
      const work = intAt(state, resident, RESIDENT_INT.work);
      if (intAt(state, resident, RESIDENT_INT.alive) === 0 || work === NO_PLACE || intAt(state, resident, RESIDENT_INT.place) !== work || intAt(state, resident, RESIDENT_INT.arriveTick) > tick) continue;
      atWork++;
      if (state.venues.venueOf[work] === VENUE.bar) atBar++;
      if (signShut(state, work, tick - MARGIN_TICKS) && signShut(state, work, tick) && signShut(state, work, tick + MARGIN_TICKS)) inShut.push(`${map.places[work]!.name} at ${hourOfDay(tick, state.startHour)}h`);
    }
  }
  return { atWork, inShut, atBar };
}

describe("given the neighbourhood's workplaces with opening hours (coffee from 6 to 15, bars from 16 to 3, shops by day) and its working people living two game days", () => {
  it("when the staff at work are looked at every quarter hour, then none is in while the sign has read shut for half an hour, and bar staff work the evening", () => {
    let atBar = 0;
    for (const seed of [5, 7]) {
      const seen = staffSeen(seed);
      atBar += seen.atBar;
      expect(seen.atWork, `control: staff are seen at work (seed ${seed})`).toBeGreaterThan(0);
      expect(seen.inShut, `staff in at a shut workplace (seed ${seed})`).toEqual([]);
    }
    expect(atBar, "control: bar staff at work").toBeGreaterThan(0);
  });
});

/** Places with a clerk's spots where nobody is served: the church's altar, and the card room's bar, whose staff play at the table and stand at the door. */
const servesNobody = (place: number): boolean => ["church", "cards"].includes(map.places[place]!.interior!);

/** The share of the open quarter hours at the city's counters with a clerk at a spot, over them all and over each place's first three hours. */
function countersServed(seed: number, days: number): { all: number; early: number } {
  const state = createCityState(seed, map, RESIDENTS);
  // The police station has a counter and employs nobody.
  const counters = [...map.places.keys()].filter((place) => state.venues.clerkCount[place]! > 0 && state.venues.opensAt[place]! >= 0 && !servesNobody(place));
  const open = [0, 0];
  const served = [0, 0];
  for (let tick = 0; tick < days * TICKS_PER_GAME_DAY; tick++) {
    computeTick(state, tick);
    if (tick % SAMPLE_EVERY !== 0) continue;
    const at = new Set<number>();
    for (let resident = 0; resident < state.capacity; resident++) {
      const place = intAt(state, resident, RESIDENT_INT.place);
      if (intAt(state, resident, RESIDENT_INT.alive) === 0 || intAt(state, resident, RESIDENT_INT.work) !== place) continue;
      if (intAt(state, resident, RESIDENT_INT.seat) !== NO_SEAT && intAt(state, resident, RESIDENT_INT.arriveTick) <= tick) at.add(place);
    }
    for (const place of counters) {
      if (signShut(state, place, tick)) continue;
      const early = (hourOfDay(tick, state.startHour) - state.venues.opensAt[place]! + HOURS_PER_GAME_DAY) % HOURS_PER_GAME_DAY < 3;
      for (const part of early ? [0, 1] : [0]) {
        open[part]!++;
        if (at.has(place)) served[part]!++;
      }
    }
  }
  return { all: served[0]! / open[0]!, early: served[1]! / open[1]! };
}

describe("given the neighbourhood's shops, cafes, bars and offices and its people living four game days", () => {
  // mutation: sed -i 's/ \&\& shiftIsDue(state, resident, current, tick)) {/ \&\& false) {/' src/game/ai/civilians/civilian-plan.ts
  // mutation: sed -i 's/^  cutDwellForShift(state, resident, tick);$//' src/game/ai/civilians/civilian-plan.ts
  it("when their counters are looked at every open quarter hour, then most have a clerk at them, in the first hours after opening too", () => {
    // One city's share is anywhere from 0.80 to 0.94, so it takes a dozen for a mean that says something.
    const seen = Array.from({ length: 12 }, (_, seed) => countersServed(seed + 1, 4));
    const mean = (part: "all" | "early"): number => seen.reduce((sum, city) => sum + city[part], 0) / seen.length;
    expect(mean("all"), "share of the open time with a clerk").toBeGreaterThan(0.85);
    expect(mean("early"), "share of the first three open hours with a clerk").toBeGreaterThan(0.72);
  });
});

describe("given five new cities of a desktop's residents", () => {
  // mutation: sed -i 's/if (staff >= fewest || isFull/if (fewest !== Infinity || isFull/' src/game/ai/civilians/society.ts
  it("when the staff of each place with a counter and opening hours are counted, then none has fewer than three", () => {
    for (const seed of [5, 7, 11, 17, 29]) {
      const state = createCityState(seed, map, RESIDENTS);
      for (let place = 0; place < map.places.length; place++) {
        if (state.venues.clerkCount[place] === 0 || state.venues.opensAt[place]! < 0 || servesNobody(place)) continue;
        expect(state.headcount[place], `staff of ${map.places[place]!.name} (seed ${seed})`).toBeGreaterThanOrEqual(3);
      }
    }
  });
});

const HOME = placeIn(societyMap, "Rowhome B2-1");
/** Open from 6 to 15. */
const COFFEE = placeIn(societyMap, COFFEE_SHOP);
/** Open from 16 to 2: its staff are tired while it is, by day tiredness sends nobody home. */
const BAR = placeIn(societyMap, PLACE_NAMES.bar);

/** `count` clerks at the bar's counter at `hour`, the first with her decision due, tired, the others in for two more hours. */
function clerksAt(hour: number, count: number): Cast {
  const cast = newCast(hour);
  const { state, tick } = cast;
  for (let clerk = cast.resident; clerk < cast.resident + count; clerk++) {
    stageResident(state, clerk, {
      place: BAR,
      home: HOME,
      work: BAR,
      shiftStart: 16,
      tick,
      dwell: 4 * TICKS_PER_GAME_HOUR,
      nextDecision: clerk === cast.resident ? tick : tick + 2 * TICKS_PER_GAME_HOUR,
      purpose: NEED.work,
      needs: needsWith({ [NEED.rest]: 0.95 }),
    });
    claimStand(state, clerk, BAR, true);
  }
  return cast;
}

describe("given someone who works at a coffee shop, whose customers stay under an hour", () => {
  // mutation: sed -i 's/NEED.work, dwellTicksOf(PLACE_KIND.work, draw())/NEED.work, dwellTicksOf(PLACE_KIND.food, draw())/; s/dwellTicksOf(purpose === NEED.work ? PLACE_KIND.work : /dwellTicksOf(/' src/game/ai/civilians/civilian-plan.ts
  it("when she sets out for her shift, then she is to stay for hours, not for a customer's stay", () => {
    const { state, tick, resident } = newCast(7);
    withoutOtherCars(state, HOME, []);
    stageResident(state, resident, { place: HOME, home: HOME, work: COFFEE, shiftStart: 6, tick, needs: needsWith({ [NEED.work]: 0.95 }) });
    decideResident(state, resident, tick);
    expect([intAt(state, resident, RESIDENT_INT.place), intAt(state, resident, RESIDENT_INT.legPurpose)].join("/"), "where to, for what").toBe([COFFEE, NEED.work].join("/"));
    expect((intAt(state, resident, RESIDENT_INT.nextDecisionTick) - intAt(state, resident, RESIDENT_INT.arriveTick)) / TICKS_PER_GAME_HOUR, "game hours she stays").toBeGreaterThan(4);
  });
});

const NOBODY_OUT_YET = newCast(0).state;

/** The home with the shortest walk to the coffee shop: a little over a game hour. (The one nearest in a straight line, 30 m off, is a walk of three.) */
const NEAR_HOME = [...societyMap.places.keys()]
  .filter((place) => societyMap.places[place]!.kind === PLACE_KIND.home)
  .reduce((near, place) => (walkToCoffee(place) < walkToCoffee(near) ? place : near));

/** Metres of the walk from a home's door to the coffee shop's: endless where there is none. */
function walkToCoffee(place: number): number {
  const metres = walkMetres(NOBODY_OUT_YET, place, COFFEE);
  return metres < 0 ? Infinity : metres;
}

function metresToCoffee(place: number): number {
  const [from, to] = [societyMap.places[place]!, societyMap.places[COFFEE]!];
  return hypot2(from.x - to.x, from.z - to.z);
}

describe("given someone at home near the coffee shop she works at, as tired as can be, and setting out now she would be there as her shift starts at 6", () => {
  // mutation: sed -i 's/ \&\& shiftIsDue(state, resident, current, tick)) {/ \&\& false) {/' src/game/ai/civilians/civilian-plan.ts
  it("when she decides what to do, then she sets out for work; hours before it, or laid off, she sleeps on", () => {
    const cases = [
      { hour: 5, laidOff: false, goes: COFFEE },
      { hour: 2, laidOff: false, goes: NEAR_HOME },
      { hour: 5, laidOff: true, goes: NEAR_HOME },
    ];
    for (const { hour, laidOff, goes } of cases) {
      const { state, tick, resident } = newCast(hour);
      withoutOtherCars(state, NEAR_HOME, []);
      stageResident(state, resident, { place: NEAR_HOME, home: NEAR_HOME, work: COFFEE, shiftStart: 6, tick, needs: needsWith({ [NEED.rest]: 1 }) });
      if (laidOff) state.ints[resident * RESIDENT_INT_STRIDE + RESIDENT_INT.flags]! |= FLAG.laidOff;
      decideResident(state, resident, tick);
      expect(intAt(state, resident, RESIDENT_INT.place), `where she is at ${hour}${laidOff ? ", laid off" : ""}`).toBe(goes);
    }
  });
});

/** The home farthest from the coffee shop: hours of a walk, about one by car. */
const FAR_HOME = [...societyMap.places.keys()]
  .filter((place) => societyMap.places[place]!.kind === PLACE_KIND.home)
  .reduce((far, place) => (metresToCoffee(place) > metresToCoffee(far) ? place : far));

describe("given someone with a car at home far from the coffee shop she works at, whose shift starts as it opens at 6", () => {
  // mutation: sed -i 's/^  return tick + (owner === NO_PLACE ? .*$/  return tick + ticksOf(metres \/ pace);/' src/game/ai/civilians/civilian-plan.ts
  it("when she decides what to do at each hour from 1 to 6, then each time she sets out for work she drives and is let in, and she does set out", () => {
    let trips = 0;
    for (let hour = 1; hour <= 6; hour++) {
      const { state, tick, resident } = newCast(hour);
      withoutOtherCars(state, FAR_HOME, [resident]);
      stageResident(state, resident, { place: FAR_HOME, home: FAR_HOME, work: COFFEE, shiftStart: 6, tick, flags: FLAG.hasCar, carPlace: FAR_HOME, needs: needsWith({ [NEED.rest]: 1 }) });
      decideResident(state, resident, tick);
      if (intAt(state, resident, RESIDENT_INT.place) !== COFFEE) continue;
      trips++;
      expect(intAt(state, resident, RESIDENT_INT.carOwner), `whose car she takes at ${hour}`).toBe(resident);
      expect(intAt(state, resident, RESIDENT_INT.nextDecisionTick) - intAt(state, resident, RESIDENT_INT.arriveTick), `ticks she stays at work, setting out at ${hour}`).toBeGreaterThan(0);
    }
    expect(trips, "control: hours at which she sets out for work").toBeGreaterThan(0);
  });
});

describe("given someone without a car who works at the coffee shop from its opening at 6, at each home in turn", () => {
  // mutation: sed -i 's/Math.max(0, wayMetres(state, from, work, tick));$/distanceBetween(state, from, work) * 1.3;/' src/game/ai/civilians/civilian-plan.ts
  it("when she decides what to do at each hour from 1 to 6, then wherever and whenever she sets out for work she is let in", () => {
    const homes = [...societyMap.places.keys()].filter((place) => societyMap.places[place]!.kind === PLACE_KIND.home);
    const turnedAway: string[] = [];
    let trips = 0;
    for (let hour = 1; hour <= 6; hour++) {
      const { state, tick, resident } = newCast(hour);
      for (const home of homes) {
        withoutOtherCars(state, home, []);
        stageResident(state, resident, { place: home, home, work: COFFEE, shiftStart: 6, tick, needs: needsWith({ [NEED.rest]: 1 }) });
        decideResident(state, resident, tick);
        if (intAt(state, resident, RESIDENT_INT.place) !== COFFEE) continue;
        trips++;
        if (intAt(state, resident, RESIDENT_INT.nextDecisionTick) === intAt(state, resident, RESIDENT_INT.arriveTick)) turnedAway.push(`${societyMap.places[home]!.name} at ${hour}`);
      }
    }
    expect(trips, "control: how often she sets out for work").toBeGreaterThan(homes.length / 2);
    expect(turnedAway.join(", "), "where and when she set out to a shut door").toBe("");
  });
});

/** Two clerks at the bar, the second still an hour's walk away: her spot is hers from when she sets out. */
function clerkComing(): Cast {
  const cast = clerksAt(23, 2);
  cast.state.ints[(cast.resident + 1) * RESIDENT_INT_STRIDE + RESIDENT_INT.arriveTick] = cast.tick + TICKS_PER_GAME_HOUR;
  return cast;
}

describe("given a tired clerk whose shift ends in the middle of the bar's night", () => {
  // mutation: sed -i 's/^  if (aloneAtCounter(state, resident, current, tick)) {$/  if (false) {/' src/game/ai/civilians/civilian-plan.ts
  it("when nobody else is at the counter, then she stays on for a while, still at work, and has been there since her shift began", () => {
    const { state, tick, resident } = clerksAt(23, 1);
    const came = intAt(state, resident, RESIDENT_INT.arriveTick);
    decideResident(state, resident, tick);
    expect(intAt(state, resident, RESIDENT_INT.arriveTick), "since when she has been at work").toBe(came);
    expect([intAt(state, resident, RESIDENT_INT.place), intAt(state, resident, RESIDENT_INT.legPurpose)].join("/"), "where she is, for what").toBe([BAR, NEED.work].join("/"));
    expect(intAt(state, resident, RESIDENT_INT.seat), "her spot behind the counter").not.toBe(NO_SEAT);
    expect(intAt(state, resident, RESIDENT_INT.nextDecisionTick) - tick, "ticks until she looks again").toBe(STAY_MINUTES * TICKS_PER_GAME_MINUTE);
  });

  // mutation: sed -i 's/ints\[at + RESIDENT_INT.arriveTick\]! <= tick \&\& ints\[at/ints[at/' src/game/ai/civilians/civilian-plan.ts
  it("when the other clerk is still on her way there, then she stays on", () => {
    const { state, tick, resident } = clerkComing();
    decideResident(state, resident, tick);
    expect(intAt(state, resident, RESIDENT_INT.place), "where she is").toBe(BAR);
  });

  // mutation: sed -i 's/^  releaseSeat(state, resident);$//' src/game/ai/civilians/civilian-events.ts
  it("when the other clerk was run down on her way there, then she stays on, and the spot behind the counter is free for somebody else", () => {
    const { state, tick, resident } = clerkComing();
    const other = resident + 1;
    queueEvents(state, tick, [EVENT_KIND.knock, other, tick / DECISION_HZ]);
    applyReactionEvents(state, tick + EVENT_LEAD_TICKS);
    expect(intAt(state, other, RESIDENT_INT.flags) & FLAG.hurt, "control: the other clerk is in hospital").toBe(FLAG.hurt);
    decideResident(state, resident, tick);
    expect(intAt(state, resident, RESIDENT_INT.place), "where she is").toBe(BAR);
    expect(state.seatOwner.includes(other), "a spot is still the other clerk's").toBe(false);
  });

  it("when another clerk is at the counter, then she goes home; and alone once the bar has shut, too", () => {
    for (const [cast, what] of [[clerksAt(23, 2), "with a colleague in"], [clerksAt(3, 1), "after it shut"]] as const) {
      decideResident(cast.state, cast.resident, cast.tick);
      expect(intAt(cast.state, cast.resident, RESIDENT_INT.place), `where she goes ${what}`).toBe(HOME);
    }
  });
});
