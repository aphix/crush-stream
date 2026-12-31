import { ADULT_AGE, ALONE_AGE } from "./civilian-ages.ts";
import { dayOf } from "./civilian-clock.ts";
import { PLACE_NAMES } from "./civilian-cast.ts";
import { NO_PLACE, PURPOSE, RESIDENT_INT, RESIDENT_INT_STRIDE, SPECIES, STREAM, TICKS_PER_GAME_HOUR } from "./civilian-constants.ts";
import { residentDraws } from "./civilian-draws.ts";
import { walkTicks } from "./civilian-plan.ts";
import { ageOf, markDirty, type CityState } from "./civilian-state.ts";
import { canPlayAt, isPlayTime, LEAST_PLAY_TICKS, lampsTick } from "./society-catch.ts";
import { bondAt, FRIEND_SLOTS, friendAt } from "./society-friends.ts";
import { GROUP, type Group, joinGroup, leaveGroup } from "./society-groups.ts";
import { canComeOut, soonestAway } from "./society-invitations.ts";
import { goToMeeting } from "./society-outings.ts";

/** Children who go about alone and have the afternoon off ask another of about their age to the park's court, to throw a ball about until the street lamps come on. */

/** On this share of days a child who could, would. */
const ASKS = 0.85;
/** They are no more than this many years apart. */
const SAME_AGE = 3;
/** Whoever has to be somewhere within this many hours is not asked. */
const CLEAR_HOURS = 3;
/** A game's draws are numbered from here on, a resident's evenings from 1, a household's meals from 1 << 16. */
const PLAY_DRAWS = 1 << 17;
/** So many games go on at once: the court is for others too. */
const MOST_GAMES = 3;
/** The best of friends is worth this many game hours of waiting. */
const BEST_FRIEND_HOURS = 2;
const BEST_BOND = 100;

const group: Group = { lead: NO_PLACE, kind: GROUP.catch, meet: NO_PLACE, place: NO_PLACE, tick: 0 };
/** Whoever is asked, and the tick both can be there. */
const asked = { child: NO_PLACE, sets: 0 };

function intAt(state: CityState, resident: number, field: number): number {
  return state.ints[resident * RESIDENT_INT_STRIDE + field]!;
}

function isOfAge(state: CityState, resident: number, day: number): boolean {
  if (intAt(state, resident, RESIDENT_INT.alive) === 0 || intAt(state, resident, RESIDENT_INT.species) !== SPECIES.person) return false;
  const age = ageOf(state, resident, day);
  return age >= ALONE_AGE && age < ADULT_AGE;
}

/** The tick `child` can leave where she is at the soonest: from school when it lets her out. */
function leavesAt(state: CityState, child: number, tick: number): number {
  return intAt(state, child, RESIDENT_INT.legPurpose) === PURPOSE.school ? Math.max(tick + 1, intAt(state, child, RESIDENT_INT.nextDecisionTick)) : soonestAway(state, child, tick);
}

/** Whether a small pupil of `child`'s household is at school still: it goes home with whoever of them is older. */
function bringsHome(state: CityState, child: number, day: number): boolean {
  if (intAt(state, child, RESIDENT_INT.legPurpose) !== PURPOSE.school) return false;
  const home = intAt(state, child, RESIDENT_INT.home);
  for (let other = 0; other < state.capacity; other++) {
    if (intAt(state, other, RESIDENT_INT.home) === home && intAt(state, other, RESIDENT_INT.legPurpose) === PURPOSE.school && intAt(state, other, RESIDENT_INT.alive) === 1 && ageOf(state, other, day) < ALONE_AGE) return true;
  }
  return false;
}

/** How many games children have on, or are on their way to. */
function gamesOn(state: CityState): number {
  let games = 0;
  for (let child = 0; child < state.capacity; child++) if (intAt(state, child, RESIDENT_INT.groupKind) === GROUP.catch && intAt(state, child, RESIDENT_INT.groupLead) === child) games++;
  return games;
}

/** How good a friend of `resident`'s `other` is, 0 to `BEST_BOND`. */
function bondWith(state: CityState, resident: number, other: number): number {
  for (let slot = 0; slot < FRIEND_SLOTS; slot++) if (friendAt(state, resident, slot) === other) return bondAt(state, resident, slot);
  return 0;
}

/** Whoever `resident`, `walk` ticks from `court`, would rather play with than wait for somebody else, into `asked`: a friend before others, and whoever can be there soon. */
function askSomebody(state: CityState, resident: number, court: number, walk: number, tick: number): void {
  const day = dayOf(tick, state.startHour);
  const age = ageOf(state, resident, day);
  const latest = lampsTick(state, tick) - LEAST_PLAY_TICKS;
  asked.child = NO_PLACE;
  let least = Infinity;
  for (let other = 0; other < state.capacity; other++) {
    if (other === resident || !isOfAge(state, other, day) || Math.abs(ageOf(state, other, day) - age) > SAME_AGE || !canComeOut(state, other, tick, CLEAR_HOURS, true) || bringsHome(state, other, day)) continue;
    const walks = walkTicks(state, other, intAt(state, other, RESIDENT_INT.place), court, tick);
    if (walks < 0) continue;
    const sets = Math.max(tick + walk, leavesAt(state, other, tick) + walks);
    const waits = sets - (BEST_FRIEND_HOURS * TICKS_PER_GAME_HOUR * bondWith(state, resident, other)) / BEST_BOND;
    if (sets > latest || waits >= least) continue;
    least = waits;
    asked.child = other;
    asked.sets = sets;
  }
}

/** `resident`, a child with nothing on at `tick`, may ask another to the court for a game of catch, once a day. False: she does something else. */
export function goPlay(state: CityState, resident: number, tick: number): boolean {
  const day = dayOf(tick, state.startHour);
  if (!isPlayTime(state, tick) || !isOfAge(state, resident, day) || dayOf(intAt(state, resident, RESIDENT_INT.groupTick), state.startHour) === day) return false;
  const court = state.index.placeByName.get(PLACE_NAMES.parkCourt);
  if (court === undefined || !canPlayAt(state, court, tick) || !canComeOut(state, resident, tick, CLEAR_HOURS, true) || gamesOn(state) >= MOST_GAMES) return false;
  if (residentDraws(state.seed, resident, STREAM.group, PLAY_DRAWS + day)() >= ASKS) return false;
  const walk = walkTicks(state, resident, intAt(state, resident, RESIDENT_INT.place), court, tick);
  if (walk < 0) return false;
  askSomebody(state, resident, court, walk, tick);
  const { child, sets } = asked;
  if (child === NO_PLACE) return false;
  group.lead = resident;
  group.meet = court;
  group.place = court;
  group.tick = sets;
  joinGroup(state, resident, group);
  if (!goToMeeting(state, resident, tick)) {
    leaveGroup(state, resident);
    return false;
  }
  joinGroup(state, child, group);
  state.ints[child * RESIDENT_INT_STRIDE + RESIDENT_INT.nextDecisionTick] = leavesAt(state, child, tick);
  markDirty(state, child);
  return true;
}
