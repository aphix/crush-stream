import * as THREE from "three";
import { BODY_VERTICES } from "./dummy-bodies.ts";
import { BONES_ATTRIBUTE, BUILD, CUTS_AT, FLAGS_AT, isDrawn, KINDS_ATTRIBUTE, NORMAL_PORTLY_ATTRIBUTE, NORMAL_WOMAN_ATTRIBUTE, ROLE, SHAPE_PORTLY_ATTRIBUTE, SHAPE_WOMAN_ATTRIBUTE } from "./dummy-rig.ts";
import { HIP_Y } from "./civilian-anim-rig.ts";
import { STOOP } from "../world/openworld/openworld-facade-solids.ts";

const POSITION = "position";
const VEC4 = 4;
const XYZ = 3;
const TORSO_BONE = 0;
const SEAT_BONES: readonly number[] = [TORSO_BONE, 6, 8];
const SWUNG_BONES: readonly number[] = [6, 7, 8, 9];
/** The thigh swings (rad, negative forward) a seat table samples: from nearly level and tilted up to well down, this far apart. */
const SWING_FIRST = -2.4;
const SWING_STEP = 0.05;
const SWING_COUNT = 41;
/** The torso pitches (rad, forward positive) the rear of the seat is sampled at, from leaning back to bent well over. */
const PITCH_FIRST = -0.3;
const PITCH_STEP = 0.1;
const PITCH_COUNT = 11;
/** A seat table: the torso's depth below the hip, then the thighs' at each sampled swing. */
export const SEAT_TABLE_SIZE = 1 + SWING_COUNT + PITCH_COUNT;

const floats = (geometry: THREE.BufferGeometry, name: string): Float32Array => (geometry.getAttribute(name) as THREE.BufferAttribute).array as Float32Array;

/** Thighs level, as a sitter on a seat of her own thigh length holds them. */
export const LEVEL_THIGHS = -Math.PI / 2;

/**
 * Seat table of the build and outfit `row` dresses: how far (m) the lowest drawn point of the torso, and of the thighs swung to each sampled angle, hangs below the hip joint, clothes included.
 * A thigh vertex at rest (dy, dz) from the hip lands at dy cos(swing) - dz sin(swing) in height; the torso stays upright. Walks every vertex: asked once per dressing.
 */
export function seatTableOf(geometry: THREE.BufferGeometry, row: Float32Array, into: Float32Array): void {
  const flags = row[FLAGS_AT * VEC4]!;
  const woman = (flags & BUILD.WOMAN) !== 0;
  const portly = !woman && (flags & BUILD.PORTLY) !== 0;
  const shapeName = woman ? SHAPE_WOMAN_ATTRIBUTE : portly ? SHAPE_PORTLY_ATTRIBUTE : POSITION;
  const shape = floats(geometry, shapeName);
  const size = shapeName === POSITION ? XYZ : VEC4;
  const hangNormal = floats(geometry, portly ? NORMAL_PORTLY_ATTRIBUTE : NORMAL_WOMAN_ATTRIBUTE);
  const kinds = floats(geometry, KINDS_ATTRIBUTE);
  const bones = floats(geometry, BONES_ATTRIBUTE);
  const heights = floats(geometry, POSITION);
  const [torsoHang, legHang] = [row[FLAGS_AT * VEC4 + 2]!, row[FLAGS_AT * VEC4 + 3]!];
  const [sleeveCut, legCut] = [row[CUTS_AT * VEC4]!, row[CUTS_AT * VEC4 + 1]!];
  into.fill(0);
  let level = 0;
  for (let pass = 0; pass < 2; pass++) {
    if (pass === 1) level = seatDepthAt(into, 0, LEVEL_THIGHS);
    for (let v = 0; v < shape.length / size; v++) {
      if (!isDrawn(kinds[v * VEC4 + 1]!, flags)) continue;
      const [first, second, share] = [bones[v * VEC4]!, bones[v * VEC4 + 1]!, bones[v * VEC4 + 2]!];
      const bone = share < 0.5 ? first : second;
      if (!SEAT_BONES.includes(bone)) continue;
      // The share of the vertex the thigh (or the shin below it, which swings with it) carries; the torso's stays upright.
      const swung = (SWUNG_BONES.includes(first) ? 1 - share : 0) + (SWUNG_BONES.includes(second) ? share : 0);
      const role = kinds[v * VEC4]!;
      const y = heights[v * XYZ + 1]!;
      const hangs = v >= BODY_VERTICES ? 0 : role === ROLE.ARM ? torsoHang * (y >= sleeveCut ? 1 : 0) : role === ROLE.LEGS ? legHang * (y >= legCut ? 1 : 0) : torsoHang;
      const dy = shape[v * size + 1]! - HIP_Y;
      const dz = shape[v * size + 2]! + hangs * hangNormal[v * VEC4 + 3]!;
      if (pass === 1) {
        // Thighs level: a vertex's share on the thigh lands at height dz and forward -dy; its share on the torso turns with the torso's pitch.
        for (let at = 0; at < PITCH_COUNT; at++) {
          const pitch = PITCH_FIRST + at * PITCH_STEP;
          const height = (1 - swung) * (dy * Math.cos(pitch) - dz * Math.sin(pitch)) + swung * dz;
          const forward = (1 - swung) * (dy * Math.sin(pitch) + dz * Math.cos(pitch)) - swung * dy;
          if (height + level < STOOP.rise) into[1 + SWING_COUNT + at] = Math.max(into[1 + SWING_COUNT + at]!, -forward);
        }
        continue;
      }
      if (bone === TORSO_BONE) into[0] = Math.max(into[0]!, -dy);
      for (let at = 0; at < SWING_COUNT; at++) {
        const swing = SWING_FIRST + at * SWING_STEP;
        into[1 + at] = Math.max(into[1 + at]!, -(dy + swung * (dy * Math.cos(swing) - dz * Math.sin(swing) - dy)));
      }
    }
  }
}

/** The depth below the hip (m) of the seat `table` describes with the thighs swung `swing` rad (clamped to the table), the torso's if that hangs lower. */
export function seatDepthAt(table: Float32Array, at: number, swing: number): number {
  const place = Math.max(0, Math.min(SWING_COUNT - 1.001, (swing - SWING_FIRST) / SWING_STEP));
  const low = Math.floor(place);
  const base = at + 1 + low;
  const thighs = table[base]! + (table[base + 1]! - table[base]!) * (place - low);
  return Math.max(table[at]!, thighs);
}

/** How far (m) behind the hip the seat's back reaches within a riser's height of its bottom with the torso pitched `pitch` rad forward (clamped to the table). */
export function seatRearAt(table: Float32Array, at: number, pitch: number): number {
  const place = Math.max(0, Math.min(PITCH_COUNT - 1.001, (pitch - PITCH_FIRST) / PITCH_STEP));
  const low = Math.floor(place);
  const base = at + 1 + SWING_COUNT + low;
  return table[base]! + (table[base + 1]! - table[base]!) * (place - low);
}
