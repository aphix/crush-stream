import * as THREE from "three";
import { MAT } from "../kernel/material-ids.ts";
import { tagMaterial } from "../vehicle/material-class.ts";
import { drawnHalf } from "../world/openworld/openworld-facade-solids.ts";
import { LADDER, PARAPET, parapetsOf, ROOF_KIT, roofPoint, type Roof, type RoofBox } from "../world/openworld/openworld-roofs.ts";
import { ladderAcross, LANDING, rungBaseOf, wayPoint, type RoofSolids, type WayUp } from "../world/openworld/openworld-ways-up.ts";
import { rangeSiteOf } from "../world/openworld/roof-range.ts";
import type { OpenWorldMap } from "../world/openworld/walk-graph.ts";
import { rangePiecesOf, WindmillBlades } from "./roof-range-art.ts";

/** How far (m) from the eye the roofs' parapets, ladders and fire escapes are drawn, and how far it moves before they are picked again. */
export const ROOF_WORKS_REACH = { desktop: 110, phone: 55 } as const;
const PICK_AGAIN = 6;

const IRON = 0x2b2c31;
const IRON_FLOOR = 0x3a3b40;
const RUST = 0x5b3a2a;
const BRICK = 0x8a5545;
const COPING = 0xb9b2a4;
const LID = 0x6a6d72;
const DARK = 0x08080a;
const CANVAS = 0x3f6f7a;
/** Sections (m): a ladder's rails and rungs, a landing's brackets, the parapet's coping and how far it hangs over, the open lid and the frame of its shaft. */
const RAIL = 0.045;
const RUNG = 0.03;
const BRACKET = 0.05;
const COPING_HEIGHT = 0.07;
const COPING_OVER = 0.03;
const LID_THICK = 0.06;
const FRAME = 0.07;
const CHAIR_BAR = 0.03;
/** A chair's hind posts stand this proud (m) of its canvas all round: faces in one plane flicker. */
const CHAIR_PROUD = 0.012;

type Piece = RoofBox & { colour: number };

/** A box from a way's frame: along the wall toward the landings, up, and out from the wall. */
function wayBox(out: Piece[], way: WayUp, colour: number, along0: number, along1: number, y0: number, y1: number, out0: number, out1: number): void {
  const a = wayPoint(way, along0, out0);
  const b = wayPoint(way, along1, out1);
  out.push({ x0: Math.min(a.x, b.x), z0: Math.min(a.z, b.z), x1: Math.max(a.x, b.x), z1: Math.max(a.z, b.z), y0, y1, colour });
}

/** The ladder from `from` up to the roof, its rungs on the climber's grid, its rails on over the top for a handhold. */
function ladderPieces(out: Piece[], way: WayUp, from: number): void {
  const half = LADDER.width / 2;
  const off = LADDER.off;
  for (const side of [-1, 1]) wayBox(out, way, IRON, side * half - RAIL / 2, side * half + RAIL / 2, from, way.top + LADDER.over, off - RAIL / 2, off + RAIL / 2);
  const base = rungBaseOf(way);
  for (let y = base + Math.ceil((from + 0.05 - base) / LADDER.rung) * LADDER.rung; y < way.top + 0.01; y += LADDER.rung) wayBox(out, way, IRON, -half, half, y - RUNG / 2, y + RUNG / 2, off - RUNG / 2, off + RUNG / 2);
  // Stays into the wall every couple of metres; a hatch's ladder leans on its curb.
  for (let y = way.top - 0.6; y > from + 0.5; y -= 2.4) for (const side of [-1, 1]) wayBox(out, way, RUST, side * half - RAIL / 2, side * half + RAIL / 2, y - RAIL / 2, y + RAIL / 2, 0, off - RAIL / 2);
}

function landingPieces(out: Piece[], way: WayUp, y: number): void {
  const { from, to, out: reach, thick, rail, bar } = LANDING;
  wayBox(out, way, IRON_FLOOR, from, to, y - thick, y, 0, reach);
  for (const height of [rail, rail / 2]) {
    wayBox(out, way, IRON, from, to, y + height - bar, y + height, reach - bar, reach);
    wayBox(out, way, IRON, to - bar, to, y + height - bar, y + height, 0, reach - bar);
  }
  for (const along of [from, (from + to - bar) / 2, to - bar]) wayBox(out, way, IRON, along, along + bar, y, y + rail - bar, reach - bar, reach);
  for (const along of [from + 0.1, to - 0.1 - BRACKET]) {
    wayBox(out, way, RUST, along, along + BRACKET, y - thick - BRACKET, y - thick, 0, reach - 0.1);
    wayBox(out, way, RUST, along, along + BRACKET, y - thick - 0.55, y - thick, 0, BRACKET);
  }
}

/** A box on a roof: from its middle toward the street, across it, and up from it. */
function roofBox(out: Piece[], roof: Roof, colour: number, out0: number, out1: number, across0: number, across1: number, y0: number, y1: number): void {
  const a = roofPoint(roof, out0, across0);
  const b = roofPoint(roof, out1, across1);
  out.push({ x0: Math.min(a.x, b.x), z0: Math.min(a.z, b.z), x1: Math.max(a.x, b.x), z1: Math.max(a.z, b.z), y0: roof.top + y0, y1: roof.top + y1, colour });
}

/** The open hatch: a frame round the dark shaft over the shut lid the kit draws, and the lid swung up on its far side. */
function hatchPieces(out: Piece[], roof: Roof): void {
  const { x, back, half, curb, lid, lidOver } = ROOF_KIT.hatch;
  const face = drawnHalf(2 * roof.halfDepth);
  const reach = half + lidOver + 0.01;
  const box = (colour: number, across0: number, across1: number, back0: number, back1: number, y0: number, y1: number): void => roofBox(out, roof, colour, face - back0, face - back1, across0 - x, across1 - x, y0, y1);
  const top = curb + lid;
  box(DARK, -reach, reach, back - reach, back + reach, curb - 0.01, top + 0.005);
  for (const side of [-1, 1]) {
    box(LID, side * reach - FRAME / 2, side * reach + FRAME / 2, back - reach, back + reach, curb - 0.01, top + 0.03);
    box(LID, -reach, reach, back + side * reach - FRAME / 2, back + side * reach + FRAME / 2, curb - 0.01, top + 0.03);
  }
  box(LID, reach, reach + LID_THICK, back - half, back + half, top, top + 2 * half);
}

function parapetPieces(out: Piece[], roof: Roof, way: WayUp | undefined): void {
  for (const piece of parapetsOf(roof, ladderAcross(way, roof))) {
    for (const [over, y0, y1, colour] of [[0, 0, PARAPET.height - COPING_HEIGHT, BRICK], [COPING_OVER, PARAPET.height - COPING_HEIGHT, PARAPET.height, COPING]] as const) {
      roofBox(out, roof, colour, piece.out0 - over, piece.out1 + over, piece.across0, piece.across1, y0, y1);
    }
  }
}

/** Two folding chairs behind the front parapet, facing the street. */
function chairPieces(out: Piece[], roof: Roof): void {
  const { x, back, half, seat, top } = ROOF_KIT.chairs;
  const face = drawnHalf(2 * roof.halfDepth);
  for (const middle of x) {
    const box = (colour: number, across0: number, across1: number, back0: number, back1: number, y0: number, y1: number): void => roofBox(out, roof, colour, face - back - back0, face - back - back1, across0 - middle, across1 - middle, y0, y1);
    box(CANVAS, -half, half, -half, half, seat - CHAIR_BAR, seat);
    box(CANVAS, -half, half, half - CHAIR_BAR, half, seat + 0.12, top);
    for (const side of [-half, half - CHAIR_BAR]) {
      box(LID, side, side + CHAIR_BAR, -half, -half + CHAIR_BAR, 0, seat - CHAIR_BAR);
      box(LID, side - CHAIR_PROUD, side + CHAIR_BAR + CHAIR_PROUD, half - CHAIR_BAR - CHAIR_PROUD, half + CHAIR_PROUD, 0, top + CHAIR_PROUD);
    }
  }
}

function piecesOf({ roof }: RoofSolids, way: WayUp | undefined): Piece[] {
  const out: Piece[] = [];
  parapetPieces(out, roof, way);
  if (way === undefined) return out;
  if (way.foot > 0) {
    hatchPieces(out, roof);
    chairPieces(out, roof);
    ladderPieces(out, way, way.top - 0.1);
    return out;
  }
  ladderPieces(out, way, 0.15);
  for (const y of way.landings) landingPieces(out, way, y);
  return out;
}

const BOX_FLOATS = 6;

/** The roofs' parapets, the ways up onto them and the golf on three of them, all one instanced box, one draw: the ones near the eye. */
export class RoofWorks {
  readonly mesh: THREE.InstancedMesh;
  /** The mini golf's turning blades; null on a map without its roof. */
  readonly blades: WindmillBlades | null;
  private readonly roofs: readonly RoofSolids[];
  /** Every box as its middle and its size, and its colour (linear), roof by roof; `first[at]` is roof `at`'s first. */
  private readonly boxes: Float32Array;
  private readonly colours: Float32Array;
  private readonly first: Int32Array;
  private readonly reach: number;
  private pickedX = Infinity;
  private pickedZ = Infinity;

  constructor(map: Pick<OpenWorldMap, "places" | "roofs" | "ways">, reach: number) {
    this.roofs = map.roofs ?? [];
    this.reach = reach;
    const wayOn = new Map((map.ways ?? []).map((way) => [way.roof, way]));
    const range = rangeSiteOf(map.places, this.roofs.map(({ roof }) => roof));
    this.blades = range === null ? null : new WindmillBlades(this.roofs[range.course]!.roof, reach);
    const perRoof = this.roofs.map((each, at) => [...piecesOf(each, wayOn.get(at)), ...rangePiecesOf(range, at, each.roof)]);
    const pieces = perRoof.flat();
    this.first = new Int32Array(this.roofs.length + 1);
    for (let at = 0; at < perRoof.length; at++) this.first[at + 1] = this.first[at]! + perRoof[at]!.length;
    this.boxes = Float32Array.from(pieces.flatMap((p) => [(p.x0 + p.x1) / 2, (p.y0 + p.y1) / 2, (p.z0 + p.z1) / 2, p.x1 - p.x0, p.y1 - p.y0, p.z1 - p.z0]));
    const colour = new THREE.Color();
    this.colours = Float32Array.from(pieces.flatMap((p) => colour.setHex(p.colour).toArray()));
    const material = tagMaterial(new THREE.MeshStandardMaterial({ roughness: 0.75, metalness: 0.1 }), MAT.GENERIC);
    this.mesh = new THREE.InstancedMesh(new THREE.BoxGeometry(1, 1, 1), material, Math.max(1, pieces.length));
    this.mesh.name = "roof-works";
    this.mesh.instanceColor = new THREE.InstancedBufferAttribute(new Float32Array(3 * Math.max(1, pieces.length)), 3);
    this.mesh.receiveShadow = true;
    this.mesh.count = 0;
    this.mesh.visible = false;
  }

  /** Once a frame, at crowd second `seconds`. */
  update(eyeX: number, eyeZ: number, seconds: number): void {
    this.blades?.update(eyeX, eyeZ, seconds);
    const dx = eyeX - this.pickedX;
    const dz = eyeZ - this.pickedZ;
    if (dx * dx + dz * dz < PICK_AGAIN * PICK_AGAIN) return;
    this.pickedX = eyeX;
    this.pickedZ = eyeZ;
    const { boxes, colours, first, mesh } = this;
    const matrices = mesh.instanceMatrix.array;
    const tints = mesh.instanceColor!.array;
    let count = 0;
    for (let at = 0; at < this.roofs.length; at++) {
      const { roof } = this.roofs[at]!;
      const awayX = roof.x - eyeX;
      const awayZ = roof.z - eyeZ;
      if (awayX * awayX + awayZ * awayZ > this.reach * this.reach) continue;
      for (let box = first[at]!; box < first[at + 1]!; box++, count++) {
        const from = BOX_FLOATS * box;
        const to = 16 * count;
        for (let axis = 0; axis < 3; axis++) {
          matrices[to + 5 * axis] = boxes[from + 3 + axis]!;
          matrices[to + 12 + axis] = boxes[from + axis]!;
          tints[3 * count + axis] = colours[3 * box + axis]!;
        }
        matrices[to + 15] = 1;
      }
    }
    mesh.count = count;
    mesh.visible = count > 0;
    mesh.instanceMatrix.needsUpdate = true;
    mesh.instanceColor!.needsUpdate = true;
    mesh.computeBoundingSphere();
  }

  dispose(): void {
    this.mesh.geometry.dispose();
    (this.mesh.material as THREE.Material).dispose();
    this.mesh.dispose();
    this.blades?.dispose();
  }
}
