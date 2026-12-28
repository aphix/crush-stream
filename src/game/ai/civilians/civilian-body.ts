import { clamp, clamp01 } from "../../kernel/scalar.ts";
import { PLACE_KIND } from "../../world/openworld/walk-graph.ts";
import { ALONE_AGE } from "./civilian-ages.ts";
import { PLACE_NAMES } from "./civilian-cast.ts";
import { dayOf } from "./civilian-clock.ts";
import {
  FLAG,
  JAIL_TICKS,
  NEED,
  HOURS_PER_GAME_DAY,
  NEED_COUNT,
  NEVER_TICK,
  NO_PLACE,
  PURPOSE,
  RESIDENT_FLOAT,
  RESIDENT_FLOAT_STRIDE,
  RESIDENT_INT,
  RESIDENT_INT_STRIDE,
  SPECIES,
  STAY,
  TICKS_PER_GAME_DAY,
  TICKS_PER_GAME_HOUR,
} from "./civilian-constants.ts";
import { EVENT_STRESS } from "./civilian-names.ts";
import { ageOf, logHistory, markDirty, setMoodEvent, setVisitMood, type CityState } from "./civilian-state.ts";
import { FRAME, TRAIT, traitOf } from "./civilian-traits.ts";
import { evolveNeeds, topNeed } from "./needs.ts";
import { VENUE, isOutdoorPurpose } from "./society-venues.ts";

/** Ten drinks within the hour and a person of the usual weight can hardly stand. */
const DRUNK_PER_DRINK = 0.1;
/** A body works off about a drink an hour. */
const DRUNK_WEAR_PER_HOUR = 0.1;
/** Drinks an hour in a bar for someone average in thrill and discipline: an evening of an hour and a half leaves most of them merry, a few of them drunk. */
const DRINKS_PER_HOUR = 1.5;
/** The share of a night's rest lost to drink, most * drunk / (drunk + half): 0.09, 0.23 and 0.39 with 1, 3 and 7 drinks still in the body, as Pietilä et al. 2018 (JMIR Mental Health, 4,098 people's nights) measured 0.09, 0.24 and 0.39. */
const SLEEP_LOSS_MOST = 0.8;
const SLEEP_LOSS_HALF = 0.75;
/** The study found the young lose more than the old; how much more is by feel: this share either way at 45 less or more this many years. */
const SLEEP_LOSS_AGE_SPAN = 0.2;
const SLEEP_LOSS_MIDDLE_AGE = 45;
const SLEEP_LOSS_AGE_YEARS = 25;
/** A meal's share of the way to the heaviest build, set so that the city's mean weight stays where it starts (two meals a day, lunch at work left out, against `HOUR`'s burning); a drink's; and a coffee's share of a meal. */
const MEAL_WEIGHT = 0.02;
const DRINK_WEIGHT = 0.003;
const COFFEE_MEAL = 0.2;
/** Each hour a body goes back this share of the way to the frame it was born with: a tenth a game day (a year of a life), so a change of habits shows within ten. */
const FRAME_PER_HOUR = 0.004;
/** A body that only rests is this much less fit than its frame. */
const RESTING_FITNESS = 0.6;
/** Nobody starts out calm or at the end of their rope. */
const START_STRESS = 0.35;
/** Strain follows stress over about this many game hours: one bad day hardly moves it, a bad week does. */
const STRAIN_HOURS = 3 * HOURS_PER_GAME_DAY;
/** The need that presses hardest wears on people once it is over this level (0..1), by this share of the way to the end of their rope an hour when it is all they think of. */
const NEED_WEARS_FROM = 0.2;
const NEED_WEAR_PER_HOUR = 0.027;
/** What having no money does an hour. */
const BROKE_WEAR_PER_HOUR = 0.01;
/** A cat or a dog about the place makes the time there do this many times as much good. */
const PET_EASE = 2;
/** Marks of a lost fight, a stay in hospital and a broken bone last this long. */
export const BLACK_EYE_TICKS = 4 * TICKS_PER_GAME_DAY;
const BANDAGE_TICKS = 3 * TICKS_PER_GAME_DAY;
const PLASTER_TICKS = 5 * TICKS_PER_GAME_DAY;

/**
 * What an hour of something does, as shares of the way there: wears someone down (over 0) or eases them (under 0), builds strength, builds fitness, burns weight. The city's day has ten hours on foot in it (its
 * streets are walked at a person's pace while the clock runs sixty times too fast), seven at home and two at work, so an hour's walk does little.
 */
type Hour = { readonly wear: number; readonly lift: number; readonly train: number; readonly burn: number };

const HOUR = {
  nothing: { wear: 0, lift: 0, train: 0, burn: 0 },
  walk: { wear: 0, lift: 0, train: 0.003, burn: 0.002 },
  run: { wear: 0, lift: 0.002, train: 0.02, burn: 0.01 },
  home: { wear: -0.05, lift: 0, train: 0, burn: 0 },
  work: { wear: 0.03, lift: 0, train: 0.002, burn: 0.004 },
  heavyWork: { wear: 0.03, lift: 0.015, train: 0.008, burn: 0.01 },
  company: { wear: -0.06, lift: 0, train: 0, burn: 0 },
  park: { wear: -0.1, lift: 0, train: 0.004, burn: 0.003 },
  ballGame: { wear: -0.1, lift: 0.025, train: 0.08, burn: 0.03 },
  quiet: { wear: -0.08, lift: 0, train: 0, burn: 0 },
} as const satisfies Readonly<Record<string, Hour>>;

const needsNow = new Float32Array(NEED_COUNT);

function floatAt(state: CityState, resident: number, field: number): number {
  return state.floats[resident * RESIDENT_FLOAT_STRIDE + field]!;
}

function intAt(state: CityState, resident: number, field: number): number {
  return state.ints[resident * RESIDENT_INT_STRIDE + field]!;
}

/** Moves a body or state value `share` of the way to `level`: it can come near an end of 0..1 and never pass it. */
function pull(state: CityState, resident: number, field: number, level: number, share: number): void {
  const at = resident * RESIDENT_FLOAT_STRIDE + field;
  state.floats[at] = state.floats[at]! + (level - state.floats[at]!) * clamp01(share);
}

/** A new person's body: the frame they were born with, sober. */
export function giveBody(state: CityState, resident: number, tick: number): void {
  const at = resident * RESIDENT_FLOAT_STRIDE;
  state.floats[at + RESIDENT_FLOAT.weight] = traitOf(state, resident, FRAME.weight);
  state.floats[at + RESIDENT_FLOAT.strength] = traitOf(state, resident, FRAME.strength);
  state.floats[at + RESIDENT_FLOAT.fitness] = traitOf(state, resident, FRAME.fitness);
  state.floats[at + RESIDENT_FLOAT.stress] = START_STRESS;
  state.floats[at + RESIDENT_FLOAT.strain] = START_STRESS;
  state.ints[resident * RESIDENT_INT_STRIDE + RESIDENT_INT.bodyTick] = tick;
}

/** What `resident` does while she stays where her row has her. */
function stayOf(state: CityState, resident: number): Hour {
  if ((intAt(state, resident, RESIDENT_INT.flags) & (FLAG.hurt | FLAG.custody)) !== 0) return HOUR.nothing;
  const purpose = intAt(state, resident, RESIDENT_INT.legPurpose);
  const place = intAt(state, resident, RESIDENT_INT.place);
  if (isOutdoorPurpose(purpose)) return purpose === PURPOSE.stoopSit || purpose === PURPOSE.stoopTalk ? HOUR.company : HOUR.nothing;
  if (purpose === NEED.work) return place === state.index.placeByName.get(PLACE_NAMES.garage) ? HOUR.heavyWork : HOUR.work;
  switch (state.index.kindOf[place]) {
    case PLACE_KIND.home:
      return HOUR.home;
    case PLACE_KIND.food:
      return HOUR.company;
    case PLACE_KIND.hide:
      return HOUR.quiet;
    case PLACE_KIND.hangout:
      if (place === state.index.placeByName.get(PLACE_NAMES.parkCourt)) return HOUR.ballGame;
      return state.venues.venueOf[place] === VENUE.park ? HOUR.park : HOUR.company;
    default:
      return HOUR.nothing;
  }
}

function isDrinkingStay(purpose: number): boolean {
  return purpose === PURPOSE.drink || purpose === PURPOSE.partyGuest || purpose === PURPOSE.okaforParty || purpose === PURPOSE.nightOut || purpose === PURPOSE.clubNight;
}

/** Whoever has been in custody for `JAIL_TICKS` has slept and eaten there: her needs are at most these. */
const CELL_NEEDS = [0.3, 0.35, 0.5, 0.7, 0.6, 0.4] as const;

/** What people do in company at a door or on a stoop. */
const COMPANY: ReadonlySet<number> = new Set([PURPOSE.stoopSit, PURPOSE.stoopTalk, PURPOSE.meetUp]);
/** Company with something to eat, wherever it is. */
const PARTIES: ReadonlySet<number> = new Set([PURPOSE.gamerNight, PURPOSE.partyGuest, PURPOSE.okaforParty, PURPOSE.artShow]);

/** The row of `RELIEF_PER_MINUTE` `resident`'s stay eases her needs by: what she is there for says it before the kind of place does. */
function reliefOf(state: CityState, resident: number): number {
  const purpose = intAt(state, resident, RESIDENT_INT.legPurpose);
  if (purpose === NEED.food || purpose === PURPOSE.mealOut) return PLACE_KIND.food;
  if (purpose === NEED.work || purpose === PURPOSE.sweep || purpose === PURPOSE.keepDoor) return PLACE_KIND.work;
  if (purpose === PURPOSE.school) return STAY.school;
  if (purpose === PURPOSE.sleepRough) return STAY.homeAlone;
  if (COMPANY.has(purpose)) return PLACE_KIND.hangout;
  if (PARTIES.has(purpose)) return STAY.party;
  const place = intAt(state, resident, RESIDENT_INT.place);
  const kind = state.index.kindOf[place]!;
  return kind === PLACE_KIND.home && state.occupants[place]! < 2 ? STAY.homeAlone : kind;
}

/** Her needs at `tick` into `out`, as her stay eases them (`reliefOf`). Whoever has no shift to go to has no work due, and a small child runs no errands. */
export function workOutNeeds(state: CityState, resident: number, tick: number, out = state.scratchNeeds): void {
  evolveNeeds(state.floats, resident * RESIDENT_FLOAT_STRIDE, intAt(state, resident, RESIDENT_INT.departTick), intAt(state, resident, RESIDENT_INT.arriveTick), tick, reliefOf(state, resident), out);
  if (intAt(state, resident, RESIDENT_INT.work) === NO_PLACE || (intAt(state, resident, RESIDENT_INT.flags) & FLAG.laidOff) !== 0) out[NEED.work] = 0;
  if (ageOf(state, resident, dayOf(tick, state.startHour)) < ALONE_AGE) out[NEED.errand] = 0;
  if ((intAt(state, resident, RESIDENT_INT.flags) & FLAG.custody) === 0 || tick - intAt(state, resident, RESIDENT_INT.arriveTick) < JAIL_TICKS) return;
  for (let need = 0; need < NEED_COUNT; need++) out[need] = Math.min(out[need]!, CELL_NEEDS[need]!);
}

/** The needs last worked out into `state.scratchNeeds` are `resident`'s from the leg or stay being written on. */
export function keepNeeds(state: CityState, resident: number): void {
  state.floats.set(state.scratchNeeds, resident * RESIDENT_FLOAT_STRIDE + RESIDENT_FLOAT.needs);
}

/** The part of a drink's effect a body of this weight feels: the heavier, the less. */
function drinkEffect(state: CityState, resident: number): number {
  return DRUNK_PER_DRINK / (0.5 + floatAt(state, resident, RESIDENT_FLOAT.weight));
}

/** Drinks an hour `resident` has in a bar: more for the thrill, fewer for the disciplined. */
function drinksPerHour(state: CityState, resident: number): number {
  return DRINKS_PER_HOUR * (0.5 + traitOf(state, resident, TRAIT.thrill)) * (1.5 - traitOf(state, resident, TRAIT.discipline));
}

/** Game hours of the stay at the end of her leg since the row was last worked out, up to `tick`. */
function stayHours(state: CityState, resident: number, tick: number): number {
  return Math.max(0, tick - Math.max(intAt(state, resident, RESIDENT_INT.bodyTick), intAt(state, resident, RESIDENT_INT.arriveTick))) / TICKS_PER_GAME_HOUR;
}

function hoursBetween(from: number, to: number): number {
  return Math.max(0, to - from) / TICKS_PER_GAME_HOUR;
}

/** Game hours on foot along her leg since the row was last worked out, up to `tick`: the time in a car is not. */
function walkHours(state: CityState, resident: number, tick: number): number {
  if (intAt(state, resident, RESIDENT_INT.pathCount) === 0) return 0;
  const from = Math.max(intAt(state, resident, RESIDENT_INT.bodyTick), intAt(state, resident, RESIDENT_INT.departTick));
  const to = Math.min(tick, intAt(state, resident, RESIDENT_INT.arriveTick));
  const leave = intAt(state, resident, RESIDENT_INT.driveLeaveTick);
  if (leave === NEVER_TICK) return hoursBetween(from, to);
  return hoursBetween(from, Math.min(to, leave)) + hoursBetween(Math.max(from, intAt(state, resident, RESIDENT_INT.driveParkTick)), to);
}

/** How drunk (0 sober, 1 can hardly stand) `resident` is at `tick`. */
export function drunkOf(state: CityState, resident: number, tick: number): number {
  const stay = stayHours(state, resident, tick);
  const wornOff = DRUNK_WEAR_PER_HOUR * (hoursBetween(intAt(state, resident, RESIDENT_INT.bodyTick), tick) - stay);
  const before = Math.max(0, floatAt(state, resident, RESIDENT_FLOAT.drunk) - wornOff);
  if (stay === 0 || !isDrinkingStay(intAt(state, resident, RESIDENT_INT.legPurpose))) return Math.max(0, before - DRUNK_WEAR_PER_HOUR * stay);
  return clamp01(before + (drinksPerHour(state, resident) * drinkEffect(state, resident) - DRUNK_WEAR_PER_HOUR) * stay);
}

/** Whether `drunkOf` is at least `level` for someone on her way at `tick`, where nothing is drunk and it only wears off: asked for every walker every frame, so no number is handed back to box. */
export function isWalkingDrunk(state: CityState, resident: number, tick: number, level: number): boolean {
  const hours = Math.max(0, tick - state.ints[resident * RESIDENT_INT_STRIDE + RESIDENT_INT.bodyTick]!) / TICKS_PER_GAME_HOUR;
  return state.floats[resident * RESIDENT_FLOAT_STRIDE + RESIDENT_FLOAT.drunk]! - DRUNK_WEAR_PER_HOUR * hours >= level;
}

/** Whether a cat or a dog is where `resident` stays. */
function petIsBy(state: CityState, resident: number, tick: number): boolean {
  const place = intAt(state, resident, RESIDENT_INT.place);
  for (let other = 0; other < state.cast.length; other++) {
    if (intAt(state, other, RESIDENT_INT.species) === SPECIES.person || intAt(state, other, RESIDENT_INT.place) !== place) continue;
    if (intAt(state, other, RESIDENT_INT.arriveTick) <= tick) return true;
  }
  return false;
}

/** How much an hour of the need that presses hardest and of an empty purse wear on her at `tick`; work is no need to those without any, and wears on the others while they are at it. In custody no need wears: she is fed and sleeps. Nor does one wear on an animal. */
function wearPerHour(state: CityState, resident: number, tick: number, known: Float32Array | null): number {
  if (intAt(state, resident, RESIDENT_INT.species) !== SPECIES.person) return 0;
  if (known === null) workOutNeeds(state, resident, tick, needsNow);
  const needs = known ?? needsNow;
  const pressing = topNeed(needs, NEED_WEARS_FROM, NEED.work);
  const worry = pressing < 0 || (intAt(state, resident, RESIDENT_INT.flags) & FLAG.custody) !== 0 ? 0 : (NEED_WEAR_PER_HOUR * (needs[pressing]! - NEED_WEARS_FROM)) / (1 - NEED_WEARS_FROM);
  return (intAt(state, resident, RESIDENT_INT.flags) & FLAG.broke) === 0 ? worry : worry + BROKE_WEAR_PER_HOUR;
}

/** How stressed (0 at ease, 1 at the end of their rope) `resident` is at `tick`: the nervous go up faster and come down slower. `known`: her needs at `tick`, where the caller has worked them out. */
export function stressOf(state: CityState, resident: number, tick: number, known: Float32Array | null = null): number {
  const stored = floatAt(state, resident, RESIDENT_FLOAT.stress);
  const hours = hoursBetween(intAt(state, resident, RESIDENT_INT.bodyTick), tick);
  if (hours === 0) return stored;
  const stay = stayHours(state, resident, tick);
  const rate = stay === 0 ? 0 : stayOf(state, resident).wear;
  const nerves = traitOf(state, resident, TRAIT.neuroticism);
  const up = (wearPerHour(state, resident, tick, known) * hours + Math.max(0, rate) * stay) * (0.5 + nerves);
  const worn = stored + (1 - stored) * clamp01(up);
  if (rate >= 0) return worn;
  const pets = petIsBy(state, resident, tick) ? PET_EASE : 1;
  return worn * (1 - clamp01(-rate * stay * pets * (1 - floatAt(state, resident, RESIDENT_FLOAT.sleepLoss)) * (1.5 - nerves)));
}

/** The stress of the last days, as it stood when `resident`'s row was last worked out. */
export function strainOf(state: CityState, resident: number): number {
  return floatAt(state, resident, RESIDENT_FLOAT.strain);
}

export function weightOf(state: CityState, resident: number): number {
  return floatAt(state, resident, RESIDENT_FLOAT.weight);
}

export function strengthOf(state: CityState, resident: number): number {
  return floatAt(state, resident, RESIDENT_FLOAT.strength);
}

export function fitnessOf(state: CityState, resident: number): number {
  return floatAt(state, resident, RESIDENT_FLOAT.fitness);
}

function trainFor(state: CityState, resident: number, doing: Hour, hours: number): void {
  pull(state, resident, RESIDENT_FLOAT.weight, 0, doing.burn * hours);
  pull(state, resident, RESIDENT_FLOAT.strength, 1, doing.lift * hours);
  pull(state, resident, RESIDENT_FLOAT.fitness, 1, doing.train * hours);
}

/** The undisciplined eat more at a sitting. */
function putOn(state: CityState, resident: number, meals: number): void {
  pull(state, resident, RESIDENT_FLOAT.weight, 1, MEAL_WEIGHT * meals * (1.5 - traitOf(state, resident, TRAIT.discipline)));
}

/** Works the row's body and state out to `tick`, from what the row has had her do since the last time: before a row's leg or stay is written over. A tick before the last one does nothing. */
export function settleBody(state: CityState, resident: number, tick: number): void {
  const base = resident * RESIDENT_INT_STRIDE;
  const floatBase = resident * RESIDENT_FLOAT_STRIDE;
  const from = state.ints[base + RESIDENT_INT.bodyTick]!;
  if (tick <= from || state.ints[base + RESIDENT_INT.species] !== SPECIES.person) return;
  const purpose = state.ints[base + RESIDENT_INT.legPurpose]!;
  const stay = stayHours(state, resident, tick);
  const drunk = drunkOf(state, resident, tick);
  const stress = stressOf(state, resident, tick);
  const rested = FRAME_PER_HOUR * hoursBetween(from, tick);
  pull(state, resident, RESIDENT_FLOAT.weight, traitOf(state, resident, FRAME.weight), rested);
  pull(state, resident, RESIDENT_FLOAT.strength, traitOf(state, resident, FRAME.strength), rested);
  pull(state, resident, RESIDENT_FLOAT.fitness, traitOf(state, resident, FRAME.fitness) * RESTING_FITNESS, rested);
  trainFor(state, resident, purpose === PURPOSE.flee ? HOUR.run : HOUR.walk, walkHours(state, resident, tick));
  if (stay > 0) {
    trainFor(state, resident, stayOf(state, resident), stay);
    if (isDrinkingStay(purpose)) pull(state, resident, RESIDENT_FLOAT.weight, 1, DRINK_WEIGHT * drinksPerHour(state, resident) * stay);
    const ate = state.ints[base + RESIDENT_INT.arriveTick]! >= from && purpose !== NEED.work && state.index.kindOf[state.ints[base + RESIDENT_INT.place]!] === PLACE_KIND.food;
    if (ate) putOn(state, resident, purpose === PURPOSE.coffee ? COFFEE_MEAL : 1);
  }
  pull(state, resident, RESIDENT_FLOAT.strain, stress, hoursBetween(from, tick) / STRAIN_HOURS);
  state.floats[floatBase + RESIDENT_FLOAT.drunk] = drunk;
  state.floats[floatBase + RESIDENT_FLOAT.stress] = stress;
  state.ints[base + RESIDENT_INT.bodyTick] = tick;
  // Also when nothing comes of what she was worked out for: she finds no way there, say.
  markDirty(state, resident);
}

/** What drink takes off the rest of the stay `resident`, `age` years old, is at by the row just written, when it is at home. */
export function noteSleep(state: CityState, resident: number, age: number): void {
  const atHome = intAt(state, resident, RESIDENT_INT.place) === intAt(state, resident, RESIDENT_INT.home);
  const drunk = atHome ? drunkOf(state, resident, intAt(state, resident, RESIDENT_INT.arriveTick)) : 0;
  const years = clamp((age - SLEEP_LOSS_MIDDLE_AGE) / SLEEP_LOSS_AGE_YEARS, -1, 1);
  state.floats[resident * RESIDENT_FLOAT_STRIDE + RESIDENT_FLOAT.sleepLoss] = ((SLEEP_LOSS_MOST * drunk) / (drunk + SLEEP_LOSS_HALF)) * (1 - SLEEP_LOSS_AGE_SPAN * years);
}

/** `resident` has `units` drinks at `tick`, beyond those her stay in a bar gives her. */
export function drink(state: CityState, resident: number, units: number, tick: number): void {
  settleBody(state, resident, tick);
  const at = resident * RESIDENT_FLOAT_STRIDE + RESIDENT_FLOAT.drunk;
  state.floats[at] = clamp01(state.floats[at]! + drinkEffect(state, resident) * units);
  pull(state, resident, RESIDENT_FLOAT.weight, 1, DRINK_WEIGHT * units);
  markDirty(state, resident);
}

/** `resident` eats `units` meals at `tick`, beyond the one her stay in an eatery gives her. */
export function eat(state: CityState, resident: number, units: number, tick: number): void {
  settleBody(state, resident, tick);
  putOn(state, resident, units);
  markDirty(state, resident);
}

/** `resident` has worked hard for `hours` game hours by `tick` (a game of ball, carrying loads), beyond what her walks and her job give her. */
export function exert(state: CityState, resident: number, hours: number, tick: number): void {
  settleBody(state, resident, tick);
  trainFor(state, resident, HOUR.ballGame, hours);
  markDirty(state, resident);
}

/** `resident` is upset (`share` over 0) or relieved (under 0) at `tick` by that share of the way to the end: more upset and less relieved the more nervous. */
export function addStress(state: CityState, resident: number, share: number, tick: number): void {
  settleBody(state, resident, tick);
  const nerves = traitOf(state, resident, TRAIT.neuroticism);
  pull(state, resident, RESIDENT_FLOAT.stress, share > 0 ? 1 : 0, share > 0 ? share * (0.5 + nerves) : -share * (1.5 - nerves));
  markDirty(state, resident);
}

/** One event in a resident's life: a line in the log, the mood it leaves, what it does to her nerves, and the row goes out in the answer. */
export function noteEvent(state: CityState, resident: number, code: number, subject: number, tick: number): void {
  addStress(state, resident, EVENT_STRESS[code]!, tick);
  logHistory(state, resident, code, subject, tick);
  setMoodEvent(state, resident, code, tick);
  markDirty(state, resident);
}

/** Something of an evening out or a walk home: a line, a mood and what it does to her nerves as an event has them, but no grudge is forgotten over it (`setVisitMood`). */
export function noteMoment(state: CityState, resident: number, code: number, subject: number, tick: number): void {
  addStress(state, resident, EVENT_STRESS[code]!, tick);
  logHistory(state, resident, code, subject, tick);
  setVisitMood(state, resident, code, tick);
  markDirty(state, resident);
}

/** A black eye from a blow that lands at `tick`, a bandage from `tick` on, a broken bone in plaster. */
export function bruise(state: CityState, resident: number, tick: number): void {
  state.ints[resident * RESIDENT_INT_STRIDE + RESIDENT_INT.blackEyeUntilTick] = tick + BLACK_EYE_TICKS;
}

export function bandage(state: CityState, resident: number, tick: number): void {
  state.ints[resident * RESIDENT_INT_STRIDE + RESIDENT_INT.bandageUntilTick] = tick + BANDAGE_TICKS;
}

export function setInPlaster(state: CityState, resident: number, tick: number): void {
  state.ints[resident * RESIDENT_INT_STRIDE + RESIDENT_INT.plasterUntilTick] = tick + PLASTER_TICKS;
}
