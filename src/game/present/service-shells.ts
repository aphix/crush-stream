import * as THREE from "three";
import { mergeGeometries } from "three/addons/utils/BufferGeometryUtils.js";
import { MAT, type MaterialId } from "../kernel/material-ids.ts";
import { tagMaterial } from "../vehicle/material-class.ts";
import type { DeformableCar } from "../vehicle/car.ts";
import type { SirenLamps } from "../vehicle/car-core.ts";
import { GARAGE_DOOR } from "../world/openworld/garage-bay.ts";
import { CANVAS_WHITE, canvasTexture } from "./lab-art.ts";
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
const SWEEPER_YELLOW = 0xe0a81c;
const SWEEPER_RIB = 0xb98814;
const BRISTLE = 0x3a3d40;
const TOW_BLUE = 0x1f4f8f;
const STEEL = 0x8b9299;
const DOOR_STEEL = 0x9aa3a8;
/** The leaf hangs this far (m) behind the front's face, of slats this tall (m). */
const DOOR_IN = 0.12;
const SLAT_TALL = 0.155;
const ORIGIN = new THREE.Vector3();
const SHELL_NAMES = ["service-bus", "service-truck", "service-sweeper", "service-tow", "service-ambulance"] as const;
const SWEEPER_SHELL = 2;
const TOW_SHELL = 3;
const AMBULANCE_SHELL = 4;

/** A body `half` m either side of the car's middle with the side outline `points` (z forward, y up). */
function hull(points: readonly (readonly [number, number])[], colour: number, material: MaterialId, half = HALF_WIDTH): Piece {
  const outline = new THREE.Shape(points.map(([z, y]) => new THREE.Vector2(z, y)));
  const geometry = new THREE.ExtrudeGeometry(outline, { depth: 2 * half, bevelEnabled: false });
  return [geometry.rotateY(-Math.PI / 2).translate(half, 0, 0), colour, material];
}

/** A plate standing a finger proud of both sides, from z0 to z1 and y0 to y1. */
function bothSides(z0: number, z1: number, y0: number, y1: number, colour: number, material: MaterialId, half = HALF_WIDTH): Piece {
  return [box(2 * half + 0.03, y1 - y0, z1 - z0, 0, (y0 + y1) / 2, (z0 + z1) / 2), colour, material];
}

/** A city shuttle: a passenger body over the bed that reaches out over the cab, its door on the kerb side (-x), a lit board at its brow. */
function busBody(): Piece[] {
  return [
    hull([[-0.62, 0.8], [-0.62, 1.74], [0.38, 1.74], [0.05, 2.42], [-2.3, 2.42], [-2.34, 0.8]], BUS_WHITE, MAT.PAINTED_METAL),
    bothSides(-2.3, -0.64, 1.08, 1.2, BUS_BLUE, MAT.PAINTED_METAL),
    bothSides(-2.18, -1.76, 1.38, 2.05, GLASS, MAT.GLASS),
    bothSides(-1.68, -1.26, 1.38, 2.05, GLASS, MAT.GLASS),
    [box(0.04, 0.67, 0.42, HALF_WIDTH, 1.715, -0.93), GLASS, MAT.GLASS],
    [box(0.05, 1.22, 0.5, -HALF_WIDTH, 1.47, -0.93), GLASS, MAT.GLASS],
    [box(0.06, 1.22, 0.03, -HALF_WIDTH, 1.47, -0.93), BUS_WHITE, MAT.PAINTED_METAL],
    [box(1.2, 0.24, 0.04, 0, 0, 0).rotateX(-0.44).translate(0, 2.08, 0.225), GLASS, MAT.GLASS],
    [box(0.96, 0.11, 0.05, 0, 0, 0).rotateX(-0.44).translate(0, 2.08, 0.225), BOARD, MAT.PLASTIC],
    [box(1.3, 0.6, 0.03, 0, 1.74, -2.33), GLASS, MAT.GLASS],
    [box(0.8, 0.13, 0.7, 0, 2.48, -1.5), BUS_WHITE, MAT.PAINTED_METAL],
  ];
}

/** The ribbed tank over the bed of the rubbish truck and of the street sweeper, in their colours. */
function ribbedTank(colour: number, rib: number): Piece[] {
  const ribs = [-0.86, -1.2, -1.54, -1.88].map((z) => bothSides(z - 0.03, z + 0.03, 0.82, 2.12, rib, MAT.PAINTED_METAL));
  return [hull([[-0.62, 0.8], [-0.62, 1.95], [-0.78, 2.15], [-2, 2.15], [-2.45, 1.75], [-2.62, 1.02], [-2.38, 0.6], [-2.16, 0.6], [-2.16, 0.8]], colour, MAT.PAINTED_METAL), ...ribs];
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

/** The street sweeper: the rubbish truck's tank in yellow, shut at the back, a suction mouth low across the nose with a hose up its kerb side, and a round brush before each front wheel. */
function sweeperBody(): Piece[] {
  const brush = (x: number): Piece[] => [
    [cyl(0.36, 0.26, 0.03, 0.17, 14).translate(x, 0, 1.98), BRISTLE, MAT.RUBBER],
    [cyl(0.15, 0.15, 0.17, 0.25, 12).translate(x, 0, 1.98), SWEEPER_RIB, MAT.PAINTED_METAL],
    [box(0.08, 0.16, 0.34, x * 0.8, 0.3, 1.86), STEEL, MAT.PAINTED_METAL],
  ];
  return [
    ...ribbedTank(SWEEPER_YELLOW, SWEEPER_RIB),
    [box(1.3, 0.5, 0.04, 0, 0, 0).rotateX(0.22).translate(0, 1.4, -2.53), SWEEPER_RIB, MAT.PAINTED_METAL],
    [box(1.76, 0.09, 0.05, 0, 0, 0).rotateX(0.22).translate(0, 1.05, -2.62), HAZARD, MAT.PAINTED_METAL],
    [box(1.1, 0.24, 0.3, 0, 0.19, 1.9), SWEEPER_YELLOW, MAT.PAINTED_METAL],
    [box(1, 0.07, 0.26, 0, 0.055, 1.94), HOPPER, MAT.RUBBER],
    ...brush(-0.72),
    ...brush(0.72),
    [cyl(0.08, 0.08, 0.8, 1.9, 10).translate(-0.9, 0, -0.56), HOPPER, MAT.RUBBER],
    [cyl(0.07, 0.08, 2.15, 2.19, 10).translate(0, 0, -0.86), HOPPER, MAT.RUBBER],
  ];
}

/** The garage's tow truck: tool boxes over the bed's sides, a rack behind the cab, a winch, and an arm that reaches back to `TOW_ARM`, its hook hanging from the end. */
function towBody(): Piece[] {
  const arm = (x: number, wide: number, colour: number): Piece => [box(wide, 0.15, 2.06, 0, 0, 0).rotateX(0.408).translate(x, 1.35, -1.825), colour, MAT.PAINTED_METAL];
  return [
    hull([[-0.62, 0.8], [-0.62, 1.06], [-2.2, 1.06], [-2.42, 0.94], [-2.42, 0.8]], TOW_BLUE, MAT.PAINTED_METAL),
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
  ];
}

/**
 * The ambulance's box (m, car frame): half its width, its back face and its roof, and its two back doors, each a leaf hinged `hinge` out from the middle, from `low` to `high`. `band` is the red stripe round it all.
 * The proportions are a Type III's (a square box on a van's cab, higher and a little wider than it), as short as the pickup's bed under it.
 */
export const AMBULANCE_BOX = { half: 0.93, back: -2.4, top: 2.48, hinge: 0.7, low: 0.62, high: 2.24, band: [1.16, 1.34] } as const;
const RESCUE_RED = 0xc4242b;
const LENS_RED = 0x7a1418;
const LENS_BLUE = 0x1c2f7a;
const RED_FLASH = 0xff1810;
const BLUE_FLASH = 0x2848ff;
/** Where the box has its flashing lights: over the cab, and over the back doors. A red one on the left and a blue one on the right of each. */
const FLASHERS = [[2.55, 0.02], [2.55, -2.26]] as const;

/** A box ambulance: a square patient box over the bed that reaches out over the cab, its side door on the kerb side (-x), a dark way in at the back behind the two doors. */
function ambulanceBody(): Piece[] {
  const { half, back, top, hinge, low, high, band } = AMBULANCE_BOX;
  const side = (x: number, z0: number, z1: number, y0: number, y1: number, colour: number, material: MaterialId, thick = 0.02): Piece => [box(thick, y1 - y0, z1 - z0, x, (y0 + y1) / 2, (z0 + z1) / 2), colour, material];
  const lights = FLASHERS.flatMap(([y, z]): Piece[] => [
    [box(1.62, 0.05, 0.17, 0, y - 0.055, z), STEEL, MAT.PAINTED_METAL],
    [box(0.5, 0.1, 0.13, 0, y, z), BUS_WHITE, MAT.PLASTIC],
    ...[1, -1].map((x): Piece => [box(0.46, 0.11, 0.14, x * 0.54, y, z), x > 0 ? LENS_RED : LENS_BLUE, MAT.PLASTIC]),
  ]);
  return [
    hull([[-0.62, 0.8], [-0.62, 1.74], [0.3, 1.74], [0.36, 1.84], [0.2, top], [back, top], [back, low - 0.04], [-2.17, low - 0.04], [-2.17, 0.8]], BUS_WHITE, MAT.PAINTED_METAL, half),
    bothSides(back - 0.008, -0.63, band[0], band[1], RESCUE_RED, MAT.PAINTED_METAL, half),
    // The way in, and the step under it.
    [box(2 * hinge, high - low, 0.02, 0, (low + high) / 2, back - 0.004), HOPPER, MAT.RUBBER],
    [box(1.5, 0.06, 0.2, 0, 0.53, back - 0.02), STEEL, MAT.PAINTED_METAL],
    [box(0.1, 0.24, 0.02, 0.82, 0.86, back - 0.004), RESCUE_RED, MAT.PLASTIC],
    [box(0.1, 0.24, 0.02, -0.82, 0.86, back - 0.004), RESCUE_RED, MAT.PLASTIC],
    // The side door: its frame, its window over the stripe, its handle.
    side(-half, -1.27, -0.74, 0.84, 2.1, STEEL, MAT.PAINTED_METAL),
    side(-half, -1.25, -0.76, 0.86, 2.08, BUS_WHITE, MAT.PAINTED_METAL, 0.03),
    side(-half, -1.25, -0.76, band[0], band[1], RESCUE_RED, MAT.PAINTED_METAL, 0.036),
    side(-half, -1.17, -0.84, 1.46, 1.98, GLASS, MAT.GLASS, 0.036),
    side(-half, -1.21, -1.11, 1.06, 1.1, HOPPER, MAT.PLASTIC, 0.06),
    side(half, -1.17, -0.84, 1.46, 1.98, GLASS, MAT.GLASS, 0.03),
    ...lights,
  ];
}

/** Back door `side` (1: the left one, by the car), shut: a leaf with the stripe on it, a window and a handle. */
function ambulanceDoor(side: number): Piece[] {
  const { back, hinge, low, high, band } = AMBULANCE_BOX;
  const at = back - 0.035;
  const middle = (side * hinge) / 2;
  const wide = hinge - 0.008;
  return [
    [box(wide, high - low, 0.035, middle, (low + high) / 2, at), BUS_WHITE, MAT.PAINTED_METAL],
    [box(wide, band[1] - band[0], 0.053, middle, (band[0] + band[1]) / 2, at), RESCUE_RED, MAT.PAINTED_METAL],
    [box(0.42, 0.44, 0.043, middle, 1.88, at), GLASS, MAT.GLASS],
    [box(0.05, 0.2, 0.07, side * 0.075, 1.02, at), HOPPER, MAT.PLASTIC],
  ];
}

/** Where the lettering's sheet has the word and the star, as uv rects [left, low, right, high]. */
const WORD = [0, 0.02, 0.8, 0.98] as const;
const STAR = [0.8, 0, 1, 1] as const;

/** The lettering's sheet: AMBULANCE in red beside a blue star of life, on the box's white. */
function ambulanceLettering(): THREE.MeshStandardMaterial {
  const map = canvasTexture(1280, 256, (ctx) => {
    ctx.fillStyle = "#e9ecef";
    ctx.fillRect(0, 0, 1280, 256);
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
  return tagMaterial(new THREE.MeshStandardMaterial({ map, roughness: 0.55, metalness: 0.1 }), MAT.PAINTED_METAL);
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

/** The lettering on the box: the word and the star on both sides, the word over the back doors, and mirrored over the windshield, for who has it behind him. */
function boxLettering(): THREE.BufferGeometry[] {
  const { half, back, top, high } = AMBULANCE_BOX;
  const sides = [1, -1].flatMap((side) => {
    const turn = (side * Math.PI) / 2;
    const out = side * (half + 0.006);
    return [decal(WORD, 1.36, 0.27).rotateY(turn).translate(out, 2.29, -1.5), decal(STAR, 0.56, 0.56).rotateY(turn).translate(out, 1.72, -1.82)];
  });
  const lean = Math.atan2(0.16, top - 1.84);
  return [...sides, decal(WORD, 1.1, 0.19).rotateY(Math.PI).translate(0, (high + top) / 2, back - 0.006), decal(WORD, 1.6, 0.36, true).rotateX(-lean).translate(0, 2.16, 0.286)];
}

/** The star on back door `side`, under its window. */
const doorLettering = (side: number): THREE.BufferGeometry => decal(STAR, 0.26, 0.26).rotateY(Math.PI).translate((side * AMBULANCE_BOX.hinge) / 2, 1.5, AMBULANCE_BOX.back - 0.062);

/** The back doors swing this far (rad) at this rate (rad/s). */
const DOORS_OPEN = 1.95;
const DOORS_RATE = 2.6;

/** Something that moves on a body: the vertices `from` up to `to` of its mesh turn about the hinge of the back door on side `side`. */
type Leaf = { side: number; from: number; to: number };

/** A mesh that bends with the bed's cage: its own shape, and the shape the cage bends, which its doors move in. */
type Bends = { mesh: THREE.Mesh<THREE.BufferGeometry, THREE.MeshStandardMaterial>; shut: Float32Array; rest: Float32Array; leaves: readonly Leaf[] };

const bendsOf = (mesh: Bends["mesh"], leaves: readonly Leaf[]): Bends => {
  const shut = Float32Array.from(mesh.geometry.getAttribute("position").array);
  return { mesh, shut, rest: Float32Array.from(shut), leaves };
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

/** The name on the doors of the tow truck and of the street sweeper: a plate this big (m), this far out from the car's middle, before the door's curve. */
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

type Shelled = Pick<DeformableCar, "group" | "crashed" | "deform"> & Partial<Pick<DeformableCar, "sirenLamps" | "litSiren">>;

const NO_CAR = -1;
/** A flashing light's glow: this many times its color. */
const FLASH_GAIN = 3;
/** The box lens's vertices: a light's are its foot, its middle, then the red and the blue lens. */
const BOX_VERTICES = 36;
const FLASHER_VERTICES = 4 * BOX_VERTICES;
/** The doors swing on by no more than this (s) in a frame, however far the clock went. */
const SWING_STEP = 0.1;

/** The bodies that make a pickup the bus, another the rubbish truck, the street sweeper or the tow truck, by their place in `ServiceCars.carOf`, and last the ambulance: a mesh each, hung on the car it is now, bent with the bed's cage once the car is crashed. */
export class ServiceShells {
  /** The bodies on no car wait here, hidden. In the scene from the start, so its warm-up builds their shaders: WebGPU built them in the frame of the first bus, 160 ms. */
  readonly waiting = new THREE.Group();
  private readonly material = tagMaterial(new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.55, metalness: 0.1 }), MAT.PAINTED_METAL);
  private readonly shells: readonly THREE.Mesh<THREE.BufferGeometry, THREE.MeshStandardMaterial>[];
  /** By service, what bends with its car: the body, and the ambulance's lettering and lit lamps. */
  private readonly bends: readonly Bends[][];
  private readonly bent: boolean[] = [];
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
  /** The left doors'; none where there is no page to draw a name on. */
  private readonly plates: THREE.Mesh<THREE.PlaneGeometry, THREE.MeshStandardMaterial>[] = [];

  constructor() {
    const ambulance = withDoors(painted(ambulanceBody()), painted(ambulanceDoor(1)), painted(ambulanceDoor(-1)));
    this.shells = [painted(busBody()), painted(truckBody()), painted(sweeperBody()), painted(towBody()), ambulance.geometry].map((geometry, service) => {
      const shell = new THREE.Mesh(geometry, this.material);
      shell.name = SHELL_NAMES[service]!;
      shell.castShadow = true;
      shell.receiveShadow = true;
      this.bent.push(false);
      this.wait(shell);
      return shell;
    });
    this.bends = this.shells.map((mesh, service) => [bendsOf(mesh, service === AMBULANCE_SHELL ? ambulance.leaves : [])]);
    const ambulanceShell = this.shells[AMBULANCE_SHELL]!;
    const lenses = ambulance.leaves[0]!.from - FLASHERS.length * FLASHER_VERTICES;
    this.sirenLamps = { mesh: ambulanceShell, lenses: FLASHERS.flatMap((_, light) => [2, 3].map((part) => [lenses + light * FLASHER_VERTICES + part * BOX_VERTICES, BOX_VERTICES] as const)) };
    this.flashes = [RED_FLASH, BLUE_FLASH].map((colour, blue) => {
      const lit = mergeGeometries(FLASHERS.map(([y, z]) => box(0.48, 0.13, 0.16, blue === 0 ? 0.54 : -0.54, y, z).toNonIndexed()))!;
      const mesh = new THREE.Mesh(lit, tagMaterial(new THREE.MeshStandardMaterial({ color: colour, emissive: colour, emissiveIntensity: FLASH_GAIN }), MAT.PLASTIC));
      mesh.visible = false;
      ambulanceShell.add(mesh);
      this.bends[AMBULANCE_SHELL]!.push(bendsOf(mesh, []));
      return mesh;
    });
    const lamp = cyl(0.065, 0.075, 2.01, 2.13, 10);
    this.lamps = [-0.4, 0.4].map((x) => {
      const mesh = new THREE.Mesh(lamp, this.lampGlow);
      mesh.position.set(x, 0, -0.68);
      this.shells[TOW_SHELL]!.add(mesh);
      return mesh;
    });
    this.beacon = new THREE.Mesh(lamp, this.lampGlow);
    this.beacon.position.set(0, 0.18, -0.86);
    this.shells[SWEEPER_SHELL]!.add(this.beacon);
    if (typeof document === "undefined") return;
    const lettering = withDoors(mergeGeometries(boxLettering())!, doorLettering(1), doorLettering(-1));
    const words = new THREE.Mesh(lettering.geometry, ambulanceLettering());
    words.name = "service-ambulance-lettering";
    ambulanceShell.add(words);
    this.bends[AMBULANCE_SHELL]!.push(bendsOf(words, lettering.leaves));
    this.nameOn(TOW_SHELL, namePlate("#1f4f8f", "MOORE", "AUTO BODY · TOWING"));
    this.nameOn(SWEEPER_SHELL, namePlate("#2b2f33", "CITY STREETS", "SWEEPER · KEEP BACK"));
  }

  private nameOn(service: number, material: THREE.MeshStandardMaterial): void {
    const plate = new THREE.Mesh(new THREE.PlaneGeometry(NAME_PLATE.wide, NAME_PLATE.high), material);
    this.plates.push(plate);
    for (const side of [-1, 1]) {
      const name = side < 0 ? plate : plate.clone();
      name.rotation.y = (side * Math.PI) / 2;
      name.position.set(side * NAME_PLATE.out, NAME_PLATE.y, NAME_PLATE.z);
      this.shells[service]!.add(name);
    }
  }

  /** Once a frame: each body on its car (`carOf`, by service), or on none; `seconds` on any clock flash the tow truck's lamps and the sweeper's beacon. `ambulance`: the car that is one, its back doors open while it is `loading`. */
  update(cars: readonly Shelled[], carOf: Int32Array, seconds = 0, ambulance = NO_CAR, loading = false): void {
    const lit = Math.floor(seconds * FLASHES_PER_S * 2) % 2;
    for (let lamp = 0; lamp < this.lamps.length; lamp++) this.lamps[lamp]!.visible = lamp === lit;
    this.beacon.visible = lit === 0;
    this.swing(seconds, loading);
    this.flash(cars[ambulance] ?? null);
    for (let service = 0; service < this.shells.length; service++) {
      const shell = this.shells[service]!;
      const car = cars[service === AMBULANCE_SHELL ? ambulance : carOf[service]!];
      if (car === undefined) {
        if (shell.parent !== this.waiting) this.wait(shell);
        continue;
      }
      if (shell.parent !== car.group) {
        car.group.add(shell);
        shell.visible = true;
      }
      if (car.crashed) {
        const bends = this.bends[service]!;
        for (let part = 0; part < bends.length; part++) car.deform.skinPanel(bends[part]!.mesh.geometry, bends[part]!.rest, "boot", ORIGIN, 0, undefined, true, true);
        this.bent[service] = true;
      } else if (this.bent[service]) this.straighten(service);
    }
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
    if (!this.bent[AMBULANCE_SHELL]) this.straighten(AMBULANCE_SHELL);
  }

  private wait(shell: THREE.Mesh): void {
    shell.visible = false;
    this.waiting.add(shell);
  }

  private straighten(service: number): void {
    for (const { mesh, rest } of this.bends[service]!) {
      const position = mesh.geometry.getAttribute("position");
      (position.array as Float32Array).set(rest);
      position.needsUpdate = true;
      mesh.geometry.computeVertexNormals();
      mesh.geometry.computeBoundingSphere();
    }
    this.bent[service] = false;
  }

  dispose(): void {
    if (this.flashesOf !== null) this.flashesOf.sirenLamps = null;
    for (const [service, shell] of this.shells.entries()) {
      shell.removeFromParent();
      for (const { mesh } of this.bends[service]!) {
        mesh.geometry.dispose();
        if (mesh === shell) continue;
        mesh.material.map?.dispose();
        mesh.material.dispose();
      }
    }
    this.lamps[0]!.geometry.dispose();
    this.lampGlow.dispose();
    for (const { geometry, material } of this.plates) {
      geometry.dispose();
      material.map?.dispose();
      material.dispose();
    }
    this.material.dispose();
  }
}
