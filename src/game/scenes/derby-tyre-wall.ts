import * as THREE from "three";
import { mergeGeometries } from "three/addons/utils/BufferGeometryUtils.js";
import { detCos, detSin } from "../kernel/physics-core.js";

/** A stack of tyres lying on their treads with their holes to the front, in a brick bond: the outline of a derby's tyre wall is its tyres', not its box's. */

const ROWS = 3;
/** A multiple of four, so a tyre's outline reaches its full height and width. */
const SIDES = 12;
/** Tyres from the front of the wall to its back. */
const DEEP = 3;
/** A tread's shoulder against its middle (share of the radius). */
const SHOULDER = 0.88;
/** The tyre texture packs two rows of two in a brick bond: the middle of each tyre it shows whole (uv), a tyre's radius, and the radius its tread is read at. */
const TYRES_SHOWN = [[0.25, 0.25], [0.75, 0.25], [0.5, 0.75]] as const;
const SHOWN_RADIUS = 0.245;
const TREAD_RADIUS = 0.21;
/** What fills the gaps between tyres: a box this share of the wall, in the texture's black between them. */
const CORE = { across: 0.94, up: 0.9, deep: 0.9 } as const;
const GAP_UV = [0.5, 0.4375] as const;

/** One stack of `DEEP` tyres lying along x, `radius` (m) in a wall `depth` deep, the hub at the origin; only a `seen` one (the top row, a row's ends) has its treads: the core stands behind the holes of the rest. */
function tyreStack(depth: number, radius: number, shown: number, seen: boolean): THREE.BufferGeometry {
  const [u, v] = TYRES_SHOWN[shown % TYRES_SHOWN.length]!;
  const faces = [-1, 1].map((side) => {
    const face = new THREE.CircleGeometry(radius * (seen ? SHOULDER : 1), SIDES).rotateY((side * Math.PI) / 2).translate((side * depth) / 2, 0, 0);
    const map = face.getAttribute("uv");
    for (let at = 0; at < map.count; at++) map.setXY(at, u + (map.getX(at) - 0.5) * 2 * SHOWN_RADIUS, v + (map.getY(at) - 0.5) * 2 * SHOWN_RADIUS);
    return face;
  });
  if (!seen) return mergeGeometries(faces);
  const tread = new THREE.CylinderGeometry(radius, radius, depth, SIDES, DEEP * 2, true).rotateZ(-Math.PI / 2);
  const position = tread.getAttribute("position");
  const uv = tread.getAttribute("uv");
  for (let at = 0; at < position.count; at++) {
    const share = Math.floor(at / (SIDES + 1)) % 2 === 0 ? SHOULDER : 1;
    position.setXYZ(at, position.getX(at), position.getY(at) * share, position.getZ(at) * share);
    const turn = uv.getX(at) * 2 * Math.PI;
    uv.setXY(at, u + TREAD_RADIUS * detSin(turn), v + TREAD_RADIUS * detCos(turn));
  }
  tread.computeVertexNormals();
  return mergeGeometries([tread, ...faces]);
}

/** A tyre wall filling the box of half extents (`hx`, `hz`) and `height`, its middle at the origin, its faces to local x. */
export function tyreWall(hx: number, height: number, hz: number): THREE.BufferGeometry {
  const radius = height / ROWS / 2;
  const across = Math.floor(hz / radius);
  const pitch = (2 * hz) / across;
  const core = new THREE.BoxGeometry(2 * hx * CORE.deep, height * CORE.up, 2 * hz * CORE.across).translate(0, (height * (CORE.up - 1)) / 2, 0);
  const coreUv = core.getAttribute("uv");
  for (let at = 0; at < coreUv.count; at++) coreUv.setXY(at, ...GAP_UV);
  const parts: THREE.BufferGeometry[] = [core];
  for (let row = 0; row < ROWS; row++) {
    const shifted = row % 2;
    for (let tyre = 0; tyre < across - shifted; tyre++) {
      const end = tyre === 0 || tyre === across - shifted - 1;
      parts.push(tyreStack(2 * hx, radius, row * 2 + tyre, row === ROWS - 1 || end).scale(1, 1, pitch / 2 / radius).translate(0, -height / 2 + radius * (2 * row + 1), -hz + pitch * (tyre + 0.5 + shifted / 2)));
    }
  }
  return mergeGeometries(parts);
}
