import { shiftStartOf } from "./society-hours.ts";
import { ADULT_AGE } from "./civilian-ages.ts";
import { noteEvent } from "./civilian-body.ts";
import { dayOf } from "./civilian-clock.ts";
import { CRIME_KIND, FIGHT_WANTED_TICKS, FLAG, HISTORY_FIELD, HISTORY_FIELDS, JAIL_TICKS, LOG_LINES, NEVER_TICK, NO_CELL, NO_PLACE, PURPOSE, RESIDENT_INT, RESIDENT_INT_STRIDE, STREAM, TICKS_PER_GAME_DAY } from "./civilian-constants.ts";
import { residentDraws } from "./civilian-draws.ts";
import { EVENT_CODE } from "./civilian-names.ts";
import { ageOf, isNamed, markDirty, residentName, type CityState } from "./civilian-state.ts";
import { tickAtHour } from "./society-awake.ts";
import { adopt, foster, grownUpAt, hasHousemates, isNeededAtHome, isOnWayHome, moveHome } from "./society-family.ts";
import { setWork } from "./society.ts";

/** Days in a cell for what somebody did, the first time; 0: `JAIL_TICKS`, some hours. Each time held before adds as much again, and a day at least. Nobody is held for longer than the most. */
const HOLD_DAYS: Readonly<Record<keyof typeof CRIME_KIND, number>> = { none: 0, theft: 0, gambling: 0, breakIn: 1, mugging: 3 };
/** The same by `CRIME_KIND`'s codes. */
const HOLD_DAYS_OF = (Object.keys(CRIME_KIND) as (keyof typeof CRIME_KIND)[]).map((kind) => HOLD_DAYS[kind]);
/** What somebody is arrested for, in words after "for": what she did, and where that was no crime, that she ran. */
const CRIME_WORDS: Readonly<Record<keyof typeof CRIME_KIND, string>> = { none: "running from the police", theft: "stealing from a shop", gambling: "illegal gambling", breakIn: "breaking into a car", mugging: "a mugging" };
/** The same by `CRIME_KIND`'s codes, then the two that are none. */
const OFFENCES: readonly string[] = [...(Object.keys(CRIME_KIND) as (keyof typeof CRIME_KIND)[]).map((kind) => CRIME_WORDS[kind]), "a fight in the street", "a fight with the police"];
const FIGHT = Object.keys(CRIME_KIND).length;
const HOLD_DAYS_MOST = 7;
/** Running from the police, or fighting them, just before. */
const RAN_DAYS = 1;
/** Whoever is held for a day or more is let out at this hour of the morning. */
const RELEASE_HOUR = 9;
/** The time she is held for that sends her to the regional jail, and the days she is there, from the least to so many more; one in so many stays as long again. */
const AWAY_HOLDS = 4;
const AWAY_DAYS = 14;
const AWAY_DAYS_MORE = 14;
const STAYS_ON = 0.25;
/** Those let out on one morning go one after another, by their cells, this far apart (ticks): five metres on the way to the door. */
const RELEASE_GAP_TICKS = 10;

function intAt(state: CityState, resident: number, field: number): number {
  return state.ints[resident * RESIDENT_INT_STRIDE + field]!;
}

/** Whether `resident` is in the regional jail, out of the city. */
export function isAway(state: CityState, resident: number): boolean {
  return (intAt(state, resident, RESIDENT_INT.flags) & FLAG.custody) !== 0 && intAt(state, resident, RESIDENT_INT.legPurpose) === PURPOSE.sentAway;
}

/** Whether `resident` is held at the police station at `tick`: from her arrest until she is let out, or taken to hospital. The one place that says so. While a patrol car takes her there she is held already and not there yet (`OpenWorldLaw.riderOf`). */
export function isHeld(state: CityState, resident: number, tick: number): boolean {
  if (intAt(state, resident, RESIDENT_INT.alive) === 0 || (intAt(state, resident, RESIDENT_INT.flags) & (FLAG.custody | FLAG.hurt)) !== FLAG.custody || isAway(state, resident)) return false;
  return tick >= intAt(state, resident, RESIDENT_INT.arriveTick) && tick < intAt(state, resident, RESIDENT_INT.nextDecisionTick);
}

/** The cell `resident` is in at `tick`, from 0; -1 when she is not held. Hers from her arrest until she is let out, whoever comes and goes; one to a cell, so with more held than the station has cells the number runs on past them. */
export function cellOf(state: CityState, resident: number, tick: number): number {
  return isHeld(state, resident, tick) ? intAt(state, resident, RESIDENT_INT.cell) : NO_CELL;
}

/** The lowest cell nobody is in at `tick`. */
export function freeCell(state: CityState, tick: number): number {
  for (let cell = 0; ; cell++) {
    let taken = false;
    for (let other = 0; other < state.capacity && !taken; other++) taken = cellOf(state, other, tick) === cell;
    if (!taken) return cell;
  }
}

/** Whether `resident`'s log has a line of `code` from tick `since` on. */
export function hasLogged(state: CityState, resident: number, code: number, since: number): boolean {
  const history = resident * RESIDENT_INT_STRIDE + RESIDENT_INT.history;
  for (let line = 0; line < LOG_LINES; line++) {
    const at = history + line * HISTORY_FIELDS;
    if (state.ints[at + HISTORY_FIELD.code] === code && state.ints[at + HISTORY_FIELD.tick]! >= since) return true;
  }
  return false;
}

/** What the police have on `resident` until her arrest is through, for `offenceText`. */
export function offenceOf(state: CityState, resident: number): number {
  const kind = intAt(state, resident, RESIDENT_INT.crimeKind);
  if (kind !== CRIME_KIND.none) return kind;
  if (intAt(state, resident, RESIDENT_INT.fightTick) !== NEVER_TICK) return FIGHT;
  return hasLogged(state, resident, EVENT_CODE.foughtPolice, 0) ? FIGHT + 1 : CRIME_KIND.none;
}

/** Offence `offence` (`offenceOf`) in words; a guest's life logs are a peer's word, so a number that is none too. */
export function offenceText(offence: number): string {
  return OFFENCES[offence] ?? OFFENCES[CRIME_KIND.none]!;
}

/** How long (ticks) `resident`, taken in at tick `struck` for a crime of `kind` (`CRIME_KIND`; none: a fight, or running), is held: by what she did and how often she was held before. A named resident for some hours only, and so is whoever has small children nobody else can take. */
export function holdTicks(state: CityState, resident: number, kind: number, struck: number): number {
  if ((intAt(state, resident, RESIDENT_INT.flags) & FLAG.cast) !== 0) return JAIL_TICKS;
  const first = HOLD_DAYS_OF[kind]!;
  const before = intAt(state, resident, RESIDENT_INT.holds);
  const ran = [EVENT_CODE.ranFromPolice, EVENT_CODE.foughtPolice].some((code) => hasLogged(state, resident, code, struck - FIGHT_WANTED_TICKS));
  // Whoever is sent away after it waits a night for the bus.
  const days = before + 1 >= AWAY_HOLDS ? 1 : Math.min(HOLD_DAYS_MOST, first + before * Math.max(1, first) + (ran ? RAN_DAYS : 0));
  const day = dayOf(struck, state.startHour);
  if (days === 0 || (isNeededAtHome(state, resident, day) && foster(state, intAt(state, resident, RESIDENT_INT.home), day, resident) === -1)) return JAIL_TICKS;
  return tickAtHour(state, day + days, RELEASE_HOUR) - struck;
}

/** The tick `resident`, taken in to `cell` at tick `struck` for `ticks`, is let out: a hold that ends in the morning, in her turn. */
export function letOutAt(struck: number, ticks: number, cell: number): number {
  return struck + ticks + (ticks > JAIL_TICKS ? cell * RELEASE_GAP_TICKS : 0);
}

/** The children `resident`, just taken in, would leave alone for a day or longer go to the nearest household that has room; whose they are does not change. */
export function leaveChildren(state: CityState, resident: number, struck: number): void {
  const day = dayOf(struck, state.startHour);
  const home = intAt(state, resident, RESIDENT_INT.home);
  if (intAt(state, resident, RESIDENT_INT.nextDecisionTick) - struck < TICKS_PER_GAME_DAY / 2 || !isNeededAtHome(state, resident, day)) return;
  for (let child = 0; child < state.capacity; child++) {
    if (isNamed(state, child)) continue;
    if (child === resident || intAt(state, child, RESIDENT_INT.alive) === 0 || intAt(state, child, RESIDENT_INT.home) !== home || ageOf(state, child, day) >= ADULT_AGE) continue;
    const minder = foster(state, home, day, resident);
    if (minder === -1) return;
    adopt(state, child, resident);
    moveHome(state, child, intAt(state, minder, RESIDENT_INT.home), struck);
    noteEvent(state, child, EVENT_CODE.takenIn, residentName(state, minder), struck);
  }
}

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

/** `child`, who stays with others, goes home at `tick` if her parent has one with room for her and somebody grown up is there. */
export function goBackHome(state: CityState, child: number, day: number, tick: number): void {
  const parent = intAt(state, child, RESIDENT_INT.parent);
  if (parent === NO_PLACE || intAt(state, parent, RESIDENT_INT.alive) === 0 || isOnWayHome(state, child, tick)) return;
  const home = intAt(state, parent, RESIDENT_INT.home);
  if (home === intAt(state, child, RESIDENT_INT.home) || state.occupants[home]! >= state.index.homeRoom[home]! || grownUpAt(state, home, day) === -1) return;
  moveHome(state, child, home, tick);
  noteEvent(state, child, EVENT_CODE.backWithParent, residentName(state, parent), tick);
}

/** `resident` is let out at `tick`: the children of her home who were taken in elsewhere come back at once, as many as it has room for; whoever cannot does on a later night (`runGameDay`). */
export function comeOut(state: CityState, resident: number, tick: number): void {
  const day = dayOf(tick, state.startHour);
  for (let child = 0; child < state.capacity; child++) {
    if (isNamed(state, child)) continue;
    const parent = intAt(state, child, RESIDENT_INT.parent);
    if (intAt(state, child, RESIDENT_INT.alive) === 0 || parent === NO_PLACE || intAt(state, parent, RESIDENT_INT.home) !== intAt(state, resident, RESIDENT_INT.home) || ageOf(state, child, day) >= ADULT_AGE) continue;
    goBackHome(state, child, day, tick);
  }
  if (tick - intAt(state, resident, RESIDENT_INT.arriveTick) < JAIL_TICKS) return;
  const work = intAt(state, resident, RESIDENT_INT.work);
  if (work !== NO_PLACE && shiftsBetween(state, resident, intAt(state, resident, RESIDENT_INT.arriveTick), tick) > 0) noteEvent(state, resident, EVENT_CODE.keptJob, work, tick);
}

/** Whether `resident`, about to be let out, is sent to the regional jail: held too often. Not whoever has children nobody else is at home with. */
export function isDueAway(state: CityState, resident: number, tick: number): boolean {
  return intAt(state, resident, RESIDENT_INT.holds) >= AWAY_HOLDS && state.index.exitStops.length > 0 && !isNeededAtHome(state, resident, dayOf(tick, state.startHour));
}

/** `resident`, at the bus stop to be sent away, leaves for the regional jail at `tick` for some weeks; her job goes to somebody else, and her home too unless somebody lives there with her. False: she is not, or children need her at home since she set out. */
export function goAway(state: CityState, resident: number, tick: number, current: number): boolean {
  const row = resident * RESIDENT_INT_STRIDE;
  if (state.ints[row + RESIDENT_INT.legPurpose] !== PURPOSE.sentAway || current !== state.ints[row + RESIDENT_INT.place] || !isDueAway(state, resident, tick)) return false;
  const draw = residentDraws(state.seed, resident, STREAM.money, tick);
  const days = (AWAY_DAYS + Math.floor(AWAY_DAYS_MORE * draw())) * (draw() < STAYS_ON ? 2 : 1);
  const work = state.ints[row + RESIDENT_INT.work]!;
  if (work !== NO_PLACE) setWork(state, resident, NO_PLACE, 0);
  if (!hasHousemates(state, resident) && state.index.shelter !== NO_PLACE) moveHome(state, resident, state.index.shelter, tick);
  state.ints[row + RESIDENT_INT.flags] |= FLAG.custody | FLAG.jobless;
  state.ints[row + RESIDENT_INT.cell] = NO_CELL;
  // Back with a clean sheet but for this.
  state.ints[row + RESIDENT_INT.holds] = 1;
  state.ints[row + RESIDENT_INT.fromPlace] = current;
  state.ints[row + RESIDENT_INT.departTick] = tick;
  state.ints[row + RESIDENT_INT.arriveTick] = tick;
  state.ints[row + RESIDENT_INT.pathCount] = 0;
  state.ints[row + RESIDENT_INT.nextDecisionTick] = tickAtHour(state, dayOf(tick, state.startHour) + days, RELEASE_HOUR);
  noteEvent(state, resident, EVENT_CODE.sentAway, current, tick);
  markDirty(state, resident);
  return true;
}
