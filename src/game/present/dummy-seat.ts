import * as THREE from "three";
import { BODY_VERTICES } from "./dummy-bodies.ts";
import { BONES_ATTRIBUTE, BUILD, CUTS_AT, FLAGS_AT, isDrawn, KINDS_ATTRIBUTE, NORMAL_PORTLY_ATTRIBUTE, NORMAL_WOMAN_ATTRIBUTE, ROLE, SHAPE_PORTLY_ATTRIBUTE, SHAPE_WOMAN_ATTRIBUTE } from "./dummy-rig.ts";
import { HIP_X, HIP_Y } from "./civilian-anim-rig.ts";
import { ANKLE_Y } from "./ragdoll-body.ts";
import { STOOP } from "../world/openworld/openworld-facade-solids.ts";

const POSITION = "position";
const VEC4 = 4;
const XYZ = 3;
const TORSO_BONE = 0;
const FIRST_SWUNG_BONE = 6;
const LAST_SWUNG_BONE = 9;
const LEFT_THIGH_BONE = 6;
const RIGHT_THIGH_BONE = 8;
const FIRST_FOOT_BONE = 10;
/** Whether bone `bone` is one the seat is made of: the torso or a thigh. */
const isSeatBone = (bone: number): boolean => bone === TORSO_BONE || bone === LEFT_THIGH_BONE || bone === RIGHT_THIGH_BONE;
/** Whether bone `bone` swings with the thigh: the thighs and shins. */
const isSwungBone = (bone: number): boolean => bone >= FIRST_SWUNG_BONE && bone <= LAST_SWUNG_BONE;
/** The thigh swings (rad, negative forward) a seat table samples: from nearly level and tilted up to well down, this far apart. */
const SWING_FIRST = -2.4;
const SWING_STEP = 0.08;
const SWING_COUNT = 21;
/** The torso pitches (rad, forward positive) it samples: from leaning back to bent well over. */
const PITCH_FIRST = -0.3;
const PITCH_STEP = 0.1;
const PITCH_COUNT = 11;
const GRID = SWING_COUNT * PITCH_COUNT;
/** The turns of a foot about its ankle (rad, over its toes positive) it samples: from stood on its heel, past flat and stood on its toes, to laid over on its instep, this far apart. */
const TURN_FIRST = -Math.PI / 2;
const TURN_STEP = Math.PI / 16;
const TURN_COUNT = 25;
const FLAT_TURN = 8;
const FOOT_AT = 2 * GRID;
/** Where in a table the shoe's reach (m) from its ankle is: toe, heel, and to the wider side. */
export const SHOE_AHEAD = FOOT_AT + TURN_COUNT;
export const SHOE_BEHIND = SHOE_AHEAD + 1;
export const SHOE_ASIDE = SHOE_AHEAD + 2;
/** A seat table: the seat's depth below the hip, then how far behind the hip its back reaches within a riser's height of its bottom, each over the thigh swing and torso pitch grid; then the ankle's height over the floor its turned foot stands on, over the foot's turns, and the shoe's reach. */
export const SEAT_TABLE_SIZE = SHOE_AHEAD + 3;

/** A query's thigh swing and torso pitch (rad) in, and the seat's depth and rear reach (m) out; a foot's turn (rad) in, and its ankle's height over the floor (m) out: doubles cross calls through here, not as arguments, so nothing is boxed. */
export const seatQuery = new Float64Array(6);
export const SEAT_SWING = 0;
export const SEAT_PITCH = 1;
export const SEAT_DEPTH = 2;
export const SEAT_REAR = 3;
export const FOOT_TURN = 4;
export const FOOT_RISE = 5;

const swingCos = Float64Array.from({ length: SWING_COUNT }, (_, at) => Math.cos(SWING_FIRST + at * SWING_STEP));
const swingSin = Float64Array.from({ length: SWING_COUNT }, (_, at) => Math.sin(SWING_FIRST + at * SWING_STEP));
const pitchCos = Float64Array.from({ length: PITCH_COUNT }, (_, at) => Math.cos(PITCH_FIRST + at * PITCH_STEP));
const pitchSin = Float64Array.from({ length: PITCH_COUNT }, (_, at) => Math.sin(PITCH_FIRST + at * PITCH_STEP));
const turnCos = Float64Array.from({ length: TURN_COUNT }, (_, at) => Math.cos(TURN_FIRST + at * TURN_STEP));
const turnSin = Float64Array.from({ length: TURN_COUNT }, (_, at) => Math.sin(TURN_FIRST + at * TURN_STEP));

/** `geometry`'s attribute `name` as its own float array: one that shares an interleaved buffer has no such array, and throws here rather than being read at the wrong stride. */
function floats(geometry: THREE.BufferGeometry, name: string): Float32Array {
  const attribute = geometry.getAttribute(name);
  if (!(attribute instanceof THREE.BufferAttribute) || !(attribute.array instanceof Float32Array)) throw new Error(`dummy attribute ${name}: not a plain float attribute`);
  return attribute.array;
}

/** The shoe's vertex at (`aside`, `over`, `ahead`) from its ankle joint, in the table at `at`: the most any hangs below the ankle at each turn of the foot, and the farthest the part under the ankle reaches. */
function noteShoe(into: Float32Array, at: number, aside: number, over: number, ahead: number): void {
  for (let turn = 0; turn < TURN_COUNT; turn++) into[at + FOOT_AT + turn] = Math.max(into[at + FOOT_AT + turn]!, ahead * turnSin[turn]! - over * turnCos[turn]!);
  if (over >= 0) return;
  into[at + SHOE_AHEAD] = Math.max(into[at + SHOE_AHEAD]!, ahead);
  into[at + SHOE_BEHIND] = Math.max(into[at + SHOE_BEHIND]!, -ahead);
  into[at + SHOE_ASIDE] = Math.max(into[at + SHOE_ASIDE]!, aside);
}

/**
 * Seat table of the build and outfit `row` dresses. A vertex of the torso, thighs or the cloth between them, at (dy, dz) from the hip joint at rest, lands where its share on the thighs swung `swing` and
 * its share on the torso pitched `pitch` carry it (the shin swings with the thigh); the table keeps the lowest landing below the hip, and the farthest behind the hip among the landings within a riser's
 * height of that bottom. The feet's vertices make its shoe (`noteShoe`). Walks every vertex twice over the grid: made once per look of a body geometry.
 */
export function seatTableOf(geometry: THREE.BufferGeometry, rows: Float32Array, rowAt: number, into: Float32Array, intoAt: number): void {
  const flags = rows[rowAt + FLAGS_AT * VEC4]!;
  const woman = (flags & BUILD.WOMAN) !== 0;
  const portly = !woman && (flags & BUILD.PORTLY) !== 0;
  const shapeName = woman ? SHAPE_WOMAN_ATTRIBUTE : portly ? SHAPE_PORTLY_ATTRIBUTE : POSITION;
  const shape = floats(geometry, shapeName);
  const size = shapeName === POSITION ? XYZ : VEC4;
  // Read through the attribute, not its array: a body that packs its normals into an interleaved buffer gives the same hang push.
  const hangNormal = geometry.getAttribute(portly ? NORMAL_PORTLY_ATTRIBUTE : NORMAL_WOMAN_ATTRIBUTE);
  const kinds = floats(geometry, KINDS_ATTRIBUTE);
  const bones = floats(geometry, BONES_ATTRIBUTE);
  const heights = floats(geometry, POSITION);
  const torsoHang = rows[rowAt + FLAGS_AT * VEC4 + 2]!;
  const legHang = rows[rowAt + FLAGS_AT * VEC4 + 3]!;
  const sleeveCut = rows[rowAt + CUTS_AT * VEC4]!;
  const legCut = rows[rowAt + CUTS_AT * VEC4 + 1]!;
  const vertices = shape.length / size;
  into.fill(0, intoAt, intoAt + SEAT_TABLE_SIZE);
  for (let pass = 0; pass < 2; pass++) {
    for (let v = 0; v < vertices; v++) {
      if (!isDrawn(kinds[v * VEC4 + 1]!, flags)) continue;
      const first = bones[v * VEC4]!;
      const second = bones[v * VEC4 + 1]!;
      const share = bones[v * VEC4 + 2]!;
      const bone = share < 0.5 ? first : second;
      const isFoot = bone >= FIRST_FOOT_BONE;
      if (isFoot ? pass === 1 : !isSeatBone(bone)) continue;
      const swung = (isSwungBone(first) ? 1 - share : 0) + (isSwungBone(second) ? share : 0);
      const role = kinds[v * VEC4]!;
      const y = heights[v * XYZ + 1]!;
      const hangs = v >= BODY_VERTICES ? 0 : role === ROLE.ARM ? torsoHang * (y >= sleeveCut ? 1 : 0) : role === ROLE.LEGS ? legHang * (y >= legCut ? 1 : 0) : torsoHang;
      const dz = shape[v * size + 2]! + hangs * hangNormal.getW(v);
      if (isFoot) {
        noteShoe(into, intoAt, Math.abs(Math.abs(shape[v * size]!) - HIP_X), shape[v * size + 1]! - ANKLE_Y, dz);
        continue;
      }
      const dy = shape[v * size + 1]! - HIP_Y;
      for (let pitch = 0; pitch < PITCH_COUNT; pitch++) {
        const heightTorso = dy * pitchCos[pitch]! - dz * pitchSin[pitch]!;
        const forwardTorso = dy * pitchSin[pitch]! + dz * pitchCos[pitch]!;
        for (let swing = 0; swing < SWING_COUNT; swing++) {
          const at = intoAt + swing * PITCH_COUNT + pitch;
          const height = (1 - swung) * heightTorso + swung * (dy * swingCos[swing]! - dz * swingSin[swing]!);
          if (pass === 0) {
            into[at] = Math.max(into[at]!, -height);
            continue;
          }
          if (height + into[at]! >= STOOP.rise) continue;
          const forward = (1 - swung) * forwardTorso + swung * (dy * swingSin[swing]! + dz * swingCos[swing]!);
          into[GRID + at] = Math.max(into[GRID + at]!, -forward);
        }
      }
    }
  }
  // Every planted flat foot's ankle stands at `ANKLE_Y`, whatever its sole: a foot begins to turn from there without a step.
  const flat = into[intoAt + FOOT_AT + FLAT_TURN]!;
  for (let turn = 0; turn < TURN_COUNT; turn++) into[intoAt + FOOT_AT + turn] = into[intoAt + FOOT_AT + turn]! + ANKLE_Y - flat;
}

/** `seatQuery[FOOT_RISE]` = how high (m) the ankle stands over the floor on the shoe `table` holds at offset `at`, its foot turned `seatQuery[FOOT_TURN]` rad (clamped to the turns sampled). */
export function readFoot(table: Float32Array, at: number): void {
  const place = Math.max(0, Math.min(TURN_COUNT - 1.001, (seatQuery[FOOT_TURN]! - TURN_FIRST) / TURN_STEP));
  const turn = Math.floor(place);
  const from = at + FOOT_AT + turn;
  seatQuery[FOOT_RISE] = table[from]! + (table[from + 1]! - table[from]!) * (place - turn);
}

/** `seatQuery[SEAT_DEPTH]` and `[SEAT_REAR]` = the depth below the hip and the rear reach behind it (m) of the seat `table` holds at offset `at`, for the swing and pitch in `seatQuery` (clamped to the grid). */
export function readSeat(table: Float32Array, at: number): void {
  const swingPlace = Math.max(0, Math.min(SWING_COUNT - 1.001, (seatQuery[SEAT_SWING]! - SWING_FIRST) / SWING_STEP));
  const pitchPlace = Math.max(0, Math.min(PITCH_COUNT - 1.001, (seatQuery[SEAT_PITCH]! - PITCH_FIRST) / PITCH_STEP));
  const swing = Math.floor(swingPlace);
  const pitch = Math.floor(pitchPlace);
  const fs = swingPlace - swing;
  const fp = pitchPlace - pitch;
  const base = at + swing * PITCH_COUNT + pitch;
  for (let layer = 0; layer < 2; layer++) {
    const corner = base + layer * GRID;
    const low = table[corner]! * (1 - fp) + table[corner + 1]! * fp;
    const high = table[corner + PITCH_COUNT]! * (1 - fp) + table[corner + PITCH_COUNT + 1]! * fp;
    seatQuery[SEAT_DEPTH + layer] = low * (1 - fs) + high * fs;
  }
}

/** Thighs level, as a sitter on a seat of her own thigh length holds them. */
export const LEVEL_THIGHS = -Math.PI / 2;
