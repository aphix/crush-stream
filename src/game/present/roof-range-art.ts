import * as THREE from "three";
import { MAT } from "../kernel/material-ids.ts";
import { tagMaterial } from "../vehicle/material-class.ts";
import { fittingBox, type Roof, type RoofBox, roofPoint } from "../world/openworld/openworld-roofs.ts";
import { BOARD_HEIGHT, CLUB_BAG, COURSE_RAIL, FELT_HEIGHT, HOLES, MAT_HEIGHT, NET, NETS, type Patch, RANGE_BOARD, type RangeSite, TEES, WINDMILL, windmillTurn } from "../world/openworld/roof-range.ts";

const TURF = 0x33703c;
const TURF_EDGE = 0x24302a;
const FELT = 0x26784a;
const TIMBER = 0x7a5534;
const NET_CORD = 0x3a4a42;
const POST = 0x2b2c31;
const WHITE = 0xf2f0e8;
const BUCKET = 0xa63a2c;
const BAG = 0x27476e;
const BAG_TRIM = 0xd9b44a;
const STEEL = 0xb8bcc2;
const HOLE_DARK = 0x0a0a0c;
const PANEL = 0x1f5c3c;
const MILL_WALL = 0xe9dfc8;
const MILL_CAP = 0xb03a2e;
const FLAGS = [0xe5533d, 0xf0b92e, 0x3b7fd1] as const;

/** What lies on something flat stands this proud of it (m): less flickers from across the park. */
const PROUD = 0.012;
const BALL = 0.045;
const POST_WIDE = 0.05;
/** A net's cords (m): this far apart and this thick. */
const MESH = 0.25;
const CORD = 0.014;
const RAIL_POST_EVERY = 2.4;
const FLAG = { pole: 0.95, halfPole: 0.015, wide: 0.28, high: 0.17, half: 0.003, under: 0.02 } as const;
/** The bands round the bag, the upper one this far under its mouth, and the white border round the board (m). */
const BAND = 0.05;
const BAND_UNDER = 0.04;
const BORDER = 0.05;
/** The board's letters, a row a line, drawn as runs of squares. */
const LETTERS = ["#### .##. #... ####", "#... #..# #... #...", "#.## #..# #... ###.", "#..# #..# #... #...", "#### .##. #### #..."];

type Piece = RoofBox & { colour: number };
/** Adds a box of a colour in a roof's own frame, `y0` to `y1` m over it. */
type Add = (colour: number, patch: Patch, y0: number, y1: number) => void;

const about = (x: number, back: number, halfX: number, halfBack = halfX): Patch => ({ x0: x - halfX, x1: x + halfX, back0: back - halfBack, back1: back + halfBack });

function netPieces(add: Add, x: number): void {
  const { back0, back1, height } = NET;
  for (const back of [back0, back1]) add(POST, about(x, back, POST_WIDE / 2), 0, height + POST_WIDE);
  const cord = { x0: x - CORD / 2, x1: x + CORD / 2 };
  for (let y = MESH; y <= height + 0.01; y += MESH) add(NET_CORD, { ...cord, back0, back1 }, y - CORD, y);
  for (let back = back0 + MESH; back < back1 - 0.1; back += MESH) add(NET_CORD, { ...cord, back0: back - CORD / 2, back1: back + CORD / 2 }, 0, height);
}

function teePieces(add: Add, { mat, ball, bucket }: (typeof TEES)[number]): void {
  add(TURF_EDGE, { x0: mat.x0 - 0.04, x1: mat.x1 + 0.04, back0: mat.back0 - 0.04, back1: mat.back1 + 0.04 }, 0, 0.025);
  add(TURF, mat, 0, MAT_HEIGHT);
  // The line of the ball, for whoever tees off next.
  add(WHITE, about(ball.x, mat.back1 - 0.25, 0.02, 0.15), 0, MAT_HEIGHT + PROUD);
  add(BUCKET, about(bucket.x, bucket.back, 0.14), 0, 0.24);
  for (const [dx, dz, y] of [[-0.07, -0.06, 0], [0.05, -0.07, 0], [0.07, 0.06, 0], [-0.04, 0.07, 0], [0, 0, 0.03]] as const) add(WHITE, about(bucket.x + dx, bucket.back + dz, BALL / 2), 0.24 + y, 0.24 + y + BALL);
}

function bagPieces(add: Add): void {
  const { x, back, half, height } = CLUB_BAG;
  add(BAG, about(x, back, half), 0, height);
  for (const y of [2 * BAND, height - BAND_UNDER - BAND]) add(BAG_TRIM, about(x, back, half + 0.01), y, y + BAND);
  add(BAG_TRIM, about(x, back - half, half * 0.6, 0.05), 0.25, 0.55);
  for (const [dx, dz, up] of [[-0.09, -0.06, 0.34], [0.03, 0.08, 0.28], [0.1, -0.05, 0.38], [-0.05, 0.09, 0.24]] as const) {
    add(STEEL, about(x + dx, back + dz, 0.009), height, height + up);
    add(up > 0.3 ? POST : STEEL, about(x + dx + 0.03, back + dz, 0.055, 0.022), height + up, height + up + 0.05);
  }
}

function boardPieces(add: Add): void {
  const { x0, x1, back, bottom, top, thick } = RANGE_BOARD;
  for (const x of [x0 + 0.2, x1 - 0.2]) add(POST, about(x, back + thick, POST_WIDE / 2), 0, top);
  add(WHITE, { x0: x0 - BORDER, x1: x1 + BORDER, back0: back - thick / 2, back1: back + thick / 2 }, bottom - BORDER, top + BORDER);
  add(PANEL, { x0, x1, back0: back - thick / 2 - 0.01, back1: back + thick / 2 + 0.01 }, bottom, top);
  const columns = LETTERS[0]!.length;
  const square = Math.min((x1 - x0 - 0.3) / columns, (top - bottom - 0.24) / LETTERS.length);
  const left = (x0 + x1 - columns * square) / 2;
  const high = (top + bottom + LETTERS.length * square) / 2;
  for (const [row, line] of LETTERS.entries()) {
    for (const run of line.matchAll(/#+/g)) {
      const from = left + run.index * square;
      add(WHITE, { x0: from, x1: from + run[0].length * square, back0: back - thick / 2 - 0.03, back1: back }, high - (row + 1) * square, high - row * square);
    }
  }
}

function holePieces(add: Add, { felt, boards, tee, cup }: (typeof HOLES)[number], colour: number): void {
  for (const patch of felt) add(FELT, patch, 0, FELT_HEIGHT);
  for (const patch of boards) add(TIMBER, patch, 0, BOARD_HEIGHT);
  add(WHITE, about(tee.x, tee.back, 0.18, 0.02), 0, FELT_HEIGHT + PROUD);
  add(HOLE_DARK, about(cup.x, cup.back, 0.06), 0, FELT_HEIGHT + PROUD);
  add(WHITE, about(cup.x, cup.back, FLAG.halfPole), 0, FLAG.pole);
  add(colour, { x0: cup.x, x1: cup.x + FLAG.wide, back0: cup.back - FLAG.half, back1: cup.back + FLAG.half }, FLAG.pole - FLAG.under - FLAG.high, FLAG.pole - FLAG.under);
}

function millPieces(add: Add): void {
  const { x, back0, back1, half, gate, gateHeight, hub } = WINDMILL;
  const middle = (back0 + back1) / 2;
  // A hair proud of the hole's boards, which stand in the same place.
  for (const side of [-1, 1]) add(MILL_WALL, about(x + (side * (half + gate)) / 2, middle, (half - gate) / 2 + 0.01, (back1 - back0) / 2 + 0.01), 0, gateHeight);
  add(MILL_CAP, about(x, middle, half + 0.03, (back1 - back0) / 2 + 0.03), gateHeight, gateHeight + 0.07);
  add(MILL_WALL, about(x, middle, 0.6, 0.45), gateHeight + 0.07, 0.95);
  add(MILL_WALL, about(x, middle, 0.48, 0.42), 0.95, hub + 0.25);
  add(MILL_CAP, about(x, middle, 0.56, 0.5), hub + 0.25, hub + 0.38);
  add(MILL_CAP, about(x, middle, 0.36, 0.32), hub + 0.38, hub + 0.52);
  add(HOLE_DARK, about(x, back0 + 0.09, 0.12, 0.02), 0.62, 0.86);
}

/** What the golf puts on roof number `at`, which is `roof`, as coloured boxes. */
export function rangePiecesOf(site: RangeSite | null, at: number, roof: Roof): Piece[] {
  const out: Piece[] = [];
  if (site === null) return out;
  const add: Add = (colour, patch, y0, y1) => void out.push({ ...fittingBox(roof, patch, y0, y1), colour });
  if (at === site.course) {
    boardPieces(add);
    for (const [number, hole] of HOLES.entries()) holePieces(add, hole, FLAGS[number]!);
    millPieces(add);
    const long = 2 * roof.halfDepth;
    for (const y of [0.5, COURSE_RAIL.height]) add(TIMBER, { x0: COURSE_RAIL.x - COURSE_RAIL.thick / 2, x1: COURSE_RAIL.x + COURSE_RAIL.thick / 2, back0: 0, back1: long }, y - 0.1, y);
    const posts = Math.round(long / RAIL_POST_EVERY);
    // The first and the last stand a little in from the parapets' outer faces.
    for (let post = 0; post <= posts; post++) add(TIMBER, about(COURSE_RAIL.x, 0.08 + (post * (long - 0.16)) / posts, 0.05), 0, COURSE_RAIL.height);
    return out;
  }
  const on = at === site.hatch ? "hatch" : at === site.home ? "home" : null;
  for (const net of NETS) if (net.on === on) netPieces(add, net.x);
  for (const tee of TEES) if (tee.on === on) teePieces(add, tee);
  if (on === "home") bagPieces(add);
  return out;
}

/** The four blades of the mini golf's windmill, one draw, turned by the crowd's clock. */
export class WindmillBlades {
  readonly mesh: THREE.Mesh;
  private readonly reach: number;

  constructor(roof: Roof, reach: number) {
    const { x, back0, blade, bladeWide, bladeOut, hub } = WINDMILL;
    const shape = new THREE.Shape();
    const [near, wide] = [0.05, bladeWide / 2];
    // A cross of four sails round the hub; the first hangs down.
    const outline = [[-near, -near], [-wide, -0.25], [-wide, -blade], [wide, -blade], [wide, -0.25]] as const;
    for (let sail = 0; sail < 4; sail++) {
      const [cos, sin] = [[1, 0], [0, 1], [-1, 0], [0, -1]][sail]!;
      for (const [px, py] of outline) {
        const [qx, qy] = [px * cos! - py * sin!, px * sin! + py * cos!];
        if (sail === 0 && px === -near) shape.moveTo(qx, qy);
        else shape.lineTo(qx, qy);
      }
    }
    const material = tagMaterial(new THREE.MeshStandardMaterial({ color: WHITE, roughness: 0.75 }), MAT.GENERIC);
    this.mesh = new THREE.Mesh(new THREE.ExtrudeGeometry(shape, { depth: 0.03, bevelEnabled: false }), material);
    this.mesh.name = "range-windmill";
    const at = roofPoint(roof, roof.halfDepth - back0 + bladeOut, -x);
    this.mesh.position.set(at.x, roof.top + hub, at.z);
    // The sails' own +z looks out to the street.
    this.mesh.rotation.y = roof.yaw + Math.PI / 2;
    this.mesh.receiveShadow = true;
    this.mesh.visible = false;
    this.reach = reach;
  }

  /** Once a frame. */
  update(eyeX: number, eyeZ: number, seconds: number): void {
    const { position, rotation } = this.mesh;
    const dx = position.x - eyeX;
    const dz = position.z - eyeZ;
    this.mesh.visible = dx * dx + dz * dz < this.reach * this.reach;
    if (this.mesh.visible) rotation.z = windmillTurn(seconds);
  }

  dispose(): void {
    this.mesh.geometry.dispose();
    (this.mesh.material as THREE.Material).dispose();
  }
}
