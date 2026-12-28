import { newWeather, WEATHER_CHOICES, weatherAt } from "../../world/openworld/weather.ts";
import { gameTickOf, ticksIntoHour } from "./civilian-clock.ts";
import { NEED, PURPOSE, RESIDENT_INT, RESIDENT_INT_STRIDE, TICKS_PER_GAME_HOUR, TICKS_PER_GAME_MINUTE } from "./civilian-constants.ts";
import { markDirty, type CityState } from "./civilian-state.ts";

/** Rain harder than this (0 to 1) keeps people off their stoops. */
const RAINS_FROM = 0.2;
/** Somebody alone on an errand of her own walks this many times her pace in it. */
const RAIN_HASTE = 1.3;
/** Whoever it catches sitting or standing about outside goes in within this many ticks, one after another. */
const IN_WITHIN_TICKS = 8;

/** What nobody does in the rain: sitting out on the stoop or by a shop, chatting at a door, hanging about. */
const IN_THE_OPEN: ReadonlySet<number> = new Set([PURPOSE.stoopSit, PURPOSE.stoopTalk, PURPOSE.loiter, PURPOSE.askChange]);

const sky = newWeather();

function rainsOn({ seed, startHour, weather }: CityState, tick: number): boolean {
  return weatherAt(seed, gameTickOf(tick, startHour) / TICKS_PER_GAME_MINUTE, WEATHER_CHOICES[weather] ?? "auto", sky).rain > RAINS_FROM;
}

/** An answer kept, and what it was the answer to: a tick asks hundreds of times, the drawing for everybody every frame. */
type Asked = { seed: number; startHour: number; weather: number; tick: number; rains: boolean };
const ofTick: Asked = { seed: 0, startHour: 0, weather: -1, tick: 0, rains: false };
const ofHour: Asked = { ...ofTick };

/** Whether `asked` is the answer for `state` at `tick`; if not, it is from now on, once `rains` is written. */
function isAnswered(asked: Asked, { seed, startHour, weather }: CityState, tick: number): boolean {
  if (asked.tick === tick && asked.weather === weather && asked.seed === seed && asked.startHour === startHour) return true;
  asked.tick = tick;
  asked.weather = weather;
  asked.seed = seed;
  asked.startHour = startHour;
  return false;
}

/** Whether it rains on the city at `tick`: from its seed, its clock and the host's pick alone, so every machine's people know it at the same tick. */
export function rainsAt(state: CityState, tick: number): boolean {
  if (!isAnswered(ofTick, state, tick)) ofTick.rains = rainsOn(state, tick);
  return ofTick.rains;
}

/**
 * Whether it rains at the start, in the middle or at the end of the game hour `tick` is in (no spell is shorter than an hour): what is done by the hour is not begun in it.
 * shortcut: rain the host picks in the middle of an hour has whoever is up on a roof inside at once, with no stairs; time them from the pick when that is seen.
 */
export function rainsInHour(state: CityState, tick: number): boolean {
  const from = tick - ticksIntoHour(tick, state.startHour);
  if (!isAnswered(ofHour, state, from)) ofHour.rains = rainsOn(state, from) || rainsOn(state, from + TICKS_PER_GAME_HOUR / 2) || rainsOn(state, from + TICKS_PER_GAME_HOUR);
  return ofHour.rains;
}

/** How many times her pace somebody alone who sets out at `tick` walks. */
export function hasteAt(state: CityState, tick: number): number {
  return rainsAt(state, tick) ? RAIN_HASTE : 1;
}

/** Whether `place` is a deck on a roof, where there is nothing overhead. */
function isDeck(state: CityState, place: number): boolean {
  return state.map.places[place]?.onRowhomeRoof === true;
}

/** Whether the rain at `tick` shuts `place`: a deck on a roof. */
export function isRainedShut(state: CityState, place: number, tick: number): boolean {
  return isDeck(state, place) && rainsAt(state, tick);
}

/** Whether `resident` is out in the open where she is: about the street or on a stoop, or a guest on a deck. Its staff is not: a shift cut short takes its people from the cars about town (`canDriveAbout`). */
function isOutInIt(state: CityState, resident: number): boolean {
  const base = resident * RESIDENT_INT_STRIDE;
  const purpose = state.ints[base + RESIDENT_INT.legPurpose]!;
  return IN_THE_OPEN.has(purpose) || (purpose !== NEED.work && isDeck(state, state.ints[base + RESIDENT_INT.place]!));
}

/** Whether `purpose` is one the rain at `tick` keeps people from. */
export function isRainedOff(state: CityState, purpose: number, tick: number): boolean {
  return IN_THE_OPEN.has(purpose) && rainsAt(state, tick);
}

/** Once a game minute of rain: whoever is out in it (`isOutInIt`) thinks again within a few seconds, and finds nothing to do out there. */
export function callIn(state: CityState, tick: number): void {
  if (tick % TICKS_PER_GAME_MINUTE !== 0 || !rainsAt(state, tick)) return;
  const { ints } = state;
  for (let resident = 0; resident < state.capacity; resident++) {
    const base = resident * RESIDENT_INT_STRIDE;
    if (ints[base + RESIDENT_INT.alive] === 0 || ints[base + RESIDENT_INT.arriveTick]! > tick || !isOutInIt(state, resident)) continue;
    const soon = tick + 1 + (resident % IN_WITHIN_TICKS);
    if (ints[base + RESIDENT_INT.nextDecisionTick]! <= tick + IN_WITHIN_TICKS) continue;
    ints[base + RESIDENT_INT.nextDecisionTick] = soon;
    markDirty(state, resident);
  }
}
