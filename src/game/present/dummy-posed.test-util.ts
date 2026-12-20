import * as THREE from "three";
import { ACTIVITY, ACTIVITY_OPEN_ENDED } from "../ai/civilians/civilian-activity.ts";
import { DeformableCar } from "../vehicle/car.ts";
import { type ActivityPose, poseActivity } from "./civilian-anim.ts";
import type { DriverLook } from "./driver-look.ts";
import { BODY_VERTICES } from "./dummy-bodies.ts";
import { PARTS } from "./ragdoll-body.ts";
import { BONES_ATTRIBUTE, BUILD, CUTS_AT, FLAGS_AT, isDrawn, KINDS_ATTRIBUTE, NORMAL_PORTLY_ATTRIBUTE, NORMAL_WOMAN_ATTRIBUTE, ROLE, ROW_TEXELS, SHAPE_PORTLY_ATTRIBUTE, SHAPE_WOMAN_ATTRIBUTE } from "./dummy-rig.ts";
import { blankStance, People, walkStance } from "./people.ts";
import { DummyMesh } from "./ragdoll-mesh.ts";
import { SeatedDrivers } from "./seated-drivers.ts";
import { RUN_SPEED, WALK_SPEED } from "./walker-locomotion.ts";
import { once } from "../kernel/scalar.ts";

/** The dummy as the game draws it in a pose: the hung rest shape (the clothes' push out of the body) skinned through the part poses a `DummyMesh` holds, her bust lag settled. */

/** Floats of a vertex's position, and of a build's shape and normal attributes (xyz, then the hang push). */
const XYZ = 3;
const VEC4 = 4;
/** A civilian's stride phase (rad) with her legs furthest apart, either way, and passing (the swinging knee at its bend). */
const STRIDE_FRONT = Math.PI / 2;
const STRIDE_BACK = -Math.PI / 2;
const STRIDE_PASSING = 0;
/** How high (m) the seat she sits on is over her feet: a chair's. */
const CHAIR_HEIGHT = 0.45;
/** Seconds into a clip that has no end to read it settled: past every blend. */
const CLIP_SETTLED_S = 5;
/** The wall seconds one bust step takes, and how many: the springs reach their pose's rest in about a second. */
const SETTLE_STEP_S = 0.05;
const SETTLE_STEPS = 60;
/** The style whose driver is drawn. */
const DRIVER_STYLE = "sedan";

/** Every pose a figure can be put in: the rest (every part standing), the civilians' walk and run at their strides' extremes and as the legs pass, her sit, her kneel, the guards' aim and the seated driver. */
export const POSE_NAMES = ["rest", "walk-a", "walk-b", "run-a", "run-b", "run-pass", "sit", "kneel", "aim", "driver"] as const;
export type PoseName = (typeof POSE_NAMES)[number];

/** One slot of a mesh holding a dressed figure in a pose. */
export type Figure = { mesh: DummyMesh; slot: number };

/** A figure's drawn vertices as posed, with the hung rest each came from and the triangles it draws. */
export type Posed = { position: Float32Array; hung: Float32Array; drawn: Uint8Array; index: number[] };

/** `geometry`'s attribute `name`, which must be plain floats, `size` a vertex. */
function floatsOf(geometry: THREE.BufferGeometry, name: string, size: number): Float32Array {
  const attribute = geometry.getAttribute(name);
  if (!(attribute instanceof THREE.BufferAttribute) || !(attribute.array instanceof Float32Array) || attribute.itemSize !== size) throw new Error(`dummy attribute ${name}: not a plain float attribute of ${size}`);
  return attribute.array;
}

/** The rest positions the vertex shader draws a slot dressed by `row` at: its build's shape, the body hung out where its cuts put cloth. */
export function hungPositions(geometry: THREE.BufferGeometry, row: Float32Array): Float32Array {
  const flags = row[FLAGS_AT * VEC4]!;
  const build = (flags & BUILD.WOMAN) !== 0 ? "woman" : (flags & BUILD.PORTLY) !== 0 ? "portly" : "man";
  const shape = build === "man" ? floatsOf(geometry, "position", XYZ) : floatsOf(geometry, build === "woman" ? SHAPE_WOMAN_ATTRIBUTE : SHAPE_PORTLY_ATTRIBUTE, VEC4);
  const size = build === "man" ? XYZ : VEC4;
  const hangShape = floatsOf(geometry, build === "portly" ? SHAPE_PORTLY_ATTRIBUTE : SHAPE_WOMAN_ATTRIBUTE, VEC4);
  const hangNormal = floatsOf(geometry, build === "portly" ? NORMAL_PORTLY_ATTRIBUTE : NORMAL_WOMAN_ATTRIBUTE, VEC4);
  const kinds = floatsOf(geometry, KINDS_ATTRIBUTE, VEC4);
  const heights = floatsOf(geometry, "position", XYZ);
  const [torsoHang, legHang] = [row[FLAGS_AT * VEC4 + 2]!, row[FLAGS_AT * VEC4 + 3]!];
  const [sleeveCut, legCut] = [row[CUTS_AT * VEC4]!, row[CUTS_AT * VEC4 + 1]!];
  const count = shape.length / size;
  const out = new Float32Array(count * XYZ);
  for (let v = 0; v < count; v++) {
    const y = heights[v * XYZ + 1]!;
    const role = kinds[v * VEC4]!;
    const hangs = v >= BODY_VERTICES ? 0 : role === ROLE.ARM ? torsoHang * (y >= sleeveCut ? 1 : 0) : role === ROLE.LEGS ? legHang * (y >= legCut ? 1 : 0) : torsoHang;
    out[v * XYZ] = shape[v * size]! + hangs * hangShape[v * VEC4 + 3]!;
    out[v * XYZ + 1] = shape[v * size + 1]!;
    out[v * XYZ + 2] = shape[v * size + 2]! + hangs * hangNormal[v * VEC4 + 3]!;
  }
  return out;
}

const crowdMesh = once(() => new DummyMesh(1));

/** A civilian's drawing state: standing at the origin facing +z, `over` changing what the pose is about. */
function crowdPose(over: Partial<ActivityPose>): ActivityPose {
  return { x: 0, y: 0, z: 0, yaw: 0, stride: 0, speed: 0, activity: ACTIVITY.none, clock: 0, left: ACTIVITY_OPEN_ENDED, surface: 0, hasPartner: false, bearing: 0, variant: 0, nerve: 0, onSpur: false, stoops: null, gazed: false, gazeYaw: 0, gazePitch: 0, gazeTorso: 0, ...over };
}

/** The crowd's clip pose `over` on slot 0 of the shared mesh, dressed `cop`, `look`. */
function crowdFigure(cop: boolean, look: DriverLook, over: Partial<ActivityPose>): Figure {
  const mesh = crowdMesh();
  mesh.dress(0, cop, look);
  poseActivity(mesh, 0, crowdPose(over));
  return { mesh, slot: 0 };
}

const guards = once(() => new People(1));

/** A guard's aim: the gun arm straight out level, the other hand up under it. */
function aimFigure(cop: boolean, look: DriverLook): Figure {
  const people = guards();
  people.dress(0, cop, look);
  people.stand(0, 0, 0, 0, 0, walkStance(0, true, blankStance()), true);
  return { mesh: people["mesh"], slot: 0 };
}

const driverRig = once(() => {
  const car = new DeformableCar({ name: "census", body: 0xffffff, accent: 0x444444 }, new THREE.Scene(), null, DRIVER_STYLE);
  car.spawn(0, 0, 0);
  car.group.updateMatrixWorld(true);
  return { car, drivers: new SeatedDrivers(() => false) };
});

/** The driver of a sedan as the game seats him: his hips on the cushion, his hands on the wheel, the body the seated draw keeps. */
function driverFigure(cop: boolean, look: DriverLook): Figure {
  const { car, drivers } = driverRig();
  drivers.sync([car], () => look, () => cop);
  return { mesh: drivers.mesh, slot: 0 };
}

const _centre = new THREE.Vector3();
const _upright = new THREE.Quaternion();

/** Every part standing in its place. */
function restFigure(cop: boolean, look: DriverLook): Figure {
  const mesh = crowdMesh();
  mesh.dress(0, cop, look);
  for (const [k, part] of PARTS.entries()) mesh.pose(0, k, _centre.set(part.c[0], part.c[1], part.c[2]), _upright);
  return { mesh, slot: 0 };
}

const FIGURES: Record<PoseName, (cop: boolean, look: DriverLook) => Figure> = {
  rest: restFigure,
  "walk-a": (cop, look) => crowdFigure(cop, look, { speed: WALK_SPEED, stride: STRIDE_FRONT }),
  "walk-b": (cop, look) => crowdFigure(cop, look, { speed: WALK_SPEED, stride: STRIDE_BACK }),
  "run-a": (cop, look) => crowdFigure(cop, look, { speed: RUN_SPEED, stride: STRIDE_FRONT }),
  "run-b": (cop, look) => crowdFigure(cop, look, { speed: RUN_SPEED, stride: STRIDE_BACK }),
  "run-pass": (cop, look) => crowdFigure(cop, look, { speed: RUN_SPEED, stride: STRIDE_PASSING }),
  sit: (cop, look) => crowdFigure(cop, look, { activity: ACTIVITY.sit, clock: CLIP_SETTLED_S, surface: CHAIR_HEIGHT }),
  kneel: (cop, look) => crowdFigure(cop, look, { activity: ACTIVITY.kneel, clock: CLIP_SETTLED_S }),
  aim: aimFigure,
  driver: driverFigure,
};

/** A figure dressed `cop`, `look` and held in `pose`, her bust settled where the pose leaves it. */
export function figureIn(pose: PoseName, cop: boolean, look: DriverLook): Figure {
  const figure = FIGURES[pose](cop, look);
  for (let step = 0; step < SETTLE_STEPS; step++) figure.mesh.jiggle(SETTLE_STEP_S);
  return figure;
}

/** The triangles of `geometry` whose three corners are drawn (`drawn`, a byte a vertex). */
function drawnIndex(geometry: THREE.BufferGeometry, drawn: Uint8Array): number[] {
  const source = geometry.index!;
  const index: number[] = [];
  for (let t = 0; t < source.count; t += 3) {
    const [a, b, c] = [source.getX(t), source.getX(t + 1), source.getX(t + 2)];
    if (drawn[a] === 1 && drawn[b] === 1 && drawn[c] === 1) index.push(a, b, c);
  }
  return index;
}

const _at = new THREE.Vector3();

/** Every vertex of `figure` as the game skins it: the hung rest point through `DummyMesh.posed`, her bust's lag included. */
export function posedOf({ mesh, slot }: Figure): Posed {
  const geometry = mesh.geometry;
  const row = mesh["rows"].subarray(slot * ROW_TEXELS * VEC4, (slot + 1) * ROW_TEXELS * VEC4);
  const flags = row[FLAGS_AT * VEC4]!;
  const hung = hungPositions(geometry, row);
  const [kinds, bones] = [floatsOf(geometry, KINDS_ATTRIBUTE, VEC4), floatsOf(geometry, BONES_ATTRIBUTE, VEC4)];
  const count = hung.length / XYZ;
  const position = new Float32Array(hung.length);
  const drawn = new Uint8Array(count);
  for (let i = 0; i < count; i++) {
    if (!isDrawn(kinds[i * VEC4 + 1]!, flags) || !mesh["posedFrom"](slot, i, flags, hung, XYZ, kinds, bones, _at)) continue;
    _at.toArray(position, i * XYZ);
    drawn[i] = 1;
  }
  return { position, hung, drawn, index: drawnIndex(geometry, drawn) };
}
