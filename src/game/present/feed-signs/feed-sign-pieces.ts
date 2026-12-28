import * as THREE from "three";
import { cornersOf, LIGHT_FLOATS } from "../interiors/interior-pack.ts";
import type { Piece } from "../prefab-pieces.ts";
import { signCellRect, type SignCell } from "./feed-sign-atlas.ts";

export type Vec = readonly [number, number, number];
/** A coloured piece of a sign: its geometry with atlas uvs, its sRGB colour and how much of it glows (0-1), unsteadily when it is a screen's light. */
export type SignPiece = { geometry: THREE.BufferGeometry; colour: number; glow: number; flickers?: boolean };

export const NO_TURN: Vec = [0, 0, 0];
const UP = new THREE.Vector3(0, 1, 0);

const [whiteU0, whiteV0, whiteU1, whiteV1] = signCellRect("white");
const WHITE_UV = [(whiteU0 + whiteU1) / 2, (whiteV0 + whiteV1) / 2] as const;

/** `geometry` turned and stood at `at`, plain coloured. */
export function piece(geometry: THREE.BufferGeometry, colour: number, at: Vec, turn: Vec = NO_TURN, glow = 0): SignPiece {
  const uv = geometry.getAttribute("uv") as THREE.BufferAttribute;
  for (let corner = 0; corner < uv.count; corner++) uv.setXY(corner, WHITE_UV[0], WHITE_UV[1]);
  geometry.applyMatrix4(new THREE.Matrix4().makeRotationFromEuler(new THREE.Euler(...turn)).setPosition(...at));
  return { geometry, colour, glow };
}

export const box = (size: Vec, at: Vec, colour: number, turn: Vec = NO_TURN, glow = 0): SignPiece => piece(new THREE.BoxGeometry(...size), colour, at, turn, glow);
export const tube = (bottom: number, top: number, height: number, at: Vec, colour: number, sides = 6, turn: Vec = NO_TURN, glow = 0): SignPiece => piece(new THREE.CylinderGeometry(top, bottom, height, sides), colour, at, turn, glow);

/** A ball squashed to `size` (its three radii). */
export function ball(size: Vec, at: Vec, colour: number, sides = 6, glow = 0, turn: Vec = NO_TURN): SignPiece {
  return piece(new THREE.SphereGeometry(1, sides, Math.max(3, sides - 2)).scale(...size), colour, at, turn, glow);
}

/** A straight rod between two points. */
export function rod(from: Vec, to: Vec, radius: number, colour: number, sides = 4, glow = 0): SignPiece {
  const a = new THREE.Vector3(...from);
  const along = new THREE.Vector3(...to).sub(a);
  const turn = new THREE.Euler().setFromQuaternion(new THREE.Quaternion().setFromUnitVectors(UP, along.clone().normalize()));
  const middle = a.addScaledVector(along, 0.5);
  return tube(radius, radius, along.length(), [middle.x, middle.y, middle.z], colour, sides, [turn.x, turn.y, turn.z], glow);
}

/** A printed face `width` by `height`, looking down z. */
export function card(cell: SignCell, width: number, height: number, at: Vec, turn: Vec = NO_TURN, glow = 0): SignPiece {
  const made = piece(new THREE.PlaneGeometry(width, height), 0xffffff, at, turn, glow);
  const [u0, v0, u1, v1] = signCellRect(cell);
  const uv = made.geometry.getAttribute("uv") as THREE.BufferAttribute;
  uv.setXY(0, u0, v1);
  uv.setXY(1, u1, v1);
  uv.setXY(2, u0, v0);
  uv.setXY(3, u1, v0);
  return made;
}

/** A flat patch of cloth, paper or leaf through `outline` (x, y), facing z. */
export function patch(outline: readonly (readonly [number, number])[], at: Vec, colour: number, turn: Vec = NO_TURN): SignPiece {
  return piece(new THREE.ShapeGeometry(new THREE.Shape(outline.map(([x, y]) => new THREE.Vector2(x, y)))), colour, at, turn);
}

/** A sign as a `PackedMesh` takes it: its pieces, and for each of their corners, in that mesh's fourth stream (`light`), the atlas u and v, the glow and whether it flickers. */
export type SignShape = { readonly corners: number; readonly pieces: readonly Piece[]; readonly light: Float32Array };

export function shapeOf(pieces: readonly SignPiece[]): SignShape {
  const corners = pieces.reduce((sum, { geometry }) => sum + cornersOf(geometry), 0);
  const light = new Float32Array(corners * LIGHT_FLOATS);
  let at = 0;
  for (const { geometry, glow, flickers } of pieces) {
    const uv = geometry.getAttribute("uv");
    const count = cornersOf(geometry);
    for (let corner = 0; corner < count; corner++, at += LIGHT_FLOATS) {
      const vertex = geometry.index === null ? corner : geometry.index.getX(corner);
      light[at] = uv.getX(vertex);
      light[at + 1] = uv.getY(vertex);
      light[at + 2] = glow;
      light[at + 3] = flickers === true ? 1 : 0;
    }
  }
  return { corners, pieces: pieces.map(({ geometry, colour }): Piece => [geometry, colour]), light };
}
