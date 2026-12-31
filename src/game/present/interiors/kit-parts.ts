import { mergeGeometries } from "three/addons/utils/BufferGeometryUtils.js";
import * as THREE from "three";
import type { Furnishing, ROOM_LOOK } from "../../world/openworld/interior-kinds.ts";
import type { InteriorKind } from "../../world/openworld/walk-graph.ts";
import { cyl, type Piece } from "../prefab-pieces.ts";
import { brick } from "./interior-brick.ts";

/** What a furnishing draws: lit and unlit pieces, in its own frame (its front along +x, its width along z, its base at y = 0, its middle at the origin). */
export type Parts = { solid: Piece[]; glow: Piece[] };

export type Look = (typeof ROOM_LOOK)[InteriorKind];

export type Maker = (piece: Furnishing, look: Look, kind: InteriorKind, out: Parts) => void;

export const BLACK = 0x1b1d22;
export const WHITE = 0xe8ebee;
export const STEEL = 0x8a9298;
export const GLASS = 0x7fb4c9;
export const GOLD = 0xc79a3c;
/** A board or plate's thickness and the margin it keeps from an edge, and a larger inset (m). */
export const TRIM = 0.05;
export const INSET = 0.1;
/** A face laid on another stands this far (m) proud of it, so the two never fight for the depth buffer. */
export const PROUD = 0.012;
/** A plate on a floor or under a ceiling stands this far (m) clear of the slab beside it, so the two never share a plane. */
export const PLATE_LIFT = 0.004;

/** A box of size (sx, sy, sz) centred at (x, z) with its base at `y0`. */
export const part = (sx: number, sy: number, sz: number, x: number, y0: number, z: number): THREE.BufferGeometry => brick(sx, sy, sz, x, y0 + sy / 2, z);

/** A vertical cylinder at (x, z) from `y0` to `y1`. */
export function post(radiusTop: number, radiusBottom: number, y0: number, y1: number, x = 0, z = 0): THREE.BufferGeometry {
  return cyl(radiusTop, radiusBottom, y0, y1, 10).translate(x, 0, z);
}

/** `parts` as one geometry with corners and normals only, to be copied (`copyOf`) wherever a furnishing stands that looks the same everywhere: a build pays for the copy and not for the making. */
export function templateOf(parts: readonly THREE.BufferGeometry[]): THREE.BufferGeometry {
  const flat = parts.map((part) => (part.index === null ? part : part.toNonIndexed()));
  for (const part of flat) part.deleteAttribute("uv");
  return mergeGeometries(flat);
}

/** A copy of a template to be turned and moved: its own corners and normals. */
export function copyOf(template: THREE.BufferGeometry): THREE.BufferGeometry {
  const copy = new THREE.BufferGeometry();
  for (const name of ["position", "normal"]) copy.setAttribute(name, new THREE.BufferAttribute((template.getAttribute(name).array as Float32Array).slice(), 3));
  return copy;
}
