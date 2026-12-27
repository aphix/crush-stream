import { GRAVE_MAX, MOURNER_SPOTS, MOURNER_WAY, mournerWay, mournerWays } from "../../world/openworld/graveyard.ts";
import { ALONE_AGE, birthDayFor } from "./civilian-ages.ts";
import { PLACE_NAMES } from "./civilian-cast.ts";
import { dayOf, hourOfDay } from "./civilian-clock.ts";
import {
  DECISION_HZ,
  FLAG,
  GENDER,
  GRAVE_FIELD,
  GRAVE_FIELDS,
  NEVER_TICK,
  NO_PLACE,
  PURPOSE,
  RESIDENT_FLOAT,
  RESIDENT_FLOAT_STRIDE,
  RESIDENT_INT,
  RESIDENT_INT_STRIDE,
  SPECIES,
  STREAM,
  TICKS_PER_GAME_DAY,
  TICKS_PER_GAME_HOUR,
  TICKS_PER_GAME_MINUTE,
} from "./civilian-constants.ts";
import { residentDraws } from "./civilian-draws.ts";
import { EVENT_CODE, FEMALE_NAMES, MALE_NAMES, packName } from "./civilian-names.ts";
import { sendResidentTo } from "./civilian-plan.ts";
import { markDirty, residentName, type CityState } from "./civilian-state.ts";
import { longestWalkOutTicks } from "./society-aisle.ts";
import { isMourning } from "./society-family.ts";
import { walkMetres } from "./society-cars.ts";
import { drawFamilyName, drawGender } from "./society.ts";
import { ageOf, noteEvent } from "./society-day.ts";

/** Funerals are held on the hour between these, one at a time, from the day after a death on; each lasts this many game minutes. */
const FUNERAL_FROM_HOUR = 11;
const FUNERAL_LAST_HOUR = 16;
const FUNERAL_MINUTES = 60;
/** The family mourns this many game days; this many friends come to the funeral. */
const MOURNING_DAYS = 2;
const FRIENDS = 4;
/** The stones that stand in the graveyard when a city begins, of people who died in the years before. */
const OLD_STONES = 14;
const OLD_STONE_YEARS = 40;
const OLD_STONE_AGE = 60;
const OLD_STONE_AGE_SPAN = 35;

function intAt(state: CityState, resident: number, field: number): number {
  return state.ints[resident * RESIDENT_INT_STRIDE + field]!;
}

/** Where grave `serial` (counted from the city's first) is kept in `CityState.graves`: the oldest gives its row and its stone's spot to the newest. */
export function graveRow(serial: number): number {
  return (serial % GRAVE_MAX) * GRAVE_FIELDS;
}

function dig(state: CityState, name: number, bornDay: number, diedDay: number, funeralTick: number, home: number): number {
  const serial = state.graveCount++;
  const row = graveRow(serial);
  state.graves[row + GRAVE_FIELD.name] = name;
  state.graves[row + GRAVE_FIELD.bornDay] = bornDay;
  state.graves[row + GRAVE_FIELD.diedDay] = diedDay;
  state.graves[row + GRAVE_FIELD.funeralTick] = funeralTick;
  state.graves[row + GRAVE_FIELD.home] = home;
  state.gravesDirty = true;
  return serial;
}

/** The old stones of a new city. */
export function layOldStones(state: CityState): void {
  for (let stone = 0; stone < OLD_STONES; stone++) {
    const draw = residentDraws(state.seed, stone, STREAM.grave, 0);
    const gender = drawGender(draw);
    const firstName = Math.floor(draw() * (gender === GENDER.female ? FEMALE_NAMES : MALE_NAMES).length);
    const died = birthDayFor(((OLD_STONES - stone) * OLD_STONE_YEARS) / OLD_STONES, 0);
    dig(state, packName(gender, firstName, drawFamilyName(draw)), birthDayFor(OLD_STONE_AGE + draw() * OLD_STONE_AGE_SPAN, died), died, -1, NO_PLACE);
  }
}

/** The tick of the next free funeral for a death at `tick`: from the next day on, an hour after the last one planned, between the first and the last hour. */
function nextFuneral(state: CityState, tick: number): number {
  const morningOf = (day: number): number => day * TICKS_PER_GAME_DAY + (FUNERAL_FROM_HOUR - state.startHour) * TICKS_PER_GAME_HOUR;
  const last = state.graveCount === 0 ? -1 : state.graves[graveRow(state.graveCount - 1) + GRAVE_FIELD.funeralTick]!;
  const first = morningOf(dayOf(tick, state.startHour) + 1);
  if (last + TICKS_PER_GAME_HOUR <= first) return first;
  return hourOfDay(last, state.startHour) >= FUNERAL_LAST_HOUR ? morningOf(dayOf(last, state.startHour) + 1) : last + TICKS_PER_GAME_HOUR;
}

/** The tick the funeral `resident` is to go to begins, or `NEVER_TICK` when there is none to come or it is over. */
function funeralOf(state: CityState, resident: number, tick: number): number {
  const serial = intAt(state, resident, RESIDENT_INT.funeral);
  if (serial === NO_PLACE || serial < state.graveCount - GRAVE_MAX) return NEVER_TICK;
  const begins = state.graves[graveRow(serial) + GRAVE_FIELD.funeralTick]!;
  return tick < funeralEnd(begins) ? begins : NEVER_TICK;
}

export function funeralEnd(begins: number): number {
  return begins + FUNERAL_MINUTES * TICKS_PER_GAME_MINUTE;
}

/** Decision ticks a mourner takes from the graveyard's gate to her spot at the grave, at her own pace. */
function graveWalkTicks(state: CityState, resident: number, graveyard: number): number {
  const ways = mournerWays(state.map.places[graveyard]!);
  const way = mournerWay(intAt(state, resident, RESIDENT_INT.funeral), intAt(state, resident, RESIDENT_INT.funeralSpot));
  return Math.ceil(((ways[way + MOURNER_WAY.pathMetres]! + ways[way + MOURNER_WAY.rowMetres]!) / state.floats[resident * RESIDENT_FLOAT_STRIDE + RESIDENT_FLOAT.pace]!) * DECISION_HZ);
}

/** Mourners are at the grave this long before the funeral begins, and nobody sets out who would miss more than half of it. */
export const FUNERAL_LEAD_TICKS = 5 * TICKS_PER_GAME_MINUTE;
const LATEST_ARRIVAL_TICKS = (FUNERAL_MINUTES / 2) * TICKS_PER_GAME_MINUTE;

/** The tick `resident` has to leave `from` at for the funeral she is asked to, or `NEVER_TICK` when there is none she can still get to from `tick` on. */
export function funeralLeaveTick(state: CityState, resident: number, from: number, tick: number): number {
  const begins = funeralOf(state, resident, tick);
  const graveyard = state.index.placeByName.get(PLACE_NAMES.graveyard);
  if (begins === NEVER_TICK || graveyard === undefined || from === graveyard) return NEVER_TICK;
  const metres = walkMetres(state, from, graveyard);
  if (metres < 0) return NEVER_TICK;
  const pace = state.floats[resident * RESIDENT_FLOAT_STRIDE + RESIDENT_FLOAT.pace]!;
  const walk = Math.ceil((metres / pace) * DECISION_HZ) + longestWalkOutTicks(state, resident, from) + graveWalkTicks(state, resident, graveyard);
  return tick + walk > begins + LATEST_ARRIVAL_TICKS ? NEVER_TICK : begins - walk - FUNERAL_LEAD_TICKS;
}

/** Whether `resident` has a funeral to go to today: she does not go to work or school first, nor bring a child there. */
export function isFuneralDay(state: CityState, resident: number, tick: number): boolean {
  const begins = funeralOf(state, resident, tick);
  return begins !== NEVER_TICK && dayOf(begins, state.startHour) === dayOf(tick, state.startHour);
}

/** A funeral `resident` is asked to and has to set out for now: she walks to the grave, stands there until it is over and is back at the gate as her stay ends. */
export function attendFuneral(state: CityState, resident: number, tick: number, current: number): boolean {
  if (tick < funeralLeaveTick(state, resident, current, tick)) return false;
  const graveyard = state.index.placeByName.get(PLACE_NAMES.graveyard)!;
  const over = funeralEnd(funeralOf(state, resident, tick)) + graveWalkTicks(state, resident, graveyard);
  if (!sendResidentTo(state, resident, tick, graveyard, PURPOSE.funeral, over - tick)) return false;
  const base = resident * RESIDENT_INT_STRIDE;
  state.ints[base + RESIDENT_INT.nextDecisionTick] = Math.max(state.ints[base + RESIDENT_INT.arriveTick]! + 1, over);
  return true;
}

function isFamilyOf(state: CityState, other: number, dead: number): boolean {
  return intAt(state, other, RESIDENT_INT.partner) === dead || intAt(state, other, RESIDENT_INT.parent) === dead || intAt(state, dead, RESIDENT_INT.parent) === other || intAt(state, other, RESIDENT_INT.home) === intAt(state, dead, RESIDENT_INT.home);
}

/** A friend works where the dead one did, or liked the same place to go. */
function isFriendOf(state: CityState, other: number, dead: number): boolean {
  const work = intAt(state, dead, RESIDENT_INT.work);
  return (work !== NO_PLACE && intAt(state, other, RESIDENT_INT.work) === work) || intAt(state, other, RESIDENT_INT.favouriteHangout) === intAt(state, dead, RESIDENT_INT.favouriteHangout);
}

/** `other` is to stand at grave `serial` at spot `spot`; false when they are `promised` to a funeral still to come, or are a named resident (who keep to their stories) or a small child. */
function invite(state: CityState, other: number, serial: number, spot: number, day: number, promised: boolean): boolean {
  if (promised || spot >= MOURNER_SPOTS || (intAt(state, other, RESIDENT_INT.flags) & FLAG.cast) !== 0 || ageOf(state, other, day) < ALONE_AGE) return false;
  state.ints[other * RESIDENT_INT_STRIDE + RESIDENT_INT.funeral] = serial;
  state.ints[other * RESIDENT_INT_STRIDE + RESIDENT_INT.funeralSpot] = spot;
  markDirty(state, other);
  return true;
}

/** Resident `dead` has died at `tick` (their row still theirs): a grave and a funeral, the family in mourning, and family and friends asked to come. */
export function holdFuneral(state: CityState, dead: number, tick: number): void {
  const day = dayOf(tick, state.startHour);
  const name = residentName(state, dead);
  const serial = dig(state, name, intAt(state, dead, RESIDENT_INT.birthDay), day, nextFuneral(state, tick), intAt(state, dead, RESIDENT_INT.home));
  let spots = 0;
  for (let other = 0; other < state.capacity; other++) {
    if (other === dead || intAt(state, other, RESIDENT_INT.alive) === 0 || intAt(state, other, RESIDENT_INT.species) !== SPECIES.person || !isFamilyOf(state, other, dead)) continue;
    const row = other * RESIDENT_INT_STRIDE;
    if (state.ints[row + RESIDENT_INT.partner] === dead) state.ints[row + RESIDENT_INT.partner] = NO_PLACE;
    if (state.ints[row + RESIDENT_INT.parent] === dead) state.ints[row + RESIDENT_INT.parent] = NO_PLACE;
    // One of the family's own dead goes before a friend's.
    const promised = isMourning(state, other, tick) && funeralOf(state, other, tick) !== NEVER_TICK;
    state.ints[row + RESIDENT_INT.mournUntil] = tick + MOURNING_DAYS * TICKS_PER_GAME_DAY;
    noteEvent(state, other, EVENT_CODE.lostSomeone, name, tick);
    if (invite(state, other, serial, spots, day, promised)) spots++;
  }
  const family = spots;
  for (let other = state.cast.length; other < state.capacity && spots < family + FRIENDS; other++) {
    if (other === dead || intAt(state, other, RESIDENT_INT.alive) === 0 || !isFriendOf(state, other, dead)) continue;
    if (invite(state, other, serial, spots, day, funeralOf(state, other, tick) !== NEVER_TICK)) spots++;
  }
}

/** The home of someone buried, empty since, for somebody new to move into: the longest empty of them, or none. */
export function vacatedHome(state: CityState, tick: number): number {
  for (let serial = Math.max(0, state.graveCount - GRAVE_MAX); serial < state.graveCount; serial++) {
    const home = state.graves[graveRow(serial) + GRAVE_FIELD.home]!;
    if (home !== NO_PLACE && state.graves[graveRow(serial) + GRAVE_FIELD.funeralTick]! < tick && state.occupants[home] === 0 && !state.castHomes.has(home)) return home;
  }
  return NO_PLACE;
}
