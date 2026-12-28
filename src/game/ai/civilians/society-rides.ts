import { ALONE_AGE } from "./civilian-ages.ts";
import { settleBody, workOutNeeds } from "./civilian-body.ts";
import { dayOf } from "./civilian-clock.ts";
import { NO_PLACE, PURPOSE, RESIDENT_FLOAT, RESIDENT_FLOAT_STRIDE, RESIDENT_INT, RESIDENT_INT_STRIDE } from "./civilian-constants.ts";
import { placeNow } from "./civilian-leg.ts";
import { doorTick, onFoot, planLeg } from "./civilian-plan.ts";
import { ageOf, type CityState } from "./civilian-state.ts";
import { SEAT_DRIVER } from "../../vehicle/car-seats.ts";
import { BENCH_SEATS, chooseCar, handyCar, seatsOf, walkMetres } from "./society-cars.ts";
import { joinHands, paceWith } from "./society-children.ts";
import { GROUP_MOST, leaveGroup } from "./society-groups.ts";

/** The driver's seat's neighbour, and the two of the rear bench, the one by the kerb first. */
const FRONT_SEAT = 1;
const BENCH = [3, 2] as const;
/** The seats grown-ups take, in turn: beside the driver, then behind. */
const SEATS_BESIDE = [FRONT_SEAT, ...BENCH] as const;
const NOT_SEATED = -1;

/** How each of a party goes, by their place in it: whose way they go (their own: they lead, or drive), whose car it is (`NO_PLACE`: on foot), their seat in it, and whether two take turns at one of its doors. */
const seating = { lead: new Int8Array(GROUP_MOST), owner: new Int32Array(GROUP_MOST), seat: new Int8Array(GROUP_MOST), turns: new Uint8Array(GROUP_MOST) };
const company = onFoot();

function intAt(state: CityState, resident: number, field: number): number {
  return state.ints[resident * RESIDENT_INT_STRIDE + field]!;
}

/** All `count` go on foot: after the first of them, or each on their own. */
function allOnFoot(count: number, apart: boolean): void {
  seating.owner.fill(NO_PLACE);
  seating.seat.fill(SEAT_DRIVER);
  seating.turns.fill(0);
  for (let at = 0; at < count; at++) seating.lead[at] = apart ? at : 0;
}

/** Whoever of the party's first `count` with no seat yet drives, and the owner of the car, into `seating`; false: nobody can, with the children who need a bench. */
function findDriver(state: CityState, party: Int32Array, count: number, tick: number, from: number, to: number, purpose: number, metres: number, day: number): number {
  let left = 0;
  let small = false;
  for (let at = 0; at < count; at++) {
    if (seating.lead[at] !== NOT_SEATED) continue;
    left++;
    small ||= ageOf(state, party[at]!, day) < ALONE_AGE;
  }
  for (const seats of small ? [BENCH_SEATS] : left > 2 ? [BENCH_SEATS, 2] : [left]) {
    let driver = -1;
    for (let at = 0; at < count; at++) {
      if (seating.lead[at] !== NOT_SEATED) continue;
      const owner = chooseCar(state, party[at]!, from, to, purpose, metres, tick, count === 1 ? 1 : Math.max(2, seats));
      if (owner === NO_PLACE || seating.owner.indexOf(owner) !== -1 || (driver !== -1 && owner !== party[at])) continue;
      if (driver !== -1) seating.owner[driver] = NO_PLACE;
      driver = at;
      seating.owner[at] = owner;
      if (owner === party[at]) break;
    }
    if (driver !== -1) return driver;
  }
  return -1;
}

/** The car of the party's `driver` fills up with whoever has no seat yet: small children on the bench, the driver's partner beside them, the rest as they come. */
function fillCar(state: CityState, party: Int32Array, count: number, driver: number, day: number): void {
  const owner = seating.owner[driver]!;
  const free = [...SEATS_BESIDE].filter((seat) => seat < seatsOf(owner));
  const sit = (at: number, seat: number): void => {
    free.splice(free.indexOf(seat as (typeof SEATS_BESIDE)[number]), 1);
    seating.lead[at] = driver;
    seating.owner[at] = owner;
    seating.seat[at] = seat;
  };
  seating.lead[driver] = driver;
  seating.seat[driver] = SEAT_DRIVER;
  const partner = intAt(state, party[driver]!, RESIDENT_INT.partner);
  for (let at = 0; at < count; at++) {
    if (seating.lead[at] !== NOT_SEATED || ageOf(state, party[at]!, day) >= ALONE_AGE) continue;
    const seat = BENCH.find((behind) => free.includes(behind));
    if (seat !== undefined) sit(at, seat);
  }
  for (let at = 0; at < count; at++) if (seating.lead[at] === NOT_SEATED && party[at] === partner && free.includes(FRONT_SEAT)) sit(at, FRONT_SEAT);
  for (let at = 0; at < count; at++) if (seating.lead[at] === NOT_SEATED && ageOf(state, party[at]!, day) >= ALONE_AGE && free.length > 0) sit(at, free[0]!);
  const taken = (seat: number): boolean => seat < seatsOf(owner) && !free.some((other) => other === seat);
  const turns = taken(2) || (taken(FRONT_SEAT) && taken(3)) ? 1 : 0;
  for (let at = 0; at < count; at++) if (seating.lead[at] === driver) seating.turns[at] = turns;
}

/** The first `count` of `party`, who are at `from`, find seats for all of them in one car or two; false: they do not, and nobody leaves the rest to walk. */
function seatAll(state: CityState, party: Int32Array, count: number, tick: number, from: number, to: number, purpose: number): boolean {
  const metres = walkMetres(state, from, to);
  const day = dayOf(tick, state.startHour);
  seating.lead.fill(NOT_SEATED);
  while (metres >= 0 && seating.lead.subarray(0, count).includes(NOT_SEATED)) {
    const driver = findDriver(state, party, count, tick, from, to, purpose, metres, day);
    if (driver === -1) return false;
    fillCar(state, party, count, driver, day);
  }
  return metres >= 0;
}

/** The first of `party` drives the rest of its first `count` in a car of theirs that stands near, however short the way is; false when none does. */
function seatBehind(state: CityState, party: Int32Array, count: number, tick: number, from: number): boolean {
  const owner = handyCar(state, party[0]!, from, tick, count > 2 ? BENCH_SEATS : 2);
  if (owner === NO_PLACE) return false;
  seating.lead.fill(NOT_SEATED);
  seating.owner[0] = owner;
  fillCar(state, party, count, 0, dayOf(tick, state.startHour));
  return true;
}

/** What each of a party does at the end of the way: for what, and how many ticks they stay. */
export type Errand = { purpose: number; dwell: number };

/**
 * The first `count` of `party`, who are at one place, go to `place` together: by car when there is one for all of them and the way is worth it, one trip in which each gets in at a door of their own and all arrive at once; else on foot
 * side by side at the pace of the slowest; or they race there, each at their own. `errandOf`: what each is there for. The first of a party that `drives` takes the wheel however short the way is. Whoever finds no way is out of the group.
 */
export function travelTogether(state: CityState, party: Int32Array, count: number, tick: number, place: number, errandOf: (resident: number) => Errand, drives = false): void {
  const { purpose } = errandOf(party[0]!);
  const races = purpose === PURPOSE.race;
  const from = placeNow(state, party[0]!, tick);
  allOnFoot(count, races);
  if (drives ? !seatBehind(state, party, count, tick, from) : races || !seatAll(state, party, count, tick, from, place, purpose)) allOnFoot(count, races);
  company.start = tick;
  let slowest = Infinity;
  for (let at = 0; at < count; at++) {
    company.start = Math.max(company.start, doorTick(state, party[at]!, tick));
    slowest = paceWith(state, party[at]!, tick, slowest);
  }
  for (const leads of [true, false]) {
    for (let at = 0; at < count; at++) {
      const lead = seating.lead[at]!;
      if ((lead === at) !== leads) continue;
      const resident = party[at]!;
      company.pace = races || slowest === Infinity ? state.floats[resident * RESIDENT_FLOAT_STRIDE + RESIDENT_FLOAT.pace]! : slowest;
      company.lead = leads ? -1 : party[lead]!;
      company.owner = leads ? seating.owner[at]! : NO_PLACE;
      company.seat = seating.seat[at]!;
      company.turns = seating.turns[at] === 1;
      settleBody(state, resident, tick);
      workOutNeeds(state, resident, tick);
      const errand = errandOf(resident);
      if (planLeg(state, resident, tick, place, errand.purpose, errand.dwell, errand.purpose === PURPOSE.nightOut || errand.purpose === PURPOSE.mealOut, company)) continue;
      leaveGroup(state, resident);
      // Nobody follows one who found no way.
      if (leads) for (let other = 0; other < count; other++) if (seating.lead[other] === at && other > at) seating.lead[other] = other;
    }
  }
  joinHands(state, party, count, tick);
}
