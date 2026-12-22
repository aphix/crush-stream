import * as THREE from "three";
import { BUMPER_COVERS } from "./bumper-covers.ts";
import { splitCreases } from "./car-crease.ts";
import { CREASE_DEGREES, ensureOutwardNormals } from "./car-mesh.ts";
import type { BodyStyle } from "./car-variants.ts";

/** The baked points' unit (m): `scripts/bake-bumper-covers.mjs` writes tenths of a millimetre. */
const BAKED_UNIT = 1e-4;

/** Rows `first` to `last` of the cover's rings within `rings` of the middle, both sides, in the bumper's own space. */
function sheet(front: boolean, style: BodyStyle, first: number, last: number, rings: number): THREE.BufferGeometry {
  const end = front ? "front" : "rear";
  const { rows, points } = BUMPER_COVERS[style.id][end];
  const { seat } = style.bumpers[end];
  const s = front ? 1 : -1;
  const count = last - first + 1;
  const position: number[] = [];
  const uv: number[] = [];
  const index: number[] = [];
  for (let ring = -rings; ring <= rings; ring++) {
    for (let row = first; row <= last; row++) {
      const at = (Math.abs(ring) * rows + row) * 3;
      position.push(Math.sign(ring) * points[at]! * BAKED_UNIT, points[at + 1]! * BAKED_UNIT - seat.y, s * (points[at + 2]! * BAKED_UNIT - seat.z));
      uv.push((ring + rings) / (2 * rings), (row - first) / (count - 1));
    }
  }
  for (let ring = 0; ring < 2 * rings; ring++) {
    for (let row = 0; row + 1 < count; row++) {
      const [a, b] = [ring * count + row, (ring + 1) * count + row];
      // The left half's quads are cut on the mirrored diagonal: the fit cleared the skin with the right half's.
      if (ring >= rings) index.push(a, a + 1, b, b, a + 1, b + 1);
      else index.push(a, a + 1, b + 1, a, b + 1, b);
    }
  }
  const geo = new THREE.BufferGeometry();
  geo.setAttribute("position", new THREE.Float32BufferAttribute(position, 3));
  geo.setAttribute("uv", new THREE.Float32BufferAttribute(uv, 2));
  geo.setIndex(index);
  ensureOutwardNormals(geo);
  return geo;
}

/** The bumper as drawn, in its own space: one cover outside the skin from end to end, its rim returned through the skin. The contact cage reads `makeCageBumperGeometry`. */
export function makeBumperShell(front: boolean, style: BodyStyle): THREE.BufferGeometry {
  const { rows, points } = BUMPER_COVERS[style.id][front ? "front" : "rear"];
  return splitCreases(sheet(front, style, 0, rows - 1, points.length / 3 / rows - 1), CREASE_DEGREES.bumper);
}

/** The cover's own rows [first, last] again, `proud` (m) out along its normals: a band inlay, stopping at the last ring whose face stands within |x| `reach`. */
export function makeShellInlay(front: boolean, style: BodyStyle, lines: readonly [first: number, last: number], proud: number, reach = Infinity): THREE.BufferGeometry {
  const { rows, points } = BUMPER_COVERS[style.id][front ? "front" : "rear"];
  const [first, last] = [lines[0], Math.min(rows - 2, lines[1])];
  // The last ring is the rim's return.
  let rings = points.length / 3 / rows - 2;
  while (rings > 1 && points[(rings * rows + last) * 3]! * BAKED_UNIT > reach) rings--;
  const geo = sheet(front, style, first, last, rings);
  const [pos, normal] = [geo.getAttribute("position") as THREE.BufferAttribute, geo.getAttribute("normal")];
  for (let v = 0; v < pos.count; v++) pos.setXYZ(v, pos.getX(v) + normal.getX(v) * proud, pos.getY(v) + normal.getY(v) * proud, pos.getZ(v) + normal.getZ(v) * proud);
  return geo;
}
