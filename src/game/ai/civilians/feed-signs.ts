import { SECTOR } from "../../world/openworld/walk-graph.ts";
import { PLACE_NAMES } from "./civilian-cast.ts";
import { HISTORY_FIELD, HISTORY_FIELDS, LOG_LINES, NEVER_TICK, NO_PLACE, RESIDENT_INT, RESIDENT_INT_STRIDE, SPECIES, TICKS_PER_GAME_HOUR } from "./civilian-constants.ts";
import type { CityState } from "./civilian-state.ts";
import { traitOf } from "./civilian-traits.ts";
import { ANYONE, AT, LOG_SHOWN, SIGN, WALK_SHOWN, type Raise, type Shown } from "./feed-shown.ts";
import { LOG_EVENTS, NEEDS, PURPOSES, SIGN_CALL, SIGN_SPOT, SIGN_SPOTS, SIGNS } from "./resident-spine.ts";
import { isHourIn } from "./society-venues.ts";

const SIGN_ROWS = Object.values(SIGNS);
/** Slots a place has in `CityState.signOf`: one a spot. */
export const SIGN_SPOT_COUNT = Object.keys(SIGN_SPOTS).length;

const SHOWN: Readonly<Record<string, Shown | undefined>> = { ...LOG_SHOWN, ...WALK_SHOWN };
const NOTHING: Shown = {};
/** What each life log code leaves, the events first and then the walks, as the codes run. */
const SHOWN_BY_CODE: readonly Shown[] = [...Object.keys(LOG_EVENTS), ...Object.keys(NEEDS), ...Object.keys(PURPOSES)].map((id) => SHOWN[id] ?? NOTHING);

function intAt(state: CityState, resident: number, field: number): number {
  return state.ints[resident * RESIDENT_INT_STRIDE + field]!;
}

/** The pirate radio's place in the cast, or none. */
export function radioRole(state: CityState): number {
  // Asked in every frame of whoever is up by the mast: no function made for it.
  for (let role = 0; role < state.cast.length; role++) if (state.cast[role]!.member.trait === "radio") return role;
  return -1;
}

/** The house the pirate radio broadcasts from, or none. */
export function radioHome(state: CityState): number {
  return state.cast[radioRole(state)]?.home ?? NO_PLACE;
}

/** Whether `sign` is up at `place` at `tick`, at whatever hours it is seen. */
export function isSignUp(state: CityState, place: number, sign: number, tick: number): boolean {
  const slot = place * SIGN_SPOT_COUNT + SIGN_ROWS[sign]!.spot;
  return place !== NO_PLACE && state.signOf[slot] === sign && state.signUntil[slot]! > tick;
}

/** Whether the pirate radio is off the air at `tick`: its mast is dark, the police have been, or its block has no power. */
export function isRadioDark(state: CityState, tick: number): boolean {
  const home = radioHome(state);
  return isSignUp(state, home, SIGN.darkMast, tick) || isSignUp(state, home, SIGN.policeNotice, tick) || (home >= 0 && state.power.isDark(state.power.blockAt(state.index.placeX[home]!, state.index.placeZ[home]!), tick));
}

function placeFor(state: CityState, resident: number, at: number, subject: number): number {
  if (at === AT.there) return subject;
  if (at === AT.radio) return radioHome(state);
  return intAt(state, resident, at === AT.work ? RESIDENT_INT.work : RESIDENT_INT.home);
}

function isSignPlace(state: CityState, place: number): boolean {
  return place >= 0 && place < state.index.placeCount && state.index.doorNode[place]! >= 0;
}

function put(state: CityState, slot: number, sign: number, until: number): void {
  if (state.signOf[slot] === sign && state.signUntil[slot] === until) return;
  state.signOf[slot] = sign;
  state.signUntil[slot] = until;
  state.signVersion++;
  if (state.signMark[slot] === 1) return;
  state.signMark[slot] = 1;
  state.signChanges[state.signChangeCount++] = slot;
}

/** Puts `sign` up at `place` from `tick`, in place of what holds its spot, except that one that stands for good gives way to none that comes down again, and one the neighbours answer to to no other kind (washing does not end a party); nothing at a place with no door on the walk graph. */
export function raiseSign(state: CityState, place: number, sign: number, tick: number): void {
  if (!isSignPlace(state, place)) return;
  const { spot, hours, call } = SIGN_ROWS[sign]!;
  const slot = place * SIGN_SPOT_COUNT + spot;
  if (hours !== 0 && state.signUntil[slot] === NEVER_TICK) return;
  if (call === SIGN_CALL.none && SIGN_ROWS[state.signOf[slot]!]!.call !== SIGN_CALL.none && state.signUntil[slot]! > tick) return;
  put(state, slot, sign, hours === 0 ? NEVER_TICK : tick + hours * TICKS_PER_GAME_HOUR);
}

/** Takes `sign` down at `place` if it is what hangs in its spot. */
export function lowerSign(state: CityState, place: number, sign: number): void {
  if (!isSignPlace(state, place)) return;
  const slot = place * SIGN_SPOT_COUNT + SIGN_ROWS[sign]!.spot;
  if (state.signOf[slot] === sign) put(state, slot, SIGN.none, 0);
}

function isFor(state: CityState, resident: number, row: Raise): boolean {
  if (row.gender !== ANYONE && row.gender !== intAt(state, resident, RESIDENT_INT.gender)) return false;
  if (row.trait === ANYONE) return true;
  const trait = traitOf(state, resident, row.trait);
  return intAt(state, resident, RESIDENT_INT.species) === SPECIES.person && trait >= row.from && trait <= row.to;
}

/** Puts up what line `code` of `resident`'s life log leaves in the street (`subject`: the line's place or name). */
export function raiseFeedSigns(state: CityState, resident: number, code: number, subject: number, tick: number): void {
  const { signs, lowers } = SHOWN_BY_CODE[code]!;
  if (lowers !== undefined) lowerSign(state, placeFor(state, resident, lowers.at, subject), lowers.sign);
  if (signs === undefined) return;
  for (let at = 0; at < signs.length; at++) {
    const row = signs[at]!;
    if (isFor(state, resident, row)) raiseSign(state, placeFor(state, resident, row.at, subject), row.sign, tick);
  }
}

/** What always hangs at a trade in another's building, by its sector. */
const TRADE_SIGNS: Readonly<Record<string, readonly number[] | undefined>> = {
  [SECTOR.art]: [SIGN.studioDark],
  [SECTOR.club]: [SIGN.clubSign, SIGN.rope],
  [SECTOR.redLamp]: [SIGN.redLamp],
  [SECTOR.shelter]: [SIGN.shelterBoard],
};

/** The signs that stand for good: the pirate radio's mast, Sal's coop, and what hangs at the trades in the shops' buildings. */
export function raiseStandingSigns(state: CityState): void {
  raiseSign(state, radioHome(state), SIGN.mast, 0);
  raiseSign(state, state.index.placeByName.get(PLACE_NAMES.salCoop) ?? NO_PLACE, SIGN.coop, 0);
  for (const [place, { host, sector }] of state.map.places.entries()) {
    if (host !== undefined) for (const sign of TRADE_SIGNS[sector] ?? []) raiseSign(state, place, sign, 0);
  }
}

/** The sign seen in `slot` (a place's spots in a row, `SIGN_SPOT_COUNT` a place) at `tick`, in hour `hour` of the day; 0 for none. */
export function signAt(state: CityState, slot: number, tick: number, hour: number): number {
  const sign = state.signOf[slot]!;
  if (sign === SIGN.none || state.signUntil[slot]! <= tick) return SIGN.none;
  const { by } = SIGN_ROWS[sign]!;
  return by === null || isHourIn(hour, by[0], by[1]) ? sign : SIGN.none;
}

/** Whether a sign up at `place` draws `call` (`SIGN_CALL`) from the neighbours, at any hour: a party still angers them the morning after. */
export function placeCalls(state: CityState, place: number, call: number, tick: number): boolean {
  for (let slot = place * SIGN_SPOT_COUNT; slot < (place + 1) * SIGN_SPOT_COUNT; slot++) {
    if (SIGN_ROWS[state.signOf[slot]!]!.call === call && state.signUntil[slot]! > tick) return true;
  }
  return false;
}

/** Whether music plays at `place`: a party's lights are lit. */
export function isLoud(state: CityState, place: number, tick: number, hour: number): boolean {
  const first = place * SIGN_SPOT_COUNT;
  return signAt(state, first + SIGN_SPOT.line, tick, hour) === SIGN.party || signAt(state, first + SIGN_SPOT.roof, tick, hour) === SIGN.deckLights;
}

/** The slots of the signs seen at `place`, for the look-at panel. */
export function signsSeen(state: CityState, place: number, tick: number, hour: number): number[] {
  const slots: number[] = [];
  for (let slot = place * SIGN_SPOT_COUNT; slot < (place + 1) * SIGN_SPOT_COUNT; slot++) if (signAt(state, slot, tick, hour) !== SIGN.none) slots.push(slot);
  return slots;
}

/** What the sign in `slot` is, in words. */
export function signWords(state: CityState, slot: number): string {
  return SIGN_ROWS[state.signOf[slot]!]!.words;
}

/** A line of somebody's life log. */
type LogLine = { resident: number; code: number; subject: number; tick: number };

/** The first line logged at `tick` in anybody's life log that `isIt` says yes to; null for none, or once the log has lost it. */
export function findLogLine(state: CityState, tick: number, isIt: (line: LogLine) => boolean): LogLine | null {
  for (let resident = 0; resident < state.capacity; resident++) {
    const log = resident * RESIDENT_INT_STRIDE + RESIDENT_INT.history;
    for (let at = 0; at < Math.min(intAt(state, resident, RESIDENT_INT.historyHead), LOG_LINES); at++) {
      if (state.ints[log + at * HISTORY_FIELDS + HISTORY_FIELD.tick] !== tick) continue;
      const line = { resident, code: state.ints[log + at * HISTORY_FIELDS + HISTORY_FIELD.code]!, subject: state.ints[log + at * HISTORY_FIELDS + HISTORY_FIELD.subject]!, tick };
      if (isIt(line)) return line;
    }
  }
  return null;
}

/** The line that put the sign in `slot` up (`raiseFeedSigns`, at the line's own tick); null for one that stands for good or that no line put up. */
export function signCause(state: CityState, slot: number): LogLine | null {
  const sign = state.signOf[slot]!;
  const { hours } = SIGN_ROWS[sign]!;
  if (hours === 0) return null;
  const place = Math.floor(slot / SIGN_SPOT_COUNT);
  return findLogLine(state, state.signUntil[slot]! - hours * TICKS_PER_GAME_HOUR, ({ resident, code, subject }) => SHOWN_BY_CODE[code]!.signs?.some((row) => row.sign === sign && placeFor(state, resident, row.at, subject) === place && isFor(state, resident, row)) === true);
}
