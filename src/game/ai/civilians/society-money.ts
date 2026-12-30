import { ADULT_AGE } from "./civilian-ages.ts";
import { noteEvent } from "./civilian-body.ts";
import { dayOf } from "./civilian-clock.ts";
import { FLAG, NO_PLACE, RESIDENT_INT, RESIDENT_INT_STRIDE, RETIRE_AGE, SPECIES, DEPOSIT_RENTS, RENT } from "./civilian-constants.ts";
import { EVENT_CODE } from "./civilian-names.ts";
import { livesOffStory } from "./civilian-roles.ts";
import { ageOf, isHomeless, isKeptForCast, isNamed, markDirty, residentName, type CityState } from "./civilian-state.ts";
import { TRAIT, traitOf } from "./civilian-traits.ts";
import { childrenElsewhere, homeFor, isOnWayHome, moveHome } from "./society-family.ts";
import { FRIEND_SLOTS, friendAt } from "./society-friends.ts";
import { hasMissedShift, staysAway } from "./society-work.ts";

/** Coins for a day at work, and a day's pension. A week of either is more than the `RENT` a home costs a week, by so little that who misses a day or two of it, or has just lost her job, may be behind. */
const WAGE = 2;
const PENSION = 2;
/** What somebody puts by at most: this many rents (whoever has a wage can pay a home), and as many again as this for the most disciplined. The rest is spent. */
const PUT_BY_RENTS = 1;
const PUT_BY_LEAN = 2;
/** A home's rent is due once in so many days; which day is the home's own. */
const RENT_DAYS = 7;
/** So many days after the warning, whoever has no children at home is out. */
const DAYS_ALLOWED = 2;
/** A friend this generous has room for somebody who has lost her home; family has whatever they are like. */
const OPEN_DOOR = 0.6;

function intAt(state: CityState, resident: number, field: number): number {
  return state.ints[resident * RESIDENT_INT_STRIDE + field]!;
}

function setInt(state: CityState, resident: number, field: number, value: number): void {
  const at = resident * RESIDENT_INT_STRIDE + field;
  if (state.ints[at] === value) return;
  state.ints[at] = value;
  markDirty(state, resident);
}

const isPerson = (state: CityState, resident: number): boolean => intAt(state, resident, RESIDENT_INT.alive) === 1 && intAt(state, resident, RESIDENT_INT.species) === SPECIES.person;

/** `resident`'s wage for the day that ended at `tick`, or her pension: into her purse, as far as she is one to put money by. Nothing for a shift she was not at. */
export function payDay(state: CityState, resident: number, age: number, tick: number): void {
  const works = intAt(state, resident, RESIDENT_INT.work) !== NO_PLACE && (intAt(state, resident, RESIDENT_INT.flags) & FLAG.laidOff) === 0;
  const earns = livesOffStory(state, resident) || (works && !hasMissedShift(state, resident, tick) && !staysAway(state, resident, tick - 1));
  const coins = age >= RETIRE_AGE ? PENSION : earns ? WAGE : 0;
  if (coins === 0) return;
  const purse = intAt(state, resident, RESIDENT_INT.purse);
  const most = Math.round(RENT * (PUT_BY_RENTS + PUT_BY_LEAN * traitOf(state, resident, TRAIT.discipline)));
  setInt(state, resident, RESIDENT_INT.purse, Math.max(purse, Math.min(most, purse + coins)));
}

/** `rentMissed` of somebody who has just paid for a room: the first rent day she cannot pay is no miss. */
const PAID_AHEAD = -1;
/** With a job or a pension, one rent put by is enough to get a room. */
const JOB_DEPOSIT = 1;

/** Somebody with no home gets a room again with the money put by for it: little with a job or a pension, more without; one with room for the children who stay with others, if there is any. What she pays covers its first rent day. */
export function findHome(state: CityState, resident: number, pick: number, tick: number): void {
  if (isOnWayHome(state, resident, tick)) return;
  const purse = intAt(state, resident, RESIDENT_INT.purse);
  const day = dayOf(tick, state.startHour);
  const earns = intAt(state, resident, RESIDENT_INT.work) !== NO_PLACE || livesOffStory(state, resident) || ageOf(state, resident, day) >= RETIRE_AGE;
  const asked = Math.round(RENT * (earns ? JOB_DEPOSIT : DEPOSIT_RENTS));
  if (purse < asked) return;
  let home = NO_PLACE;
  for (let people = 1 + childrenElsewhere(state, resident, day); people > 0 && home === NO_PLACE; people--) home = homeFor(state, people, pick);
  if (home === NO_PLACE) return;
  setInt(state, resident, RESIDENT_INT.purse, purse - asked);
  moveHome(state, resident, home, tick);
  setInt(state, resident, RESIDENT_INT.rentMissed, PAID_AHEAD);
  noteEvent(state, resident, EVENT_CODE.foundHome, home, tick);
}

/** The grown-ups of the home the rent is being asked of; the array is used again for the next. */
const PAYERS: number[] = [];

/** The rent of every home whose day `day` is, or that is behind with it: out of what its grown-ups have put by, the one with most first. The first day without it is a warning; after `DAYS_ALLOWED` more they lose the home. Nobody puts children out: a household with any owes, and stays. */
export function collectRents(state: CityState, day: number, tick: number): void {
  for (let home = 0; home < state.index.placeCount; home++) {
    if (state.occupants[home] === 0 || isKeptForCast(state, home) || home === state.index.shelter) continue;
    PAYERS.length = 0;
    let children = 0;
    let put = 0;
    let due = home % RENT_DAYS === day % RENT_DAYS;
    for (let resident = 0; resident < state.capacity; resident++) {
      if (isNamed(state, resident)) continue;
      if (!isPerson(state, resident) || intAt(state, resident, RESIDENT_INT.home) !== home) continue;
      if (ageOf(state, resident, day) < ADULT_AGE) children++;
      else {
        PAYERS.push(resident);
        due ||= intAt(state, resident, RESIDENT_INT.rentMissed) > 0;
        put += Math.max(0, intAt(state, resident, RESIDENT_INT.purse));
      }
    }
    if (!due || PAYERS.length === 0) continue;
    if (put >= RENT) payRent(state);
    else missRent(state, children > 0, day, tick);
  }
}

function payRent(state: CityState): void {
  for (let coin = 0; coin < RENT; coin++) {
    let richest = PAYERS[0]!;
    for (const payer of PAYERS) if (intAt(state, payer, RESIDENT_INT.purse) > intAt(state, richest, RESIDENT_INT.purse)) richest = payer;
    setInt(state, richest, RESIDENT_INT.purse, intAt(state, richest, RESIDENT_INT.purse) - 1);
  }
  for (const payer of PAYERS) setInt(state, payer, RESIDENT_INT.rentMissed, 0);
}

function missRent(state: CityState, hasChildren: boolean, day: number, tick: number): void {
  for (const payer of PAYERS) {
    const missed = intAt(state, payer, RESIDENT_INT.rentMissed) + 1;
    setInt(state, payer, RESIDENT_INT.rentMissed, missed);
    if (missed > DAYS_ALLOWED && !hasChildren && state.index.shelter !== NO_PLACE) loseHome(state, payer, day, tick);
    else if (missed === 1) noteEvent(state, payer, EVENT_CODE.rentWarning, intAt(state, payer, RESIDENT_INT.home), tick);
  }
}

/** `resident` is out of her home: family or a friend with room takes her in, else she has nothing but the shelter's roof. */
function loseHome(state: CityState, resident: number, day: number, tick: number): void {
  if (isOnWayHome(state, resident, tick)) return;
  const old = intAt(state, resident, RESIDENT_INT.home);
  const host = hostFor(state, resident, day);
  if (host === -1) {
    moveHome(state, resident, state.index.shelter, tick);
    noteEvent(state, resident, EVENT_CODE.lostHome, old, tick);
    return;
  }
  moveHome(state, resident, intAt(state, host, RESIDENT_INT.home), tick);
  noteEvent(state, resident, EVENT_CODE.takenIn, residentName(state, host), tick);
  noteEvent(state, host, EVENT_CODE.tookIn, residentName(state, resident), tick);
}

/** Who takes `resident` in: her partner, a parent, a grown child, then the friends she has, the best first; -1: nobody with room who has the rent. */
function hostFor(state: CityState, resident: number, day: number): number {
  const home = intAt(state, resident, RESIDENT_INT.home);
  const hasRoom = (host: number): boolean => {
    if (host < 0 || host === resident || !isPerson(state, host) || ageOf(state, host, day) < ADULT_AGE || isHomeless(state, host) || (intAt(state, host, RESIDENT_INT.flags) & FLAG.custody) !== 0) return false;
    const place = intAt(state, host, RESIDENT_INT.home);
    return place !== home && !isKeptForCast(state, place) && intAt(state, host, RESIDENT_INT.rentMissed) <= 0 && state.occupants[place]! < state.index.homeRoom[place]!;
  };
  for (const kin of [intAt(state, resident, RESIDENT_INT.partner), intAt(state, resident, RESIDENT_INT.parent)]) if (hasRoom(kin)) return kin;
  for (let child = 0; child < state.capacity; child++) if (!isNamed(state, child) && intAt(state, child, RESIDENT_INT.parent) === resident && hasRoom(child)) return child;
  for (let slot = 0; slot < FRIEND_SLOTS; slot++) {
    const friend = friendAt(state, resident, slot);
    if (hasRoom(friend) && traitOf(state, friend, TRAIT.generosity) >= OPEN_DOOR) return friend;
  }
  return -1;
}
