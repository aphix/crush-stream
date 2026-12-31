import type * as THREE from "three";
import { MAT } from "../kernel/material-ids.ts";
import type { PrefabId } from "../world/catalog.ts";
import { PREFAB } from "../world/constants.ts";
import { plazaBricks } from "../world/openworld/openworld-plaza.ts";
import { CAFE_CHAIR_OUT, PARTY_TABLE_TOP, PAVILION, POSTS, STREET_KIT } from "../world/street-kit.ts";
import { box, cyl, painted, type Piece, type PrefabMaterials, type PrefabPart } from "./prefab-pieces.ts";
import { bicyclePieces, spokePart } from "./bicycle.ts";
import { monumentPieces } from "./prefabs-mall.ts";
import { detCos, detSin } from "../kernel/physics-core.js";

/**
 * The open world's street kit (`STREET_KIT`): each piece in a few boxes and cylinders, vertex coloured on the plain material, its front (+x) toward the street. Origin at the foot's middle.
 * Real shapes in place of the sprite cards: a bench has a seat and a back, a rack its staple and a bicycle, a street sign two blades the street names are printed on (`street-name-blades.ts`).
 */

export const KIT_COLOUR = {
  wood: 0x9b6b3d,
  iron: 0x26332c,
  galvanised: 0x7a8086,
  binGreen: 0x1f4a33,
  binLid: 0x173a28,
  meterPost: 0x4b5157,
  meterHead: 0x5a6068,
  meterFace: 0xd8c35a,
  hydrant: 0xe2661d,
  hydrantCap: 0xa84a14,
  tableTop: 0x3a3a3a,
  chair: 0x6b4a2b,
  canopy: 0x2f6e4a,
  roof: 0x3b4148,
  glass: 0x9db6c2,
  post: 0x8c939a,
  stopYellow: 0xf2c230,
  stopBlue: 0x2a59a8,
  signPole: 0x1e3a2b,
  signBlade: 0x1f56a6,
  bollard: 0x4a3426,
  poleWood: 0x6a5038,
  transformer: 0x9aa3a8,
  insulator: 0x5b2f1d,
  cellarFrame: 0xa8a39a,
  cellarLeaf: 0x3d4045,
  fence: 0x1b1c1a,
  barrierOrange: 0xd8601c,
  barrierWhite: 0xe8e3d6,
  kettle: 0x1d1f22,
  grate: 0x33363a,
  ember: 0xd2531c,
  patty: 0x4a2a1a,
  sausage: 0xa9482f,
  bun: 0xd9a35c,
  tableWhite: 0xdcdad2,
  plate: 0xf2efe6,
  ketchup: 0xb3221c,
  mustard: 0xe0b02a,
  salad: 0x6f9a3c,
  cola: 0x3a1c14,
  cooler: 0x2b5fa8,
  pavilionRoof: 0x2f5b45,
  pavilionPost: 0xe8e2d0,
  pavilionFloor: 0x9c968c,
  newsBody: 0xb32020,
  newsCap: 0x8c1818,
  newsWindow: 0x1c2a33,
  chairFrame: 0xb9bec2,
  chairBand: 0x3f9a6b,
  chairPale: 0xf4f1e8,
} as const;

/** Sides of a round piece: a hydrant or a bin reads round at street level from 12 to 16, a thin post from 8. */
const ROUND = 14;
const THIN = 8;
const WHEEL = 16;

/** The street sign's blades (m): one along x over one along z, each this long, tall and thick, at these heights on a pole this tall; `street-name-blades.ts` prints on their faces. */
export const STREET_SIGN = { bladeLength: 0.9, bladeHeight: 0.18, bladeThickness: POSTS.streetSign.bladeThickness, alongXHeight: 2.78, alongZHeight: 2.56, poleHeight: 2.9 } as const;

/** A cylinder of radius `r` lying along x (`axis` "x") or z, centred at (x, y, z), `length` long. */
function lying(r: number, length: number, axis: "x" | "z", x: number, y: number, z: number): THREE.BufferGeometry {
  const round = cyl(r, r, -length / 2, length / 2, THIN);
  return (axis === "x" ? round.rotateZ(Math.PI / 2) : round.rotateX(Math.PI / 2)).translate(x, y, z);
}

function bench(): Piece[] {
  const pieces: Piece[] = [
    [box(0.45, 0.06, 1.6, 0.02, 0.45, 0), KIT_COLOUR.wood, MAT.BENCH_MAPLE],
    [box(0.05, 0.4, 1.6, -0.2, 0.7, 0), KIT_COLOUR.wood, MAT.BENCH_MAPLE],
  ];
  for (const z of [-0.72, 0.72]) pieces.push([box(0.5, 0.42, 0.06, 0, 0.21, z), KIT_COLOUR.iron, MAT.BRACKET_STEEL], [box(0.06, 0.5, 0.06, -0.2, 0.65, z), KIT_COLOUR.iron, MAT.BRACKET_STEEL]);
  return pieces;
}

/** A staple rack along the curb and a bicycle (`bicycle.ts`: a diamond frame of rods, ring tyres; its spokes are the kit's second part) locked to it on the street side. */
function bikeRack(): Piece[] {
  return [
    [box(0.05, 0.8, 0.05, -0.2, 0.4, -0.55), KIT_COLOUR.galvanised, MAT.BRACKET_STEEL],
    [box(0.05, 0.8, 0.05, -0.2, 0.4, 0.55), KIT_COLOUR.galvanised, MAT.BRACKET_STEEL],
    [box(0.05, 0.05, 1.15, -0.2, 0.8, 0), KIT_COLOUR.galvanised, MAT.BRACKET_STEEL],
    ...bicyclePieces(),
  ];
}

function litterBin(): Piece[] {
  return [
    [cyl(0.23, 0.21, 0, 0.82, ROUND), KIT_COLOUR.binGreen, MAT.DUMPSTER_STEEL],
    [cyl(0.25, 0.25, 0.82, 0.9, ROUND), KIT_COLOUR.binLid, MAT.DUMPSTER_LID],
  ];
}

function parkingMeter(): Piece[] {
  return [
    [cyl(0.035, 0.035, 0, 1.05, THIN), KIT_COLOUR.meterPost, MAT.LAMP_POLE],
    [box(0.16, 0.28, 0.13, 0, 1.2, 0), KIT_COLOUR.meterHead, MAT.LAMP_POLE],
    [cyl(0.06, 0.08, 1.34, 1.4, THIN), KIT_COLOUR.meterHead, MAT.LAMP_POLE],
    [box(0.01, 0.1, 0.09, 0.085, 1.24, 0), KIT_COLOUR.meterFace, MAT.SIGN_BOARD],
  ];
}

/** A hydrant's outlets (m): each this long, its middle this far from the barrel's axis, so the tip stands at the plan's reach (`POSTS.hydrant.reach`). */
const OUTLET_LENGTH = 0.1;
const OUTLET_MIDDLE = POSTS.hydrant.reach - OUTLET_LENGTH / 2;

/** Flange, barrel, bonnet and cap, a hose outlet each side and the pumper outlet toward the street. */
function hydrant(): Piece[] {
  const { barrelRadius, barrelTop, bonnetRadius, bonnetTop, top } = POSTS.hydrant;
  return [
    [cyl(0.15, 0.15, 0, 0.05, ROUND), KIT_COLOUR.hydrantCap, MAT.DUMPSTER_STEEL],
    [cyl(barrelRadius, barrelRadius, 0.05, barrelTop, ROUND), KIT_COLOUR.hydrant, MAT.DUMPSTER_STEEL],
    [cyl(0.08, bonnetRadius, barrelTop, bonnetTop, ROUND), KIT_COLOUR.hydrant, MAT.DUMPSTER_STEEL],
    [cyl(0.04, 0.04, bonnetTop, top, THIN), KIT_COLOUR.hydrantCap, MAT.DUMPSTER_STEEL],
    [lying(0.045, OUTLET_LENGTH, "z", 0, 0.42, -OUTLET_MIDDLE), KIT_COLOUR.hydrantCap, MAT.DUMPSTER_STEEL],
    [lying(0.045, OUTLET_LENGTH, "z", 0, 0.42, OUTLET_MIDDLE), KIT_COLOUR.hydrantCap, MAT.DUMPSTER_STEEL],
    [lying(0.06, OUTLET_LENGTH, "x", OUTLET_MIDDLE, 0.4, 0), KIT_COLOUR.hydrantCap, MAT.DUMPSTER_STEEL],
  ];
}

/** A café chair's seat (m), square; its back rises from the seat's far edge. */
const CHAIR_SEAT = 0.38;

/** A round table under a parasol, a chair either side of it along the curb. */
function cafeSet(): Piece[] {
  const pieces: Piece[] = [
    [cyl(0.35, 0.35, 0.7, 0.73, WHEEL), KIT_COLOUR.tableTop, MAT.GANTRY_STEEL],
    [cyl(0.2, 0.2, 0, 0.02, WHEEL), KIT_COLOUR.tableTop, MAT.GANTRY_STEEL],
    [cyl(0.02, 0.02, 0.02, 2.25, THIN), KIT_COLOUR.tableTop, MAT.GANTRY_STEEL],
    [cyl(0.03, 0.55, 1.9, 2.25, THIN + 2), KIT_COLOUR.canopy, MAT.CANVAS],
  ];
  for (const side of [-1, 1]) {
    const z = side * CAFE_CHAIR_OUT;
    pieces.push(
      [box(CHAIR_SEAT, 0.04, CHAIR_SEAT, 0, 0.45, z), KIT_COLOUR.chair, MAT.CRATE_WOOD],
      [box(0.04, 0.43, 0.04, -0.15, 0.215, z), KIT_COLOUR.chair, MAT.CRATE_WOOD],
      [box(0.04, 0.43, 0.04, 0.15, 0.215, z), KIT_COLOUR.chair, MAT.CRATE_WOOD],
      [box(CHAIR_SEAT, 0.45, 0.04, 0, 0.7, z + (side * CHAIR_SEAT) / 2), KIT_COLOUR.chair, MAT.CRATE_WOOD],
    );
  }
  return pieces;
}

/** A shallow shelter open to the curb: roof, back and end panels of glass, four posts and a bench inside. */
function busShelter(): Piece[] {
  const pieces: Piece[] = [
    [box(1.1, 0.08, 4.3, 0, 2.46, 0), KIT_COLOUR.roof, MAT.GANTRY_STEEL],
    [box(0.03, 2, 4, -0.5, 1.2, 0), KIT_COLOUR.glass, MAT.WINDOW_PANE],
    [box(0.9, 2, 0.03, 0, 1.2, -2), KIT_COLOUR.glass, MAT.WINDOW_PANE],
    [box(0.9, 2, 0.03, 0, 1.2, 2), KIT_COLOUR.glass, MAT.WINDOW_PANE],
    [box(0.3, 0.05, 2.4, -0.32, 0.45, 0), KIT_COLOUR.wood, MAT.BENCH_MAPLE],
  ];
  for (const x of [-0.5, 0.5]) for (const z of [-2.08, 2.08]) pieces.push([box(0.07, 2.42, 0.07, x, 1.21, z), KIT_COLOUR.roof, MAT.GANTRY_STEEL]);
  return pieces;
}

/** The stop's pole with its plates facing along the street (the kit turns it a quarter). */
function busStopSign(): Piece[] {
  return [
    [cyl(0.03, 0.03, 0, 2.6, THIN), KIT_COLOUR.post, MAT.LAMP_POLE],
    [box(0.02, 0.34, 0.34, 0.035, 2.35, 0), KIT_COLOUR.stopYellow, MAT.SIGN_BOARD],
    [box(0.02, 0.28, 0.28, 0.035, 1.98, 0), KIT_COLOUR.stopBlue, MAT.SIGN_BOARD],
  ];
}

function streetSign(): Piece[] {
  const { bladeLength, bladeHeight, bladeThickness, alongXHeight, alongZHeight, poleHeight } = STREET_SIGN;
  return [
    [cyl(0.04, 0.045, 0, poleHeight, THIN), KIT_COLOUR.signPole, MAT.LAMP_POLE],
    [box(bladeLength, bladeHeight, bladeThickness, 0, alongXHeight, 0), KIT_COLOUR.signBlade, MAT.SIGN_BOARD],
    [box(bladeThickness, bladeHeight, bladeLength, 0, alongZHeight, 0), KIT_COLOUR.signBlade, MAT.SIGN_BOARD],
  ];
}

/** Philadelphia's brown cast-iron corner bollard: a post, a collar and a domed cap. */
function bollard(): Piece[] {
  const { postRadius, collarRadius, collarBottom, collarTop, capBottom, capTopRadius, top } = POSTS.bollard;
  return [
    [cyl(postRadius, postRadius, 0, collarBottom, THIN), KIT_COLOUR.bollard, MAT.LAMP_POLE],
    [cyl(collarRadius, collarRadius, collarBottom, collarTop, THIN), KIT_COLOUR.bollard, MAT.LAMP_POLE],
    [cyl(postRadius, postRadius, collarTop, capBottom, THIN), KIT_COLOUR.bollard, MAT.LAMP_POLE],
    [cyl(capTopRadius, postRadius, capBottom, top, THIN), KIT_COLOUR.bollard, MAT.LAMP_POLE],
  ];
}

/** The wooden pole that carries a block's power: the transformer's gray drum under its arm, three insulators on the arm and a yellow band at the height of a bumper. */
function utilityPole(): Piece[] {
  const { radius, top, band, drumRadius, drumOut, drum, armHalf, armHalfThickness, arm, insulatorTop } = POSTS.utilityPole;
  const pieces: Piece[] = [
    [cyl(radius, radius, 0, band[0], THIN), KIT_COLOUR.poleWood, MAT.CRATE_WOOD],
    [cyl(radius, radius, band[0], band[1], THIN), KIT_COLOUR.stopYellow, MAT.SIGN_BOARD],
    [cyl(radius, radius, band[1], top, THIN), KIT_COLOUR.poleWood, MAT.CRATE_WOOD],
    [box(2 * armHalfThickness, arm[1] - arm[0], 2 * armHalf, 0, (arm[0] + arm[1]) / 2, 0), KIT_COLOUR.poleWood, MAT.CRATE_WOOD],
    [cyl(drumRadius, drumRadius, drum[0], drum[1], ROUND).translate(drumOut, 0, 0), KIT_COLOUR.transformer, MAT.DUMPSTER_STEEL],
  ];
  for (const z of [-1, 0, 1]) pieces.push([cyl(0.035, 0.05, arm[1], insulatorTop, THIN).translate(0, 0, z * (armHalf - 0.12)), KIT_COLOUR.insulator, MAT.LAMP_POLE]);
  return pieces;
}

/** A basement's steel doors in the sidewalk: two leaves on a concrete curb a hand high, hinged along the curb's sides. */
function cellarDoor(): Piece[] {
  return [
    [box(1, 0.1, 1.1, 0, 0.05, 0), KIT_COLOUR.cellarFrame, MAT.JERSEY_CONCRETE],
    [box(0.9, 0.04, 0.48, 0, 0.12, -0.26), KIT_COLOUR.cellarLeaf, MAT.DUMPSTER_STEEL],
    [box(0.9, 0.04, 0.48, 0, 0.12, 0.26), KIT_COLOUR.cellarLeaf, MAT.DUMPSTER_STEEL],
    [box(0.06, 0.04, 0.2, 0.3, 0.16, 0), KIT_COLOUR.cellarLeaf, MAT.DUMPSTER_STEEL],
  ];
}

/** A run of low hoop fence along a path (4 m along z): a post at each end and the middle, a rail at the top and one low. */
function hoopFence(): Piece[] {
  const pieces: Piece[] = [];
  for (const z of [-1.97, 0, 1.97]) pieces.push([box(0.04, 0.45, 0.04, 0, 0.225, z), KIT_COLOUR.fence, MAT.BRACKET_STEEL]);
  for (const y of [0.12, 0.4]) pieces.push([box(0.025, 0.025, 4, 0, y, 0), KIT_COLOUR.fence, MAT.BRACKET_STEEL]);
  return pieces;
}

/** A kettle grill with its lid hung on its side: coals glowing under the grate, patties and sausages on it. */
function partyGrill(): Piece[] {
  const grate = 0.85;
  const pieces: Piece[] = [
    [cyl(0.3, 0.16, 0.58, grate - 0.02, 12, true), KIT_COLOUR.kettle, MAT.DUMPSTER_STEEL],
    [cyl(0.16, 0.05, 0.54, 0.58, 8), KIT_COLOUR.kettle, MAT.DUMPSTER_STEEL],
    [cyl(0.26, 0.26, 0.74, 0.75, 12), KIT_COLOUR.ember, MAT.DUMPSTER_STEEL],
    // The lid hangs edge up on the side away from the cook's hands.
    [cyl(0.12, 0.28, 0, 0.1, 10).rotateX(-Math.PI / 2).scale(0.9, 0.9, 0.5).translate(0, 0.7, -0.29), KIT_COLOUR.kettle, MAT.DUMPSTER_STEEL],
  ];
  for (let bar = -3; bar <= 3; bar++) pieces.push([box(0.012, 0.01, 2 * Math.sqrt(0.29 ** 2 - (bar * 0.075) ** 2), bar * 0.075, grate - 0.02, 0), KIT_COLOUR.grate, MAT.DUMPSTER_STEEL]);
  for (const [x, z] of [[-0.13, -0.09], [-0.12, 0.08], [0.01, 0.16]] as const) pieces.push([cyl(0.05, 0.05, grate - 0.015, grate + 0.01, 7).translate(x, 0, z), KIT_COLOUR.patty, MAT.CRATE_WOOD]);
  for (const z of [-0.12, -0.05, 0.02]) pieces.push([box(0.15, 0.03, 0.03, 0.12, grate, z), KIT_COLOUR.sausage, MAT.CRATE_WOOD]);
  for (const [x, z] of [[0.21, 0], [-0.105, 0.18], [-0.105, -0.18]] as const) pieces.push([box(0.025, 0.72, 0.025, x, 0.36, z), KIT_COLOUR.grate, MAT.DUMPSTER_STEEL]);
  return pieces;
}

/** A folding table laid for the block party: buns, plates, a bowl of salad, ketchup and mustard, soda, and the cooler under it. */
function partyTable(): Piece[] {
  const board = PARTY_TABLE_TOP;
  const pieces: Piece[] = [
    [box(0.75, 0.04, 1.8, 0, board - 0.02, 0), KIT_COLOUR.tableWhite, MAT.CRATE_WOOD],
    [box(0.4, 0.3, 0.6, 0.05, 0.15, 0.3), KIT_COLOUR.cooler, MAT.CRATE_WOOD],
    [box(0.42, 0.05, 0.62, 0.05, 0.325, 0.3), KIT_COLOUR.plate, MAT.CRATE_WOOD],
    [box(0.34, 0.03, 0.5, 0.1, board + 0.015, -0.5), KIT_COLOUR.galvanised, MAT.GANTRY_STEEL],
    [cyl(0.11, 0.11, board, board + 0.07, 7).translate(-0.12, 0, -0.08), KIT_COLOUR.plate, MAT.CRATE_WOOD],
    [cyl(0.15, 0.09, board, board + 0.09, 7, true).translate(0.1, 0, 0.28), KIT_COLOUR.plate, MAT.CRATE_WOOD],
    [cyl(0.09, 0.13, board + 0.09, board + 0.12, 6).translate(0.1, 0, 0.28), KIT_COLOUR.salad, MAT.CRATE_WOOD],
    [cyl(0.016, 0.03, board, board + 0.15, 5).translate(-0.24, 0, 0.12), KIT_COLOUR.ketchup, MAT.CRATE_WOOD],
    [cyl(0.016, 0.03, board, board + 0.15, 5).translate(-0.24, 0, 0.21), KIT_COLOUR.mustard, MAT.CRATE_WOOD],
  ];
  for (const x of [-0.32, 0.32]) for (const z of [-0.82, 0.82]) pieces.push([box(0.03, board - 0.04, 0.03, x, (board - 0.04) / 2, z), KIT_COLOUR.galvanised, MAT.GANTRY_STEEL]);
  for (const [at, z] of [-0.66, -0.5, -0.34].entries()) for (const x of [0.02, 0.18]) pieces.push([cyl(0.035, 0.055, board + 0.03, board + 0.085, 5).translate(x, 0, z + 0.02 * at), KIT_COLOUR.bun, MAT.CRATE_WOOD]);
  for (const z of [0.55, 0.69]) pieces.push([cyl(0.045, 0.045, board, board + 0.19, 6, true).translate(0.12, 0, z), KIT_COLOUR.cola, MAT.CRATE_WOOD], [cyl(0.014, 0.045, board + 0.19, board + 0.29, 6).translate(0.12, 0, z), KIT_COLOUR.cola, MAT.CRATE_WOOD]);
  return pieces;
}

/** A loudspeaker as tall as a child, its woofers and its horn to -x: whoever has a party lends his. */
function partySpeaker(): Piece[] {
  const [deep, high, wide] = STREET_KIT.partySpeaker;
  const face = 0.03 - deep / 2;
  const cone = (radius: number, y: number, colour: number): Piece => [cyl(radius, radius * 0.7, 0, 0.03, 10).rotateZ(Math.PI / 2).translate(face, y, 0), colour, MAT.DUMPSTER_STEEL];
  return [
    [box(deep - 0.04, high, wide, 0.02, high / 2, 0), KIT_COLOUR.kettle, MAT.CRATE_WOOD],
    cone(0.18, 0.28, KIT_COLOUR.grate),
    cone(0.18, 0.69, KIT_COLOUR.grate),
    [box(0.03, 0.12, 0.3, face - 0.015, 1.03, 0), KIT_COLOUR.grate, MAT.DUMPSTER_STEEL],
    ...[0.28, 0.69].map((y): Piece => [cyl(0.05, 0.05, 0, 0.01, 6).rotateZ(Math.PI / 2).translate(0.01 - deep / 2, y, 0), KIT_COLOUR.galvanised, MAT.GANTRY_STEEL]),
  ];
}

/** A trestle across the street (2.25 m along z): two boards in orange and white, a post on a foot at either end. */
function streetBarrier(): Piece[] {
  const pieces: Piece[] = [];
  for (const z of [-0.9375, 0.9375]) pieces.push([box(0.625, 0.0625, 0.0625, 0, 0.03125, z), KIT_COLOUR.wood, MAT.CRATE_WOOD], [box(0.0625, 1, 0.0625, -0.0625, 0.5625, z), KIT_COLOUR.wood, MAT.CRATE_WOOD]);
  for (const [row, y] of [0.59375, 0.90625].entries()) {
    for (let field = 0; field < 6; field++) pieces.push([box(0.0625, 0.1875, 0.375, 0, y, (field - 2.5) * 0.375), (field + row) % 2 === 0 ? KIT_COLOUR.barrierOrange : KIT_COLOUR.barrierWhite, MAT.CRATE_WOOD]);
  }
  return pieces;
}

/** The square's little pavilion: a round floor, eight posts, a fascia and a green cone roof with a finial (`PAVILION`: what a car meets is these). */
function pavilion(): Piece[] {
  const { sides, posts, postRing, postHalf, floorRadius, floorHeight, fasciaRadius, fasciaBottom, fasciaTop, coneRadius, coneTop, finialRadius, top } = PAVILION;
  const pieces: Piece[] = [
    [cyl(floorRadius, floorRadius, 0, floorHeight, sides), KIT_COLOUR.pavilionFloor, MAT.JERSEY_CONCRETE],
    [cyl(fasciaRadius, fasciaRadius, fasciaBottom, fasciaTop, sides), KIT_COLOUR.pavilionRoof, MAT.GANTRY_STEEL],
    [cyl(PAVILION_CONE_TIP, coneRadius, fasciaTop, coneTop, sides), KIT_COLOUR.pavilionRoof, MAT.GANTRY_STEEL],
    [cyl(PAVILION_FINIAL_TIP, finialRadius, coneTop, top, THIN), KIT_COLOUR.pavilionRoof, MAT.GANTRY_STEEL],
  ];
  for (let post = 0; post < posts; post++) {
    const angle = ((post + 0.5) * 2 * Math.PI) / posts;
    pieces.push([box(2 * postHalf, fasciaBottom - floorHeight, 2 * postHalf, postRing * detCos(angle), (floorHeight + fasciaBottom) / 2, postRing * detSin(angle)), KIT_COLOUR.pavilionPost, MAT.GANTRY_STEEL]);
  }
  return pieces;
}

/** The pavilion roof's cone narrows to this radius (m) at its tip, and its finial to this. */
const PAVILION_CONE_TIP = 0.1;
const PAVILION_FINIAL_TIP = 0.03;

/** A newspaper vending box: a red body under a darker cap, a dark window and a coin plate on its street face. */
function newsBox(): Piece[] {
  return [
    [box(0.46, 0.85, 0.56, 0, 0.425, 0), KIT_COLOUR.newsBody, MAT.DUMPSTER_STEEL],
    [box(0.5, 0.1, 0.6, 0, 0.9, 0), KIT_COLOUR.newsCap, MAT.DUMPSTER_STEEL],
    [box(0.02, 0.3, 0.4, 0.235, 0.6, 0), KIT_COLOUR.newsWindow, MAT.WINDOW_PANE],
    [box(0.02, 0.1, 0.12, 0.235, 0.33, 0.15), KIT_COLOUR.galvanised, MAT.BRACKET_STEEL],
  ];
}

/** A folding lawn chair: a bent tube frame, green and white bands across its seat and its leaning back. */
function lawnChair(): Piece[] {
  const band = (at: number): number => (at % 2 === 0 ? KIT_COLOUR.chairBand : KIT_COLOUR.chairPale);
  const pieces: Piece[] = [];
  const frame = (part: THREE.BufferGeometry): void => void pieces.push([part, KIT_COLOUR.chairFrame, MAT.BRACKET_STEEL]);
  for (const z of [-0.28, 0.28]) {
    // Two crossed legs from the ground to the seat's rail.
    for (const lean of [0.835, -0.835]) frame(cyl(0.013, 0.013, -0.28, 0.28, THIN).rotateZ(lean).translate(0.02, 0.19, z));
    frame(cyl(0.013, 0.013, 0, 0.56, THIN).rotateZ(0.2).translate(-0.2, 0.36, z));
    frame(lying(0.013, 0.46, "x", 0.03, 0.38, z));
    frame(lying(0.018, 0.4, "x", 0.02, 0.6, z));
    frame(cyl(0.012, 0.012, 0.38, 0.6, THIN).translate(0.2, 0, z));
  }
  for (let at = 0; at < 5; at++) pieces.push([box(0.078, 0.01, 0.56, 0.21 - at * 0.092, 0.395, 0), band(at), MAT.NET_NYLON]);
  for (let at = 0; at < 5; at++) pieces.push([box(0.01, 0.078, 0.56, 0, 0, 0).rotateZ(0.2).translate(-0.21 - at * 0.019, 0.47 + at * 0.092, 0), band(at), MAT.NET_NYLON]);
  return pieces;
}

const KIT_PIECES: Partial<Record<PrefabId, () => Piece[]>> = {
  [PREFAB.lawnChair]: lawnChair,
  [PREFAB.bench]: bench,
  [PREFAB.bikeRack]: bikeRack,
  [PREFAB.litterBin]: litterBin,
  [PREFAB.parkingMeter]: parkingMeter,
  [PREFAB.hydrant]: hydrant,
  [PREFAB.cafeSet]: cafeSet,
  [PREFAB.busShelter]: busShelter,
  [PREFAB.busStopSign]: busStopSign,
  [PREFAB.streetSign]: streetSign,
  [PREFAB.bollard]: bollard,
  [PREFAB.utilityPole]: utilityPole,
  [PREFAB.cellarDoor]: cellarDoor,
  [PREFAB.hoopFence]: hoopFence,
  [PREFAB.streetBarrier]: streetBarrier,
  [PREFAB.partyGrill]: partyGrill,
  [PREFAB.partyTable]: partyTable,
  [PREFAB.partySpeaker]: partySpeaker,
  [PREFAB.pavilion]: pavilion,
  [PREFAB.newsBox]: newsBox,
  [PREFAB.plaza]: () => monumentPieces(plazaBricks()),
};

/** What a street kit piece is made of, its origin at its foot's middle. */
export function streetKitPieces(id: PrefabId): Piece[] {
  const draw = KIT_PIECES[id];
  if (draw === undefined) throw new Error(`${id} is no street kit piece`);
  return draw();
}

/** A street kit piece as one part on the plain material. */
export function streetKitParts(id: PrefabId, mats: PrefabMaterials): PrefabPart[] {
  const parts: PrefabPart[] = [{ geometry: painted(streetKitPieces(id)), material: mats.plain, shared: false }];
  if (id === PREFAB.bikeRack) parts.push(spokePart());
  return parts;
}
