import * as THREE from "three";
import { signCellRect, type SignCell } from "./feed-sign-atlas.ts";

export type Vec = readonly [number, number, number];
/** A coloured piece of a sign: its geometry with atlas uvs, its sRGB colour and how much of it glows (0-1). */
export type SignPiece = { geometry: THREE.BufferGeometry; colour: number; glow: number };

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

/** A sign's triangles, corner by corner: position, normal and linear colour (3 floats each), atlas uv (2) and glow (1). */
export type SignShape = { corners: number; position: Float32Array; normal: Float32Array; colour: Float32Array; uv: Float32Array; glow: Float32Array };

/** `pieces` as one shape; their geometries are spent. */
export function merged(pieces: readonly SignPiece[]): SignShape {
  const flat = pieces.map(({ geometry, colour, glow }) => ({ geometry: geometry.index === null ? geometry : geometry.toNonIndexed(), colour, glow }));
  const corners = flat.reduce((sum, { geometry }) => sum + geometry.getAttribute("position").count, 0);
  const shape: SignShape = { corners, position: new Float32Array(corners * 3), normal: new Float32Array(corners * 3), colour: new Float32Array(corners * 3), uv: new Float32Array(corners * 2), glow: new Float32Array(corners) };
  const tint = new THREE.Color();
  let at = 0;
  for (const { geometry, colour, glow } of flat) {
    const { count } = geometry.getAttribute("position");
    shape.position.set(geometry.getAttribute("position").array, at * 3);
    shape.normal.set(geometry.getAttribute("normal").array, at * 3);
    shape.uv.set(geometry.getAttribute("uv").array, at * 2);
    shape.glow.fill(glow, at, at + count);
    tint.setHex(colour);
    for (let corner = at; corner < at + count; corner++) tint.toArray(shape.colour, corner * 3);
    at += count;
    geometry.dispose();
  }
  return shape;
}
