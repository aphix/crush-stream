import * as THREE from "three";
import { ACTIVITY } from "../ai/civilians/civilian-activity.ts";
import { hypot2 } from "../kernel/physics-core.js";
import { figureAs, posedOf, STOOP_SEAT_ROOT, stoopUnderSitter } from "./dummy-posed.test-util.ts";
import { BONES_ATTRIBUTE } from "./dummy-rig.ts";

/** A seat as somebody on it finds it (world m): the spot under the hips, the way they face (a walking yaw), the seat's top and the floor the feet are on. */
type SeatAt = { x: number; z: number; yaw: number; top: number; floor: number };
/** What a body on a seat meets: what it is, with which part of the body, and how far in (m) it goes. */
type Met = { by: string; part: string; deep: number };
/** Drawn triangles, nine floats each, of one thing. */
type Soup = { name: string; triangles: Float32Array; x: number; z: number; reach: number };

/** The parts of a body, left and right alike: the bone each is drawn on (`PARTS`). */
const PART_OF_BONE = ["torso", "head", "arm", "forearm", "arm", "forearm", "thigh", "shin", "thigh", "shin", "foot", "foot"] as const;
/** The widest of the drawn builds, grown up: the big man in a suit. */
const WIDEST = { woman: false, shirt: 0x808080, pants: 0x808080, hair: 0x808080, hat: null, mustache: false, portly: true } as const;
/** Long enough (s) into the clip that he has settled. */
const SETTLED_S = 5;
/** Skin, cloth and a cushion give this much (m): less is a touch, not a meeting. */
const TOUCH = 0.03;
const TRIANGLE = 9;

type Box = { part: (typeof PART_OF_BONE)[number]; low: [number, number, number]; high: [number, number, number] };
const bodies = new Map<string, Box[]>();

/** The seated body, a box a limb in the seat's frame (x to his left, y up from the floor under his feet, z ahead of his hips), its seat `up` m over that floor. */
function seatedBody(up: number, activity: number): Box[] {
  const key = `${activity}:${up.toFixed(3)}`;
  const known = bodies.get(key);
  if (known !== undefined) return known;
  const seated = activity === ACTIVITY.sitSteps ? { ...STOOP_SEAT_ROOT, stoops: stoopUnderSitter() } : { surface: up };
  const figure = figureAs({ activity, clock: SETTLED_S, ...seated }, false, WIDEST);
  const { position, drawn } = posedOf(figure);
  const bones = figure.mesh.geometry.getAttribute(BONES_ATTRIBUTE);
  const boxes = PART_OF_BONE.map((part): Box => ({ part, low: [Infinity, Infinity, Infinity], high: [-Infinity, -Infinity, -Infinity] }));
  for (let vertex = 0; vertex < drawn.length; vertex++) {
    if (drawn[vertex] !== 1) continue;
    const { low, high } = boxes[bones.getX(vertex)]!;
    for (let axis = 0; axis < 3; axis++) {
      const value = position[vertex * 3 + axis]!;
      low[axis] = Math.min(low[axis]!, value);
      high[axis] = Math.max(high[axis]!, value);
    }
  }
  bodies.set(key, boxes);
  return boxes;
}

const _v = [new THREE.Vector3(), new THREE.Vector3(), new THREE.Vector3()] as const;
const _edges = [new THREE.Vector3(), new THREE.Vector3(), new THREE.Vector3()] as const;
const _middle = new THREE.Vector3();
const _half = new THREE.Vector3();
const _axis = new THREE.Vector3();
const UNIT = [new THREE.Vector3(1, 0, 0), new THREE.Vector3(0, 1, 0), new THREE.Vector3(0, 0, 1)] as const;

/** How far (m) the triangle and the box overlap along `axis`; 0 or less: they are apart. */
function overlapOn(axis: THREE.Vector3): number {
  const [a, b, c] = [_v[0].dot(axis), _v[1].dot(axis), _v[2].dot(axis)];
  const reach = Math.abs(axis.x) * _half.x + Math.abs(axis.y) * _half.y + Math.abs(axis.z) * _half.z;
  return Math.min(reach - Math.min(a, b, c), Math.max(a, b, c) + reach);
}

/** The shortest way (m) that would part the triangle at `at` in `triangles` (in the seat's frame) from `box`; 0: they are apart. */
function depthIn(box: Box, triangles: ArrayLike<number>, at: number): number {
  for (let axis = 0; axis < 3; axis++) {
    const [a, b, c] = [triangles[at + axis]!, triangles[at + 3 + axis]!, triangles[at + 6 + axis]!];
    if (Math.min(a, b, c) >= box.high[axis]! || Math.max(a, b, c) <= box.low[axis]!) return 0;
  }
  _middle.set(box.low[0] + box.high[0], box.low[1] + box.high[1], box.low[2] + box.high[2]).multiplyScalar(0.5);
  _half.set(box.high[0] - box.low[0], box.high[1] - box.low[1], box.high[2] - box.low[2]).multiplyScalar(0.5);
  for (let corner = 0; corner < 3; corner++) _v[corner]!.fromArray(triangles, at + 3 * corner).sub(_middle);
  for (let edge = 0; edge < 3; edge++) _edges[edge]!.subVectors(_v[(edge + 1) % 3]!, _v[edge]!);
  let least = Infinity;
  for (const axis of UNIT) least = Math.min(least, overlapOn(axis));
  _axis.crossVectors(_edges[0], _edges[1]);
  if (_axis.lengthSq() < 1e-14) return 0;
  least = Math.min(least, overlapOn(_axis.normalize()));
  for (const unit of UNIT) {
    for (const edge of _edges) {
      if (least <= 0) return 0;
      _axis.crossVectors(unit, edge);
      if (_axis.lengthSq() > 1e-10) least = Math.min(least, overlapOn(_axis.normalize()));
    }
  }
  return Math.max(0, least);
}

const _placed = new Float64Array(TRIANGLE);

/** What the grown-up on `seat` meets among `soups`, and among grown-ups on the seats `beside` him, deeper than `TOUCH`: the deepest for each thing and part. `spares` says which part of him may touch which thing. */
export function metAt(seat: SeatAt, soups: readonly Soup[], beside: readonly SeatAt[] = [], spares: (by: string, part: string) => boolean = () => false, activity: number = ACTIVITY.sit): Met[] {
  const body = seatedBody(seat.top - seat.floor, activity);
  const [sin, cos] = [Math.sin(seat.yaw), Math.cos(seat.yaw)];
  const deepest = new Map<string, Met>();
  for (const { name, triangles, x, z, reach } of [...soups, ...beside.map((other) => sitterSoup(other, activity))]) {
    if (hypot2(x - seat.x, z - seat.z) > reach + 1) continue;
    for (let at = 0; at < triangles.length; at += TRIANGLE) {
      for (let corner = 0; corner < TRIANGLE; corner += 3) {
        const dx = triangles[at + corner]! - seat.x;
        const dz = triangles[at + corner + 2]! - seat.z;
        _placed[corner] = dx * cos - dz * sin;
        _placed[corner + 1] = triangles[at + corner + 1]! - seat.floor;
        _placed[corner + 2] = dx * sin + dz * cos;
      }
      for (const box of body) {
        const deep = depthIn(box, _placed, 0);
        if (deep <= TOUCH || spares(name, box.part)) continue;
        const key = `${name}:${box.part}`;
        if (deep > (deepest.get(key)?.deep ?? 0)) deepest.set(key, { by: name, part: box.part, deep });
      }
    }
  }
  return [...deepest.values()];
}

/** `geometries` as one thing's triangles, moved by `matrix`. */
export function soupOf(name: string, geometries: readonly THREE.BufferGeometry[], matrix: THREE.Matrix4): Soup {
  const corners: number[] = [];
  for (const geometry of geometries) {
    const position = geometry.getAttribute("position");
    const count = geometry.index?.count ?? position.count;
    for (let corner = 0; corner < count; corner++) {
      _v[0].fromBufferAttribute(position, geometry.index?.getX(corner) ?? corner).applyMatrix4(matrix);
      corners.push(_v[0].x, _v[0].y, _v[0].z);
    }
  }
  const triangles = Float32Array.from(corners);
  let [x0, x1, z0, z1] = [Infinity, -Infinity, Infinity, -Infinity];
  for (let at = 0; at < triangles.length; at += 3) {
    x0 = Math.min(x0, triangles[at]!);
    x1 = Math.max(x1, triangles[at]!);
    z0 = Math.min(z0, triangles[at + 2]!);
    z1 = Math.max(z1, triangles[at + 2]!);
  }
  return { name, triangles, x: (x0 + x1) / 2, z: (z0 + z1) / 2, reach: hypot2(x1 - x0, z1 - z0) / 2 };
}

/** The grown-up who sits on `seat` as a thing his neighbour may meet. */
function sitterSoup(seat: SeatAt, activity: number): Soup {
  const boxes = seatedBody(seat.top - seat.floor, activity).map(({ low, high }) => new THREE.BoxGeometry(high[0] - low[0], high[1] - low[1], high[2] - low[2]).translate((low[0] + high[0]) / 2, (low[1] + high[1]) / 2, (low[2] + high[2]) / 2));
  return soupOf("a neighbour", boxes, new THREE.Matrix4().makeRotationY(seat.yaw).setPosition(seat.x, seat.floor, seat.z));
}
