import { hypot2 } from "../../kernel/physics-core.js";
import { drunkOf } from "./civilian-body.ts";
import { NO_PLACE, PURPOSE, RESIDENT_INT, RESIDENT_INT_STRIDE, SHARED_DRIVE_METRES, TICKS_PER_GAME_MINUTE } from "./civilian-constants.ts";
import { markDirty, type CityState } from "./civilian-state.ts";
import { handyCar, mayDrive, seatsOf } from "./society-cars.ts";
import { gatherMembers, GROUP, GROUP_MOST, joinGroup, leaveGroup, type Group } from "./society-groups.ts";
import { isFreePerson } from "./society-reactions.ts";
import { travelTogether, type Errand } from "./society-rides.ts";

/** Once home they sit down this long before they think of anything else. */
export const HOMEWARD: Errand = { purpose: PURPOSE.homeward, dwell: 20 * TICKS_PER_GAME_MINUTE };
/** The others see her to her door (ticks), and drive on this many ticks after she is there: whoever only rides decides after the driver. */
const SEE_HOME: Errand = { purpose: PURPOSE.lift, dwell: 6 };
const FOLLOW_TICKS = 4;
/** Somebody this drunk is taken home however near it is. */
const DRUNK = 0.35;

const aboard = new Int32Array(GROUP_MOST);
const members = new Int32Array(GROUP_MOST);
const group: Group = { lead: NO_PLACE, kind: GROUP.lift, meet: NO_PLACE, place: NO_PLACE, tick: 0 };

function intAt(state: CityState, resident: number, field: number): number {
  return state.ints[resident * RESIDENT_INT_STRIDE + field]!;
}

function metresBetween(state: CityState, one: number, two: number): number {
  const { placeX, placeZ } = state.index;
  return hypot2(placeX[two]! - placeX[one]!, placeZ[two]! - placeZ[one]!);
}

/** Of the first `count` of `present` at `from`, the one who can drive the rest home: sober, with a car of the household's near, her own first; -1 for nobody. */
function whoDrives(state: CityState, present: Int32Array, count: number, from: number, tick: number): number {
  let driver = -1;
  for (let at = 0; at < count; at++) {
    if (!mayDrive(state, present[at]!, tick)) continue;
    const owner = handyCar(state, present[at]!, from, tick, 2);
    if (owner === present[at]) return at;
    if (owner !== NO_PLACE && driver === -1) driver = at;
  }
  return driver;
}

/** How much `resident` at `from` is in want of a lift: 0 not at all, more the drunker she is and the farther her home. */
function wantOf(state: CityState, resident: number, from: number, tick: number): number {
  const metres = metresBetween(state, from, intAt(state, resident, RESIDENT_INT.home));
  const drunk = drunkOf(state, resident, tick);
  return drunk >= DRUNK || metres >= SHARED_DRIVE_METRES ? 1 + drunk + metres / 1000 : 0;
}

/**
 * The first `count` of `present`, friends whose evening is over, part: one of them who came by car and is sober takes her own household and as many of the others as fit, the drunkest and those with the farthest to go first. They
 * go at once; whoever is left stands first in `present`: how many.
 */
export function offerLift(state: CityState, present: Int32Array, count: number, tick: number): number {
  const from = intAt(state, present[0]!, RESIDENT_INT.place);
  const wheel = whoDrives(state, present, count, from, tick);
  if (wheel === -1) return count;
  const driver = present[wheel]!;
  const home = intAt(state, driver, RESIDENT_INT.home);
  const seats = Math.min(GROUP_MOST, seatsOf(handyCar(state, driver, from, tick, 2)));
  let taken = 0;
  aboard[taken++] = driver;
  for (let at = 0; at < count; at++) {
    if (at === wheel || intAt(state, present[at]!, RESIDENT_INT.home) !== home) continue;
    // Her own household does not walk beside its car.
    if (taken === seats) return count;
    aboard[taken++] = present[at]!;
  }
  const own = taken;
  while (taken < seats) {
    let next = NO_PLACE;
    let most = 0;
    for (let at = 0; at < count; at++) {
      const want = aboard.indexOf(present[at]!) >= 0 && aboard.indexOf(present[at]!) < taken ? 0 : wantOf(state, present[at]!, from, tick);
      if (want <= most) continue;
      most = want;
      next = present[at]!;
    }
    if (next === NO_PLACE) break;
    aboard[taken++] = next;
  }
  if (taken === own) return count;
  group.lead = driver;
  group.meet = from;
  group.place = from;
  group.tick = tick;
  for (let at = 0; at < taken; at++) joinGroup(state, aboard[at]!, group);
  let left = 0;
  for (let at = 0; at < count; at++) if (intAt(state, present[at]!, RESIDENT_INT.groupKind) !== GROUP.lift) present[left++] = present[at]!;
  driveOn(state, driver, tick);
  return left;
}

/** Whoever is in the car `lead` drives and at `place` with her now into `aboard`, `lead` first, but for those who are home: how many. */
function gatherAboard(state: CityState, lead: number, place: number, tick: number): number {
  const known = gatherMembers(state, lead, members);
  let count = 0;
  for (let at = 0; at < known; at++) {
    const resident = members[at]!;
    const there = isFreePerson(state, resident) && intAt(state, resident, RESIDENT_INT.place) === place && intAt(state, resident, RESIDENT_INT.arriveTick) <= tick;
    if (resident === lead || (there && intAt(state, resident, RESIDENT_INT.home) !== place)) aboard[count++] = resident;
    else leaveGroup(state, resident);
  }
  return count;
}

/** `resident`, on a round of lifts, at the end of a stay at `tick`: whoever drives goes on to the nearest home of those still with her, her own last; false, and the round is over for her, when she is home or it is not hers to say. */
export function driveOn(state: CityState, resident: number, tick: number): boolean {
  const place = intAt(state, resident, RESIDENT_INT.place);
  const home = intAt(state, resident, RESIDENT_INT.home);
  if (intAt(state, resident, RESIDENT_INT.groupLead) !== resident) {
    leaveGroup(state, resident);
    return false;
  }
  const count = gatherAboard(state, resident, place, tick);
  let next = home;
  let nearest = Infinity;
  for (let at = 1; at < count; at++) {
    const theirs = intAt(state, aboard[at]!, RESIDENT_INT.home);
    const metres = theirs === home ? Infinity : metresBetween(state, place, theirs);
    if (metres >= nearest) continue;
    nearest = metres;
    next = theirs;
  }
  if (next === place) {
    leaveGroup(state, resident);
    return false;
  }
  for (let at = 0; at < count; at++) state.ints[aboard[at]! * RESIDENT_INT_STRIDE + RESIDENT_INT.groupPlace] = next;
  travelTogether(state, aboard, count, tick, next, (rider) => (intAt(state, rider, RESIDENT_INT.home) === next ? HOMEWARD : SEE_HOME), true);
  const decides = intAt(state, resident, RESIDENT_INT.nextDecisionTick);
  for (let at = 1; at < count; at++) {
    if (intAt(state, aboard[at]!, RESIDENT_INT.home) !== next) state.ints[aboard[at]! * RESIDENT_INT_STRIDE + RESIDENT_INT.nextDecisionTick] = decides + FOLLOW_TICKS + at;
    markDirty(state, aboard[at]!);
  }
  return true;
}
