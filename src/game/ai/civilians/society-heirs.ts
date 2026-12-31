import { hypot2 } from "../../kernel/physics-core.js";
import { PLACE_KIND } from "../../world/openworld/walk-graph.ts";
import { ADULT_AGE, paceShareOf } from "./civilian-ages.ts";
import { noteEvent } from "./civilian-body.ts";
import { dayOf, hourOfDay } from "./civilian-clock.ts";
import {
  FLAG,
  HISTORY_FIELD,
  HISTORY_FIELDS,
  HOURS_PER_GAME_DAY,
  LOG_LINES,
  MINUTES_PER_GAME_HOUR,
  NIGHT_FROM_HOUR,
  NIGHT_TO_HOUR,
  NO_PLACE,
  PURPOSE,
  RESIDENT_FLOAT,
  RESIDENT_FLOAT_STRIDE,
  RESIDENT_INT,
  RESIDENT_INT_STRIDE,
  SHIFT_FIT_HOURS,
  SPECIES,
  STREAM,
} from "./civilian-constants.ts";
import { residentDraws } from "./civilian-draws.ts";
import { castTitleIndex, EVENT_CODE, VISIT_BASE } from "./civilian-names.ts";
import { holderOf, learnerOf, learnsOf, livesOffStory, roleOf, roleSubject, STAGE, successionOf, type Succession } from "./civilian-roles.ts";
import { ageOf, isNamed, markDirty, residentName, type CityState } from "./civilian-state.ts";
import { OWN_HOME_PLACE } from "./civilian-story.ts";
import { traitOf } from "./civilian-traits.ts";
import { SIGN } from "./feed-shown.ts";
import { isSignUp, raiseSign } from "./feed-signs.ts";
import { isADrive } from "./society-cars.ts";
import { isNeededAtHome } from "./society-family.ts";
import { bondOf } from "./society-friends.ts";
import { shiftStartOf } from "./society-hours.ts";
import { isForAdults } from "./society-venues.ts";
import { setWork } from "./society.ts";

/** None of the cast's stories is told at this hour, so a step taken at it never changes one that somebody is on her way to. */
const TENDED_HOUR = 12;
/** A holder looks for an heir this many years before it is time, for a story of every day, a weekly one and a child's, but over no more than half of the story's years. */
const LEAD_YEARS = { daily: 17, weekly: 24, young: 4 } as const;
/** An heir is this much younger than the holder, or half of the story's years. */
const YEARS_YOUNGER = 12;
/** Each gives up a little sooner or later than the story's age for it, by up to this many years. */
const OWN_YEARS = 3;
/** The chance a day that somebody has had enough of it long before it is time: once in a few lives. */
const HAD_ENOUGH = 0.004;
/** Lessons before the one alone, and those an heir who is ready waits before a holder makes room who would still go on: about a week and two of her nights, or a Saturday. */
const LESSONS = { daily: 4, weekly: 1, young: 1 } as const;
const PATIENCE = { daily: 8, weekly: 2, young: 1 } as const;
/** The chance a day, after the first, that somebody takes up a story that nobody has: it stands still for about four days. */
const TAKEN_UP = 0.35;

/** Character counts for more than closeness; whoever comes to less than `floor`, or is a stranger to it, is no heir. */
const WORTH = { suits: 0.6, tie: 0.4, floor: 0.35, leastTie: 0.1 } as const;
/** More than any worth: whoever has no job comes before all who have one. */
const NEEDS_NO_JOB = 1;
const TIE = { family: 1, home: 0.9, work: 0.6, hangout: 0.6, friend: 0.5, neighbour: 0.5, metres: 160 } as const;
const BOND_FULL = 100;

function intAt(state: CityState, resident: number, field: number): number {
  return state.ints[resident * RESIDENT_INT_STRIDE + field]!;
}

function write(state: CityState, resident: number, field: number, value: number): void {
  state.ints[resident * RESIDENT_INT_STRIDE + field] = value;
  markDirty(state, resident);
}

/** How fast story `role` is learned: a child's own is over in a few years. */
function paceOf(state: CityState, role: number): keyof typeof LESSONS {
  if (successionOf(state, role)!.until < ADULT_AGE) return "young";
  return state.stories[role]!.appointments.some(({ weekday }) => weekday === -1) ? "daily" : "weekly";
}

function setStage(state: CityState, resident: number, stage: number): void {
  write(state, resident, RESIDENT_INT.stage, stage);
  write(state, resident, RESIDENT_INT.lessons, 0);
}

/** `resident` learns story `role` from now on (`NO_PLACE`: none any more). */
function setLearns(state: CityState, resident: number, role: number): void {
  write(state, resident, RESIDENT_INT.learns, role + 1);
  setStage(state, resident, STAGE.learning);
}

/** `resident` has no story any more, and lives like anybody else. */
export function leaveStory(state: CityState, resident: number): void {
  if (learnsOf(state, resident) !== NO_PLACE) setLearns(state, resident, NO_PLACE);
  if (roleOf(state, resident) === NO_PLACE) return;
  write(state, resident, RESIDENT_INT.role, -1);
  write(state, resident, RESIDENT_INT.flags, intAt(state, resident, RESIDENT_INT.flags) & ~FLAG.cast);
}

/** Story `role` is `heir`'s from now on, with the job that goes with it, or without one if it is a living. */
function giveStory(state: CityState, role: number, heir: number): void {
  leaveStory(state, heir);
  const own = state.cast[role];
  if (own !== undefined && own.workplace !== NO_PLACE) setWork(state, heir, own.workplace, castTitleIndex(own.member));
  write(state, heir, RESIDENT_INT.role, role + 1);
  if (livesOffStory(state, heir)) setWork(state, heir, NO_PLACE, 0);
}

function isFamily(state: CityState, one: number, other: number): boolean {
  const parent = intAt(state, one, RESIDENT_INT.parent);
  const others = intAt(state, other, RESIDENT_INT.parent);
  return parent === other || others === one || (parent !== NO_PLACE && parent === others) || intAt(state, one, RESIDENT_INT.partner) === other;
}

/** How near `other` is (0 to 1) to story `role`: to where it is told, and to `holder` if somebody has it. */
function tieTo(state: CityState, role: number, holder: number, other: number): number {
  const { placeX, placeZ } = state.index;
  const home = intAt(state, other, RESIDENT_INT.home);
  const { home: storyHome, workplace, appointments } = state.stories[role]!;
  // One told at the home of whoever has it is as near to everybody.
  let tie: number = storyHome === OWN_HOME_PLACE ? TIE.hangout : Math.max(0, TIE.neighbour * (1 - hypot2(placeX[home]! - placeX[storyHome]!, placeZ[home]! - placeZ[storyHome]!) / TIE.metres));
  if (workplace !== NO_PLACE && intAt(state, other, RESIDENT_INT.work) === workplace) tie = Math.max(tie, TIE.work);
  if (appointments.some(({ place }) => place === intAt(state, other, RESIDENT_INT.favouriteHangout))) tie = Math.max(tie, TIE.hangout);
  if (holder === NO_PLACE) return tie;
  if (isFamily(state, holder, other)) return TIE.family;
  if (home === intAt(state, holder, RESIDENT_INT.home)) tie = Math.max(tie, TIE.home);
  const bond = Math.max(bondOf(state, holder, other), bondOf(state, other, holder)) / BOND_FULL;
  return bond > 0 ? Math.max(tie, TIE.friend + (1 - TIE.friend) * bond) : tie;
}

/** How well the character of `resident` suits a story, 0 to 1. */
function fitnessFor(state: CityState, { suits }: Succession, resident: number): number {
  let sum = 0;
  let most = 0;
  for (const [trait, weight] of suits) {
    const level = traitOf(state, resident, trait);
    sum += Math.abs(weight) * (weight > 0 ? level : 1 - level);
    most += Math.abs(weight);
  }
  return sum / most;
}

/** Whether her shift, a job at a night place or children alone at night keep `resident` from story `role`. `quits`: she would give the job up for it. */
function isKeptFrom(state: CityState, role: number, resident: number, day: number, quits: boolean): boolean {
  const { appointments, workplace } = state.stories[role]!;
  const work = quits ? NO_PLACE : intAt(state, resident, RESIDENT_INT.work);
  const shift = shiftStartOf(state, resident);
  for (const { weekday, minuteOfDay } of appointments) {
    const hour = Math.floor(minuteOfDay / MINUTES_PER_GAME_HOUR);
    if ((hour >= NIGHT_FROM_HOUR || hour < NIGHT_TO_HOUR) && (isNeededAtHome(state, resident, day) || (work !== NO_PLACE && isForAdults(state.venues.venueOf[work]!)))) return true;
    if (weekday === -1 && workplace === NO_PLACE && work !== NO_PLACE && (hour - shift + HOURS_PER_GAME_DAY) % HOURS_PER_GAME_DAY < SHIFT_FIT_HOURS) return true;
  }
  return false;
}

/** Whether `resident` has a car, a house of her own at the street to leave it before, and a drive to wherever story `role` drives off to. */
function parksAtHome(state: CityState, role: number, resident: number): boolean {
  const at = intAt(state, resident, RESIDENT_INT.home);
  const home = state.map.places[at];
  if ((intAt(state, resident, RESIDENT_INT.flags) & FLAG.hasCar) === 0 || home?.kind !== PLACE_KIND.home || home.host !== undefined || home.doorNode < 0) return false;
  return state.stories[role]!.appointments.every(({ purpose, place }) => purpose !== PURPOSE.driveOut || isADrive(state, at, place));
}

/** Whether `resident`, `oldest` at the most, could begin story `role`: free, or `quits` her job for it, of an age for it, and with no other to hand on or to learn. */
function mayBegin(state: CityState, role: number, resident: number, day: number, oldest: number, quits: boolean): boolean {
  if (intAt(state, resident, RESIDENT_INT.alive) === 0 || intAt(state, resident, RESIDENT_INT.species) !== SPECIES.person || learnsOf(state, resident) !== NO_PLACE) return false;
  if ((intAt(state, resident, RESIDENT_INT.flags) & (FLAG.custody | FLAG.hurt)) !== 0) return false;
  // Whoever is of the cast has a part already, and would lose it for one of `STORIES`.
  if (role >= state.cast.length && isNamed(state, resident)) return false;
  const own = roleOf(state, resident);
  if (own === role || (own !== NO_PLACE && successionOf(state, own) !== null)) return false;
  const { from, gender, parks } = successionOf(state, role)!;
  if (gender !== undefined && intAt(state, resident, RESIDENT_INT.gender) !== gender) return false;
  if (parks === true && !parksAtHome(state, role, resident)) return false;
  const age = ageOf(state, resident, day);
  return age >= from && age <= oldest && !isKeptFrom(state, role, resident, day, quits);
}

/** What makes somebody the one for a story: how far her character suits it, how near she is to it, and the two together. */
type Worth = { readonly suits: number; readonly tie: number; readonly worth: number };

function worthFor(state: CityState, role: number, holder: number, resident: number): Worth {
  const suits = fitnessFor(state, successionOf(state, role)!, resident);
  const tie = tieTo(state, role, holder, resident);
  return { suits, tie, worth: WORTH.suits * suits + WORTH.tie * tie };
}

/** The worthiest who could have story `role` from `holder` (`NO_PLACE`: nobody has it) on game day `day`, of equals the lower row; or none. One that is a living and nobody's, or takes somebody at home by day (`parks`), goes to somebody with a job only when nobody without one could have it. */
export function worthiestFor(state: CityState, role: number, holder: number, day: number): number {
  const { from, until, fullTime, parks } = successionOf(state, role)!;
  const quits = fullTime === true && holder === NO_PLACE;
  const isForIdle = quits || parks === true;
  const oldest = (holder === NO_PLACE ? until : Math.min(until, ageOf(state, holder, day))) - Math.min(YEARS_YOUNGER, Math.floor((until - from) / 2));
  let best = NO_PLACE;
  let most: number = WORTH.floor;
  for (let resident = 0; resident < state.capacity; resident++) {
    if (resident === holder || !mayBegin(state, role, resident, day, oldest, quits)) continue;
    const { tie, worth } = worthFor(state, role, holder, resident);
    const rank = isForIdle && worth > WORTH.floor && intAt(state, resident, RESIDENT_INT.work) === NO_PLACE ? worth + NEEDS_NO_JOB : worth;
    if (tie < WORTH.leastTie || rank <= most) continue;
    most = rank;
    best = resident;
  }
  return best;
}

/** The years at which `holder` gives up story `role`. */
export function givesUpAt(state: CityState, role: number, holder: number): number {
  return successionOf(state, role)!.until + Math.round((2 * residentDraws(state.seed, holder, STREAM.heir, 0)() - 1) * OWN_YEARS);
}

function lookForHeir(state: CityState, role: number, holder: number, yearsLeft: number, day: number, tick: number): void {
  const { from, until } = successionOf(state, role)!;
  const lead = Math.min(LEAD_YEARS[paceOf(state, role)], Math.floor((until - from) / 2));
  if (yearsLeft > lead && residentDraws(state.seed, holder, STREAM.heir, day + 1)() >= HAD_ENOUGH) return;
  const heir = worthiestFor(state, role, holder, day);
  if (heir === NO_PLACE) return;
  setLearns(state, heir, role);
  noteEvent(state, holder, EVENT_CODE.teaches, roleSubject(role, residentName(state, heir)), tick);
  noteEvent(state, heir, EVENT_CODE.learns, roleSubject(role, residentName(state, holder)), tick);
}

/** Ends what somebody has planned in time for what is due after it (`cutDwellForDuty`, whose file needs this one's). */
type CutForDuty = (state: CityState, resident: number, tick: number) => void;

/** The heir goes a step on: from lessons to a time alone, to being ready, to the meeting it is handed over at, to having it. */
function goOn(state: CityState, role: number, holder: number, heir: number, yearsLeft: number, tick: number, cutForDuty: CutForDuty): void {
  const pace = paceOf(state, role);
  const stage = intAt(state, heir, RESIDENT_INT.stage);
  const lessons = intAt(state, heir, RESIDENT_INT.lessons);
  if (stage === STAGE.learning && lessons >= LESSONS[pace]) {
    setStage(state, heir, STAGE.alone);
    // Told at noon that the next time is hers alone, she ends in time for it what she had planned before.
    cutForDuty(state, heir, tick);
  } else if (stage === STAGE.alone && lessons > 0) {
    setStage(state, heir, STAGE.ready);
    noteEvent(state, heir, EVENT_CODE.toldAlone, roleSubject(role, 0), tick);
  } else if (stage === STAGE.ready && (yearsLeft <= 0 || lessons >= PATIENCE[pace])) setStage(state, heir, STAGE.handOver);
  else if (stage === STAGE.handOver && lessons > 0) handOn(state, role, holder, heir, tick);
  // The banner is out until the two have met for it.
  if (intAt(state, heir, RESIDENT_INT.stage) === STAGE.handOver) raiseSign(state, state.stories[role]!.home, SIGN.newHands, tick);
}

function handOn(state: CityState, role: number, holder: number, heir: number, tick: number): void {
  leaveStory(state, holder);
  const { workplace } = state.stories[role]!;
  if (workplace !== NO_PLACE && intAt(state, holder, RESIDENT_INT.work) === workplace) setWork(state, holder, NO_PLACE, 0);
  giveStory(state, role, heir);
  noteEvent(state, holder, EVENT_CODE.handedOn, roleSubject(role, residentName(state, heir)), tick);
  noteEvent(state, heir, EVENT_CODE.tookOver, roleSubject(role, residentName(state, holder)), tick);
}

/** Nobody has story `role`: whoever was learning it does, else it stands still, HELP WANTED in its window, until somebody who has seen that takes it up. */
function tendOrphaned(state: CityState, role: number, day: number, tick: number): void {
  let heir = learnerOf(state, role);
  const code = heir === NO_PLACE ? EVENT_CODE.tookUp : EVENT_CODE.carriedOn;
  if (heir === NO_PLACE) {
    const { home } = state.cast[role]!;
    const isKnown = isSignUp(state, home, SIGN.helpWanted, tick);
    raiseSign(state, home, SIGN.helpWanted, tick);
    if (!isKnown || residentDraws(state.seed, state.capacity + role, STREAM.heir, day)() >= TAKEN_UP) return;
    heir = worthiestFor(state, role, NO_PLACE, day);
  }
  if (heir === NO_PLACE) return;
  giveStory(state, role, heir);
  noteEvent(state, heir, code, roleSubject(role, 0), tick);
}

/** At every hour: a story with nobody of its own in the cast that nobody has is its learner's, else the worthiest's. So a new city and one saved before the story was told both have it within the hour. */
function takeUpStories(state: CityState, day: number, tick: number): void {
  for (let role = state.cast.length; role < state.stories.length; role++) {
    if (holderOf(state, role) !== NO_PLACE) continue;
    const learner = learnerOf(state, role);
    const heir = learner === NO_PLACE ? worthiestFor(state, role, NO_PLACE, day) : learner;
    if (heir === NO_PLACE) continue;
    giveStory(state, role, heir);
    noteEvent(state, heir, learner === NO_PLACE ? EVENT_CODE.tookUp : EVENT_CODE.carriedOn, roleSubject(role, 0), tick);
  }
}

/** At every hour: a story of nobody's is taken up; once a day every one that is handed on goes a step on its way to the next. */
export function tendStories(state: CityState, tick: number, cutForDuty: CutForDuty): void {
  const day = dayOf(tick, state.startHour);
  takeUpStories(state, day, tick);
  if (hourOfDay(tick, state.startHour) !== TENDED_HOUR) return;
  for (let role = 0; role < state.stories.length; role++) {
    if (successionOf(state, role) === null) continue;
    const holder = holderOf(state, role);
    if (holder === NO_PLACE) {
      if (role < state.cast.length) tendOrphaned(state, role, day, tick);
      continue;
    }
    const yearsLeft = givesUpAt(state, role, holder) - ageOf(state, holder, day);
    const heir = learnerOf(state, role);
    if (heir === NO_PLACE) lookForHeir(state, role, holder, yearsLeft, day, tick);
    else goOn(state, role, holder, heir, yearsLeft, tick, cutForDuty);
  }
}

/** Where the life log's codes of the walks began in a city saved before stories were handed on, and in one saved before the ice cream truck. */
const VISITS_BEFORE_HEIRS = 114;
const VISITS_BEFORE_ICE_CREAM = 129;

/** The lines whose subject is a place and, in steps of as many as there are places, something else. */
const PLACE_AND_MORE: ReadonlySet<number> = new Set([EVENT_CODE.arrested, EVENT_CODE.onWhim]);

/** A city saved when the map had only its first `places` places: the lines that count by them (`PLACE_AND_MORE`) say what they said. */
export function recountPlaces(state: CityState, places: number): void {
  const now = state.index.placeCount;
  if (places === now) return;
  for (let resident = 0; resident < state.capacity; resident++) {
    for (let line = 0; line < LOG_LINES; line++) {
      const at = resident * RESIDENT_INT_STRIDE + RESIDENT_INT.history + line * HISTORY_FIELDS;
      if (!PLACE_AND_MORE.has(state.ints[at + HISTORY_FIELD.code]!)) continue;
      const subject = state.ints[at + HISTORY_FIELD.subject]!;
      state.ints[at + HISTORY_FIELD.subject] = (subject % places) + now * Math.floor(subject / places);
    }
  }
}

/**
 * A city saved before the ice cream truck (`isOlder`) has the walks' codes begin earlier. One saved before stories were handed on, too (no row names one): each of the cast has her own, and grows older from the day she comes
 * back on.
 */
export function bringUpToDate(state: CityState, isOlder: boolean): void {
  const hasNoStories = state.cast.length > 0 && intAt(state, 0, RESIDENT_INT.role) === 0;
  if (isOlder) moveVisits(state, hasNoStories ? VISITS_BEFORE_HEIRS : VISITS_BEFORE_ICE_CREAM);
  if (!hasNoStories) return;
  const day = dayOf(state.nextTick, state.startHour);
  for (let resident = 0; resident < state.capacity; resident++) {
    const base = resident * RESIDENT_INT_STRIDE;
    state.ints[base + RESIDENT_INT.role] = resident < state.cast.length ? resident + 1 : -1;
    if (resident >= state.cast.length) continue;
    state.ints[base + RESIDENT_INT.agelessDays] = day;
    if (state.ints[base + RESIDENT_INT.species] === SPECIES.person) state.floats[resident * RESIDENT_FLOAT_STRIDE + RESIDENT_FLOAT.pace]! *= paceShareOf(ageOf(state, resident, day));
  }
}

/** The walks in everybody's life log and mood, coded from `from` on, are coded from `VISIT_BASE` on. */
function moveVisits({ ints, capacity }: CityState, from: number): void {
  const move = (at: number): void => {
    if (ints[at]! >= from) ints[at]! += VISIT_BASE - from;
  };
  for (let base = 0; base < capacity * RESIDENT_INT_STRIDE; base += RESIDENT_INT_STRIDE) {
    for (let line = 0; line < LOG_LINES; line++) move(base + RESIDENT_INT.history + line * HISTORY_FIELDS + HISTORY_FIELD.code);
    move(base + RESIDENT_INT.moodEvent);
  }
}
