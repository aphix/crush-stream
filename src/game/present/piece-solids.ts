import * as THREE from "three";
import type { Piece } from "./prefab-pieces.ts";

/** A piece that stands out of the solids before it by no more than this (m) all round is paint, a plate or a lens on them: it adds nothing to stand on or walk into. */
const CLINGS = 0.05;
/** Two outlines make one without a dent when the hull round both is no larger (m²) than they are together. */
const DENT = 1e-4;

type Outline = { corners: (readonly [number, number])[]; area: number; vertices: number[] };

/** The convex hull of `points`, counterclockwise. */
function hullOf(points: readonly (readonly [number, number])[]): (readonly [number, number])[] {
  const sorted = [...points].sort((a, b) => a[0] - b[0] || a[1] - b[1]);
  const half = (from: readonly (readonly [number, number])[]): (readonly [number, number])[] => {
    const way: (readonly [number, number])[] = [];
    for (const point of from) {
      while (way.length > 1 && turn(way[way.length - 2]!, way[way.length - 1]!, point) <= 0) way.pop();
      way.push(point);
    }
    return way.slice(0, -1);
  };
  return [...half(sorted), ...half(sorted.reverse())];
}

const turn = (a: readonly [number, number], b: readonly [number, number], c: readonly [number, number]): number => (b[0] - a[0]) * (c[1] - a[1]) - (b[1] - a[1]) * (c[0] - a[0]);

function areaOf(corners: readonly (readonly [number, number])[]): number {
  let area = 0;
  for (let at = 1; at + 1 < corners.length; at++) area += turn(corners[0]!, corners[at]!, corners[at + 1]!) / 2;
  return area;
}

/** An extruded side outline (`ExtrudeGeometry`, z forward, y up) as few outlines without a dent, by the triangles of its two lids: a dent (the notch of a tank over the tail, a wheel's arch) is no solid. */
function undented(geometry: THREE.BufferGeometry, lids: number): number[][] {
  const position = geometry.getAttribute("position");
  const each = lids / 2;
  const outlines: Outline[] = [];
  for (let at = 0; at < each; at += 3) {
    const vertices = [at, at + 1, at + 2, each + at, each + at + 1, each + at + 2];
    const corners = hullOf(vertices.slice(0, 3).map((vertex) => [position.getZ(vertex), position.getY(vertex)] as const));
    outlines.push({ corners, area: areaOf(corners), vertices });
  }
  for (let one = 0; one < outlines.length; one++) {
    for (let other = one + 1; other < outlines.length; other++) {
      const [a, b] = [outlines[one]!, outlines[other]!];
      const corners = hullOf([...a.corners, ...b.corners]);
      if (areaOf(corners) - a.area - b.area > DENT) continue;
      outlines[one] = { corners, area: a.area + b.area, vertices: [...a.vertices, ...b.vertices] };
      outlines.splice(other, 1);
      // Joined, it may fit one it did not fit before.
      other = one;
    }
  }
  return outlines.map(({ vertices }) => vertices);
}

/** One of each of the corners the triangles of `vertices` share. */
function cornersOf(position: THREE.BufferAttribute | THREE.InterleavedBufferAttribute, vertices: readonly number[]): number[] {
  const seen = new Map<string, number>();
  for (const vertex of vertices) {
    const key = [position.getX(vertex), position.getY(vertex), position.getZ(vertex)].map((lane) => lane.toFixed(4)).join();
    if (!seen.has(key)) seen.set(key, vertex);
  }
  return [...seen.values()];
}

/**
 * What of a body is solid, read from the pieces it is drawn of: per solid, the vertices of `painted(pieces)` whose convex hull it is, so whatever bends those vertices bends it. Asked before `painted`,
 * which takes the pieces apart. What only clings to the solids before it is left out; pieces from `movingFrom` on move by themselves (doors), and are asked against one another alone.
 */
export function solidsOf(pieces: readonly Piece[], movingFrom = pieces.length): Int32Array[] {
  const solids: Int32Array[] = [];
  let boxes: THREE.Box3[] = [];
  const point = new THREE.Vector3();
  let first = 0;
  for (const [at, [drawn]] of pieces.entries()) {
    if (at === movingFrom) boxes = [];
    // `painted` draws an indexed piece's triangles one after another.
    const flat = drawn.index ? drawn.toNonIndexed() : drawn;
    const position = flat.getAttribute("position");
    const lids = drawn instanceof THREE.ExtrudeGeometry ? drawn.groups[0]!.count : 0;
    const parts = lids > 0 ? undented(flat, lids) : [Array.from({ length: position.count }, (_, vertex) => vertex)];
    const before = boxes.length;
    for (const part of parts) {
      const corners = cornersOf(position, part);
      const outside = corners.some((vertex) => {
        point.fromBufferAttribute(position, vertex);
        return !boxes.slice(0, before).some((box) => box.distanceToPoint(point) <= CLINGS);
      });
      const box = new THREE.Box3().setFromPoints(corners.map((vertex) => new THREE.Vector3().fromBufferAttribute(position, vertex)));
      // A sheet with no thickness has no inside to be solid.
      if (!outside || Math.min(...box.getSize(point).toArray()) < 1e-3) continue;
      boxes.push(box);
      solids.push(Int32Array.from(corners, (vertex) => first + vertex));
    }
    first += position.count;
    if (flat !== drawn) flat.dispose();
  }
  return solids;
}
