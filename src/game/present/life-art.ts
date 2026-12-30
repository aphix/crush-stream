import * as THREE from "three";
import { ACTIVITY } from "../ai/civilians/civilian-activity.ts";
import { yearOfDay } from "../ai/civilians/civilian-ages.ts";
import { PRAM_AHEAD } from "../ai/civilians/civilian-crowd-constants.ts";
import { GRAVE_FIELD, TICKS_PER_GAME_DAY } from "../ai/civilians/civilian-constants.ts";
import { packedNameText } from "../ai/civilians/civilian-names.ts";
import type { CityState } from "../ai/civilians/civilian-state.ts";
import type { CrowdPoses } from "../ai/civilians/crowd-poses.ts";
import { funeralEnd, FUNERAL_LEAD_TICKS, graveRow } from "../ai/civilians/society-funerals.ts";
import { MAT } from "../kernel/material-ids.ts";
import { hypot2 } from "../kernel/physics-core.js";
import { MATERIAL_SNOW, tagMaterial } from "../vehicle/material-class.ts";
import { GRAVE_MAX, stoneSpot } from "../world/openworld/graveyard.ts";
import { SECTOR, type Place } from "../world/openworld/walk-graph.ts";
import { FAR_DRAW, FEET_Y } from "./civilian-art-constants.ts";
import type { DrawnFloor } from "./civilian-pose.ts";
import { box, cyl, painted, type Piece } from "./prefab-pieces.ts";
import type { SnowPress } from "./snow-press.ts";
import { DRAWN, DRAWN_AT, OFF_GROUND } from "./snow-steps.ts";
import { Stretchers } from "./stretcher-art.ts";

/** Prams out at once: more than the babies of the biggest city who are ever out together. */
const PRAMS = 16;
/** The pram comes round a corner over about this long (s): it swings, where her row's heading snaps. */
const PRAM_TURN_SECONDS = 0.18;
/** Its wheels (m): their radius and half width, how far off its middle to either side, and the two axles along it. */
const PRAM_WHEEL = { radius: 0.13, wide: 0.02, side: 0.21, rearAxle: -0.24, frontAxle: 0.3 } as const;
/** Its front wheels are casters: one turns the way it has gone once that is this far (m), so its line stays thin where the pram swings. */
const CASTER_TURNS = 0.02;
/** A wheel further than this (m) from where it was a frame ago was put there, not pushed. */
const PRAM_JUMP = 1;
/** Per front wheel: where it was when it last turned (x, z; NaN: not in the street) and the way it went (rad). */
const WHEEL_ROW = 3;
const PRAM_CLOTH = 0x27406b;
const PRAM_METAL = 0x8d9399;
const PRAM_RUBBER = 0x1b1c1e;
const BLANKET = 0xe9e2cf;
const BABY_SKIN = 0xd9a98a;
const BABY_CHEEK = 0xd98f7c;
const BABY_MOUTH = 0x9c4b45;
const BABY_CAP = 0xe8c860;

/** The baby's head on its pillow under the hood, looking ahead and up: a round face with eyes, a nose, a mouth and cheeks, in a knitted cap with a bobble. */
function babyPieces(): Piece[] {
  const radius = 0.082;
  const middle = new THREE.Vector3(0, 0.81, -0.02);
  const tilt = new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(1, 0, 0), -0.45);
  const on = (geometry: THREE.BufferGeometry, x: number, y: number, z: number): THREE.BufferGeometry => geometry.translate(x * radius, y * radius, z * radius).applyQuaternion(tilt).translate(middle.x, middle.y, middle.z);
  const ball = (size: number): THREE.BufferGeometry => new THREE.SphereGeometry(size * radius, 7, 5);
  return [
    [on(new THREE.SphereGeometry(radius, 14, 10), 0, 0, 0), BABY_SKIN],
    [on(new THREE.SphereGeometry(radius * 1.1, 14, 7, 0, Math.PI * 2, 0, 1.5).rotateX(-0.42), 0, 0.02, -0.03), BABY_CAP],
    [on(ball(0.26), 0, 1.2, -0.42), BLANKET],
    [on(ball(0.11), 0, -0.14, 0.98), BABY_SKIN],
    [on(new THREE.BoxGeometry(0.24 * radius, 0.07 * radius, 0.1 * radius), 0, -0.44, 0.87), BABY_MOUTH],
    ...[-1, 1].flatMap((side): Piece[] => [
      [on(ball(0.12), side * 0.34, 0.06, 0.92), PRAM_RUBBER],
      [on(ball(0.22), side * 0.52, -0.3, 0.7), BABY_CHEEK],
    ]),
    [box(0.3, 0.05, 0.24, 0, 0, 0).rotateX(0.5).translate(0, 0.74, -0.09), BLANKET],
  ];
}

/** A pram about its middle on the ground, pushed toward +z: the hood at her end, the baby under it and a blanket, looking ahead, the handle 0.95 m up at the near end. */
function pramPieces(): Piece[] {
  const { radius, wide, side: aside, rearAxle, frontAxle } = PRAM_WHEEL;
  const wheels = [-1, 1].flatMap((side) => [rearAxle, frontAxle].map((along): Piece => [cyl(radius, radius, -wide, wide, 12).rotateZ(Math.PI / 2).translate(side * aside, radius, along), PRAM_RUBBER]));
  const legs = [-1, 1].flatMap((side) => [rearAxle, frontAxle].map((along): Piece => [box(0.02, 0.36, 0.02, side * 0.18, 0.31, along), PRAM_METAL]));
  const arms = [-1, 1].map((side): Piece => [box(0.02, 0.02, 0.36, 0, 0, 0).rotateX(0.95).translate(side * 0.16, 0.82, -0.36), PRAM_METAL]);
  const hood = (): THREE.BufferGeometry => new THREE.CylinderGeometry(0.2, 0.2, 0.38, 10, 1, false, Math.PI / 2, Math.PI / 2).rotateZ(Math.PI / 2).translate(0, 0.72, -0.06);
  return [
    ...wheels,
    ...legs,
    ...arms,
    [box(0.48, 0.03, 0.03, 0, 0.95, -0.45), PRAM_RUBBER],
    [box(0.38, 0.24, 0.72, 0, 0.58, 0.04), PRAM_CLOTH],
    [box(0.31, 0.06, 0.34, 0, 0.72, 0.21), BLANKET],
    ...babyPieces(),
    [hood(), PRAM_CLOTH],
    // Its lining: mirrored, the same faces look inward.
    [hood().scale(-1, 1, 1), PRAM_CLOTH],
  ];
}

const _wheel = new THREE.Vector3();
const _way = new THREE.Quaternion();
const _wheelHalf = new THREE.Vector3(PRAM_WHEEL.wide, PRAM_WHEEL.radius, PRAM_WHEEL.radius);

/** The babies out in the street: one pram for everyone the crowd has pushing one, none while a cable has her by a body of her own (`held`): no pram goes along with nobody at its handle. */
class Prams {
  readonly mesh: THREE.InstancedMesh<THREE.BufferGeometry, THREE.MeshStandardMaterial>;
  /** Per civilian, the pram's own heading and the frame it was last out in. */
  private readonly yaw: Float32Array;
  private readonly outAt: Int32Array;
  private readonly feet = new Float32Array(1);
  /** How high the street is drawn: a pram stands as high as whoever pushes it. */
  floor: DrawnFloor | null = null;
  /** Where whoever pushes one is drawn, a moment behind her row: her hands are on the handle there. */
  pushers: { drawnInto(civilian: number, out: Float64Array): boolean } | null = null;
  /** The snow their wheels roll through, set by whoever has a map for it: two keys a civilian. */
  private snow: SnowPress | null = null;
  private readonly wheels: Float64Array;
  private frame = 0;

  constructor(capacity: number, material: THREE.MeshStandardMaterial) {
    this.mesh = new THREE.InstancedMesh(painted(pramPieces()), material, PRAMS);
    this.mesh.frustumCulled = false;
    this.mesh.castShadow = true;
    this.mesh.count = 0;
    this.mesh.visible = false;
    this.yaw = new Float32Array(capacity);
    this.outAt = new Int32Array(capacity).fill(-2);
    this.wheels = new Float64Array(capacity * 2 * WHEEL_ROW).fill(NaN);
  }

  /** Every pram from now on presses `snow`. */
  pressInto(snow: SnowPress): void {
    snow.reset(this.outAt.length * 2);
    this.snow = snow;
  }

  /** Civilian `civilian`'s pram is not in the snow: gone, or up on a stoop. */
  private lift(civilian: number): void {
    for (let key = civilian * 2; key < civilian * 2 + 2; key++) {
      this.wheels[key * WHEEL_ROW] = NaN;
      this.snow!.lift(key);
    }
  }

  /** The front wheels of `civilian`'s pram, drawn at float `at` of the matrices, press the snow; the rear ones run in their lines. How deep goes by the ground she walks on, which the drawn street lies over. */
  private roll(poses: CrowdPoses, civilian: number, at: number): void {
    const feetY = poses.feetY[civilian]!;
    if (MATERIAL_SNOW.value === 0 || feetY > OFF_GROUND) {
      this.lift(civilian);
      return;
    }
    const { wheels } = this;
    const matrix = this.mesh.instanceMatrix.array;
    const cos = matrix[at]!;
    const sin = matrix[at + 8]!;
    for (let side = 0; side < 2; side++) {
      const key = civilian * 2 + side;
      const row = key * WHEEL_ROW;
      const aside = side === 0 ? -PRAM_WHEEL.side : PRAM_WHEEL.side;
      const x = matrix[at + 12]! + cos * aside + sin * PRAM_WHEEL.frontAxle;
      const z = matrix[at + 14]! - sin * aside + cos * PRAM_WHEEL.frontAxle;
      const dx = x - wheels[row]!;
      const dz = z - wheels[row + 1]!;
      const gone = hypot2(dx, dz);
      const isPushed = gone < PRAM_JUMP;
      if (!isPushed) this.snow!.lift(key);
      if (!isPushed || gone >= CASTER_TURNS) {
        wheels[row] = x;
        wheels[row + 1] = z;
        wheels[row + 2] = isPushed ? Math.atan2(dx, dz) : Math.atan2(sin, cos);
      }
      _way.y = Math.sin(wheels[row + 2]! / 2);
      _way.w = Math.cos(wheels[row + 2]! / 2);
      _wheel.x = x;
      _wheel.y = feetY + PRAM_WHEEL.radius;
      _wheel.z = z;
      this.snow!.touch(key, _wheel, _way, _wheelHalf, true);
    }
  }

  /** Whether `civilian` pushes a pram that is drawn: she is shown, by no body of her own, near enough to the eye. */
  private isOut(poses: CrowdPoses, civilian: number, held: Uint8Array | null, eyeX: number, eyeZ: number): boolean {
    if (poses.activity[civilian] !== ACTIVITY.pushPram || poses.shown[civilian] === 0 || (held !== null && held[civilian] === 1)) return false;
    const dx = poses.x[civilian]! - eyeX;
    const dz = poses.z[civilian]! - eyeZ;
    return dx * dx + dz * dz <= FAR_DRAW * FAR_DRAW;
  }

  update(poses: CrowdPoses, held: Uint8Array | null, eyeX: number, eyeZ: number, wallDt: number): void {
    const matrix = this.mesh.instanceMatrix.array;
    const ease = 1 - Math.exp(-wallDt / PRAM_TURN_SECONDS);
    this.frame++;
    let drawn = 0;
    for (let civilian = 0; civilian < poses.count; civilian++) {
      if (drawn === PRAMS || !this.isOut(poses, civilian, held, eyeX, eyeZ)) {
        if (this.snow !== null && this.outAt[civilian] === this.frame - 1) this.lift(civilian);
        continue;
      }
      const isDrawn = this.pushers !== null && this.pushers.drawnInto(civilian, DRAWN);
      if (!isDrawn) {
        DRAWN[DRAWN_AT.x] = poses.x[civilian]!;
        DRAWN[DRAWN_AT.z] = poses.z[civilian]!;
      }
      const heading = isDrawn ? DRAWN[DRAWN_AT.yaw]! : poses.yaw[civilian]!;
      const behind = Math.atan2(Math.sin(heading - this.yaw[civilian]!), Math.cos(heading - this.yaw[civilian]!));
      this.yaw[civilian] = !isDrawn && this.outAt[civilian] === this.frame - 1 ? this.yaw[civilian]! + behind * ease : heading;
      this.outAt[civilian] = this.frame;
      const sin = Math.sin(this.yaw[civilian]!);
      const cos = Math.cos(this.yaw[civilian]!);
      const at = drawn++ * 16;
      matrix[at] = cos;
      matrix[at + 2] = -sin;
      matrix[at + 5] = 1;
      matrix[at + 8] = sin;
      matrix[at + 10] = cos;
      matrix[at + 12] = DRAWN[DRAWN_AT.x]! + sin * PRAM_AHEAD;
      this.feet[0] = poses.feetY[civilian]!;
      this.floor?.raise(poses.x, poses.z, civilian, this.feet, 0);
      matrix[at + 13] = FEET_Y + this.feet[0]!;
      matrix[at + 14] = DRAWN[DRAWN_AT.z]! + cos * PRAM_AHEAD;
      matrix[at + 15] = 1;
      if (this.snow !== null) this.roll(poses, civilian, at);
    }
    this.mesh.count = drawn;
    this.mesh.visible = drawn > 0;
    if (drawn > 0) this.mesh.instanceMatrix.needsUpdate = true;
  }
}

/** What stands at a grave: nothing yet, the coffin on its trestles while the funeral is held, the stone over fresh earth, and later over grass. */
const STAGE = { none: 0, service: 1, fresh: 2, grown: 3 } as const;
/** The earth of a grave is bare this many game days. */
const FRESH_DAYS = 3;
const STONE = { width: 0.56, height: 0.62, depth: 0.13 } as const;
const STONE_GREYS = [0x9a9c98, 0x7f8280, 0xb4b0a4] as const;
/** The grave in front of its stone (m): how far from it the mound begins, and its size. */
const MOUND = { from: 0.25, length: 1.85, width: 0.75, height: 0.16 } as const;
const EARTH = 0x5a4431;
/** The lawn about it as it is drawn (measured on a still), a shade lighter: the ground's own paint is darker than its colour. */
const GRASS = 0x3c5c34;
const COFFIN_WOOD = 0x5d3a20;
const TRESTLE = 0x7d6a4c;
/** The plate with the name: its size on the stone (m) and its cell in the atlas (px), eight a row. */
const PLATE = { width: 0.46, height: 0.39 } as const;
const CELL_PX = 128;
const CELLS_PER_ROW = 8;
const ATLAS_ROWS = Math.ceil(GRAVE_MAX / CELLS_PER_ROW);

/** A stone facing +z, its foot at the origin: a rounded one, a plain slab or a cross on a block, by `kind`; how high its name plate's middle is, and how far forward its face. */
function stonePieces(kind: number, grey: number): { pieces: Piece[]; plateY: number; faceZ: number } {
  const { width, height, depth } = STONE;
  if (kind === 2) {
    const block = 0.46;
    return {
      pieces: [
        [box(width, block, 0.24, 0, block / 2, 0), grey, MAT.STONE],
        [box(0.13, 0.75, 0.11, 0, block + 0.375, 0), grey, MAT.STONE],
        [box(0.46, 0.13, 0.11, 0, block + 0.5, 0), grey, MAT.STONE],
      ],
      plateY: block / 2,
      faceZ: 0.12,
    };
  }
  const slab: Piece = [box(width, height, depth, 0, height / 2, 0), grey, MAT.STONE];
  const top: Piece = kind === 0 ? [new THREE.CylinderGeometry(width / 2, width / 2, depth, 12, 1, false, Math.PI / 2, Math.PI).rotateX(Math.PI / 2).translate(0, height, 0), grey, MAT.STONE] : [box(width + 0.065, 0.07, depth + 0.05, 0, height + 0.035, 0), grey, MAT.STONE];
  return { pieces: [slab, top], plateY: height * 0.54, faceZ: depth / 2 };
}

function mound(colour: number, id: typeof MAT.TERRAIN_DIRT | typeof MAT.TERRAIN_GRASS): Piece {
  const shape = new THREE.SphereGeometry(1, 12, 6, 0, Math.PI * 2, 0, Math.PI / 2).scale(MOUND.width / 2, MOUND.height, MOUND.length / 2);
  return [shape.translate(0, 0, MOUND.from + MOUND.length / 2), colour, id];
}

function coffinPieces(): Piece[] {
  const middle = MOUND.from + MOUND.length / 2;
  return [
    [box(0.62, 0.34, 1.9, 0, 0.72, middle), COFFIN_WOOD, MAT.WOOD],
    [box(0.5, 0.08, 1.75, 0, 0.93, middle), COFFIN_WOOD, MAT.WOOD],
    ...[-0.6, 0.6].map((along): Piece => [box(0.6, 0.55, 0.06, 0, 0.275, middle + along), TRESTLE, MAT.WOOD]),
  ];
}

/** The graveyard's stones with the names and years of the city's dead, its mounds, and the coffin at a funeral. Rebuilt when one of them changes: a few times a game day. */
class Graves {
  readonly group = new THREE.Group();
  private readonly plot: Place;
  private readonly material: THREE.MeshStandardMaterial;
  private readonly plateMaterial = new THREE.MeshStandardMaterial({ roughness: 0.9, metalness: 0 });
  private readonly atlas: { texture: THREE.CanvasTexture; pen: CanvasRenderingContext2D } | null;
  private body: THREE.Mesh | null = null;
  private plates: THREE.Mesh | null = null;
  /** What the drawn stones were built from: the count of graves dug and the stage of each. */
  private built = 0;

  constructor(plot: Place, material: THREE.MeshStandardMaterial) {
    this.plot = plot;
    this.material = material;
    this.atlas = typeof document === "undefined" ? null : makeAtlas();
    if (this.atlas !== null) this.plateMaterial.map = this.atlas.texture;
  }

  update(state: CityState, tick: number): void {
    let now = state.graveCount + 1;
    for (let serial = Math.max(0, state.graveCount - GRAVE_MAX); serial < state.graveCount; serial++) now = (Math.imul(now, 31) + stageOf(state, serial, tick)) | 0;
    if (now === this.built) return;
    this.built = now;
    this.build(state, tick);
  }

  private build(state: CityState, tick: number): void {
    this.clear();
    const pieces: Piece[] = [];
    const plates: THREE.BufferGeometry[] = [];
    const spot = { x: 0, z: 0, yaw: 0 };
    for (let serial = Math.max(0, state.graveCount - GRAVE_MAX); serial < state.graveCount; serial++) {
      const stage = stageOf(state, serial, tick);
      if (stage === STAGE.none) continue;
      const grave = serial % GRAVE_MAX;
      stoneSpot(this.plot, grave, spot);
      // The stone faces whoever looks at it: +z of its own turned to the mourners.
      const place = (geometry: THREE.BufferGeometry): THREE.BufferGeometry => geometry.rotateY(spot.yaw + Math.PI).translate(spot.x, FEET_Y, spot.z);
      const grey = STONE_GREYS[serial % STONE_GREYS.length]!;
      const stone = stage === STAGE.service ? null : stonePieces(Math.floor(serial / STONE_GREYS.length) % 3, grey);
      const parts = stone === null ? coffinPieces() : [...stone.pieces, stage === STAGE.fresh ? mound(EARTH, MAT.TERRAIN_DIRT) : mound(GRASS, MAT.TERRAIN_GRASS)];
      for (const [geometry, colour, id] of parts) pieces.push([place(geometry), colour, id]);
      if (stone === null || this.atlas === null) continue;
      paintPlate(this.atlas.pen, grave, grey, state.graves, graveRow(serial));
      plates.push(place(plateGeometry(grave).translate(0, stone.plateY, stone.faceZ + 0.003)));
    }
    if (pieces.length === 0) return;
    this.body = new THREE.Mesh(painted(pieces), this.material);
    this.body.castShadow = true;
    this.body.receiveShadow = true;
    this.group.add(this.body);
    if (this.atlas === null || plates.length === 0) return;
    this.atlas.texture.needsUpdate = true;
    this.plates = new THREE.Mesh(painted(plates.map((plate): Piece => [plate, 0xffffff])), this.plateMaterial);
    this.group.add(this.plates);
  }

  private clear(): void {
    for (const mesh of [this.body, this.plates]) {
      mesh?.removeFromParent();
      mesh?.geometry.dispose();
    }
    this.body = null;
    this.plates = null;
  }

  dispose(): void {
    this.clear();
    this.plateMaterial.dispose();
    this.atlas?.texture.dispose();
  }
}

function stageOf(state: CityState, serial: number, tick: number): number {
  const begins = state.graves[graveRow(serial) + GRAVE_FIELD.funeralTick]!;
  if (begins < 0) return STAGE.grown;
  if (tick < begins - FUNERAL_LEAD_TICKS) return STAGE.none;
  if (tick < funeralEnd(begins)) return STAGE.service;
  return tick < begins + FRESH_DAYS * TICKS_PER_GAME_DAY ? STAGE.fresh : STAGE.grown;
}

function makeAtlas(): { texture: THREE.CanvasTexture; pen: CanvasRenderingContext2D } {
  const canvas = document.createElement("canvas");
  canvas.width = CELLS_PER_ROW * CELL_PX;
  canvas.height = ATLAS_ROWS * CELL_PX;
  const texture = new THREE.CanvasTexture(canvas);
  texture.colorSpace = THREE.SRGBColorSpace;
  texture.anisotropy = 4;
  return { texture, pen: canvas.getContext("2d")! };
}

/** The name in two lines and the years under it, cut dark into the stone's own grey. */
function paintPlate(pen: CanvasRenderingContext2D, grave: number, grey: number, graves: Int32Array, row: number): void {
  const x = (grave % CELLS_PER_ROW) * CELL_PX;
  const y = Math.floor(grave / CELLS_PER_ROW) * CELL_PX;
  pen.fillStyle = `#${grey.toString(16).padStart(6, "0")}`;
  pen.fillRect(x, y, CELL_PX, CELL_PX);
  pen.fillStyle = "#24262a";
  pen.textAlign = "center";
  pen.textBaseline = "middle";
  const [first = "", ...family] = packedNameText(graves[row + GRAVE_FIELD.name]!).toUpperCase().split(" ");
  const lines = [first, family.join(" "), `${yearOfDay(graves[row + GRAVE_FIELD.bornDay]!)} – ${yearOfDay(graves[row + GRAVE_FIELD.diedDay]!)}`];
  for (let line = 0; line < lines.length; line++) {
    pen.font = line < 2 ? "bold 26px serif" : "20px serif";
    pen.fillText(lines[line]!, x + CELL_PX / 2, y + CELL_PX * (0.24 + 0.26 * line), CELL_PX - 10);
  }
}

/** A plate facing +z whose picture is cell `grave` of the atlas. */
function plateGeometry(grave: number): THREE.BufferGeometry {
  const plate = new THREE.PlaneGeometry(PLATE.width, PLATE.height);
  const uv = plate.getAttribute("uv");
  const column = grave % CELLS_PER_ROW;
  const row = ATLAS_ROWS - 1 - Math.floor(grave / CELLS_PER_ROW);
  for (let corner = 0; corner < uv.count; corner++) uv.setXY(corner, (column + uv.getX(corner)) / CELLS_PER_ROW, (row + uv.getY(corner)) / ATLAS_ROWS);
  return plate;
}

/** What the city's births and deaths leave in the street: babies in prams, and the graveyard. */
export class LifeArt {
  readonly group = new THREE.Group();
  private readonly material = tagMaterial(new THREE.MeshStandardMaterial({ vertexColors: true, flatShading: true, roughness: 0.85, metalness: 0.03 }), MAT.GENERIC);
  readonly prams: Prams;
  readonly stretchers: Stretchers;
  private readonly graves: Graves | null;

  constructor(capacity: number, places: readonly Place[]) {
    this.prams = new Prams(capacity, this.material);
    this.stretchers = new Stretchers(this.material);
    this.group.add(this.prams.mesh, this.stretchers.mesh);
    const plot = places.find((place) => place.sector === SECTOR.burial);
    this.graves = plot === undefined ? null : new Graves(plot, this.material);
    if (this.graves !== null) this.group.add(this.graves.group);
  }

  /** From now on a pram goes with whoever pushes it where `art` draws her. */
  follow(art: NonNullable<Prams["pushers"]>): void {
    this.prams.pushers = art;
  }

  /** Once a frame, after the crowd's step at decision tick `tick`; `held`: the civilians a body stands for. */
  update(poses: CrowdPoses, held: Uint8Array | null, state: CityState, tick: number, eyeX: number, eyeZ: number, wallDt: number): void {
    this.prams.update(poses, held, eyeX, eyeZ, wallDt);
    this.stretchers.update(poses, held, eyeX, eyeZ, wallDt);
    this.graves?.update(state, tick);
  }

  dispose(): void {
    this.group.removeFromParent();
    this.prams.mesh.geometry.dispose();
    this.prams.mesh.dispose();
    this.stretchers.mesh.geometry.dispose();
    this.stretchers.mesh.dispose();
    this.graves?.dispose();
    this.material.dispose();
  }
}
