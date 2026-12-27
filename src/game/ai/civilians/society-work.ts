import { strainOf, stressOf } from "./civilian-body.ts";
import { dayOf } from "./civilian-clock.ts";
import { FLAG, NEED, NO_PLACE, RESIDENT_INT, RESIDENT_INT_STRIDE, STREAM } from "./civilian-constants.ts";
import { residentDraws } from "./civilian-draws.ts";
import { EVENT_CODE } from "./civilian-names.ts";
import { residentName, type CityState } from "./civilian-state.ts";
import { TRAIT, traitOf } from "./civilian-traits.ts";
import { noteEvent } from "./society-day.ts";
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
