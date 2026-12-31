import { detCos, detSin } from "../../kernel/physics-core.js";
import { clamp01 } from "../../kernel/scalar.ts";
import { mix, unit } from "../scenery-field.ts";

/** What the player may pick; a choice's place in the list is its code on the wire, so new ones go at the end. */
export const WEATHER_CHOICES = ["auto", "clear", "rain", "storm", "fog", "sleet", "ice", "snow"] as const;
export type WeatherChoice = (typeof WEATHER_CHOICES)[number];
/** What a course's setup offers: its clear sky is `auto`, which leaves the city its own weather. */
export const COURSE_WEATHERS = WEATHER_CHOICES.filter((choice) => choice !== "clear");
export const courseWeatherName = (choice: WeatherChoice): string => (choice === "auto" ? "Clear" : choice.replace(/^./, (letter) => letter.toUpperCase()));

/** Shares, 0 to 1. `rain`: how hard anything falls, `flakes` how much of it is snow; `cover`: clouds, overcast at 1; `wet`: the water on the ground, frozen or not, `ice` what of it is a glaze; `snow`: what lies; `cold`: 1 the coldest night of the coldest day. */
export type Weather = { rain: number; flakes: number; storm: number; fog: number; cover: number; wind: number; wet: number; ice: number; snow: number; cold: number };

export function newWeather(): Weather {
  return { rain: 0, flakes: 0, storm: 0, fog: 0, cover: 0, wind: 0, wet: 0, ice: 0, snow: 0, cold: 0 };
}

/** Everything here is in game minutes. */
const HOUR = 60;
const DAY = 24 * HOUR;
/** Each stretch of this many game minutes has one bad spell or none, whole within it. */
const STRETCH = 5 * HOUR;
const SPELL_CHANCE = 0.8;
const SHORTEST = 1 * HOUR;
const LONGEST = 4 * HOUR;
/** Short spells are commoner than long ones: the share of a length that goes by the draw, the rest by its square. No power is taken: browsers round one differently, and the city's people go by the rain. */
const LENGTH_EVEN = 0.6;
/** A city opens a game day old: no cloud before noon of the first day anybody sees. */
const CLEAR_UNTIL = DAY + DAY / 2;
/** Fog comes to spells that start in these hours (game time), and seldom to others. */
const FOG_HOURS = { from: 3 * HOUR, to: 8 * HOUR } as const;
const FOG_CHANCE = { morning: 0.65, other: 0.03 } as const;
const STORM_CHANCE = 0.12;
/** Game minutes: rain comes on and stops, fog rolls in and lifts, clouds gather before the rain and break after it, the ground fills and dries, snow covers it and melts. */
const RAMP = { rain: 15, fog: 40, clouds: 30, fill: 12, dry: 80, cover: 60, melt: 10 * HOUR } as const;
/** What is left of a spell is gone this many stretches after its own. */
const LINGERS = Math.ceil(RAMP.melt / STRETCH);
/** The lightest rain of a spell that is no storm, and what the heaviest has over it. */
const RAIN = { least: 0.35, more: 0.45 } as const;
const COVER = { rain: 0.85, storm: 1, fog: 0.6 } as const;
const WIND = { calm: 0.1, breeze: 0.25, rain: 0.4, storm: 0.85, turns: 3 * HOUR } as const;
/** How cold it is by the day (drawn) and by the hour, coldest at `at`. */
const COLD = { base: 0.3, day: 0.5, night: 0.2, at: 5 * HOUR } as const;
/** The cold at which the ground begins to freeze what falls and does so wholly; then sleet begins, and nothing but snow falls (it leaves no ice). */
const FREEZES = { from: 0.55, to: 0.65 } as const;
const SNOWS = { from: 0.65, to: 0.75 } as const;
const SALT = { spell: 0x3c6ef372, wind: 0x510e527f, cold: 0x1f83d9ab, stroke: 0x5be0cd19 } as const;
const DRAW = { any: 1, lasts: 2, starts: 3, kind: 4, heavy: 5 } as const;

/** Lightning falls once the storm is this far on (0 to 1). */
export const STORM_BREAKS = 0.4;
/** Crowd seconds: a storm has one stroke of lightning or none in each turn of `every`, within its first `within`, so no two are nearer than the rest of a turn: no strobe. */
const STROKE = { every: 9, within: 4, chance: 0.75 } as const;
/** The farthest (m) from the city's middle a stroke falls. */
export const STROKE_REACH = 3200;
/** The nearest (m), and the farthest whose bolt is ever seen; the others light the clouds. */
const STROKE_FAR = { least: 260, seen: 1100 } as const;

const FORCED: Record<Exclude<WeatherChoice, "auto">, Omit<Weather, "cold">> = {
  clear: { rain: 0, flakes: 0, storm: 0, fog: 0, cover: 0, wind: 0.15, wet: 0, ice: 0, snow: 0 },
  rain: { rain: 0.65, flakes: 0, storm: 0, fog: 0, cover: COVER.rain, wind: WIND.rain, wet: 1, ice: 0, snow: 0 },
  storm: { rain: 1, flakes: 0, storm: 1, fog: 0, cover: COVER.storm, wind: WIND.storm, wet: 1, ice: 0, snow: 0 },
  fog: { rain: 0, flakes: 0, storm: 0, fog: 1, cover: COVER.fog, wind: 0.05, wet: 0, ice: 0, snow: 0 },
  sleet: { rain: 0.65, flakes: 0.5, storm: 0, fog: 0, cover: COVER.rain, wind: WIND.rain, wet: 0.75, ice: 0.5, snow: 0.3 },
  ice: { rain: 0.5, flakes: 0, storm: 0, fog: 0, cover: COVER.rain, wind: WIND.rain, wet: 1, ice: 1, snow: 0 },
  snow: { rain: 0.8, flakes: 1, storm: 0, fog: 0, cover: COVER.rain, wind: WIND.breeze, wet: 0, ice: 0, snow: 1 },
};

/** The weather `choice` holds whatever the clock says; auto, on a course with no clock of its own, is clear. */
export function heldWeather(choice: WeatherChoice): Omit<Weather, "cold"> {
  return FORCED[choice === "auto" ? "clear" : choice];
}

function smooth(share: number): number {
  const t = clamp01(share);
  return t * t * (3 - 2 * t);
}

/** A value drawn afresh every `each` minutes, smooth between the draws. */
function wander(seed: number, minute: number, each: number): number {
  const at = Math.floor(minute / each);
  const from = unit(mix(seed, at));
  return from + (unit(mix(seed, at + 1)) - from) * smooth(minute / each - at);
}

function coldAt(seed: number, minute: number): number {
  const night = 0.5 + 0.5 * detCos((2 * Math.PI * (minute - COLD.at)) / DAY);
  return clamp01(COLD.base + COLD.day * (2 * wander(seed ^ SALT.cold, minute, DAY) - 1) + COLD.night * night);
}

/** Between two hours the cold rises over both by less than this. */
const HOURLY_MISS = 0.005;

/** Whether it is cold enough for the ground to freeze at any time in the `hours` game hours after hour `hour` of the city of `seed`. */
export function freezesWithin(seed: number, hour: number, hours: number): boolean {
  for (let at = hour; at <= hour + hours; at++) if (coldAt(seed, at * HOUR) > FREEZES.from - HOURLY_MISS) return true;
  return false;
}

/** Whether `choice` lays ice or snow on the ground, whatever the clock says. */
export function fallsFrozen(choice: WeatherChoice): boolean {
  return choice !== "auto" && (FORCED[choice].ice > 0 || FORCED[choice].snow > 0);
}

/** How much of what falls at this cold is snow. */
function flakesAt(cold: number): number {
  return smooth((cold - SNOWS.from) / (SNOWS.to - SNOWS.from));
}

/** Raises `out` to what the spell of stretch `stretch`, if it has one, brings at `minute`. */
function addSpell(seed: number, stretch: number, minute: number, out: Weather): void {
  const key = mix(seed ^ SALT.spell, stretch);
  const length = unit(mix(key, DRAW.lasts));
  const lasts = SHORTEST + (LONGEST - SHORTEST) * length * (LENGTH_EVEN + (1 - LENGTH_EVEN) * length);
  const starts = stretch * STRETCH + (STRETCH - lasts) * unit(mix(key, DRAW.starts));
  if (unit(mix(key, DRAW.any)) >= SPELL_CHANCE || starts - RAMP.clouds < CLEAR_UNTIL) return;
  const since = minute - starts;
  const left = lasts - since;
  const kind = unit(mix(key, DRAW.kind));
  const startsAt = starts % DAY;
  if (kind < (startsAt >= FOG_HOURS.from && startsAt < FOG_HOURS.to ? FOG_CHANCE.morning : FOG_CHANCE.other)) {
    const thick = smooth(since / RAMP.fog) * smooth(left / RAMP.fog);
    out.fog = Math.max(out.fog, thick);
    out.cover = Math.max(out.cover, COVER.fog * thick);
    return;
  }
  const isStorm = kind > 1 - STORM_CHANCE;
  const falling = smooth(since / RAMP.rain) * smooth(left / RAMP.rain);
  const clouds = smooth(1 + since / RAMP.clouds) * smooth(1 + left / RAMP.clouds);
  out.rain = Math.max(out.rain, falling * (isStorm ? 1 : RAIN.least + RAIN.more * unit(mix(key, DRAW.heavy))));
  if (isStorm) out.storm = Math.max(out.storm, falling);
  out.cover = Math.max(out.cover, clouds * (isStorm ? COVER.storm : COVER.rain));
  out.wind = Math.max(out.wind, clouds * (isStorm ? WIND.storm : WIND.rain));
  out.wet = Math.max(out.wet, smooth(since / RAMP.fill) * smooth(1 + left / RAMP.dry));
  // By the cold in the middle of the spell: what lay would come and go with the hour's.
  out.snow = Math.max(out.snow, flakesAt(coldAt(seed, starts + lasts / 2)) * smooth(Math.min(since, lasts) / RAMP.cover) * smooth(1 + left / RAMP.melt));
}

/** A stroke of lightning: the crowd second it falls at, where (m), and whether its bolt is seen. */
export type Stroke = { at: number; x: number; z: number; hasBolt: boolean };

/** Whether a storm over the city of `seed` has a stroke in the turn that crowd second `seconds` is in, and `out` = it: the same on every machine. */
export function strokeAt(seed: number, seconds: number, out: Stroke): boolean {
  const turn = Math.floor(seconds / STROKE.every);
  const key = mix(seed ^ SALT.stroke, turn);
  if (unit(mix(key, DRAW.any)) >= STROKE.chance) return false;
  const bearing = 2 * Math.PI * unit(mix(key, DRAW.kind));
  // Most fall far off: the square of the draw.
  const near = unit(mix(key, DRAW.heavy));
  const far = STROKE_REACH - (STROKE_REACH - STROKE_FAR.least) * near * near;
  out.at = turn * STROKE.every + STROKE.within * unit(mix(key, DRAW.starts));
  out.x = far * detSin(bearing);
  out.z = far * detCos(bearing);
  out.hasBolt = far <= STROKE_FAR.seen;
  return true;
}

/**
 * `out` = the weather of the city of `seed` at `minute`, game minutes since midnight of its first day: a function of these alone, so every machine in a room has the same with nothing sent.
 * A `choice` other than auto holds that weather whatever the clock says.
 */
export function weatherAt(seed: number, minute: number, choice: WeatherChoice, out: Weather): Weather {
  out.cold = coldAt(seed, minute);
  if (choice !== "auto") return Object.assign(out, FORCED[choice]);
  out.rain = out.storm = out.fog = out.cover = out.wet = out.snow = 0;
  out.wind = WIND.calm + WIND.breeze * wander(seed ^ SALT.wind, minute, WIND.turns);
  const stretch = Math.floor(minute / STRETCH);
  for (let near = stretch - LINGERS; near <= stretch + 1; near++) addSpell(seed, near, minute, out);
  out.flakes = flakesAt(out.cold);
  // Under snow there is no water to shine or to freeze.
  out.wet *= 1 - out.snow;
  out.ice = out.wet * smooth((out.cold - FREEZES.from) / (FREEZES.to - FREEZES.from)) * (1 - out.flakes);
  // No thunder in snow.
  out.storm *= 1 - out.flakes;
  return out;
}
