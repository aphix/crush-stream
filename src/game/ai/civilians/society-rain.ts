import { newWeather, WEATHER_CHOICES, weatherAt } from "../../world/openworld/weather.ts";
import { PLACE_NAMES } from "./civilian-cast.ts";
import { gameTickOf, ticksIntoHour } from "./civilian-clock.ts";
import { LEAST_RAIN, NEED, PURPOSE, RESIDENT_INT, RESIDENT_INT_STRIDE, TICKS_PER_GAME_HOUR, TICKS_PER_GAME_MINUTE } from "./civilian-constants.ts";
import { markDirty, type CityState } from "./civilian-state.ts";
import { GROUP } from "./society-groups.ts";
import { VENUE } from "./society-venues.ts";

/** Rain or snow harder than this (0 to 1) keeps people off their stoops, and so does a street with more ice than this; children play on in it up to `PLAYS_UP_TO`. */
const RAINS_FROM = LEAST_RAIN;
const PLAYS_UP_TO = 0.55;
const ICY_FROM = 0.3;
/** Somebody alone on an errand of her own walks this many times her pace in it. */
const RAIN_HASTE = 1.3;
/** And over ice, whatever falls, this many. */
const ICE_HASTE = 0.85;
/** Whoever it catches sitting or standing about outside goes in within this many ticks, one after another. */
const IN_WITHIN_TICKS = 8;
/** Two who play catch finish the throw and walk in first. */
const GAME_OVER_TICKS = 12;

/** What nobody does in the rain: sitting out on the stoop, at the kerb or by a shop, chatting at a door, hanging about, driving golf balls off a roof. */
const IN_THE_OPEN: ReadonlySet<number> = new Set([PURPOSE.stoopSit, PURPOSE.stoopTalk, PURPOSE.loiter, PURPOSE.askChange, PURPOSE.roofGolf, PURPOSE.guardSpot]);

const sky = newWeather();

/** What the weather at a tick has people do. */
const OUTDOORS = { fair: 0, rain: 1, ice: 2 } as const;

function outdoorsOn({ seed, startHour, weather }: CityState, tick: number): number {
  const { rain, ice } = weatherAt(seed, gameTickOf(tick, startHour) / TICKS_PER_GAME_MINUTE, WEATHER_CHOICES[weather] ?? "auto", sky);
  if (ice > ICY_FROM) return OUTDOORS.ice;
  return rain > RAINS_FROM ? OUTDOORS.rain : OUTDOORS.fair;
}

const isFoulOn = (state: CityState, tick: number): boolean => outdoorsOn(state, tick) !== OUTDOORS.fair;

/** An answer kept, and what it was the answer to: a tick asks hundreds of times, the drawing for everybody every frame. */
type Asked = { seed: number; startHour: number; weather: number; tick: number; outdoors: number };
const ofTick: Asked = { seed: 0, startHour: 0, weather: -1, tick: 0, outdoors: OUTDOORS.fair };
/** By the hour: whoever is up on a roof asks for the hour she went up in, each frame. */
const HOURS_KEPT = 8;
const ofHour: readonly Asked[] = Array.from({ length: HOURS_KEPT }, () => ({ ...ofTick }));

/** Whether `asked` is the answer for `state` at `tick`; if not, it is from now on, once `outdoors` is written. */
function isAnswered(asked: Asked, { seed, startHour, weather }: CityState, tick: number): boolean {
  if (asked.tick === tick && asked.weather === weather && asked.seed === seed && asked.startHour === startHour) return true;
  asked.tick = tick;
  asked.weather = weather;
  asked.seed = seed;
  asked.startHour = startHour;
  return false;
}

function outdoorsAt(state: CityState, tick: number): number {
  if (!isAnswered(ofTick, state, tick)) ofTick.outdoors = outdoorsOn(state, tick);
  return ofTick.outdoors;
}

/** Whether the weather at `tick` ends a game of children's: heavy rain, thunder or ice. A light rain does not. */
export function isTooWetToPlay({ seed, startHour, weather }: CityState, tick: number): boolean {
  const { rain, storm, ice } = weatherAt(seed, gameTickOf(tick, startHour) / TICKS_PER_GAME_MINUTE, WEATHER_CHOICES[weather] ?? "auto", sky);
  return rain > PLAYS_UP_TO || storm > 0 || ice > ICY_FROM;
}

/** Whether it rains or snows on the city at `tick`, or its streets are iced over: from its seed, its clock and the host's pick alone, so every machine's people know it at the same tick. */
export function rainsAt(state: CityState, tick: number): boolean {
  return outdoorsAt(state, tick) !== OUTDOORS.fair;
}

/**
 * Whether it rains at the start, in the middle or at the end of the game hour `tick` is in (no spell is shorter than an hour): what is done by the hour is not begun in it.
 * shortcut: rain the host picks in the middle of an hour has whoever is up on a roof inside at once, with no stairs; time them from the pick when that is seen.
 */
export function rainsInHour(state: CityState, tick: number): boolean {
  const from = tick - ticksIntoHour(tick, state.startHour);
  const asked = ofHour[Math.floor(from / TICKS_PER_GAME_HOUR) & (HOURS_KEPT - 1)]!;
  if (!isAnswered(asked, state, from)) asked.outdoors = isFoulOn(state, from) || isFoulOn(state, from + TICKS_PER_GAME_HOUR / 2) || isFoulOn(state, from + TICKS_PER_GAME_HOUR) ? OUTDOORS.rain : OUTDOORS.fair;
  return asked.outdoors !== OUTDOORS.fair;
}

/** How many times her pace somebody alone who sets out at `tick` walks. */
export function hasteAt(state: CityState, tick: number): number {
  const outdoors = outdoorsAt(state, tick);
  if (outdoors === OUTDOORS.ice) return ICE_HASTE;
  return outdoors === OUTDOORS.rain ? RAIN_HASTE : 1;
}

/** Whether people go to `place` to be out of doors and there is nothing overhead: a deck on a roof, the park, its court, the garden. The bus stop has a roof, a burial goes on, an alley hides whoever has to hide, and business at Rita's lot goes on. */
function isUnroofed(state: CityState, place: number): boolean {
  const entry = state.map.places[place];
  return entry !== undefined && entry.name !== PLACE_NAMES.repoLot && (entry.onRowhomeRoof === true || (entry.openAir !== undefined && state.venues.venueOf[place] === VENUE.park));
}

/** Whether the rain at `tick` shuts `place` (`isUnroofed`). */
export function isRainedShut(state: CityState, place: number, tick: number): boolean {
  return isUnroofed(state, place) && rainsAt(state, tick);
}

/** Whether `resident` is out in the open where she is: about the street or on a stoop, in an alley for some quiet, or a guest on a deck or in the park. Its staff is not: a shift cut short takes its people from the cars about town (`canDriveAbout`). */
function isOutInIt(state: CityState, resident: number): boolean {
  const base = resident * RESIDENT_INT_STRIDE;
  const purpose = state.ints[base + RESIDENT_INT.legPurpose]!;
  return IN_THE_OPEN.has(purpose) || purpose === NEED.solitude || (purpose !== NEED.work && isUnroofed(state, state.ints[base + RESIDENT_INT.place]!));
}

/** Whether `purpose` is one the rain at `tick` keeps people from. */
export function isRainedOff(state: CityState, purpose: number, tick: number): boolean {
  return IN_THE_OPEN.has(purpose) && rainsAt(state, tick);
}

/** Once a game minute of rain: whoever is out in it (`isOutInIt`) thinks again within a few seconds, and finds nothing to do out there. */
export function callIn(state: CityState, tick: number): void {
  if (tick % TICKS_PER_GAME_MINUTE !== 0 || !rainsAt(state, tick)) return;
  const { ints } = state;
  const isGameOver = isTooWetToPlay(state, tick);
  for (let resident = 0; resident < state.capacity; resident++) {
    const base = resident * RESIDENT_INT_STRIDE;
    if (ints[base + RESIDENT_INT.alive] === 0 || ints[base + RESIDENT_INT.arriveTick]! > tick || !isOutInIt(state, resident)) continue;
    const plays = ints[base + RESIDENT_INT.groupKind] === GROUP.catch;
    // A child who is being fetched goes home with whoever has come for it, not each at a moment of its own.
    if ((plays && !isGameOver) || ints[base + RESIDENT_INT.groupKind] === GROUP.fetched) continue;
    const soon = tick + (plays ? GAME_OVER_TICKS : 1 + (resident % IN_WITHIN_TICKS));
    if (ints[base + RESIDENT_INT.nextDecisionTick]! <= Math.max(soon, tick + IN_WITHIN_TICKS)) continue;
    ints[base + RESIDENT_INT.nextDecisionTick] = soon;
    markDirty(state, resident);
  }
}
