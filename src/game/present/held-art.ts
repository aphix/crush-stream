import * as THREE from "three";
import { MAT } from "../kernel/material-ids.ts";
import { tagMaterial } from "../vehicle/material-class.ts";
import { PREFAB } from "../world/constants.ts";
import type { CrowdPoses } from "../ai/civilians/crowd-poses.ts";
import { HELD, HELD_COUNT, isWeapon } from "../world/openworld/held-items.ts";
import { STREET_KIT } from "../world/street-kit.ts";
import { bagel, burger, fork, fries, groceries, hotDog, meal, PAPER, plate, sandwich, slice, wrapper } from "./food-art.ts";
import { box, cyl, painted, type Piece } from "./prefab-pieces.ts";
import { streetKitPieces } from "./prefabs-street.ts";
import { gunModel } from "./weapon-models.ts";

const ROUND = 12;
/** A 12 oz takeaway cup (m): its height, its radius at the rim and at the foot; the card sleeve's height round its middle and how far it stands off; the lid's thickness and how far it stands out. */
const CUP = { height: 0.11, rim: 0.042, foot: 0.03, sleeve: 0.045, sleeveProud: 0.0015, lid: 0.012, lidProud: 0.002 } as const;
const CARD = 0x9a6b3f;
const LID = 0x1c1a18;
const ALUMINIUM = 0xc4c8cc;
const SODA_RED = 0xb3202a;
const GLASS_GREEN = 0x1f4a2c;
const LABEL = 0xe6dcc0;
const CAP = 0xc9a23a;
/** The beer at the foot of a pint, and nearer the light. */
const BEER_DEEP = 0xb8741e;
const BEER = 0xdc9b34;
const FOAM = 0xf4ecd8;
/** What is seen of clear glass: its edges, where it catches the light. */
const CLEAR = 0xdfe8ea;
const COSMOPOLITAN = 0xe25a80;
const WHISKEY = 0xb5631a;
const ICE = 0xe9f3f6;
const LIME = 0x8cc04a;
const TEQUILA = 0xe3b95c;
const BOX_PRINT = 0xc23a2e;
/** A light case, so a phone in a hand is seen from a passing car. */
const PHONE_BODY = 0xdfe3e8;
const PHONE_SCREEN = 0x223a55;
const LIT_SCREEN = 0xd6e6ff;
const SHAFT = 0xb98a4e;
const BRISTLES = 0xc7a548;
const BAG = 0x15161a;

function cup(): Piece[] {
  const radiusAt = (up: number): number => CUP.foot + (CUP.rim - CUP.foot) * (up / CUP.height + 0.5);
  const top = CUP.height / 2;
  const half = CUP.sleeve / 2;
  return [
    [cyl(CUP.rim, CUP.foot, -top, top, ROUND), PAPER, MAT.CARDBOARD],
    [cyl(radiusAt(half) + CUP.sleeveProud, radiusAt(-half) + CUP.sleeveProud, -half, half, ROUND), CARD, MAT.CARDBOARD],
    [cyl(CUP.rim + CUP.lidProud, CUP.rim + CUP.lidProud, top, top + CUP.lid, ROUND), LID, MAT.PLASTIC],
  ];
}

/** A 330 ml can. */
function can(): Piece[] {
  return [
    [cyl(0.033, 0.033, -0.05, 0.05, ROUND), SODA_RED, MAT.ENGINE_ALUMINIUM],
    [cyl(0.0332, 0.0332, -0.012, 0.012, ROUND), PAPER, MAT.ENGINE_ALUMINIUM],
    [cyl(0.027, 0.033, 0.05, 0.058, ROUND), ALUMINIUM, MAT.ENGINE_ALUMINIUM],
    [cyl(0.033, 0.026, -0.058, -0.05, ROUND), ALUMINIUM, MAT.ENGINE_ALUMINIUM],
  ];
}

/** A beer bottle, held round its label. */
function bottle(): Piece[] {
  return [
    [cyl(0.03, 0.03, -0.065, 0.065, ROUND), GLASS_GREEN, MAT.GLASS],
    [cyl(0.0305, 0.0305, -0.035, 0.035, ROUND), LABEL, MAT.CARDBOARD],
    [cyl(0.014, 0.03, 0.065, 0.1, ROUND), GLASS_GREEN, MAT.GLASS],
    [cyl(0.013, 0.014, 0.1, 0.155, ROUND), GLASS_GREEN, MAT.GLASS],
    [cyl(0.0145, 0.0145, 0.152, 0.163, ROUND), CAP, MAT.BRASS_PLATE],
  ];
}

/** The empty upper part of a glass, from radius `low` at `y0` to `high` at `y1`: its rim and four lines of light down its side, and nothing between them, so it is seen through and costs no blending. */
function clearWall(low: number, high: number, y0: number, y1: number): Piece[] {
  const lean = Math.atan2(high - low, y1 - y0);
  const pieces: Piece[] = [[cyl(high + 0.0006, high, y1 - 0.004, y1, ROUND, true), CLEAR, MAT.GLASS]];
  for (let side = 0; side < 4; side++) {
    const line = box(0.0015, y1 - y0, 0.005, 0, 0, 0).rotateZ(-lean).translate((low + high) / 2, (y0 + y1) / 2, 0);
    pieces.push([line.rotateY(((side + 0.5) * Math.PI) / 2), CLEAR, MAT.GLASS]);
  }
  return pieces;
}

/** A pint: a thick clear foot, the beer, its head, and the clear glass over it. */
function glass(): Piece[] {
  return [
    [cyl(0.032, 0.03, -0.07, -0.058, ROUND), CLEAR, MAT.GLASS],
    [cyl(0.036, 0.032, -0.058, -0.004, ROUND, true), BEER_DEEP, MAT.GLASS],
    [cyl(0.0395, 0.036, -0.004, 0.044, ROUND, true), BEER, MAT.GLASS],
    [cyl(0.041, 0.0395, 0.044, 0.058, ROUND), FOAM, MAT.GENERIC],
    ...clearWall(0.041, 0.0425, 0.058, 0.076),
  ];
}

/** A cocktail glass: the hand has its stem, the bowl stands over the fist, a wheel of lime on its rim. */
function cocktail(): Piece[] {
  return [
    [cyl(0.0165, 0.034, -0.078, -0.067, ROUND), CLEAR, MAT.GLASS],
    [cyl(0.0165, 0.0165, -0.067, 0.064, 8, true), CLEAR, MAT.GLASS],
    [cyl(0.046, 0.0165, 0.064, 0.094, ROUND), COSMOPOLITAN, MAT.GLASS],
    ...clearWall(0.046, 0.053, 0.094, 0.104),
    [cyl(0.016, 0.016, -0.0025, 0.0025, 8).rotateX(Math.PI / 2).translate(0.045, 0.109, 0), LIME, MAT.GENERIC],
  ];
}

/** A tumbler of whiskey over ice: a thick clear foot, two fingers of it, and mostly clear glass. */
function tumbler(): Piece[] {
  return [
    [cyl(0.038, 0.037, -0.044, -0.034, ROUND), CLEAR, MAT.GLASS],
    [cyl(0.039, 0.038, -0.034, 0, ROUND), WHISKEY, MAT.GLASS],
    [box(0.026, 0.026, 0.026, 0, 0, 0).rotateY(0.5).rotateZ(0.35).translate(0.006, 0.004, -0.004), ICE, MAT.GLASS],
    ...clearWall(0.039, 0.04, 0, 0.046),
  ];
}

/** A shot of tequila, a fifth larger than a real one to be seen. */
function shot(): Piece[] {
  return [
    [cyl(0.023, 0.021, -0.037, -0.026, ROUND), CLEAR, MAT.GLASS],
    [cyl(0.0265, 0.023, -0.026, 0.022, ROUND), TEQUILA, MAT.GLASS],
    ...clearWall(0.0265, 0.0285, 0.022, 0.037),
  ];
}

/** A large paper cup of soda: red with a white band, a clear lid and a straw. */
function soda(): Piece[] {
  return [
    [cyl(0.0425, 0.036, -0.075, 0.06, ROUND), SODA_RED, MAT.CARDBOARD],
    [cyl(0.0412, 0.0402, -0.008, 0.024, ROUND, true), PAPER, MAT.CARDBOARD],
    [cyl(0.041, 0.0445, 0.06, 0.07, ROUND), PAPER, MAT.PLASTIC],
    [cyl(0.004, 0.004, 0, 0.055, 6).rotateX(-0.35).translate(0, 0.066, -0.004), SODA_RED, MAT.PLASTIC],
  ];
}

/** A card tub of noodles: narrower at its foot, a printed band round it, its lid on. */
function takeaway(): Piece[] {
  return [
    [cyl(0.049, 0.039, -0.05, 0.045, ROUND), PAPER, MAT.CARDBOARD],
    [cyl(0.0462, 0.0432, -0.016, 0.012, ROUND), BOX_PRINT, MAT.CARDBOARD],
    [cyl(0.051, 0.051, 0.045, 0.053, ROUND), PAPER, MAT.CARDBOARD],
  ];
}

/** Its back to the palm, its screen away from it; a fifth larger than a real one, for the same reason. */
function phone(screen: number): Piece[] {
  return [
    [box(0.086, 0.18, 0.01, 0, 0, 0), PHONE_BODY, MAT.PLASTIC],
    [box(0.076, 0.164, 0.001, 0, 0, 0.0055), screen, MAT.CABIN_SCREEN],
  ];
}

/** Held two thirds up its shaft. */
function broom(): Piece[] {
  return [
    [cyl(0.0165, 0.0165, -0.85, 0.5, 8), SHAFT, MAT.TOOL_WOOD],
    [box(0.34, 0.035, 0.055, 0, -0.865, 0), SHAFT, MAT.TOOL_WOOD],
    [box(0.33, 0.1, 0.05, 0, -0.93, 0), BRISTLES, MAT.TOOL_PLASTIC],
  ];
}

/** A tied rubbish bag, held by the loop of its ties: a bar through the fist, and what comes down from it on each side of the hand. */
function litterBag(): Piece[] {
  const sack = new THREE.IcosahedronGeometry(1, 1).scale(0.17, 0.21, 0.17).translate(0, -0.33, 0);
  return [
    [sack, BAG, MAT.PLASTIC],
    [cyl(0.02, 0.07, -0.17, -0.1, 8), BAG, MAT.PLASTIC],
    [cyl(0.0165, 0.0165, -0.075, 0.075, 8).rotateX(Math.PI / 2), BAG, MAT.PLASTIC],
    [box(0.02, 0.13, 0.008, 0, -0.05, 0.075), BAG, MAT.PLASTIC],
    [box(0.02, 0.13, 0.008, 0, -0.05, -0.075), BAG, MAT.PLASTIC],
    [box(0.02, 0.012, 0.158, 0, -0.11, 0), BAG, MAT.PLASTIC],
  ];
}

/** A street kit piece about its middle, as two hands have it. */
const kit = (id: "litterBin" | "newsBox"): THREE.BufferGeometry => painted(streetKitPieces(PREFAB[id])).translate(0, -STREET_KIT[id][1] / 2, 0);

/** What stands on a table and is in nobody's hand, coded on from what is: a plate, and the food on it. */
const TABLEWARE = { plate: HELD_COUNT, meal: HELD_COUNT + 1 } as const;
const SHAPE_COUNT = HELD_COUNT + Object.keys(TABLEWARE).length;

/** Each thing's shape, its origin where the hand has it (`HeldItem.grip`) and its own up along +y; a weapon's in the frame `gunModel` says. */
const SHAPES = new Map<number, () => THREE.BufferGeometry>([
  [HELD.pistol, () => gunModel("pistol").geometry],
  [HELD.shotgun, () => gunModel("shotgun").geometry],
  [HELD.rifle, () => gunModel("rifle").geometry],
  [HELD.hook, () => gunModel("hook").geometry],
  [HELD.cup, () => painted(cup())],
  [HELD.can, () => painted(can())],
  [HELD.bottle, () => painted(bottle())],
  [HELD.glass, () => painted(glass())],
  [HELD.takeaway, () => painted(takeaway())],
  [HELD.phone, () => painted(phone(PHONE_SCREEN))],
  [HELD.screen, () => painted(phone(LIT_SCREEN))],
  [HELD.broom, () => painted(broom())],
  [HELD.litterBag, () => painted(litterBag())],
  [HELD.litterBin, () => kit("litterBin")],
  [HELD.newsBox, () => kit("newsBox")],
  [HELD.cocktail, () => painted(cocktail())],
  [HELD.tumbler, () => painted(tumbler())],
  [HELD.shot, () => painted(shot())],
  [HELD.soda, () => painted(soda())],
  [HELD.slice, () => painted(slice())],
  [HELD.sandwich, () => painted(sandwich())],
  [HELD.burger, () => painted(burger())],
  [HELD.fries, () => painted(fries())],
  [HELD.hotDog, () => painted(hotDog())],
  [HELD.bagel, () => painted(bagel())],
  [HELD.groceries, () => painted(groceries())],
  [HELD.wrapper, () => painted(wrapper())],
  [HELD.fork, () => painted(fork())],
  [TABLEWARE.plate, () => painted(plate())],
  [TABLEWARE.meal, () => painted(meal())],
]);

const made = new Map<number, THREE.BufferGeometry>();

/** The shape of thing `id` (`HELD`), in a hand or lying about: made on first use and shared by all who draw it. */
export function heldGeometry(id: number): THREE.BufferGeometry {
  let geometry = made.get(id);
  if (geometry === undefined) {
    const shape = SHAPES.get(id);
    if (shape === undefined) throw new Error(`thing ${id} has no shape`);
    geometry = shape();
    geometry.computeBoundingBox();
    made.set(id, geometry);
  }
  return geometry;
}

/** What every held thing is drawn in: a colour and a material class per vertex. */
function heldMaterial(): THREE.MeshStandardMaterial {
  return tagMaterial(new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.6, metalness: 0 }), MAT.GENERIC);
}

/** Things, and lit screens, drawn at once. shortcut: the ones past it are not drawn, raise it when a crowd holds more in view. */
const MOST_THINGS = 384;
const MOST_SCREENS = 96;

/** The drink somebody at table is not holding stands this far (m) to the side of the other hand and past the middle of the plate; a plate's face is this far over the table; the last of a meal is this share of a whole one across. */
const BESIDE = 0.2;
const BEYOND = 0.03;
const PLATE_FACE = 0.014;
const LAST_OF_MEAL = 0.4;

const _at = new THREE.Vector3();
const _turn = new THREE.Quaternion();
const _size = new THREE.Vector3();
const _matrix = new THREE.Matrix4();

/** No ray meets a held thing: the hook's sight line, a shot and a look pass it. */
const passed = (): void => {};

/** Everything small that hands hold, that stands on a table before somebody who eats and that lies where hands let go of it, but for the guns (`HandGuns`): one batch of all the shapes (a draw a thing where the browser lacks `WEBGL_multi_draw`) and one mesh of lit screens, filled anew each frame (`begin`, `add`, `end`). */
export class HeldArt {
  readonly group = new THREE.Group();
  private readonly things: THREE.BatchedMesh;
  /** A lit screen is as bright at night as by day. */
  private readonly screens: THREE.InstancedMesh;
  /** Per shape, its number in the batch. */
  private readonly shapes = new Int32Array(SHAPE_COUNT).fill(-1);
  /** What each instance of the batch was last given to draw; how many this frame has, and the last one had. */
  private readonly ids = new Uint8Array(MOST_THINGS);
  private used = 0;
  private shown = 0;

  constructor() {
    const batched = [...SHAPES.keys()].filter((id) => !isWeapon(id) && id !== HELD.screen);
    const vertices = batched.reduce((sum, id) => sum + heldGeometry(id).getAttribute("position").count, 0);
    this.things = new THREE.BatchedMesh(MOST_THINGS, vertices, 0, heldMaterial());
    this.things.sortObjects = false;
    this.things.perObjectFrustumCulled = false;
    for (const id of batched) this.shapes[id] = this.things.addGeometry(heldGeometry(id));
    this.ids.fill(HELD.cup);
    for (let at = 0; at < MOST_THINGS; at++) this.things.setVisibleAt(this.things.addInstance(this.shapes[HELD.cup]!), false);
    this.screens = new THREE.InstancedMesh(heldGeometry(HELD.screen), new THREE.MeshBasicMaterial({ vertexColors: true, toneMapped: false }), MOST_SCREENS);
    this.screens.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    this.screens.count = 0;
    for (const mesh of [this.things, this.screens]) {
      mesh.frustumCulled = false;
      mesh.castShadow = true;
      mesh.raycast = passed;
      this.group.add(mesh);
    }
  }

  begin(): void {
    this.used = 0;
    this.screens.count = 0;
  }

  /** One more thing `id`, standing as `matrix` says. */
  add(id: number, matrix: THREE.Matrix4): void {
    if (id === HELD.screen) {
      if (this.screens.count < MOST_SCREENS) this.screens.setMatrixAt(this.screens.count++, matrix);
      return;
    }
    const at = this.used;
    if (at === MOST_THINGS) return;
    this.used = at + 1;
    this.things.setMatrixAt(at, matrix);
    if (this.ids[at] !== id) {
      this.things.setGeometryIdAt(at, this.shapes[id]!);
      this.ids[at] = id;
    }
    if (at >= this.shown) this.things.setVisibleAt(at, true);
  }

  /** What stands on the table before whoever sits in row `row` of `poses` (`atTable`): the plate, what is not eaten of it, and the drink that is not in the hand. */
  setTable(poses: CrowdPoses, row: number): void {
    const top = poses.tableTop[row]!;
    const left = poses.left[row]!;
    const beside = poses.beside[row]!;
    if (poses.plate[row] === 1) {
      this.stand(TABLEWARE.plate, poses, row, 0, 0, top, 1);
      if (left > 0) this.stand(TABLEWARE.meal, poses, row, 0, 0, top + PLATE_FACE, LAST_OF_MEAL + (1 - LAST_OF_MEAL) * left);
    }
    if (beside !== HELD.none) this.stand(beside, poses, row, -BESIDE, BEYOND, top - heldGeometry(beside).boundingBox!.min.y, 1);
  }

  /** Thing `id` stands at height `y`, `across` m to the left (+x) of where row `row` has a plate and `past` m beyond it, `size` times its own size. */
  private stand(id: number, poses: CrowdPoses, row: number, across: number, past: number, y: number, size: number): void {
    const yaw = poses.yaw[row]!;
    const ahead = poses.tableAhead[row]! + past;
    _at.set(poses.x[row]! + across * Math.cos(yaw) + ahead * Math.sin(yaw), y, poses.z[row]! - across * Math.sin(yaw) + ahead * Math.cos(yaw));
    this.add(id, _matrix.compose(_at, _turn.setFromAxisAngle(THREE.Object3D.DEFAULT_UP, yaw), _size.setScalar(size)));
  }

  end(): void {
    for (let at = this.used; at < this.shown; at++) this.things.setVisibleAt(at, false);
    this.shown = this.used;
    this.things.visible = this.used > 0;
    this.screens.visible = this.screens.count > 0;
    if (this.screens.visible) this.screens.instanceMatrix.needsUpdate = true;
  }

  /** How many things `id` the frame drew. */
  drawn(id: number): number {
    if (id === HELD.screen) return this.screens.count;
    let count = 0;
    for (let at = 0; at < this.used; at++) if (this.ids[at] === id) count++;
    return count;
  }

  /** Where the `nth` thing `id` of the frame was drawn, into `out`. */
  matrixOf(id: number, nth: number, out: THREE.Matrix4): THREE.Matrix4 {
    let left = nth;
    for (let at = 0; at < this.used; at++) if (this.ids[at] === id && left-- === 0) this.things.getMatrixAt(at, out);
    return out;
  }

  dispose(): void {
    this.group.removeFromParent();
    for (const mesh of [this.things, this.screens]) {
      (mesh.material as THREE.Material).dispose();
      mesh.dispose();
    }
  }
}
