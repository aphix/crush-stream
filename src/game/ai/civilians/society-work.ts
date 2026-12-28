import { noteEvent, strainOf, stressOf } from "./civilian-body.ts";
import { dayOf } from "./civilian-clock.ts";
import { tickAtHour } from "./society-awake.ts";
import { isHeld } from "./society-custody.ts";
import { shiftStartOf } from "./society-hours.ts";
import { FLAG, NEED, NO_PLACE, RESIDENT_INT, RESIDENT_INT_STRIDE, STREAM } from "./civilian-constants.ts";
import { residentDraws } from "./civilian-draws.ts";
import { EVENT_CODE } from "./civilian-names.ts";
import { residentName, type CityState } from "./civilian-state.ts";
import { TRAIT, traitOf } from "./civilian-traits.ts";
import { setWork } from "./society.ts";

/** Someone average has had enough of a job at this much stress; discipline bears more and bad nerves less, by up to this much either way: about one working day in eighty ends so, once in a life. */
const SNAP_STRESS = 0.9;
const SNAP_LEAN = 0.2;
/** The last days' stress has to be up to this much under it too: one bad hour makes nobody quit. */
const SNAP_STRAIN_GAP = 0.15;
/** The share of their shifts the least disciplined stay away from (the average skip an eighth of that, the disciplined none), and how many times that with a hangover. */
const TRUANT_MOST = 0.12;
const HUNGOVER_TRUANT_FACTOR = 4;

function intAt(state: CityState, resident: number, field: number): number {
  return state.ints[resident * RESIDENT_INT_STRIDE + field]!;
}

/** The stress at which `resident` walks out of a job. */
export function snapLimitOf(state: CityState, resident: number): number {
  return SNAP_STRESS + SNAP_LEAN * (traitOf(state, resident, TRAIT.discipline) - traitOf(state, resident, TRAIT.neuroticism));
}

/** Whether `resident`, at work at `tick`, has had enough of it: today, and these last days. */
export function hasHadEnough(state: CityState, resident: number, tick: number): boolean {
  const work = intAt(state, resident, RESIDENT_INT.work);
  if (work === NO_PLACE || work !== intAt(state, resident, RESIDENT_INT.place) || intAt(state, resident, RESIDENT_INT.legPurpose) !== NEED.work) return false;
  const limit = snapLimitOf(state, resident);
  return stressOf(state, resident, tick) >= limit && strainOf(state, resident) >= limit - SNAP_STRAIN_GAP;
}

/** `resident` quits on the spot: out of work as anyone let go is, and those at work there see it. */
export function walkOut(state: CityState, resident: number, tick: number): void {
  const place = intAt(state, resident, RESIDENT_INT.work);
  const name = residentName(state, resident);
  setWork(state, resident, NO_PLACE, 0);
  state.ints[resident * RESIDENT_INT_STRIDE + RESIDENT_INT.flags] |= FLAG.jobless;
  noteEvent(state, resident, EVENT_CODE.walkedOut, place, tick);
  for (let other = 0; other < state.capacity; other++) {
    if (intAt(state, other, RESIDENT_INT.alive) === 0 || intAt(state, other, RESIDENT_INT.work) !== place || intAt(state, other, RESIDENT_INT.place) !== place) continue;
    if (intAt(state, other, RESIDENT_INT.legPurpose) === NEED.work && intAt(state, other, RESIDENT_INT.arriveTick) <= tick) noteEvent(state, other, EVENT_CODE.sawWalkout, name, tick);
  }
}

function isHungover(state: CityState, resident: number, day: number): boolean {
  return intAt(state, resident, RESIDENT_INT.moodEvent) === EVENT_CODE.hungover && dayOf(intAt(state, resident, RESIDENT_INT.moodTick), state.startHour) === day;
}

/** Whether `resident` does not turn up for work on the day of `tick`: one seeded draw a day against their discipline, so the answer is the same all day unless they wake with a hangover. */
export function staysAway(state: CityState, resident: number, tick: number): boolean {
  const day = dayOf(tick, state.startHour);
  const slack = 1 - traitOf(state, resident, TRAIT.discipline);
  const chance = TRUANT_MOST * slack * slack * slack * (isHungover(state, resident, day) ? HUNGOVER_TRUANT_FACTOR : 1);
  return residentDraws(state.seed, resident, STREAM.truant, day)() < chance;
}

/** A line, once a day, for a shift that came due and was let go. */
export function noteStayAway(state: CityState, resident: number, tick: number): void {
  const noted = intAt(state, resident, RESIDENT_INT.moodEvent) === EVENT_CODE.stayedAway && dayOf(intAt(state, resident, RESIDENT_INT.moodTick), state.startHour) === dayOf(tick, state.startHour);
  if (!noted) noteEvent(state, resident, EVENT_CODE.stayedAway, intAt(state, resident, RESIDENT_INT.work), tick);
}

/** The chance, for each shift missed so far, that somebody held by the police is sacked that day, by a middling boss and as a middling hand; soft bosses and good hands bring it near none, hard ones and bad ones to twice this. */
const SACK_A_SHIFT = 0.23;
/** A title this high up counts as much for her as it can. */
const TITLE_TOP = 2;

/** How many shifts of `resident` started from tick `from` until `to`. */
export function shiftsBetween(state: CityState, resident: number, from: number, to: number): number {
  const start = shiftStartOf(state, resident);
  let count = 0;
  for (let day = dayOf(from, state.startHour); day <= dayOf(to, state.startHour); day++) {
    const at = tickAtHour(state, day, start);
    if (at >= from && at < to) count++;
  }
  return count;
}

/** Whether `resident`, held at `tick`, a day's end, was so when her shift of that day started. */
export function hasMissedShift(state: CityState, resident: number, tick: number): boolean {
  return isHeld(state, resident, tick - 1) && tickAtHour(state, dayOf(tick - 1, state.startHour), shiftStartOf(state, resident)) >= intAt(state, resident, RESIDENT_INT.arriveTick);
}

/** Who has the say at `place` over `resident`: the one highest up who is about; -1 when nobody else works there. */
export function bossAt(state: CityState, place: number, resident: number, tick: number): number {
  let boss = -1;
  for (let other = 0; other < state.capacity; other++) {
    if (other === resident || intAt(state, other, RESIDENT_INT.alive) === 0 || intAt(state, other, RESIDENT_INT.work) !== place || isHeld(state, other, tick)) continue;
    if (boss === -1 || intAt(state, other, RESIDENT_INT.jobTitle) > intAt(state, boss, RESIDENT_INT.jobTitle)) boss = other;
  }
  return boss;
}

/** `resident`, held, was not at work on the day that ended at `tick`: her boss may have had enough (`roll`, a unit draw), sooner the more shifts it is, the harder the boss, and the less of a hand she was. */
export function judgeAbsence(state: CityState, resident: number, roll: number, tick: number): void {
  if (!hasMissedShift(state, resident, tick)) return;
  const place = intAt(state, resident, RESIDENT_INT.work);
  const boss = bossAt(state, place, resident, tick);
  const patience = boss === -1 ? 0.5 : (1 + traitOf(state, boss, TRAIT.generosity) - traitOf(state, boss, TRAIT.discipline)) / 2;
  const worth = (traitOf(state, resident, TRAIT.discipline) + Math.min(1, intAt(state, resident, RESIDENT_INT.jobTitle) / TITLE_TOP)) / 2;
  if (roll >= SACK_A_SHIFT * shiftsBetween(state, resident, intAt(state, resident, RESIDENT_INT.arriveTick), tick) * (2 - patience - worth)) return;
  setWork(state, resident, NO_PLACE, 0);
  state.ints[resident * RESIDENT_INT_STRIDE + RESIDENT_INT.flags] |= FLAG.jobless;
  noteEvent(state, resident, EVENT_CODE.sackedAway, place, tick);
  if (boss !== -1) noteEvent(state, boss, EVENT_CODE.letGo, residentName(state, resident), tick);
}
