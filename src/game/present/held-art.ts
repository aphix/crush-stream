import * as THREE from "three";
import { sinCosAt } from "../kernel/physics-core.js";
import { MAT } from "../kernel/material-ids.ts";
import { tagMaterial } from "../vehicle/material-class.ts";
import { NodePatch, patchMaterial } from "../vehicle/material-seam.ts";
import { PREFAB } from "../world/constants.ts";
import type { CrowdPoses } from "../ai/civilians/crowd-poses.ts";
import { HELD, HELD_COUNT, STEM } from "../world/openworld/held-items.ts";
import { STREET_KIT } from "../world/street-kit.ts";
import { bagel, burger, cone, fork, fries, groceries, hotDog, meal, PAPER, plate, sandwich, slice, wrapper } from "./food-art.ts";
import { LooseMesh } from "./loose-mesh.ts";
import { box, cyl, painted, type Piece } from "./prefab-pieces.ts";
import { streetKitPieces } from "./prefabs-street.ts";
import { phoneCell, SCREEN_MAP, SCREEN_UV_GLSL } from "./screens/screen-atlas.ts";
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
const PAD_WHITE = 0xe6e8ec;
const PAD_BLACK = 0x23262d;
const PAD_GREY = 0x8a919e;
const PAD_RED = 0xe0413a;
const PAD_BLUE = 0x3a7de0;
const PHONE_SCREEN = 0x223a55;
const LIT_SCREEN = 0xd6e6ff;
const SHAFT = 0xb98a4e;
const ASH = 0xd2a868;
const BAT_LABEL = 0x3a2416;
const GRIP_TAPE = 0x1d1e21;
const CLUB_STEEL = 0xb9bec4;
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
    const line = box(0.0012, y1 - y0, 0.0016, 0, 0, 0).rotateZ(-lean).translate((low + high) / 2, (y0 + y1) / 2, 0);
    pieces.push([line.rotateY(((side + 0.5) * Math.PI) / 2), CLEAR, MAT.GLASS]);
  }
  return pieces;
}

/** A pint, full: a thick clear foot, the beer, its head and the clear rim. */
function glass(): Piece[] {
  return [
    [cyl(0.032, 0.03, -0.07, -0.058, ROUND), CLEAR, MAT.GLASS],
    [cyl(0.036, 0.032, -0.058, -0.004, ROUND, true), BEER_DEEP, MAT.GLASS],
    [cyl(0.0395, 0.036, -0.004, 0.044, ROUND, true), BEER, MAT.GLASS],
    [cyl(0.042, 0.0395, 0.044, 0.071, ROUND), FOAM, MAT.GENERIC],
    [cyl(0.0425, 0.042, 0.071, 0.076, ROUND, true), CLEAR, MAT.GLASS],
  ];
}

/** A cocktail glass (m about where the fingers have its stem): its foot, where the stem ends and the bowl begins, how full it is, its rim, and the middle of the lime on it. */
const COCKTAIL = { foot: -0.066, bowl: 0.05, full: 0.1, rim: 0.11, footWide: 0.036, rimWide: 0.055, lime: [0.051, 0.114] } as const;

/** A cocktail glass: a thin stem on a flat foot, a wide bowl that the drink fills to a little under the rim, a wheel of lime on it. */
function cocktail(): Piece[] {
  const { foot, bowl, full, rim, footWide, rimWide, lime } = COCKTAIL;
  const filled = STEM + ((rimWide - STEM) * (full - bowl)) / (rim - bowl);
  return [
    [cyl(footWide, footWide, foot, foot + 0.002, 16), CLEAR, MAT.GLASS],
    [cyl(STEM, 0.012, foot + 0.002, foot + 0.008, 8, true), CLEAR, MAT.GLASS],
    [cyl(STEM, STEM, foot + 0.008, bowl, 8, true), CLEAR, MAT.GLASS],
    [cyl(filled, STEM, bowl, full, 16), COSMOPOLITAN, MAT.GLASS],
    ...clearWall(filled, rimWide, full, rim),
    [cyl(0.016, 0.016, -0.0025, 0.0025, 8).rotateX(Math.PI / 2).translate(...lime, 0), LIME, MAT.GENERIC],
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

/** A phone that is read: `uv` says where on its picture a point of its face is, laid on its side as the atlas has it (the top at the left), and is under 0 on the case. */
function readPhone(): THREE.BufferGeometry {
  const geometry = painted(phone(LIT_SCREEN));
  const uv = geometry.getAttribute("uv");
  const normal = geometry.getAttribute("normal");
  const position = geometry.getAttribute("position");
  for (let at = 0; at < uv.count; at++) {
    if (normal.getZ(at) > 0.5 && position.getZ(at) > 0.0055) uv.setXY(at, 1 - uv.getY(at), 1 - uv.getX(at));
    else uv.setXY(at, -1, -1);
  }
  return geometry;
}

/** The instance attribute with the atlas picture on each read phone, and the WebGPU half of their look (`screens/screen-nodes.ts`). */
export const PHONE_CELL_ATTRIBUTE = "phoneCell";
const PHONE_LOOK = "phone-screens";
export const PHONE_NODE_PATCH = new NodePatch(PHONE_LOOK);

/** A lit screen is as bright at night as by day. */
function phoneMaterial(): THREE.MeshBasicMaterial {
  return patchMaterial(new THREE.MeshBasicMaterial({ vertexColors: true, toneMapped: false }), {
    glsl: (shader) => {
      shader.uniforms.screenMap = SCREEN_MAP;
      shader.vertexShader = shader.vertexShader
        .replace("#include <common>", `#include <common>\nattribute float ${PHONE_CELL_ATTRIBUTE};\nvarying vec3 vScreen;\n${SCREEN_UV_GLSL}`)
        .replace("#include <begin_vertex>", `#include <begin_vertex>\nvScreen = vec3(screenUv(${PHONE_CELL_ATTRIBUTE}, uv), uv.x < 0.0 ? 0.0 : 1.0);`);
      shader.fragmentShader = shader.fragmentShader
        .replace("#include <common>", "#include <common>\nuniform sampler2D screenMap;\nvarying vec3 vScreen;")
        .replace("#include <color_fragment>", "#include <color_fragment>\nvec3 picture = texture2D(screenMap, vScreen.xy).rgb;\nif (vScreen.z > 0.5) diffuseColor.rgb = picture;");
    },
    key: () => PHONE_LOOK,
    node: PHONE_NODE_PATCH,
  });
}

/** Held two thirds up its shaft. */
function broom(): Piece[] {
  return [
    [cyl(0.0165, 0.0165, -0.85, 0.5, 8), SHAFT, MAT.TOOL_WOOD],
    [box(0.34, 0.035, 0.055, 0, -0.865, 0), SHAFT, MAT.TOOL_WOOD],
    [box(0.33, 0.1, 0.05, 0, -0.93, 0), BRISTLES, MAT.TOOL_PLASTIC],
  ];
}

/** A wooden bat of 84 cm, held above its knob. */
function bat(): Piece[] {
  return [
    [cyl(0.0175, 0.025, -0.075, -0.06, ROUND), ASH, MAT.TOOL_WOOD],
    [cyl(0.0175, 0.0175, -0.06, 0.17, ROUND), GRIP_TAPE, MAT.TOOL_RUBBER],
    [cyl(0.0325, 0.0165, 0.17, 0.46, ROUND, true), ASH, MAT.TOOL_WOOD],
    [cyl(0.0345, 0.0325, 0.46, 0.52, ROUND, true), BAT_LABEL, MAT.TOOL_WOOD],
    [cyl(0.0345, 0.0345, 0.52, 0.74, ROUND, true), ASH, MAT.TOOL_WOOD],
    [cyl(0.02, 0.0345, 0.74, 0.765, ROUND), ASH, MAT.TOOL_WOOD],
  ];
}

/** A broom's handle, sawn off, its end wound with tape. */
function stick(): Piece[] {
  return [
    [cyl(0.0175, 0.0175, -0.09, 0.14, 8), GRIP_TAPE, MAT.TOOL_RUBBER],
    [cyl(0.0165, 0.0165, 0.14, 0.86, 8), SHAFT, MAT.TOOL_WOOD],
  ];
}

/** A ball of white leather with a red seam. */
function baseball(): Piece[] {
  return [
    [new THREE.SphereGeometry(0.037, 12, 8), PAPER, MAT.TOOL_RUBBER],
    [new THREE.TorusGeometry(0.0362, 0.0016, 4, 16), SODA_RED, MAT.TOOL_RUBBER],
  ];
}

/** An iron: a rubber grip, a steel shaft and its blade. */
function golfClub(): Piece[] {
  return [
    [cyl(0.0175, 0.0165, -0.07, 0.19, 8), GRIP_TAPE, MAT.TOOL_RUBBER],
    [cyl(0.005, 0.007, 0.19, 0.89, 6), CLUB_STEEL, MAT.TOOL_CHROME],
    [box(0.014, 0.05, 0.085, 0, 0, 0).rotateX(0.35).translate(0, 0.9, 0.035), CLUB_STEEL, MAT.TOOL_CHROME],
  ];
}

/** Barbecue tongs, as wide in the hand as a phone: two steel arms from the spring at the wrist, a grip along either edge of the hand, to their scalloped ends. */
function tongs(): Piece[] {
  const pieces: Piece[] = [[box(0.086, 0.06, 0.01, 0, -0.06, 0), CLUB_STEEL, MAT.TOOL_CHROME]];
  for (const side of [-1, 1]) {
    pieces.push([box(0.014, 0.15, 0.01, side * 0.036, 0.015, 0), GRIP_TAPE, MAT.TOOL_RUBBER]);
    pieces.push([box(0.012, 0.27, 0.004, 0, 0.135, 0).rotateZ(side * 0.06).translate(side * 0.036, 0.09, 0), CLUB_STEEL, MAT.TOOL_CHROME]);
    pieces.push([box(0.024, 0.04, 0.012, side * 0.02, 0.37, 0), CLUB_STEEL, MAT.TOOL_CHROME]);
  }
  return pieces;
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

/** A TV's remote, its buttons on the side a phone's screen is, away from the palm. */
function remote(): Piece[] {
  return [
    [box(0.05, 0.17, 0.018, 0, 0, 0), PAD_BLACK, MAT.PLASTIC],
    [box(0.012, 0.012, 0.004, 0.012, 0.066, 0.01), PAD_RED, MAT.PLASTIC],
    [box(0.03, 0.03, 0.004, 0, 0.03, 0.01), PAD_GREY, MAT.PLASTIC],
    [box(0.034, 0.05, 0.004, 0, -0.03, 0.01), PAD_GREY, MAT.PLASTIC],
  ];
}

/** A game controller between two hands, its own up ahead of him and its buttons (-z) toward his face. */
function gamepad(): Piece[] {
  const horn = (side: number): Piece => [new THREE.CapsuleGeometry(0.02, 0.05, 2, 6).rotateZ(side * 0.35).translate(side * 0.062, -0.032, 0.006), PAD_WHITE, MAT.PLASTIC];
  const stick = (x: number, y: number): Piece => [cyl(0.009, 0.007, 0, 0.012, 6).rotateX(-Math.PI / 2).translate(x, y, -0.016), PAD_BLACK, MAT.PLASTIC];
  return [
    [box(0.13, 0.07, 0.034, 0, 0, 0), PAD_WHITE, MAT.PLASTIC],
    horn(-1),
    horn(1),
    stick(-0.045, 0.014),
    stick(0.022, -0.014),
    [box(0.009, 0.009, 0.006, 0.038, 0.016, -0.018), PAD_RED, MAT.PLASTIC],
    [box(0.009, 0.009, 0.006, 0.054, 0.016, -0.018), PAD_BLUE, MAT.PLASTIC],
  ];
}

/** A street kit piece about its middle, as two hands have it. */
const kit = (id: "litterBin" | "newsBox" | "lawnChair"): THREE.BufferGeometry => painted(streetKitPieces(PREFAB[id])).translate(0, -STREET_KIT[id][1] / 2, 0);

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
  [HELD.screen, readPhone],
  [HELD.broom, () => painted(broom())],
  [HELD.litterBag, () => painted(litterBag())],
  [HELD.litterBin, () => kit("litterBin")],
  [HELD.newsBox, () => kit("newsBox")],
  [HELD.lawnChair, () => kit("lawnChair")],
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
  [HELD.bat, () => painted(bat())],
  [HELD.stick, () => painted(stick())],
  [HELD.golfClub, () => painted(golfClub())],
  [HELD.remote, () => painted(remote())],
  [HELD.gamepad, () => painted(gamepad())],
  [HELD.cone, () => painted(cone())],
  [HELD.tongs, () => painted(tongs())],
  [HELD.baseball, () => painted(baseball())],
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

/** Things of one kind drawn at once. shortcut: the ones past it are not drawn, raise it when a crowd holds more of one kind in view. */
const MOST_OF_A_KIND = 96;

/** The drink somebody at table is not holding stands this far (m) to the side of the other hand and past the middle of the plate; a plate's face is this far over the table; the last of a meal is this share of a whole one across. */
const BESIDE = 0.2;
const BEYOND = 0.03;
const PLATE_FACE = 0.014;
const LAST_OF_MEAL = 0.4;

/** Where `HeldArt.stand` puts a thing: `across` m to the left (+x) of the plate's place and `past` m beyond it, at height `y`, `size` times its own size; and the sine and cosine of the sitter's yaw. Kept here: a double handed across a call is boxed. */
const _place = { across: 0, past: 0, y: 0, size: 1 };
const _turned = new Float64Array(2);
const _matrix = new THREE.Matrix4();

/** No ray meets a held thing: the hook's sight line, a shot and a look pass it. */
const passed = (): void => {};

/**
 * Everything small that hands hold, that stands on a table before somebody who eats and that lies where hands let go of it, but for the guns (`HandGuns`): one instanced mesh a kind that is about, filled anew each frame (`begin`, `add`, `end`).
 * Not one batch of all kinds: a `BatchedMesh` is a draw a thing in Firefox, which lacks `WEBGL_multi_draw`.
 */
export class HeldArt {
  readonly group = new THREE.Group();
  private readonly meshes: (LooseMesh | null)[] = Array.from({ length: SHAPE_COUNT }, () => null);
  private readonly counts = new Uint16Array(SHAPE_COUNT);
  private readonly material = heldMaterial();
  private readonly lit = phoneMaterial();
  /** The picture on each read phone of the frame. */
  private readonly phoneCells = new THREE.InstancedBufferAttribute(new Float32Array(MOST_OF_A_KIND), 1).setUsage(THREE.DynamicDrawUsage);

  constructor() {
    // The first one is made now, so the scene's warm-up compiles their one program before somebody holds anything.
    this.make(HELD.cup);
    this.make(HELD.screen);
  }

  begin(): void {
    this.counts.fill(0);
  }

  /** One more thing `id`, standing as `matrix` says; `who` (a whole number) has it: what is on a phone is theirs. */
  add(id: number, matrix: THREE.Matrix4, who = 0): void {
    const at = this.counts[id]!;
    if (at === MOST_OF_A_KIND) return;
    (this.meshes[id] ?? this.make(id)).setMatrixAt(at, matrix);
    if (id === HELD.screen) this.phoneCells.setX(at, phoneCell(who));
    this.counts[id] = at + 1;
  }

  /** What stands on the table before whoever sits in row `row` of `poses` (`atTable`): the plate, what is not eaten of it, and the drink that is not in the hand. */
  setTable(poses: CrowdPoses, row: number): void {
    const top = poses.tableTop[row]!;
    const left = poses.left[row]!;
    const beside = poses.beside[row]!;
    _turned[0] = poses.yaw[row]!;
    sinCosAt(_turned, 0);
    if (poses.plate[row] === 1) {
      _place.across = 0;
      _place.past = 0;
      _place.y = top;
      _place.size = 1;
      this.stand(TABLEWARE.plate, poses, row);
      if (left > 0) {
        _place.y = top + PLATE_FACE;
        _place.size = LAST_OF_MEAL + (1 - LAST_OF_MEAL) * left;
        this.stand(TABLEWARE.meal, poses, row);
      }
    }
    if (beside !== HELD.none) {
      _place.across = -BESIDE;
      _place.past = BEYOND;
      _place.y = top - heldGeometry(beside).boundingBox!.min.y;
      _place.size = 1;
      this.stand(beside, poses, row);
    }
  }

  /** Thing `id` stands at `_place` before row `row`, turned as whoever sits there is (`_turned`). */
  private stand(id: number, poses: CrowdPoses, row: number): void {
    const { across, past, y, size } = _place;
    const sin = _turned[0]!;
    const cos = _turned[1]!;
    const ahead = poses.tableAhead[row]! + past;
    const matrix = _matrix.elements;
    matrix[0] = matrix[10] = cos * size;
    matrix[2] = -sin * size;
    matrix[5] = size;
    matrix[8] = sin * size;
    matrix[12] = poses.x[row]! + across * cos + ahead * sin;
    matrix[13] = y;
    matrix[14] = poses.z[row]! - across * sin + ahead * cos;
    this.add(id, _matrix);
  }

  end(): void {
    for (let id = 0; id < SHAPE_COUNT; id++) {
      const mesh = this.meshes[id]!;
      if (mesh === null) continue;
      mesh.count = this.counts[id]!;
      mesh.visible = mesh.count > 0;
      if (mesh.visible) mesh.instanceMatrix.needsUpdate = true;
      if (mesh.visible && id === HELD.screen) this.phoneCells.needsUpdate = true;
    }
  }

  /** How many things `id` the frame drew. */
  drawn(id: number): number {
    return this.counts[id]!;
  }

  /** Where the `nth` thing `id` of the frame was drawn, into `out`. */
  matrixOf(id: number, nth: number, out: THREE.Matrix4): THREE.Matrix4 {
    this.meshes[id]!.getMatrixAt(nth, out);
    return out;
  }

  private make(id: number): LooseMesh {
    const read = id === HELD.screen;
    // Its own copy: the shared shape has no instances' pictures.
    const geometry = read ? heldGeometry(id).clone().setAttribute(PHONE_CELL_ATTRIBUTE, this.phoneCells) : heldGeometry(id);
    const mesh = new LooseMesh(geometry, read ? this.lit : this.material, MOST_OF_A_KIND);
    mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    mesh.count = 0;
    mesh.frustumCulled = false;
    mesh.castShadow = true;
    mesh.raycast = passed;
    this.meshes[id] = mesh;
    this.group.add(mesh);
    return mesh;
  }

  dispose(): void {
    this.group.removeFromParent();
    for (const mesh of this.meshes) mesh?.dispose();
    this.meshes[HELD.screen]?.geometry.dispose();
    this.material.dispose();
    this.lit.dispose();
  }
}
