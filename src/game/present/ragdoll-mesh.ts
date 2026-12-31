import * as THREE from "three";
import { ADULT_AGE } from "../ai/civilians/civilian-ages.ts";
import { JEANS, OUTFIT, statureOf, type DriverLook } from "./driver-look.ts";
import { PARTS, PERSON, type Rig } from "./ragdoll-body.ts";
import { rigOfLook } from "./ragdoll-rigs.ts";
import { applySpray, BARE_SPRAY, sprayUniforms, type SprayBitmap } from "./spray.ts";
import { PERSON_SPRAY } from "../match/look-data.ts";
import { BODY_REACH_M, BARE, blendsTorsoAndArm, bonePoint, BONES_ATTRIBUTE, BUILD, CAPPED, CUTS_AT, FLAGS_AT, HEAD, isDrawn, KINDS_ATTRIBUTE, ORBS_AT, PALETTE_AT, PEAKED, PERSON_AT, ROOM_LANE, ROW_TEXELS, SHAPE_PORTLY_ATTRIBUTE, SHADES, SHAPE_WOMAN_ATTRIBUTE, SITE, SITES, skinPoint, SLOT_AT, TIED, WHISKERS } from "./dummy-rig.ts";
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
const SEATLESS_FLAGS = WHISKERS | CAPPED | PEAKED | BARE | SHADES | TIED;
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

/** Each vertex's bone pair (its group), and per group the rest ball its vertices lie in for every build: posed, they lie within that ball's radius of the segment between its centre carried by bone a and by bone b. */
type PickGroups = {
  /** Per triangle, its vertices' one group, or -1 when they span several (then always skinned and tested). */
  ofTriangle: Int16Array;
  /** The vertices the triangles use, and the triangles' corners, in sections: first those always skinned and tested, then group by group; and where each section starts, with the end last. */
  vertices: Uint32Array;
  firstVertex: Uint32Array;
  corners: Uint32Array;
  firstCorner: Uint32Array;
  a: Uint8Array;
  b: Uint8Array;
  centre: Float32Array;
  radius: Float32Array;
  /** The greatest share a group's vertices take of each `SITE`'s lag. */
  sways: Float32Array;
  /** This pick's answer per group: 1 when the ray passes within reach. */
  hit: Uint8Array;
  /** What a pick skins a slot's vertices into, and which of them the slot draws: read only inside the pick that wrote them. */
  points: Float32Array;
  drawn: Uint8Array;
};

/** How far (m) a triangle between two bones' vertices, or the armpit's halfway turn, can stand out of both bones' capsules (`BoneReach`). */
const BETWEEN_BONES = 0.04;

/** Per part, how far (m) from the line down its middle any build's vertices on it lie, and the greatest share they take of each `SITE`'s lag: a ray that passes every part farther off than that meets nobody. */
type BoneReach = { radius: Float32Array; sways: Float32Array };

const BONE_REACH = new WeakMap<THREE.BufferGeometry, BoneReach>();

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

function boneReachOf(geometry: THREE.BufferGeometry): BoneReach {
  let reach = BONE_REACH.get(geometry);
  if (reach === undefined) BONE_REACH.set(geometry, (reach = makeBoneReach(geometry)));
  return reach;
}

function makeBoneReach(geometry: THREE.BufferGeometry): BoneReach {
  const shapes = [floatsOf(geometry, "position", 3), floatsOf(geometry, SHAPE_WOMAN_ATTRIBUTE, VEC4), floatsOf(geometry, SHAPE_PORTLY_ATTRIBUTE, VEC4)] as const;
  const sizes = [3, VEC4, VEC4] as const;
  const kinds = floatsOf(geometry, KINDS_ATTRIBUTE, VEC4);
  const bones = floatsOf(geometry, BONES_ATTRIBUTE, VEC4);
  const radius = new Float32Array(PARTS.length);
  const sways = new Float32Array(PARTS.length * SITES);
  for (let i = 0; i < bones.length / VEC4; i++) {
    const w = bones[i * VEC4 + 2]!;
    for (let end = w === 1 ? 1 : 0; end < (w === 0 ? 1 : 2); end++) {
      const bone = Math.round(bones[i * VEC4 + end]!);
      const { c, h } = PARTS[bone]!;
      for (let k = 0; k < shapes.length; k++) {
        const at = i * sizes[k]!;
        const up = shapes[k]![at + 1]! - c[1];
        // One between two bones swings about their joint, at the line's end: as far from there as it is at rest.
        const along = w === 0 || w === 1 ? Math.max(0, Math.abs(up) - h[1]) : Math.abs(h[1] - Math.abs(up));
        radius[bone] = Math.max(radius[bone]!, Math.sqrt((shapes[k]![at]! - c[0]) ** 2 + along * along + (shapes[k]![at + 2]! - c[2]) ** 2));
      }
      for (const [lane, first] of LANE_FIRST.entries()) {
        const named = kinds[i * VEC4 + 2 + lane]!;
        const site = bone * SITES + first + Math.floor(named / 2);
        sways[site] = Math.max(sways[site]!, named % 2);
      }
    }
  }
  return { radius, sways };
}

const PICK_GROUPS = new WeakMap<THREE.BufferGeometry, PickGroups>();

/** `geometry`'s pick tables, made once and shared by every mesh that draws it. */
function pickGroupsOf(geometry: THREE.BufferGeometry): PickGroups {
  let groups = PICK_GROUPS.get(geometry);
  if (groups === undefined) PICK_GROUPS.set(geometry, (groups = makePickGroups(geometry)));
  return groups;
}

function makePickGroups(geometry: THREE.BufferGeometry): PickGroups {
  const { ofVertex, a, b } = bonePairs(floatsOf(geometry, BONES_ATTRIBUTE, VEC4));
  const spans = triangleGroups(geometry.index!, ofVertex, a, b);
  const count = ofVertex.length;
  return { ...spans, a, b, ...restBalls(geometry, ofVertex, a.length), hit: new Uint8Array(a.length), points: new Float32Array(count * 3), drawn: new Uint8Array(count) };
}

/** Each vertex's group: one per bone pair it blends between. */
function bonePairs(bones: Float32Array): Pick<PickGroups, "a" | "b"> & { ofVertex: Uint16Array } {
  const count = bones.length / VEC4;
  const keys = new Map<number, number>();
  const ofVertex = new Uint16Array(count);
  const a: number[] = [];
  const b: number[] = [];
  for (let i = 0; i < count; i++) {
    const w = bones[i * VEC4 + 2]!;
    // A vertex wholly on one bone is that bone's rigidly: a ball, not a capsule.
    const first = Math.round(bones[i * VEC4 + (w === 1 ? 1 : 0)]!);
    const second = w === 0 || w === 1 ? first : Math.round(bones[i * VEC4 + 1]!);
    const key = first * 256 + second;
    let group = keys.get(key);
    if (group === undefined) {
      group = a.length;
      keys.set(key, group);
      a.push(first);
      b.push(second);
    }
    ofVertex[i] = group;
  }
  return { ofVertex, a: Uint8Array.from(a), b: Uint8Array.from(b) };
}

/** Per group, the rest ball (centre, radius) its vertices lie in for all three builds, and its greatest shares of what sways. */
function restBalls(geometry: THREE.BufferGeometry, ofVertex: Uint16Array, groups: number): Pick<PickGroups, "centre" | "radius" | "sways"> {
  const shapes = [floatsOf(geometry, "position", 3), floatsOf(geometry, SHAPE_WOMAN_ATTRIBUTE, VEC4), floatsOf(geometry, SHAPE_PORTLY_ATTRIBUTE, VEC4)] as const;
  const sizes = [3, VEC4, VEC4] as const;
  const kinds = floatsOf(geometry, KINDS_ATTRIBUTE, VEC4);
  const sum = new Float64Array(groups * 4);
  for (let i = 0; i < ofVertex.length; i++) {
    const g = ofVertex[i]!;
    for (let k = 0; k < 3; k++) for (let axis = 0; axis < 3; axis++) sum[g * 4 + axis] += shapes[k][i * sizes[k] + axis]!;
    sum[g * 4 + 3] += 3;
  }
  const centre = new Float32Array(groups * 3);
  for (let g = 0; g < groups; g++) for (let axis = 0; axis < 3; axis++) centre[g * 3 + axis] = sum[g * 4 + axis]! / sum[g * 4 + 3]!;
  const radius = new Float32Array(groups);
  const sways = new Float32Array(groups * SITES);
  for (let i = 0; i < ofVertex.length; i++) {
    const g = ofVertex[i]!;
    for (let k = 0; k < 3; k++) {
      const at = i * sizes[k];
      radius[g] = Math.max(radius[g]!, Math.sqrt((shapes[k][at]! - centre[g * 3]!) ** 2 + (shapes[k][at + 1]! - centre[g * 3 + 1]!) ** 2 + (shapes[k][at + 2]! - centre[g * 3 + 2]!) ** 2));
    }
    for (const [lane, first] of LANE_FIRST.entries()) {
      const named = kinds[i * VEC4 + 2 + lane]!;
      const site = g * SITES + first + Math.floor(named / 2);
      sways[site] = Math.max(sways[site]!, named % 2);
    }
  }
  return { centre, radius, sways };
}

/** The numbers of `section`, each in the section it names (-1: in none), section by section, and where each of the `count` sections starts, with the end last. */
function bySection(section: Int16Array, count: number): { items: number[]; first: Uint32Array } {
  const sections: number[][] = Array.from({ length: count }, () => []);
  for (let item = 0; item < section.length; item++) if (section[item]! >= 0) sections[section[item]!]!.push(item);
  const first = new Uint32Array(count + 1);
  for (let at = 0; at < count; at++) first[at + 1] = first[at]! + sections[at]!.length;
  return { items: sections.flat(), first };
}

/** Each triangle's one group, or -1 with its vertices always skinned when they span groups or touch the armpit's torso-and-arm blend, which the halfway turn (`skinPoint`) carries off its groups' balls. */
function triangleGroups(index: THREE.BufferAttribute, ofVertex: Uint16Array, a: Uint8Array, b: Uint8Array): Pick<PickGroups, "ofTriangle" | "vertices" | "firstVertex" | "corners" | "firstCorner"> {
  const ofTriangle = new Int16Array(index.count / 3);
  const vertexSection = new Int16Array(ofVertex.length).fill(-1);
  for (let t = 0; t < index.count; t += 3) {
    const g = ofVertex[index.getX(t)]!;
    if (ofVertex[index.getX(t + 1)] === g && ofVertex[index.getX(t + 2)] === g && !blendsTorsoAndArm(a[g]!, b[g]!, 0.5)) {
      ofTriangle[t / 3] = g;
      for (let k = 0; k < 3; k++) if (vertexSection[index.getX(t + k)] === -1) vertexSection[index.getX(t + k)] = g + 1;
      continue;
    }
    ofTriangle[t / 3] = -1;
    for (let k = 0; k < 3; k++) vertexSection[index.getX(t + k)] = 0;
  }
  const vertices = bySection(vertexSection, a.length + 1);
  const triangles = bySection(ofTriangle.map((g) => g + 1), a.length + 1);
  return {
    ofTriangle,
    vertices: Uint32Array.from(vertices.items),
    firstVertex: vertices.first,
    corners: Uint32Array.from(triangles.items.flatMap((t) => [index.getX(3 * t), index.getX(3 * t + 1), index.getX(3 * t + 2)])),
    firstCorner: triangles.first.map((t) => 3 * t),
  };
}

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
    pickGroupsOf(this.geometry);
    boneReachOf(this.geometry);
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

  /** Whether `ray` (the slot's own, `ownRay`) passes any part of person `s` near enough to meet what is drawn on it: asked before a slot is skinned. */
  private nearsBones(s: number, ray: THREE.Ray): boolean {
    const { radius, sways } = boneReachOf(this.geometry);
    for (let k = 0; k < PARTS.length; k++) {
      const { c, h } = PARTS[k]!;
      bonePoint(this.rows, s, k, _o.set(c[0], c[1] + h[1], c[2]), _va);
      bonePoint(this.rows, s, k, _o.set(c[0], c[1] - h[1], c[2]), _vb);
      let swayed = 0;
      for (let site = 0; site < SITES; site++) if (sways[k * SITES + site]! > 0) swayed += sways[k * SITES + site]! * _sway.fromArray(this.rows, (s * ROW_TEXELS + ORBS_AT + site) * 4).length();
      const reach = radius[k]! + SWAY_MOST * swayed + LAID_MOST * sways[k * SITES + SITE.HAIR]! + BETWEEN_BONES;
      lineToSegment(ray, _va, _vb);
      if (_apart[0]! <= reach * reach) return true;
    }
    return false;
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

  /** Slot `s`'s vertices as posed now into the pick's points, and whether the slot draws each (one it does not keeps the point before it): only the groups `ray` (the slot's own, `ownRay`) passes within reach of, and the vertices of triangles that span groups. */
  private skinSlot(s: number, ray: THREE.Ray): PickGroups {
    const groups = pickGroupsOf(this.geometry);
    this.reached(s, ray, groups);
    const flags = this.flagsOf(s);
    const name = shapeOf(flags);
    const size = shapeSize(name);
    const shape = floatsOf(this.geometry, name, size);
    const kinds = floatsOf(this.geometry, KINDS_ATTRIBUTE, VEC4);
    const bones = floatsOf(this.geometry, BONES_ATTRIBUTE, VEC4);
    const { vertices, firstVertex, hit, points, drawn } = groups;
    for (let section = 0; section <= hit.length; section++) {
      if (section > 0 && hit[section - 1] === 0) continue;
      const end = firstVertex[section + 1]!;
      for (let at = firstVertex[section]!; at < end; at++) {
        const i = vertices[at]!;
        drawn[i] = this.posedFrom(s, i, flags, shape, size, kinds, bones, _o) ? 1 : 0;
        // Stored here, not by `_o.toArray`: its store serves every kind of array, so it boxes each double (48 B a vertex, 175 KB a shot).
        points[3 * i] = _o.x;
        points[3 * i + 1] = _o.y;
        points[3 * i + 2] = _o.z;
      }
    }
    return groups;
  }

  /** Marks in `groups.hit` the groups of slot `s` whose posed reach `ray` (the slot's own, `ownRay`) passes within. */
  private reached(s: number, ray: THREE.Ray, groups: PickGroups): void {
    const { a, b, centre, radius, sways, hit } = groups;
    for (let g = 0; g < hit.length; g++) {
      _o.fromArray(centre, 3 * g);
      bonePoint(this.rows, s, a[g]!, _o, _va);
      bonePoint(this.rows, s, b[g]!, _o, _vb);
      let swayed = 0;
      for (let site = 0; site < SITES; site++) if (sways[g * SITES + site]! > 0) swayed += sways[g * SITES + site]! * _sway.fromArray(this.rows, (s * ROW_TEXELS + ORBS_AT + site) * 4).length();
      const reach = radius[g]! + SWAY_MOST * swayed + LAID_MOST * sways[g * SITES + SITE.HAIR]! + PICK_SLACK;
      lineToSegment(ray, _va, _vb);
      hit[g] = _apart[0]! <= reach * reach ? 1 : 0;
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
    const index = this.geometry.index!;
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
      const { ofTriangle, hit, points, drawn } = this.skinSlot(s, _own);
      for (let t = 0; t < index.count; t += 3) {
        const g = ofTriangle[t / 3]!;
        const a = index.getX(t);
        const b = index.getX(t + 1);
        const c = index.getX(t + 2);
        if ((g >= 0 && hit[g] === 0) || drawn[a] === 0 || _own.intersectTriangle(_va.fromArray(points, 3 * a), _vb.fromArray(points, 3 * b), _vc.fromArray(points, 3 * c), cull, _at) === null) continue;
        const point = this.drawnAt(s, _at.clone()).applyMatrix4(this.matrixWorld);
        const distance = raycaster.ray.origin.distanceTo(point);
        if (distance < raycaster.near || distance > raycaster.far) continue;
        const normal = _vb.clone().sub(_va).cross(_vc.clone().sub(_va)).normalize();
        intersects.push({ distance, point, face: { a, b, c, normal, materialIndex: 0 }, faceIndex: t / 3, instanceId: s, object: this });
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
    if (!this.nearsBones(s, _own)) return;
    const cull = this.material.side !== THREE.DoubleSide;
    const { corners, firstCorner, hit, points, drawn } = this.skinSlot(s, _own);
    for (let section = 0; section <= hit.length; section++) {
      if (section > 0 && hit[section - 1] === 0) continue;
      const end = firstCorner[section + 1]!;
      for (let t = firstCorner[section]!; t < end; t += 3) {
        const a = corners[t]!;
        if (drawn[a] === 0 || _own.intersectTriangle(_va.fromArray(points, 3 * a), _vb.fromArray(points, 3 * corners[t + 1]!), _vc.fromArray(points, 3 * corners[t + 2]!), cull, _at) === null) continue;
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
const _va = new THREE.Vector3();
const _vb = new THREE.Vector3();
const _vc = new THREE.Vector3();
const _at = new THREE.Vector3();
/** The sphere a posed body lies within, about its torso's centre. */
const _reach = new THREE.Sphere(new THREE.Vector3(), BODY_REACH_M);
