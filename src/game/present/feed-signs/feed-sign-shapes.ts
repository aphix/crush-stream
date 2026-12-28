import * as THREE from "three";
import type { SIGNS } from "../../ai/civilians/resident-spine.ts";
import { STREET_DOOR } from "../../world/openworld/street-doors.ts";
import type { SignCell } from "./feed-sign-atlas.ts";
import { ball, box, card, NO_TURN, patch, piece, rod, shapeOf, tube, type SignPiece, type SignShape, type Vec } from "./feed-sign-pieces.ts";

/** The feed signs' shapes, each round its spot: x along the front, y up, z out to the street (m). */

const WHITE = 0xffffff;
const WOOD = 0xa8794c;
const DARK_WOOD = 0x6b4a30;
const STEEL = 0x9aa0a6;
const CARTON = 0xb98a5a;
const TAPE = 0xd8bf8c;
const BLACK = 0x1b1b1f;
const LEAF = 0x3f6b34;

/** `count` numbers from 0 up, for rows of things. */
const range = (count: number): number[] => Array.from({ length: count }, (_, at) => at);
/** A fixed scatter in [-1, 1) by index: the same shape on every machine. */
function jitter(at: number, salt: number): number {
  const mixed = Math.imul(at * 7919 + salt * 104729 + 1, 0x9e3779b1);
  return (Math.imul(mixed ^ (mixed >>> 15), 0x85ebca6b) >>> 16) / 32768 - 1;
}

/** Where a line from (`-half`, 0) to (`half`, 0) hangs at share `t` of its length, `sag` m down in the middle. */
const hang = (half: number, sag: number, t: number): Vec => [-half + 2 * half * t, -4 * sag * t * (1 - t), 0];

function hangingLine(half: number, sag: number, spans: number, colour: number): SignPiece[] {
  return range(spans).map((at) => rod(hang(half, sag, at / spans), hang(half, sag, (at + 1) / spans), 0.008, colour, 3));
}

/** A bird on its feet, facing `yaw`. */
function pigeon(at: Vec, yaw: number, coat: number): SignPiece[] {
  const forward = [Math.sin(yaw), Math.cos(yaw)] as const;
  const from = (out: number, up: number): Vec => [at[0] + forward[0] * out, at[1] + up, at[2] + forward[1] * out];
  return [
    ball([0.07, 0.075, 0.13], from(0, 0.12), coat, 6, 0, [-0.35, yaw, 0]),
    ball([0.042, 0.05, 0.045], from(0.1, 0.23), 0x4c6b62, 5),
    box([0.07, 0.015, 0.13], from(-0.16, 0.08), 0x3d434b, [0.25, yaw, 0]),
    rod(from(0.13, 0.225), from(0.175, 0.215), 0.01, 0x2b2b2b, 3),
    box([0.05, 0.05, 0.012], from(0.02, 0.025), 0xb0564a, [0, yaw, 0]),
  ];
}

/** A tall cloth banner with its cords and a row of pennants under it. */
function banner(cell: SignCell, colour: number, trim: number): SignPiece[] {
  return [
    card(cell, 1.9, 0.86, [0, 0.06, 0]),
    box([1.96, 0.03, 0.02], [0, 0.5, -0.005], colour),
    rod([-0.98, 0.5, 0], [-1.4, 0.62, -0.7], 0.01, WHITE, 3),
    rod([0.98, 0.5, 0], [1.4, 0.62, -0.7], 0.01, WHITE, 3),
    ...range(8).map((at) => patch([[-0.11, 0], [0.11, 0], [0, -0.18]], [-0.84 + at * 0.24, -0.37, 0.002], at % 2 === 0 ? colour : trim)),
  ];
}

/** A sheet of card stuck up in a window. */
const windowCard = (cell: SignCell): SignPiece[] => [card(cell, 0.96, 0.52, [0, 0, 0.012]), box([1, 0.56, 0.015], [0, 0, 0], WHITE)];

/** A folding board on the sidewalk, printed on both faces. */
function board(cell: SignCell, frame: number): SignPiece[] {
  return [
    box([0.9, 0.62, 0.03], [0, 0.62, 0.13], frame, [-0.22, 0, 0]),
    box([0.9, 0.62, 0.03], [0, 0.62, -0.13], frame, [0.22, 0, 0]),
    card(cell, 0.84, 0.54, [0, 0.623, 0.149], [-0.22, 0, 0]),
    card(cell, 0.84, 0.54, [0, 0.623, -0.149], [0.22, Math.PI, 0]),
    ...[-0.4, 0.4].flatMap((x) => [rod([x, 0, 0.27], [x, 0.94, 0.06], 0.02, frame), rod([x, 0, -0.27], [x, 0.94, -0.06], 0.02, frame)]),
  ];
}

/** A poster on a wooden post, seen from both ways along the sidewalk. */
function poster(cell: SignCell): SignPiece[] {
  return [
    box([0.09, 1.1, 0.09], [0, 0.55, 0], WOOD),
    box([0.62, 0.8, 0.05], [0, 1.42, 0], DARK_WOOD),
    card(cell, 0.56, 0.74, [0, 1.42, 0.028]),
    card(cell, 0.56, 0.74, [0, 1.42, -0.028], [0, Math.PI, 0]),
  ];
}

function carton(size: Vec, at: Vec, yaw: number): SignPiece[] {
  return [box(size, at, CARTON, [0, yaw, 0]), box([size[0] * 0.16, size[1] * 1.01, size[2] * 1.02], at, TAPE, [0, yaw, 0])];
}

function flower(at: Vec, colour: number, height: number): SignPiece[] {
  return [rod(at, [at[0], at[1] + height, at[2]], 0.008, LEAF, 3), ball([0.045, 0.035, 0.045], [at[0], at[1] + height, at[2]], colour, 5)];
}

function tyre(at: Vec, turn: Vec): SignPiece[] {
  return [piece(new THREE.TorusGeometry(0.22, 0.09, 5, 10), BLACK, at, turn), piece(new THREE.CylinderGeometry(0.14, 0.14, 0.08, 8).rotateX(Math.PI / 2), STEEL, at, turn)];
}

function cone(at: Vec): SignPiece[] {
  return [box([0.4, 0.04, 0.4], [at[0], 0.02, at[2]], BLACK), tube(0.15, 0.03, 0.66, [at[0], 0.37, at[2]], 0xe8591c, 8), tube(0.108, 0.084, 0.13, [at[0], 0.42, at[2]], WHITE, 8, NO_TURN, 0.1)];
}

function bottle(at: Vec, colour: number, turn: Vec = NO_TURN): SignPiece[] {
  const up = new THREE.Vector3(0, 0.16, 0).applyEuler(new THREE.Euler(...turn));
  return [tube(0.036, 0.036, 0.2, at, colour, 6, turn), tube(0.03, 0.013, 0.12, [at[0] + up.x, at[1] + up.y, at[2] + up.z], colour, 6, turn)];
}

const MAST_X = 1.5;
const MAST_BACK = -1.5;
const MAST_TOP = 7;
const MAST_FOOT = 0.42;

/** A three-legged lattice mast with a dish that looks up the street, a whip and a row of aerials. */
function mast(): SignPiece[] {
  const leg = (side: number, height: number): Vec => {
    const spread = MAST_FOOT * (1 - height / (1.25 * MAST_TOP));
    const angle = (side * 2 * Math.PI) / 3 + Math.PI / 6;
    return [MAST_X + spread * Math.cos(angle), height, MAST_BACK + spread * Math.sin(angle)];
  };
  const bays = 6;
  const step = MAST_TOP / bays;
  const lattice = range(3).flatMap((side) => [
    rod(leg(side, 0), leg(side, MAST_TOP), 0.035, 0xc8ccd0),
    ...range(bays).flatMap((bay) => [rod(leg(side, bay * step), leg(side + 1, (bay + 1) * step), 0.016, bay % 2 === 0 ? 0xc23a2e : 0xe8e6e0, 3), rod(leg(side, (bay + 1) * step), leg(side + 1, (bay + 1) * step), 0.016, 0xc8ccd0, 3)]),
  ]);
  const dish = new THREE.LatheGeometry([0, 0.3, 0.55, 0.75, 0.86].map((r) => new THREE.Vector2(r, 0.42 * r * r)), 14);
  return [
    ...lattice,
    piece(dish, 0xe9e7e1, [MAST_X - 0.15, 2.5, MAST_BACK + 0.55], [1.15, 0, -0.45]),
    rod([MAST_X - 0.15, 2.5, MAST_BACK + 0.55], [MAST_X + 0.15, 2.78, MAST_BACK + 1.08], 0.02, STEEL),
    ball([0.07, 0.07, 0.07], [MAST_X + 0.15, 2.78, MAST_BACK + 1.08], 0x3a3f45),
    rod([MAST_X, MAST_TOP - 0.1, MAST_BACK], [MAST_X, MAST_TOP + 1.3, MAST_BACK], 0.018, STEEL),
    rod([MAST_X - 0.95, 5.2, MAST_BACK], [MAST_X + 0.95, 5.2, MAST_BACK], 0.02, STEEL),
    ...range(6).map((at) => rod([MAST_X - 0.9 + at * 0.36, 5.2 - 0.36 + at * 0.03, MAST_BACK], [MAST_X - 0.9 + at * 0.36, 5.2 + 0.36 - at * 0.03, MAST_BACK], 0.012, STEEL, 3)),
    ball([0.1, 0.12, 0.1], [MAST_X, MAST_TOP + 0.06, MAST_BACK], 0x6a1712),
    box([1.5, 0.62, 0.08], [MAST_X, 1.2, MAST_BACK + 0.62], 0x2a2a2e),
  ];
}

/** How far (m) the coop's middle is from the roof's, on the side the chairs are not (`ROOF_KIT.chairs`). */
const COOP_X = 1.4;

function coop(): SignPiece[] {
  const floor = 0.9;
  const board = 0.08;
  const back = -1.6;
  const pieces = [
    box([2.4, 0.08, 1.3], [0, floor, back], DARK_WOOD),
    ...[-1.1, 1.1].flatMap((x) => [-0.55, 0.55].map((z) => box([0.1, floor, 0.1], [x, floor / 2, back + z], DARK_WOOD))),
    box([2.3, 1.1, 0.06], [0, floor + 0.59, back - 0.55], 0x7da08a),
    box([0.06, 1.1, 1.1], [-1.12, floor + 0.59, back], 0x7da08a),
    box([0.06, 1.1, 1.1], [1.12, floor + 0.59, back], 0x7da08a),
    ...range(12).map((at) => box([0.025, 1.1, 0.025], [-1.045 + at * 0.19, floor + 0.59, back + 0.55], 0xd9d4c7)),
    box([2.3, 0.05, 0.05], [0, floor + 0.62, back + 0.55], WHITE),
    box([2.6, 0.06, 0.86], [0, floor + 1.36, back + 0.36], 0x9a4a35, [0.42, 0, 0]),
    box([2.6, 0.06, 0.86], [0, floor + 1.36, back - 0.36], 0x9a4a35, [-0.42, 0, 0]),
    box([2.2, 0.05, 0.3], [0, floor + 0.05, back + 0.78], WOOD),
    ...pigeon([-0.75, floor + board, back + 0.8], 0.3, 0x8d949e),
    ...pigeon([0.1, floor + board, back + 0.8], -0.9, 0xd8d5cf),
    ...pigeon([0.7, floor + 1.55, back], 0.8, 0x777f8a),
  ];
  for (const { geometry } of pieces) geometry.translate(COOP_X, 0, 0);
  return pieces;
}

const BULBS = [0xff5a4a, 0xffc53d, 0x5fd16a, 0x4aa8ff, 0xff72c8] as const;

/** Coloured bulbs along a hanging line. */
function bulbLine(half: number, sag: number, bulbs: number, at: Vec): SignPiece[] {
  const parts = [...hangingLine(half, sag, 6, BLACK), ...range(bulbs).map((bulb) => ball([0.055, 0.07, 0.055], [hang(half, sag, (bulb + 0.5) / bulbs)[0], hang(half, sag, (bulb + 0.5) / bulbs)[1] - 0.06, 0], BULBS[bulb % BULBS.length]!, 5, 1))];
  for (const part of parts) part.geometry.translate(...at);
  return parts;
}

function deckLights(): SignPiece[] {
  const [front, back] = [-0.9, -5.4];
  const poles = [-2.1, 2.1].flatMap((x) => [...[front, back].map((z) => rod([x, 0, z], [x, 2.7, z], 0.03, BLACK)), rod([x, 2.66, front], [x, 2.66, back], 0.008, BLACK, 3)]);
  return [...poles, ...bulbLine(2.1, 0.35, 11, [0, 2.65, front]), ...bulbLine(2.1, 0.45, 9, [0, 2.65, -3.1]), ...bulbLine(2.1, 0.35, 9, [0, 2.65, back]), box([0.5, 1, 0.4], [1.6, 0.5, -1.2], BLACK, [0, -0.3, 0]), tube(0.17, 0.17, 0.03, [1.53, 0.65, -0.99], 0x55555c, 10, [Math.PI / 2, 0, 0.3])];
}

function laundry(): SignPiece[] {
  const reach = 1.3;
  const at = (t: number): Vec => hang(reach, 0.12, t);
  const shirt: readonly (readonly [number, number])[] = [[-0.2, 0], [-0.4, -0.16], [-0.32, -0.27], [-0.2, -0.2], [-0.21, -0.68], [0.21, -0.68], [0.2, -0.2], [0.32, -0.27], [0.4, -0.16], [0.2, 0]];
  const trousers: readonly (readonly [number, number])[] = [[-0.17, 0], [-0.2, -0.84], [-0.04, -0.84], [0, -0.32], [0.04, -0.84], [0.2, -0.84], [0.17, 0]];
  const towel: readonly (readonly [number, number])[] = [[-0.23, 0], [-0.23, -0.62], [0.23, -0.62], [0.23, 0]];
  const sock: readonly (readonly [number, number])[] = [[-0.05, 0], [-0.05, -0.24], [0.1, -0.24], [0.1, -0.16], [0.05, -0.16], [0.05, 0]];
  return [
    ...hangingLine(reach, 0.12, 5, 0xe8e4d8),
    patch(shirt, at(0.16), 0xe9eef2, [0.05, 0.12, 0]),
    patch(trousers, at(0.37), 0x42597a, [-0.04, -0.1, 0]),
    patch(towel, at(0.58), 0xd98a5b, [0.06, 0.08, 0]),
    patch(sock, at(0.71), 0xc7434a),
    patch(sock, at(0.77), 0xc7434a),
    patch(shirt, at(0.9), 0x6fa287, [-0.05, -0.12, 0]),
  ];
}

function wreath(): SignPiece[] {
  return [
    piece(new THREE.TorusGeometry(0.23, 0.075, 5, 12), 0x24452a, [0, 0, 0.05]),
    ...range(7).map((at) => ball([0.045, 0.045, 0.03], [0.23 * Math.cos(at * 0.9), 0.23 * Math.sin(at * 0.9), 0.12], 0xf4f1e8, 5)),
    patch([[-0.03, 0], [-0.12, -0.42], [-0.06, -0.38], [-0.02, -0.44], [0.02, 0]], [-0.02, -0.2, 0.14], BLACK),
    patch([[0.03, 0], [0.13, -0.38], [0.07, -0.36], [0.03, -0.42], [-0.02, 0]], [0.03, -0.2, 0.142], BLACK),
    ball([0.08, 0.05, 0.035], [0, -0.21, 0.14], BLACK, 5),
  ];
}

function roses(): SignPiece[] {
  const heads = range(7).map((at): SignPiece => ball([0.05, 0.05, 0.05], [0.06 * Math.cos(at * 0.9) * (at === 0 ? 0 : 1), 0.5 + 0.02 * (at % 3), 0.06 * Math.sin(at * 0.9)], at % 3 === 1 ? 0xd9284a : 0xb3122f, 5));
  const bunch = [tube(0.025, 0.12, 0.36, [0, 0.26, 0], 0xf0e6d8, 7), tube(0.05, 0.05, 0.03, [0, 0.14, 0], 0xb3122f, 7), ...heads];
  for (const part of bunch) part.geometry.rotateZ(0.28);
  return bunch;
}

function getWell(): SignPiece[] {
  return [
    tube(0.08, 0.1, 0.24, [0, 0.12, 0], 0x5a8fb5, 8),
    ...range(6).flatMap((at) => flower([0.06 * Math.cos(at), 0.22, 0.06 * Math.sin(at)], [0xf2c230, 0xf07f9b, 0xf4f1e8][at % 3]!, 0.2 + 0.04 * (at % 3))),
    card("getWell", 0.3, 0.2, [-0.02, 0.12, 0.18], [-0.3, 0, 0]),
  ];
}

function candles(): SignPiece[] {
  const flame = 0.045;
  const spots: readonly (readonly [number, number, number])[] = [[-0.12, 0.12, 0.16], [0, 0.2, 0.2], [0.12, 0.09, 0.17], [-0.05, 0.14, 0.05]];
  return [
    ...spots.flatMap(([x, height, z]) => [tube(0.035, 0.035, height, [x, height / 2, z], 0xf4ecd8, 7), ball([0.018, flame, 0.018], [x, height + flame, z], 0xffb347, 4, 1)]),
    ...range(4).flatMap((at) => flower([0.08 + 0.03 * at, 0, -0.06 + 0.04 * at], 0xfaf8f0, 0.36 + 0.04 * (at % 2))),
    box([0.26, 0.32, 0.02], [-0.02, 0.17, -0.1], BLACK, [-0.2, 0, 0]),
    box([0.18, 0.23, 0.02], [-0.02, 0.17, -0.09], 0xb9a98f, [-0.2, 0, 0]),
  ];
}

function deskBox(): SignPiece[] {
  return [
    box([0.36, 0.24, 0.02], [0, 0.12, 0.14], CARTON),
    box([0.36, 0.24, 0.02], [0, 0.12, -0.14], CARTON),
    box([0.02, 0.24, 0.28], [-0.17, 0.12, 0], CARTON),
    box([0.02, 0.24, 0.28], [0.17, 0.12, 0], CARTON),
    box([0.34, 0.16, 0.26], [0, 0.09, 0], 0x8f6a42),
    tube(0.05, 0.06, 0.1, [-0.08, 0.24, 0.03], 0xa35638, 7),
    ...range(5).map((at) => ball([0.03, 0.13, 0.015], [-0.08 + 0.05 * Math.cos(at * 1.26), 0.38, 0.03 + 0.05 * Math.sin(at * 1.26)], LEAF, 4, 0, [0.5 * Math.sin(at * 1.26), 0, -0.5 * Math.cos(at * 1.26)])),
    rod([0.09, 0.15, -0.04], [0.11, 0.42, -0.04], 0.012, BLACK),
    tube(0.075, 0.035, 0.09, [0.07, 0.43, 0], 0xc23a2e, 7, [0.6, 0, 0.5]),
    box([0.13, 0.16, 0.015], [0.03, 0.27, 0.1], WHITE, [-0.2, 0.2, 0]),
  ];
}

function rubble(): SignPiece[] {
  const chunks = range(9).map((at) => box([0.1 + 0.05 * Math.abs(jitter(at, 1)), 0.08 + 0.04 * Math.abs(jitter(at, 2)), 0.12], [0.16 * jitter(at, 3), 0.05 + 0.05 * (at % 3), 0.18 * jitter(at, 4)], at % 3 === 0 ? 0xd9d4c9 : 0xb8b2a6, [jitter(at, 5), jitter(at, 6), jitter(at, 7)]));
  const fallen = range(6).map((at) => box([0.2, 0.13, 0.17], [1.1 + 0.5 * jitter(at, 8), -0.82, 1.55 + 0.22 * jitter(at, 9)], at % 2 === 0 ? 0xcfcabf : 0xa8543c, [0.6 * jitter(at, 5), jitter(at, 6), 0.5 * jitter(at, 7)]));
  return [...chunks, ...fallen];
}

function fishBones(): SignPiece[] {
  const parts = [
    rod([-0.16, 0.025, 0], [0.16, 0.025, 0], 0.012, 0xf4f1e8),
    ...range(6).map((at) => box([0.012, 0.012, 0.17 - 0.018 * at], [-0.09 + at * 0.042, 0.028, 0], 0xf4f1e8, [0, 0.3, 0])),
    patch([[0, 0], [-0.1, 0.07], [-0.12, 0], [-0.1, -0.07]], [0.26, 0.03, 0], 0x9fb0b8, [-Math.PI / 2, 0, 0]),
    ball([0.06, 0.025, 0.045], [-0.2, 0.025, 0], 0x9fb0b8, 6),
  ];
  for (const part of parts) part.geometry.rotateY(0.9);
  return parts;
}

function balloons(): SignPiece[] {
  const tied: Vec = [0, 0, 0];
  const skins = [0xe23b3b, 0xf2c230, 0x3f8fd8, 0x57b35a, 0xe66bb0] as const;
  return skins.flatMap((skin, at) => {
    const head: Vec = [0.3 * Math.cos(at * 1.26), 0.95 + 0.22 * (at % 3), 0.05 + 0.24 * Math.sin(at * 1.26)];
    return [rod(tied, [head[0], head[1] - 0.2, head[2]], 0.005, WHITE, 3), ball([0.16, 0.2, 0.16], head, skin, 8), tube(0.03, 0.005, 0.04, [head[0], head[1] - 0.21, head[2]], skin, 5)];
  });
}

const planks = (): SignPiece[] => [-0.55, -0.18, 0.19, 0.55].map((y, at) => box([1.5, 0.24, 0.04], [0.03 * jitter(at, 1), y, 0.03 + 0.012 * at], at % 2 === 0 ? WOOD : 0xc19a63, [0, 0, 0.09 * jitter(at, 2)])).concat(card("keepOut", 0.6, 0.3, [0.05, 0, 0.1], [0, 0, 0.05]));

function flowerBed(): SignPiece[] {
  const petals = [0xe5486d, 0xf2c230, 0x9a5fc4, 0xf4f1e8] as const;
  return [
    box([1.4, 0.12, 0.3], [0, 0.06, 0.14], 0x4a3426),
    ...range(7).map((at) => box([0.18, 0.12, 0.06], [-0.6 + at * 0.2, 0.08, 0.31], 0xa65a43, [0, 0, 0.12])),
    ...range(6).map((at) => ball([0.12, 0.13, 0.1], [-0.58 + at * 0.23, 0.18, 0.1], at % 2 === 0 ? 0x47803a : 0x5b9648, 5)),
    ...range(10).flatMap((at) => flower([-0.62 + at * 0.137, 0.12, 0.17 + 0.05 * jitter(at, 3)], petals[at % petals.length]!, 0.2 + 0.05 * Math.abs(jitter(at, 2)))),
  ];
}

function weeds(): SignPiece[] {
  const blades = range(26).map((at) => {
    const x = -0.66 + (1.32 * at) / 25;
    const height = 0.4 + 0.32 * Math.abs(jitter(at, 1));
    return patch([[-0.03, 0], [0.03, 0], [0.12 * jitter(at, 2), height]], [x, 0, 0.14 + 0.13 * jitter(at, 3)], at % 4 === 0 ? 0xa39a4e : at % 2 === 0 ? 0x6d8038 : 0x55692e, [0.25 * jitter(at, 4), jitter(at, 5), 0]);
  });
  return [...blades, ...range(3).flatMap((at) => flower([-0.45 + at * 0.42, 0, 0.24], 0xe8c62e, 0.3)), box([0.16, 0.05, 0.12], [0.5, 0.03, 0.33], 0xc23a2e, [0.2, 0.5, 0.1]), tube(0.035, 0.035, 0.12, [-0.3, 0.04, 0.35], 0xb8c4cc, 7, [0, 0.6, Math.PI / 2])];
}

function pram(): SignPiece[] {
  const hood = new THREE.CylinderGeometry(0.25, 0.25, 0.4, 10, 1, false, 0, Math.PI / 2 + 0.4).rotateX(Math.PI / 2);
  return [
    box([0.72, 0.2, 0.38], [0, 0.66, 0], 0x2f4a6b),
    box([0.52, 0.12, 0.34], [0, 0.52, 0], 0x2f4a6b),
    box([0.42, 0.06, 0.36], [0.13, 0.78, 0], 0xf3e9d2),
    piece(hood, 0x263d59, [-0.12, 0.74, 0], [0, Math.PI, 0]),
    rod([0.34, 0.68, 0.16], [0.62, 1, 0.16], 0.014, STEEL),
    rod([0.34, 0.68, -0.16], [0.62, 1, -0.16], 0.014, STEEL),
    rod([0.62, 1, 0.18], [0.62, 1, -0.18], 0.02, BLACK),
    rod([-0.28, 0.16, 0.18], [0.24, 0.5, 0.18], 0.012, STEEL),
    rod([0.28, 0.16, 0.18], [-0.24, 0.5, 0.18], 0.012, STEEL),
    rod([-0.28, 0.16, -0.18], [0.24, 0.5, -0.18], 0.012, STEEL),
    rod([0.28, 0.16, -0.18], [-0.24, 0.5, -0.18], 0.012, STEEL),
    ...[-0.28, 0.28].flatMap((x) => [-0.21, 0.21].flatMap((z) => [piece(new THREE.TorusGeometry(0.135, 0.022, 4, 10), BLACK, [x, 0.157, z]), box([0.02, 0.26, 0.01], [x, 0.157, z], STEEL), box([0.26, 0.02, 0.01], [x, 0.157, z], STEEL)])),
  ];
}

function lawnChair(): SignPiece[] {
  const web = (at: number): number => (at % 2 === 0 ? 0x3f9a6b : 0xf4f1e8);
  return [
    ...[-0.27, 0.27].flatMap((x) => [rod([x, 0, 0.26], [x, 0.4, -0.24], 0.014, STEEL), rod([x, 0, -0.3], [x, 0.62, 0.24], 0.014, STEEL), rod([x, 0.36, 0.26], [x, 0.38, -0.22], 0.014, STEEL), rod([x, 0.38, -0.2], [x, 0.98, -0.42], 0.014, STEEL), box([0.06, 0.03, 0.42], [x, 0.62, 0.02], WOOD)]),
    ...range(5).map((at) => box([0.54, 0.012, 0.075], [0, 0.375, 0.2 - at * 0.095], web(at))),
    ...range(6).map((at) => box([0.54, 0.075, 0.012], [0, 0.46 + at * 0.09, -0.23 - at * 0.033], web(at), [-0.35, 0, 0])),
    box([0.42, 0.26, 0.28], [0.62, 0.13, 0.05], 0x3f77b5),
    box([0.44, 0.06, 0.3], [0.62, 0.29, 0.05], 0xf4f1e8),
    tube(0.035, 0.035, 0.12, [0.56, 0.38, 0.06], 0xc23a2e, 7),
  ];
}

const suitcase = (): SignPiece[] => [
  box([0.52, 0.66, 0.24], [0, 0.4, 0], 0x7a3f35, [0, 0.25, 0]),
  box([0.54, 0.05, 0.26], [0, 0.24, 0], 0x3b241d, [0, 0.25, 0]),
  box([0.54, 0.05, 0.26], [0, 0.56, 0], 0x3b241d, [0, 0.25, 0]),
  rod([-0.1, 0.73, 0.02], [-0.1, 0.98, 0.02], 0.012, STEEL),
  rod([0.1, 0.73, -0.02], [0.1, 0.98, -0.02], 0.012, STEEL),
  rod([-0.12, 0.98, 0.03], [0.12, 0.98, -0.03], 0.02, BLACK),
  ...[-0.2, 0.2].map((x) => tube(0.05, 0.05, 0.05, [x, 0.05, 0.08], BLACK, 8, [0, 0, Math.PI / 2])),
  box([0.36, 0.26, 0.2], [0.55, 0.13, 0.06], 0x4c6b52, [0, -0.3, 0]),
];

function groceries(): SignPiece[] {
  return [
    box([0.3, 0.24, 0.42], [0, 0.12, 0], 0xc49a68, [0, 0.5, 0]),
    box([0.27, 0.21, 0.05], [0.1, 0.12, 0.19], 0x5e4326, [0, 0.5, 0]),
    ...range(6).map((at) => ball([0.045, 0.045, 0.045], [0.3 + 0.2 * jitter(at, 1), 0.045, 0.3 + 0.22 * jitter(at, 2)], at % 3 === 0 ? 0x6fae3f : 0xc7302b, 6)),
    box([0.09, 0.09, 0.22], [-0.1, 0.045, 0.42], 0xe9f0f4, [0, 1.1, 0]),
    box([0.092, 0.03, 0.222], [-0.1, 0.05, 0.42], 0x3f77b5, [0, 1.1, 0]),
    ball([0.05, 0.045, 0.27], [0.42, 0.05, 0.02], 0xc98a44, 6, 0, [0, 0.8, 0]),
    ball([0.1, 0.01, 0.07], [0.02, 0.008, 0.55], 0xf4f1e8, 7),
  ];
}

function movingBoxes(): SignPiece[] {
  return [
    ...carton([0.6, 0.45, 0.5], [-0.75, 0.225, 0], 0.06),
    ...carton([0.5, 0.4, 0.45], [-0.72, 0.65, 0.02], -0.18),
    ...carton([0.65, 0.5, 0.5], [-0.05, 0.25, -0.02], -0.05),
    ...carton([0.42, 0.34, 0.4], [-0.1, 0.67, 0], 0.3),
    ...carton([0.4, 0.3, 0.36], [0.42, 0.15, 0.1], 0.4),
    tube(0.1, 0.1, 1.5, [0.75, 0.74, -0.08], 0x9b4b3d, 8, [0.06, 0, -0.1]),
    tube(0.05, 0.05, 1.52, [0.75, 0.74, -0.08], 0xd8c7a0, 6, [0.06, 0, -0.1]),
    tube(0.1, 0.1, 0.03, [1.08, 0.015, 0.06], DARK_WOOD, 8),
    rod([1.08, 0, 0.06], [1.08, 1.15, 0.06], 0.015, DARK_WOOD),
    tube(0.17, 0.1, 0.24, [1.08, 1.2, 0.06], 0xf0e2bd, 9),
  ];
}

function binBags(): SignPiece[] {
  const bag = (x: number, z: number, size: number): SignPiece[] => [ball([0.27 * size, 0.3 * size, 0.25 * size], [x, 0.26 * size, z], 0x1f2226, 7), tube(0.03, 0.09, 0.12, [x, 0.6 * size, z], 0x1f2226, 5)];
  // The guitar lies back on the nearest bag: `up` m along it from where it stands.
  const lean = 0.5;
  const along = (up: number, proud = 0): Vec => [0.42 - up * Math.sin(lean), up * Math.cos(lean), 0.12 + proud];
  return [
    ...bag(-0.55, 0, 1),
    ...bag(-0.1, 0.12, 0.85),
    ...bag(-0.3, -0.2, 1.1),
    tube(0.2, 0.2, 0.09, along(0.24), 0xb5752f, 10, [Math.PI / 2, 0, 0]),
    tube(0.15, 0.15, 0.09, along(0.47), 0xb5752f, 10, [Math.PI / 2, 0, 0]),
    tube(0.055, 0.055, 0.095, along(0.38), BLACK, 8, [Math.PI / 2, 0, 0]),
    box([0.05, 0.6, 0.03], along(0.84, 0.03), DARK_WOOD, [0, 0, lean]),
    box([0.09, 0.15, 0.025], along(1.19, 0.03), BLACK, [0, 0, lean]),
  ];
}

function crutches(): SignPiece[] {
  const crutch = (x: number, lean: number): SignPiece[] => [rod([x + lean, 0, 0.3], [x - 0.05, 1.2, -0.05], 0.016, 0xc3c8cc, 5), rod([x + lean, 0, 0.3], [x + 0.05, 1.2, -0.05], 0.016, 0xc3c8cc, 5), box([0.2, 0.05, 0.05], [x, 1.22, -0.055], BLACK), box([0.13, 0.03, 0.03], [x + 0.4 * lean, 0.72, 0.09], BLACK)];
  return [...carton([0.55, 0.62, 0.42], [0, 0.31, -0.26], 0), card("free", 0.44, 0.24, [0, 0.36, -0.045]), ...crutch(-0.12, -0.12), ...crutch(0.14, 0.14)];
}

const cones = (): SignPiece[] => [
  ...cone([-0.95, 0, 0]),
  ...cone([-0.32, 0, 0.22]),
  ...cone([0.32, 0, -0.1]),
  ...cone([0.95, 0, 0.12]),
  ...range(7).map((at) => box([0.29, 0.09, 0.012], [-0.84 + at * 0.28, 0.66, 0.04], at % 2 === 0 ? 0xd23b26 : 0xf4f1ea, NO_TURN, 0.08)),
];

const glass = (): SignPiece[] => [
  ...range(34).map((at) => patch([[-0.045, -0.02], [0.04, -0.035], [0.02, 0.05]], [0.75 * jitter(at, 1) * Math.abs(jitter(at, 4)), 0.012 + 0.002 * (at % 3), 0.3 * jitter(at, 2)], at % 3 === 0 ? 0xe8f6f4 : 0x9fd0cb, [-Math.PI / 2, 0, 3 * jitter(at, 3)])),
  box([0.2, 0.1, 0.1], [0.35, 0.05, 0.12], 0x2a2a2e, [0.2, 0.6, 0.3]),
  box([0.16, 0.075, 0.01], [0.32, 0.06, 0.175], 0xbfd6de, [0.2, 0.6, 0.3]),
];

function toolbox(): SignPiece[] {
  return [
    box([0.55, 0.22, 0.26], [-0.45, 0.11, 0], 0xc2261f),
    box([0.55, 0.05, 0.24], [-0.45, 0.32, -0.19], 0xa81f19, [-1.1, 0, 0]),
    rod([-0.62, 0.38, -0.2], [-0.28, 0.38, -0.2], 0.014, STEEL),
    ...tyre([0.25, 0.1, 0], [Math.PI / 2, 0, 0]),
    ...tyre([0.27, 0.28, 0.02], [Math.PI / 2, 0, 0]),
    ...tyre([0.68, 0.31, -0.05], [-0.18, 0.2, 0]),
    box([0.24, 0.02, 0.04], [-0.2, 0.012, 0.28], STEEL, [0, 0.5, 0]),
    ball([0.22, 0.004, 0.15], [-0.55, 0.006, 0.36], 0x15151a, 8),
  ];
}

const blinds = (): SignPiece[] => [
  ...range(15).map((at) => box([1.2, 0.075, 0.012], [0, -0.63 + at * 0.09, 0], 0xe9e2cf, [0.5, 0, 0.02 * jitter(at, 1)])),
  box([1.24, 0.07, 0.05], [0, 0.7, 0], 0xd5ccb4),
  ...[-0.42, 0.42].map((x) => rod([x, -0.66, 0.02], [x, 0.7, 0.02], 0.006, WHITE, 3)),
];

function tippedBin(): SignPiece[] {
  return [
    tube(0.24, 0.29, 0.75, [-0.25, 0.29, 0], 0x7f868c, 10, [0, 0.35, -Math.PI / 2]),
    tube(0.262, 0.262, 0.02, [0.13, 0.29, -0.14], BLACK, 10, [0, 0.35, -Math.PI / 2]),
    tube(0.3, 0.1, 0.09, [0.62, 0.05, 0.3], 0x7f868c, 10),
    ball([0.17, 0.14, 0.15], [0.32, 0.13, -0.08], 0x1f2226, 7),
    ...range(7).map((at) => box([0.12, 0.02 + 0.05 * Math.abs(jitter(at, 1)), 0.1], [0.55 + 0.32 * jitter(at, 2), 0.03, 0.3 * jitter(at, 3)], [0xe9e2cf, 0xc49a68, 0x6fae3f, 0xc7302b][at % 4]!, [0, 2 * jitter(at, 4), 0])),
  ];
}

/** The stone a street door is set in and the paint on its leaf. */
type DoorLook = { readonly stone: number; readonly leaf: number };
const PLAIN_DOOR: DoorLook = { stone: 0xb3a288, leaf: 0x2f5d50 };
/** By the facade style of the wall: its lintels' and sills' own colour, measured in its picture, and a paint of its shopfront's. */
const DOOR_LOOKS: Readonly<Record<string, DoorLook | undefined>> = {
  coffee: { stone: 0xb3a288, leaf: 0x29482c },
  bar: { stone: 0x65564e, leaf: 0x3a1f22 },
  cornerstore: { stone: 0x9c8976, leaf: 0x272d42 },
  shops: { stone: 0xe4dfd2, leaf: 0x232b33 },
  church: { stone: 0x7c6c59, leaf: 0x4a3220 },
  infill: { stone: 0x334047, leaf: 0x7d6242 },
};
/** The threshold's top, the leaf's top and the jambs' width (m); the surround stands `SURROUND_PROUD` out of the wall and the leaf nearly flush with it, so the door reads as set in. */
const THRESHOLD = 0.1;
const LEAF_TOP = 2.04;
const JAMB = 0.19;
const SURROUND_PROUD = 0.12;

/** The surround `tall` m high with its threshold, and the leaf in it, round the foot of the wall. */
function streetDoor({ stone, leaf }: DoorLook, tall: number): SignPiece[] {
  const wide = 2 * STREET_DOOR.half;
  const inner = wide - 2 * JAMB;
  const lintel = 0.16;
  return [
    box([wide, THRESHOLD, 0.36], [0, THRESHOLD / 2, 0.18], stone),
    ...[-1, 1].map((side) => box([JAMB, tall - lintel - THRESHOLD, SURROUND_PROUD], [side * (STREET_DOOR.half - JAMB / 2), (tall - lintel + THRESHOLD) / 2, SURROUND_PROUD / 2], stone)),
    box([wide, lintel, SURROUND_PROUD + 0.03], [0, tall - lintel / 2, (SURROUND_PROUD + 0.03) / 2], stone),
    box([inner, tall - lintel - THRESHOLD, 0.01], [0, (tall - lintel + THRESHOLD) / 2, 0.005], BLACK),
    box([inner - 0.02, LEAF_TOP - THRESHOLD - 0.01, 0.04], [0, (LEAF_TOP + THRESHOLD) / 2, 0.02], leaf),
    ball([0.035, 0.035, 0.035], [0.32, 1.02, 0.065], 0xc9a24a, 6),
  ];
}

/** `colour` at `share` of its light. */
const shade = (colour: number, share: number): number => [16, 8, 0].reduce((sum, shift) => sum | (Math.round(((colour >> shift) & 0xff) * share) << shift), 0);

function flatDoor(look: DoorLook): SignPiece[] {
  const bells = [STREET_DOOR.half - JAMB / 2, 1.45] as const;
  return [
    ...streetDoor(look, STREET_DOOR.top),
    ...[1.5, 0.62].map((y) => box([0.56, 0.68, 0.015], [0, y, 0.045], shade(look.leaf, 0.8))),
    box([2 * (STREET_DOOR.half - JAMB), 0.05, 0.08], [0, LEAF_TOP + 0.025, 0.04], look.stone),
    box([2 * (STREET_DOOR.half - JAMB) - 0.02, 0.14, 0.02], [0, LEAF_TOP + 0.12, 0.02], 0xffd9a0, NO_TURN, 0.35),
    box([0.12, 0.34, 0.02], [bells[0], bells[1], SURROUND_PROUD + 0.01], 0xb9924a),
    ...range(4).map((at) => ball([0.016, 0.016, 0.012], [bells[0], bells[1] + 0.115 - at * 0.075, SURROUND_PROUD + 0.022], WHITE, 5)),
  ];
}

/** Lower than a flat's door, with no light over it: the neon and the lamp hang there, under the shop's name board. */
const steelDoor = ({ stone }: DoorLook): SignPiece[] => [
  ...streetDoor({ stone, leaf: 0x4a5057 }, 2.2),
  box([0.3, 0.09, 0.02], [0, 1.6, 0.05], BLACK),
  ...[0.25, 1.05, 1.85].flatMap((y) => [-0.35, 0.35].map((x) => ball([0.02, 0.02, 0.012], [x, y, 0.042], STEEL, 5))),
];

/** Between its door's frame and the building's name board, as wide as the wall has room; the arrow down stands beside it. */
function clubSign(): SignPiece[] {
  const [pink, blue] = [0xff4fc8, 0x46d0ff];
  const [across, up, arrow] = [0.59, 0.22, 0.82];
  const edge: readonly (readonly [Vec, Vec])[] = [[[-across, up, 0.07], [across, up, 0.07]], [[across, up, 0.07], [across, -up, 0.07]], [[across, -up, 0.07], [-across, -up, 0.07]], [[-across, -up, 0.07], [-across, up, 0.07]]];
  return [
    box([1.26, 0.52, 0.1], [0, 0, 0], BLACK),
    card("club", 1.1, 0.4, [0, 0, 0.055], NO_TURN, 1),
    ...edge.map(([from, to]) => rod(from, to, 0.02, pink, 5, 1)),
    rod([arrow, up, 0.05], [arrow, -up, 0.05], 0.02, blue, 5, 1),
    ...[-0.12, 0.12].map((x) => rod([arrow + x, 0.14 - up, 0.05], [arrow, -up, 0.05], 0.02, blue, 5, 1)),
  ];
}

const rope = (): SignPiece[] => [
  ...[-1.3, 0, 1.3].flatMap((x) => [tube(0.15, 0.15, 0.03, [x, 0.015, 0.3], 0xb9924a, 10), rod([x, 0, 0.3], [x, 0.92, 0.3], 0.022, 0xb9924a, 6), ball([0.04, 0.04, 0.04], [x, 0.94, 0.3], 0xb9924a, 6)]),
  ...[-0.65, 0.65].flatMap((middle) => range(5).map((at) => {
    const [from, to] = [hang(0.65, 0.2, at / 5), hang(0.65, 0.2, (at + 1) / 5)];
    return rod([middle + from[0], 0.86 + from[1], 0.3], [middle + to[0], 0.86 + to[1], 0.3], 0.02, 0x8f1f33, 5);
  })),
];

const redLamp = (): SignPiece[] => [
  rod([0, 0.13, -0.26], [0, 0.13, 0.04], 0.02, BLACK),
  box([0.2, 0.04, 0.2], [0, 0.09, 0.04], BLACK),
  ball([0.085, 0.12, 0.085], [0, -0.04, 0.04], 0xff2418, 8, 1),
  ...range(4).map((at) => rod([0.095 * Math.cos(at * 1.571), 0.07, 0.04 + 0.095 * Math.sin(at * 1.571)], [0.05 * Math.cos(at * 1.571), -0.19, 0.04 + 0.05 * Math.sin(at * 1.571)], 0.006, BLACK, 3)),
];

/** A tall studio window, three panes by two, with an easel's back to it when somebody has the light on. */
function studioWindow(lit: boolean): SignPiece[] {
  const panes = range(6).map((at) => box([1.02, 0.92, 0.03], [-1.08 + (at % 3) * 1.08, at < 3 ? 0.49 : -0.49, 0], lit ? 0xffe9c4 : 0x26323c, NO_TURN, lit ? 0.9 : 0));
  const paints = [0xd8433a, 0x2f7fc4, 0xf2c230, 0x3f9a5b] as const;
  const easel = lit
    ? [
        box([0.86, 1.02, 0.02], [0.5, -0.1, 0.03], 0x4a3a2c),
        ...range(7).map((at) => box([0.16 + 0.1 * Math.abs(jitter(at, 1)), 0.2, 0.012], [0.5 + 0.28 * jitter(at, 2), -0.1 + 0.36 * jitter(at, 3), 0.046], paints[at % paints.length]!, [0, 0, jitter(at, 4)], 0.5)),
        rod([0.2, -0.98, 0.03], [0.44, 0.56, 0.03], 0.02, 0x3b2a1d),
        rod([0.8, -0.98, 0.03], [0.56, 0.56, 0.03], 0.02, 0x3b2a1d),
      ]
    : [];
  return [box([3.4, 2.1, 0.04], [0, 0, -0.02], 0x33373b), ...panes, ...easel];
}

/** A screen's light on a window's blind. */
const blueFlicker = (): SignPiece[] => [
  box([1, 1.3, 0.02], [0, 0, 0], BLACK),
  ...[-0.24, 0.24].map((x) => ({ ...box([0.44, 1.2, 0.02], [x, 0, 0.012], 0x5a8cff, NO_TURN, 0.75), flickers: true })),
];

const pizzaBoxes = (): SignPiece[] => [
  ...range(4).flatMap((at) => [box([0.38, 0.045, 0.38], [0.02 * jitter(at, 1), 0.03 + at * 0.052, 0.02 * jitter(at, 2)], at % 2 === 0 ? 0xe7dcc4 : CARTON, [0, 0.35 * jitter(at, 3), 0]), box([0.2, 0.004, 0.2], [0, 0.055 + at * 0.052, 0], 0xc2321f, [0, 0.35 * jitter(at, 3), 0])]),
  tube(0.032, 0.032, 0.12, [0.3, 0.06, 0.1], 0x2f7fc4, 7),
  tube(0.032, 0.032, 0.12, [0.27, 0.035, -0.12], 0xc2321f, 7, [0, 0.7, Math.PI / 2]),
];

/** Cardboard on the ground with a rolled blanket and a bag, nearer the wall than the spot is. */
const bedroll = (): SignPiece[] => [
  box([1.95, 0.03, 0.72], [0, 0.015, -0.35], CARTON),
  box([1.5, 0.04, 0.6], [-0.1, 0.05, -0.35], 0x5d6b52, [0, 0.03, 0]),
  tube(0.13, 0.13, 0.55, [0.98, 0.14, -0.35], 0x7a4a3c, 8, [Math.PI / 2, 0, 0]),
  ball([0.2, 0.24, 0.17], [-1.05, 0.22, -0.4], 0x34424f, 7),
];

const crate = (): SignPiece[] => [
  box([0.46, 0.4, 0.36], [0, 0.2, -0.38], 0x3f77b5),
  ...[0.1, 0.24].map((y) => box([0.4, 0.05, 0.37], [0, y, -0.38], 0x2d5887)),
  box([0.52, 0.03, 0.42], [0, 0.41, -0.38], 0x7a4a3c),
  tube(0.03, 0.042, 0.11, [0.42, 0.055, 0.05], WHITE, 8),
  box([0.34, 0.22, 0.015], [-0.45, 0.12, -0.02], CARTON, [-0.25, 0.2, 0]),
];

const BUILDERS: Readonly<Record<Exclude<keyof typeof SIGNS, "none">, () => SignPiece[]>> = {
  mast,
  coop,
  onAir: () => [ball([0.16, 0.18, 0.16], [MAST_X, MAST_TOP + 0.06, MAST_BACK], 0xff2a1a, 8, 1), card("onAir", 1.42, 0.55, [MAST_X, 1.2, MAST_BACK + 0.67], NO_TURN, 1)],
  deckLights,
  pigeons: () => range(8).flatMap((at) => pigeon([-2.1 + at * 0.56 + 0.12 * jitter(at, 1), 0, 0.03 * jitter(at, 2)], 0.8 * jitter(at, 3), [0x8d949e, 0x6f7782, 0xc9c5bd][at % 3]!)),
  girlBanner: () => banner("girl", 0xe0678f, WHITE),
  boyBanner: () => banner("boy", 0x3f7fb5, WHITE),
  weddingBanner: () => banner("married", 0xb03a55, 0xf4e3c0),
  welcomeBanner: () => banner("welcome", 0x2d4f8f, 0xd84a3a),
  party: () => [...bulbLine(1.3, 0.2, 12, [0, 0.1, 0]), ...bulbLine(1.3, 0.42, 10, [0, 0, 0.12]), ...[-0.7, 0.05, 0.75].map((x, at) => ball([0.15, 0.13, 0.15], [x, -0.52 - 0.05 * at, 0.05], BULBS[(at * 2) % BULBS.length]!, 8, 0.7))],
  laundry,
  wreath,
  roses,
  getWell,
  candles,
  deskBox,
  empties: () => [...bottle([-0.08, 0.1, 0.1], 0x3d6b36), ...bottle([0.02, 0.1, 0.16], 0x6b4420), ...bottle([0.1, 0.1, 0.06], 0x3d6b36), ...bottle([-0.02, 0.04, -0.04], 0x6b4420, [0, 0.5, Math.PI / 2 - 0.05]), tube(0.035, 0.035, 0.12, [0.1, 0.06, 0.2], 0xc9ced2, 7), tube(0.035, 0.035, 0.12, [-0.1, 0.036, 0.22], 0xc23a2e, 7, [0, 0.9, Math.PI / 2])],
  rubble,
  fishBones,
  balloons,
  helpWanted: () => windowCard("helpWanted"),
  forRent: () => windowCard("forRent"),
  freeHim: () => windowCard("freeHim"),
  freeHer: () => windowCard("freeHer"),
  turnItDown: () => windowCard("turnItDown"),
  camera: () => windowCard("camera"),
  planks,
  graffiti: () => [card("tag", 1.36, 0.7, [0, 0, 0])],
  flowerBed,
  weeds,
  pram,
  lawnChair,
  openAgain: () => board("openAgain", DARK_WOOD),
  suitcase,
  groceries,
  movingBoxes,
  binBags,
  crutches,
  cones,
  glass,
  wanted: () => poster("wanted"),
  witnesses: () => board("witnesses", 0x14326e),
  crosswalk: () => board("crosswalk", 0x14326e),
  lostCat: () => poster("lostCat"),
  toolbox,
  blinds,
  tippedBin,
  flatDoor: () => flatDoor(PLAIN_DOOR),
  steelDoor: () => steelDoor(PLAIN_DOOR),
  clubSign,
  rope,
  redLamp,
  shelterBoard: () => [box([1.76, 0.94, 0.06], [0, 0, -0.03], DARK_WOOD), card("shelter", 1.64, 0.82, [0, 0, 0.005], NO_TURN, 0.12)],
  studioDark: () => studioWindow(false),
  studioLit: () => studioWindow(true),
  openStudio: () => board("openStudio", DARK_WOOD),
  blueFlicker,
  pizzaBoxes,
  bedroll,
  rentDue: () => windowCard("rentDue"),
  crate,
};

/** Sign `id`'s shape, built anew: the caller keeps it. */
export function buildSignShape(id: Exclude<keyof typeof SIGNS, "none">): SignShape {
  return shapeOf(BUILDERS[id]());
}

export type StreetDoorShapes = { readonly flatDoor: SignShape; readonly steelDoor: SignShape };

/** A flat's and a trade's street door as they are set in a wall of facade style `wall`. */
export function buildStreetDoors(wall: string): StreetDoorShapes {
  const look = DOOR_LOOKS[wall] ?? PLAIN_DOOR;
  return { flatDoor: shapeOf(flatDoor(look)), steelDoor: shapeOf(steelDoor(look)) };
}

/** The post a window's card is nailed to where there is no window: a lot without a building. */
export function buildStakeShape(): SignShape {
  return shapeOf([box([0.08, 1.9, 0.06], [0, -0.75, -0.04], WOOD)]);
}
