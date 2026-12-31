import { ADULT_AGE } from "./civilian-ages.ts";
import { noteMoment } from "./civilian-body.ts";
import { dayOf } from "./civilian-clock.ts";
import { EVENT_CODE } from "./civilian-names.ts";
import { NEED, NO_PLACE, PURPOSE, RESIDENT_INT, RESIDENT_INT_STRIDE, TICKS_PER_GAME_HOUR, TICKS_PER_GAME_MINUTE } from "./civilian-constants.ts";
import { sendResidentTo, STAY_SPOT, stayPut, walkTicks } from "./civilian-plan.ts";
import { ageOf, markDirty, residentName, type CityState } from "./civilian-state.ts";
import { isAsleep } from "./society-awake.ts";
import { lampsTick, STAYS_LATE_TICKS } from "./society-catch.ts";
import { hasTimeBeforeShift, mindsChildren } from "./society-children.ts";
import { isFuneralDay } from "./society-funerals.ts";
import { GROUP, type Group, isKeptAway, joinGroup, leaveGroup } from "./society-groups.ts";
import { isFreePerson } from "./society-reactions.ts";
import { travelTogether } from "./society-rides.ts";

/** Children still out playing once the street lamps are on: a grown-up of the household walks over, tells them off where they play, and takes them home. */

/** Whether they are missed is asked this often, till so long after the lamps came on: later they are left to come home by themselves. Nobody goes who is needed at work within so many hours or would walk longer than the most. */
const MISSED_EVERY_TICKS = 10 * TICKS_PER_GAME_MINUTE;
const MISSED_FOR_TICKS = TICKS_PER_GAME_HOUR;
const CLEAR_HOURS = 4;
const FARTHEST_TICKS = 2.5 * TICKS_PER_GAME_HOUR;
/** They play on this long past the time somebody should be there for them, since she may be held up on the way; once there she ends it at once. */
const LOOKED_FOR_TICKS = 30 * TICKS_PER_GAME_MINUTE;
/** The throw is finished and the two walk in before the grown-up starts on her way over to them; being told off takes this long, the walk from the court's gate with it. */
const WALK_IN_TICKS = 8;
const TOLD_OFF_TICKS = 44;
/** From her coming to when they are all on their way. */
const DONE_TICKS = WALK_IN_TICKS + TOLD_OFF_TICKS + 3;
/** At home again they stay in for this long. */
const IN_FOR_TICKS = 2 * TICKS_PER_GAME_HOUR;

const group: Group = { lead: NO_PLACE, kind: GROUP.fetched, meet: NO_PLACE, place: NO_PLACE, tick: 0 };
/** The grown-up and, after her, her children, as `gather` finds them: no household has more. */
const family = new Int32Array(8);

function intAt(state: CityState, resident: number, field: number): number {
  return state.ints[resident * RESIDENT_INT_STRIDE + field]!;
}

function setInt(state: CityState, resident: number, field: number, value: number): void {
  state.ints[resident * RESIDENT_INT_STRIDE + field] = value;
}

/** `resident` decides what to do at tick `at`. */
function decidesAt(state: CityState, resident: number, at: number): void {
  setInt(state, resident, RESIDENT_INT.nextDecisionTick, at);
  markDirty(state, resident);
}

/** Whether `person`, a grown-up, stays somewhere at `tick`, at home or in a bar, with nothing that keeps her there. */
function canGo(state: CityState, person: number, tick: number): boolean {
  if (!isFreePerson(state, person) || isKeptAway(state, person) || ageOf(state, person, dayOf(tick, state.startHour)) < ADULT_AGE || intAt(state, person, RESIDENT_INT.arriveTick) > tick) return false;
  const purpose = intAt(state, person, RESIDENT_INT.legPurpose);
  if (purpose === NEED.work || purpose === PURPOSE.busAway || intAt(state, person, RESIDENT_INT.groupLead) !== NO_PLACE || intAt(state, person, RESIDENT_INT.charge) !== NO_PLACE) return false;
  return hasTimeBeforeShift(state, person, tick, CLEAR_HOURS) && !isAsleep(state, person, tick) && !isFuneralDay(state, person, tick) && !mindsChildren(state, person, tick);
}

/** The last tick for a grown-up to come for children out playing on the day of `tick`: told off, they are gone when even the latest go by themselves. */
function lastComing(state: CityState, tick: number): number {
  return lampsTick(state, tick) + STAYS_LATE_TICKS - DONE_TICKS;
}

/** Sends whoever of `child`'s household can be at `court` first for it: the tick she is there, Infinity when nobody comes. */
function sendFor(state: CityState, child: number, court: number, tick: number): number {
  const home = intAt(state, child, RESIDENT_INT.home);
  let grownUp = NO_PLACE;
  let least = Math.min(FARTHEST_TICKS, lastComing(state, tick) - tick);
  const lamps = lampsTick(state, tick);
  for (let other = 0; other < state.capacity; other++) {
    if (intAt(state, other, RESIDENT_INT.home) !== home || !canGo(state, other, tick)) continue;
    const walk = walkTicks(state, other, intAt(state, other, RESIDENT_INT.place), court, tick);
    // She need not go yet if she would be there before the lamps.
    if (walk < 0 || walk > least || tick + walk <= lamps) continue;
    least = walk;
    grownUp = other;
  }
  if (grownUp === NO_PLACE || !sendResidentTo(state, grownUp, tick, court, PURPOSE.fetchChild, 1)) return Infinity;
  return intAt(state, grownUp, RESIDENT_INT.arriveTick);
}

/** The tick somebody is at `court` for `child` or `other`, who play together: whoever is on her way already, else whoever can go now, Infinity for nobody. */
function comesFor(state: CityState, child: number, other: number, court: number, tick: number): number {
  let onWay = childAt(state, child, court, PURPOSE.fetchChild);
  if (onWay === NO_PLACE) onWay = childAt(state, other, court, PURPOSE.fetchChild);
  if (onWay !== NO_PLACE) return intAt(state, onWay, RESIDENT_INT.arriveTick);
  const first = sendFor(state, child, court, tick);
  return first === Infinity ? sendFor(state, other, court, tick) : first;
}

/** Every so often, for each game that goes on past the street lamps: somebody who can sets out in time to be there once they are on, and it goes on till she is there. Whoever nobody comes for plays on till she has had enough (`playTicks`). */
export function missChildren(state: CityState, tick: number): void {
  const lamps = lampsTick(state, tick);
  const since = tick - lamps;
  if (since < -FARTHEST_TICKS || since > MISSED_FOR_TICKS || since % MISSED_EVERY_TICKS !== 0) return;
  for (let lead = 0; lead < state.capacity; lead++) {
    if (intAt(state, lead, RESIDENT_INT.alive) === 0 || intAt(state, lead, RESIDENT_INT.legPurpose) !== PURPOSE.playCatch || intAt(state, lead, RESIDENT_INT.groupLead) !== lead) continue;
    const other = intAt(state, lead, RESIDENT_INT.companion);
    if (other === NO_PLACE || intAt(state, other, RESIDENT_INT.legPurpose) !== PURPOSE.playCatch) continue;
    // They are home by the lamps, or walking in to go home already.
    if (intAt(state, lead, RESIDENT_INT.nextDecisionTick) <= Math.max(lamps, tick + WALK_IN_TICKS)) continue;
    const court = intAt(state, lead, RESIDENT_INT.place);
    const comes = comesFor(state, lead, other, court, tick);
    if (comes === Infinity) continue;
    const until = Math.min(comes + LOOKED_FOR_TICKS, lastComing(state, tick));
    decidesAt(state, lead, until);
    decidesAt(state, other, until);
  }
}

/** Whoever played with somebody who has run off, or was knocked down or taken away, walks in and is done: there is nobody to throw to. */
export function stopLoneGames(state: CityState, tick: number): void {
  for (let resident = 0; resident < state.capacity; resident++) {
    if (intAt(state, resident, RESIDENT_INT.legPurpose) !== PURPOSE.playCatch || intAt(state, resident, RESIDENT_INT.alive) === 0 || intAt(state, resident, RESIDENT_INT.nextDecisionTick) <= tick + WALK_IN_TICKS) continue;
    const other = intAt(state, resident, RESIDENT_INT.companion);
    if (other !== NO_PLACE && intAt(state, other, RESIDENT_INT.legPurpose) === PURPOSE.playCatch && intAt(state, other, RESIDENT_INT.alive) === 1) continue;
    leaveGroup(state, resident);
    decidesAt(state, resident, tick + WALK_IN_TICKS);
  }
}

/** Whoever of `resident`'s household is at `place`, or on the way there, for `purpose`, `NO_PLACE` for nobody. */
function childAt(state: CityState, resident: number, place: number, purpose: number): number {
  const home = intAt(state, resident, RESIDENT_INT.home);
  for (let other = 0; other < state.capacity; other++) {
    if (intAt(state, other, RESIDENT_INT.home) === home && intAt(state, other, RESIDENT_INT.place) === place && intAt(state, other, RESIDENT_INT.legPurpose) === purpose && intAt(state, other, RESIDENT_INT.alive) === 1) return other;
  }
  return NO_PLACE;
}

/** The grown-up who has come to `place` for `child`, `NO_PLACE` for none. */
function fetcherOf(state: CityState, child: number, place: number, tick: number): number {
  const grownUp = childAt(state, child, place, PURPOSE.fetchChild);
  return grownUp !== NO_PLACE && intAt(state, grownUp, RESIDENT_INT.arriveTick) <= tick ? grownUp : NO_PLACE;
}

/** `grownUp` and every child of her household who is at `place` for `purpose`, into `family`: how many there are, 1 for no child. */
function gather(state: CityState, grownUp: number, place: number, purpose: number): number {
  const home = intAt(state, grownUp, RESIDENT_INT.home);
  let count = 1;
  family[0] = grownUp;
  for (let child = 0; child < state.capacity && count < family.length; child++) {
    if (intAt(state, child, RESIDENT_INT.home) === home && intAt(state, child, RESIDENT_INT.place) === place && intAt(state, child, RESIDENT_INT.legPurpose) === purpose && intAt(state, child, RESIDENT_INT.alive) === 1) family[count++] = child;
  }
  return count;
}

/** Whether `child` played with a brother or a sister, who stays to be told off while she is sent on ahead. */
function isSentAhead(state: CityState, child: number): boolean {
  const other = intAt(state, child, RESIDENT_INT.companion);
  return other !== NO_PLACE && other < child && intAt(state, other, RESIDENT_INT.home) === intAt(state, child, RESIDENT_INT.home);
}

/** The games the `count` - 1 children of `family` play at `place` are over: they walk in, whoever they played with goes home, and the grown-up, who has just come, waits for that where she came in. */
function endGames(state: CityState, count: number, place: number, tick: number): void {
  const grownUp = family[0]!;
  group.lead = grownUp;
  group.meet = place;
  group.place = place;
  group.tick = tick;
  for (let at = 1; at < count; at++) {
    const other = intAt(state, family[at]!, RESIDENT_INT.companion);
    if (other === NO_PLACE || intAt(state, other, RESIDENT_INT.legPurpose) !== PURPOSE.playCatch) continue;
    leaveGroup(state, other);
    decidesAt(state, other, tick + WALK_IN_TICKS);
  }
  decidesAt(state, grownUp, tick + WALK_IN_TICKS + 1);
  joinGroup(state, grownUp, group);
  for (let at = 1; at < count; at++) {
    if (isSentAhead(state, family[at]!)) continue;
    leaveGroup(state, family[at]!);
    joinGroup(state, family[at]!, group);
    decidesAt(state, family[at]!, tick + WALK_IN_TICKS);
  }
}

/** The grown-up of `family` goes over to her `count` - 1 children, who wait for it, stands before one of them, on the spot whoever it played with has left, and tells them off. */
function tellOff(state: CityState, count: number, place: number, tick: number): void {
  const grownUp = family[0]!;
  for (let at = 1; at < count; at++) {
    noteMoment(state, grownUp, EVENT_CODE.toldOffChild, residentName(state, family[at]!), tick);
    noteMoment(state, family[at]!, EVENT_CODE.gotToldOff, residentName(state, grownUp), tick);
    decidesAt(state, family[at]!, tick + TOLD_OFF_TICKS + 2);
    // Not the friend who has just left any more: she takes his place.
    setInt(state, family[at]!, RESIDENT_INT.companion, NO_PLACE);
  }
  stayPut(state, grownUp, tick, place, TOLD_OFF_TICKS, PURPOSE.tellOff, STAY_SPOT.table);
}

/** The `count` of `family` go home together and stay in. */
function takeHome(state: CityState, count: number, tick: number): void {
  for (let at = 0; at < count; at++) leaveGroup(state, family[at]!);
  travelTogether(state, family, count, tick, intAt(state, family[0]!, RESIDENT_INT.home), () => ({ purpose: NEED.rest, dwell: IN_FOR_TICKS }));
}

/** What `resident` does now because children were out after dark: a grown-up who has come to fetch one, or a child who is fetched. False: nothing of it is hers, and she decides for herself. */
export function keepLamps(state: CityState, resident: number, tick: number, current: number): boolean {
  const purpose = intAt(state, resident, RESIDENT_INT.legPurpose);
  if (purpose === PURPOSE.fetchChild) {
    const playing = gather(state, resident, current, PURPOSE.playCatch);
    if (playing > 1) {
      endGames(state, playing, current, tick);
      return true;
    }
    const waiting = gather(state, resident, current, PURPOSE.toldOff);
    if (waiting > 1) {
      tellOff(state, waiting, current, tick);
      return true;
    }
  } else if (purpose === PURPOSE.playCatch && intAt(state, resident, RESIDENT_INT.groupKind) === GROUP.fetched && fetcherOf(state, resident, current, tick) !== NO_PLACE) {
    stayPut(state, resident, tick, current, TOLD_OFF_TICKS, PURPOSE.toldOff);
    return true;
  } else if (purpose === PURPOSE.tellOff) {
    const waiting = gather(state, resident, current, PURPOSE.toldOff);
    if (waiting > 1) {
      takeHome(state, waiting, tick);
      return true;
    }
  }
  if (intAt(state, resident, RESIDENT_INT.groupKind) === GROUP.fetched) leaveGroup(state, resident);
  return false;
}
