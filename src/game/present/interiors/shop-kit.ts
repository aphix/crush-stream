import * as THREE from "three";
import type { FurnishingKind } from "../../world/openworld/interior-kinds.ts";
import { BLACK, GLASS, INSET, part, post, STEEL, TRIM, WHITE, type Maker, type Parts } from "./kit-parts.ts";

const RUBBER = 0x24262a;
const CHROME = 0xc3cacd;
const BRICK = 0x9a4a35;
const EMBER = 0xff8a3c;
const DOUGH = 0xe6c48a;
const SAUCE = 0xc2452d;
const FELT = 0x2c6b4a;
const GINGER = 0xd08a3c;
const CAR_PAINT = { lifted: 0x9e2b25, parked: 0x2f5f7d } as const;
/** A face laid on another stands this far (m) proud of it, so the two never fight for the depth buffer. */
const PROUD = 0.012;
const ROUND = 14;

/** A disc `thick` m deep whose axis is the piece's front: a washer's door, a dryer's, a car's wheel seen from ahead. */
const disc = (radius: number, thick: number, x: number, y: number, z: number): THREE.BufferGeometry => new THREE.CylinderGeometry(radius, radius, thick, ROUND).rotateZ(Math.PI / 2).translate(x, y, z);
/** A disc whose axis runs across the piece: a wheel on its axle. */
const wheel = (radius: number, thick: number, x: number, y: number, z: number): THREE.BufferGeometry => new THREE.CylinderGeometry(radius, radius, thick, ROUND).rotateX(Math.PI / 2).translate(x, y, z);

/** A machine's round glass door: the chrome ring, the glass in it. */
function porthole(out: Parts, front: number, y: number, radius: number): void {
  out.solid.push([disc(radius, 0.04, front + 0.02, y, 0), CHROME], [disc(radius - 0.05, 0.04, front + 0.02 + PROUD, y, 0), 0x3f565f]);
}

const washer: Maker = (piece, look, _kind, out) => {
  const front = piece.depth / 2 - TRIM;
  out.solid.push([part(piece.depth - TRIM, piece.height, piece.width - 0.01, -TRIM / 2, 0, 0), WHITE], [part(PROUD * 2, 0.16, piece.width - TRIM, front, piece.height - 2 * INSET, 0), look.accent], [part(0.03, 0.05, 0.1, front + PROUD, piece.height - 0.14, 0.18), BLACK]);
  porthole(out, front, 0.46, 0.25);
};

const dryer: Maker = (piece, look, _kind, out) => {
  const front = piece.depth / 2 - TRIM;
  out.solid.push([part(piece.depth - TRIM, piece.height, piece.width - 0.01, -TRIM / 2, 0, 0), WHITE], [part(PROUD * 2, 0.12, piece.width - TRIM, front, 0.92, 0), look.accent]);
  porthole(out, front, 0.5, 0.29);
  porthole(out, front, 1.46, 0.29);
};

const laundryCart: Maker = (piece, look, _kind, out) => {
  const basket = 0.35;
  for (const side of [-1, 1]) {
    out.solid.push([part(piece.depth, basket, 0.03, 0, 0.3, side * (piece.width / 2 - 0.015)), CHROME], [part(0.03, 1.5, 0.03, 0, 0.3, side * (piece.width / 2 - 0.05)), CHROME]);
    for (const end of [-1, 1]) out.solid.push([part(0.05, 0.3, 0.05, end * (piece.depth / 2 - 0.05), 0, side * (piece.width / 2 - 0.06)), BLACK]);
  }
  for (const end of [-1, 1]) out.solid.push([part(0.03, basket, piece.width - TRIM, end * (piece.depth / 2 - 0.015), 0.3, 0), CHROME]);
  out.solid.push([part(piece.depth - TRIM, 0.02, piece.width - TRIM, 0, 0.31, 0), CHROME], [part(0.03, 0.03, piece.width - 0.14, 0, 1.76, 0), CHROME], [part(piece.depth - 0.14, 0.26, piece.width - 0.16, 0, 0.34, 0), look.fabric]);
};

/** The table the card room plays at, with its own stools round it: nobody of the shop's sits here. */
const cardTable: Maker = (piece, _look, _kind, out) => {
  out.solid.push([post(0.65, 0.65, piece.height - 0.05, piece.height), 0x5a3a26], [post(0.58, 0.58, piece.height, piece.height + PROUD), FELT], [post(0.07, 0.09, 0.04, piece.height - 0.05), 0x5a3a26], [post(0.3, 0.32, 0, 0.04), 0x5a3a26]);
  for (let seat = 0; seat < 6; seat++) {
    const turn = (seat * Math.PI) / 3;
    const x = Math.cos(turn) * 0.92;
    const z = Math.sin(turn) * 0.92;
    out.solid.push([post(0.18, 0.18, 0.42, 0.47, x, z), 0x7b2a26], [post(0.03, 0.12, 0, 0.42, x, z), BLACK]);
  }
  for (const [x, z] of [[0.2, 0.1], [0.12, -0.25], [-0.22, 0.2], [-0.1, -0.05]] as const) out.solid.push([part(0.09, 0.006, 0.06, x, piece.height + PROUD, z), WHITE]);
};

/** The barbers' station: a ledge with drawers, three framed mirrors toward the chairs, bottles between; the till at its street end. */
const barberStation: Maker = (piece, look, _kind, out) => {
  out.solid.push([part(piece.depth, piece.height - TRIM, piece.width, 0, 0, 0), look.wood], [part(piece.depth + TRIM, TRIM, piece.width + TRIM, 0, piece.height - TRIM, 0), 0xd9d6cf], [part(0.3, 0.24, 0.36, 0, piece.height, piece.width / 2 - 0.25), BLACK]);
  for (const along of [-1.3, 0, 1.3]) {
    out.solid.push([part(0.05, 0.85, 0.85, 0.02, piece.height, along), look.trim], [part(0.02, 0.73, 0.73, -0.013, piece.height + 0.06, along), GLASS], [part(PROUD * 2, 0.22, 0.8, -piece.depth / 2, piece.height - 4 * INSET, along), look.accent]);
    for (const [bottle, tone] of [0x2b7bb0, 0xc99a3a, 0x3d8a58].entries()) out.solid.push([post(0.03, 0.03, piece.height, piece.height + 3 * TRIM, -0.12, along + 0.5 + bottle * 0.08), tone]);
  }
};

const barberChair: Maker = (_piece, look, _kind, out) => {
  out.solid.push([post(0.28, 0.32, 0, 0.05), CHROME], [post(0.06, 0.06, 0.05, 0.4), CHROME], [part(0.52, 0.12, 0.5, 0.02, 0.4, 0), look.fabric], [part(0.12, 0.62, 0.48, -0.27, 0.48, 0), look.fabric], [part(0.1, 0.16, 0.26, -0.28, 1.12, 0), look.fabric], [part(0.22, 0.03, 0.36, 0.44, 0.18, 0), CHROME], [part(0.04, 0.25, 0.06, 0.32, 0.18, 0), CHROME]);
  for (const side of [-1, 1]) out.solid.push([part(0.42, 0.05, 0.07, -0.02, 0.68, side * 0.29), look.trim], [part(0.05, 0.2, 0.05, 0.1, 0.48, side * 0.28), CHROME]);
};

const barberPole: Maker = (piece, _look, _kind, out) => {
  const foot = 0.34;
  const cap = piece.height - 2 * INSET;
  out.solid.push([post(0.13, 0.15, 0, foot), CHROME], [post(0.14, 0.12, cap, cap + INSET), CHROME], [post(0.03, 0.1, cap + INSET, piece.height), CHROME]);
  const bands = 9;
  const tall = (cap - foot) / bands;
  for (let band = 0; band < bands; band++) out.glow.push([post(0.1, 0.1, foot + band * tall, foot + (band + 1) * tall), [0xf4f4f4, 0xc8242c, 0xf4f4f4, 0x2450a8][band % 4]!]);
};

/** A reclined chair with its neck in a wash basin. */
const washChair: Maker = (piece, look, _kind, out) => {
  const back = -piece.depth / 2;
  out.solid.push([part(0.35, 0.8, 0.5, back + 0.18, 0, 0), WHITE], [part(0.4, 0.16, 0.6, back + 2 * INSET, 0.8, 0), WHITE], [part(0.28, 0.01, 0.44, back + 2 * INSET, 0.96, 0), 0x4b5a61], [part(0.04, 0.16, 0.04, back + TRIM, 0.96, 0), CHROME]);
  out.solid.push([part(0.5, 0.42, 0.58, 0.18, 0, 0), look.wood], [part(0.6, 0.12, 0.6, 0.16, 0.42, 0), look.fabric], [part(0.14, 0.46, 0.58, -0.17, 0.42, 0), look.fabric]);
};

/** The brick oven: a square base with logs under it, the dome over a steel shelf, its mouth lit by the fire. */
const pizzaOven: Maker = (piece, _look, _kind, out) => {
  const front = piece.depth / 2;
  const shelf = 1;
  out.solid.push([part(piece.depth - 3 * TRIM, shelf, piece.width, -0.075, 0, 0), BRICK], [part(piece.depth, 0.08, piece.width + TRIM, 0, shelf, 0), STEEL], [part(PROUD * 2, 0.55, 0.9, front - 0.15, 0.2, 0), BLACK]);
  for (const [z, y] of [[-0.25, 0.24], [0, 0.24], [0.25, 0.24], [-0.12, 0.4], [0.13, 0.4]] as const) out.solid.push([disc(0.08, 0.1, front - INSET, y + 0.06, z), 0x7a5636]);
  const dome = new THREE.SphereGeometry(1, 16, 7, 0, Math.PI * 2, 0, Math.PI / 2).scale(piece.depth / 2 - 0.12, piece.height - shelf - 0.28, piece.width / 2 - 0.08).translate(-0.05, shelf + 0.08, 0);
  out.solid.push([dome, 0xb8583e], [part(0.3, 0.62, 0.96, front - 0.25, shelf + 0.08, 0), 0x8a3f2d], [part(PROUD * 2, 0.42, 0.72, front - 0.1, shelf + 0.08, 0), BLACK], [post(0.13, 0.13, piece.height - 3 * INSET, piece.height + 9 * INSET, -0.3), STEEL]);
  out.glow.push([part(PROUD, 0.2, 0.6, front - 0.1 + PROUD * 1.5, shelf + 0.09, 0), EMBER]);
};

/** Whole pies under a glass front on the counter. */
const pizzaCase: Maker = (piece, _look, _kind, out) => {
  out.solid.push([part(piece.depth, 0.03, piece.width, 0, 0, 0), STEEL], [part(piece.depth - TRIM, 0.02, piece.width - TRIM, -0.02, piece.height - 0.02, 0), GLASS]);
  for (const side of [-1, 1]) out.solid.push([part(piece.depth - TRIM, piece.height - TRIM, 0.02, -0.02, 0.03, side * (piece.width / 2 - 0.02)), CHROME]);
  for (const along of [-0.5, 0, 0.5]) out.solid.push([post(0.21, 0.21, 0.03, 0.05, 0, along), DOUGH], [post(0.18, 0.18, 0.05, 0.062, 0, along), SAUCE], [part(0.06, 0.012, 0.06, 0.07, 0.062, along + 0.05), 0xf2dfa0], [part(0.06, 0.012, 0.06, -0.08, 0.062, along - 0.06), 0xf2dfa0]);
};

const prepTable: Maker = (piece, _look, _kind, out) => {
  out.solid.push([part(piece.depth, 0.05, piece.width, 0, piece.height - 0.05, 0), STEEL], [part(piece.depth - 0.1, 0.04, piece.width - 0.1, 0, 0.25, 0), STEEL]);
  for (const side of [-1, 1]) for (const end of [-1, 1]) out.solid.push([part(0.05, piece.height - 0.05, 0.05, end * (piece.depth / 2 - 0.04), 0, side * (piece.width / 2 - 0.04)), CHROME]);
  for (const [tray, tone] of [SAUCE, 0xf2dfa0, 0x3f7a3d, 0x8c3b2a].entries()) out.solid.push([part(0.2, 0.08, 0.2, -0.2, piece.height, -0.7 + tray * 0.26), tone]);
  out.solid.push([post(0.17, 0.17, piece.height, piece.height + 0.03, 0.12, 0.6), DOUGH], [part(0.4, 0.3, 0.42, 0, 0.29, -0.4), WHITE], [part(0.36, 0.22, 0.4, 0, 0.29, 0.4), WHITE]);
};

/** A dark board hung over the counter, its lines of dishes and prices in light paint. */
const menuBoard: Maker = (piece, look, _kind, out) => {
  out.solid.push([part(piece.depth, piece.height, piece.width, 0, 0, 0), look.trim]);
  for (const panel of [-1, 0, 1]) {
    const middle = (panel * piece.width) / 3;
    out.glow.push([part(PROUD, piece.height - 0.1, piece.width / 3 - 0.08, piece.depth / 2, 0.05, middle), 0x2a2321]);
    for (let line = 0; line < 5; line++) out.glow.push([part(PROUD, 0.03, line === 0 ? 0.6 : 0.42, piece.depth / 2 + PROUD, piece.height - 0.17 - line * 0.12, middle + (line === 0 ? 0 : 0.1)), line === 0 ? 0xffc24a : 0xe9e2d2]);
  }
};

const liftPost: Maker = (piece, look, _kind, out) => {
  out.solid.push([part(piece.depth, piece.height, piece.width - 0.1, 0, 0, 0), look.accent], [part(piece.depth + 0.25, 0.04, piece.width, 0.02, 0, 0), STEEL], [part(0.7, 0.1, 0.12, piece.depth / 2 + 0.3, 1.48, -0.1), 0xd8a21f], [part(0.7, 0.1, 0.12, piece.depth / 2 + 0.3, 1.48, 0.12), 0xd8a21f]);
};

const CAR_WHEEL = 0.31;
/** Where a car's axles stand from its middle, toward its nose and tail (m). */
const AXLES = [1.3, -1.3] as const;

/** A sedan of boxes: sills and lower body, a cabin with its glass, bumpers and lamps. */
function carBody(out: Parts, width: number, length: number, paint: number): void {
  const side = width / 2;
  out.solid.push([part(length - 2 * INSET, 0.42, width - TRIM, 0, 0.36, 0), paint], [part(length - 0.7, 0.18, width - 3 * TRIM, 0.05, 0.2, 0), BLACK], [part(length, 0.18, width - INSET, 0, 0.38, 0), 0x3a3f43]);
  out.solid.push([part(2, 0.4, width - 3 * INSET, -0.25, 0.78, 0), 0x22303a], [part(1.6, 0.05, width - 0.34, -0.25, 1.18, 0), paint]);
  for (const end of [0.72, -0.25, -1.2]) for (const across of [-1, 1]) out.solid.push([part(0.08, 0.4, 0.05, end, 0.78, across * (side - 0.14)), paint]);
  for (const across of [-1, 1]) out.solid.push([part(0.03, 0.12, 0.34, length / 2, 0.58, across * (side - 0.32)), WHITE], [part(0.03, 0.12, 0.3, -length / 2, 0.6, across * (side - 0.3)), 0xa31d1d], [part(0.02, 0.04, 0.02, 0, 0.7, across * side), CHROME]);
}

function carWheels(out: Parts, width: number, hanging: number, missing: number): void {
  let at = 0;
  for (const axle of AXLES) {
    for (const across of [-1, 1]) {
      if (at++ === missing) {
        out.solid.push([wheel(0.15, 0.06, axle, CAR_WHEEL, across * (width / 2 - 0.12)), STEEL]);
        continue;
      }
      out.solid.push([wheel(CAR_WHEEL, 0.2, axle, CAR_WHEEL - hanging, across * (width / 2 - 0.12)), RUBBER], [wheel(0.19, 0.03, axle, CAR_WHEEL - hanging, across * (width / 2 - 0.015)), CHROME]);
    }
  }
}

const liftedCar: Maker = (piece, _look, _kind, out) => {
  carBody(out, piece.width, piece.depth, CAR_PAINT.lifted);
  carWheels(out, piece.width, 0.08, -1);
  out.solid.push([part(3, 0.1, 0.14, -0.4, 0.1, 0.1), STEEL], [part(0.7, 0.12, 0.35, -1.2, 0.08, -0.35), STEEL]);
};

/** On the floor with its hood up, the front wheel off and lying beside its jack stand under the sill. */
const parkedCar: Maker = (piece, _look, _kind, out) => {
  carBody(out, piece.width, piece.depth, CAR_PAINT.parked);
  carWheels(out, piece.width, 0, 1);
  const hood = part(1.05, 0.04, piece.width - 3 * INSET, 0.52, 0, 0).rotateZ(0.95).translate(0.95, 0.82, 0);
  out.solid.push([hood, CAR_PAINT.parked], [part(0.9, 0.06, piece.width - 4 * INSET, 1.45, 0.78, 0), BLACK], [part(0.45, 0.14, 0.5, 1.45, 0.8, 0), STEEL], [part(0.12, 0.3, 0.12, 0.8, 0, piece.width / 2 - 0.2), 0xc2281f]);
};

const toolChest: Maker = (piece, _look, _kind, out) => {
  out.solid.push([part(piece.depth, piece.height - 0.1, piece.width, 0, 0.1, 0), 0xb0251f], [part(piece.depth - 0.1, 0.1, piece.width - 0.1, 0, 0, 0), BLACK]);
  for (let drawer = 0; drawer < 6; drawer++) out.solid.push([part(PROUD * 2, 0.13, piece.width - INSET, piece.depth / 2, 0.18 + drawer * 0.17, 0), 0x8f1d18], [part(0.04, 0.02, piece.width - 3 * INSET, piece.depth / 2 + 0.01, 0.27 + drawer * 0.17, 0), CHROME]);
};

const tireRack: Maker = (piece, _look, _kind, out) => {
  for (const side of [-1, 1]) for (const end of [-1, 1]) out.solid.push([part(0.05, piece.height, 0.05, end * (piece.depth / 2 - 0.03), 0, side * (piece.width / 2 - 0.03)), STEEL]);
  for (const shelf of [0.12, 0.83, 1.54]) {
    for (const end of [-1, 1]) out.solid.push([part(0.05, 0.05, piece.width - INSET, end * 0.16, shelf, 0), STEEL]);
    for (let tire = 0; tire < 8; tire++) out.solid.push([wheel(0.31, 0.2, 0, shelf + 0.35, (tire - 3.5) * 0.25), RUBBER]);
  }
};

/** Wrenches by size, a hammer and a saw hung on a board. */
const pegboard: Maker = (piece, look, _kind, out) => {
  out.solid.push([part(piece.depth, piece.height, piece.width, 0, 0, 0), look.wood]);
  const face = piece.depth / 2 + 0.01;
  for (let tool = 0; tool < 9; tool++) out.solid.push([part(0.02, 0.18 + tool * 0.03, 0.035, face, 0.7 - tool * 0.03, -1.3 + tool * 0.14), CHROME], [part(0.02, 0.05, 0.08, face + PROUD, 0.86, -1.3 + tool * 0.14), CHROME]);
  out.solid.push([part(0.03, 0.34, 0.04, face, 0.4, 0.3), 0xc27a2c], [part(0.05, 0.07, 0.2, face, 0.74, 0.3), BLACK], [part(0.02, 0.12, 0.5, face, 0.6, 0.85), CHROME], [part(0.03, 0.14, 0.14, face, 0.59, 1.15), 0xc27a2c], [part(0.02, 0.2, 1.1, face, 0.12, 0.7), 0xd8a21f]);
};

const oilDrum: Maker = (piece, look, _kind, out) => {
  out.solid.push([post(0.29, 0.29, 0, piece.height), look.accent], [post(0.3, 0.3, 0.28, 0.32), 0x173d70], [post(0.3, 0.3, 0.58, 0.62), 0x173d70], [post(0.25, 0.25, piece.height, piece.height + PROUD), BLACK]);
};

/** The bank of tills: three belts side by side toward the customers, each with its scanner, its register on the clerk's side and a lit number on a pole. */
const checkout: Maker = (piece, look, _kind, out) => {
  const lane = piece.width / 3;
  const top = piece.height;
  out.solid.push([part(piece.depth, top - TRIM, piece.width, 0, 0, 0), look.trim], [part(piece.depth, TRIM, piece.width, 0, top - TRIM, 0), STEEL], [part(PROUD * 2, 0.3, piece.width - TRIM, piece.depth / 2, 0.45, 0), look.accent]);
  for (const till of [-1, 0, 1]) {
    const middle = till * lane;
    out.solid.push([part(0.42, PROUD, lane - 4 * INSET, 0.12, top, middle - 0.1), RUBBER], [part(0.3, 0.02, 0.24, 0.12, top, middle + lane / 2 - 0.16), BLACK], [part(0.24, 0.22, 0.34, -0.22, top, middle + 0.2), BLACK], [part(0.03, 1.15, 0.03, -0.3, top, middle + lane / 2 - 0.06), CHROME]);
    out.glow.push([part(0.12, 0.26, 0.26, -0.3, top + 1.15, middle + lane / 2 - 0.06), till === 1 ? 0x8f9a94 : 0x6fe08a], [part(0.02, 0.12, 0.24, -0.09, top + 0.05, middle + 0.2), 0x9fd0ff]);
    for (const [item, tone] of (till === 1 ? [] : [0xd8a21f, 0xc2281f, 0xf4f4f4, 0x3d8a58]).entries()) out.solid.push([part(0.13, 0.1 + (item % 3) * 0.06, 0.12, 0.1 + (item % 2) * 0.08, top + PROUD, middle - 0.48 + item * 0.17), tone]);
  }
};

/** The coolers' bottles and cartons, darker than their own colours since they are drawn unlit. */
const DRINKS = [0x9c2620, 0xb8bec0, 0x2f7a46, 0xb87a24, 0x2c5f9a, 0xa8a03c, 0x6c3f86] as const;

/** Rows of bottles and cartons behind three glass doors, lit from inside. */
const cooler: Maker = (piece, _look, _kind, out) => {
  const face = piece.depth / 2;
  const inside = piece.width - 2 * INSET;
  out.solid.push([part(piece.depth - 3 * INSET, piece.height, piece.width, -3 * TRIM, 0, 0), 0x2a2e33], [part(piece.depth, 4 * INSET, piece.width, 0, 0, 0), 0x2a2e33], [part(piece.depth, 2 * INSET, piece.width, 0, piece.height - 2 * INSET, 0), 0x2a2e33]);
  for (const upright of [-1.5, -0.5, 0.5, 1.5]) out.solid.push([part(3 * INSET, piece.height - 4 * INSET, TRIM, face - 3 * TRIM, 3 * INSET, (upright * inside) / 3), 0x2a2e33]);
  for (const door of [-1, 0, 1]) out.solid.push([part(0.03, 0.7, 0.03, face + 0.02, 0.9, (door * inside) / 3 + 0.28), CHROME]);
  out.glow.push([part(0.05, 0.05, inside, face - TRIM, piece.height - 3 * INSET, 0), 0xf2fbff]);
  for (let shelf = 0; shelf < 4; shelf++) {
    const y = 0.42 + shelf * 0.4;
    out.glow.push([part(0.2, 0.02, inside, face - 0.17, y, 0), 0xb9c8ce]);
    for (let run = 0; run < 6; run++) out.glow.push([part(0.1, shelf === 3 ? 0.2 : 0.26, inside / 6 - TRIM, face - 0.14, y + 0.02, ((run - 2.5) * inside) / 6), DRINKS[(run * 2 + shelf * 3) % DRINKS.length]!]);
  }
};

/** Six tilted crates of fruit and vegetables on a wooden stand, heaped. */
const produceStand: Maker = (piece, look, _kind, out) => {
  out.solid.push([part(piece.depth, 0.5, piece.width, 0, 0, 0), look.wood], [part(piece.depth / 2, 0.24, piece.width, -piece.depth / 4, 0.5, 0), look.wood]);
  for (let crate = 0; crate < 6; crate++) {
    const column = (crate % 3) - 1;
    const upper = crate > 2;
    const x = ((upper ? -1 : 1) * piece.depth) / 4;
    const y = upper ? 0.74 : 0.5;
    const z = (column * piece.width) / 3;
    const tone = [0xc2281f, 0xe08a1e, 0x4c8a34, 0xd9c23a, 0x6a2f6e, 0x7fae3c][crate]!;
    out.solid.push([part(piece.depth / 2 - TRIM, 0.14, piece.width / 3 - TRIM, x, y, z), 0xb08a56]);
    for (let fruit = 0; fruit < 9; fruit++) out.solid.push([new THREE.IcosahedronGeometry(0.1, 0).translate(x + ((fruit % 3) - 1) * 0.15, y + 0.17 + (fruit === 4 ? 0.06 : 0), z + (Math.floor(fruit / 3) - 1) * 0.2), tone]);
  }
};

/** Shopping carts pushed into one another, their handles toward the front. */
const cartRow: Maker = (piece, look, _kind, out) => {
  const nested = 6;
  const long = 0.85;
  const pitch = (piece.depth - long) / (nested - 1);
  const wide = piece.width - INSET;
  for (let cart = 0; cart < nested; cart++) {
    const x = piece.depth / 2 - long / 2 - cart * pitch;
    for (const side of [-1, 1]) out.solid.push([part(long, 0.03, 0.02, x, 0.92, (side * wide) / 2), CHROME], [part(long - INSET, 0.03, 0.02, x, 0.55, (side * wide) / 2), CHROME], [part(0.03, 0.8, 0.02, x + long / 2 - 0.05, 0.12, (side * wide) / 2), CHROME], [part(0.12, 0.12, 0.05, x + long / 2 - INSET, 0, (side * wide) / 2), BLACK]);
    out.solid.push([part(0.04, 0.05, wide, x + long / 2, 0.97, 0), look.accent], [part(long - INSET, 0.02, wide, x, 0.52, 0), STEEL], [part(0.02, 0.36, wide, x - long / 2 + 0.02, 0.56, 0), CHROME]);
  }
};

/** A board hung over an aisle: what stands in it. */
const aisleSign: Maker = (piece, look, _kind, out) => {
  out.solid.push([part(piece.depth, piece.height, piece.width, 0, 0, 0), look.accent]);
  for (const face of [-1, 1]) for (const [line, long] of [0.7, 0.5].entries()) out.solid.push([part(PROUD, 0.05, piece.width * long, (face * piece.depth) / 2, 0.24 - line * 0.13, 0), WHITE]);
  for (const side of [-1, 1]) out.solid.push([part(0.01, 1, 0.01, 0, piece.height, side * (piece.width / 2 - INSET)), CHROME]);
};

/** The store's cat, asleep on the counter with its tail round it. */
const shopCat: Maker = (_piece, _look, _kind, out) => {
  const blob = (width: number, height: number, depth: number, x: number, y: number, z: number): THREE.BufferGeometry => new THREE.IcosahedronGeometry(1, 1).scale(depth, height, width).translate(x, y, z);
  out.solid.push([blob(0.17, 0.09, 0.11, 0, 0.09, 0), GINGER], [blob(0.075, 0.065, 0.07, 0.05, 0.12, 0.17), GINGER], [blob(0.05, 0.02, 0.05, 0.1, 0.03, 0.08), WHITE], [part(0.05, 0.04, 0.24, 0.11, 0, -0.05), 0xa85f22]);
  for (const side of [-1, 1]) out.solid.push([post(0.002, 0.022, 0.17, 0.215, 0.05 + side * 0.035, 0.18), GINGER]);
  for (const stripe of [-0.09, -0.02, 0.05]) out.solid.push([part(0.13, 0.012, 0.022, 0, 0.168 - Math.abs(stripe + 0.02) * 0.2, stripe), 0xa85f22]);
};

export const SHOP_MAKERS = { shopCat, checkout, cooler, produceStand, cartRow, aisleSign, washer, dryer, laundryCart, cardTable, barberStation, barberChair, barberPole, washChair, pizzaOven, pizzaCase, prepTable, menuBoard, liftPost, liftedCar, parkedCar, toolChest, tireRack, pegboard, oilDrum } as const satisfies Partial<Record<FurnishingKind, Maker>>;
