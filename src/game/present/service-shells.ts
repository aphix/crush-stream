import * as THREE from "three";
import { mergeGeometries } from "three/addons/utils/BufferGeometryUtils.js";
import { MAT, type MaterialId } from "../kernel/material-ids.ts";
import { hypot3 } from "../kernel/physics-core.js";
import { AMBULANCE_COLOUR } from "../ai/openworld-traffic/traffic-constants.ts";
import { makePaintMaterial } from "../vehicle/car-materials.ts";
import { MATERIAL_ATTRIBUTE, tagMaterial } from "../vehicle/material-class.ts";
import type { DeformableCar } from "../vehicle/car.ts";
import type { HungBody, SirenLamps } from "../vehicle/car-core.ts";
import { GARAGE_DOOR } from "../world/openworld/garage-bay.ts";
import { CANVAS_WHITE, canvasTexture } from "./lab-art.ts";
import { CAR_STYLES } from "../vehicle/car-variants.ts";
import { MINT, STRAWBERRY } from "./food-art.ts";
import { solidsOf } from "./piece-solids.ts";
import { box, cyl, painted, type Piece } from "./prefab-pieces.ts";

/** Half the width (m) of the bodies put on the pickup's bed: a little over its walls'. */
const HALF_WIDTH = 0.88;
const BUS_WHITE = 0xe9ecef;
const BUS_BLUE = 0x1f5fa8;
const GLASS = 0x18212a;
const BOARD = 0xffa62b;
const TRUCK_GREEN = 0x2f6b46;
const TRUCK_RIB = 0x24553a;
const HOPPER = 0x15171a;
const HAZARD = 0xf2c21a;
const BEACON = 0xff7a18;
const LENS_AMBER = 0x7a3a0c;
const SWEEPER_YELLOW = 0xe0a81c;
const SWEEPER_RIB = 0xb98814;
const BRISTLE = 0x3a3d40;
const ICE_CREAM_WHITE = 0xfbf3e4;
const AWNING_RED = 0xd9506a;
const WAFFLE = 0xc98a45;
const TOW_BLUE = 0x1f4f8f;
const REPO_PLUM = 0x5b2145;
const STEEL = 0x8b9299;
const DOOR_STEEL = 0x9aa3a8;
/** The leaf hangs this far (m) behind the front's face, of slats this tall (m). */
const DOOR_IN = 0.12;
const SLAT_TALL = 0.155;
const ORIGIN = new THREE.Vector3();
/** Each begins with `SERVICE_BODY`, and so do its parts' names: the distance detail leaves them on. */
const SHELL_NAMES = ["service-bus", "service-truck", "service-sweeper", "service-ice-cream", "service-tow", "service-repo", "service-ambulance"] as const;
const SWEEPER_SHELL = 2;
const ICE_CREAM_SHELL = 3;
const TOW_SHELL = 4;
const REPO_SHELL = 5;
const AMBULANCE_SHELL = 6;

/** A body `half` m either side of `middle` (m, the car's own if not said) with the side outline `points` (z forward, y up). */
function hull(points: readonly (readonly [number, number])[], colour: number, material: MaterialId, half = HALF_WIDTH, middle = 0): Piece {
  const outline = new THREE.Shape(points.map(([z, y]) => new THREE.Vector2(z, y)));
  const geometry = new THREE.ExtrudeGeometry(outline, { depth: 2 * half, bevelEnabled: false });
  return [geometry.rotateY(-Math.PI / 2).translate(middle + half, 0, 0), colour, material];
}

/** A plate standing a finger proud of both sides, from z0 to z1 and y0 to y1. */
function bothSides(z0: number, z1: number, y0: number, y1: number, colour: number, material: MaterialId, half = HALF_WIDTH): Piece {
  return [box(2 * half + 0.03, y1 - y0, z1 - z0, 0, (y0 + y1) / 2, (z0 + z1) / 2), colour, material];
}

/** A city shuttle: a passenger body over the bed that reaches out over the cab, its door on the kerb side (-x), a lit board at its brow. */
function busBody(): Piece[] {
  return [
    hull([[-0.62, 0.8], [-0.62, 1.74], [0.38, 1.74], [0.05, 2.42], [-2.3, 2.42], [-2.34, 0.8]], BUS_WHITE, MAT.CAR_PAINT),
    // A plain blue: under the clear coat the sky washes it out.
    bothSides(-2.3, -0.64, 1.08, 1.2, BUS_BLUE, MAT.PAINTED_METAL),
    bothSides(-2.18, -1.76, 1.38, 2.05, GLASS, MAT.GLASS),
    bothSides(-1.68, -1.26, 1.38, 2.05, GLASS, MAT.GLASS),
    [box(0.04, 0.67, 0.42, HALF_WIDTH, 1.715, -0.93), GLASS, MAT.GLASS],
    [box(0.05, 1.22, 0.5, -HALF_WIDTH, 1.47, -0.93), GLASS, MAT.GLASS],
    [box(0.06, 1.22, 0.03, -HALF_WIDTH, 1.47, -0.93), BUS_WHITE, MAT.CAR_PAINT],
    [box(1.2, 0.24, 0.04, 0, 0, 0).rotateX(-0.44).translate(0, 2.08, 0.225), GLASS, MAT.GLASS],
    [box(0.96, 0.11, 0.05, 0, 0, 0).rotateX(-0.44).translate(0, 2.08, 0.225), BOARD, MAT.PLASTIC],
    [box(1.3, 0.6, 0.03, 0, 1.74, -2.33), GLASS, MAT.GLASS],
    [box(0.8, 0.13, 0.7, 0, 2.48, -1.5), BUS_WHITE, MAT.CAR_PAINT],
  ];
}

/** The ribbed tank over the bed of the rubbish truck and of the street sweeper, in their colours. */
function ribbedTank(colour: number, rib: number): Piece[] {
  const ribs = [-0.86, -1.2, -1.54, -1.88].map((z) => bothSides(z - 0.03, z + 0.03, 0.82, 2.12, rib, MAT.CAR_PAINT));
  return [hull([[-0.62, 0.8], [-0.62, 1.95], [-0.78, 2.15], [-2, 2.15], [-2.45, 1.75], [-2.62, 1.02], [-2.38, 0.6], [-2.16, 0.6], [-2.16, 0.8]], colour, MAT.CAR_PAINT), ...ribs];
}

/** A small rubbish truck: a ribbed compactor over the bed, its hopper open at the back, a beacon over the cab. */
function truckBody(): Piece[] {
  return [
    ...ribbedTank(TRUCK_GREEN, TRUCK_RIB),
    [box(1.5, 0.6, 0.04, 0, 0, 0).rotateX(0.22).translate(0, 1.4, -2.53), HOPPER, MAT.RUBBER],
    [box(1.76, 0.09, 0.05, 0, 0, 0).rotateX(0.22).translate(0, 1.05, -2.62), HAZARD, MAT.PAINTED_METAL],
    [cyl(0.06, 0.07, 2.15, 2.28, 10).translate(0, 0, -0.86), BEACON, MAT.PLASTIC],
  ];
}

/** An amber lamp's dome over y 2.01, `more` m larger all round than the dark one of the truck's body, over which the lit one flashes. */
function lampDome(more = 0): THREE.BufferGeometry {
  return cyl(0.055 + more, 0.065 + more, 2.01, 2.12 + more, 10);
}

/** The street sweeper: the rubbish truck's tank in yellow, shut at the back, a suction mouth low across the nose with a hose up its kerb side, and a round brush before each front wheel. */
function sweeperBody(): Piece[] {
  const brush = (x: number): Piece[] => [
    [cyl(0.36, 0.26, 0.03, 0.17, 14).translate(x, 0, 1.98), BRISTLE, MAT.RUBBER],
    [cyl(0.15, 0.15, 0.17, 0.25, 12).translate(x, 0, 1.98), SWEEPER_RIB, MAT.CAR_PAINT],
    [box(0.08, 0.16, 0.34, x * 0.8, 0.3, 1.86), STEEL, MAT.PAINTED_METAL],
  ];
  return [
    ...ribbedTank(SWEEPER_YELLOW, SWEEPER_RIB),
    [box(1.3, 0.5, 0.04, 0, 0, 0).rotateX(0.22).translate(0, 1.4, -2.53), SWEEPER_RIB, MAT.CAR_PAINT],
    [box(1.76, 0.09, 0.05, 0, 0, 0).rotateX(0.22).translate(0, 1.05, -2.62), HAZARD, MAT.PAINTED_METAL],
    [box(1.1, 0.24, 0.3, 0, 0.19, 1.9), SWEEPER_YELLOW, MAT.CAR_PAINT],
    [box(1, 0.07, 0.26, 0, 0.055, 1.94), HOPPER, MAT.RUBBER],
    ...brush(-0.72),
    ...brush(0.72),
    [cyl(0.08, 0.08, 0.8, 1.9, 10).translate(-0.9, 0, -0.56), HOPPER, MAT.RUBBER],
    [cyl(0.07, 0.08, 2.15, 2.19, 10).translate(0, 0, -0.86), HOPPER, MAT.RUBBER],
    [lampDome().translate(0, 0.18, -0.86), LENS_AMBER, MAT.PLASTIC],
  ];
}

/** The ice cream truck's hatch, on the kerb side (-x): from `back` to `front` along the car, its counter at `low`, its top at `high`, in the wall `side` out from the middle (m). */
export const HATCH = { back: -2.06, front: -0.98, low: 1.14, high: 1.84, side: HALF_WIDTH } as const;
/** Behind the hatch the box is hollow, this far in (m). */
const HATCH_DEPTH = 0.6;
/** Whoever sells sits on a stool behind the counter: her hips are here (m, car frame). */
export const HATCH_STOOL = { x: -0.62, y: 0.95, z: (HATCH.back + HATCH.front) / 2 } as const;
const AWNING_STRIPES = 6;
/** The awning is this much wider (m) than the hatch at each end. */
const AWNING_EAVES = 0.06;

/** The ice cream truck: a tall box over the bed, a hatch with a counter and a striped awning on the kerb side, and a cone of two scoops on the roof. */
function iceCreamBody(): Piece[] {
  const eaves = AWNING_EAVES;
  const { back, front, low, high } = HATCH;
  const middle = (back + front) / 2;
  const wide = (front - back + 2 * eaves) / AWNING_STRIPES;
  const awning = Array.from({ length: AWNING_STRIPES }, (_, at): Piece => [box(0.5, 0.03, wide, 0, 0, 0).rotateZ(0.42).translate(-HALF_WIDTH - 0.23, high - 0.02, back - eaves + (at + 0.5) * wide), at % 2 === 0 ? AWNING_RED : ICE_CREAM_WHITE, MAT.PLASTIC]);
  const scoop = (radius: number, y: number, colour: number): Piece => [new THREE.SphereGeometry(radius, 12, 8).translate(0, y, -1.5), colour, MAT.PLASTIC];
  // The kerb side is in four parts round the hatch, as deep as the box is hollow.
  const kerbSide = (points: readonly (readonly [number, number])[]): Piece => hull(points, ICE_CREAM_WHITE, MAT.CAR_PAINT, HATCH_DEPTH / 2, HATCH_DEPTH / 2 - HALF_WIDTH);
  return [
    hull([[-0.62, 0.8], [-0.62, 2.1], [-0.74, 2.24], [-2.32, 2.24], [-2.42, 2.12], [-2.42, 0.8]], ICE_CREAM_WHITE, MAT.CAR_PAINT, HALF_WIDTH - HATCH_DEPTH / 2, HATCH_DEPTH / 2),
    kerbSide([[-0.62, 0.8], [-0.62, low], [-2.42, low], [-2.42, 0.8]]),
    kerbSide([[-0.62, high], [-0.62, 2.1], [-0.74, 2.24], [-2.32, 2.24], [-2.42, 2.12], [-2.42, high]]),
    kerbSide([[-0.62, low], [-0.62, high], [front, high], [front, low]]),
    kerbSide([[back, low], [back, high], [-2.42, high], [-2.42, low]]),
    bothSides(-2.4, -0.64, 0.82, 1.04, STRAWBERRY, MAT.CAR_PAINT),
    [box(0.02, high - low, front - back, HATCH_DEPTH - HALF_WIDTH, (low + high) / 2, middle), HOPPER, MAT.RUBBER],
    [box(0.26, 0.04, front - back + 0.08, -HALF_WIDTH - 0.12, low, middle), STEEL, MAT.PAINTED_METAL],
    ...awning,
    [box(0.9, 0.5, 0.03, 0, 1.62, -2.42), GLASS, MAT.GLASS],
    [box(1.5, 0.12, 0.05, 0, 0.62, -2.38), STEEL, MAT.PAINTED_METAL],
    [cyl(0.17, 0.03, 2.2, 2.66, 10).translate(0, 0, -1.5), WAFFLE, MAT.PLASTIC],
    scoop(0.21, 2.74, STRAWBERRY),
    scoop(0.17, 2.97, MINT),
  ];
}

/** A tow truck, the garage's or Rita Repo's: tool boxes over the bed's sides, a rack behind the cab, a winch, and an arm that reaches back to `TOW_ARM`, its hook hanging from the end. */
function towBody(paint: number): Piece[] {
  const arm = (x: number, wide: number, colour: number): Piece => [box(wide, 0.15, 2.06, 0, 0, 0).rotateX(0.408).translate(x, 1.35, -1.825), colour, MAT.PAINTED_METAL];
  return [
    hull([[-0.62, 0.8], [-0.62, 1.06], [-2.2, 1.06], [-2.42, 0.94], [-2.42, 0.8]], paint, MAT.CAR_PAINT),
    bothSides(-2.38, -0.66, 0.83, 0.92, HAZARD, MAT.PAINTED_METAL),
    [box(1.5, 0.06, 0.07, 0, 1.92, -0.68), STEEL, MAT.PAINTED_METAL],
    [box(0.07, 0.86, 0.07, -0.72, 1.48, -0.68), STEEL, MAT.PAINTED_METAL],
    [box(0.07, 0.86, 0.07, 0.72, 1.48, -0.68), STEEL, MAT.PAINTED_METAL],
    arm(-0.2, 0.1, HAZARD),
    arm(0.2, 0.1, HAZARD),
    [box(0.07, 0.62, 0.07, -0.34, 1.32, -2.05), STEEL, MAT.PAINTED_METAL],
    [box(0.07, 0.62, 0.07, 0.34, 1.32, -2.05), STEEL, MAT.PAINTED_METAL],
    [box(0.75, 0.07, 0.07, 0, 1.6, -2.05), STEEL, MAT.PAINTED_METAL],
    [cyl(0.14, 0.14, -0.3, 0.3, 12).rotateZ(Math.PI / 2).translate(0, 1.22, -1.1), HOPPER, MAT.RUBBER],
    [cyl(0.09, 0.09, -0.26, 0.26, 12).rotateZ(Math.PI / 2).translate(0, 1.75, -2.75), STEEL, MAT.PAINTED_METAL],
    [box(0.03, 0.3, 0.03, 0, 1.55, -2.79), HOPPER, MAT.PAINTED_METAL],
    [new THREE.TorusGeometry(0.07, 0.022, 6, 10, 1.5 * Math.PI).rotateY(Math.PI / 2).translate(0, 1.34, -2.79), HAZARD, MAT.PAINTED_METAL],
    [box(1.1, 0.12, 0.27, 0, 0.62, -2.38), HAZARD, MAT.PAINTED_METAL],
    [cyl(0.07, 0.08, 1.95, 2.01, 10).translate(-0.4, 0, -0.68), HOPPER, MAT.RUBBER],
    [cyl(0.07, 0.08, 1.95, 2.01, 10).translate(0.4, 0, -0.68), HOPPER, MAT.RUBBER],
    [lampDome().translate(-0.4, 0, -0.68), LENS_AMBER, MAT.PLASTIC],
    [lampDome().translate(0.4, 0, -0.68), LENS_AMBER, MAT.PLASTIC],
  ];
}

/**
 * The ambulance's box (m, car frame): half its width, its back face, its face over the cab, its roof and how low its sides come; its two back doors, each a leaf hinged `hinge` out from the middle, from `low` to `high`; and the red `band` round it.
 * The proportions are a Type III's: a square box a little wider than the van's cab before it and a third higher, down to the rocker with the wheel cut out of it. It is as long as the pickup lets it be.
 */
export const AMBULANCE_BOX = { half: 0.95, back: -2.55, front: -0.57, top: 2.28, sill: 0.42, hinge: 0.68, low: 0.6, high: 2, band: [0.93, 1.1] } as const;
/** The rear wheel's cut-out: its middle along the car and up, and its radius (m). */
const ARCH = { z: -CAR_STYLES.pickup.dims.wheelbase / 2, y: CAR_STYLES.pickup.dims.wheel.radius, radius: 0.49, lip: 0.09, sides: 8 } as const;
/** What lies on a face of the box stands this proud of it (m). */
const PROUD = 0.014;
/** The box's roof edge is cut off this far (m), front and back. */
const ROOF_CUT = 0.055;
const RESCUE_RED = 0xc4242b;
const LENS_RED = 0x7a1418;
const LENS_BLUE = 0x1c2f7a;
const RED_FLASH = 0xff1810;
const BLUE_FLASH = 0x2848ff;
const LAMP_WHITE = 0xd9dde0;
const AMBER = 0xc9851f;
const KICK_PLATE = 0x9da2a6;
/** The box's flashing lamps on one side of it, red on the left and blue on the right: [out from the middle, up, along], and whether each is on the side's face or on the front's or the back's; the last two light the street. */
const FLASHERS = [
  { x: AMBULANCE_BOX.half, y: 2.12, z: -0.76, onSide: true },
  { x: AMBULANCE_BOX.half, y: 2.12, z: -2.36, onSide: true },
  { x: 0.74, y: 2.13, z: AMBULANCE_BOX.front, onSide: false },
  { x: 0.74, y: 2.13, z: AMBULANCE_BOX.back, onSide: false },
] as const;
const STREET_LAMPS = 2;

/** A lens of each of `FLASHERS` on side `side`, `more` m larger all round than the dark one. */
function flasherLenses(side: number, more = 0): THREE.BufferGeometry[] {
  return FLASHERS.map(({ x, y, z, onSide }) => box((onSide ? 0.05 : 0.27) + more, 0.17 + more, (onSide ? 0.27 : 0.05) + more, side * x, y, z));
}

/** A flat piece on the box: on its side `side` (1 the left), or, with `side` 0, on its back; `at` along it (on the back: across), from y0 to y1. */
function flat(side: number, at: number, wide: number, y0: number, y1: number, colour: number, material: MaterialId, proud = PROUD): Piece {
  const { half, back } = AMBULANCE_BOX;
  const plane = new THREE.PlaneGeometry(wide, y1 - y0);
  const placed = side === 0 ? plane.rotateY(Math.PI).translate(at, (y0 + y1) / 2, back - proud) : plane.rotateY((side * Math.PI) / 2).translate(side * (half + proud), (y0 + y1) / 2, at);
  return [placed, colour, material];
}

/** A box ambulance: a square patient box over the bed and down its sides to the rocker, its side door on the kerb side (-x), a dark way in at the back behind the two doors, lamps along its brow all round. */
function ambulanceBody(): Piece[] {
  const { half, back, front, top, sill, hinge, low, high, band } = AMBULANCE_BOX;
  const foot = Math.asin((sill - ARCH.y) / ARCH.radius);
  const arch = Array.from({ length: ARCH.sides + 1 }, (_, at): readonly [number, number] => {
    const turn = Math.PI - foot - (at * (Math.PI - 2 * foot)) / ARCH.sides;
    return [ARCH.z + Math.cos(turn) * ARCH.radius, ARCH.y + Math.sin(turn) * ARCH.radius];
  });
  const long = -0.62 - back;
  const middle = back + long / 2;
  const lengths = [1, -1].flatMap((side): Piece[] => {
    const lip = new THREE.RingGeometry(ARCH.radius, ARCH.radius + ARCH.lip, ARCH.sides, 1, foot, Math.PI - 2 * foot).rotateY((side * Math.PI) / 2);
    return [
      flat(side, middle, long, band[0], band[1], RESCUE_RED, MAT.CAR_PAINT),
      flat(side, (front + back) / 2, front - back - 0.06, top - ROOF_CUT, top - ROOF_CUT / 2, STEEL, MAT.PAINTED_METAL),
      [lip.translate(side * (half + 4 * PROUD), ARCH.y, ARCH.z), KICK_PLATE, MAT.PAINTED_METAL],
      // The compartment behind the wheel, and the white scene lights beside the flashing ones.
      flat(side, -2.16, 0.6, 0.82, 0.845, STEEL, MAT.PAINTED_METAL),
      flat(side, -2.16, 0.6, 0.5, 0.525, STEEL, MAT.PAINTED_METAL),
      flat(side, -2.4, 0.1, 0.63, 0.72, HOPPER, MAT.PLASTIC),
      flat(side, -1.07, 0.25, 2.04, 2.2, LAMP_WHITE, MAT.GLASS),
      flat(side, -2.05, 0.25, 2.04, 2.2, LAMP_WHITE, MAT.GLASS),
    ];
  });
  const kerb = -1;
  return [
    hull([[-0.62, sill], [-0.62, 1.16], [front, 1.16], [front, top - ROOF_CUT], [front - ROOF_CUT, top], [back + ROOF_CUT, top], [back, top - ROOF_CUT], [back, sill], ...arch], AMBULANCE_COLOUR, MAT.CAR_PAINT, half),
    // The way in, the plate and the step under it, and what is on the back beside and over the doors.
    [box(2 * hinge, high - low, 0.02, 0, (low + high) / 2, back - 0.004), HOPPER, MAT.RUBBER],
    flat(0, 0, 2 * half - 0.02, sill + 0.01, low - 0.01, KICK_PLATE, MAT.PAINTED_METAL),
    [box(1.5, 0.05, 0.22, 0, sill, back - 0.1), STEEL, MAT.PAINTED_METAL],
    ...[1, -1].flatMap((side): Piece[] => [
      flat(0, side * (half + hinge) / 2, half - hinge, band[0], band[1], RESCUE_RED, MAT.CAR_PAINT),
      flat(0, side * 0.82, 0.18, 1.7, 1.84, AMBER, MAT.PLASTIC),
      flat(0, side * 0.82, 0.16, 0.68, 0.84, RESCUE_RED, MAT.PLASTIC),
      flat(0, side * 0.36, 0.24, 2.05, 2.21, LAMP_WHITE, MAT.GLASS),
      [box(0.03, 0.5, 0.03, side * 0.76, 1.4, back - ROOF_CUT), STEEL, MAT.PAINTED_METAL],
      [new THREE.PlaneGeometry(0.24, 0.1).translate(side * 0.36, 2.13, front + PROUD), LAMP_WHITE, MAT.GLASS],
    ]),
    // The side door: its frame, its window, its handle and the rail beside it.
    flat(kerb, -1.0, 0.56, 0.9, 1.97, STEEL, MAT.PAINTED_METAL),
    flat(kerb, -1.0, 0.52, 0.92, 1.95, AMBULANCE_COLOUR, MAT.CAR_PAINT, 2 * PROUD),
    flat(kerb, -1.0, 0.52, band[0], band[1], RESCUE_RED, MAT.CAR_PAINT, 3 * PROUD),
    flat(kerb, -1.0, 0.36, 1.42, 1.84, GLASS, MAT.GLASS, 3 * PROUD),
    flat(kerb, -1.19, 0.09, 1.22, 1.3, HOPPER, MAT.PLASTIC, 3 * PROUD),
    [box(0.03, 0.55, 0.03, -half - 0.04, 1.45, -0.68), STEEL, MAT.PAINTED_METAL],
    ...lengths,
    // Last: a siren's light comes from their vertices (`sirenLamps`).
    ...[1, -1].flatMap((side) => flasherLenses(side).map((lens): Piece => [lens, side > 0 ? LENS_RED : LENS_BLUE, MAT.PLASTIC])),
  ];
}

/** Back door `side` (1: the left one, by the car), shut: a leaf with the band on it, a window and a handle. */
function ambulanceDoor(side: number): Piece[] {
  const { back, hinge, low, high, band } = AMBULANCE_BOX;
  const at = back - 0.035;
  const middle = (side * hinge) / 2;
  const wide = hinge - 0.008;
  return [
    [box(wide, high - low, 0.035, middle, (low + high) / 2, at), AMBULANCE_COLOUR, MAT.CAR_PAINT],
    [box(wide, band[1] - band[0], 0.053, middle, (band[0] + band[1]) / 2, at), RESCUE_RED, MAT.CAR_PAINT],
    [box(0.4, 0.4, 0.053, middle, 1.69, at), GLASS, MAT.GLASS],
    [box(0.05, 0.16, 0.07, side * 0.075, 0.78, at), HOPPER, MAT.PLASTIC],
  ];
}

/** Where the lettering's sheet has the word and the star, as uv rects [left, low, right, high]. */
const WORD = [0, 0.02, 0.8, 0.98] as const;
const STAR = [0.8, 0, 1, 1] as const;

/** The lettering is drawn from this alpha up. */
const LETTERS_FROM = 0.05;

/** The lettering's sheet: AMBULANCE in red beside a blue star of life, on nothing: the paint of the box shows between. The bare ground is a breath of either's colour, under `LETTERS_FROM`, so an edge blends into that and not into black. */
function ambulanceLettering(): THREE.MeshStandardMaterial {
  const map = canvasTexture(1280, 256, (ctx) => {
    ctx.fillStyle = "rgba(196, 36, 43, 0.02)";
    ctx.fillRect(0, 0, 1024, 256);
    ctx.fillStyle = "rgba(31, 79, 163, 0.02)";
    ctx.fillRect(1024, 0, 256, 256);
    ctx.fillStyle = "#c4242b";
    ctx.textAlign = "center";
    ctx.font = "bold 190px sans-serif";
    ctx.fillText("AMBULANCE", 512, 196, 990);
    ctx.fillStyle = "#1f4fa3";
    ctx.translate(1152, 128);
    // Three bars across each other, and the staff down the middle.
    for (let bar = 0; bar < 3; bar++) {
      ctx.rotate(Math.PI / 3);
      ctx.fillRect(-32, -118, 64, 236);
    }
    ctx.fillStyle = CANVAS_WHITE;
    ctx.fillRect(-5, -92, 10, 184);
    ctx.strokeStyle = CANVAS_WHITE;
    ctx.lineWidth = 9;
    ctx.beginPath();
    for (let y = -70; y <= 74; y += 4) ctx.lineTo(Math.sin((y + 70) / 23) * (24 - (y + 70) / 9), y);
    ctx.stroke();
    ctx.setTransform(1, 0, 0, 1, 0, 0);
  });
  return tagMaterial(new THREE.MeshStandardMaterial({ map, transparent: true, depthWrite: false, alphaTest: LETTERS_FROM, roughness: 0.55, metalness: 0.1 }), MAT.PAINTED_METAL);
}

/** A piece of the lettering, `wide` by `high` m, facing +z at the middle; `mirrored`: as it reads right in a mirror. */
function decal([left, low, right, top]: readonly [number, number, number, number], wide: number, high: number, mirrored = false): THREE.BufferGeometry {
  const plane = new THREE.PlaneGeometry(wide, high).toNonIndexed();
  const uv = plane.getAttribute("uv");
  for (let vertex = 0; vertex < uv.count; vertex++) {
    const across = mirrored ? 1 - uv.getX(vertex) : uv.getX(vertex);
    uv.setXY(vertex, left + across * (right - left), low + uv.getY(vertex) * (top - low));
  }
  return plane;
}

/** The lettering on the box: the star with the word under it on both sides (behind the side door, or in the middle), and the word mirrored over the cab, for who has it behind him. */
function boxLettering(): THREE.BufferGeometry[] {
  const { half, back, front } = AMBULANCE_BOX;
  const sides = [1, -1].flatMap((side) => {
    const turn = (side * Math.PI) / 2;
    const out = side * (half + PROUD);
    const [middle, wide] = side > 0 ? [(back + front) / 2, 1.5] : [-1.9, 1.16];
    return [decal(WORD, wide, wide / 5.4).rotateY(turn).translate(out, 1.27, middle), decal(STAR, 0.58, 0.58).rotateY(turn).translate(out, 1.71, middle)];
  });
  return [...sides, decal(WORD, 1.5, 0.27, true).translate(0, 1.87, front + PROUD)];
}

/** Its half of the word on back door `side`, under its window. */
function doorLettering(side: number): THREE.BufferGeometry {
  const [left, low, right, top] = WORD;
  const half = (left + right) / 2;
  const { back } = AMBULANCE_BOX;
  return decal(side > 0 ? [left, low, half, top] : [half, low, right, top], 0.56, 0.21).rotateY(Math.PI).translate(side * 0.284, 1.3, back - 0.062);
}

/** The back doors swing this far (rad) at this rate (rad/s). */
const DOORS_OPEN = 1.95;
const DOORS_RATE = 2.6;

/** Something that moves on a body: the vertices `from` up to `to` of its mesh turn about the hinge of the back door on side `side`. */
type Leaf = { side: number; from: number; to: number };

/** What bends with the bed's cage: its own shape, and the shape the cage bends, which its doors move in. */
type Bends = { geometry: THREE.BufferGeometry; shut: Float32Array; rest: Float32Array; leaves: readonly Leaf[] };

const bendsOf = (geometry: THREE.BufferGeometry, leaves: readonly Leaf[]): Bends => {
  const shut = Float32Array.from(geometry.getAttribute("position").array);
  return { geometry, shut, rest: Float32Array.from(shut), leaves };
};

/** Stands the doors of `part` `angle` rad open in the shape that is bent. */
function turnLeaves({ shut, rest, leaves }: Bends, angle: number): void {
  const cos = Math.cos(angle);
  for (let at = 0; at < leaves.length; at++) {
    const { side, from, to } = leaves[at]!;
    const sin = side * Math.sin(angle);
    const hingeX = side * AMBULANCE_BOX.hinge;
    for (let vertex = 3 * from; vertex < 3 * to; vertex += 3) {
      const x = shut[vertex]! - hingeX;
      const z = shut[vertex + 2]! - AMBULANCE_BOX.back;
      rest[vertex] = hingeX + x * cos - z * sin;
      rest[vertex + 2] = AMBULANCE_BOX.back + x * sin + z * cos;
    }
  }
}

/** The box and then its two doors as one geometry, and which vertices each door has. */
function withDoors(body: THREE.BufferGeometry, left: THREE.BufferGeometry, right: THREE.BufferGeometry): { geometry: THREE.BufferGeometry; leaves: Leaf[] } {
  const first = body.getAttribute("position").count;
  const second = first + left.getAttribute("position").count;
  const geometry = mergeGeometries([body, left, right])!;
  return { geometry, leaves: [{ side: 1, from: first, to: second }, { side: -1, from: second, to: geometry.getAttribute("position").count }] };
}

/** The painted panels of `body` (`MAT.CAR_PAINT`) and the rest of it, each a geometry over the vertices of the one, so what bends or opens is written once. */
function halvesOf(body: THREE.BufferGeometry): { panels: THREE.BufferGeometry; trim: THREE.BufferGeometry } {
  const id = body.getAttribute(MATERIAL_ATTRIBUTE);
  const [panels, trim]: [number[], number[]] = [[], []];
  for (let vertex = 0; vertex < id.count; vertex += 3) (id.getX(vertex) === MAT.CAR_PAINT ? panels : trim).push(vertex, vertex + 1, vertex + 2);
  body.computeBoundingSphere();
  const over = (index: number[]): THREE.BufferGeometry => {
    const half = new THREE.BufferGeometry().setIndex(index);
    for (const [name, attribute] of Object.entries(body.attributes)) half.setAttribute(name, attribute);
    half.boundingSphere = body.boundingSphere;
    return half;
  };
  return { panels: over(panels), trim: over(trim) };
}

/** The name on the doors of the tow truck, the street sweeper and the ice cream truck: a plate this big (m), this far out from the car's middle, before the door's curve. */
const NAME_PLATE = { wide: 0.78, high: 0.26, out: 0.775, y: 0.8, z: 0.1 } as const;

function namePlate(ground: string, name: string, trade: string): THREE.MeshStandardMaterial {
  const map = canvasTexture(384, 128, (ctx) => {
    ctx.fillStyle = ground;
    ctx.fillRect(0, 0, 384, 128);
    ctx.fillStyle = CANVAS_WHITE;
    ctx.textAlign = "center";
    ctx.font = "bold 52px sans-serif";
    ctx.fillText(name, 192, 54, 360);
    ctx.font = "bold 34px sans-serif";
    ctx.fillText(trade, 192, 104, 360);
  });
  return tagMaterial(new THREE.MeshStandardMaterial({ map, roughness: 0.55, metalness: 0.1 }), MAT.PAINTED_METAL);
}

/** The tow truck's two lamps on its rack: left and right in turn, this many times a second. */
const FLASHES_PER_S = 1.6;

/** The auto body garage's roller door, one leaf that goes up into the wall over it. */
export class RollerDoor {
  readonly mesh: THREE.Mesh<THREE.BufferGeometry, THREE.MeshStandardMaterial>;

  constructor() {
    const { width, height } = GARAGE_DOOR;
    const slats = Math.round(height / SLAT_TALL);
    const pieces: Piece[] = [[box(width, height, 0.03, 0, -height / 2, 0), DOOR_STEEL, MAT.PAINTED_METAL]];
    for (let slat = 0; slat < slats; slat++) pieces.push([box(width, 0.1, 0.06, 0, -((slat + 0.5) * height) / slats, 0), slat === slats - 1 ? HOPPER : DOOR_STEEL, MAT.PAINTED_METAL]);
    this.mesh = new THREE.Mesh(painted(pieces), tagMaterial(new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.6, metalness: 0.2 }), MAT.PAINTED_METAL));
    this.mesh.name = "garage-roller";
    this.mesh.position.set(GARAGE_DOOR.x, height, GARAGE_DOOR.z + DOOR_IN);
    this.mesh.castShadow = true;
    this.mesh.receiveShadow = true;
  }

  /** `open` from 0, down, to 1: the leaf rolled up to a last hand's width. */
  update(open: number): void {
    this.mesh.scale.y = 1 - 0.95 * open;
  }

  dispose(): void {
    this.mesh.removeFromParent();
    this.mesh.geometry.dispose();
    this.mesh.material.dispose();
  }
}

const shownToCamera = (part: THREE.Object3D): void => part.layers.enable(0);

type Shelled = Pick<DeformableCar, "group" | "crashed" | "deform"> & Partial<Pick<DeformableCar, "sirenLamps" | "litSiren" | "paintRoughness" | "hungBody" | "cage">>;

/** The body drawn of `pieces` as what stands on it and walks into it meets it; made before `painted` takes them apart. */
type Solid = { solids: Int32Array[]; top: number; reach: number };

/** `movingFrom`: from there on the pieces are doors. */
function solidOf(pieces: readonly Piece[], movingFrom?: number): Solid {
  const bounds = new THREE.Box3();
  for (const [geometry] of pieces) bounds.union(new THREE.Box3().setFromBufferAttribute(geometry.getAttribute("position") as THREE.BufferAttribute));
  const { min, max } = bounds;
  return { solids: solidsOf(pieces, movingFrom), top: max.y, reach: hypot3(Math.max(-min.x, max.x), max.y, Math.max(-min.z, max.z)) };
}

const NO_CAR = -1;
/** A flashing light's glow: this many times its color. */
const FLASH_GAIN = 3;
/** The vertices of a lens, which is a box. */
const LENS_VERTICES = 36;
/** The doors swing on by no more than this (s) in a frame, however far the clock went. */
const SWING_STEP = 0.1;

/** The bodies that make a pickup the bus, another the rubbish truck, the street sweeper, the ice cream truck or the tow truck, by their place in `ServiceCars.carOf`, and last the ambulance: two meshes each, the panels in the cars' own paint and the trim, hung on the car it is now, bent with the bed's cage once the car is crashed. */
export class ServiceShells {
  /** The bodies on no car wait here, hidden. In the scene from the start, so its warm-up builds their shaders: WebGPU built them in the frame of the first bus, 160 ms. */
  readonly waiting = new THREE.Group();
  private readonly material = tagMaterial(new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.55, metalness: 0.1 }), MAT.PAINTED_METAL);
  /** By service, the painted panels; the trim hangs on them. */
  private readonly shells: readonly THREE.Mesh<THREE.BufferGeometry, THREE.MeshPhysicalMaterial>[];
  /** By service, what bends with its car: the body, and the ambulance's lettering and lit lamps. */
  private readonly bends: readonly Bends[][];
  private readonly bent: boolean[] = [];
  /** By service, what is solid of its body, the car that has it on, and the cage its solids last bent with. */
  private readonly hung: readonly (HungBody & { version: number })[];
  private readonly wornBy: (Shelled | null)[] = [];
  private readonly bentTo: number[] = [];
  private readonly lampGlow = tagMaterial(new THREE.MeshStandardMaterial({ color: BEACON, emissive: BEACON, emissiveIntensity: 2 }), MAT.PLASTIC);
  private readonly lamps: readonly THREE.Mesh[];
  private readonly beacon: THREE.Mesh;
  /** The ambulance's lamps while they burn, over the dark ones of its body: the red ones and the blue ones, a mesh each, one drawn at a time. */
  private readonly flashes: readonly THREE.Mesh<THREE.BufferGeometry, THREE.MeshStandardMaterial>[];
  /** The car the ambulance's body is on, whose sirens flash its lamps. */
  private flashesOf: Shelled | null = null;
  private readonly sirenLamps: SirenLamps;
  /** How far (rad) the ambulance's back doors stand open, and the clock when they last moved. */
  private doors = 0;
  private swungAt = 0;
  /** The ambulance's lettering, and the left doors' names; none where there is no page to draw them on. */
  private words: THREE.Mesh<THREE.BufferGeometry, THREE.MeshStandardMaterial> | null = null;
  private readonly plates: THREE.Mesh<THREE.PlaneGeometry, THREE.MeshStandardMaterial>[] = [];

  constructor() {
    const rescue = ambulanceBody();
    const doors = [ambulanceDoor(1), ambulanceDoor(-1)] as const;
    const rescueSolid = solidOf([...rescue, ...doors[0], ...doors[1]], rescue.length);
    const ambulance = withDoors(painted(rescue), painted(doors[0]), painted(doors[1]));
    const others = [busBody(), truckBody(), sweeperBody(), iceCreamBody(), towBody(TOW_BLUE), towBody(REPO_PLUM)];
    const solids = [...others.map((pieces) => solidOf(pieces)), rescueSolid];
    const bodies = [...others.map(painted), ambulance.geometry];
    this.hung = bodies.map((body, service) => ({ ...solids[service]!, position: body.getAttribute("position").array, version: 0 }));
    this.shells = bodies.map((body, service) => {
      const { panels, trim } = halvesOf(body);
      const shell = new THREE.Mesh(panels, makePaintMaterial(0xffffff, CAR_STYLES.pickup.paintFinish));
      shell.material.vertexColors = true;
      const rest = new THREE.Mesh(trim, this.material);
      shell.name = SHELL_NAMES[service]!;
      rest.name = `${shell.name}-trim`;
      // One of the two casts: the tow truck's rack and arm, else the box its trim lies on.
      rest.castShadow = service === TOW_SHELL || service === REPO_SHELL;
      shell.castShadow = !rest.castShadow;
      shell.receiveShadow = true;
      rest.receiveShadow = true;
      shell.add(rest);
      this.bent.push(false);
      this.wornBy.push(null);
      this.bentTo.push(-1);
      this.wait(shell);
      return shell;
    });
    this.bends = bodies.map((body, service) => [bendsOf(body, service === AMBULANCE_SHELL ? ambulance.leaves : [])]);
    const ambulanceShell = this.shells[AMBULANCE_SHELL]!;
    const lenses = ambulance.leaves[0]!.from - 2 * FLASHERS.length * LENS_VERTICES;
    const lensOf = (lamp: number, blue: number) => [lenses + (blue * FLASHERS.length + FLASHERS.length - STREET_LAMPS + lamp) * LENS_VERTICES, LENS_VERTICES] as const;
    this.sirenLamps = { mesh: ambulanceShell, lenses: Array.from({ length: 2 * STREET_LAMPS }, (_, lens) => lensOf(lens >> 1, lens % 2)) };
    this.flashes = [RED_FLASH, BLUE_FLASH].map((colour, blue) => {
      const lit = mergeGeometries(flasherLenses(blue === 0 ? 1 : -1, 0.02).map((lens) => lens.toNonIndexed()))!;
      const mesh = new THREE.Mesh(lit, tagMaterial(new THREE.MeshStandardMaterial({ color: colour, emissive: colour, emissiveIntensity: FLASH_GAIN }), MAT.PLASTIC));
      mesh.name = `${ambulanceShell.name}-flash`;
      mesh.visible = false;
      ambulanceShell.add(mesh);
      this.bends[AMBULANCE_SHELL]!.push(bendsOf(lit, []));
      return mesh;
    });
    const lamp = lampDome(0.01);
    this.lamps = [TOW_SHELL, REPO_SHELL].flatMap((shell) =>
      [-0.4, 0.4].map((x) => {
        const mesh = new THREE.Mesh(lamp, this.lampGlow);
        mesh.name = `${SHELL_NAMES[shell]!}-lamp`;
        mesh.position.set(x, 0, -0.68);
        this.shells[shell]!.add(mesh);
        return mesh;
      }),
    );
    this.beacon = new THREE.Mesh(lamp, this.lampGlow);
    this.beacon.name = `${SHELL_NAMES[SWEEPER_SHELL]}-beacon`;
    this.beacon.position.set(0, 0.18, -0.86);
    this.shells[SWEEPER_SHELL]!.add(this.beacon);
    if (typeof document === "undefined") return;
    const lettering = withDoors(mergeGeometries(boxLettering())!, doorLettering(1), doorLettering(-1));
    const words = new THREE.Mesh(lettering.geometry, ambulanceLettering());
    words.name = `${ambulanceShell.name}-lettering`;
    ambulanceShell.add(words);
    this.words = words;
    this.bends[AMBULANCE_SHELL]!.push(bendsOf(lettering.geometry, lettering.leaves));
    this.nameOn(TOW_SHELL, namePlate("#1f4f8f", "MOORE", "AUTO BODY · TOWING"));
    this.nameOn(REPO_SHELL, namePlate("#5b2145", "RITA REPO", "PARK RIGHT OR PAY ME"));
    this.nameOn(SWEEPER_SHELL, namePlate("#2b2f33", "CITY STREETS", "SWEEPER · KEEP BACK"));
    // On the street side of the box too, where there is no hatch.
    const big = this.nameOn(ICE_CREAM_SHELL, namePlate("#d9506a", "ICE CREAM", "CONES · 2 SCOOPS")).clone();
    big.scale.setScalar(1.9);
    big.position.set(HALF_WIDTH + 0.02, 1.6, -1.52);
    big.rotation.y = Math.PI / 2;
    this.shells[ICE_CREAM_SHELL]!.add(big);
  }

  private nameOn(service: number, material: THREE.MeshStandardMaterial): THREE.Mesh {
    const plate = new THREE.Mesh(new THREE.PlaneGeometry(NAME_PLATE.wide, NAME_PLATE.high), material);
    this.plates.push(plate);
    for (const side of [-1, 1]) {
      const name = side < 0 ? plate : plate.clone();
      name.rotation.y = (side * Math.PI) / 2;
      name.position.set(side * NAME_PLATE.out, NAME_PLATE.y, NAME_PLATE.z);
      this.shells[service]!.add(name);
    }
    return plate;
  }

  /** Once a frame: each body on its car (`carOf`, by service), or on none; `seconds` on any clock flash the tow truck's lamps and the sweeper's beacon. `ambulance`: the car that is one, its back doors open while it is `loading`. */
  update(cars: readonly Shelled[], carOf: Int32Array, seconds = 0, ambulance = NO_CAR, loading = false): void {
    const lit = Math.floor(seconds * FLASHES_PER_S * 2) % 2;
    for (let lamp = 0; lamp < this.lamps.length; lamp++) this.lamps[lamp]!.visible = lamp % 2 === lit;
    this.beacon.visible = lit === 0;
    this.swing(seconds, loading);
    this.flash(cars[ambulance] ?? null);
    for (let service = 0; service < this.shells.length; service++) {
      const shell = this.shells[service]!;
      const car = cars[service === AMBULANCE_SHELL ? ambulance : carOf[service]!];
      this.wear(service, car ?? null);
      if (car === undefined) {
        if (shell.parent !== this.waiting) this.wait(shell);
        continue;
      }
      if (shell.parent !== car.group) {
        car.group.add(shell);
        shell.visible = true;
        // The car it was on may have been far off, its small parts off the camera's layer.
        shell.traverse(shownToCamera);
      }
      // Its paint is scuffed as its car's is.
      if (car.paintRoughness !== undefined) shell.material.roughness = car.paintRoughness;
      if (car.crashed) {
        const bends = this.bends[service]!;
        for (let part = 0; part < bends.length; part++) car.deform.skinPanel(bends[part]!.geometry, bends[part]!.rest, "boot", ORIGIN, 0, undefined, true, true);
        this.bent[service] = true;
        // Its solids are built again as the car's own proxy is: when its cage has moved.
        const serial = car.cage?.serial ?? 0;
        if (this.bentTo[service] !== serial) this.hung[service]!.version++;
        this.bentTo[service] = serial;
      } else if (this.bent[service]) this.straighten(service);
    }
  }

  /** Service `service`'s body is solid on `car`, and no more on the one that had it. */
  private wear(service: number, car: Shelled | null): void {
    const was = this.wornBy[service]!;
    if (was === car) return;
    if (was !== null && was.hungBody === this.hung[service]) was.hungBody = null;
    if (car !== null) car.hungBody = this.hung[service]!;
    this.wornBy[service] = car;
  }

  /** The ambulance's lamps burn as its car's siren has them, and are the lamps that siren's light comes from. */
  private flash(car: Shelled | null): void {
    if (car !== this.flashesOf) {
      if (this.flashesOf !== null) this.flashesOf.sirenLamps = null;
      if (car !== null) car.sirenLamps = this.sirenLamps;
      this.flashesOf = car;
    }
    const lit = car?.litSiren ?? 0;
    this.flashes[0]!.visible = lit === 1;
    this.flashes[1]!.visible = lit === 2;
  }

  /** The ambulance's back doors go on to where they are to stand; nothing is done while they do. */
  private swing(seconds: number, open: boolean): void {
    const step = DOORS_RATE * Math.min(SWING_STEP, Math.max(0, seconds - this.swungAt));
    this.swungAt = seconds;
    const to = open ? DOORS_OPEN : 0;
    if (this.doors === to) return;
    this.doors = to > this.doors ? Math.min(to, this.doors + step) : Math.max(to, this.doors - step);
    const bends = this.bends[AMBULANCE_SHELL]!;
    for (let part = 0; part < bends.length; part++) turnLeaves(bends[part]!, this.doors);
    this.hung[AMBULANCE_SHELL]!.version++;
    if (!this.bent[AMBULANCE_SHELL]) this.straighten(AMBULANCE_SHELL);
  }

  private wait(shell: THREE.Mesh): void {
    shell.visible = false;
    this.waiting.add(shell);
  }

  private straighten(service: number): void {
    for (const { geometry, rest } of this.bends[service]!) {
      const position = geometry.getAttribute("position");
      (position.array as Float32Array).set(rest);
      position.needsUpdate = true;
      geometry.computeVertexNormals();
      geometry.computeBoundingSphere();
    }
    this.hung[service]!.version++;
    this.bentTo[service] = -1;
    this.bent[service] = false;
  }

  dispose(): void {
    if (this.flashesOf !== null) this.flashesOf.sirenLamps = null;
    for (let service = 0; service < this.wornBy.length; service++) this.wear(service, null);
    for (const shell of this.shells) {
      shell.removeFromParent();
      shell.geometry.dispose();
      (shell.children[0] as THREE.Mesh).geometry.dispose();
      shell.material.dispose();
    }
    this.lamps[0]!.geometry.dispose();
    this.lampGlow.dispose();
    for (const { geometry, material } of [...this.flashes, ...this.plates, ...(this.words === null ? [] : [this.words])]) {
      geometry.dispose();
      material.map?.dispose();
      material.dispose();
    }
    this.material.dispose();
  }
}
