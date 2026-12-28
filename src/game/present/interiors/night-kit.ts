import * as THREE from "three";
import type { FurnishingKind } from "../../world/openworld/interior-kinds.ts";
import type { Piece } from "../prefab-pieces.ts";
import { cornersOf, LIGHT_FLOATS } from "./interior-pack.ts";
import { BLACK, INSET, part, STEEL, TRIM, WHITE, type Maker } from "./kit-parts.ts";

const CABINET = 0x15151a;
const CONE = 0x3a3a42;
const MORTAR = 0x3b2420;
const BRICKS = [0x6b3226, 0x7a3b2c, 0x5c2a21, 0x84452f] as const;
const COPPER = 0x8a5a3c;
/** The dance floor's lights, by where a tile is in its pattern. */
const TILES = [0xff2fb0, 0x22c8ff, 0x8a3cff, 0xffc23c] as const;
const TILE = 0.6;
/** A face laid on another stands this far (m) proud of it, so the two never fight for the depth buffer. */
const PROUD = 0.012;

/** A flat round of `radius` whose face looks along the piece's front. */
const round = (radius: number, x: number, y: number, z: number): THREE.BufferGeometry => new THREE.CircleGeometry(radius, 14).rotateY(Math.PI / 2).translate(x, y, z);
/** A pipe `length` m long that runs across the piece. */
const pipe = (radius: number, length: number, x: number, y: number): THREE.BufferGeometry => new THREE.CylinderGeometry(radius, radius, length, 8, 1, true).rotateX(Math.PI / 2).translate(x, y, 0);

/** `glow` lit in time: `phase` (0 to under 1) is the share of the beat it comes on after. */
function onBeat(geometry: THREE.BufferGeometry, phase: number): THREE.BufferGeometry {
  geometry.userData.phase = phase;
  return geometry;
}

/** The light stream of a room's lamps and screens (`PackedMesh.add`): full light, its last float a piece's phase where it is lit in time (`onBeat`) and 1 where it is steady; null when all of them are. */
export function beatOf(glow: readonly Piece[]): Float32Array | null {
  if (!glow.some(([geometry]) => geometry.userData.phase !== undefined)) return null;
  const light = new Float32Array(glow.reduce((sum, [geometry]) => sum + cornersOf(geometry), 0) * LIGHT_FLOATS).fill(1);
  let at = 0;
  for (const [geometry] of glow) {
    const end = at + cornersOf(geometry) * LIGHT_FLOATS;
    const phase: unknown = geometry.userData.phase;
    if (typeof phase === "number") for (let corner = at; corner < end; corner += LIGHT_FLOATS) light[corner + 3] = phase;
    at = end;
  }
  return light;
}

/** Tiles in a black frame, lit one hue after the next along the diagonals. */
const danceFloor: Maker = (piece, _look, _kind, out) => {
  out.solid.push([part(piece.depth + INSET, PROUD, piece.width + INSET, 0, 0, 0), BLACK]);
  const rows = Math.round(piece.depth / TILE);
  const columns = Math.round(piece.width / TILE);
  for (let row = 0; row < rows; row++) {
    for (let column = 0; column < columns; column++) {
      const step = (row + column) % TILES.length;
      const tile = new THREE.PlaneGeometry(TILE - 0.04, TILE - 0.04).rotateX(-Math.PI / 2).translate((row - (rows - 1) / 2) * TILE, 2 * PROUD, (column - (columns - 1) / 2) * TILE);
      out.glow.push([onBeat(tile, step / TILES.length), TILES[(row + 3 * column) % TILES.length]!]);
    }
  }
};

/** Two decks and a mixer on a desk with a lit front; whoever plays stands at its back. */
const djBooth: Maker = (piece, _look, _kind, out) => {
  const front = piece.depth / 2;
  const top = piece.height;
  out.solid.push([part(piece.depth, top - TRIM, piece.width, 0, 0, 0), CABINET], [part(piece.depth + TRIM, TRIM, piece.width + TRIM, 0, top - TRIM, 0), CONE]);
  for (const side of [-1, 1]) {
    out.solid.push([part(0.42, 0.06, 0.46, 0, top, side * 0.6), STEEL], [new THREE.CylinderGeometry(0.17, 0.17, 0.02, 16).translate(0, top + 0.07, side * 0.6), BLACK], [part(0.24, 0.015, 0.02, -0.02, top + 0.085, side * 0.6 + 0.19), WHITE]);
    out.glow.push([onBeat(part(PROUD, 0.7, 0.05, front + PROUD, 0.12, side * 0.85), side > 0 ? 0 : 0.5), TILES[0]]);
  }
  out.solid.push([part(0.36, 0.1, 0.34, 0, top, 0), BLACK]);
  out.glow.push([part(0.2, 0.01, 0.24, -0.04, top + 0.1, 0), TILES[1]]);
  for (let bar = 0; bar < 5; bar++) out.glow.push([onBeat(part(PROUD, 0.16 + 0.1 * (2 - Math.abs(bar - 2)), 0.12, front + PROUD, 0.3, (bar - 2) * 0.24), bar / 5), TILES[bar % TILES.length]!]);
};

/** A stack of two cabinets with their cones. */
const speaker: Maker = (piece, _look, _kind, out) => {
  const front = piece.depth / 2;
  const low = piece.height * 0.55;
  out.solid.push([part(piece.depth, low - 0.02, piece.width, 0, 0, 0), CABINET], [part(piece.depth - 0.08, piece.height - low, piece.width - 0.06, 0, low, 0), CABINET]);
  for (const [radius, y, x] of [[0.28, 0.32, front], [0.28, 0.88, front], [0.22, low + 0.32, front - 0.04], [0.09, low + 0.74, front - 0.04]] as const) out.solid.push([round(radius, x + PROUD, y, 0), CONE], [round(radius * 0.4, x + 2 * PROUD, y, 0), BLACK]);
};

const cashMachine: Maker = (piece, _look, _kind, out) => {
  const front = piece.depth / 2;
  out.solid.push([part(piece.depth, piece.height, piece.width, 0, 0, 0), 0x2f5f7d], [part(0.12, 0.03, piece.width - INSET, front + 0.05, 0.95, 0), STEEL], [part(PROUD, 0.05, 0.2, front + PROUD / 2, 0.75, 0), BLACK]);
  out.glow.push([part(PROUD, 0.26, 0.34, front + PROUD, 1.05, 0), 0x9fd0ff], [part(PROUD, 0.1, piece.width - INSET, front + PROUD, 1.38, 0), 0x3cff9a]);
};

/** A shut door in its frame, a restroom's figure on it. */
const wallDoor: Maker = (piece, look, _kind, out) => {
  const front = piece.depth / 2;
  out.solid.push([part(piece.depth, piece.height, piece.width, 0, 0, 0), look.trim], [part(PROUD, piece.height - 0.09, piece.width - 0.18, front + PROUD / 2, 0.02, 0), look.accent]);
  out.solid.push([part(0.05, 0.03, 0.12, front + 0.04, 1, piece.width / 2 - 0.2), STEEL], [round(0.05, front + 2 * PROUD, 1.72, 0), WHITE], [part(PROUD, 0.16, 0.1, front + PROUD, 1.49, 0), WHITE]);
};

const pipes: Maker = (piece, _look, _kind, out) => {
  out.solid.push([pipe(0.1, piece.width, 0, 0.1), STEEL], [pipe(0.05, piece.width, 0.2, 0.12), COPPER], [pipe(0.035, piece.width, -0.18, 0.13), CONE]);
  for (let strap = 0; strap < 4; strap++) out.solid.push([part(piece.depth + 0.04, 0.02, 0.05, 0, 0.21, (strap - 1.5) * (piece.width / 4)), BLACK]);
};

/** Bare brick laid in courses, each course half a brick on. */
const brickwork: Maker = (piece, _look, _kind, out) => {
  const long = 0.5;
  const high = 0.2;
  const joint = 0.03;
  out.solid.push([part(piece.depth, piece.height, piece.width, 0, 0, 0), MORTAR]);
  for (let course = 0; course < Math.floor(piece.height / high); course++) {
    for (let at = -piece.width / 2 - (course % 2) * (long / 2); at < piece.width / 2; at += long) {
      const from = Math.max(at, -piece.width / 2);
      const wide = Math.min(at + long, piece.width / 2) - from - joint;
      if (wide <= joint) continue;
      const pick = (course * 7 + Math.round((at + piece.width) / long) * 3) % BRICKS.length;
      out.solid.push([new THREE.PlaneGeometry(wide, high - joint).rotateY(Math.PI / 2).translate(piece.depth / 2 + PROUD, (course + 0.5) * high, from + wide / 2 + joint / 2), BRICKS[pick]!]);
    }
  }
};

/** A letter's tubes in its own box, one wide and one high: from x, from y, to x, to y. */
const LETTERS: Readonly<Record<string, readonly (readonly [number, number, number, number])[]>> = {
  T: [[0, 1, 1, 1], [0.5, 0, 0.5, 1]],
  H: [[0, 0, 0, 1], [1, 0, 1, 1], [0, 0.5, 1, 0.5]],
  E: [[0, 0, 0, 1], [0, 0, 1, 0], [0, 0.5, 0.8, 0.5], [0, 1, 1, 1]],
  P: [[0, 0, 0, 1], [0, 1, 1, 1], [1, 0.5, 1, 1], [0, 0.5, 1, 0.5]],
  I: [[0.5, 0, 0.5, 1]],
};
const NAME = "THE PIT";
const TUBE = 0.045;

/** The club's name in tubes, read from the piece's front. */
const neonName: Maker = (piece, _look, _kind, out) => {
  const pitch = piece.width / NAME.length;
  const wide = pitch * 0.68;
  for (const [at, letter] of [...NAME].entries()) {
    const left = piece.width / 2 - at * pitch;
    for (const [x0, y0, x1, y1] of LETTERS[letter] ?? []) {
      out.glow.push([part(TUBE, (y1 - y0) * piece.height + TUBE, (x1 - x0) * wide + TUBE, 0, y0 * piece.height, left - ((x0 + x1) / 2) * wide), piece.tint]);
    }
  }
};

const neonTube: Maker = (piece, _look, _kind, out) => {
  out.glow.push([part(piece.depth, piece.height, piece.width, 0, 0, 0), piece.tint]);
};

const spotlight: Maker = (piece, _look, _kind, out) => {
  out.solid.push([part(0.04, 0.12, 0.04, 0, piece.height - 0.12, 0), BLACK], [part(piece.depth, 0.16, piece.width, 0, 0.03, 0), BLACK]);
  out.glow.push([part(0.14, 0.02, 0.14, 0, 0.01, 0), piece.tint]);
};

export const NIGHT_MAKERS = { danceFloor, djBooth, speaker, cashMachine, wallDoor, pipes, brickwork, neonName, neonTube, spotlight } as const satisfies Partial<Record<FurnishingKind, Maker>>;
