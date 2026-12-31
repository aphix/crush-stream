import * as THREE from "three";
import { ADULT_AGE } from "../ai/civilians/civilian-ages.ts";
import { JEANS, OUTFIT, statureOf, type DriverLook } from "./driver-look.ts";
import { PARTS, PERSON, type Rig } from "./ragdoll-body.ts";
import { rigOfLook } from "./ragdoll-rigs.ts";
import { applySpray, BARE_SPRAY, sprayUniforms, type SprayBitmap } from "./spray.ts";
import { PERSON_SPRAY } from "../match/look-data.ts";
import { BODY_REACH_M, BARE, blendsTorsoAndArm, bonePoint, BONES_ATTRIBUTE, BUILD, CAPPED, CUTS_AT, FLAGS_AT, HEAD, isDrawn, KINDS_ATTRIBUTE, KNITTED, LEFT_ARM, ORBS_AT, PALETTE_AT, PEAKED, PERSON_AT, RIGHT_ARM, ROOM_LANE, ROW_TEXELS, SHAPE_PORTLY_ATTRIBUTE, SHADES, SHAPE_WOMAN_ATTRIBUTE, SHOULDER_JOINTS, SITE, SITES, skinPoint, SLOT_AT, TIED, WHISKERS } from "./dummy-rig.ts";
import { hash16 } from "./civilian-gaze-constants.ts";
import type { FadeDoors } from "./fade-doors.ts";
import { dressRow } from "./dummy-dress.ts";
import { DummyEyes } from "./dummy-eyes.ts";
import { writePerson } from "./dummy-person.ts";
import { addSway, FIGURE_TIME, LANE_FIRST, layHair, SoftSprings, swayShown } from "./dummy-jiggle.ts";
import { armShort, CLOSED_AT, closeHand, HOLDING, LEAN_OUT_AT, LEAN_UP_AT, palmRest } from "./hand-close.ts";
import { lipsLow, UNDER_AGE } from "./dummy-young-shape.ts";
import { heldItem } from "../world/openworld/held-items.ts";
import { applyDolls } from "./dummy-shader.ts";
import { dummyGeometry } from "./dummy-skin.ts";
import { SEAT_TABLE_SIZE, seatTableOf } from "./dummy-seat.ts";
import { personSprayDepthTexture } from "./spray-depth.ts";

const _o = new THREE.Vector3();
/** A fading figure's door: a box (m) round it in its torso's frame, its floor this far under the torso's middle. */
const DOOR_BOX = new THREE.Vector3(1.4, 2.2, 1.1);
const DOOR_FEET = 1.35;
const _doorAt = new THREE.Vector3();
const _doorFeet = new THREE.Vector3();
const _doorTurn = new THREE.Quaternion();
/** Floats a slot's size takes (`DummyMesh.sized`). */
const SIZED = 4;
const HIDDEN = new THREE.Matrix4().makeScale(0, 0, 0);
/** The tallest texture every WebGL2 device takes (`MAX_TEXTURE_SIZE`'s guaranteed minimum): a sprayed mesh's atlas stays within it. */
const MAX_ATLAS_SIDE = 2048;
/** Floats per vertex in the kinds and bones attributes (`dummySkin`'s vec4s), and in a body shape other than the man's (`position`: 3). */
const VEC4 = 4;
/** A thing's axis leans in a hand no farther from the thumb's way than this share of it goes there (60 degrees). */
const LEAST_TO_THUMB = 0.5;

/** A pick's hit: the slot (-1: none), the world point and its distance along the ray (m). */
export type MeshHit = { slot: number; x: number; y: number; z: number; along: number };

/** The shape attribute a slot's build is drawn in. */
function shapeOf(flags: number): string {
  return (flags & BUILD.WOMAN) !== 0 ? SHAPE_WOMAN_ATTRIBUTE : (flags & BUILD.PORTLY) !== 0 ? SHAPE_PORTLY_ATTRIBUTE : "position";
}

function shapeSize(shape: string): number {
  return shape === "position" ? 3 : VEC4;
}

/** The float array behind `geometry`'s attribute `name`, which must be a plain one of `size` floats a vertex (so item i starts at i * size). */
function floatsOf(geometry: THREE.BufferGeometry, name: string, size: number): Float32Array {
  const attribute = geometry.getAttribute(name);
  if (!(attribute instanceof THREE.BufferAttribute) || !(attribute.array instanceof Float32Array) || attribute.normalized || attribute.itemSize !== size) throw new Error(`dummy attribute ${name}: not a plain float attribute of ${size}`);
  return attribute.array;
}

/** The head's optional parts (whiskers, cap, peak, bare, shades) and a tie change no vertex a seat is made of: the seat table's key leaves them out. */
const SEATLESS_FLAGS = WHISKERS | CAPPED | PEAKED | KNITTED | BARE | SHADES | TIED;
const OUTFIT_COUNT = Object.keys(OUTFIT).length;

/** The seat table's key of the row at float `at`: its build and outfit flags, hang and cuts (the bits of the floats, mixed), not its colours or face. Allocates nothing. */
function seatKeyOf(rows: Float32Array, bits: Int32Array, at: number): number {
  let key = (rows[at + FLAGS_AT * 4]! | 0) & ~SEATLESS_FLAGS;
  key = Math.imul(key ^ bits[at + FLAGS_AT * 4 + 2]!, 0x9e3779b1);
  key = Math.imul(key ^ bits[at + FLAGS_AT * 4 + 3]!, 0x85ebca6b);
  key = Math.imul(key ^ bits[at + CUTS_AT * 4]!, 0xc2b2ae35);
  return Math.imul(key ^ bits[at + CUTS_AT * 4 + 1]!, 0x27d4eb2f);
}

const SEAT_TABLES = new WeakMap<object, Map<number, Float32Array>>();

/** The seat tables of every look the city dresses (each build, each outfit, police or not), made once for a body geometry: a frame only looks one up. A key met again is skipped: that two looks with different seats never share one is checked by the seat-table row in ragdoll-mesh.test.ts. */
function seatTablesOf(geometry: THREE.BufferGeometry): Map<number, Float32Array> {
  const own = geometry.getAttribute(KINDS_ATTRIBUTE);
  let tables = SEAT_TABLES.get(own);
  if (tables !== undefined) return tables;
  tables = new Map();
  const rows = new Float32Array(ROW_TEXELS * 4);
  const bits = new Int32Array(rows.buffer);
  for (const [woman, portly, age] of [[false, false, ADULT_AGE], [true, false, ADULT_AGE], [false, true, ADULT_AGE], [true, false, 0]] as const) {
    for (let outfit = 0; outfit < OUTFIT_COUNT; outfit++) {
      for (const cop of [false, true]) {
        dressRow(rows, 0, cop, { woman, portly, age, outfit, shirt: 0, pants: 0, hair: 0, hat: null, mustache: false });
        const key = seatKeyOf(rows, bits, 0);
        if (tables.has(key)) continue;
        const table = new Float32Array(SEAT_TABLE_SIZE);
        seatTableOf(geometry, rows, 0, table, 0);
        tables.set(key, table);
      }
    }
  }
  SEAT_TABLES.set(own, tables);
  return tables;
}

/** The farthest a lag moves a vertex of whole share against its own length: rising hair flares out too (`addSway`), and hair laid on the ground comes back up and goes aside (`layHair`). */
const SWAY_MOST = 2.3;
/** The farthest (m) hair that lags nowhere is moved to lie on the ground: as deep as it sinks in under a head that lies. */
const LAID_MOST = 0.07;
/** Room (m) the reach test leaves for the float32 points the triangles are tested on. */
const PICK_SLACK = 1e-3;

/** A patch with more triangles than this is halved: fewer make more balls to ask, more bring more skin along with each ball met. */
const PATCH_TRIANGLES = 16;
/** The bones a triangle's vertices hang on, at most. */
const PATCH_BONES = 3;
/** The arms whose armpits are turned halfway (`skinPoint`). */
const ARMS = [LEFT_ARM, RIGHT_ARM] as const;
/** A closed hand (`closeHand`) keeps its skin within this far (m) of its palm, and leaves what is this far (m) over it as it is. */
const CLOSED_HAND = 0.2;
const OVER_PALM = 0.08;

/**
 * A body's triangles in patches, each on the same bones and drawn in the same looks, for a ray to ask: a patch's vertices lie in a ball at rest, and posed they lie as near that ball as its bones carry it.
 * A patch that is halved comes before its halves, and `next` is the patch after them all: where to go on when the ray passes it.
 * Patch `p`, if it is not halved, has the triangles `firstTriangle[p]` to `firstTriangle[p + 1]` of `triangles` (the geometry's numbers), whose corners stand in `corners` in that order; one that is has none.
 */
type PickPatches = {
  count: number;
  next: Uint32Array;
  firstTriangle: Uint32Array;
  triangles: Uint32Array;
  corners: Uint32Array;
  /** The kinds its vertices are drawn on (`isDrawn`). */
  kinds: Int32Array;
  /** `PATCH_BONES` a patch, and how many of them it has. */
  bones: Uint8Array;
  boneCount: Uint8Array;
  /** Where the torso blends with an upper arm, 1 more than its place in `ARMS`; 1 where a closing hand moves it. */
  armpit: Uint8Array;
  hand: Uint8Array;
  /** The ball (x, y, z, radius) of each patch in the shape of each build. */
  balls: Map<string, Float32Array>;
  /** The greatest share a patch's vertices take of each `SITE`'s lag, and 1 where they take any. */
  sways: Float32Array;
  swings: Uint8Array;
  /** This pick's: the patches the ray comes near, what their vertices are skinned into, and the pick that skinned each vertex last. */
  met: Uint32Array;
  points: Float32Array;
  skinnedBy: Uint32Array;
  pick: number;
};

const PICK_PATCHES = new WeakMap<THREE.BufferGeometry, PickPatches>();

/** `geometry`'s pick tables, made once and shared by every mesh that draws it. */
function pickPatchesOf(geometry: THREE.BufferGeometry): PickPatches {
  let patches = PICK_PATCHES.get(geometry);
  if (patches === undefined) PICK_PATCHES.set(geometry, (patches = makePickPatches(geometry)));
  return patches;
}

function makePickPatches(geometry: THREE.BufferGeometry): PickPatches {
  const index = geometry.index!;
  const bones = floatsOf(geometry, BONES_ATTRIBUTE, VEC4);
  const kinds = floatsOf(geometry, KINDS_ATTRIBUTE, VEC4);
  const position = floatsOf(geometry, "position", 3);
  const patches = patchesOf(index, bones, kinds, position);
  const count = patches.length;
  const made: PickPatches = {
    count,
    next: Uint32Array.from(patches, (patch) => patch.next),
    firstTriangle: new Uint32Array(count + 1),
    triangles: new Uint32Array(index.count / 3),
    corners: new Uint32Array(index.count),
    kinds: Int32Array.from(patches, (patch) => patch.kinds),
    bones: new Uint8Array(count * PATCH_BONES),
    boneCount: Uint8Array.from(patches, (patch) => patch.bones.length),
    armpit: new Uint8Array(count),
    hand: new Uint8Array(count),
    balls: new Map(),
    sways: new Float32Array(count * SITES),
    swings: new Uint8Array(count),
    met: new Uint32Array(count),
    points: new Float32Array(position.length),
    skinnedBy: new Uint32Array(position.length / 3),
    pick: 0,
  };
  for (const [p, patch] of patches.entries()) {
    const from = made.firstTriangle[p]!;
    made.firstTriangle[p + 1] = from + (patch.isHalved ? 0 : patch.triangles.length);
    made.bones.set(patch.bones, p * PATCH_BONES);
    if (patch.isHalved) continue;
    made.triangles.set(patch.triangles, from);
    for (const [n, t] of patch.triangles.entries()) for (let k = 0; k < 3; k++) made.corners[3 * (from + n) + k] = index.getX(3 * t + k);
  }
  markPatches(made, bones, kinds, position);
  made.balls.set("position", restBalls(made, position, 3));
  for (const name of [SHAPE_WOMAN_ATTRIBUTE, SHAPE_PORTLY_ATTRIBUTE]) made.balls.set(name, restBalls(made, floatsOf(geometry, name, VEC4), VEC4));
  return made;
}

/** Whether patch `p` is halved: it has no triangles of its own, and its halves are `p + 1` and the one after that. */
const isHalved = ({ firstTriangle }: PickPatches, p: number): boolean => firstTriangle[p + 1] === firstTriangle[p];

/** Fills in what moves each patch besides its bones: the last first, so that a halved one takes it from its halves. */
function markPatches(made: PickPatches, bones: Float32Array, kinds: Float32Array, position: Float32Array): void {
  const { firstTriangle, corners, next, armpit, hand, sways, swings } = made;
  const palm = palmRest(BUILD.MAN, _o).y;
  for (let p = made.count - 1; p >= 0; p--) {
    if (isHalved(made, p)) {
      for (const half of [p + 1, next[p + 1]!]) {
        armpit[p] = Math.max(armpit[p]!, armpit[half]!);
        hand[p] = Math.max(hand[p]!, hand[half]!);
        swings[p] = Math.max(swings[p]!, swings[half]!);
        for (let site = 0; site < SITES; site++) sways[p * SITES + site] = Math.max(sways[p * SITES + site]!, sways[half * SITES + site]!);
      }
      continue;
    }
    for (let at = 3 * firstTriangle[p]!; at < 3 * firstTriangle[p + 1]!; at++) {
      const i = corners[at]!;
      const arm = bones[i * VEC4 + 1]!;
      if (blendsTorsoAndArm(bones[i * VEC4]!, arm, bones[i * VEC4 + 2]!)) armpit[p] = arm === LEFT_ARM ? 1 : 2;
      if ((bones[i * VEC4] === HOLDING || arm === HOLDING) && position[3 * i + 1]! < palm + OVER_PALM) hand[p] = 1;
      for (let lane = 0; lane < LANE_FIRST.length; lane++) {
        const named = kinds[i * VEC4 + 2 + lane]!;
        if (named % 2 === 0) continue;
        const site = p * SITES + LANE_FIRST[lane]! + Math.floor(named / 2);
        sways[site] = Math.max(sways[site]!, named % 2);
        swings[p] = 1;
      }
    }
  }
}

type Lot = { triangles: number[]; bones: number[]; kinds: number };
type Patch = Lot & { isHalved: boolean; next: number };

/** The triangles of `index` by the bones they hang on and the kinds they are drawn on, each lot halved across its longest side until it is small enough: a lot, then its halves. */
function patchesOf(index: THREE.BufferAttribute, bones: Float32Array, kinds: Float32Array, position: Float32Array): Patch[] {
  const count = index.count / 3;
  const lots = new Map<number, Lot>();
  /** Three times each triangle's middle. */
  const middles = new Float32Array(count * 3);
  for (let t = 0; t < count; t++) {
    let on = 0;
    for (let k = 0; k < 3; k++) {
      const i = index.getX(3 * t + k);
      if (bones[i * VEC4 + 2]! < 1) on |= 1 << bones[i * VEC4]!;
      if (bones[i * VEC4 + 2]! > 0) on |= 1 << bones[i * VEC4 + 1]!;
      for (let axis = 0; axis < 3; axis++) middles[3 * t + axis]! += position[3 * i + axis]!;
    }
    const drawnOn = kinds[index.getX(3 * t) * VEC4 + 1]!;
    const key = drawnOn * (1 << PARTS.length) + on;
    const lot = lots.get(key);
    if (lot === undefined) lots.set(key, { triangles: [t], bones: Array.from(PARTS, (_, bone) => bone).filter((bone) => ((on >> bone) & 1) === 1), kinds: drawnOn });
    else lot.triangles.push(t);
  }
  const patches: Patch[] = [];
  const add = (lot: Lot): void => {
    const { triangles } = lot;
    const patch: Patch = { ...lot, isHalved: triangles.length > PATCH_TRIANGLES, next: patches.length + 1 };
    patches.push(patch);
    if (!patch.isHalved) return;
    const spans = [0, 1, 2].map((axis) => {
      let low = Infinity;
      let high = -Infinity;
      for (const t of triangles) {
        low = Math.min(low, middles[3 * t + axis]!);
        high = Math.max(high, middles[3 * t + axis]!);
      }
      return high - low;
    });
    const axis = spans.indexOf(Math.max(...spans));
    triangles.sort((a, b) => middles[3 * a + axis]! - middles[3 * b + axis]!);
    const half = triangles.length >> 1;
    add({ ...lot, triangles: triangles.slice(0, half) });
    add({ ...lot, triangles: triangles.slice(half) });
    patch.next = patches.length;
  };
  for (const lot of lots.values()) add(lot);
  return patches;
}

/** The ball (x, y, z, radius) round each patch's vertices in `shape`: a halved one's round the balls of its halves. */
function restBalls(made: PickPatches, shape: Float32Array, size: number): Float32Array {
  const { firstTriangle, corners, next } = made;
  const balls = new Float32Array(made.count * 4);
  const box = new THREE.Box3();
  const ball = new THREE.Sphere();
  const other = new THREE.Sphere();
  const at = new THREE.Vector3();
  for (let p = made.count - 1; p >= 0; p--) {
    if (isHalved(made, p)) {
      const [a, b] = [(p + 1) * 4, next[p + 1]! * 4];
      ball.set(ball.center.fromArray(balls, a), balls[a + 3]!).union(other.set(other.center.fromArray(balls, b), balls[b + 3]!));
    } else {
      box.makeEmpty();
      for (let n = 3 * firstTriangle[p]!; n < 3 * firstTriangle[p + 1]!; n++) box.expandByPoint(at.fromArray(shape, corners[n]! * size));
      box.getCenter(ball.center);
      let far = 0;
      for (let n = 3 * firstTriangle[p]!; n < 3 * firstTriangle[p + 1]!; n++) far = Math.max(far, at.fromArray(shape, corners[n]! * size).distanceToSquared(ball.center));
      ball.radius = Math.sqrt(far);
    }
    ball.center.toArray(balls, p * 4);
    balls[p * 4 + 3] = ball.radius;
  }
  return balls;
}

/** `lineToSegment`'s answer (m²): a decimal handed back by a call V8 does not inline is boxed. */
const _apart = new Float64Array(1);
const _fromA = new THREE.Vector3();
const _fromB = new THREE.Vector3();

/** Into `_apart`, how near (m², squared) the whole line of `ray` (its direction a unit) comes to the segment from `a` to `b`: looked at along the ray, how far its origin is from the segment. Never more than the ray itself comes. */
function lineToSegment(ray: THREE.Ray, a: THREE.Vector3, b: THREE.Vector3): void {
  _fromA.copy(a).sub(ray.origin);
  _fromA.addScaledVector(ray.direction, -_fromA.dot(ray.direction));
  _fromB.copy(b).sub(ray.origin);
  _fromB.addScaledVector(ray.direction, -_fromB.dot(ray.direction)).sub(_fromA);
  const long = _fromB.lengthSq();
  const share = long > 0 ? Math.max(0, Math.min(1, -_fromA.dot(_fromB) / long)) : 0;
  _apart[0] = _fromA.addScaledVector(_fromB, share).lengthSq();
}

/** The ray asked, in the frame of each part as it is posed (its origin, then its direction); how far (m) each `SITE` lags; and how far each of `ARMS`' halfway turn takes what is 1 m from the shoulder off where the torso has it. */
const RAY_FLOATS = 6;
const _inPart = new Float64Array(PARTS.length * RAY_FLOATS);
const _lag = new Float64Array(SITES);
const _halfTurn = new Float64Array(ARMS.length);

/**
 * Every dummy in one instanced draw: one continuous body per slot (`dummyGeometry`), skinned in the vertex shader from the slot's ten
 * part poses (`pose`) and coloured by its look (`dress`). Only slots with somebody to see are drawn, in their order (`pack`); whoever asks this mesh, a ray's `instanceId` too, means the slot.
 */
export class DummyMesh extends THREE.InstancedMesh<THREE.BufferGeometry, THREE.MeshStandardMaterial> {
  /** Slots with a dummy out, a bit each. */
  private shown = 0;
  /** A bit a slot: its dummy is posed but not drawn (`veil`), from its first pose on. */
  private veiledSlots = 0;
  /** The slots drawn, a bit each: out, not veiled, a person's. How many they are, and per slot which instance shows it. */
  private drawnSlots = 0;
  private packed = 0;
  private readonly instanceOf: Uint8Array;
  /** Every slot's row of bone transforms (translation, rotation: `PARTS` rest to pose), role colours, flags and what trails the body. */
  private readonly rows: Float32Array;
  private readonly soft: SoftSprings;
  /** Drawn too far off or too coarsely for anything to sway on it (the street body). */
  rigid = false;
  /** Out in the open: the wind and the speed they go at pull at hair and hems. */
  outdoors = true;
  private readonly watch: DummyEyes;
  /** A bit a slot: its head was posed, and its eyes with it, since the last draw. */
  private headsPosed = 0;
  /** The frame (`FIGURE_TIME`) last jiggled in: a mesh is drawn several times in one. */
  private jiggled = 0;
  private readonly dolls: THREE.DataTexture;
  /** Per slot, its row's span in `rows` (floats), kept to hand three's update ranges without making one a frame. */
  private readonly rowRanges: { start: number; count: number }[];
  /** The first `sprayedSlots` slots' sprays (`PERSON_SPRAY`), one bitmap's rows per slot, slot 0 lowest; null on a mesh whose slots wear none, which samples `BARE_SPRAY`. */
  private readonly sprayRgba: Uint8Array | null;
  private readonly sprayAtlas: THREE.DataTexture;
  /** The slot whose head and torso the camera does not see (-1: none): a first-person eye stands in that dummy. Its shadow keeps them. */
  readonly viewHidden = { value: -1 };
  /** Per slot, its seat table (`seatTableOf`), made when first asked after it was dressed. */
  readonly seatTables: Float32Array;
  private readonly rowBits: Int32Array;
  private readonly seatMade: Uint8Array;
  /** Per slot, how tall whoever it is dressed as is to a grown-up. */
  private readonly statures: Float32Array;
  /** Per slot, whose body is posed in it: a cat's or dog's is not drawn here (`AnimalArt` draws it, by `animalIn` and `partPose`) and is picked by its boxes; and its look word. */
  private readonly rigs: Rig[];
  private readonly words: Uint32Array;
  /** Per slot, how much higher (m) than its pose it is drawn (`lift`). */
  private readonly lifts: Float32Array;
  /** Per slot, how its pose is drawn (`sizeAbout`): times what, then moved by (x, y, z) m. */
  private readonly sized: Float32Array;

  /**
   * `sprayed`: its slots wear sprays (`spray`: the thrown drivers, the garage's); the course's figures wear none and hold no atlas.
   * `sprayedSlots`: how many of its first slots the atlas holds sprays of (the rest draw none): the dummy pool holds four, whatever it grows to.
   * `geometry`: `dummyGeometry` or a view of it on the same attributes (`seatedGeometry`).
   */
  constructor(slots: number, sprayed = false, geometry: THREE.BufferGeometry = dummyGeometry(), sprayedSlots = slots) {
    super(geometry, new THREE.MeshStandardMaterial({ roughness: 0.8, metalness: 0 }), slots);
    this.rows = new Float32Array(slots * ROW_TEXELS * 4);
    this.rowBits = new Int32Array(this.rows.buffer);
    this.seatTables = new Float32Array(slots * SEAT_TABLE_SIZE);
    this.seatMade = new Uint8Array(slots);
    this.instanceOf = new Uint8Array(slots);
    this.statures = new Float32Array(slots);
    this.rigs = new Array<Rig>(slots).fill(PERSON);
    this.words = new Uint32Array(slots);
    this.lifts = new Float32Array(slots);
    this.sized = Float32Array.from({ length: slots * SIZED }, (_, at) => (at % SIZED === 0 ? 1 : 0));
    this.soft = new SoftSprings(slots);
    this.watch = new DummyEyes(slots);
    this.dolls = new THREE.DataTexture(this.rows, ROW_TEXELS, slots, THREE.RGBAFormat, THREE.FloatType);
    this.rowRanges = Array.from({ length: slots }, (_, s) => ({ start: s * ROW_TEXELS * 4, count: ROW_TEXELS * 4 }));
    this.sprayRgba = sprayed ? new Uint8Array(PERSON_SPRAY.w * PERSON_SPRAY.h * 4 * sprayedSlots) : null;
    this.sprayAtlas = this.sprayRgba ? sprayAtlas(this.sprayRgba, sprayedSlots) : BARE_SPRAY;
    this.customDepthMaterial = new THREE.MeshDepthMaterial();
    applyDolls(this.customDepthMaterial, this.dolls, false, this.viewHidden);
    applyDolls(this.material, this.dolls, true, this.viewHidden);
    // The posed body is wherever its parts are: nothing to cull against, and the instance transforms only hide.
    this.frustumCulled = false;
    this.userData.changesPlaces = true;
    applySpray(this.material, sprayUniforms(PERSON_SPRAY, this.sprayAtlas, this.sprayRgba ? sprayedSlots : 1, sprayed ? { map: personSprayDepthTexture() } : null), "", "vSprayP = position;\nvSprayN = normal;\nvSprayRow = float(dollSlot);", sprayed ? "dummy-depth" : "dummy", this.dolls);
    this.material.addEventListener("dispose", () => {
      if (this.sprayAtlas !== BARE_SPRAY) this.sprayAtlas.dispose();
      this.dolls.dispose();
      this.customDepthMaterial!.dispose();
    });
    for (let s = 0; s < slots; s++) {
      this.setMatrixAt(s, HIDDEN);
      this.dress(s, false, { woman: false, shirt: 0x2b2d32, pants: JEANS, hair: 0x2a1d15, hat: null, mustache: false });
    }
    this.count = 0;
    // The shadow pass, when there is one, draws first: whichever pass comes first in a frame jiggles, so one upload serves both.
    this.onBeforeRender = this.onBeforeShadow = () => {
      this.jiggleOnce();
      this.uploadDrawnRows();
    };
  }

  /** The next upload of the bone texture takes the rows of the slots drawn, and those that name them (`SLOT_AT`), and no others. One range a row: three's partial upload copies a range along one row. Nothing drawn: a whole upload, if one is due. */
  private uploadDrawnRows(): void {
    const ranges = this.dolls.updateRanges;
    ranges.length = 0;
    for (let s = 0; s < 32 - Math.clz32(this.drawnSlots); s++) if (s < this.packed || ((this.drawnSlots >> s) & 1) === 1) ranges.push(this.rowRanges[s]!);
  }

  /** One past the highest slot with a dummy out, drawn here or not (an animal, a veiled one): 0 while nobody is out. */
  get end(): number {
    return 32 - Math.clz32(this.shown);
  }

  /** The frame's jiggle, unless an earlier pass had it. */
  private jiggleOnce(): void {
    if (this.jiggled === FIGURE_TIME.frame) return;
    this.jiggled = FIGURE_TIME.frame;
    // The whole frame, however slow: the bodies moved on for all of it, and a shorter step would see them go faster than they do.
    this.jiggle(FIGURE_TIME.dt);
  }

  /** Everybody out stepped `dt` wall seconds, slowed by `FIGURE_TIME`. The rows upload only when something moved. */
  jiggle(dt: number): void {
    dt *= FIGURE_TIME.scale;
    this.watch.advance(this.end, dt);
    let moved = false;
    if (dt > 0) this.soft.begin(dt);
    for (let s = 0; s < this.end; s++) {
      if (((this.shown >> s) & 1) === 0) continue;
      if (((this.headsPosed >> s) & 1) === 0) moved = this.watch.step(this.rows, s) || moved;
      const share = this.rigid ? 0 : swayShown(this.rows, s * ROW_TEXELS * 4);
      if (share === 0) moved = this.soft.settle(this.rows, s) || moved;
      else if (dt > 0 || this.soft.unplaced(s)) moved = this.soft.step(this.rows, s, share, this.outdoors) || moved;
    }
    this.headsPosed = 0;
    if (moved) this.dolls.needsUpdate = true;
  }

  /** Slot `s`'s clothes, face and build from `look` (`dressRow`), or (`cop`) a police uniform over the driver's own hair and face. */
  dress(s: number, cop: boolean, look: DriverLook): void {
    const at = s * ROW_TEXELS * 4;
    dressRow(this.rows, at, cop, look);
    writePerson(this.rows, at, look);
    this.statures[s] = statureOf(look);
    this.rigs[s] = rigOfLook(look);
    this.words[s] = look.who ?? 0;
    this.seatMade[s] = 0;
    this.soft.settle(this.rows, s);
    this.soft.dress(this.rows, s);
    // Figures with no number of their own (the guards) share one: the slot sets their blinks apart.
    this.watch.settle(s, hash16(look.who ?? look.face ?? 0, s));
    this.watch.step(this.rows, s);
    this.dolls.needsUpdate = true;
  }

  /** Slot `s` wears `spray`'s paint (a `PERSON_SPRAY` bitmap), or none. Only a `sprayed` mesh's first `sprayedSlots` slots wear any: a slot past them stays bare, painted or cleared (a city's crash fills more, and a throw here lost the whole step). */
  spray(s: number, spray: SprayBitmap | null): void {
    if (!this.sprayRgba) throw new Error("DummyMesh.spray on a mesh built without sprays");
    const at = s * PERSON_SPRAY.w * PERSON_SPRAY.h * 4;
    if (at >= this.sprayRgba.length) return;
    if (spray) this.sprayRgba.set(spray.rgba, at);
    else this.sprayRgba.fill(0, at, at + PERSON_SPRAY.w * PERSON_SPRAY.h * 4);
    this.sprayAtlas.needsUpdate = true;
  }

  /** Slot `s`'s body part `k` at pose `p`, `q`: the bone the skin blends its vertices from (translation `p - q c`, so the part's centre `c` standing lands on `p`). */
  pose(s: number, k: number, p: THREE.Vector3, q: THREE.Quaternion): void {
    if (((this.shown >> s) & 1) === 0) {
      this.shown |= 1 << s;
      this.place(s);
    }
    // On every pose: a warm-up's draw seats the drivers into a pool it then empties again (`fillEmpty`), and no slot is new after that.
    this.count = this.packed;
    const c = PARTS[k]!.c;
    _o.set(c[0], c[1], c[2]).applyQuaternion(q);
    const at = (s * ROW_TEXELS + 2 * k) * 4;
    this.rows[at] = p.x - _o.x;
    this.rows[at + 1] = p.y - _o.y;
    this.rows[at + 2] = p.z - _o.z;
    // A hand posed anew is open (`closeHand`).
    this.rows[at + 3] = 0;
    this.rows[at + 4] = q.x;
    this.rows[at + 5] = q.y;
    this.rows[at + 6] = q.z;
    this.rows[at + 7] = q.w;
    if (k === HEAD) {
      this.headsPosed |= 1 << s;
      this.watch.step(this.rows, s);
    }
    this.dolls.needsUpdate = true;
  }

  /** Slot `s`'s whole body, as posed, drawn as big as whoever it is dressed as is (`statureOf`) about the world point (x, y, z): its feet, or what it sits or lies on. Once a frame with its pose; a slot nobody sizes is drawn as posed. */
  sizeAbout(s: number, x: number, y: number, z: number): void {
    if (!this.isSized(s)) return;
    const size = this.statures[s]!;
    const at = s * SIZED;
    this.sized[at] = size;
    this.sized[at + 1] = x * (1 - size);
    this.sized[at + 2] = y * (1 - size);
    this.sized[at + 3] = z * (1 - size);
    if (((this.shown >> s) & 1) === 1) this.place(s);
  }

  /** Slot `s`'s whole body, as posed, is drawn `up` m higher, and all that asks where it is drawn (a hand's thing, a pick, his own eyes) is told so. */
  lift(s: number, up: number): void {
    if (this.lifts[s] === Math.fround(up)) return;
    this.lifts[s] = up;
    if (((this.shown >> s) & 1) === 1) this.place(s);
  }

  /** Slot `s`, posed this frame, is lit as the room it is in is (`RoomPeople.lightOf`). */
  light(s: number, packed: number): void {
    this.rows[s * ROW_TEXELS * 4 + ROOM_LANE] = packed;
  }

  /** How much higher (m) than its pose slot `s` is drawn. */
  raised(s: number): number {
    return this.lifts[s]!;
  }

  /** Slot `s`'s whole body, as posed, moved on (`dx`, `dz`) m. */
  slide(s: number, dx: number, dz: number): void {
    const size = this.sized[s * SIZED]!;
    for (let k = 0; k < PARTS.length; k++) {
      const at = (s * ROW_TEXELS + 2 * k) * 4;
      this.rows[at] = this.rows[at]! + dx / size;
      this.rows[at + 2] = this.rows[at + 2]! + dz / size;
    }
    this.dolls.needsUpdate = true;
  }

  /** Whether slot `s` holds somebody who is not as tall as a grown-up, or is still drawn as one who was not. */
  isSized(s: number): boolean {
    return this.statures[s] !== 1 || this.sized[s * SIZED] !== 1;
  }

  /** The look word of the cat or dog lying or flung in slot `s`, 0 when there is none to draw. */
  animalIn(s: number): number {
    return ((this.shown >> s) & 1) === 1 && ((this.veiledSlots >> s) & 1) === 0 && this.rigs[s] !== PERSON ? this.words[s]! : 0;
  }

  /** How tall whoever is in slot `s` is to a grown-up (`statureOf`). */
  statureIn(s: number): number {
    return this.statures[s]!;
  }

  /** Whether somebody is posed in slot `s` and nothing else draws him. */
  isPosed(s: number): boolean {
    return ((this.shown >> s) & 1) === 1 && ((this.veiledSlots >> s) & 1) === 0;
  }

  /** The half sizes (m) of slot `s`'s part `k`, into `out`. */
  partHalf(s: number, k: number, out: THREE.Vector3): void {
    out.fromArray(this.rigs[s]!.parts[k]!.h).multiplyScalar(this.statures[s]!);
  }

  /** The middle (world) and turn of slot `s`'s part `k` as posed now, into `p` and `q`. */
  partPose(s: number, k: number, p: THREE.Vector3, q: THREE.Quaternion): void {
    this.partPoint(s, k, _rest.fromArray(PARTS[k]!.c), p);
    q.fromArray(this.rows, (s * ROW_TEXELS + 2 * k) * 4 + 4);
  }

  /** A door of `doors`, `shut` that far, round whoever is posed in slot `s`: a box in the frame of the torso, so he may lie. */
  door(s: number, doors: FadeDoors, shut: number): void {
    this.partPose(s, 0, _doorAt, _doorTurn);
    doors.add(_doorAt.add(_doorFeet.set(0, -DOOR_FEET, 0).applyQuaternion(_doorTurn)), _doorTurn, DOOR_BOX, shut);
  }

  /** Slot `s`, somebody out in it, is drawn at its size and move, or not while it is veiled or no person's. */
  private place(s: number): void {
    const isDrawn = ((this.veiledSlots >> s) & 1) === 0 && this.rigs[s] === PERSON;
    const drawn = isDrawn ? this.drawnSlots | (1 << s) : this.drawnSlots & ~(1 << s);
    if (drawn !== this.drawnSlots) this.pack(drawn);
    else if (isDrawn) this.writeMatrix(s);
  }

  /** The draw shows the slots `drawn` (a bit each) and no others: an instance each, lowest first, with the slot's matrix and its number (`SLOT_AT`). */
  private pack(drawn: number): void {
    this.drawnSlots = drawn;
    this.packed = 0;
    for (let s = 0; s < 32 - Math.clz32(drawn); s++) {
      if (((drawn >> s) & 1) === 0) continue;
      this.rows[(this.packed * ROW_TEXELS + SLOT_AT) * 4 + 3] = s;
      this.instanceOf[s] = this.packed++;
      this.writeMatrix(s);
    }
    // The warm-up draws one instance of an empty mesh: nobody.
    if (this.packed === 0) this.setMatrixAt(0, HIDDEN);
    this.count = this.packed;
    this.instanceMatrix.needsUpdate = true;
    this.dolls.needsUpdate = true;
  }

  /** The matrix of the instance that shows slot `s`: its size and move. */
  private writeMatrix(s: number): void {
    const matrix = this.instanceMatrix.array;
    const to = this.instanceOf[s]! * 16;
    const from = s * SIZED;
    matrix[to] = this.sized[from]!;
    matrix[to + 5] = this.sized[from]!;
    matrix[to + 10] = this.sized[from]!;
    matrix[to + 12] = this.sized[from + 1]!;
    matrix[to + 13] = this.sized[from + 2]! + this.lifts[s]!;
    matrix[to + 14] = this.sized[from + 3]!;
    this.instanceMatrix.needsUpdate = true;
  }

  /** The matrix slot `s` is drawn with, into `matrix`: all zero but its last while it is not drawn. */
  override getMatrixAt(s: number, matrix: THREE.Matrix4): THREE.Matrix4 {
    return ((this.drawnSlots >> s) & 1) === 1 ? super.getMatrixAt(this.instanceOf[s]!, matrix) : matrix.copy(HIDDEN);
  }

  /** Point `p` (the mesh's frame) of slot `s`'s pose moved to where it is drawn, by the slot's size. */
  private drawnAt(s: number, p: THREE.Vector3): THREE.Vector3 {
    const at = s * SIZED;
    if (this.sized[at] !== 1) p.multiplyScalar(this.sized[at]!).add(_o.fromArray(this.sized, at + 1));
    p.y += this.lifts[s]!;
    return p;
  }

  /** Point `p` (the mesh's frame) of slot `s` as drawn moved back to where its pose has it. */
  private posedAt(s: number, p: THREE.Vector3): THREE.Vector3 {
    const at = s * SIZED;
    p.y -= this.lifts[s]!;
    if (this.sized[at] !== 1) p.sub(_o.fromArray(this.sized, at + 1)).divideScalar(this.sized[at]!);
    return p;
  }

  /** Slot `s`'s eyes turned in its head by `yaw` (toward its +x) and `pitch` (down) rad: the face print's irises shift by them, and wander about there when they are `isIdle` (on nothing). Its row has them from the head's next pose, or the next draw without one: stepped here too, posing a crowd boxed 2.7 KB a frame. Hiding or dressing the slot centres them. */
  eyes(s: number, yaw: number, pitch: number, isIdle = false): void {
    this.watch.turn(s, yaw, pitch, isIdle);
  }

  /** How whoever is in slot `s` keeps his eyes (`EYES_KEPT`), until he is dressed again. */
  keepEyes(s: number, kept: number): void {
    this.watch.keep(s, kept);
  }

  hide(s: number): void {
    this.shown &= ~(1 << s);
    this.veiledSlots &= ~(1 << s);
    this.sized.fill(0, s * SIZED, (s + 1) * SIZED);
    this.sized[s * SIZED] = 1;
    this.lifts[s] = 0;
    const drawn = this.drawnSlots & ~(1 << s);
    if (drawn !== this.drawnSlots) this.pack(drawn);
    this.soft.settle(this.rows, s);
    this.watch.turn(s, 0, 0, true);
  }

  /** Slot `s` casts no shadow and is not drawn while `veiled`, though it is still posed and picked. The slot's next dummy is drawn. */
  veil(s: number, veiled: boolean): void {
    if ((((this.veiledSlots >> s) & 1) === 1) === veiled) return;
    this.veiledSlots ^= 1 << s;
    if (((this.shown >> s) & 1) === 1) this.place(s);
  }

  /** Point `rest` of the standing body (m), carried by slot `s`'s part `k` as posed now, in the world, into `out`. */
  partPoint(s: number, k: number, rest: THREE.Vector3, out: THREE.Vector3): THREE.Vector3 {
    const at = (s * ROW_TEXELS + 2 * k) * 4;
    out.copy(rest).applyQuaternion(_q.fromArray(this.rows, at + 4)).add(_o.fromArray(this.rows, at));
    return this.drawnAt(s, out).applyMatrix4(this.matrixWorld);
  }

  /** The middle of the holding palm's skin of slot `s` as it stands at rest, into `out`; and how much shorter (m) that arm is than the rig's. */
  palmRest(s: number, out: THREE.Vector3): void {
    palmRest(this.flagsOf(s), out);
  }

  armShort(s: number): number {
    return armShort(this.flagsOf(s));
  }

  /** How far (m, at a grown-up's size) the lips of slot `s` lie under a grown-up's. */
  lipsLow(s: number): number {
    const years = this.rows[(s * ROW_TEXELS + PERSON_AT) * 4 + 2]!;
    return years < UNDER_AGE ? lipsLow((this.flagsOf(s) & BUILD.GIRL) !== 0, years) : 0;
  }

  /** The hand that holds things of slot `s`, as posed now, is closed round thing `id` (`HeldItem.round`), whose axis is the unit `axis` in the world, until it is posed again. */
  closeHand(s: number, id: number, axis: THREE.Vector3): void {
    const row = s * ROW_TEXELS;
    _o.copy(axis).applyQuaternion(_q.fromArray(this.rows, (row + CLOSED_AT + 1) * 4).conjugate());
    // An axis along the hand's own length or thickness has no lean: the hand closes round one it can close round.
    const toThumb = Math.max(LEAST_TO_THUMB, Math.abs(_o.z)) * (_o.z < 0 ? -1 : 1);
    const leanOut = _o.x / toThumb;
    const leanUp = _o.y / toThumb;
    // What a hand's breadth sees of a leaning round thing is an oval, this much longer than its radius.
    this.rows[(row + CLOSED_AT) * 4 + 3] = heldItem(id).round * Math.sqrt(1 + leanOut * leanOut + leanUp * leanUp);
    this.rows[(row + LEAN_OUT_AT) * 4 + 3] = leanOut;
    this.rows[(row + LEAN_UP_AT) * 4 + 3] = leanUp;
    this.dolls.needsUpdate = true;
  }

  /** Vertex `i` of slot `s` as posed now (what sways too) into `out`; false when the slot's build does not draw it. */
  posed(s: number, i: number, out: THREE.Vector3): boolean {
    const flags = this.flagsOf(s);
    const shape = shapeOf(flags);
    return this.posedFrom(s, i, flags, floatsOf(this.geometry, shape, shapeSize(shape)), shapeSize(shape), floatsOf(this.geometry, KINDS_ATTRIBUTE, VEC4), floatsOf(this.geometry, BONES_ATTRIBUTE, VEC4), out);
  }

  /** `posed` over the attributes' own arrays, read raw: three's per-item getters box each double they return when they are not inlined (about 100 B a vertex). */
  private posedFrom(s: number, i: number, flags: number, shape: Float32Array, size: number, kinds: Float32Array, bones: Float32Array, out: THREE.Vector3): boolean {
    if (!isDrawn(kinds[i * VEC4 + 1]!, flags)) return false;
    _o.set(shape[i * size]!, shape[i * size + 1]!, shape[i * size + 2]!);
    const closed = this.rows[(s * ROW_TEXELS + CLOSED_AT) * 4 + 3]!;
    if (closed > 0 && (bones[i * VEC4 + 2]! < 0.5 ? bones[i * VEC4]! : bones[i * VEC4 + 1]!) === HOLDING) closeHand(_o, flags, closed, this.rows[(s * ROW_TEXELS + LEAN_OUT_AT) * 4 + 3]!, this.rows[(s * ROW_TEXELS + LEAN_UP_AT) * 4 + 3]!);
    _sway.set(0, 0, 0);
    addSway(this.rows, s, 0, kinds, i * VEC4 + 2, _o, _sway);
    addSway(this.rows, s, 1, kinds, i * VEC4 + 2, _o, _sway);
    skinPoint(this.rows, s, bones, i * VEC4, _o, out);
    out.add(_sway.applyQuaternion(_q.fromArray(this.rows, s * ROW_TEXELS * 4 + 4)));
    layHair(this.rows, s, kinds, i * VEC4 + 2, _o, out);
    return true;
  }

  /** Makes this body geometry's seat tables now, so no frame has to: the crowd calls it as it builds its meshes (a pool that seats nobody on a stoop never pays). */
  warmSeats(): void {
    seatTablesOf(this.geometry);
  }

  /** Makes this body geometry's pick tables now, so the first shot does not: called where a scene's bodies can be shot, since a mesh nobody shoots needs none. */
  warmPicks(): void {
    pickPatchesOf(this.geometry);
  }

  /** Where slot `s`'s seat table starts in `seatTables` (made now if it was not since it was dressed): what a stoop sitter's hips must stand over and clear. */
  seatAt(s: number): number {
    this.makeSeatTable(s);
    return s * SEAT_TABLE_SIZE;
  }

  private makeSeatTable(s: number): void {
    if (this.seatMade[s] === 1) return;
    const table = seatTablesOf(this.geometry).get(seatKeyOf(this.rows, this.rowBits, s * ROW_TEXELS * 4));
    if (table === undefined) throw new Error(`slot ${s} is dressed in a look whose seat table was not made at construction (${OUTFIT_COUNT} outfits x 3 builds x police)`);
    this.seatTables.set(table, s * SEAT_TABLE_SIZE);
    this.seatMade[s] = 1;
  }

  /** Slot `s`'s colour for `role` (linear) into `into`. */
  colourOf(s: number, role: number, into: THREE.Color): THREE.Color {
    return into.fromArray(this.rows, s * ROW_TEXELS * 4 + (PALETTE_AT + role) * 4);
  }

  private flagsOf(s: number): number {
    return this.rows[(s * ROW_TEXELS + FLAGS_AT) * 4]!;
  }

  /** `_local` (the ray in the mesh's frame) as slot `s`'s pose meets it, before its size, in `_own`: a size is the same every way, so the direction stays. */
  private ownRay(s: number): THREE.Ray {
    _own.direction.copy(_local.direction);
    this.posedAt(s, _own.origin.copy(_local.origin));
    return _own;
  }

  /** Whether `ray` (the slot's own, `ownRay`) crosses the sphere slot `s`'s posed body lies within. */
  private crosses(s: number, ray: THREE.Ray): boolean {
    const at = s * ROW_TEXELS * 4;
    _reach.center.set(PARTS[0].c[0], PARTS[0].c[1], PARTS[0].c[2]).applyQuaternion(_q.fromArray(this.rows, at + 4)).add(_o.fromArray(this.rows, at));
    return ray.intersectsSphere(_reach);
  }

  /** The first point of slot `s`'s boxes that `ray` (the slot's own, `ownRay`) meets, into `_at`; false when it passes them all. */
  private meetsBox(s: number, ray: THREE.Ray): boolean {
    const { parts } = this.rigs[s]!;
    let nearest = Infinity;
    for (let k = 0; k < parts.length; k++) {
      const at = (s * ROW_TEXELS + 2 * k) * 4;
      _q.fromArray(this.rows, at + 4);
      _o.fromArray(PARTS[k]!.c).applyQuaternion(_q);
      _o.x += this.rows[at]!;
      _o.y += this.rows[at + 1]!;
      _o.z += this.rows[at + 2]!;
      _box.max.fromArray(parts[k]!.h);
      _box.min.copy(_box.max).negate();
      _part.direction.copy(ray.direction).applyQuaternion(_q.conjugate());
      _part.origin.copy(ray.origin).sub(_o).applyQuaternion(_q);
      if (_part.intersectBox(_box, _va) === null) continue;
      const far = _va.distanceToSquared(_part.origin);
      if (far >= nearest) continue;
      nearest = far;
      _at.copy(_va).applyQuaternion(_q.conjugate()).add(_o);
    }
    return nearest < Infinity;
  }

  /** Fills `_inPart`, `_lag` and `_halfTurn` for slot `s` and `ray` (the slot's own, `ownRay`). */
  private aimParts(s: number, ray: THREE.Ray): void {
    for (let k = 0; k < PARTS.length; k++) {
      const at = (s * ROW_TEXELS + 2 * k) * 4;
      _q.fromArray(this.rows, at + 4).conjugate();
      _va.copy(ray.origin).sub(_o.fromArray(this.rows, at)).applyQuaternion(_q);
      _vb.copy(ray.direction).applyQuaternion(_q);
      _inPart[k * RAY_FLOATS] = _va.x;
      _inPart[k * RAY_FLOATS + 1] = _va.y;
      _inPart[k * RAY_FLOATS + 2] = _va.z;
      _inPart[k * RAY_FLOATS + 3] = _vb.x;
      _inPart[k * RAY_FLOATS + 4] = _vb.y;
      _inPart[k * RAY_FLOATS + 5] = _vb.z;
    }
    for (let site = 0; site < SITES; site++) _lag[site] = _sway.fromArray(this.rows, (s * ROW_TEXELS + ORBS_AT + site) * 4).length();
    // Two turns whose dot is cos(a / 2) are the angle a apart, and halfway is a / 2 from either: a chord of 2 sin(a / 4).
    _q.fromArray(this.rows, s * ROW_TEXELS * 4 + 4);
    for (let arm = 0; arm < ARMS.length; arm++) _halfTurn[arm] = Math.sqrt(2 * Math.max(0, 1 - Math.abs(_q.dot(_armTurn.fromArray(this.rows, (s * ROW_TEXELS + 2 * ARMS[arm]!) * 4 + 4)))));
  }

  /** The patches of person `s` that `ray` (the slot's own, `ownRay`) may meet as he is posed now, their numbers into `met` and their vertices skinned into `points`: how many. */
  private skinMet(s: number, ray: THREE.Ray, patches: PickPatches): number {
    this.aimParts(s, ray);
    const flags = this.flagsOf(s);
    const name = shapeOf(flags);
    const { next, kinds, bones, boneCount, armpit, hand, sways, swings, met } = patches;
    const balls = patches.balls.get(name)!;
    const isClosed = this.rows[(s * ROW_TEXELS + CLOSED_AT) * 4 + 3]! > 0;
    let count = 0;
    for (let p = 0, after = 0; p < patches.count; p = after) {
      after = next[p]!;
      if (!isDrawn(kinds[p]!, flags)) continue;
      let reach = balls[p * 4 + 3]! + PICK_SLACK;
      if (swings[p] === 1) {
        let swayed = 0;
        for (let site = 0; site < SITES; site++) swayed += sways[p * SITES + site]! * _lag[site]!;
        reach += SWAY_MOST * swayed + LAID_MOST * sways[p * SITES + SITE.HAIR]!;
      }
      _o.fromArray(balls, p * 4);
      if (isClosed && hand[p] === 1) {
        // Of a patch that goes up the arm, the rest stays in its own ball: both are in one about the palm.
        reach = Math.max(CLOSED_HAND, reach + palmRest(flags, _vc).distanceTo(_o));
        _o.copy(_vc);
      }
      if (boneCount[p] === 1) {
        // In the bone's own frame the ball lies as at rest.
        const at = bones[p * PATCH_BONES]! * RAY_FLOATS;
        const x = _o.x - _inPart[at]!;
        const y = _o.y - _inPart[at + 1]!;
        const z = _o.z - _inPart[at + 2]!;
        const along = x * _inPart[at + 3]! + y * _inPart[at + 4]! + z * _inPart[at + 5]!;
        if (x * x + y * y + z * z - along * along > reach * reach) continue;
      } else {
        // Blended between its bones, a vertex lies between where each carries it.
        bonePoint(this.rows, s, bones[p * PATCH_BONES]!, _o, _va);
        bonePoint(this.rows, s, bones[p * PATCH_BONES + 1]!, _o, _vb);
        if (boneCount[p] === PATCH_BONES) reach += bonePoint(this.rows, s, bones[p * PATCH_BONES + 2]!, _o, _vc).distanceTo(_va);
        if (armpit[p] !== 0) {
          // Turned about the torso's shoulder: that far off where the torso, its first bone, carries it.
          const [x, y, z] = SHOULDER_JOINTS[armpit[p]! - 1]!;
          reach += _halfTurn[armpit[p]! - 1]! * Math.sqrt((_o.x - x) ** 2 + (_o.y - y) ** 2 + (_o.z - z) ** 2);
        }
        lineToSegment(ray, _va, _vb);
        if (_apart[0]! > reach * reach) continue;
      }
      if (isHalved(patches, p)) after = p + 1;
      else met[count++] = p;
    }
    if (count > 0) this.skinPatches(s, flags, name, patches, count);
    return count;
  }

  /** The vertices of the first `count` patches in `met`, each once, as slot `s` is posed now. */
  private skinPatches(s: number, flags: number, name: string, patches: PickPatches, count: number): void {
    const size = shapeSize(name);
    const shape = floatsOf(this.geometry, name, size);
    const kinds = floatsOf(this.geometry, KINDS_ATTRIBUTE, VEC4);
    const bones = floatsOf(this.geometry, BONES_ATTRIBUTE, VEC4);
    const { met, firstTriangle, corners, points, skinnedBy } = patches;
    const pick = (patches.pick = (patches.pick + 1) >>> 0);
    for (let m = 0; m < count; m++) {
      const end = 3 * firstTriangle[met[m]! + 1]!;
      for (let at = 3 * firstTriangle[met[m]!]!; at < end; at++) {
        const i = corners[at]!;
        if (skinnedBy[i] === pick) continue;
        skinnedBy[i] = pick;
        this.posedFrom(s, i, flags, shape, size, kinds, bones, _o);
        // Stored here, not by `_o.toArray`: its store serves every kind of array, so it boxes each double (48 B a vertex, 175 KB a shot).
        points[3 * i] = _o.x;
        points[3 * i + 1] = _o.y;
        points[3 * i + 2] = _o.z;
      }
    }
  }

  /**
   * A ray against each slot's body as it is posed now, the triangles the slot draws skinned from its part poses (`posed`): a hand raised, a
   * leg swung or a dummy flung is picked where it is drawn, and a woman or a portly man by her own shape. A slot is skinned only when the ray crosses
   * the sphere of its reach. The garage's spray reads the hit's point, face normal and instance.
   */
  override raycast(raycaster: THREE.Raycaster, intersects: THREE.Intersection[]): void {
    _inverse.copy(this.matrixWorld).invert();
    _local.copy(raycaster.ray).applyMatrix4(_inverse);
    const cull = this.material.side !== THREE.DoubleSide;
    for (let s = 0; s < this.end; s++) {
      if (((this.shown >> s) & 1) === 0 || !this.crosses(s, this.ownRay(s))) continue;
      if (this.rigs[s] !== PERSON) {
        if (!this.meetsBox(s, _own)) continue;
        const point = this.drawnAt(s, _at.clone()).applyMatrix4(this.matrixWorld);
        const distance = raycaster.ray.origin.distanceTo(point);
        if (distance >= raycaster.near && distance <= raycaster.far) intersects.push({ distance, point, instanceId: s, object: this });
        continue;
      }
      const patches = pickPatchesOf(this.geometry);
      const { met, firstTriangle, triangles, corners, points } = patches;
      const count = this.skinMet(s, _own, patches);
      for (let m = 0; m < count; m++) {
        for (let t = firstTriangle[met[m]!]!; t < firstTriangle[met[m]! + 1]!; t++) {
          const a = corners[3 * t]!;
          const b = corners[3 * t + 1]!;
          const c = corners[3 * t + 2]!;
          if (_own.intersectTriangle(_va.fromArray(points, 3 * a), _vb.fromArray(points, 3 * b), _vc.fromArray(points, 3 * c), cull, _at) === null) continue;
          const point = this.drawnAt(s, _at.clone()).applyMatrix4(this.matrixWorld);
          const distance = raycaster.ray.origin.distanceTo(point);
          if (distance < raycaster.near || distance > raycaster.far) continue;
          const normal = _vb.clone().sub(_va).cross(_vc.clone().sub(_va)).normalize();
          intersects.push({ distance, point, face: { a, b, c, normal, materialIndex: 0 }, faceIndex: triangles[t]!, instanceId: s, object: this });
        }
      }
    }
  }

  /**
   * The hit `raycast` sorts first for `ray` (world) between `near` and `far` m among the slots other than `skip` and those of `passed` (a bit each): its slot (-1: none), world point
   * and distance into `out`. A bullet's pick: no hit list, no sort, no allocation.
   */
  nearestHit(ray: THREE.Ray, near: number, far: number, skip: number, out: MeshHit, passed = 0): void {
    this.aim(ray, out);
    for (let s = 0; s < this.end; s++) if (s !== skip && ((passed >> s) & 1) === 0) this.hitSlot(s, ray, near, far, out);
  }

  /** `nearestHit` of slot `s` alone. */
  slotHit(s: number, ray: THREE.Ray, near: number, far: number, out: MeshHit): void {
    this.aim(ray, out);
    this.hitSlot(s, ray, near, far, out);
  }

  /** `out` emptied and `_local` made `ray` in the mesh's frame, for the `hitSlot`s that follow. */
  private aim(ray: THREE.Ray, out: MeshHit): void {
    out.slot = -1;
    out.along = Infinity;
    _inverse.copy(this.matrixWorld).invert();
    _local.copy(ray).applyMatrix4(_inverse);
  }

  private hitSlot(s: number, ray: THREE.Ray, near: number, far: number, out: MeshHit): void {
    if (((this.shown >> s) & 1) === 0 || !this.crosses(s, this.ownRay(s))) return;
    if (this.rigs[s] !== PERSON) {
      if (this.meetsBox(s, _own)) this.takeHit(s, ray, near, far, out);
      return;
    }
    const cull = this.material.side !== THREE.DoubleSide;
    const patches = pickPatchesOf(this.geometry);
    const { met, firstTriangle, corners, points } = patches;
    const count = this.skinMet(s, _own, patches);
    for (let m = 0; m < count; m++) {
      const end = 3 * firstTriangle[met[m]! + 1]!;
      for (let t = 3 * firstTriangle[met[m]!]!; t < end; t += 3) {
        if (_own.intersectTriangle(_va.fromArray(points, 3 * corners[t]!), _vb.fromArray(points, 3 * corners[t + 1]!), _vc.fromArray(points, 3 * corners[t + 2]!), cull, _at) === null) continue;
        this.takeHit(s, ray, near, far, out);
      }
    }
  }

  /** `_at`, a point of slot `s` as posed, is `out` when it is the nearest so far along `ray` (world) between `near` and `far` m. */
  private takeHit(s: number, ray: THREE.Ray, near: number, far: number, out: MeshHit): void {
    this.drawnAt(s, _at).applyMatrix4(this.matrixWorld);
    const distance = ray.origin.distanceTo(_at);
    if (distance < near || distance > far || distance >= out.along) return;
    out.slot = s;
    out.x = _at.x;
    out.y = _at.y;
    out.z = _at.z;
    out.along = distance;
  }
}

/** `rgba` as the atlas of `slots` sprays stacked up it; throws past `MAX_ATLAS_SIDE` (pack slots in columns too before raising a sprayed mesh's slots that far). */
function sprayAtlas(rgba: Uint8Array, slots: number): THREE.DataTexture {
  const height = PERSON_SPRAY.h * slots;
  if (height > MAX_ATLAS_SIDE) throw new Error(`${slots} sprayed dummies need a ${height} px atlas, past ${MAX_ATLAS_SIDE}`);
  const atlas = new THREE.DataTexture(rgba, PERSON_SPRAY.w, height);
  atlas.colorSpace = THREE.SRGBColorSpace;
  atlas.magFilter = THREE.LinearFilter;
  atlas.minFilter = THREE.LinearFilter;
  atlas.needsUpdate = true;
  return atlas;
}

const _inverse = new THREE.Matrix4();
const _local = new THREE.Ray();
const _own = new THREE.Ray();
const _part = new THREE.Ray();
const _box = new THREE.Box3();
const _rest = new THREE.Vector3();
const _sway = new THREE.Vector3();
const _q = new THREE.Quaternion();
const _armTurn = new THREE.Quaternion();
const _va = new THREE.Vector3();
const _vb = new THREE.Vector3();
const _vc = new THREE.Vector3();
const _at = new THREE.Vector3();
/** The sphere a posed body lies within, about its torso's centre. */
const _reach = new THREE.Sphere(new THREE.Vector3(), BODY_REACH_M);
