import { detCos } from "../kernel/physics-core.js";
import * as THREE from "three";
import { BUMPER_COVERS } from "./bumper-covers.ts";
import { splitCreases } from "./car-crease.ts";
import { CREASE_DEGREES } from "./car-mesh.ts";
import type { BodyStyle } from "./car-variants.ts";

/** An inlay ends at a ring of the cover within this far (m) of where it should, rather than at a sliver past it. */
const RING_NEAR = 0.03;

/** The baked points' unit (m): `scripts/bake-bumper-covers.mjs` writes tenths of a millimetre. */
const BAKED_UNIT = 1e-4;

/** Two sides of a quad cut on the diagonal its half was fitted with: the left half's is mirrored. */
const cutQuad = (right: boolean, a: number, below: number, b: number, belowB: number): readonly number[] => (right ? [a, below, b, b, below, belowB] : [a, below, belowB, a, belowB, b]);

/** The cover's points in the car's frame, ring by ring from its left end to its right, and its outer faces (the rim's returns left out), wound to face out. */
export function shellGrid(front: boolean, style: BodyStyle): { places: Float64Array; faces: Int32Array } {
  const { rows, points } = BUMPER_COVERS[style.id][front ? "front" : "rear"];
  const rings = points.length / 3 / rows - 1;
  const s = front ? 1 : -1;
  const places = new Float64Array((2 * rings + 1) * rows * 3);
  for (let ring = 0; ring <= 2 * rings; ring++) {
    for (let row = 0; row < rows; row++) {
      const [at, to] = [(Math.abs(ring - rings) * rows + row) * 3, (ring * rows + row) * 3];
      places[to] = Math.sign(ring - rings) * points[at]! * BAKED_UNIT;
      places[to + 1] = points[at + 1]! * BAKED_UNIT;
      places[to + 2] = s * points[at + 2]! * BAKED_UNIT;
    }
  }
  const faces: number[] = [];
  for (let ring = 1; ring < 2 * rings - 1; ring++) {
    for (let row = 1; row + 2 < rows; row++) {
      const [a, b] = [ring * rows + row, (ring + 1) * rows + row];
      const cut = cutQuad(ring >= rings, a, a + 1, b, b + 1);
      // Left to right and top to bottom, a front cover's quads run clockwise seen from outside, a rear one's counter-clockwise.
      for (let k = 0; k < 6; k += 3) faces.push(cut[k]!, cut[k + (front ? 1 : 2)]!, cut[k + (front ? 2 : 1)]!);
    }
  }
  return { places, faces: Int32Array.from(faces) };
}

/** Rows `first` to `last` of the cover's rings within `rings` of the middle, both sides, in the bumper's own space, facing out. With `reach` (m) the last ring stands at that |x|, on the cover between it and the ring inside it. */
function sheet(front: boolean, style: BodyStyle, first: number, last: number, rings: number, reach = NaN): THREE.BufferGeometry {
  const { rows, points } = BUMPER_COVERS[style.id][front ? "front" : "rear"];
  const { seat } = style.bumpers[front ? "front" : "rear"];
  const s = front ? 1 : -1;
  const count = last - first + 1;
  const point = (ring: number, row: number): number[] => {
    const at = (ring * rows + row) * 3;
    const own = [0, 1, 2].map((k) => points[at + k]! * BAKED_UNIT);
    if (Number.isNaN(reach) || ring < rings) return own;
    const inner = [0, 1, 2].map((k) => points[at - rows * 3 + k]! * BAKED_UNIT);
    const share = THREE.MathUtils.clamp((reach - inner[0]!) / (own[0]! - inner[0]!), 0, 1);
    return inner.map((v, k) => v + (own[k]! - v) * share);
  };
  const position: number[] = [];
  const uv: number[] = [];
  const index: number[] = [];
  for (let ring = -rings; ring <= rings; ring++) {
    for (let row = first; row <= last; row++) {
      const [x, y, z] = point(Math.abs(ring), row) as [number, number, number];
      position.push(Math.sign(ring) * x, y - seat.y, s * (z - seat.z));
      uv.push((ring + rings) / (2 * rings), (row - first) / (count - 1));
    }
  }
  const same = (a: number, b: number): boolean => [0, 1, 2].every((k) => position[a * 3 + k] === position[b * 3 + k]);
  for (let ring = 0; ring < 2 * rings; ring++) {
    for (let row = 0; row + 1 < count; row++) {
      const [a, b] = [ring * count + row, (ring + 1) * count + row];
      const cut = cutQuad(ring >= rings, a, a + 1, b, b + 1);
      // Two rows of a rim's return meet at its end: a triangle there has no area.
      for (let k = 0; k < 6; k += 3) if (!same(cut[k]!, cut[k + 1]!) && !same(cut[k + 1]!, cut[k + 2]!) && !same(cut[k + 2]!, cut[k]!)) index.push(cut[k]!, cut[k + (front ? 1 : 2)]!, cut[k + (front ? 2 : 1)]!);
    }
  }
  const geo = new THREE.BufferGeometry();
  geo.setAttribute("position", new THREE.Float32BufferAttribute(position, 3));
  geo.setAttribute("uv", new THREE.Float32BufferAttribute(uv, 2));
  geo.setIndex(index);
  // Wound out by its place on the cover, as `shellGrid`: read off its own middle, a hollow band of it faces in.
  geo.computeVertexNormals();
  return geo;
}

/** `geo` with every fold over the bumper's crease that still shares its vertices (`splitCreases` leaves one shared where softer faces join its two sides round a corner) given vertices of its own on one side. */
export function apartFolds(geo: THREE.BufferGeometry): THREE.BufferGeometry {
  const [position, uv] = [Array.from(geo.getAttribute("position").array), Array.from(geo.getAttribute("uv").array)];
  const index = Array.from(geo.getIndex()!.array);
  const corner = (k: number): THREE.Vector3 => new THREE.Vector3().fromArray(position, index[k]! * 3);
  const normals = Array.from({ length: index.length / 3 }, (_, t) => new THREE.Triangle(corner(t * 3), corner(t * 3 + 1), corner(t * 3 + 2)).getNormal(new THREE.Vector3()));
  const sharp = detCos(THREE.MathUtils.degToRad(CREASE_DEGREES.bumper));
  const edges = new Map<string, number>();
  for (let t = 0; t < normals.length; t++) {
    const own = [index[t * 3]!, index[t * 3 + 1]!, index[t * 3 + 2]!];
    const shares = own.some((v, k) => {
      const key = [v, own[(k + 1) % 3]!].sort((a, b) => a - b).join();
      const other = edges.get(key);
      if (other === undefined) edges.set(key, t);
      return other !== undefined && normals[t]!.dot(normals[other]!) <= sharp;
    });
    if (!shares) continue;
    for (let k = 0; k < 3; k++) {
      index[t * 3 + k] = position.length / 3;
      position.push(...position.slice(own[k]! * 3, own[k]! * 3 + 3));
      uv.push(...uv.slice(own[k]! * 2, own[k]! * 2 + 2));
    }
  }
  geo.setAttribute("position", new THREE.Float32BufferAttribute(position, 3));
  geo.setAttribute("uv", new THREE.Float32BufferAttribute(uv, 2));
  geo.setIndex(index);
  geo.deleteAttribute("normal");
  geo.computeVertexNormals();
  return geo;
}

/** The bumper as drawn, in its own space: one cover outside the skin from end to end, its rim returned through the skin. The contact cage reads `makeBumperGeometry`. */
export function makeBumperShell(front: boolean, style: BodyStyle): THREE.BufferGeometry {
  const { rows, points } = BUMPER_COVERS[style.id][front ? "front" : "rear"];
  return apartFolds(splitCreases(sheet(front, style, 0, rows - 1, points.length / 3 / rows - 1), CREASE_DEGREES.bumper));
}

/** The cover's own rows [first, last] again, `proud` (m) out along its normals: a band inlay, stopping at |x| `reach`, or at a ring that near it. */
export function makeShellInlay(front: boolean, style: BodyStyle, lines: readonly [first: number, last: number], proud: number, reach = Infinity): THREE.BufferGeometry {
  const { rows, points } = BUMPER_COVERS[style.id][front ? "front" : "rear"];
  const [first, last] = [lines[0], Math.min(rows - 2, lines[1])];
  // The last ring is the rim's return.
  let rings = points.length / 3 / rows - 2;
  const wide = (ring: number): number => points[(ring * rows + last) * 3]! * BAKED_UNIT;
  while (rings > 1 && wide(rings) > reach) rings--;
  const short = Number.isFinite(reach) && reach - wide(rings) > RING_NEAR;
  const geo = short ? sheet(front, style, first, last, rings + 1, reach) : sheet(front, style, first, last, rings);
  const [pos, normal] = [geo.getAttribute("position") as THREE.BufferAttribute, geo.getAttribute("normal")];
  for (let v = 0; v < pos.count; v++) pos.setXYZ(v, pos.getX(v) + normal.getX(v) * proud, pos.getY(v) + normal.getY(v) * proud, pos.getZ(v) + normal.getZ(v) * proud);
  return apartFolds(splitCreases(geo, CREASE_DEGREES.bumper));
}
