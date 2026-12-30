import { detCos, detSin } from "../kernel/physics-core.js";
import { bodyIndex } from "./dummy-bodies.ts";
import { printAt, TORSO, type Fit, type Place, type Ring, type Shell } from "./dummy-rig.ts";
import { ankleShare } from "./dummy-fit.ts";

/** Wear as lofted shells: rings of cross-sections joined into a closed skin riding one bone, seated on the fitted body's surface. */

/** The body's shared triangle list, decoded once for every fitting. */
export const BODY_INDEX = bodyIndex();

/**
 * The fitted body's surface furthest along axis `along` (1: y, 2: z) at x and `across` (the other of y and z): the highest
 * plane of the triangles whose outline in the plane of x and that axis holds the point. The wear sits on this, not on the
 * nearest vertex (the baked triangles are 2 to 6 cm across on the torso).
 */
function surfaceAlong(fit: Fit, along: 1 | 2, x: number, across: number): number {
  const index = BODY_INDEX;
  const p = fit.rest;
  const other = 3 - along;
  let front = -Infinity;
  for (let t = 0; t < index.length; t += 3) {
    const [a, b, c] = [index[t]! * 3, index[t + 1]! * 3, index[t + 2]! * 3];
    const area = (p[b + other]! - p[c + other]!) * (p[a]! - p[c]!) + (p[c]! - p[b]!) * (p[a + other]! - p[c + other]!);
    if (Math.abs(area) < 1e-12) continue;
    const weightA = ((p[b + other]! - p[c + other]!) * (x - p[c]!) + (p[c]! - p[b]!) * (across - p[c + other]!)) / area;
    const weightB = ((p[c + other]! - p[a + other]!) * (x - p[c]!) + (p[a]! - p[c]!) * (across - p[c + other]!)) / area;
    if (weightA >= 0 && weightB >= 0 && weightA + weightB <= 1) front = Math.max(front, weightA * p[a + along]! + weightB * p[b + along]! + (1 - weightA - weightB) * p[c + along]!);
  }
  if (front === -Infinity) throw new RangeError(`no body surface at (${x}, ${across}) seen along axis ${along}`);
  return front;
}

/** The front-most z (m) of the fitted body's surface at (x, y). */
export function surfaceZ(fit: Fit, x: number, y: number): number {
  return surfaceAlong(fit, 2, x, y);
}

/** The top-most y (m) of the fitted body's surface at (x, z). */
export function surfaceY(fit: Fit, x: number, z: number): number {
  return surfaceAlong(fit, 1, x, z);
}

/** 12, not 8: an octagon reads as a brick. */
export const TUBE_SIDES = 12;
export const BOX_SIDES = 4;

/** A box (a lofted square, flat ends) centred (x, y, z) with sizes (width, height, depth): the small features. */
export function box(x: number, y: number, z: number, [width, height, depth]: readonly [number, number, number], role: number, kinds: number, bone: number): Shell {
  const corner = 1 / detCos(Math.PI / BOX_SIDES);
  const ring = (at: number): Ring => [at, (width / 2) * corner, (depth / 2) * corner, z, role];
  return { x, sides: BOX_SIDES, kinds, bone, rings: [ring(y + height / 2), ring(y - height / 2)], top: 0, bottom: 0 };
}

export type Lofted = { position: number[]; bones: number[]; roleKind: number[]; print: number[]; index: number[]; coarse: number[] };

/** Rings over a crown's top ring (share of the rise to its pole, share of that ring's radii, on a quarter ellipse): a round top, not a cone. */
export const DOME = [[0.8, 0.6], [0.5, 0.87]] as const;

/** Two vertices closer than this (m, a tenth of a millimetre) are one point: a brim's reach falls off with the 6th power, so its sides near the head's middle sit microns from the ring beside them. */
const SAME_POINT_M = 1e-4;

/** Whether vertices `a` and `b` of `position` stand at one point. */
function atOnePoint(position: readonly number[], a: number, b: number): boolean {
  return Math.abs(position[a * 3]! - position[b * 3]!) < SAME_POINT_M && Math.abs(position[a * 3 + 1]! - position[b * 3 + 1]!) < SAME_POINT_M && Math.abs(position[a * 3 + 2]! - position[b * 3 + 2]!) < SAME_POINT_M;
}

/** Triangle (a, b, c) onto `into` unless two of its corners stand at one point: a ring pair that coincides (a brim's back half, a hem's doubled ring) is a band with no area, and welded it makes non-manifold edges. */
function addTriangle(into: number[], position: readonly number[], a: number, b: number, c: number): void {
  if (atOnePoint(position, a, b) || atOnePoint(position, b, c) || atOnePoint(position, c, a)) return;
  into.push(a, b, c);
}

/** The coarse loft's fewest sides a ring keeps: a hexagon still reads round on a seated driver seen through the glass. */
const COARSE_SIDES = 6;
/** The coarse loft skips a ring nearer than this (m: its height's, half widths' and middle's changes summed) to the last one it kept. */
const COARSE_RING_GAP = 0.055;

/** The coarse loft's chords of a ring open at `cuts`: every `step`-th side, except that the sides either side of each cut (the pair (c, c + 1)) stay the ends of a chord, so a vent is as narrow on the coarse body as on the fine. */
function ventedPairs(sides: number, step: number, cuts: readonly number[]): [number, number][] {
  const pairs: [number, number][] = [];
  for (const [c, cut] of cuts.entries()) {
    const start = (cut + 1) % sides;
    const end = cuts[(c + 1) % cuts.length]!;
    const length = (end - start + sides) % sides;
    const run: number[] = [];
    for (let at = 0; at < length; at += step) run.push((start + at) % sides);
    run.push(end);
    for (let i = 0; i + 1 < run.length; i++) pairs.push([run[i]!, run[i + 1]!]);
  }
  return pairs;
}

/** Where side `k` of `shell` has its corner on `ring` (m, x and z). */
export function ringCorner(shell: Shell, [, halfWidth, halfDepth, middleZ, , frontShare = 1, radii, across = 0, corners]: Ring, k: number): [x: number, z: number] {
  if (corners !== undefined) return [shell.x + across + corners[k]![0], middleZ + corners[k]![1]];
  const angle = ((2 * k + 1) * Math.PI) / shell.sides;
  const toFront = detSin(angle);
  const frontScale = toFront > 0 ? (shell.frontPower === undefined ? frontShare : 1 + (frontShare - 1) * toFront ** shell.frontPower) : 1;
  const scale = radii?.[k] ?? 1;
  return [shell.x + across + scale * halfWidth * detCos(angle), middleZ + scale * halfDepth * toFront * frontScale];
}

/**
 * Shell `shell` into `mesh`: its rings joined side to side (a band takes its lower ring's role), its ends closed by a fan to a pole. The winding faces out only for rings running top to bottom.
 * `mesh.coarse` gets the same shell over the same vertices with fewer sides and rings (`COARSE_SIDES` or the shell's own `coarseSides`, `COARSE_RING_GAP`), its ends and its role changes kept;
 * a brim (`frontPower`) keeps them all, its shape being its few front sides.
 */
export function loft(shell: Shell, mesh: Lofted): void {
  for (let r = 1; r < shell.rings.length; r++) {
    if (shell.rings[r]![0] > shell.rings[r - 1]![0]) throw new RangeError(`a shell's ring at y = ${shell.rings[r]![0]} is above the one before it (rings run top to bottom, else the shell is drawn inside out)`);
  }
  const sides = shell.sides;
  const whole = shell.frontPower !== undefined || shell.fine === true;
  let step = whole ? 1 : Math.max(1, Math.floor(sides / COARSE_SIDES));
  while (sides % step !== 0) step--;
  const last = shell.rings.length - 1;
  const keep = shell.rings.map((ring, r) => shell.coarseRings !== undefined ? shell.coarseRings.includes(r) : whole || r === 0 || r === last || ring[4] !== shell.rings[r - 1]![4] || ring[4] !== shell.rings[r + 1]![4]);
  for (let r = 1, kept = 0; r < last; r++) {
    const [a, b] = [shell.rings[kept]!, shell.rings[r]!];
    if (Math.abs(a[0] - b[0]) + Math.abs(a[1] - b[1]) + Math.abs(a[2] - b[2]) + Math.abs(a[3] - b[3]) >= COARSE_RING_GAP) keep[r] = true;
    if (keep[r]) kept = r;
  }
  // The side pair that straddles x = 0 at the front (k + 0.5 turns of 2 pi / sides: sides / 4 - 1 and sides / 4) and at the back.
  const ventCuts = shell.places !== undefined ? [sides - 1] : shell.ventBelow === undefined ? [] : shell.ventBack === true ? [sides / 4 - 1, (3 * sides) / 4 - 1] : [sides / 4 - 1];
  const kept = shell.coarseSides ?? Array.from({ length: sides / step }, (_, i) => i * step);
  const strip = kept.slice(1).map((side, i): [number, number] => [kept[i]!, side]);
  const around = kept.map((side, i): [number, number] => [side, kept[(i + 1) % kept.length]!]);
  const vented = shell.places === undefined ? ventedPairs(sides, step, ventCuts) : strip;
  const addVertex = (y: number, x: number, z: number, role: number): number => {
    const foot = shell.shin === undefined ? 1 : ankleShare(y);
    if (foot >= 1) mesh.bones.push(shell.bone, shell.bone, 0);
    else if (foot <= 0) mesh.bones.push(shell.shin!, shell.shin!, 0);
    else mesh.bones.push(shell.shin!, shell.bone, foot);
    mesh.roleKind.push(role, shell.kinds);
    mesh.print.push(...printAt(shell.print, x, y, z));
    mesh.position.push(x, y, z);
    return mesh.position.length / 3 - 1;
  };
  const addPlace = ([x, y, z, bone, share]: Place, role: number): number => {
    const vertex = addVertex(y, x, z, role);
    const skinned = share <= 0 ? [TORSO, TORSO, 0] : share >= 1 ? [bone, bone, 0] : [TORSO, bone, share];
    for (let k = 0; k < 3; k++) mesh.bones[vertex * 3 + k] = skinned[k]!;
    return vertex;
  };
  const rings = shell.rings.map((ring, r) =>
    Array.from({ length: sides }, (_, k) => {
      if (shell.places !== undefined) return addPlace(shell.places[r]![k]!, ring[4]);
      const [x, z] = ringCorner(shell, ring, k);
      return addVertex(ring[0], x, z, ring[4]);
    }),
  );
  let upper = rings[0]!;
  for (let r = 0; r + 1 < rings.length; r++) {
    const role = shell.rings[r + 1]![4];
    // Where the ring above differs, the band gets its own copy of it: every triangle is one role at all three corners, so its colour stops at the ring.
    const top = shell.rings[r]![4] === role ? rings[r]! : rings[r]!.map((vertex) => addVertex(mesh.position[vertex * 3 + 1]!, mesh.position[vertex * 3]!, mesh.position[vertex * 3 + 2]!, role));
    const open = shell.places !== undefined || (shell.ventBelow !== undefined && shell.rings[r]![0] <= shell.ventBelow);
    for (let k = 0; k < sides; k++) {
      if (open && ventCuts.includes(k)) continue;
      const [a, b, c, d] = [top[k]!, top[(k + 1) % sides]!, rings[r + 1]![(k + 1) % sides]!, rings[r + 1]![k]!];
      addTriangle(mesh.index, mesh.position, a, b, d);
      addTriangle(mesh.index, mesh.position, b, c, d);
    }
    // A coarse band runs from the last kept ring to the next; a role change keeps both its rings, so a span between two is one role.
    if (keep[r]) upper = top;
    if (!keep[r + 1] || shell.nearOnly === true || keep.indexOf(true) > r) continue;
    for (const [k, next] of open ? vented : around) {
      const [a, b, c, d] = [upper[k]!, upper[next]!, rings[r + 1]![next]!, rings[r + 1]![k]!];
      addTriangle(mesh.coarse, mesh.position, a, b, d);
      addTriangle(mesh.coarse, mesh.position, b, c, d);
    }
  }
  const close = (ring: number[], at: Ring, poleOffset: number, up: boolean, coarse = ring): void => {
    const pole = addVertex(at[0] + poleOffset, shell.x + (at[7] ?? 0), at[3], at[4]);
    for (let k = 0; k < sides; k++) addTriangle(mesh.index, mesh.position, pole, up ? ring[(k + 1) % sides]! : ring[k]!, up ? ring[k]! : ring[(k + 1) % sides]!);
    if (shell.nearOnly !== true) for (const [k, next] of around) addTriangle(mesh.coarse, mesh.position, pole, up ? coarse[next]! : coarse[k]!, up ? coarse[k]! : coarse[next]!);
  };
  if (shell.top !== undefined) close(rings[0]!, shell.rings[0]!, shell.top, true, rings[keep.indexOf(true)]!);
  if (shell.bottom !== undefined) close(rings[last]!, shell.rings[last]!, -shell.bottom, false);
}
