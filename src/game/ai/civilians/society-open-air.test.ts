import { beforeAll, describe, expect, it } from "vitest";
import { hypot2 } from "../../kernel/physics-core.js";
import { layOutLots } from "../../world/openworld/openworld-lots.ts";
import { buildOpenWorldMap } from "../../world/openworld/openworld-map.ts";
import { SEAT_STRIDE } from "../../world/openworld/walk-graph.ts";
import { ACTIVITY } from "./civilian-activity.ts";
import { WALK_AGE } from "./civilian-ages.ts";
import { dayOf, tickAt } from "./civilian-clock.ts";
import { drawnAt } from "./civilian-aside.ts";
import { CENTIMETRES_PER_METRE, DECISION_HZ, FLAG, NEED, NO_SEAT, PURPOSE, RESIDENT_INT, RESIDENT_INT_STRIDE, SPECIES, TICKS_PER_GAME_DAY } from "./civilian-constants.ts";
import { CivilianCrowd } from "./civilian-crowd.ts";
import { planLeg } from "./civilian-plan.ts";
import { CivilianRemote } from "./civilian-remote.ts";
import { ageOf } from "./civilian-state.ts";
import { LITTER_CAP, NO_PIECE, PIECE, PIECE_INTS, SERVICE } from "./litter-table.ts";
import { buildCityTransit } from "./city-transit.ts";
import { ActivityReading, readActivity } from "./society-activity.ts";
import { settleAway } from "./society-bus.ts";
import { applyServiceOut } from "./society-outage.ts";
import { claimSpot, isFull, releaseSeat } from "./society-seats.ts";
import { createCityState } from "./society.ts";
import { stageResident } from "./society.test-util.ts";
import { isOutdoorPurpose } from "./society-venues.ts";

const PEOPLE = 300;
const CITIES = [7, 11, 23, 42];
/** A city is watched from its second morning on, as old as one is when it opens. */
const FROM_SECONDS = 1.25 * (TICKS_PER_GAME_DAY / DECISION_HZ);
/** Getting in and out of a car, at either end of the drive, is hers to be seen or not. */
const BY_CAR_TICKS = 8;
/** Nobody covers more than this (m) in a step of half a second, running all out from a fight. */
const FASTEST_STEP = 4.5;
/** Litter within this far (m) of a piece is one pile with it. */
const PILE = 2;

const map = buildOpenWorldMap(layOutLots());
const isOpen = map.places.map((place) => place.openAir !== undefined && place.doorNode >= 0);

/** What a day of one city's places in the open shows: who vanished or appeared at one, who went farther in a step than anybody runs, who stayed at one with no spot, and, for each place, the person-steps there, those she was drawn, the most at once who are there to stay and what they did; then the riders the bus took out and brought back, how many lay asleep, and the biggest pile of litter by a spot. */
type Day = { vanished: string[]; appeared: string[]; jumped: string[]; spotless: string[]; there: number[]; drawn: number[]; most: number[]; does: Set<number>; tookOut: string[]; boardedAt: number[]; asleep: number; nightly: number[]; pile: number };

function watchDay(seed: number): Day {
  const crowd = new CivilianCrowd(map, seed, PEOPLE, CivilianRemote.open((err) => {
    throw err;
  }), true);
  const { state, poses } = crowd;
  const { ints } = state;
  const zeros = (): number[] => map.places.map(() => 0);
  const day: Day = { vanished: [], appeared: [], jumped: [], spotless: [], there: zeros(), drawn: zeros(), most: zeros(), does: new Set(), tookOut: [], boardedAt: [], asleep: 0, nightly: [], pile: 0 };
  let seconds = 0;
  while (seconds < FROM_SECONDS) crowd.step((seconds += 1 / DECISION_HZ), [], true);
  const was = Array.from({ length: state.capacity }, (_, resident) => ({ shown: poses.shown[resident] === 1, x: poses.x[resident]!, z: poses.z[resident]! }));
  for (let step = 0; step < TICKS_PER_GAME_DAY; step++) {
    crowd.step((seconds += 1 / DECISION_HZ), [], true);
    const tick = tickAt(seconds);
    const here = zeros();
    for (let resident = 0; resident < state.capacity; resident++) {
      const of = (field: number): number => ints[resident * RESIDENT_INT_STRIDE + field]!;
      const last = was[resident]!;
      const now = { shown: poses.shown[resident] === 1, x: poses.x[resident]!, z: poses.z[resident]! };
      was[resident] = now;
      if (of(RESIDENT_INT.alive) !== 1 || of(RESIDENT_INT.species) !== SPECIES.person) continue;
      const dwells = tick >= of(RESIDENT_INT.arriveTick);
      const place = of(dwells ? RESIDENT_INT.place : RESIDENT_INT.fromPlace);
      // A car that parks at the place's own point has her there the tick she is out of it.
      const drives = tick <= of(RESIDENT_INT.arriveTick) && of(RESIDENT_INT.driveFirst) >= 0 && tick >= of(RESIDENT_INT.driveLeaveTick) - BY_CAR_TICKS && tick <= of(RESIDENT_INT.driveParkTick) + BY_CAR_TICKS;
      const isTaken = (of(RESIDENT_INT.flags) & (FLAG.hurt | FLAG.custody)) !== 0 || (state.hiddenFromTick[resident]! <= tick && tick < state.hiddenUntilTick[resident]!);
      const purpose = of(RESIDENT_INT.legPurpose);
      const byBus = dwells && purpose === PURPOSE.busAway;
      if (!isOpen[place] || isTaken || drives) continue;
      const who = `city ${seed}, resident ${resident} at ${map.places[place]!.name}, ${seconds} s`;
      if (byBus && last.shown !== now.shown) {
        const stop = state.transit!.stops.reduce((best, each) => (hypot2(each.x - now.x, each.z - now.z) < hypot2(best.x - now.x, best.z - now.z) ? each : best));
        day.tookOut.push(who);
        day.boardedAt.push(hypot2(stop.x - (last.shown ? last.x : now.x), stop.z - (last.shown ? last.z : now.z)));
      } else if (last.shown && !now.shown) day.vanished.push(who);
      else if (!last.shown && now.shown) day.appeared.push(who);
      else if (now.shown && hypot2(now.x - last.x, now.z - last.z) > FASTEST_STEP) day.jumped.push(`${who}: ${hypot2(now.x - last.x, now.z - last.z).toFixed(1)} m`);
      const isGrown = ageOf(state, resident, dayOf(tick, state.startHour)) >= WALK_AGE;
      // A baby is in its pram, or with the grown-up who brought it: never drawn by itself.
      if (!dwells || !isGrown || (byBus && !now.shown)) continue;
      if (!isOutdoorPurpose(purpose)) here[place]!++;
      day.there[place]!++;
      if (!now.shown) continue;
      day.drawn[place]!++;
      day.does.add(poses.activity[resident]!);
      if (poses.activity[resident] === ACTIVITY.asleep) day.asleep++;
      if (!isOutdoorPurpose(purpose) && of(RESIDENT_INT.seat) === NO_SEAT) day.spotless.push(who);
    }
    for (const [place, count] of here.entries()) day.most[place] = Math.max(day.most[place]!, count);
    if (step % 20 === 0) day.pile = Math.max(day.pile, biggestPile(crowd));
  }
  return day;
}

/** The most pieces of litter within `PILE` of one that lies by a spot in the open, or by the point the walk graph has for the place. */
function biggestPile({ state }: CivilianCrowd): number {
  const { ints, pieceBase } = state.litter;
  const pieces: { x: number; z: number }[] = [];
  for (let slot = 0; slot < LITTER_CAP; slot++) {
    const base = pieceBase + slot * PIECE_INTS;
    if (ints[base + PIECE.kind] !== NO_PIECE) pieces.push({ x: ints[base + PIECE.x]! / CENTIMETRES_PER_METRE, z: ints[base + PIECE.z]! / CENTIMETRES_PER_METRE });
  }
  let most = 0;
  for (const { x, z } of pieces) {
    const bySpot = map.places.some((place, at) => isOpen[at] && (hypot2(place.doorX - x, place.doorZ - z) < PILE || place.openAir!.some((_, spot) => hypot2(place.seats![spot * SEAT_STRIDE]! - x, place.seats![spot * SEAT_STRIDE + 1]! - z) < PILE)));
    if (bySpot) most = Math.max(most, pieces.filter((other) => hypot2(other.x - x, other.z - z) <= PILE).length);
  }
  return most;
}

describe("given a day of three hundred people in four cities, the lights and the bus as the game has them", () => {
  let days: Day[] = [];
  beforeAll(() => {
    days = CITIES.map(watchDay);
  }, 120_000);

  /** `pick` of every city's day in one list. */
  const all = (pick: (day: Day) => string[]): string[] => days.flatMap(pick);

  // mutation: sed -i 's/^  const isOnSpot = .*/  const isOnSpot = false;/' src/game/ai/civilians/civilian-plan.ts
  // mutation: sed -i 's/ || intAt(state, other, RESIDENT_INT.legPurpose) === PURPOSE.busAway//' src/game/ai/civilians/society-share.ts
  // mutation: sed -i '/if (isOnSpot && age < ROOM.walkIn + ROOM.walkOn) return leftOnTheWay/d' src/game/ai/civilians/civilian-plan.ts
  // mutation: sed -i 's/^  witnessAll(state, anchor, x, z, /  standsAt(state, victim, intAt(state, victim, RESIDENT_INT.place), tick);\n  witnessAll(state, anchor, drawn.x, drawn.z, /' src/game/ai/civilians/society-reactions.ts
  // mutation: sed -i 's/^export const COMES_OVER_MPS = 5.5;/export const COMES_OVER_MPS = 55;/' src/game/ai/civilians/civilian-constants.ts
  // mutation: sed -i '/if (tick === intAt(state, resident, RESIDENT_INT.arriveTick) .* return LEFT_DOOR;/d' src/game/ai/civilians/civilian-plan.ts
  it("when anybody is at the park, its court, the garden, the graveyard, a yard, an alley or the bus stop, then nobody vanishes there and nobody appears: they come and go on foot, by car or by bus", () => {
    expect(all((day) => day.vanished)).toEqual([]);
    expect(all((day) => day.appeared)).toEqual([]);
    expect(all((day) => day.jumped)).toEqual([]);
  });

  // mutation: sed -i 's/^    if (isGrown \&\& takesSpot(purpose)) claimSpot(state, resident, place, purpose);//' src/game/ai/civilians/civilian-plan.ts
  it("when they stay there, then each is drawn for nineteen parts in twenty of it, on a spot of her own, and all kinds of places have somebody", () => {
    for (const [at, place] of map.places.entries()) {
      if (isOpen[at]) for (const day of days) expect(day.most[at], `${place.name}: the most at once`).toBeLessThanOrEqual(place.openAir!.length);
      const there = days.reduce((sum, day) => sum + day.there[at]!, 0);
      if (there < TICKS_PER_GAME_DAY / 10) continue;
      expect(days.reduce((sum, day) => sum + day.drawn[at]!, 0) / there, `${place.name}: the share of ${there} person-steps she is drawn`).toBeGreaterThan(0.94);
    }
    const [there, drawn] = [days.flatMap((day) => day.there), days.flatMap((day) => day.drawn)].map((counts) => counts.reduce((sum, count) => sum + count, 0));
    expect(drawn! / there!, "the share over all the places").toBeGreaterThan(0.95);
    expect(all((day) => day.spotless).slice(0, 4), "drawn there with no spot of her own").toEqual([]);
    for (const name of ["Moore Park", "A1 alley", "Moore Bus Stop", "Moore Park Court"]) expect(days.reduce((sum, day) => sum + day.there[map.places.findIndex((place) => place.name === name)]!, 0), `${name}: person-steps there`).toBeGreaterThan(500);
  });

  // mutation: sed -i 's/^  if (out.partner >= 0) out.code = ACTIVITY.talk;/  if (out.partner >= 9999) out.code = ACTIVITY.talk;/' src/game/ai/civilians/society-open-air.ts
  it("when they are read, then some sit, some sit on steps, some stand about and some talk to whoever is beside them", () => {
    const does = new Set(days.flatMap((day) => [...day.does]));
    for (const [name, code] of [["sit", ACTIVITY.sit], ["sit on steps", ACTIVITY.sitSteps], ["stand about", ACTIVITY.idle], ["talk", ACTIVITY.talk], ["mourn", ACTIVITY.mourn]] as const) expect(does.has(code), name).toBe(true);
  });

  // mutation: sed -i 's/ || intAt(state, resident, RESIDENT_INT.legPurpose) === PURPOSE.busAway//' src/game/ai/civilians/society-invitations.ts
  // mutation: sed -i 's/^const AWAY_WAIT = 150;/const AWAY_WAIT = -1;/' src/game/ai/civilians/society-bus.ts
  it("when the bus takes somebody out of the neighborhood, then she gets on and off it at its door, by its stop", () => {
    expect(all((day) => day.tookOut).length, "got on or off").toBeGreaterThan(4);
    for (const metres of days.flatMap((day) => day.boardedAt)) expect(metres, "metres from the middle of the bus as it stands there").toBeLessThan(8);
  });

  // mutation: sed -i 's/(isOnSpot(state, resident) ? ints\[base + RESIDENT_INT.nextDecisionTick\]! : ints\[base + RESIDENT_INT.arriveTick\]!)/ints[base + RESIDENT_INT.arriveTick]!/' src/game/ai/civilians/society-litter.ts
  it("when a day's litter is looked at, then by the spots no more than four pieces lie within two meters of each other", () => {
    for (const [at, day] of days.entries()) expect(day.pile, `city ${CITIES[at]}: the biggest pile by a spot`).toBeLessThanOrEqual(4);
  });
});

describe("given somebody at the bus stop to leave by the bus, which is twenty seconds late", () => {
  // mutation: sed -i 's/^  const isLate = seconds >= away.leaves .*/  const isLate = false;/' src/game/ai/civilians/society-bus.ts
  // mutation: sed -i '/^  state.busSeen = null;/d' src/game/ai/civilians/civilian-aside.ts
  it("when it is due, then she walks to the curb and waits there, and is not drawn from when it has come", () => {
    const state = createCityState(3, map, 60, null, buildCityTransit(map, 60));
    const stop = map.places.findIndex((place) => place.name === "Moore Bus Stop");
    const resident = state.cast.length;
    const reading = new ActivityReading();
    const read = (seconds: number): ActivityReading => {
      readActivity(state, resident, seconds, reading);
      return reading;
    };
    // Any minute of the round: the first from which a bus is near enough to wait for.
    let tick = 0;
    let leaves = -1;
    for (; leaves < 0; tick += 40) {
      stageResident(state, resident, { place: stop, tick, nextDecision: tick + TICKS_PER_GAME_DAY, purpose: PURPOSE.busAway });
      claimSpot(state, resident, stop, PURPOSE.busAway);
      settleAway(state, resident);
      for (let ahead = 0; ahead < 200 && leaves < 0; ahead += 0.5) if (read(tick / DECISION_HZ + ahead).hidden) leaves = tick / DECISION_HZ + ahead;
    }
    const door = { x: read(leaves - 0.25).x, z: reading.z };
    const comes = leaves + 20;
    state.busSeen = new Float64Array(state.transit!.stops.length).fill(-Infinity);
    let last = { x: read(leaves - 15).x, z: reading.z };
    for (let seconds = leaves - 14.5; seconds < comes; seconds += 0.5) {
      expect(read(seconds).hidden, `drawn ${seconds - leaves} s after it is due`).toBe(false);
      expect(hypot2(reading.x - last.x, reading.z - last.z), `metres in half a second, ${seconds - leaves} s after it is due`).toBeLessThan(1);
      last = { x: reading.x, z: reading.z };
    }
    expect(hypot2(last.x - door.x, last.z - door.z), "metres from where its door will be").toBeLessThan(0.6);
    // What a row is written from is the timetable's: only the page sees the bus.
    const at = { x: 0, z: 0 };
    expect(drawnAt(state, resident, leaves + 5, at), "to the rows she is away at the timetable's second").toBe(false);
    expect(read(leaves + 5).hidden, "to the eye she waits").toBe(false);
    state.busSeen.fill(comes);
    expect(read(comes).hidden, "it has come").toBe(true);
  });

  // mutation: sed -i '/ > tick) settleAway(state, resident);/d' src/game/ai/civilians/society-outage.ts
  it("when it is wrecked while she is still on her way to the stop, then she is never gone from there: she gives up half a minute after she came", () => {
    const state = createCityState(3, map, 60, null, buildCityTransit(map, 60));
    const stop = map.places.findIndex((place) => place.name === "Moore Bus Stop");
    const resident = state.cast.length;
    const reading = new ActivityReading();
    const row = resident * RESIDENT_INT_STRIDE;
    const comes = 60;
    stageResident(state, resident, { place: stop, tick: comes, nextDecision: comes + TICKS_PER_GAME_DAY, purpose: PURPOSE.busAway });
    claimSpot(state, resident, stop, PURPOSE.busAway);
    settleAway(state, resident);
    applyServiceOut(state, SERVICE.bus, 10, 10 * DECISION_HZ);
    const ends = state.ints[row + RESIDENT_INT.nextDecisionTick]!;
    expect((ends - comes) / DECISION_HZ, "seconds she waits there").toBeLessThanOrEqual(30);
    for (let tick = comes; tick < ends; tick++) {
      readActivity(state, resident, tick / DECISION_HZ, reading);
      expect(reading.hidden, `gone ${tick - comes} ticks after she came`).toBe(false);
    }
  });
});

describe("given the community garden with somebody on every spot of it", () => {
  // mutation: sed -i 's/^  if (destination !== current \&\& takesSpot(purpose) \&\& isFull(state, destination)) return false;//' src/game/ai/civilians/civilian-plan.ts
  it("when one more sets out for it, then she does not go: it is full; when one of them leaves, then she goes, and has that spot", () => {
    const state = createCityState(3, map, 60);
    const garden = map.places.findIndex((place) => place.name === "B3 Community Garden");
    const tick = 2;
    const seatOf = (resident: number): number => state.ints[resident * RESIDENT_INT_STRIDE + RESIDENT_INT.seat]!;
    const grown = Array.from({ length: state.capacity }, (_, resident) => resident).filter((resident) => resident >= state.cast.length && state.ints[resident * RESIDENT_INT_STRIDE + RESIDENT_INT.alive] === 1 && ageOf(state, resident, dayOf(tick, state.startHour)) >= 20);
    const [late, ...others] = grown.slice(0, map.places[garden]!.openAir!.length + 1);
    for (const resident of others) {
      stageResident(state, resident, { place: garden, tick, nextDecision: tick + TICKS_PER_GAME_DAY, purpose: NEED.social });
      expect(claimSpot(state, resident, garden, NEED.social), "a spot for each").toBe(true);
    }
    stageResident(state, late!, { place: state.ints[late! * RESIDENT_INT_STRIDE + RESIDENT_INT.home]!, tick, nextDecision: tick, purpose: NEED.rest });
    expect(new Set(others.map(seatOf)).size, "spots held").toBe(others.length);
    expect(isFull(state, garden), "full").toBe(true);
    expect(planLeg(state, late!, tick, garden, NEED.social, 200), "one more").toBe(false);
    const freed = seatOf(others[0]!);
    releaseSeat(state, others[0]!);
    expect(planLeg(state, late!, tick, garden, NEED.social, 200), "with one spot free").toBe(true);
    expect(seatOf(late!), "her spot").toBe(freed);
  });
});
