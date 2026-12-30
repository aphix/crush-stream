import * as THREE from "three";
import { ACTIVITY, ACTIVITY_OPEN_ENDED } from "../ai/civilians/civilian-activity.ts";
import { DeformableCar } from "../vehicle/car.ts";
import { type ActivityPose, GRIP, poseActivity } from "./civilian-anim.ts";
import type { DriverLook } from "./driver-look.ts";
import { BODY_VERTICES } from "./dummy-bodies.ts";
import { PARTS } from "./ragdoll-body.ts";
import { BONES_ATTRIBUTE, BUILD, CUTS_AT, FLAGS_AT, isDrawn, KINDS_ATTRIBUTE, NORMAL_PORTLY_ATTRIBUTE, NORMAL_WOMAN_ATTRIBUTE, ROLE, ROW_TEXELS, SHAPE_PORTLY_ATTRIBUTE, SHAPE_WOMAN_ATTRIBUTE } from "./dummy-rig.ts";
import { blankStance, People, walkStance } from "./people.ts";
import { DummyMesh } from "./ragdoll-mesh.ts";
import { SeatedDrivers } from "./seated-drivers.ts";
import { RUN_SPEED, WALK_SPEED } from "./walker-locomotion.ts";
import { once } from "../kernel/scalar.ts";
import { STOOP_SEAT_HEIGHT, STOOP_SEAT_OUT } from "../world/openworld/interior-kinds.ts";
import { DOOR } from "../world/openworld/openworld-facade-solids.ts";
import { Stoops } from "../world/openworld/openworld-stoops.ts";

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
/** A car's seat top and her soles' height on its floor (m), and the head's turns at their limits (`civilian-gaze-constants.ts`). */
const CAR_SEAT_HEIGHT = 0.45;
const CAR_FLOOR_HEIGHT = 0.42;
const HEAD_TURN_LIMIT = Math.PI / 2;
const HEAD_PITCH_LIMIT = Math.PI / 4;
/** Seconds into the clips whose extremes are read: the punch's guard, wind-up and full reach, the block, the hit's head snap and arm throw, the flinch, the leaning stoop sitter, the car's step in and duck, the phone and the cuffs. */
const CLIP_AT_S = { guard: 0.12, wind: 0.18, reach: 0.36, block: 0.8, hitHead: 0.1, hitArm: 0.4, recoil: 0.3, stoopLap: 1, stoopLean: 4.5, carInStep: 0.9, carInDuck: 1.3, carInSeat: 1.7, carOutPush: 0.4, carOutDuck: 1.4, phone: 2, cuffed: 3 } as const;

/** Every pose a figure can be put in: the rest (every part standing), the civilians' walk and run at their strides' extremes and as the legs pass, her sit, her kneel, the guards' aim and the seated driver; then the fight, flinch, stoop, car, phone, cuff and head-turn extremes. */
export const POSE_NAMES = [
  "rest", "walk-a", "walk-b", "run-a", "run-b", "run-pass", "sit", "kneel", "aim", "driver",
  "punch-guard", "punch-wind", "punch-reach", "block", "hit-head", "hit-arm", "recoil",
  "stoop-lap", "stoop-lean", "car-in-step", "car-in-duck", "car-in-seat", "car-out-push", "car-out-duck",
  "phone", "cuffed", "head-left", "head-right", "head-up", "head-down",
] as const;
export type PoseName = (typeof POSE_NAMES)[number];

/** One slot of a mesh holding a dressed figure in a pose. */
export type Figure = { mesh: DummyMesh; slot: number };

/** A figure's drawn vertices as posed, with the hung rest each came from and the triangles it draws. */
export type Posed = { position: Float32Array; hung: Float32Array; drawn: Uint8Array; index: number[] };

/** `geometry`'s attribute `name` as floats, `size` a vertex: the array itself where it is plain, a copy where it shares an interleaved buffer. */
function floatsOf(geometry: THREE.BufferGeometry, name: string, size: number): Float32Array {
  const attribute = geometry.getAttribute(name);
  if (attribute.itemSize !== size) throw new Error(`dummy attribute ${name}: not an attribute of ${size}`);
  if (attribute instanceof THREE.BufferAttribute && attribute.array instanceof Float32Array) return attribute.array;
  const out = new Float32Array(attribute.count * size);
  for (let v = 0; v < attribute.count; v++) for (let c = 0; c < size; c++) out[v * size + c] = attribute.getComponent(v, c);
  return out;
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
  return { x: 0, y: 0, z: 0, yaw: 0, turnLeft: 0, stride: 0, speed: 0, size: 1, activity: ACTIVITY.none, clock: 0, left: ACTIVITY_OPEN_ENDED, surface: 0, floor: 0, hasPartner: false, bearing: 0, variant: 0, marks: 0, nerve: 0, onSpur: false, stoops: null, street: 0, gazed: false, gazeYaw: 0, gazePitch: 0, gazeTorso: 0, held: 0, use: 0, tableAhead: 0, tableUp: 0, grip: GRIP.none, gripAside: 0, gripUp: 0, gripAhead: 0, farDoor: false, ...over };
}

/** The crowd's clip pose `over` on slot 0 of the shared mesh, dressed `cop`, `look`. */
function crowdFigure(cop: boolean, look: DriverLook, over: Partial<ActivityPose>): Figure {
  const mesh = crowdMesh();
  mesh.dress(0, cop, look);
  poseActivity(mesh, 0, crowdPose(over));
  return { mesh, slot: 0 };
}

/** The stoop a sitter at the origin facing +z sits on: its facade `STOOP_SEAT_OUT` behind her, her seat on its third step, on the door's line. */
const stoopUnderSitter = once(() => new Stoops([{ x: DOOR.across, z: -STOOP_SEAT_OUT, yaw: -Math.PI / 2, depth: 10, style: "federal", storeys: 3, variant: 0 }]));

/** How the game stands a stoop sitter: her root (`y`) on the tread she sits on (`liftWalkers`), so her seat top is level with it (`surface` is relative to the root). */
export const STOOP_SEAT_ROOT = { y: STOOP_SEAT_HEIGHT, surface: 0 } as const;

/** The stoop-sitter's stoop, for poses built outside `POSE_NAMES`. */
export { stoopUnderSitter };

/** A figure dressed `cop`, `look` and held in the crowd pose `over`, her bust settled. */
export function figureAs(over: Partial<ActivityPose>, cop: boolean, look: DriverLook): Figure {
  const figure = crowdFigure(cop, look, over);
  for (let step = 0; step < SETTLE_STEPS; step++) figure.mesh.jiggle(SETTLE_STEP_S);
  return figure;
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
  "punch-guard": (cop, look) => crowdFigure(cop, look, { activity: ACTIVITY.swing, clock: CLIP_AT_S.guard }),
  "punch-wind": (cop, look) => crowdFigure(cop, look, { activity: ACTIVITY.swing, clock: CLIP_AT_S.wind }),
  "punch-reach": (cop, look) => crowdFigure(cop, look, { activity: ACTIVITY.swing, clock: CLIP_AT_S.reach }),
  block: (cop, look) => crowdFigure(cop, look, { activity: ACTIVITY.block, clock: CLIP_AT_S.block }),
  "hit-head": (cop, look) => crowdFigure(cop, look, { activity: ACTIVITY.hit, clock: CLIP_AT_S.hitHead }),
  "hit-arm": (cop, look) => crowdFigure(cop, look, { activity: ACTIVITY.hit, clock: CLIP_AT_S.hitArm }),
  recoil: (cop, look) => crowdFigure(cop, look, { activity: ACTIVITY.recoil, clock: CLIP_AT_S.recoil }),
  "stoop-lap": (cop, look) => crowdFigure(cop, look, { activity: ACTIVITY.sitSteps, clock: CLIP_AT_S.stoopLap, ...STOOP_SEAT_ROOT, stoops: stoopUnderSitter() }),
  "stoop-lean": (cop, look) => crowdFigure(cop, look, { activity: ACTIVITY.sitSteps, clock: CLIP_AT_S.stoopLean, ...STOOP_SEAT_ROOT, stoops: stoopUnderSitter() }),
  "car-in-step": (cop, look) => crowdFigure(cop, look, { activity: ACTIVITY.carIn, clock: CLIP_AT_S.carInStep, surface: CAR_SEAT_HEIGHT, floor: CAR_FLOOR_HEIGHT }),
  "car-in-duck": (cop, look) => crowdFigure(cop, look, { activity: ACTIVITY.carIn, clock: CLIP_AT_S.carInDuck, surface: CAR_SEAT_HEIGHT, floor: CAR_FLOOR_HEIGHT }),
  "car-in-seat": (cop, look) => crowdFigure(cop, look, { activity: ACTIVITY.carIn, clock: CLIP_AT_S.carInSeat, surface: CAR_SEAT_HEIGHT, floor: CAR_FLOOR_HEIGHT }),
  "car-out-push": (cop, look) => crowdFigure(cop, look, { activity: ACTIVITY.carOut, clock: CLIP_AT_S.carOutPush, surface: CAR_SEAT_HEIGHT, floor: CAR_FLOOR_HEIGHT }),
  "car-out-duck": (cop, look) => crowdFigure(cop, look, { activity: ACTIVITY.carOut, clock: CLIP_AT_S.carOutDuck, surface: CAR_SEAT_HEIGHT, floor: CAR_FLOOR_HEIGHT }),
  phone: (cop, look) => crowdFigure(cop, look, { activity: ACTIVITY.phoneCall, clock: CLIP_AT_S.phone }),
  cuffed: (cop, look) => crowdFigure(cop, look, { activity: ACTIVITY.cuffed, clock: CLIP_AT_S.cuffed }),
  "head-left": (cop, look) => crowdFigure(cop, look, { gazed: true, gazeYaw: HEAD_TURN_LIMIT }),
  "head-right": (cop, look) => crowdFigure(cop, look, { gazed: true, gazeYaw: -HEAD_TURN_LIMIT }),
  "head-up": (cop, look) => crowdFigure(cop, look, { gazed: true, gazePitch: -HEAD_PITCH_LIMIT }),
  "head-down": (cop, look) => crowdFigure(cop, look, { gazed: true, gazePitch: HEAD_PITCH_LIMIT }),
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
