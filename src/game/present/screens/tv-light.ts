import { ceilingOver, isTv, TURN, type Furnishing, type InteriorPlan } from "../../world/openworld/interior-kinds.ts";
import { CHANNEL_COUNT } from "../../world/openworld/screens.ts";
import { SCREEN_GLOW } from "./screen-atlas.ts";

/** The TVs nearest the eye that light their rooms at once. shortcut: a third lit room in view stays by its lamps alone; raise it when homes are seen side by side. */
export const TV_LIGHTS = 2;
/** How strong a TV's light is on what it shines on, and how far (m) from its picture it stops growing. */
export const TV_POWER = 9;
export const TV_NEAR = 0.8;
/** The share of a TV's light that goes straight out of it and not to all sides, and what the lamps of its room are turned down to at night. */
export const TV_AHEAD = 0.7;
export const TV_LAMPS = 0.35;
/** A corner this far (m) past the room's walls, floor or ceiling is still of the room. */
export const TV_SLACK = 0.06;

/** What the rooms' shaders read, in both renderers, four numbers a TV each: its middle (world x, y, z) and its channel, 0 for no TV; the way it faces (world x, z) and its room's floor and ceiling (y); how far its room goes on before it, to its one side and its other (m). */
export const TV_AT = { value: new Float32Array(4 * TV_LIGHTS) };
export const TV_WAY = { value: new Float32Array(4 * TV_LIGHTS) };
export const TV_ROOM = { value: new Float32Array(4 * TV_LIGHTS) };

/** A TV of a plan, in the building's own frame (x toward the street, z across): its middle, the way it faces, and its room as `TV_WAY` and `TV_ROOM` have it. */
export type RoomTv = { readonly level: number; readonly x: number; readonly y: number; readonly z: number; readonly wayX: number; readonly wayZ: number; readonly floor: number; readonly ceiling: number; readonly ahead: number; readonly low: number; readonly high: number };

/** The walls round `f` on its floor, by the way each runs: the nearest before and behind it (deep) and to its sides (across). */
function wallsRound(plan: InteriorPlan, f: Furnishing): { deep0: number; deep1: number; across0: number; across1: number } {
  const room = { deep0: 0, deep1: plan.depth, across0: -plan.width / 2, across1: plan.width / 2 };
  for (const wall of plan.walls) {
    if (wall.level !== f.level) continue;
    if (wall.axis === "across" && wall.from <= f.across && wall.to >= f.across) {
      if (wall.fixed < f.deep) room.deep0 = Math.max(room.deep0, wall.fixed);
      else room.deep1 = Math.min(room.deep1, wall.fixed);
    }
    if (wall.axis === "deep" && wall.from <= f.deep && wall.to >= f.deep) {
      if (wall.fixed < f.across) room.across0 = Math.max(room.across0, wall.fixed);
      else room.across1 = Math.min(room.across1, wall.fixed);
    }
  }
  return room;
}

/** The TVs of `plan`, in the order its furnishings have them. */
export function tvsOf(plan: InteriorPlan): RoomTv[] {
  return plan.furnishings.filter(isTv).map((f) => {
    const { deep0, deep1, across0, across1 } = wallsRound(plan, f);
    const [wayX, wayZ] = f.facing === TURN.front ? [1, 0] : f.facing === TURN.back ? [-1, 0] : f.facing === TURN.right ? [0, 1] : [0, -1];
    // Past the TV to the side `(-wayZ, wayX)`: x falls as the plan goes deeper.
    const sides = wayX === 0 ? [wayZ * (f.deep - deep1), wayZ * (f.deep - deep0)].map((side) => -side) : [wayX * (across0 - f.across), wayX * (across1 - f.across)];
    const ahead = wayX === 0 ? (wayZ > 0 ? across1 - f.across : f.across - across0) : wayX > 0 ? f.deep - deep0 : deep1 - f.deep;
    const floor = plan.floors[f.level]!;
    return { level: f.level, x: plan.depth / 2 - f.deep, y: floor + f.lift + f.height / 2, z: f.across, wayX, wayZ, floor, ceiling: ceilingOver(plan.floors, plan.topCeiling, f.level), ahead, low: Math.min(...sides), high: Math.max(...sides) };
  });
}

/** TV `tv` of a building that stands at (x, z), turned by the angle with this cosine and sine, shows `channel` and is the `slot`th of those that light their rooms. */
export function lightRoom(slot: number, tv: RoomTv, x: number, z: number, cos: number, sin: number, channel: number): void {
  const at = 4 * slot;
  TV_AT.value[at] = cos * tv.x + sin * tv.z + x;
  TV_AT.value[at + 1] = tv.y;
  TV_AT.value[at + 2] = -sin * tv.x + cos * tv.z + z;
  TV_AT.value[at + 3] = channel;
  TV_WAY.value[at] = cos * tv.wayX + sin * tv.wayZ;
  TV_WAY.value[at + 1] = -sin * tv.wayX + cos * tv.wayZ;
  TV_WAY.value[at + 2] = tv.floor;
  TV_WAY.value[at + 3] = tv.ceiling;
  TV_ROOM.value[at] = tv.ahead;
  TV_ROOM.value[at + 1] = tv.low;
  TV_ROOM.value[at + 2] = tv.high;
}

/** No TV lights a room from the `slot`th on. */
export function darkenRooms(slot: number): void {
  for (let at = slot; at < TV_LIGHTS; at++) TV_AT.value[4 * at + 3] = 0;
}

/** How far a chest is taken to face a TV: whoever is in its room is mostly turned to it. */
const CHEST_FACES = 0.7;

/** `TV_LIGHT_GLSL`'s `tvLight` on somebody's chest at `at` (x, y, z in the world), into `out`. */
export function tvLightAt(at: Float32Array, out: Float32Array): void {
  out.fill(0);
  for (let slot = 0; slot < 4 * TV_LIGHTS; slot += 4) {
    const channel = TV_AT.value[slot + 3]!;
    if (channel < 0.5) continue;
    const x = at[0]! - TV_AT.value[slot]!;
    const y = at[1]! - TV_AT.value[slot + 1]!;
    const z = at[2]! - TV_AT.value[slot + 2]!;
    const wayX = TV_WAY.value[slot]!;
    const wayZ = TV_WAY.value[slot + 1]!;
    const ahead = x * wayX + z * wayZ;
    const side = z * wayX - x * wayZ;
    if (ahead < -0.2 - TV_SLACK || ahead > TV_ROOM.value[slot]! + TV_SLACK || side < TV_ROOM.value[slot + 1]! - TV_SLACK || side > TV_ROOM.value[slot + 2]! + TV_SLACK) continue;
    if (at[1]! < TV_WAY.value[slot + 2]! - TV_SLACK || at[1]! > TV_WAY.value[slot + 3]! + TV_SLACK) continue;
    const away2 = Math.max(0.0025, x * x + y * y + z * z);
    const lit = (CHEST_FACES * TV_POWER * (1 - TV_AHEAD + TV_AHEAD * Math.max(0, ahead / Math.sqrt(away2)))) / (away2 + TV_NEAR);
    for (let part = 0; part < 3; part++) out[part] = out[part]! + SCREEN_GLOW.value[3 * channel + part]! * lit;
    out[3] = 1;
  }
  for (let part = 0; part < 3; part++) out[part] = 1 - Math.exp(-out[part]!);
}

/** The uniforms of `TV_LIGHT_GLSL`. */
export const TV_LIGHT_UNIFORMS = { screenGlow: SCREEN_GLOW, tvAt: TV_AT, tvWay: TV_WAY, tvRoom: TV_ROOM } as const;

/** GLSL (vertex): the light (0 to 1) of the TVs that are on at the world point `at` of a face that looks along `facing`, and 1 in a room where one is on. */
export const TV_LIGHT_GLSL = /* glsl */ `
uniform vec3 screenGlow[${CHANNEL_COUNT}];
uniform vec4 tvAt[${TV_LIGHTS}];
uniform vec4 tvWay[${TV_LIGHTS}];
uniform vec4 tvRoom[${TV_LIGHTS}];
vec4 tvLight(vec3 at, vec3 facing) {
  vec4 sum = vec4(0.0);
  for (int i = 0; i < ${TV_LIGHTS}; i++) {
    vec3 to = at - tvAt[i].xyz;
    float ahead = dot(to.xz, tvWay[i].xy);
    float side = dot(to.xz, vec2(-tvWay[i].y, tvWay[i].x));
    float past = max(max(max(-ahead - 0.2, ahead - tvRoom[i].x), max(tvRoom[i].y - side, side - tvRoom[i].z)), max(tvWay[i].z - at.y, at.y - tvWay[i].w));
    if (tvAt[i].w < 0.5 || past > ${TV_SLACK}) continue;
    float away = max(length(to), 0.05);
    float lit = max(0.0, -dot(facing, to) / away) * (${(1 - TV_AHEAD).toFixed(2)} + ${TV_AHEAD.toFixed(2)} * max(0.0, ahead / away)) / (away * away + ${TV_NEAR.toFixed(2)});
    sum += vec4(screenGlow[int(tvAt[i].w + 0.5)] * lit * ${TV_POWER.toFixed(1)}, 1.0);
  }
  return vec4(1.0 - exp(-sum.rgb), min(1.0, sum.a));
}`;
/** GLSL: what the lamps of a room are turned down to by `inRoom`, the last number of `tvLight`, as the night comes (`facadeGlow`). */
export const TV_LAMPS_GLSL = (inRoom: string): string => `mix(1.0, ${TV_LAMPS.toFixed(2)}, ${inRoom} * facadeGlow)`;
