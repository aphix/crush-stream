import * as THREE from "three";
import { MAT } from "../kernel/material-ids.ts";
import { PREFAB } from "../world/constants.ts";
import { mulberry32, type Placed } from "../world/placements.ts";
import { box, cyl, painted, type Piece } from "./prefab-pieces.ts";
import { drawCell } from "./track-mesh.ts";

/** The spectators in a course's grandstands: simple seated figures on the `grandstand` prefab's seat rows, one instanced draw a draw cell. Drawing's only: no collider and no shadow (they sit under the roof). */

/** The prefab's seat rows (m, its frame): how many, the front one's middle on x and its seat's top, and what each row back adds. */
const ROWS = { count: 5, x: 2.65, y: 1, back: -1.2, up: 0.8 } as const;
/** Seats along a row: the outermost's distance (m) from the middle, metres a seat, the share taken and the share of those on their feet with both arms up. */
const SEATS = { reach: 14, pitch: 0.62, taken: 0.62, cheering: 0.14 } as const;
/** How far (m) a figure sits off its seat's middle, either way along the row. */
const SHUFFLE = 0.1;
/** What standing up adds to a figure's height (m). */
const RISE = 0.42;
/** A raised arm leans out (rad) from a shoulder this far (m) off the spine. */
const ARM_LEAN = 0.3;
const ARM_OUT = 0.2;
const SHIRTS = [0xb8352c, 0x2f5fa8, 0xe0ddd2, 0x2b2d33, 0xd9a321, 0x3f7a4a, 0x7d8894, 0xc56a33] as const;
const TROUSERS = [0x2c3448, 0x3a3733, 0x6b6250] as const;
const SKINS = [0xe2b593, 0xc68b62, 0x8a5a3c, 0x5d3b28] as const;
const HAIR = [0x2a1f18, 0x4d3423, 0x8a6a3c, 0x1b1b1d, 0xb8352c] as const;

const pick = <T>(from: readonly T[], share: number): T => from[Math.floor(share * from.length)]!;

/** One figure facing +x with its seat's top at the origin. */
function figurePieces(random: () => number, x: number, y: number, z: number): Piece[] {
  const standing = random() < SEATS.cheering;
  const [shirt, trousers, skin, hair] = [pick(SHIRTS, random()), pick(TROUSERS, random()), pick(SKINS, random()), pick(HAIR, random())];
  const hip = y + (standing ? RISE : 0);
  const pieces: Piece[] = [
    [cyl(0.17, 0.2, 0, 0.56, 5, true).scale(0.75, 1, 1.1).translate(x, hip, z), shirt, MAT.GRANDSTAND_SEAT],
    [cyl(0.115, 0.07, 0.55, 0.74, 5, true).translate(x, hip, z), skin, MAT.GRANDSTAND_SEAT],
    [cyl(0.05, 0.125, 0.73, 0.86, 5, true).translate(x, hip, z), hair, MAT.GRANDSTAND_SEAT],
  ];
  if (!standing) return [...pieces, [new THREE.PlaneGeometry(0.42, 0.34).rotateX(-Math.PI / 2).rotateY(Math.PI / 2).translate(x + 0.24, y + 0.1, z), trousers, MAT.GRANDSTAND_SEAT]];
  pieces.push([box(0.2, RISE + 0.4, 0.3, x + 0.1, y + (RISE - 0.4) / 2, z), trousers, MAT.GRANDSTAND_SEAT]);
  for (const side of [-1, 1]) pieces.push([cyl(0.03, 0.05, 0, 0.52, 3, true).rotateX(side * ARM_LEAN).translate(x, hip + 0.5, z + side * ARM_OUT), skin, MAT.GRANDSTAND_SEAT]);
  return pieces;
}

function crowdGeometry(): THREE.BufferGeometry {
  const random = mulberry32(1);
  const pieces: Piece[] = [];
  for (let row = 0; row < ROWS.count; row++) {
    for (let z = -SEATS.reach; z <= SEATS.reach; z += SEATS.pitch) {
      if (random() >= SEATS.taken) continue;
      pieces.push(...figurePieces(random, ROWS.x + row * ROWS.back, ROWS.y + row * ROWS.up, z + (random() * 2 - 1) * SHUFFLE));
    }
  }
  return painted(pieces);
}

/** The crowds of `placed`'s grandstands, none on a course without one. */
export function standCrowds(placed: readonly Placed[], material: THREE.Material): THREE.InstancedMesh[] {
  const byCell = new Map<number, Placed[]>();
  for (const p of placed) {
    if (p.prefab !== PREFAB.grandstand) continue;
    const key = drawCell(p.x, p.z);
    const stands = byCell.get(key);
    if (stands) stands.push(p);
    else byCell.set(key, [p]);
  }
  if (byCell.size === 0) return [];
  const geometry = crowdGeometry();
  const at = new THREE.Object3D();
  return [...byCell.values()].map((stands) => {
    const mesh = new THREE.InstancedMesh(geometry, material, stands.length);
    for (const [slot, p] of stands.entries()) {
      at.position.set(p.x, p.y, p.z);
      at.rotation.y = p.yaw;
      at.scale.set(p.sx, p.sy, p.sz);
      at.updateMatrix();
      mesh.setMatrixAt(slot, at.matrix);
    }
    mesh.computeBoundingSphere();
    return mesh;
  });
}
