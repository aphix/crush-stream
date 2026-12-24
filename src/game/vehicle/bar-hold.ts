import * as THREE from "three";
import type { BodyStyle } from "./car-variants.ts";
import { INNER_PANEL, PRIMER_ATTRIBUTE } from "./constants.ts";
import { LOOKS_OUT } from "./fitting-hold.ts";
import { CRASH_BAR_HALF } from "./interior-geometry.ts";

/** A crash bar stays this far (m) inside the skin before it, or as far as it was built. */
const CLEAR = 0.01;
/** Half the height (m) of a bar's flat face. */
const FACE_HALF = 0.05;

/**
 * The corners of the skin that hides a crash bar as built: the first float of each, and how far (m) the bar keeps inside it. The bar's face is flat and so is the skin between
 * its corners: with the bar inside every corner, none of it stands out. Shared by every car of the style.
 */
export interface BarShell {
  reads: Int32Array;
  room: Float64Array;
}

const SHELLS = new WeakMap<BodyStyle, readonly BarShell[]>();

/** How far along a bar at `x`, `half` (m) to each end, the place `at` is: 0 at its left end (-x), 1 at its right. */
const alongBar = (at: number, x: number, half: number): number => Math.max(0, Math.min(1, (at - x + half) / (2 * half)));

/** The skin of `body`, at rest, before the bar `seat` at rest; `way`: 1 at the front of the car, -1 at the rear. */
function shellBefore(body: THREE.BufferGeometry, seat: THREE.Object3D, way: number): BarShell {
  const [position, primer, index] = [body.getAttribute("position"), body.getAttribute(PRIMER_ATTRIBUTE), body.getIndex()!];
  const { x, y, z } = seat.position;
  const half = CRASH_BAR_HALF * seat.scale.x;
  const face = new THREE.Box3(new THREE.Vector3(x - half, y - FACE_HALF, -Infinity), new THREE.Vector3(x + half, y + FACE_HALF, Infinity));
  const [tri, normal, box, room] = [new THREE.Triangle(), new THREE.Vector3(), new THREE.Box3(), new Map<number, number>()];
  for (let t = 0; t < index.count; t += 3) {
    const corners = [index.getX(t), index.getX(t + 1), index.getX(t + 2)];
    if (primer.getX(corners[0]!) === INNER_PANEL) continue;
    tri.setFromAttributeAndIndices(position, corners[0]!, corners[1]!, corners[2]!);
    if (tri.getNormal(normal).z * way < LOOKS_OUT || !box.setFromPoints([tri.a, tri.b, tri.c]).intersectsBox(face)) continue;
    if (Math.max(...corners.map((v) => way * (position.getZ(v) - z))) <= 0) continue;
    for (const v of corners) room.set(v * 3, Math.min(CLEAR, way * (position.getZ(v) - z)));
  }
  return { reads: Int32Array.from(room.keys()), room: Float64Array.from(room.values()) };
}

/** The skin before `style`'s front and rear bar `bars`, all as built. */
export function barShellsOf(style: BodyStyle, body: THREE.BufferGeometry, bars: readonly THREE.Object3D[]): readonly BarShell[] {
  const known = SHELLS.get(style);
  if (known) return known;
  const made = bars.map((bar, i) => shellBefore(body, bar, i === 0 ? 1 : -1));
  SHELLS.set(style, made);
  return made;
}

/** The z (m) of a bar's two ends, left and right, as `barInside` leaves them. */
export const BAR_ENDS = new Float64Array(2);

/** Moves the ends in `BAR_ENDS` of a bar at `x`, `half` (m) to each end, into the car (`way`: 1 at the front, -1 at the rear) until it is inside every one of `corners`, where the shell's corners stand now (x, y, z each, `skinMoved`'s copy). Allocates nothing. */
export function barInside({ room }: BarShell, corners: Float32Array, way: number, x: number, half: number): void {
  for (let i = 0; i < room.length; i++) {
    const s = alongBar(corners[i * 3]!, x, half);
    const lack = room[i]! - way * (corners[i * 3 + 2]! - BAR_ENDS[0]! * (1 - s) - BAR_ENDS[1]! * s);
    if (lack <= 0) continue;
    // Each end only ever goes in, by its share of what is short: a corner once cleared stays so.
    const by = (way * lack) / ((1 - s) * (1 - s) + s * s);
    BAR_ENDS[0] = BAR_ENDS[0]! - by * (1 - s);
    BAR_ENDS[1] = BAR_ENDS[1]! - by * s;
  }
}
