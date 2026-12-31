// First: every quaternion built from here on, constants at load included, takes the engine-identical trig (kernel/three-trig.ts).
import "../kernel/three-trig.ts";
import * as THREE from "three";
import { StreamedDeformation } from "../deform/streamed-deform.ts";
import type { PointSkin } from "../deform/deform-rig.ts";
import type { BodyPartName } from "../kernel/rig-spec.ts";
import type { MaterialId } from "../kernel/material-ids.ts";
import { writesOf } from "./attribute-writes.ts";
import { BUMPER_F, BUMPER_R, LAMP_SEAT, LID, LIGHT_BAR } from "./constants.ts";
import { computeNormalsFast } from "../deform/fast-normals.ts";
import { PaintHits } from "./paint-hits.ts";
import { PaintScrapes, paintCover, STROKE_BYTES } from "./paint-scrapes.ts";
import { hypot2, round4 } from "../deform/physics-util.ts";
import { PART_FAMILY } from "../kernel/physics-core.js";
import { roofTopY } from "./car-mesh.ts";
import { carFrame, type CarFrame } from "./car-rig.ts";
import { cageLift, centreLift } from "./car-cage-rig.ts";
import { doorCardFace, doorSkinZ, drawnDoorCard, mirrorSeatX } from "./car-door-mesh.ts";
import { ownGeometry, restNormalsOf } from "./car-templates.ts";
import { skinShape } from "./car-tyre-skin-edges.ts";
import { topSamples } from "./part-samples.ts";
import { smoothingNow } from "./normal-smooth.ts";
import { DOOR_GLASS_SEAT, makeBodyChromeStrips, makeBodyGlassTrim, makeDoorBeltTrim, makeDoorChromeStrips, makeRearGlass, paneHeader, privacyPane } from "./car-glass.ts";
import { bindToSkin, type SkinRide } from "./trim-ride.ts";
import { nearestVertex, type PaneRide, poseOnPane, rideOfPane } from "./seat-ride.ts";
import { coverRideOf, type CoverRide } from "./bumper-ride.ts";
import { poseHeld } from "./fitting-hold.ts";
import { applyDetailMap, ensureRestFrame } from "./car-detail-map.ts";
import {
  LIGHT_BAR_FOOT,
  LIGHT_BAR_LENS,
  GLASS_COLOR,
  bumperMaterial,
  bumperMaterialId,
  glassMaterial,
  type GlassLook,
  GLASS_SNOW_STEPS,
  makePaintMaterial,
  makeSirenMaterial,
  type LampKind,
  TRIM_CHROME,
  trimMaterial,
} from "./car-materials.ts";
import { carPartSeats, GRILLE_SEAT, MIRROR_REACH, PART_KIND, PartSeat } from "./part-geometry.ts";
import { drawnLamp, drawnPart, LAMP_PROBE_REACH } from "./part-variants.ts";
import { bumperBare, CarCabin, CarUnderbody } from "./interior.ts";
import type { CarCage } from "./car-cage.ts";
import { CAR_STYLES, drawnStyle, type BodyStyle, type CarStyleId } from "./car-variants.ts";
import { anchorOnSkin, poseOnSkin, type GlowKind, type SkinAnchor } from "./lamp-lights.ts";
import { type BentLamp, lampBendOn } from "./lamp-bend.ts";
import { type LampHold, lampHoldOf, poseLampHeld, skinMoved, unreadSkin } from "./lamp-hold.ts";
import { castWithoutLamps, coverBox, showLamps } from "./bumper-lamps.ts";
import { panelRegions, type PanelName, type PanelRegion } from "./car-panels.ts";
import { newDentState, type DentState } from "./loose-dent.ts";
import { newLooseShape } from "./loose-step.ts";
import { carClass, CLASSES, drivenAxles } from "./vehicle-classes.ts";
import { bootPivot, hoodSpec, lidSpec, roofHinged, type HingeSpec } from "./hinge-spec.ts";
import { POSE_MEMO_LENGTH } from "./part-pose.ts";
import { restShell } from "./shadow-caster.ts";
/** What a chrome trim follows in a crush: the `cage` of the pane it frames; the body paint's A5 rules about its seat (`paint`, `cage` then the lattice mode's stand-in); or the body's drawn vertices nearest it (`skin`: the drawn crush's wrinkles, caps and cuts included, which A5 leaves out). `door` the door it rides. */
type TrimKind = { cage: BodyPartName; door: 0 | 1 | null; by: "cage" | "paint" | "skin" };
/** A trim mesh with its rest points (in its own frame, seated at `origin` in the car frame) and, for `paint`, its paint tables, for `skin` its vertex ties. */
type TrimFollow = Pick<TrimKind, "cage" | "door"> & { mesh: THREE.Mesh; rest: Float32Array; origin: THREE.Vector3; paint: PointSkin | null; ride: SkinRide | null };
const _inv = new THREE.Quaternion();
const _lampQ = new THREE.Quaternion();
const _up = new THREE.Vector3(0, 1, 0);
/** The brake lamp's probe meets the rear glass from either face: a cab's brake lamp sits on its back glass, which the body skin doesn't hold. */
const GLASS_PROBE = new THREE.MeshBasicMaterial({ side: THREE.DoubleSide });
/** Each style's decimated rest caster (body + flush parts), shared by its cars and drawn by `PartBatch.casters`; never disposed. */
const casterByStyle = new WeakMap<BodyStyle, THREE.BufferGeometry>();

/**
 * The rest box of each mesh the crush skins, kept apart from its `boundingBox`: a ray skips a mesh whose `boundingBox` it misses, and a dent stands out of
 * the rest box, so whoever writes a skin drops the `boundingBox`. What the sim measures of an attached part reads this one: a bumper's is its cover's alone, without the lamps on it.
 */
export const REST_BOX = new WeakMap<THREE.BufferGeometry, THREE.Box3>();

function keepRestBox(geometry: THREE.BufferGeometry): void {
  geometry.computeBoundingBox();
  REST_BOX.set(geometry, coverBox(geometry));
}

/** A bumper's material is read at least this far (m) in from its face: a contact lies pressed into it, and the pickup's front cover is 13 cm deep. */
const BUMPER_DEEP = 0.2;

/** The meshes the contour smoothing draws round: a car's body, bonnet, boot lid and door skins. */
export type ShellName = "body" | "hood" | "trunk" | "doorL" | "doorR";
export const SHELLS: readonly ShellName[] = ["body", "hood", "trunk", "doorL", "doorR"];

const PANEL_SEATS: Record<PanelName, readonly [DetachPart["cage"], number, number]> = {
  quarterL: ["wingRL", 10, 8],
  quarterR: ["wingRR", 11, 9],
  archFL: ["wingFL", 4, 4],
  archFR: ["wingFR", 5, 5],
  archRL: ["wingRL", 10, 10],
  archRR: ["wingRR", 11, 11],
};

/** Siren flash: red, then blue, each half of this period (s). */
const SIREN_PERIOD = 0.5;
/** Lit lens emissive gain past the bloom threshold; each stays under the ACES knee where it washes out (red to orange, blue to lavender at 2.4). */
const SIREN_GAIN = { red: 1.3, blue: 1.5 } as const;
/** Wheels off the ground lose 1/e of their spin to bearing drag in this long (s). */
const AIR_SPIN_TAU = 1.5;
/** A driven wheel in the air winds up under full throttle at this rate (rad/s²): unloaded, a little. */
const AIR_SPIN_UP = 8;
/** The drive a built car has (`CarCore.drive`). `-0`: doubles from construction; each field's first fractional write mid-race deoptimised applyDrive for seconds. */
const DRIVE_AT_REST = { throttle: -0, steer: -0, brake: -0, ebrake: false, boost: false, neutral: false, feathers: false, spin: -0, spinSpeed: -0, lock: -0, slide: -0, drift: -0, hold: -0, ebrakeK: -0, boostK: -0 };

export interface CarPaint {
  body: number;
  accent: number;
  name: string;
}

/** A siren's lamps: the mesh they are on, and each lens's first vertex in it and how many it has, red and blue in turn. */
export type SirenLamps = { readonly mesh: THREE.Mesh; readonly lenses: readonly (readonly [first: number, count: number])[] };

/**
 * What is solid of a body hung on a car: per convex solid the vertices of `position` (x, y, z in the car's frame, as drawn now) it stands round; `version` counts their moves. `top` and `reach`: its
 * highest and farthest (m) from the car's origin.
 */
export type HungBody = { readonly solids: readonly Int32Array[]; readonly position: ArrayLike<number>; readonly version: number; readonly top: number; readonly reach: number };

type GlassBurst = (origin: THREE.Vector3, velocity: THREE.Vector3, count: number) => void;

/** G-key overlay: the cage's plan box drawn as a box over this height band (m, display only). */
const HULL_Y0 = 0.18;
const HULL_Y1 = 0.72;
/** The box's 12 edges as corner pairs. Corner k sits at HULL_Y1 if k ≥ 4; round the ring, k & 3 is (x0,z0) (x1,z0) (x1,z1) (x0,z1). */
const BOX_EDGES = [0, 1, 1, 2, 2, 3, 3, 0, 4, 5, 5, 6, 6, 7, 7, 4, 0, 4, 1, 5, 2, 6, 3, 7];

function writePlanBox(arr: Float32Array, box: Float64Array): void {
  let o = 0;
  for (const k of BOX_EDGES) {
    const ring = k & 3;
    arr[o++] = ring === 1 || ring === 2 ? box[1]! : box[0]!;
    arr[o++] = k < 4 ? HULL_Y0 : HULL_Y1;
    arr[o++] = ring >= 2 ? box[3]! : box[2]!;
  }
}

/** C1: only a side hit this hard (m/s EBS, 45 km/h) tears a door off; slower side hits spring it. */
const DOOR_TEAR_MPS = 12.5;
/** C1: frontal and rear crush can jam a door ajar (hingeT), never swing it open. */
export const DOOR_AJAR = 0.2;
/** C2: below 30 km/h EBS a folded bumper stays on (IIHS low-speed bumper protocols). */
export const BUMPER_TEAR_MPS = 30 / 3.6;

// Door hinge and mirror model. Sourced: FMVSS 206 hinge 11 kN longitudinal,
// latch/hinge 8.9 kN transverse. Guessed: masses, stop angle, plastic travel, mirror numbers.
/** Front-door assembly (kg), guessed inside the usual 20–30 kg. */
const DOOR_MASS = 25;
/** Check-strap stop (rad); 65–70° is typical. */
export const DOOR_OPEN_MAX = (68 * Math.PI) / 180;
/** Hinge energy past the stop that tears the door off (J): 11 kN at the pins is ~1.8 kN at the
 *  door through a ~6:1 strap lever, over ~0.12 m of plastic travel at the door (lever and travel guessed). */
export const HINGE_TEAR_J = 220;
/** One slam shut this hard tears the door off (J): 8.9 kN transverse over ~4 cm of striker and
 *  hinge crush (travel guessed). A hard hand slam is ~17 J. */
export const SLAM_TEAR_J = 360;
/** Hinge friction (1/s). */
export const DOOR_DAMP = 0.8;
/** The hinge's detent holds a door against a car-frame push across its slab up to this (m/s²): a jostle leaves it where it hangs. */
export const DOOR_DETENT_ACC = 0.76;
/** The mirror folds about its base up to this (rad) before its stop loads. */
export const MIRROR_FOLD_MAX = (75 * Math.PI) / 180;
/** Energy the mirror's fold stop takes before the mirror snaps off (J), guessed. */
export const MIRROR_BREAK_J = 30;
/**
 * Tail crush (m) at the latch that lets a shut trunk lid spring: 2 cm, guessed. The latch itself holds 9-11 kN fully latched (about 100 J through
 * 10 mm; research note 2026-10-26-trunk-latch-strength), so a blow opens a lid by the tail's intrusion shifting the striker off the latch, not by
 * its own energy: a tap that dents the tail by millimetres leaves it shut. Measured over derby and race fields, 1.2 cm made lids re-spring over
 * and over on wrecks lying against each other (30 springs in one heat), 2 cm sprang no lid the crush rule would not.
 */
export const LID_LATCH_CRUSH_M = 0.02;
/** A swinging door or lid must reach its frame at least this fast (rad/s) for the latch to catch: one creeping home (a sprung gate with no struts settling against its seal at 0.0001 rad/s) rests unlatched, as a real latch needs a push to engage; a hand's close is several rad/s, guessed. */
export const LATCH_CATCH_RATE = 0.2;
/** A crash jam (m at the free edge) a latch still reaches when the part is pushed shut onto it: the striker's play and the seal's squeeze, guessed. */
export const LATCH_REACH_M = 0.05;
/** The free edge's speed (m/s) a lid's latch pop spring throws it up at as the latch lets go: the lightest 0.5 m/s step that carries a hatchback's gate past its struts' dead band (1.5 lets it fall back). */
export const LATCH_POP_MPS = 2;
/** A door's drawn angle (rad) per unit of crash hinge value (`hingeT`): the jam that holds a door ajar. */
const DOOR_JAM = 1.45;
/** C1: a side hit that raises a door's hinge value past this at `DOOR_TEAR_MPS` tears it off. */
const DOOR_TEAR_T = 0.58;

/** The doors' hinge and swinging slab: this car's own door (`style.door`), a uniform slab of `DOOR_MASS` from the hinge to the trailing edge. */
function doorSpec(door: BodyStyle["door"]): HingeSpec {
  return {
    length: door.length,
    kg: DOOR_MASS,
    inertia: (DOOR_MASS * door.length * door.length) / 3,
    // The detent's push as the swing it drives (`swingAccel`: 3/(2L) rad/s² per m/s²), so every door length shrugs off the same jostle.
    dry: (3 * DOOR_DETENT_ACC) / (2 * door.length),
    stop: DOOR_OPEN_MAX,
    jam: DOOR_JAM,
    ajar: DOOR_AJAR,
    tearJ: HINGE_TEAR_J,
    slamJ: SLAM_TEAR_J,
    tearT: DOOR_TEAR_T,
    tearMps: DOOR_TEAR_MPS,
    hx: door.hingeX,
    hz: door.hingeZ,
    dir: 0,
    uy: 0,
    uz: 0,
    lift: 0,
    taper: 0,
    py: 0,
    pz: 0,
  };
}

/** A shut, latched swing on hinge `spec`. */
function newSwing(spec: HingeSpec): DoorHinge {
  return { theta: 0, omega: 0, latched: true, load: 0, mirrorFold: 0, clipAngle: 0, spec };
}

/** Both ends struck within this (s) is a squeeze (`noteContactEnd`). */
export const END_WINDOW = 0.25;
/** A squeeze ends once contact has been quiet this long (s), the deform's re-arm quiet time. */
export const REARM_QUIET_S = 0.3;

/** A door's or lid's free swing within its hinge's `spec`; the crash rule's `hingeT` jams it open on top of this (C1). */
export interface DoorHinge {
  /** Open angle (rad, 0 = shut). */
  theta: number;
  /** Opening rate (rad/s, + opens). */
  omega: number;
  latched: boolean;
  /** Energy the hinges have taken at the stop (J); tears at `spec.tearJ`. */
  load: number;
  /** The door mirror's fold about its base: its `rotation.y` (rad). */
  mirrorFold: number;
  /** The angle (rad) a civilian's clip last set it to (`setClipDoor`): standing there it is no news to a peer, who plays the clip himself. */
  clipAngle: number;
  readonly spec: HingeSpec;
}

/** The flag of a torn part that lies nowhere any more (`PartNetState.flags`), and how far over a loose wheel's bit its own is. */
export const PART_GONE = 8;
export const WHEEL_GONE = 4;

/** Netplay state of a car's detachable parts, lamps and glass, preallocated from `partNetSizes()`. */
export interface PartNetState {
  /** Per part: 1 detached, 2 folding, 4 its swing (a door's, the hood's, the lid's) is latched, 8 it is off and gone from the street (`PART_GONE`). */
  readonly flags: Uint8Array;
  /** Per part × 3: hingeT, swing theta (rad), swing mirrorFold (rad); 0 without a swing. */
  readonly hinge: Float32Array;
  /** Bit i: lamp i intact. */
  lamps: number;
  /** 2 bits per pane: 0 intact, 1 cracked, 2 shattered. */
  glass: number;
  /** Where each pane was struck (`crackSpot`). */
  readonly glassAt: Uint8Array;
  /** Bit i: wheel i is off its hub, loose in the world; bit i + `WHEEL_GONE`: and gone from the street. */
  wheelLoose: number;
  /** Per wheel × 7: world position xyz and quaternion xyzw, while loose. */
  readonly wheels: Float32Array;
  /** The paint's scratch strokes (`PaintScrapes.list`): `scrapeCount` of them, 6 bytes each. */
  readonly scrapes: Uint8Array;
  scrapeCount: number;
  /** The paint's small dents and holes (`PaintHits.list`): `dintCount` of them, 8 bytes each. */
  readonly dints: Uint8Array;
  dintCount: number;
}

type GlassState = "intact" | "cracked" | "shattered";

/** Panes by place: doorL / doorR are the front side windows (they ride the doors; L is -x, the car's right with the nose +z, R is +x, its left: the driver's, `DRIVER_SIDE`). */
export type GlassName = "windshield" | "rear" | "doorL" | "doorR" | "quarterL" | "quarterR";

/** Where a pane's cracks start, in a byte: sixteenths across (low bits) and up. Its middle: a crack nobody's blow made. */
export const CRACK_CENTRE = 0x88;
const CRACK_STEPS = 16;
/** The nearest such spot to (u, v) on a pane, 0 to 1 across and up. */
export function crackSpot(u: number, v: number): number {
  const step = (x: number): number => Math.max(0, Math.min(CRACK_STEPS - 1, Math.round(x * CRACK_STEPS)));
  return step(u) | (step(v) << 4);
}

export type ExitPane = Extract<GlassName, "windshield" | "doorL" | "doorR">;

/** What a hit from the dummies' world strikes (`hitPart`), by code: a pane by its `GLASS_NAMES` index, then the parts that stand out of the body. */
export const HIT_PARTS = ["windshield", "rear", "doorL", "doorR", "quarterL", "quarterR", "mirrorL", "mirrorR", "panelL", "panelR", "swingDoorL", "swingDoorR", "lid", "hood"] as const;
/** The first part code past the panes, and each kind's left code (its right is the next). */
export const HIT_MIRROR = 6;
export const HIT_PANEL = 8;
export const HIT_DOOR = 10;
export const HIT_LID = 12;
export const HIT_HOOD = 13;

/** `ExitPane`s by wire code: `EXIT_PANES.indexOf(car.driverOut)` is a snapshot frame's 2 bits (0: still at the wheel). */
export const EXIT_PANES: readonly (ExitPane | null)[] = [null, "windshield", "doorL", "doorR"];

export type GlassPart = "roof" | "bonnet" | "boot" | "doorLeft" | "doorRight";

export interface GlassPane {
  name: GlassName;
  mesh: THREE.Mesh;
  /** The look it wears now and the colour it wears it in: it draws the shared `glassMaterial(look, tint)`. */
  look: GlassLook;
  tint: number;
  restPos: THREE.Vector3;
  restVerts: Float32Array;
  state: GlassState;
  /** Where its crack map's star sits (`crackSpot`). */
  crackAt: number;
  parts: GlassPart[];
  skin: "glassFront" | "glassRear" | null;
  /** A door's pane is written as the door's paint is: its tables, its frame's place in the car, and which door. */
  paint: { table: PointSkin; origin: THREE.Vector3; door: 0 | 1 } | null;
  /** A quarter pane is set in the body: its rim rides the body's drawn skin (`ridePane`). */
  rim: SkinRide | null;
  /** `paneHeader`: a side pane's top edge at rest, which a roof pressed past it breaks. */
  header: Float64Array;
}

/** Housing + lens on the body skin (never the bumper): breaks only from its own corner's crush. */
export interface Lamp {
  /** Its pose on the skin (`poseLamps`, which also composes its `matrix`), in the class lift's frame (`assignClass` seats it). Parented for its world matrix, never a child: the scene's matrix pass and traversals skip it, `LampBatch.sync` and `lampWorld` bring its world matrix current (forced: its `matrix` is static). */
  seat: THREE.Object3D;
  intact: boolean;
  kind: LampKind;
  side: number;
  /** That corner's bumper-end and wing sensors. */
  sensors: number[];
  hold: LampHold;
  /** The skin its seat was last fitted on (`skinMoved`). */
  fittedOn: Float32Array;
  /** Its unit's own shape on the skin as drawn (`bendLamps`). */
  bend: BentLamp;
  /** Its unit's variant in the lamp batch (`drawnLamp`): 0, the platform housing. */
  variant: number;
}

/**
 * A drawn-only lamp, no light of its own: on the skin (`lamps.brake`, `lamps.sideMarkers`; seated and lifted as a lamp, never broken), or
 * a head's share on the hood / a tail's on the boot lid (`hood` / `boot`), drawn broken once its lamp breaks or its lid tears off; a
 * roof-hinged gate's `lamps.brake` rides the gate and goes dark when it tears off. A lid's fittings ride that lid's own skin (`lid`).
 */
interface LampFitting {
  seat: THREE.Object3D;
  kind: "brake" | "marker" | "hood" | "boot";
  /** What seats it: the one facet of the skin under a small one, or, for a share, the lid's skin all over its lens and what of that it was last fitted on (`skinMoved`). */
  on: { anchor: SkinAnchor } | Pick<Lamp, "hold" | "fittedOn">;
  /** A share's own shape on its lid's skin; null for a small one. */
  bend: BentLamp | null;
  /** The lid it lies on, in whose own frame it is seated; null: the body's skin. */
  lid: THREE.Mesh | null;
  /** Its variant in the lamp batch (`drawnLamp`); 0 for the shared brake and marker units. */
  variant: number;
  /** A share's lamp on the body and its lid's part (set once the parts are registered); a hatch's high brake lamp on its gate has no lamp, only the lid; null on the other brake lamps and the markers. */
  share: { lamp: Lamp | null; lid: DetachPart | null } | null;
  /** A marker's tint (`lamps.sideMarkers[].tint`), multiplied into its unit's colour; null for the rest. */
  tint: THREE.Color | null;
}

export interface DetachPart {
  name: string;
  mirror: boolean; bumper: boolean; // from `name`, set once: the per-step loops branch on them
  object: THREE.Object3D;
  restPos: THREE.Vector3;
  restQuat: THREE.Quaternion;
  /** Its seat's rest scale: a mirror's stretches the platform mirror to its style's reach (`door.mirrorReach` over `MIRROR_REACH`). */
  restScale: THREE.Vector3;
  cage:
    | "bumperFront"
    | "bumperRear"
    | "bonnet"
    | "boot"
    | "roof"
    | "doorLeft"
    | "doorRight"
    | "wingFL"
    | "wingFR"
    | "wingRL"
    | "wingRR";
  attachL: number;
  attachR: number;
  /** "bar": the police light bar, skinned with the roof cage, folds on a hinge along its base across the car (`hingePose`). "quarter", "arch": patches of the body skin (`car-panels.ts`). */
  hinge: "cowl" | "tail" | "two-point" | "door" | "bar" | "quarter" | "arch";
  detached: boolean;
  folding: boolean;
  hingeT: number;
  /** The most `syncAttachedParts` may raise `hingeT` to: a panel pushed back onto the body stays dented below it. Host state, not netted. */
  hingeMax: number;
  /** Wind wear of a hinged panel or bumper, 0..1 (`windWear`): it comes off at 1. Host state, not netted. */
  fatigue: number;
  velocity: THREE.Vector3;
  angular: THREE.Vector3;
  radius: number;
  /** Doors, the hood and the trunk lid own their hinge; a mirror shares its door's. */
  swing: DoorHinge | null;
  /** Quarter panels and arch flares: the patch of body skin they are (null on every other part); once hinged, whether the shell is in the scene (the body under it is primer). */
  region: PanelRegion | null;
  /** Bumpers: the body's vertices they cover, bare metal once they are gone (`setBare`); null on every other part. */
  bare: Int32Array | null;
  open: boolean;
  /** The hinge value the open shell was last posed at (`shellPose`): an attached panel is re-posed only when it changes (a changed skin re-poses all, `skinPanels`). */
  posed: number;
  /** The shell flutter its last pose bent with (`shellPose`), -1..1: a re-pose for the road alone bends with it again. */
  shellFlutter: number;
  /** The road held up part of the open arch shell's drop in its last pose (`poseShell`): it is re-posed while it rests there, and torn off it leaves free of the road (`detachPart`). */
  held: boolean;
  /** What `standsAsPosed` reads: the pose a part that poses from its own state last wrote (NaN before the first). */
  poseMemo: Float64Array;
  dent: DentState;
  /** The shape it flies as (`stepLoose`), preallocated; measured when it first flies. */
  shape: LooseShape;
}

/**
 * A loose body's points and inertia (`loose-step.ts`): `count` points (0: not measured yet) as offsets from its middle `centre`, in the object's
 * own axes, and its inverse inertia per unit mass about those axes.
 */
export interface LooseShape {
  readonly points: Float64Array;
  count: number;
  readonly centre: THREE.Vector3;
  /** The half extents (m) of its bounding box about `centre`, in its own axes: its inertia's box and its wind plate's size (`blow`). */
  readonly half: THREE.Vector3;
  /** The axis (0 x, 1 y, 2 z) its drawn surface faces most, by projected area: the normal of the plate the wind meets (`blow`). Measured with the box (`boxShape`). */
  plate: 0 | 1 | 2;
  /** Its points are that box's corners and edge middles (`halfBox`); else they are the drawn shell's own (`boxShape`) or a wheel's rims. */
  box: boolean;
  /**
   * It flies as its drawn shell's own points where its box has an empty corner (`boxShape`): every torn part but the mirrors and the light
   * bar. A torn bumper is a U in plan (its swept ends and seam cover) and an L side-on, a door, quarter or arch a curved sheet, and as a box
   * each rested on a corner its shell does not fill (12-73 cm off anything drawn).
   */
  readonly shell: boolean;
  /** A bumper: on one point of the road against its car it sleeps as on two (`stepLoose`). */
  readonly bumper: boolean;
  readonly invI: THREE.Vector3;
  /** The farthest a point is from `centre` (m): the body's bounding radius. */
  reach: number;
  /** At rest with nothing near that could change what it rests on: `stepLoose` leaves it be until something does. */
  asleep: boolean;
  /** The middle's ground position (x, z) where it fell asleep: what `stirNear` asks about while it lies there (nothing moves a sleeper's pose). */
  sleepX: number;
  sleepZ: number;
  /** The last step found no contact at any point: a box then tests its eight corners first (its twelve edge middles only once a corner touches). */
  airborne: boolean;
  /** Seconds it has rested on two points or more at no more than rest speed (`stepLoose`): on two it sleeps once this reaches `TWO_POINT_REST_S`. Kept while it sleeps, so a stir that finds it still resting puts it back to sleep at once. */
  restFor: number;
}

export interface LooseBody {
  object: THREE.Object3D;
  velocity: THREE.Vector3;
  angular: THREE.Vector3;
  radius: number;
  shape: LooseShape;
}

/** A popped wheel: a loose body with the flag the car keeps of it and its tyre's width (m, at wheel scale 1), the disk it flies as. */
export type LooseWheel = LooseBody & { loose: boolean; width: number };

/** Seats what `hold` holds on `skin` as that is now, only where the skin under it moved since `fittedOn`. */
function seatHeld(seat: THREE.Object3D, { hold, fittedOn }: Pick<Lamp, "hold" | "fittedOn">, skin: ArrayLike<number>): void {
  if (!skinMoved(hold, skin, fittedOn)) return;
  poseLampHeld(hold, skin, seat.position, seat.quaternion);
  seat.updateMatrix();
}

/** Seats a lamp fitting on `skin`, its lid's or the body's, as that is now. */
function seatLampFitting({ seat, on, bend }: LampFitting, skin: ArrayLike<number>): void {
  if ("hold" in on) {
    seatHeld(seat, on, skin);
    bend?.follow(skin, seat.matrix);
    return;
  }
  poseOnSkin(on.anchor, skin, seat.position, seat.quaternion);
  seat.updateMatrix();
}

/** What the game does to a car outside the crash sim, between steps: a door swung (its side, its angle in rad), a pane shot (its index), a push (m/s). */
export const POKE = { door: 0, glass: 1, shove: 2, fitting: 3, dint: 4 } as const;

/** The car's state and build. Layers stack `CarCore` → `CarParts` → `DeformableCar` (the one anything constructs). */
export abstract class CarCore {
  readonly group = new THREE.Group();
  readonly body: THREE.Mesh;
  readonly deform: StreamedDeformation;
  readonly paint: CarPaint;
  readonly style: BodyStyle;
  /** The style's sim frame: its rig, wheels, body box, centre of mass and underside. */
  readonly frame: CarFrame;
  readonly wheels: THREE.Group[] = [];
  /** Per wheel: off its popped hub and loose in the world (`dropWheel`), with its own motion. */
  protected readonly looseWheels: LooseWheel[] = [];
  /** The paint's scratches from slides (`DeformableCar.scrape`): damage state, carried with the wreck section. */
  readonly scratches = new PaintScrapes();
  /** The small dents and bullet holes in its paint (`DeformableCar.dint`): damage state too, carried with the scratches. */
  readonly hits = new PaintHits();
  readonly velocity = new THREE.Vector3();
  readonly angular = new THREE.Vector3();
  /** What this slice's own step took off `velocity` (m/s): written by `stepWorld`, read by the passes after it in the same slice (a tyre held by a post). */
  readonly sliceTook = new THREE.Vector3();
  readonly forward = new THREE.Vector3(0, 0, 1);
  readonly right = new THREE.Vector3(1, 0, 0);
  readonly fwdFlat = new THREE.Vector3(0, 0, 1);
  readonly rightFlat = new THREE.Vector3(1, 0, 0);

  speed = 0;
  crashed = false;
  /** Off the fleet disc and 2 m down (`CrashEngine.stepEdge`): a frozen copy of the car dropping on the rigid step's flight; no contacts with other cars, deform or skin. */
  falling = false;
  /** Fell 20 m below the fleet disc and burst into smoke (`CrashEngine.setVaporized`): hidden and out of the sim until respawned. */
  vaporized = false;
  /** Just put back on the road among moving cars (`CarRecord.softSince`): it and the others pass through each other. */
  ghost = false;
  /** The pane the driver was thrown out through, null while he is in the car (`EjectionWatch`). Sim state: a race gives the car no pedals or steering while it is set
   *  (`RaceDirector.drive`) and counts it a wreck (`judge`); netplay snapshots and highlight clips carry it. `resetVisual` puts him back. */
  driverOut: ExitPane | null = null;
  /** Told of every `POKE`: the recorder's, null while nothing records this car. */
  poked: ((car: CarCore, kind: number, a: number, b: number, c: number) => void) | null = null;
  yaw = 0;
  roll = 0;
  pitch = 0;
  spawnSpeed = 0;
  /** Times this car was put on a spot (`placeAt`: a respawn, a wake, a start): the recorder keys a step the count moved in. */
  placements = 0;
  /** The `placements` count an AI driver last turned the wheel at (`applyAiDrive`): a car put on a spot since starts with its wheel straight. */
  aiPlacements = 0;
  /** Times its engine was killed from outside the crash sim (`disable`): the recorder keys a step the count moved in, and a clip keeps that keyframe for the car. */
  kills = 0;
  /** Last slice's drive (applyDrive writes it). `spin`: the driven wheels' longitudinal slip ratio 0–1; `lock` / `slide`: 0–1 wheel slip for tyre FX (brake lock-up, sideways slide); `spinSpeed`: m/s the driven wheels' tread runs ahead of the body, 0 gripping (state: a spin builds and fades over the driveline's rotating mass, so it rides in the flight block and on the wire; the gear and revs are read off `along + spinSpeed`); `drift`: the drift assist's state; `hold`: sideways grip (m/s) left this step, spent by a face the car is pressed on (`wallBounce`); `ebrakeK`: the handbrake grip actually applied, 0–1, ramped in and out over `DRIVE.ebrakeIn` / `ebrakeOut`; `boostK`: the boost thrust applied, 0 or 1. A car put on a spot gets it back as built (`stopDrive`). */
  readonly drive = { ...DRIVE_AT_REST };
  /** A push from outside the crash sim (a bullet's), m/s. A wreck's masses take it with its body: left behind, a lasting push at a wall ran the two apart until the car left the map. */
  shove(x: number, y: number, z: number): void {
    this.poked?.(this, POKE.shove, x, y, z);
    this.velocity.x += x;
    this.velocity.y += y;
    this.velocity.z += z;
    if (!this.deform.massActive) return;
    for (const m of this.deform.masses) {
      if (!m.dynamic) continue;
      m.vel.x += x;
      m.vel.y += y;
      m.vel.z += z;
    }
  }

  /** The pedal (0–1) a driver holds on the grid, eased: the dial's and the engine voice's revs while the sim holds the car on its brakes (`carRpm`). Presentation only: no sim state, in no digest or clip; the race writes it each step, a guest eases it (`easeGridRevs`). */
  gridRev = 0;
  /** A wreck at rest: `integrateWreck` skips its rigid step until something moves it (`wake`). */
  asleep = false;
  /** Seconds the wreck has rested (`integrateWreck`); it sleeps at `WRECK_REST_S`. */
  restS = 0;
  /** Plan position where it fell asleep: a moved prop, solid or awake car top within reach wakes it (`stirNear`). */
  sleepX = 0;
  sleepZ = 0;
  /** The slice (0-based) of the step `stepWorld` last ran in which a sleeping wreck was woken by something that moves coming within reach (`stirNear`), −1: none. The recorder keeps it per step (`HighlightClip.stirs`): a replay without the cars that stirred it wakes it there. */
  stirSlice = -1;
  /** Contact rows the last rigid step solved (tyres + points). */
  contacts = 0;
  /** The world lets intact cars rest (`World.restSleep`, set by `stepWorld` each step): a still, undriven car on its tyres sleeps (`settleIntact`). */
  restSleep = false;
  /** `applyDrive` was called on this car since its last rigid step: a driver (or a hold) is on it, so it does not sleep. */
  drove = false;

  wake(): void {
    this.asleep = false;
    this.restS = 0;
  }

  protected world: THREE.Scene;
  protected onGlass: GlassBurst | null;
  protected bodyMat: THREE.MeshPhysicalMaterial;
  /** The paints a look gave this car's lids and doors (`wearCarLook`), so one roughness can be written to all its paint. */
  private lookPaints: readonly THREE.MeshPhysicalMaterial[] = [];

  /** A look's own paints, from now on kept at the body paint's roughness. */
  adoptPaints(paints: readonly THREE.MeshPhysicalMaterial[]): void {
    this.lookPaints = paints;
  }

  get paintRoughness(): number {
    return this.bodyMat.roughness;
  }

  /** One roughness for the body's paint and every paint a look gave the car: a scuffed or reset car stays one finish. */
  setPaintRoughness(r: number): void {
    this.bodyMat.roughness = r;
    for (let at = 0; at < this.lookPaints.length; at++) this.lookPaints[at]!.roughness = r;
  }

  /** Each drawn wheel's turn about its axle (rad): a popped wheel leaves at it (`dropWheel`), so the flight block carries it. */
  protected readonly wheelSpin = new Float64Array(4);
  /** Each drawn wheel's rate about its axle (rad/s, forward positive): what turns `wheelSpin`. */
  readonly wheelRate = new Float64Array(4);
  /** Throttle (−1..1) of a driven body in the air, which winds its wheels up (`applyDrive` writes it; drive state idles there). */
  airThrottle = -0;
  /** Every pane (`addGlass`); a car the distance detail has cut draws the shown ones through `CoverBatch`. */
  readonly glassPanes: GlassPane[] = [];
  /** The detachable parts, read-only (audio hears their hinges, snaps and slides). */
  get partList(): readonly DetachPart[] {
    return this.parts;
  }

  /** The four wheels' loose state, read-only (audio hears a popped wheel bounce and roll). */
  get wheelList(): readonly LooseWheel[] {
    return this.looseWheels;
  }

  protected parts: DetachPart[] = [];
  /** [left, right] door and mirror parts, also listed in `parts`. */
  protected doorParts: DetachPart[] = [];
  protected mirrorParts: DetachPart[] = [];
  /** [left, right] quarter panels, also listed in `parts`. */
  protected quarterParts: DetachPart[] = [];
  /** The trunk lid, hatch or tailgate, also listed in `parts`. */
  protected lidPart!: DetachPart;
  /** The hood, also listed in `parts`: it swings on the lid's law. */
  protected hoodPart!: DetachPart;
  /** Seconds since the [front, rear] end was last struck (`noteContactEnd`). */
  protected readonly endAgo = new Float64Array([9, 9]);
  /** Smallest striker reach (m from centre along the length) since the squeeze began. */
  protected endReach = Infinity;
  protected endSqueeze = false;
  readonly lamps: Lamp[] = [];
  readonly lampFittings: LampFitting[] = [];
  /** Hood, boot lid, doors, bumpers: they lie on the shell until a crash or hinge moves them, so an undamaged car's sun shadow is `restCaster` alone (`CarParts.settleCasters`); far-car detail cuts treat them as casters anyway. */
  readonly flushCasters: THREE.Mesh[] = [];
  /** The style's rest caster: body and every flush part at rest as one decimated shell in the car frame. `PartBatch.casters` draws it at the car's group, instanced per style, while `restCasts`. */
  readonly restCaster: THREE.BufferGeometry;
  /** Whether the car is flush (`CarParts.settleCasters`): its sun shadow is `restCaster`, and the body and flush parts cast none. */
  restCasts = false;
  /** The parts that close the body's openings: the hood over the engine bay, the boot lid over the boot cut, the doors over the door cut to the sill. A far-cut car draws them through `CoverBatch`, so it is never see-through. */
  readonly apertureParts: THREE.Mesh[] = [];
  protected hullHelper: THREE.LineSegments | null = null;
  abstract readonly cage: CarCage;
  private bumperF: THREE.Group;
  private bumperR: THREE.Group;
  /** The front and rear bumper meshes, in that order: a player's bumper colour recolours them (`car-look.ts`). */
  protected readonly bumperMeshes: THREE.Mesh[] = [];
  /** The [front, rear] bumper's box in the rest frame (`ensureRestFrame`'s), as built, and the material it draws in. */
  protected readonly bumperBoxes: THREE.Box3[] = [];
  protected readonly bumperMaterials: MaterialId[] = [];
  /** The [front, rear] bumper parts, also listed in `parts`. */
  protected bumperParts!: readonly [DetachPart, DetachPart];
  /** Each bumper's cover on the body's skin (`rideCover`), its group's pose in the car's frame before it hangs, how it hangs there in still air (`noteHang`), and the write of the drawn skin it was last laid on (`DeformableCar.skinSerial`). */
  protected coverRides!: readonly CoverRide[];
  protected readonly coverPoses: readonly [THREE.Matrix4, THREE.Matrix4] = [new THREE.Matrix4(), new THREE.Matrix4()];
  /** Where the front bumper stands before it hangs: what a grille on the nose is drawn on (`moveGrilleStand`). In no scene; `PoseBlend` draws it between two writes as it does the bumper. */
  protected readonly grilleStand = new THREE.Object3D();
  protected readonly coverHangs: readonly [THREE.Matrix4, THREE.Matrix4] = [new THREE.Matrix4(), new THREE.Matrix4()];
  protected readonly coverSkins = new Int32Array(2).fill(-1);
  /** What each cover was last laid by of the drawn skin (`CoverRide.reads`); its first number NaN: laid otherwise since. */
  private coverReads!: readonly Float32Array[];
  /** Counts the writes of a cover's mesh, laid on the skin or its push bar moved, and the times it was found lying as it would be laid. */
  protected coverWrites = 0;
  /** What draws this car between two of its skin's writes and has its picture in the meshes now (`PoseBlend`): it puts back what was written there. */
  shownBlend: { putBack(): void } | null = null;
  protected hood: THREE.Mesh;
  protected trunk: THREE.Mesh;
  protected doorL: THREE.Group;
  protected doorR: THREE.Group;
  protected doorMeshL: THREE.Mesh;
  protected doorMeshR: THREE.Mesh;
  protected hoodRest: Float32Array;
  protected trunkRest: Float32Array;
  protected doorLRest: Float32Array;
  protected doorRRest: Float32Array;
  /** The Car contour strength the rest shells' normals were last baked at (`bakeRestNormals`). */
  protected smoothedWith = 0;
  /** The body, bonnet, boot lid and door skins' rest normals at `smoothedWith`: shared with the style's other cars, read only. */
  protected bakedRest: Record<ShellName, Float32Array | null> = { body: null, hood: null, trunk: null, doorL: null, doorR: null };
  protected hoodOrigin: THREE.Vector3;
  protected trunkOrigin: THREE.Vector3;
  /** Each door skin's rest seat in the car frame (hinge + `doorSkinZ`), and its A5 tables there: it skins as the body paint does, the hinge pose turning it after. */
  protected doorLOrigin: THREE.Vector3;
  protected doorROrigin: THREE.Vector3;
  protected doorLSkin: PointSkin;
  protected doorRSkin: PointSkin;
  /** The door skin's face vertices each door card stands behind (`doorCardFace`), left then right. */
  protected doorCardFaces: [Int32Array, Int32Array];
  /** The door skin's vertex (offset) at each mirror's foot, and how far (m) a dent has carried it, left then right: the drawn mirror goes with it (`posePart`). */
  protected readonly mirrorFeet: [number, number] = [0, 0];
  protected readonly mirrorRides = [new THREE.Vector3(), new THREE.Vector3()] as const;
  /** The windshield under the wipers. */
  private wiperRide: PaneRide | null = null;
  /** The chrome trims that follow a crushed body (`CarCore.addGlass`), written with the panels (`skinPanels`). */
  protected readonly trims: TrimFollow[] = [];
  /** The cabin's pose, holding its shell, seats and wheel (`CarCabin`): `fitInterior` moves it with the crushed cell. */
  readonly interior: THREE.Group;
  /** The interior kit, the engine bay and the crash bars, placed by the style. */
  readonly cabin: CarCabin;
  /** The lifted truck's frame and axles (`BodyStyle.underbody`); null on other styles. */
  readonly underbody: CarUnderbody | null;
  private mirrorL: PartSeat;
  private mirrorR: PartSeat;
  /** The mirror's base, m out from the car's axis: the door hinge plus the drawn mirror seat (`mirrorSeatX`); the sim's mirror folds about it and reaches `style.door.mirrorReach` past it. */
  readonly mirrorBaseX: number;
  /** The drawn mirror's lowest and highest point (m, car frame): the heights a striker meets it at. */
  readonly mirrorSpanY: readonly [number, number];
  /** The static parts, drawn by PartBatch: one of each kind indexed by PartKind, then the further ones (`carPartSeats`). */
  readonly partSeats: readonly PartSeat[] = carPartSeats();
  /** Police roof light bar (skinned with the roof cage), its part, rest shape and seat; null on other styles. */
  protected lightBar: THREE.Mesh | null = null;
  protected lightBarPart: DetachPart | null = null;
  protected lightBarRest: Float32Array | null = null;
  protected readonly lightBarOrigin = new THREE.Vector3();
  private readonly regions: readonly PanelRegion[];
  private sirenMat: THREE.MeshStandardMaterial | null = null;
  /** What flashes with the sirens on: the cruiser's own light bar, or what the body hung on the car has (`ServiceShells`); null: nothing. */
  sirenLamps: SirenLamps | null = null;
  /** The body hung on the car over its own (a bus's, a rubbish truck's: `ServiceShells`), solid to whoever meets it as his own body is; null: none. The car's own physics does not know it. */
  hungBody: HungBody | null = null;
  private sirensOn = false;
  private sirenLit = 0;
  /** How much snow stands on it (0 to 1), read by all its paints; drawing only (`setStandingSnow`). */
  readonly standingSnow = { value: 0 };
  /** The same of its panes, in steps (`glassMaterial`). */
  private paneSnow = 0;

  constructor(paint: CarPaint, world: THREE.Scene, onGlass: GlassBurst | null = null, style: CarStyleId = "sedan") {
    this.paint = paint;
    this.style = CAR_STYLES[style];
    this.frame = carFrame(this.style);
    this.world = world;
    this.onGlass = onGlass;
    this.group.name = paint.name;

    const livery = this.style.livery;
    this.bodyMat = makePaintMaterial(livery?.body ?? paint.body, this.style.paintFinish, this.standingSnow);
    const doorMat = livery ? makePaintMaterial(livery.doors, this.style.paintFinish, this.standingSnow) : this.bodyMat;
    const bodyGeo = ownGeometry(this.style, "body");
    this.regions = panelRegions(this.style, bodyGeo);
    this.body = new THREE.Mesh(bodyGeo, this.bodyMat);
    this.body.castShadow = true;
    this.body.receiveShadow = true;
    this.group.add(this.body);
    this.deform = new StreamedDeformation(bodyGeo, this.frame.rig);

    this.cabin = new CarCabin(this.style, this.partSeats, this.group, this.body);
    this.interior = this.cabin.pose;

    this.hood = new THREE.Mesh(ownGeometry(this.style, "hood"), this.bodyMat);
    this.hood.castShadow = true;
    this.hood.position.set(0, this.style.hood.origin[0], this.style.hood.origin[1]);
    this.group.add(this.hood);
    this.trunk = new THREE.Mesh(ownGeometry(this.style, "trunkLid"), this.bodyMat);
    this.trunk.castShadow = true;
    const [pivotY, pivotZ] = bootPivot(this.style.boot);
    this.trunk.position.set(0, pivotY, pivotZ);
    this.group.add(this.trunk);
    if (this.style.lightBar) {
      this.sirenMat = makeSirenMaterial();
      this.lightBar = new THREE.Mesh(ownGeometry(this.style, "policeLightBar"), this.sirenMat);
      this.lightBar.name = LIGHT_BAR;
      this.lightBar.castShadow = true;
      // Feet soles on the roof's dome where they stand, not the crown between them (that sank them 0.5–2.3 cm). Over the B-pillars, on
      // the roof's flat crown: at -0.02 m its 0.18 m feet stood on the fastback's falling roof, a sole 1.7 cm in the air.
      const z = (this.style.bPillar.rear + this.style.bPillar.front) / 2;
      this.lightBar.position.set(0, roofTopY(LIGHT_BAR_FOOT.x, z, this.style) - LIGHT_BAR_FOOT.sole, z);
      this.lightBarOrigin.copy(this.lightBar.position);
      this.group.add(this.lightBar);
      this.lightBarRest = this.copyRest(this.lightBar.geometry);
      this.sirenLamps = { mesh: this.lightBar, lenses: LIGHT_BAR_LENS };
    }

    const door = this.style.door;
    this.doorL = new THREE.Group();
    this.doorR = new THREE.Group();
    this.doorL.position.set(-door.hingeX, door.hingeY, door.hingeZ);
    this.doorR.position.set(door.hingeX, door.hingeY, door.hingeZ);
    this.doorMeshL = new THREE.Mesh(ownGeometry(this.style, "doorLeft"), doorMat);
    this.doorMeshL.position.set(0, 0, doorSkinZ(this.style));
    this.doorMeshL.castShadow = true;
    this.doorMeshR = new THREE.Mesh(ownGeometry(this.style, "doorRight"), doorMat);
    this.doorMeshR.position.set(0, 0, doorSkinZ(this.style));
    this.doorMeshR.castShadow = true;
    this.doorL.add(this.doorMeshL);
    this.doorR.add(this.doorMeshR);
    // The sim measures each card's own box; a torn card draws as the batch does, inside every door skin.
    for (const [door, kind, sign] of [[this.doorL, PART_KIND.liningL, -1], [this.doorR, PART_KIND.liningR, 1]] as const) {
      this.partSeats[kind]!.drawn = drawnDoorCard(sign);
      door.add(this.partSeats[kind]!);
    }
    this.group.add(this.doorL, this.doorR);

    this.hoodRest = this.copyRest(this.hood.geometry);
    this.trunkRest = this.copyRest(this.trunk.geometry);
    this.doorLRest = this.copyRest(this.doorMeshL.geometry);
    this.doorRRest = this.copyRest(this.doorMeshR.geometry);
    this.hoodOrigin = this.hood.position.clone();
    this.trunkOrigin = this.trunk.position.clone();
    this.doorLOrigin = this.doorL.position.clone().add(this.doorMeshL.position);
    this.doorROrigin = this.doorR.position.clone().add(this.doorMeshR.position);
    this.doorLSkin = this.deform.bindPoints(this.doorLRest, this.doorLOrigin);
    this.doorRSkin = this.deform.bindPoints(this.doorRRest, this.doorROrigin);
    this.doorCardFaces = [doorCardFace(this.style, -1, this.doorLRest), doorCardFace(this.style, 1, this.doorRRest)];
    // The ground lift a hinged door's pose takes (`posePart`), the lid's half width (`lidProfile`) and the dummies' world (`partBox`) read the rest box, not the dent the skin writes.
    for (const mesh of [this.doorMeshL, this.doorMeshR, this.trunk, this.hood]) keepRestBox(mesh.geometry);
    this.flushCasters.push(this.hood, this.trunk, this.doorMeshL, this.doorMeshR);
    if (this.style.details) for (const mesh of [this.body, this.hood, this.trunk, this.doorMeshL, this.doorMeshR]) ensureRestFrame(mesh, this.group);
    for (const material of new Set([this.bodyMat, doorMat])) applyDetailMap(material, this.style);
    this.apertureParts.push(this.hood, this.trunk, this.doorMeshL, this.doorMeshR);

    const accent = livery?.accent ?? paint.accent;
    this.bumperF = this.makeBumper(true, accent, livery?.body ?? paint.body);
    this.bumperR = this.makeBumper(false, accent, livery?.body ?? paint.body);
    this.scratches.cover = paintCover(this.style, [this.body, this.hood, this.trunk, this.doorMeshL, this.doorMeshR, ...this.bumperMeshes], this.group);
    this.group.add(this.bumperF, this.bumperR);
    // As the body does: in a building's shade a hood, doors and bumpers without it stood sunlit between shaded fenders.
    for (const part of this.flushCasters) part.receiveShadow = true;
    if (this.lightBar) this.lightBar.receiveShadow = true;
    this.restCaster = this.styleRestCaster();
    this.addLamps();

    // The cage stand, not the drawn skin's: the mirror's base and a torn mirror's start pose (its world position at detach) are sim; the drawn skin's 1 mm lower stand leaves the arm root that far off it.
    const seatX = mirrorSeatX(this.style, true);
    this.mirrorBaseX = door.hingeX + seatX;
    this.mirrorL = this.partSeats[PART_KIND.mirrorL]!;
    this.mirrorR = this.partSeats[PART_KIND.mirrorR]!;
    for (const [seat, sign, doorGroup] of [[this.mirrorL, -1, this.doorL], [this.mirrorR, 1, this.doorR]] as const) {
      seat.position.set(sign * seatX, door.mirrorY, -(door.mirrorZ ?? 0));
      seat.scale.x = door.mirrorReach / MIRROR_REACH;
      doorGroup.add(seat);
      const side = sign < 0 ? 0 : 1;
      this.mirrorFeet[side] = nearestVertex(side === 0 ? this.doorLRest : this.doorRRest, seat.position.x, seat.position.y, seat.position.z - doorSkinZ(this.style));
    }
    for (const seat of this.partSeats) ({ variant: seat.variant, geometry: seat.drawn } = drawnPart(seat.kind, drawnStyle(this.style)));
    const cap = new THREE.Box3().setFromBufferAttribute(this.mirrorR.drawn.getAttribute("position") as THREE.BufferAttribute);
    this.mirrorSpanY = [door.hingeY + door.mirrorY + cap.min.y, door.hingeY + door.mirrorY + cap.max.y];
    this.setPartPaint(livery?.body ?? paint.body, livery?.doors ?? paint.body);

    this.addGlass();
    // The wipers ride the windshield pane (their geometry is in its car space): they go where it goes, and hide with it once it shatters.
    const windshield = this.glassPanes.find((g) => g.name === "windshield")!;
    windshield.mesh.add(this.partSeats[PART_KIND.wipers]!);
    this.wiperRide = rideOfPane(this.partSeats[PART_KIND.wipers]!.drawn, windshield.restVerts);
    this.registerParts();
    this.cabin.watch(this.parts);
    this.buildHullHelper();

    // Transforms only: the engine's WheelBatch draws every car's wheels in one instanced call.
    for (const [x, y, z] of this.frame.wheels) {
      const w = new THREE.Group();
      w.position.set(x, y, z);
      this.group.add(w);
      this.wheels.push(w);
      this.looseWheels.push({ object: w, velocity: new THREE.Vector3(), angular: new THREE.Vector3(), radius: this.frame.rig.tyre.r, width: 2 * this.frame.rig.tyre.halfW, shape: newLooseShape(), loose: false });
    }
    this.underbody = this.style.underbody ? new CarUnderbody(this.style, this.partSeats, this.group, this.wheels) : null;
    this.group.castShadow = true;
    const strength = smoothingNow();
    this.bakeRestNormals(strength);
    if (strength > 0) this.paintRestNormals(SHELLS);
    // The tables the tyre hold reads, made with the style's first car so that no frame of a crash makes them.
    skinShape(this.deform.restSkin, this.body.geometry);
    skinShape(this.hoodRest, this.hood.geometry);
    for (const seat of this.partSeats) if (seat.kind === PART_KIND.interior || seat.kind === PART_KIND.engineBay) topSamples(seat.drawn);
  }

  private copyRest(geo: THREE.BufferGeometry): Float32Array {
    const pos = geo.getAttribute("position") as THREE.BufferAttribute;
    return new Float32Array(pos.array as Float32Array);
  }

  /** Bakes (once per style) the shells' rest normals at `strength`: the style's built ones at 0. They reach a shell through `paintRestNormals`. */
  protected bakeRestNormals(strength: number): void {
    this.smoothedWith = strength;
    this.bakedRest.body = restNormalsOf(this.style, "body", strength);
    this.bakedRest.hood = restNormalsOf(this.style, "hood", strength);
    this.bakedRest.trunk = restNormalsOf(this.style, "trunkLid", strength);
    this.bakedRest.doorL = restNormalsOf(this.style, "doorLeft", strength);
    this.bakedRest.doorR = restNormalsOf(this.style, "doorRight", strength);
  }

  /** The baked rest normals onto the named shells (a shell with none baked keeps its own). */
  protected paintRestNormals(shells: readonly ShellName[]): void {
    for (const name of shells) {
      const baked = this.bakedRest[name];
      if (baked) this.paintNormals(this.shellGeometry(name), baked);
    }
  }

  private paintNormals(geo: THREE.BufferGeometry, normals: Float32Array): void {
    const attr = geo.getAttribute("normal") as THREE.BufferAttribute;
    (attr.array as Float32Array).set(normals);
    attr.needsUpdate = true;
  }

  protected shellGeometry(name: ShellName): THREE.BufferGeometry {
    if (name === "body") return this.body.geometry;
    if (name === "hood") return this.hood.geometry;
    if (name === "trunk") return this.trunk.geometry;
    return (name === "doorL" ? this.doorMeshL : this.doorMeshR).geometry;
  }

  /** A shell's baked rest normals while the car draws round (`smoothedWith` above 0), else null: the sim's own. */
  protected drawnRest(name: ShellName): Float32Array | null {
    return this.smoothedWith > 0 ? this.bakedRest[name] : null;
  }

  /** `p`, a bumper back at its seat: its cover follows from there. */
  private seatCover(p: DetachPart): void {
    const i = p === this.bumperParts[0] ? 0 : 1;
    p.object.updateMatrix();
    this.coverPoses[i].copy(p.object.matrix);
    this.coverHangs[i].copy(p.object.matrix);
    this.forgetCover(i);
    // At rest too, where no grille stands on it: the next dent is drawn from here on.
    if (i === 0) this.moveGrilleStand();
  }

  /** Bumper `i`'s cover is to be laid again, whatever the skin under it does. */
  protected forgetCover(i: number): void {
    this.coverSkins[i] = -1;
    this.coverReads[i]![0] = NaN;
  }

  /** Whether bumper `i`'s cover, unmoved since it was last laid, lies on `skin` as it would be laid now: a tyre's hold lifts the arch and mostly leaves the bumpers' skin alone. */
  protected coverLies(i: number, skin: Float32Array): boolean {
    if (skinMoved(this.coverRides[i]!, skin, this.coverReads[i]!)) return false;
    const { geometry } = this.bumperMeshes[i]!;
    writesOf(geometry.getAttribute("position")).keeps++;
    writesOf(geometry.getAttribute("normal")).keeps++;
    this.coverWrites++;
    return true;
  }

  /** `p`, a bumper back at its seat (`resetVisual`): its cover as built. */
  protected restCover(p: DetachPart): void {
    const i = p === this.bumperParts[0] ? 0 : 1;
    this.restoreRest(this.bumperMeshes[i]!.geometry, this.coverRides[i]!.rest);
    if (!this.coverRides[i]!.fitting?.onLid) this.seatFitting(i);
    this.seatCover(p);
  }

  /** Bumper `i`'s rigid fitting (`CoverRide.fitting`): the front one's grille, the rear one's plate, which may hang on the boot lid (`FittingHold.onLid`). */
  protected fittingOf(i: number): PartSeat {
    return this.partSeats[i === 0 ? PART_KIND.grille : PART_KIND.tailTrim]!;
  }

  /** The front bumper's grille where all four of its corners are held to the nose's skin: it stays there when its bumper hangs, and leaves with it when that tears off. Null for one with a corner on the bumper's cover (a sedan's, most of it in that cover), and for a plate, which hangs with its bumper. */
  protected fittingOnBody(i: number): PartSeat | null {
    const hold = this.coverRides[i]!.fitting;
    return i === 0 && hold !== null && hold.panel.points.length === 0 ? this.fittingOf(i) : null;
  }

  /** The front bumper is posed and does not hang yet: the grille's stand goes there, before it by as far as the bumper itself went back, at most what its style says (`grille.dentedOut`). What tears off with the bumper stays without that. */
  protected moveGrilleStand(): void {
    const { object, restPos } = this.bumperParts[0];
    const { position, quaternion, scale } = object;
    this.grilleStand.position.copy(position);
    this.grilleStand.position.z += Math.min(this.style.grille?.dentedOut ?? 0, Math.max(0, restPos.z - position.z));
    this.grilleStand.quaternion.copy(quaternion);
    this.grilleStand.scale.copy(scale);
  }

  /** Bumper `i`'s fitting at its seat on it. */
  private seatFitting(i: number): void {
    const fitting = this.fittingOf(i);
    fitting.standOn(null);
    fitting.position.set(0, i === 0 ? GRILLE_SEAT.y : 0, i === 0 ? GRILLE_SEAT.z : 0);
    fitting.quaternion.identity();
    fitting.updateMatrix();
  }

  /** Bumper `i`'s cover was just laid on `skin`: its fitting goes with it and with the skin behind it. */
  protected poseFitting(i: number, skin: Float32Array): void {
    const hold = this.coverRides[i]!.fitting;
    if (hold === null || hold.onLid) return;
    const fitting = this.fittingOf(i);
    poseHeld(hold, this.bumperMeshes[i]!.geometry.getAttribute("position").array as Float32Array, skin, this.coverPoses[i]!, fitting.position, fitting.quaternion);
    fitting.updateMatrix();
  }

  /** The boot lid's skin was just written: a plate that hangs on it stands on that skin, in the lid's own frame. */
  protected posePlate(): void {
    const hold = this.coverRides[1]!.fitting;
    if (hold === null || !hold.onLid) return;
    const plate = this.fittingOf(1);
    const lid = this.trunk.geometry.getAttribute("position").array as Float32Array;
    poseHeld(hold, lid, lid, this.trunk.matrix, plate.position, plate.quaternion);
    plate.updateMatrix();
  }

  /** The lamps in the meshes of the bumpers on the car drawn or not: a far car's go with its other small parts (`CarDetail`), a torn bumper's stay on it wherever its car is (`detachPart`). */
  showBumperLamps(on: boolean): void {
    for (let i = 0; i < 2; i++) if (!this.bumperParts[i]!.detached) showLamps(this.bumperMeshes[i]!, on);
  }

  /** The shell's rest skin back in `geo`, its normals the drawn rest ones (`normals`) or, with none, computed. */
  protected restoreRest(geo: THREE.BufferGeometry, rest: Float32Array, normals: Float32Array | null = null): void {
    const pos = geo.getAttribute("position") as THREE.BufferAttribute;
    (pos.array as Float32Array).set(rest);
    pos.needsUpdate = true;
    geo.boundingBox = null;
    geo.boundingSphere = null;
    if (normals) this.paintNormals(geo, normals);
    else computeNormalsFast(geo);
  }

  /** The style's rest caster (body + hood, boot lid, doors, bumpers in the car frame, decimated), built by its first car. */
  private styleRestCaster(): THREE.BufferGeometry {
    let geo = casterByStyle.get(this.style);
    if (!geo) {
      this.group.updateMatrixWorld(true); // group is at the origin here, so matrixWorld is the car frame
      geo = restShell([this.body, ...this.flushCasters]);
      casterByStyle.set(this.style, geo);
    }
    return geo;
  }

  private makeBumper(front: boolean, accent: number, body: number): THREE.Group {
    const g = new THREE.Group();
    const spec = front ? this.style.bumpers.front : this.style.bumpers.rear;
    const mesh = new THREE.Mesh(ownGeometry(this.style, front ? "bumperFront" : "bumperRear"), bumperMaterial(spec.trim, accent, body, spec.detailed ? this.style : undefined));
    this.bumperMeshes.push(mesh);
    mesh.castShadow = true;
    castWithoutLamps(mesh);
    this.flushCasters.push(mesh);
    g.add(mesh);
    g.add(this.fittingOf(front ? 0 : 1));
    this.seatFitting(front ? 0 : 1);
    g.position.set(0, spec.seat.y, front ? spec.seat.z : -spec.seat.z);
    if (spec.detailed) ensureRestFrame(mesh, this.group);
    keepRestBox(mesh.geometry);
    const box = coverBox(mesh.geometry).translate(g.position);
    if (front) box.min.z = Math.min(box.min.z, box.max.z - BUMPER_DEEP);
    else box.max.z = Math.max(box.max.z, box.min.z + BUMPER_DEEP);
    this.bumperBoxes.push(box);
    this.bumperMaterials.push(bumperMaterialId(spec.trim));
    return g;
  }

  /** Head lamps on the nose, tails on the tail panel (upright in its corners beside a tailgate), at `BodyStyle.lamps` seats met on the skin (`lampSeatAt`): flush on the skin with the bumper gone, each on its spot of skin and turned by the skin all over its lens (`lampHoldOf`); a share on the hood or boot lid rides that lid. */
  private addLamps(): void {
    for (const kind of ["head", "tail"] as const) {
      const head = kind === "head";
      for (const side of [-1, 1]) {
        const hold = lampHoldOf(this.style, kind, side, this.body.geometry);
        this.lamps.push({
          seat: this.lampSeat(),
          intact: true,
          kind,
          side,
          sensors: head ? (side < 0 ? [1, 4] : [2, 5]) : side < 0 ? [16, 10] : [17, 11],
          hold,
          fittedOn: unreadSkin(hold),
          bend: lampBendOn(this.style, kind, side, this.body.geometry),
          variant: drawnLamp(this.style, kind, side).variant,
        });
      }
    }
    for (const [kind, lid] of [["hood", this.hood], ["boot", this.trunk]] as const) {
      for (const side of [-1, 1]) {
        const share = drawnLamp(this.style, kind, side);
        if (share.geometry.getAttribute("position").count === 0) continue;
        const seat = this.lampSeat();
        seat.parent = lid;
        const lamp = this.lamps.find((l) => l.kind === (kind === "hood" ? "head" : "tail") && l.side === side)!;
        const hold = lampHoldOf(this.style, kind, side, lid.geometry);
        this.lampFittings.push({ seat, kind, on: { hold, fittedOn: unreadSkin(hold) }, bend: lampBendOn(this.style, kind, side, lid.geometry), lid, variant: share.variant, share: { lamp, lid: null }, tint: null });
      }
    }
    this.addLampFittings();
    this.resetLamps();
  }

  private lampSeat(): THREE.Object3D {
    const seat = new THREE.Object3D();
    seat.name = LAMP_SEAT;
    seat.parent = this.group;
    // Posed only when the skin moves (`poseLamps` composes it then), so its world matrix needs no compose a frame.
    seat.matrixAutoUpdate = false;
    return seat;
  }

  /** `lamps.brake` on the skin, the rear glass or a roof-hinged gate's spoiler (it rides the gate) met from behind at its [x, y], facing back; each of `lamps.sideMarkers` on both sides met from outboard at its [y, z], facing out. */
  private addLampFittings(): void {
    const { brake, sideMarkers } = this.style.lamps;
    const skin = new THREE.Mesh(this.body.geometry);
    const ray = new THREE.Raycaster();
    const seatAt = (kind: LampFitting["kind"], from: THREE.Vector3, toward: THREE.Vector3, yaw: number, size: readonly [number, number], targets: THREE.Object3D[], tint?: number, inset?: number, gate?: THREE.Object3D) => {
      ray.set(from, toward);
      const hit = ray.intersectObjects(targets, false)[0];
      if (!hit) throw new Error(`${this.style.id}: no skin for its ${kind} lamp from ${from.toArray().join()}`);
      const seat = this.lampSeat();
      seat.scale.set(size[0], size[1], 1);
      // Recessed along the probe ray, into the car; absent, the hit point itself (no float math on the unrecessed lamps).
      const point = inset ? hit.point.clone().addScaledVector(toward, inset) : hit.point;
      const color = tint === undefined ? null : new THREE.Color(tint);
      if (hit.object === gate) {
        // On the gate's spoiler: seated in the lid's frame on its skin, so it opens, dents and tears with the gate.
        seat.parent = this.trunk;
        const anchor = anchorOnSkin(this.trunk.geometry, point.clone().sub(this.trunk.position), _lampQ.setFromAxisAngle(_up, yaw));
        this.lampFittings.push({ seat, kind, on: { anchor }, bend: null, lid: this.trunk, variant: 0, share: { lamp: null, lid: null }, tint: color });
        return;
      }
      const anchor = anchorOnSkin(this.body.geometry, point, _lampQ.setFromAxisAngle(_up, yaw));
      this.lampFittings.push({ seat, kind, on: { anchor }, bend: null, lid: null, variant: 0, share: null, tint: color });
    };
    if (brake) {
      const glass = new THREE.Mesh(makeRearGlass(this.style), GLASS_PROBE);
      const targets: THREE.Object3D[] = [skin, glass];
      let gate: THREE.Mesh | undefined;
      if (this.trunk.geometry.userData.surround !== undefined) {
        // Not `this.trunk` itself: its matrixWorld is stale in the ctor.
        gate = new THREE.Mesh(this.trunk.geometry);
        gate.position.copy(this.trunk.position);
        gate.updateMatrixWorld();
        targets.push(gate);
      }
      seatAt("brake", new THREE.Vector3(brake.at[0], brake.at[1], -LAMP_PROBE_REACH), new THREE.Vector3(0, 0, 1), Math.PI, brake.size, targets, undefined, brake.inset, gate);
      glass.geometry.dispose();
    }
    for (const marker of sideMarkers ?? []) {
      for (const side of [-1, 1]) seatAt("marker", new THREE.Vector3(side * LAMP_PROBE_REACH, marker.at[0], marker.at[1]), new THREE.Vector3(-side, 0, 0), (side * Math.PI) / 2, marker.size, [skin], marker.tint);
    }
  }

  private addGlass(): void {
    const addPane = (
      name: GlassName,
      mesh: THREE.Mesh,
      parent: THREE.Object3D,
      parts: GlassPane["parts"],
      skin: GlassPane["skin"] = null,
    ) => {
      mesh.renderOrder = 2;
      parent.add(mesh);
      const restVerts = this.copyRest(mesh.geometry);
      const door = parent === this.doorL ? 0 : parent === this.doorR ? 1 : null;
      const origin = parent.position.clone().add(mesh.position);
      const privacy = name === "rear" ? style.privacyGlass?.rear : name.startsWith("quarter") ? style.privacyGlass?.quarter : undefined;
      const pane: GlassPane = {
        name,
        mesh,
        look: "fresh",
        tint: GLASS_COLOR,
        restPos: mesh.position.clone(),
        restVerts,
        state: "intact",
        crackAt: CRACK_CENTRE,
        parts,
        skin,
        paint: door === null ? null : { table: this.deform.bindPoints(restVerts, origin), origin, door },
        rim: skin === null && door === null ? bindToSkin(restVerts, mesh.position, this.deform.restSkin) : null,
        header: paneHeader(this.style, name),
      };
      this.glassPanes.push(pane);
      keepRestBox(mesh.geometry);
      if (privacy !== undefined && privacy !== false) privacyPane(mesh.geometry, privacy === "matte");
    };
    const glassMat = glassMaterial("fresh");
    const style = drawnStyle(this.style);
    addPane("windshield", new THREE.Mesh(ownGeometry(this.style, "windshield"), glassMat), this.group, ["roof", "bonnet"], "glassFront");
    // A roof-hinged hatch or liftgate carries its glass: the pane rides the lid (origin on its hinge line) at −pivot, so it swings, tears off and resets with it.
    const rear = new THREE.Mesh(ownGeometry(this.style, "rearGlass"), glassMat);
    const inGate = roofHinged(style.boot);
    if (inGate) {
      const [pivotY, pivotZ] = bootPivot(style.boot);
      rear.position.set(0, -pivotY, -pivotZ);
    }
    addPane("rear", rear, inGate ? this.trunk : this.group, ["roof", "boot"], "glassRear");
    const sideL = new THREE.Mesh(ownGeometry(this.style, "doorGlassLeft"), glassMat);
    sideL.position.set(-DOOR_GLASS_SEAT.x, DOOR_GLASS_SEAT.y, DOOR_GLASS_SEAT.z);
    addPane("doorL", sideL, this.doorL, ["doorLeft", "roof"]);
    const sideR = new THREE.Mesh(ownGeometry(this.style, "doorGlassRight"), glassMat);
    sideR.position.set(DOOR_GLASS_SEAT.x, DOOR_GLASS_SEAT.y, DOOR_GLASS_SEAT.z);
    addPane("doorR", sideR, this.doorR, ["doorRight", "roof"]);
    addPane("quarterL", new THREE.Mesh(ownGeometry(this.style, "quarterGlassLeft"), glassMat), this.group, ["roof", "doorLeft"]);
    addPane("quarterR", new THREE.Mesh(ownGeometry(this.style, "quarterGlassRight"), glassMat), this.group, ["roof", "doorRight"]);
    if (style.windowTrim === "chrome") {
      const chrome = trimMaterial(TRIM_CHROME, "chrome");
      // Drawn only (no shadow, so the detail cut hides it with the glass); each rides its pane's parent at the pane's seat.
      const addTrim = (geometry: THREE.BufferGeometry, parent: THREE.Object3D, follow: TrimKind | null, at?: THREE.Vector3): void => {
        const mesh = new THREE.Mesh(geometry, chrome);
        mesh.name = "windowTrim";
        if (at) mesh.position.copy(at);
        parent.add(mesh);
        if (!follow) return;
        keepRestBox(geometry);
        const rest = this.copyRest(geometry);
        const origin = at ? parent.position.clone().add(at) : new THREE.Vector3();
        this.trims.push({
          cage: follow.cage,
          door: follow.door,
          mesh,
          rest,
          origin,
          paint: follow.by === "paint" ? this.deform.bindPoints(rest, origin) : null,
          ride: follow.by === "skin" ? bindToSkin(rest, origin, this.deform.restSkin) : null,
        });
      };
      // A door's sill and strips follow its paint, the window surrounds the body's drawn skin, a windshield or rear frame its pane's cage.
      addTrim(makeDoorBeltTrim(-1, style), this.doorL, { cage: "doorLeft", door: 0, by: "paint" }, sideL.position);
      addTrim(makeDoorBeltTrim(1, style), this.doorR, { cage: "doorRight", door: 1, by: "paint" }, sideR.position);
      const doorStrips = [makeDoorChromeStrips(-1, style), makeDoorChromeStrips(1, style)] as const;
      if (doorStrips[0]) addTrim(doorStrips[0], this.doorL, { cage: "doorLeft", door: 0, by: "paint" }, sideL.position);
      if (doorStrips[1]) addTrim(doorStrips[1], this.doorR, { cage: "doorRight", door: 1, by: "paint" }, sideR.position);
      const frames = makeBodyGlassTrim(style, !inGate);
      addTrim(frames.sideFrames, this.group, { cage: "roof", door: null, by: "skin" });
      addTrim(frames.windshield, this.group, { cage: "glassFront", door: null, by: "cage" });
      if (frames.rear) addTrim(frames.rear, this.group, { cage: "glassRear", door: null, by: "cage" });
      const strips = makeBodyChromeStrips(style, this.body.geometry);
      if (strips) addTrim(strips, this.group, { cage: "chassisCell", door: null, by: "paint" });
    }
  }

  private registerParts(): void {
    const add = (
      name: string,
      object: THREE.Object3D,
      cage: DetachPart["cage"],
      attachL: number,
      attachR: number,
      hinge: DetachPart["hinge"],
      radius: number,
      swing: DoorHinge | null = null,
    ): DetachPart => {
      const p: DetachPart = {
        name, mirror: name.startsWith(PART_FAMILY.mirror), bumper: name.startsWith(PART_FAMILY.bumper),
        object,
        restPos: object.position.clone(),
        restQuat: object.quaternion.clone(),
        restScale: object.scale.clone(),
        cage,
        attachL,
        attachR,
        hinge,
        detached: false,
        folding: false,
        hingeT: 0,
        hingeMax: 1,
        fatigue: 0,
        velocity: new THREE.Vector3(),
        angular: new THREE.Vector3(),
        radius,
        swing,
        region: null,
        bare: null,
        open: false,
        posed: -1,
        shellFlutter: 0,
        held: false,
        poseMemo: new Float64Array(POSE_MEMO_LENGTH).fill(NaN),
        dent: newDentState(),
        // Every torn part may fly as its drawn shell's own points where its box leaves a corner empty (`boxShape`; ticket B, the owner's:
        // a curved panel's box corners stood 12-73 cm off anything drawn), but the mirrors and the light bar, which fly as their boxes.
        shape: newLooseShape(!name.startsWith(PART_FAMILY.mirror) && name !== LIGHT_BAR, name === BUMPER_F || name === BUMPER_R),
      };
      this.parts.push(p);
      return p;
    };
    this.bumperParts = [add(BUMPER_F, this.bumperF, "bumperFront", 1, 2, "two-point", 0.42), add(BUMPER_R, this.bumperR, "bumperRear", 16, 17, "two-point", 0.4)];
    this.bumperParts[0].bare = bumperBare(this.style, this.body.geometry, true);
    this.bumperParts[1].bare = bumperBare(this.style, this.body.geometry, false);
    const lid = { index: this.trunk.geometry.getIndex()!.array, positions: this.trunkRest, counts: () => true, origin: this.trunkOrigin };
    this.coverRides = this.bumperMeshes.map((mesh, i) => coverRideOf(this.style, i === 0, mesh.geometry, this.body.geometry, this.deform.restSkin, this.fittingOf(i), i === 0 ? null : lid));
    this.coverReads = this.coverRides.map(unreadSkin);
    if (this.coverRides[1]!.fitting?.onLid) this.trunk.add(this.fittingOf(1));
    this.posePlate();
    for (const p of this.bumperParts) this.seatCover(p);
    this.hoodPart = add(LID.hood, this.hood, "bonnet", 3, 3, "cowl", 0.5, newSwing(hoodSpec(this.hoodRest)));
    this.lidPart = add(LID.trunk, this.trunk, "boot", 18, 18, "tail", 0.48, newSwing(lidSpec(this.style.boot)));
    for (const f of this.lampFittings) if (f.share) f.share.lid = f.kind === "hood" ? this.hoodPart : this.lidPart;
    const doors = doorSpec(this.style.door);
    const doorL = add("doorL", this.doorL, "doorLeft", 6, 6, "door", 0.4, newSwing(doors));
    const doorR = add("doorR", this.doorR, "doorRight", 7, 7, "door", 0.4, newSwing(doors));
    this.doorParts = [doorL, doorR];
    this.mirrorParts = [
      add("mirrorL", this.mirrorL, "doorLeft", 6, 4, "two-point", 0.1, doorL.swing),
      add("mirrorR", this.mirrorR, "doorRight", 7, 5, "two-point", 0.1, doorR.swing),
    ];
    for (const r of this.regions) {
      const [cage, attachL, attachR] = PANEL_SEATS[r.name];
      // The shell's geometry is built when the panel first hinges (`openPanel`); until then it is not in the scene.
      const mesh = new THREE.Mesh(new THREE.BufferGeometry(), this.bodyMat);
      // No shadow draw: a torn sheet's shadow is not worth a second draw per panel (32 cars with 192 panels torn: +590 draws with it).
      mesh.castShadow = false;
      mesh.receiveShadow = true;
      mesh.name = "panel";
      mesh.position.copy(r.origin);
      const part = add(r.name, mesh, cage, attachL, attachR, r.kind, r.kind === "quarter" ? 0.3 : 0.22);
      part.region = r;
      if (r.kind === "quarter") this.quarterParts[r.side < 0 ? 0 : 1] = part;
    }
    // Last, so every style's other parts keep their indices (netplay, tests). Roof sensor 12 on both ends.
    if (this.lightBar) this.lightBarPart = add(LIGHT_BAR, this.lightBar, "roof", 12, 12, "bar", 0.3);
  }

  private buildHullHelper(): void {
    const geo = new THREE.BufferGeometry();
    geo.setAttribute("position", new THREE.BufferAttribute(new Float32Array(BOX_EDGES.length * 3), 3));
    const mat = new THREE.LineBasicMaterial({
      color: 0x8aa0b4,
      transparent: true,
      opacity: 0.7,
      depthTest: false,
    });
    this.hullHelper = new THREE.LineSegments(geo, mat);
    this.hullHelper.renderOrder = 4;
    this.hullHelper.visible = false;
    // A ray meets hidden objects too, and lines from a metre off: a shot at a window would end on this box.
    this.hullHelper.raycast = () => {};
    this.group.add(this.hullHelper);
  }

  protected updateHullHelper(): void {
    if (!this.hullHelper) return;
    const attr = this.hullHelper.geometry.getAttribute("position") as THREE.BufferAttribute;
    writePlanBox(attr.array as Float32Array, this.cage.fields.planBox);
    attr.needsUpdate = true;
  }

  protected resetGlass(g: GlassPane): void {
    g.state = "intact";
    g.mesh.visible = true;
    g.mesh.position.copy(g.restPos);
    this.restoreRest(g.mesh.geometry, g.restVerts);
    this.seatCrack(g, CRACK_CENTRE);
    this.wearGlass(g, "clear");
    if (g.name === "windshield") this.seatWipers(g);
  }

  /** The wipers where their windshield `pane` has gone, leaning with it: called when it is written. */
  protected seatWipers(pane: GlassPane): void {
    const seat = this.partSeats[PART_KIND.wipers]!;
    poseOnPane(this.wiperRide!, pane.mesh.geometry.getAttribute("position").array, seat.matrix);
    seat.matrixWorldNeedsUpdate = true;
  }

  /** The followed chrome trims back at their built shape: a reset repairs the body they stand on, and only a skin pass moves them. */
  protected resetTrims(): void {
    for (const t of this.trims) this.restoreRest(t.mesh.geometry, t.rest);
  }

  /** Pane `g`'s crack map with its star at `spot` (`crackSpot`): the pane's own texture coordinates move under it, since every cracked pane shares the material. */
  protected seatCrack(g: GlassPane, spot: number): void {
    if (spot === g.crackAt) return;
    const uv = g.mesh.geometry.getAttribute("uv");
    const across = ((g.crackAt & 15) - (spot & 15)) / CRACK_STEPS;
    const up = ((g.crackAt >> 4) - (spot >> 4)) / CRACK_STEPS;
    for (let i = 0; i < uv.count; i++) uv.setXY(i, uv.getX(i) + across, uv.getY(i) + up);
    uv.needsUpdate = true;
    g.crackAt = spot;
  }

  protected wearGlass(g: GlassPane, look: GlassLook): void {
    g.look = look;
    g.mesh.material = glassMaterial(look, g.tint, this.paneSnow);
  }

  /** `share` (0 to 1) of a full cap of snow stands on it. */
  setStandingSnow(share: number): void {
    this.standingSnow.value = share;
    const step = Math.round(share * GLASS_SNOW_STEPS);
    if (step === this.paneSnow) return;
    this.paneSnow = step;
    for (let at = 0; at < this.glassPanes.length; at++) this.wearGlass(this.glassPanes[at]!, this.glassPanes[at]!.look);
  }

  /** The paints (sRGB) a style's body-colour parts take (`finish` "body"): the grille the body's, the mirror caps the doors'. */
  setPartPaint(body: number, doors: number): void {
    this.partSeats[PART_KIND.grille]!.tint.setHex(body);
    this.mirrorL.tint.setHex(doors);
    this.mirrorR.tint.setHex(doors);
  }

  /** The player's glass colour (`car-look.ts`): every pane keeps its look, in `color`. */
  setGlassTint(color: number): void {
    for (const g of this.glassPanes) {
      g.tint = color;
      this.wearGlass(g, g.look);
    }
  }

  protected resetLamps(): void {
    for (const lamp of this.lamps) lamp.intact = true;
    this.poseLamps();
    this.bendLamps("head");
    this.bendLamps("tail");
    this.poseLidFittings();
  }

  /** Seats the body's lamps on its skin as that is now: a head or tail lamp only where the skin it is held to moved (a tyre's hold lifts the arch and mostly leaves the lamps' alone). Nothing else writes a seat. */
  protected poseLamps(): void {
    const pos = (this.body.geometry.getAttribute("position") as THREE.BufferAttribute).array as Float32Array;
    for (const l of this.lamps) seatHeld(l.seat, l, pos);
    for (const f of this.lampFittings) {
      if (f.lid === null) seatLampFitting(f, pos);
    }
  }

  /** Lays the head or tail lamps' units on the body's skin as it stands, each in its seat's frame. */
  protected bendLamps(kind: Lamp["kind"]): void {
    const pos = (this.body.geometry.getAttribute("position") as THREE.BufferAttribute).array as Float32Array;
    for (const l of this.lamps) if (l.kind === kind) l.bend.follow(pos, l.seat.matrix);
  }

  /** After the lids' skins are written: each lid fitting stands on its lid's dented skin. */
  protected poseLidFittings(): void {
    for (const f of this.lampFittings) {
      if (f.lid !== null) seatLampFitting(f, f.lid.geometry.getAttribute("position").array);
    }
  }

  get lampCount(): number {
    return this.lamps.length + (this.sirenLamps?.lenses.length ?? 0);
  }

  /** Whether the brake pedal is down (any of it, as a brake-light switch reads it): the tail lamps burn bright and the high brake lamp lights. A clip replays the recorded input through `applyDrive`, so it reads the same there. */
  get braking(): boolean {
    return this.drive.brake > 0;
  }

  /** Writes lamp `i`'s world seat on the skin and outward axis; returns its kind, or null once broken. Past the body lamps come the
   *  sirens' (`sirenLamps`), lit only while flashing. Via the full parent chain: a class lift (truck, monster) raises the lamps with the body.
   *  `parentsCurrent`: the call for lamp `i - 1` just brought the seats' parents' matrices up to date (a body lamp's call does), so this one leaves them. */
  lampWorld(i: number, pos: THREE.Vector3, dir: THREE.Vector3, parentsCurrent = false): GlowKind | null {
    const l = this.lamps[i];
    if (!l) return this.sirenWorld(i - this.lamps.length, pos, dir);
    l.seat.updateWorldMatrix(!parentsCurrent, false, true);
    pos.setFromMatrixPosition(l.seat.matrixWorld);
    dir.setFromMatrixColumn(l.seat.matrixWorld, 2).normalize();
    return l.intact ? l.kind : null;
  }

  /** Whether body lamp `i` burns only at night: a head lamp, or a tail lamp while the car is not braking (its running light). */
  burnsAtNight(i: number): boolean {
    const l = this.lamps[i];
    return l !== undefined && (l.kind === "head" || (l.kind === "tail" && !this.braking));
  }

  /** Siren `k` (red and blue in turn) when lit and not torn off with the bar: its lens centre on the skinned mesh, axis out of the car's side the lens sits on. */
  private sirenWorld(k: number, pos: THREE.Vector3, dir: THREE.Vector3): GlowKind | null {
    const red = k % 2 === 0;
    if (this.sirenLamps === null || this.sirenLit !== (red ? 1 : 2) || this.lightBarPart?.detached === true) return null;
    const { mesh, lenses } = this.sirenLamps;
    const [first, count] = lenses[k]!;
    const a = mesh.geometry.getAttribute("position");
    pos.set(0, 0, 0);
    for (let v = first; v < first + count; v++) {
      pos.x += a.getX(v);
      pos.y += a.getY(v);
      pos.z += a.getZ(v);
    }
    pos.multiplyScalar(1 / count);
    const side = Math.sign(pos.x);
    mesh.updateWorldMatrix(true, false);
    pos.applyMatrix4(mesh.matrixWorld);
    dir.setFromMatrixColumn(mesh.matrixWorld, 0).normalize().multiplyScalar(side);
    return red ? "red" : "blue";
  }

  /** On a car with nothing to flash they are on all the same: the body that brings its lamps may come later. */
  setSirens(on: boolean): void {
    this.sirensOn = on;
    if (!this.sirensOn) this.lightSiren(0);
  }

  get sirens(): boolean {
    return this.sirensOn;
  }

  /** Which lamps of its siren burn just now: 0 none, 1 the red, 2 the blue. */
  get litSiren(): number {
    return this.sirenLit;
  }

  /** Once a frame (`LampLights.update`): red for the first half of `SIREN_PERIOD`, blue for the second; dark once the bar is torn off. */
  flashSirens(now: number): void {
    if (!this.sirensOn) return;
    this.lightSiren(this.lightBarPart?.detached === true ? 0 : now % SIREN_PERIOD < SIREN_PERIOD / 2 ? 1 : 2);
  }

  private lightSiren(lit: number): void {
    this.sirenLit = lit;
    this.sirenMat?.emissive.setRGB(lit === 1 ? SIREN_GAIN.red : 0, 0, lit === 2 ? SIREN_GAIN.blue : 0);
  }

  /**
   * Group matrix only: children refresh once per frame in the renderer (recursing the ~60-node car subtree here was ~40% of frame CPU at 10+ cars).
   * The deform's `liftOffset` turns with the body: its rigid centre's lift over its masses (`centreLift`, along its up), and its `bodyLift` (`cageLift`, along its up).
   */
  refreshBasis(): void {
    this.group.updateWorldMatrix(false, false);
    this.forward.set(0, 0, 1).applyQuaternion(this.group.quaternion);
    this.right.set(1, 0, 0).applyQuaternion(this.group.quaternion);
    const fl = hypot2(this.forward.x, this.forward.z);
    if (fl > 1e-6) this.fwdFlat.set(this.forward.x / fl, 0, this.forward.z / fl);
    else this.fwdFlat.set(0, 0, 1);
    this.rightFlat.set(this.fwdFlat.z, 0, -this.fwdFlat.x);
    const lift = centreLift(this);
    const off = this.deform.liftOffset;
    // Unlifted (every class but the monster, and the monster lying over) the offset is zero: set once, not turned each call.
    if (lift !== 0) off.set(0, lift, 0).applyQuaternion(this.group.quaternion);
    else if (off.x !== 0 || off.y !== 0 || off.z !== 0) off.set(0, 0, 0);
    const raised = cageLift(this);
    const body = this.deform.bodyLift;
    if (raised !== 0) body.set(0, raised, 0).applyQuaternion(this.group.quaternion);
    else if (body.x !== 0 || body.y !== 0 || body.z !== 0) body.set(0, 0, 0);
  }

  /** The drive back as built: a car put on a spot carries no wheel, pedals, wheelspin, drift, grip, ramps or grid revs over from where it was. */
  protected stopDrive(): void {
    Object.assign(this.drive, DRIVE_AT_REST);
    this.gridRev = 0;
  }

  /**
   * Drawn, and the turn a popped wheel leaves at (`dropWheel`). Rolling, each tyre turns with its contact point's travel along the heading over the drawn radius
   * (tyre radius × wheel scale): body speed less yaw rate × sideways offset, so inner wheels turn slower; a locked wheel (handbrake on the
   * rear pair, hard-brake `lock`) turns less. In the air the wheels keep their rate and lose it to bearing drag, throttle winding a driven body's up.
   */
  protected spinWheels(dt: number, rolling: boolean): void {
    const d = this.drive;
    const inv = 1 / (this.frame.rig.tyre.r * this.wheels[0]!.scale.x);
    const along = this.velocity.dot(this.forward);
    const decay = Math.exp(-dt / AIR_SPIN_TAU);
    const wind = this.airThrottle * AIR_SPIN_UP * dt;
    // The driven wheels' tread runs ahead of the body by the drive's spin (`spinSpeed`); the others roll at the body's speed.
    const driven = drivenAxles(CLASSES[carClass(this)]);
    for (let i = 0; i < this.wheels.length; i++) {
      const tread = along + ((driven & (i < 2 ? 1 : 2)) !== 0 ? Math.sign(along) * d.spinSpeed : 0);
      if (rolling) this.wheelRate[i] = (tread - this.angular.y * this.frame.wx[i]!) * inv * (1 - (i >= 2 ? Math.max(d.ebrakeK, d.lock) : d.lock));
      else this.wheelRate[i] = this.wheelRate[i]! * decay + wind;
      this.wheelSpin[i]! += this.wheelRate[i]! * dt;
      if (!this.looseWheels[i]!.loose) this.wheels[i]!.rotation.x = this.wheelSpin[i]!;
    }
  }

  worldToLocalPoint(world: THREE.Vector3, out: THREE.Vector3): THREE.Vector3 {
    return this.group.worldToLocal(out.copy(world));
  }

  worldToLocalDir(world: THREE.Vector3, out: THREE.Vector3): THREE.Vector3 {
    this.group.updateWorldMatrix(false, false);
    const inv = _inv.copy(this.group.quaternion).invert();
    return out.copy(world).applyQuaternion(inv).normalize();
  }

  /** The yaw rate (rad/s) the car is drawn to turn at: its body's spin, plus on a wreck the turn its position corrections made (the steer, the planted write-back: `keptSpin`). What turns the body is `angular`. */
  get yawRate(): number {
    return this.angular.y + (this.deform.massActive ? this.deform.keptSpin : 0);
  }

  /** Velocity of a world point riding the body: v + ω × r about the yaw axis, as `integrate` turns `angular.y` into `rotation.y` (pitch and roll are eased poses, not rates). */
  pointVelocity(world: THREE.Vector3, out: THREE.Vector3): THREE.Vector3 {
    const w = this.yawRate;
    return out.set(
      this.velocity.x + w * (world.z - this.group.position.z),
      this.velocity.y,
      this.velocity.z - w * (world.x - this.group.position.x),
    );
  }

  snapshot(): Record<string, unknown> {
    return {
      name: this.paint.name,
      crashed: this.crashed,
      pos: { x: round4(this.group.position.x), y: round4(this.group.position.y), z: round4(this.group.position.z) },
      vel: { x: round4(this.velocity.x), y: round4(this.velocity.y), z: round4(this.velocity.z) },
      speed: round4(this.velocity.length()),
      angular: { x: round4(this.angular.x), y: round4(this.angular.y), z: round4(this.angular.z) },
      yaw: round4(this.yaw),
      pitch: round4(this.pitch),
      roll: round4(this.roll),
      spawnSpeed: round4(this.spawnSpeed),
      deform: this.deform.snapshot(),
      parts: this.parts.map((p) => ({
        name: p.name,
        detached: p.detached,
        folding: p.folding,
        hingeT: round4(p.hingeT),
        pos: { x: round4(p.object.position.x), y: round4(p.object.position.y), z: round4(p.object.position.z) },
        vel: { x: round4(p.velocity.x), y: round4(p.velocity.y), z: round4(p.velocity.z) },
      })),
      lamps: this.lamps.map((l) => ({ kind: l.kind, side: l.side, intact: l.intact })),
      glass: this.glassPanes.map((g) => g.state),
      // Hex of the stroke bytes (6 a stroke: u0 u1 v0 v1 face|width severity), as the wire carries them.
      scratches: { count: this.scratches.count, bytes: Array.from(this.scratches.list.subarray(0, this.scratches.count * STROKE_BYTES), (b) => b.toString(16).padStart(2, "0")).join("") },
    };
  }
}
