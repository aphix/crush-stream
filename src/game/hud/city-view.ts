import { PLAYER_ACTORS } from "../ai/civilians/civilian-constants.ts";
import { hypot2 } from "../kernel/physics-core.js";
import { clamp, wrapPi } from "../kernel/scalar.ts";
import type { CityMarker } from "./city-markers.ts";
import type { CityPlan } from "./city-plan.ts";
import type { SpeedUnit } from "./speed-units.ts";

/** A player in the city by his seat in the room (`actor`), which gives him his color. */
export type CityPlayer = { actor: number; name: string };

/** The open world as the compass, the maps and the senses show it: what does not move every frame. `players`: this machine's own first. `open`: the full map is up. `sensing`: the senses are, or are still fading. `plan`: the drawing of the town, always the same one. */
export type CityHud = { markers: readonly CityMarker[]; players: readonly CityPlayer[]; selected: string | null; open: boolean; sensing: boolean; plan: CityPlan };

/** Colors for the eight seats of a room, told apart on the map's dark ground: a car's own paint may be black, or another's too. */
export const PLAYER_COLORS = ["#f2f1ec", "#4cb8ff", "#ff7a45", "#6fe39a", "#e86fd8", "#f2c14e", "#b69cff", "#5fe0d8"] as const;

/**
 * What moves every frame, as numbers: the camera's bearing, how far the senses are up (0 to 1), where the camera is (`eyeX`, `eyeZ`: what it looks at, the eye itself while it flies free) and 1 in `away`
 * while that is not where this machine's player is, then a row a player. A bearing is in radians, 0 north, clockwise.
 */
export const CITY_VIEW = { bearing: 0, sense: 1, eyeX: 2, eyeZ: 3, away: 4, players: 5, stride: 4, x: 0, z: 1, turn: 2, known: 3 } as const;
export const CITY_VIEW_FLOATS = CITY_VIEW.players + PLAYER_ACTORS * CITY_VIEW.stride;

/** Where the row of player `actor` begins in the view. */
export const viewRow = (actor: number): number => CITY_VIEW.players + actor * CITY_VIEW.stride;

/** The bearing of whoever or whatever faces along (dx, dz): north is -z, east +x. */
export function bearingOf(dx: number, dz: number): number {
  return Math.atan2(dx, -dz);
}

const POINTS = ["N", "NE", "E", "SE", "S", "SW", "W", "NW"] as const;

/** `bearing` in words' letters, to the nearest of eight. */
export function compassPoint(bearing: number): (typeof POINTS)[number] {
  return POINTS[(Math.round((bearing * POINTS.length) / (2 * Math.PI)) + POINTS.length) % POINTS.length]!;
}

/** The compass shows this many degrees across, as the player's own eyes take in: what is beside him is on it, what is behind him is not. */
export const COMPASS_SPAN = 144;
/** A selected place outside the span stays this far (degrees) inside the end it lies beyond. */
const COMPASS_EDGE = 10;

/** How far (degrees) right of straight ahead `bearing` lies for an eye that looks along `ahead`. */
export function offAhead(bearing: number, ahead: number): number {
  return (wrapPi(bearing - ahead) * 180) / Math.PI;
}

/** Where on the compass (0 its left end, 1 its right) something `off` degrees from straight ahead goes; `kept`: it stays on it, at the end it lies beyond. */
export function compassShare(off: number, kept = false): number {
  const most = COMPASS_SPAN / 2 - COMPASS_EDGE;
  return (kept ? clamp(off, -most, most) : off) / COMPASS_SPAN + 0.5;
}

/** Whether the compass is up under the player's setting (null: Auto). A phone has room for it only while it leads somewhere. */
export function isCompassShown(setting: boolean | null, phone: boolean, picked: boolean): boolean {
  return setting ?? (!phone || picked);
}

/** Whether the minimap is up under the player's setting (null: Auto). A phone's corner is full of buttons. */
export function isMinimapShown(setting: boolean | null, phone: boolean): boolean {
  return setting ?? !phone;
}

/** The minimap is a circle this many meters across, about a block and a half; what is kept on its rim lies `margin` m inside it. */
export const MINIMAP = { across: 150, margin: 9 } as const;

/** Where on the minimap (0 to 1 from its left and its top) something (dx, dz) m from its middle goes while the bearing `up` is at its top: at its own place, or, when it is `kept` and lies beyond the rim, on the rim on the way there. */
export function minimapSpot(dx: number, dz: number, up: number, kept: boolean, out: { left: number; top: number; beyond: boolean }): void {
  const { across, margin } = MINIMAP;
  const most = across / 2 - margin;
  const away = hypot2(dx, dz);
  out.beyond = away > most;
  const scale = (kept && out.beyond ? most / away : 1) / across;
  const sin = Math.sin(up);
  const cos = Math.cos(up);
  out.left = 0.5 + (dx * cos + dz * sin) * scale;
  out.top = 0.5 - (dx * sin - dz * cos) * scale;
}

const FEET_PER_METRE = 3.28084;
const METRES_PER_MILE = 1609.344;
/** Distances are told in tens: the last figure of a nearer one would never stand still. */
const STEP = 10;
const FEET_AT_MOST = 1000;
const METRES_AT_MOST = 1000;

/** `metres` in the units of a viewer whose speeds are in `unit`: feet, then miles, or meters, then kilometers. */
export function distanceText(metres: number, unit: SpeedUnit): string {
  if (unit === "mph") {
    const feet = Math.round((metres * FEET_PER_METRE) / STEP) * STEP;
    return feet <= FEET_AT_MOST ? `${feet} ft` : `${(metres / METRES_PER_MILE).toFixed(1)} mi`;
  }
  const tens = Math.round(metres / STEP) * STEP;
  return tens <= METRES_AT_MOST ? `${tens} m` : `${(metres / 1000).toFixed(1)} km`;
}
