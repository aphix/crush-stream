import { PartPoseWait } from "./part-pose-wait.ts";
import { hypot2, hypot3, detSin, detCos, detAtan2, PART_FAMILY } from "../kernel/physics-core.js";
import * as THREE from "three";
import { EPICENTER } from "../deform/epicenter.ts";
import { BUMPER_F } from "./constants.ts";
import { barReach } from "../deform/deform-rig.ts";
import { PUSH_BAR_DRAWN_MIN, PUSH_BAR_REACH } from "./car-materials.ts";
import { bootPivot, HOOD_CRUSH_ON, HOOD_CRUSH_RANGE, lidAccel } from "./hinge-spec.ts";
import { cellIsOver, clearanceCellsOf } from "./clearance-cells.ts";
import { hingePose, INTERIOR_MASSES, interiorPose, notePosed, POSE_EPSILON, posesFromOwnState, standsAsPosed } from "./part-pose.ts";
import { activeGround, groundTopOver, NO_FLOOR } from "../world/ground.ts";
import { UPRIGHT_UP_Y } from "./car-suspension.ts";
import { SENSORS, type MassName } from "../kernel/rig-spec.ts";
import { STANDS_OPEN } from "./skin-sink.ts";
import { flutterShell, makeShell, poseShell, recentre, setPrimer, shellBox, shellReaches, tornSkinFor } from "./car-panels.ts";
import { setBare } from "./interior.ts";
import { carClass } from "./vehicle-classes.ts";
import { applyDents } from "./loose-dent.ts";
import { doorSkinZ } from "./car-door-mesh.ts";
import { rideDoorCard } from "./seat-ride.ts";
import { boxShape, fitWheelShape, partMass, stepLoose } from "./loose-step.ts";
import type { TopMet } from "./car-air-body.ts";
import type { DeformableCar } from "./car.ts";
import { rigidCentre } from "./car-air.ts";
import { cageLift } from "./car-cage-rig.ts";
import { CarGlass } from "./car-glass-break.ts";
import { GLASS_NAMES } from "./car-glass.ts";
import { BUMPER_TEAR_MPS, type DetachPart, DOOR_AJAR, DOOR_DAMP, type DoorHinge, type GlassName, type GlassPane, type GlassPart, HIT_DOOR, HIT_HOOD, HIT_LID, HIT_MIRROR, HIT_PANEL, LATCH_CATCH_RATE, LATCH_POP_MPS, LATCH_REACH_M, LID_LATCH_CRUSH_M, type Lamp, type LooseBody, MIRROR_BREAK_J, PART_GONE, type PartNetState, POKE, REST_BOX, WHEEL_GONE } from "./car-core.ts";
import type { GlowKind } from "./lamp-lights.ts";
import {
  DOOR_ACC_MAX,
  DOOR_QUIET_S,
  DOOR_YAW_ACC_MAX,
  flapAmp,
  flapRate,
  flapWave,
  PANEL_FRAGILE_J,
  PANEL_FRAGILE_T,
  PANEL_PULL_J,
  PANEL_SLAM_J,
  PANEL_SMUSH_MIN,
  swingAccel,
  windPush,
  swingImpulse,
  windWear,
} from "./car-wear.ts";
import { LOOSE_BODIES, looseState, partState, PART_SLOTS } from "./part-state.ts";
import { PART_KIND, PartSeat, looseOnCamera, partGeometry } from "./part-geometry.ts";
import { showLamps } from "./bumper-lamps.ts";
import { LIGHT_BAR_PLAN } from "./car-materials.ts";

const _interior = new Float64Array(4);
const _rel = new THREE.Matrix4();
const _frame = new THREE.Matrix4();
const _hit = new THREE.Vector3();
const _struckAt = new THREE.Vector3();
const _struckOut = new THREE.Vector3();
const _struckBox = new THREE.Box3();
/** A blow this near (m) a lamp's middle is on the lamp, and this near (m) a mirror's box on the mirror. */
const LAMP_HIT = 0.17;
const MIRROR_SKIN = 0.03;
const _open = new THREE.Vector3();

/** `CarParts.lidProfile`'s answer. */
export interface LidProfile {
  hingeY: number;
  hingeZ: number;
  edgeY: number;
  edgeZ: number;
  halfWidth: number;
}

const DOOR_LEFT: GlassPart = "doorLeft";
const DOOR_RIGHT: GlassPart = "doorRight";

const _push = new THREE.Vector3();
const _p = new THREE.Vector3();
const _n = new THREE.Vector3();
const _box = new THREE.Box3();
const _lampQ = new THREE.Quaternion();
const _q = new THREE.Quaternion();
const _doorW = new THREE.Vector3();
const _probe = new THREE.Vector3();
const _c = new THREE.Vector3();
const _com = new THREE.Vector3();
const _drawn = new THREE.Box3();
const _lidBox = new THREE.Box3();
const _carInverse = new THREE.Matrix4();

/**
 * Grows `box` by `local` under world matrix `m`, the corners as `Box3.applyMatrix4` puts them; an affine `m` leaves that divisor at exactly 1, so none is taken.
 */
function growByTransformed(box: THREE.Box3, local: THREE.Box3, m: THREE.Matrix4): void {
  const e = m.elements;
  if (e[3] !== 0 || e[7] !== 0 || e[11] !== 0 || e[15] !== 1) {
    box.union(_drawn.copy(local).applyMatrix4(m));
    return;
  }
  if (local.isEmpty()) return;
  const { min, max } = local;
  for (let k = 0; k < 8; k++) {
    const x = k & 1 ? max.x : min.x;
    const y = k & 2 ? max.y : min.y;
    const z = k & 4 ? max.z : min.z;
    const wx = e[0]! * x + e[4]! * y + e[8]! * z + e[12]!;
    const wy = e[1]! * x + e[5]! * y + e[9]! * z + e[13]!;
    const wz = e[2]! * x + e[6]! * y + e[10]! * z + e[14]!;
    box.min.set(Math.min(box.min.x, wx), Math.min(box.min.y, wy), Math.min(box.min.z, wz));
    box.max.set(Math.max(box.max.x, wx), Math.max(box.max.y, wy), Math.max(box.max.z, wz));
  }
}

/**
 * Grows `box` by what `o` and its descendants draw, at their world matrices as they stand: a visible mesh's geometry (a skinned one's at rest, `REST_BOX`; `dented`: as it stands), a part seat's `drawn`
 * part. A part seat's `geometry` is the platform part the sim measures, not where the style draws its own (`Box3.setFromObject` read it: a
 * pickup's bumper box reached 4.2 m off the bumper, and the bumper was lifted 2.6 m to clear the road under that phantom).
 */
export function growDrawn(o: THREE.Object3D, box: THREE.Box3, frame: THREE.Matrix4 | null = null, dented = false): void {
  if (!o.visible) return;
  const geometry = o instanceof PartSeat ? o.drawn : o instanceof THREE.Mesh ? (o.geometry as THREE.BufferGeometry) : null;
  if (geometry !== null) {
    let own = dented ? undefined : REST_BOX.get(geometry);
    if (own === undefined) {
      if (geometry.boundingBox === null) geometry.computeBoundingBox();
      own = geometry.boundingBox!;
    }
    growByTransformed(box, own, frame ? _rel.multiplyMatrices(frame, o.matrixWorld) : o.matrixWorld);
  }
  for (let i = 0; i < o.children.length; i++) growDrawn(o.children[i]!, box, frame, dented);
}

/**
 * The lowest clearance (m) of what `o` and its descendants draw over the ground under each vertex, at their world matrices as they stand; `Infinity` where there is no ground under any.
 * Stops at the first clearance under `below`, returning it: enough to say a pose is too low. A vertex at or over world height `clearAbove` (the highest ground under it plus the
 * clearance the caller asks about) is not read: the result is exact under that clearance, and only "no lower" at or over it.
 */
function lowestClearance(o: THREE.Object3D, below = -Infinity, clearAbove = Infinity): number {
  if (!o.visible) return Infinity;
  let low = Infinity;
  const geometry = o instanceof PartSeat ? o.drawn : o instanceof THREE.Mesh ? (o.geometry as THREE.BufferGeometry) : null;
  if (geometry !== null) {
    const position = geometry.getAttribute("position");
    const cells = clearanceCellsOf(geometry);
    const ground = activeGround();
    const e = o.matrixWorld.elements;
    for (let c = 0; c < cells.cellCount; c++) {
      // A cell whose box stands wholly over `clearAbove` holds no vertex to read.
      if (cells.start[c] === cells.start[c + 1] || cellIsOver(cells, c, e, clearAbove)) continue;
      for (let j = cells.start[c]!; j < cells.start[c + 1]!; j++) {
        const k = cells.order[j]!;
        // The world y alone (a world matrix is affine) tells a cleared vertex from one to read.
        if (e[1]! * position.getX(k) + e[5]! * position.getY(k) + e[9]! * position.getZ(k) + e[13]! >= clearAbove) continue;
        _bumpW.fromBufferAttribute(position, k).applyMatrix4(o.matrixWorld);
        const y = ground.heightAt(_bumpW.x, _bumpW.z, _bumpW.y);
        if (y !== NO_FLOOR) low = Math.min(low, _bumpW.y - y);
        if (low < below) return low;
      }
    }
  }
  for (let i = 0; i < o.children.length && low >= below; i++) low = Math.min(low, lowestClearance(o.children[i]!, below, clearAbove));
  return low;
}

/** Half the width (m) of a bumper group's cover: its mesh's widest |x| at rest. */
function bumperHalfWidth(group: THREE.Object3D): number {
  const mesh = group.children.find((o): o is THREE.Mesh => o instanceof THREE.Mesh);
  if (!mesh) return 1;
  const { min, max } = REST_BOX.get(mesh.geometry)!;
  return Math.max(-min.x, max.x);
}

const _bumpW = new THREE.Vector3();
/** A mirror the ground crushes off its car leaves with this much speed straight up (m/s, world). */
const MIRROR_POP = 0.5;
const _seatDoor = new THREE.Matrix4();
const _seatMirror = new THREE.Matrix4();
const _unitScale = new THREE.Vector3(1, 1, 1);
/** Glass against its frame's distortion (`glassDistortion`, m): the laminated windscreen cracks from a few mm of differential aperture movement: above a 50 km/h full-width wall's 2.8 mm (NCAP's 56 km/h wall keeps the perimeter), below a 56 km/h quarter-width wall's 6.5 mm. */
const GLASS_CRACK = 0.003;
/** Tempered side and rear glass bursts once its frame is about 3 cm out of true, in any direction; a side pane too once a load has brought the roof that far down past its top edge (`roofPast`). */
const GLASS_TEMPERED = 0.03;
/** The laminated windscreen "shatters" (extensive cracking, the bond line letting go) at about 30 mm of racking. */
const GLASS_LAMINATED = 0.03;
/** A popped wheel's mass per m³ of its disk: a sedan's 20 kg wheel and tyre on its 0.081 m³ disk (a monster's 44" set, about 110 kg, comes out near 100). */
const WHEEL_KG_PER_M3 = 247;

/** Police light bar: its mounts hold this load pressed onto the roof (N): a gutter mount kit's rated 100 kg (Yakima's gutter legs). */
const BAR_HOLD_N = 100 * 9.81;
/** The bar is thrown on any hit at or above this EBS (60 km/h, arcade: a big crash throws it). */
const BAR_TEAR_MPS = 60 / 3.6;
/**
 * Quarter panels and arch flares hinge by the crush under them, `(crush - on) / range`, and tear off once the hinge value
 * passes `PANEL_TEAR` on a hit this fast (EBS). Tuned on the walls: the rear wing sensor peaks
 * 0.06 / 0.23 / 0.47 m on a 30 % offset rear hit at 40 / 56 / 80 km/h, the front one 0.57 / 0.92 / 1.0 m on an offset front hit
 * and 0.29 / 0.78 m on the side wall at 40 / 56.
 */
const PANEL_HINGE = { quarter: { on: 0.05, range: 0.45 }, arch: { on: 0.15, range: 0.5 } } as const;
const PANEL_TEAR = 0.8;
const PANEL_TEAR_MPS = 50 / 3.6;
/** A hood or lid crushed past this hinge value tears off (`evaluateBreakage`): the furthest a crash opens it on the car. */
const LID_TEAR_T = 0.78;
/** A panel's shell stands from this hinge value. */
const PANEL_OPEN = 0.03;
/** At most `LIVE_SHELLS` of a car's torn shells are drawn: the oldest vanish (each is a draw). */
const LIVE_SHELLS = 2;
/** A bumper hung by one corner rolls about it this much at full hinge and full asymmetry (rad), and sags this far (m). */
const BUMPER_ROLL = 0.6;
const BUMPER_SAG = 0.06;
/** A door's bottom stays this far (m) above the ground under it (`liftDoor`). */
const DOOR_CLEAR = 0.04;
/** A hanging bumper's lowest point stays this far (m) above the road under it, as a door's does. */
const BUMPER_CLEAR = DOOR_CLEAR;
/** Halvings that find the roll a hanging bumper rests on the road at (0.6 rad / 2⁸ = 2 mrad, 3 mm of the free end). */
const BUMPER_REST_ITER = 8;
/** A hanging arch shell's flap drops no lower than this (m) above the road under it: it rests on the road, not through it. */
const SHELL_CLEAR = 0.005;

/** Notes `value` at `at` of `reads`; whether another stood there. */
function noted(reads: Float64Array, at: number, value: number): boolean {
  if (reads[at] === value) return false;
  reads[at] = value;
  return true;
}

/** The highest ground (m) under the plan corners of world box `b`, read from its top down; `NO_FLOOR` where there is none under any. */
function groundUnderBox(b: THREE.Box3): number {
  const ground = activeGround();
  let high = NO_FLOOR;
  for (let k = 0; k < 4; k++) {
    const y = ground.heightAt(k & 1 ? b.max.x : b.min.x, k & 2 ? b.max.z : b.min.z, b.max.y);
    if (y !== NO_FLOOR && (high === NO_FLOOR || y > high)) high = y;
  }
  return high;
}

/** The world height (m) at or over which a point stands `BUMPER_CLEAR` clear of all the ground under the plan of box `b` (`lowestClearance`'s `clearAbove`); `-Infinity` where there is none. */
function clearOverBox(b: THREE.Box3): number {
  return groundTopOver(b.min.x, b.max.x, b.min.z, b.max.z) + BUMPER_CLEAR;
}

/** A hinged part below this hinge value is not worn by the wind (a shell hardly standing). */
const WEAR_MIN_T = 0.04;
/** A contact is fresh when the last was over `TOUCH_GAP` s ago and the next lands within `TOUCH_NOW` s. */
const TOUCH_GAP = 0.15;
const TOUCH_NOW = 0.03;
/** A part hinged or swung no further than this (rad, or the hinge value) is still within a shadow texel of its rest (4.7 cm). */
const FLUSH_HINGE = 0.02;
/** How fast (rad per crash second) an open shell's flutter turns. */
const SHELL_FLUTTER_RATE = 22;
/** How fast (hinge value per s) a hinged part swings toward its target. */
const HINGE_RATE = 3.2;
/** A lid's crash hinge value runs on the tail's crush (the rear bumper cage's compression, m) from `LID_CRUSH_ON`, full `LID_CRUSH_RANGE` past it: its latch (ajar 0.2) springs at 0.2 m, past every lid car's 15 km/h rear wall and short of its 30 km/h one. */
const LID_CRUSH_ON = 0.14;
const LID_CRUSH_RANGE = 0.3;

/** The hinge value above which a part counts as folding (hung open, crushed, flapping), by hinge kind. */
function foldAt(p: DetachPart): number {
  if (p.hinge === "two-point") return p.bumper ? 0.04 : 0.08;
  if (p.hinge === "cowl" || p.hinge === "tail") return 0.06;
  if (p.hinge === "door") return 0.08;
  if (p.hinge === "bar") return 0.05;
  return p.region ? PANEL_OPEN : Infinity;
}

/** Whether hood or lid `p` hangs off its latch, still on the car: its swing steps. */
function lidSwings(p: DetachPart): boolean {
  return !p.detached && !p.swing!.latched;
}

/** The bumpers' masses `posePart` reads, and the signature of a pose being built (`poseInputsChanged`; a car has at most 20 attached parts). */
const POSE_BUMPERS = ["bumperFL", "bumperFR", "bumperRL", "bumperRR"] as const;
const _poseSig = new Float64Array(7 * 20 + 24);
const _bakedL = new THREE.Vector3();
const _bakedR = new THREE.Vector3();
/** The ground-height signature slot of a plan corner with no ground under it (`poseInputsChanged`). */
const POSE_NO_FLOOR = -1e6;
const _hinge = new Float64Array(7);
/** The road under an arch shell in its body's frame (`shellFloor`, `poseShell`'s `floor`), and the world point and normal it is read at. */
const _floor = new Float64Array(4);
const _floorAt = new THREE.Vector3();
const _floorN = new THREE.Vector3();

/** The showcase's and landing shots' poses of a car: as built, every door and lid open, every part off. */
export type CarPose = "intact" | "open" | "stripped";

/**
 * Detachable parts: attached-part posing, door hinges and mirrors, glass following, breakage and detaching,
 * loose parts and wheels, and their netplay state.
 */
export abstract class CarParts extends CarGlass {
  /** The car's torn shells, oldest first. */
  private readonly liveShells: DetachPart[] = [];
  /** Each mirror's box on its rest seat in the car's frame (`mirrorRestBox`), built when first asked. */
  private readonly mirrorRestBoxes: THREE.Box3[] = [];
  /** The drawn push bar: its front bumper part, the bar's vertex range in that bumper's mesh (`bumperGeometry`'s `bar`), their rest z, its bumper's face, and the corner crushes it was last folded at; null without a bar. */
  private drawnBar?: { part: DetachPart; mesh: THREE.Mesh; from: number; to: number; face: number; restZ: Float32Array; crush: Float64Array; ahead: number } | null;
  /**
   * Per loose body (a part by its slot, then a popped wheel by its hub, `LOOSE_BODIES`): the slices of the step `stepWorld` last ran in which a stir woke it from sleep (bit i: slice i; `stepLoose`).
   * A replay without the car that stirred it wakes it there (`wakeBody`); the recorder keeps it (`HighlightClip.partStirs`). `stepWorld` clears it each step.
   */
  readonly stirredBodies = new Uint8Array(LOOSE_BODIES);
  /** Whether `stirredBodies` holds a stir: the recorder reads nothing otherwise. */
  anyBodyStirred = false;
  /** The bit of the slice `stepWorld` is running (`stirredBodies`); 0 outside a world step, where nothing is kept. */
  sliceBit = 0;
  /** The flap clock (rad) turns with speed: it shakes every hinged panel and bumper (`flapAngle`) and beats the wind on an open door or lid (`windPush`). */
  flapClock = 0;
  flapSpeed = 0;
  /** The hardest press on the light bar this step (N, `pressBar`); `stepBreakage` clears it. */
  protected barForce = 0;
  /** The slice (`pressBar`'s `tick`) whose presses on the light bar `barSlice` sums (N). */
  private barTick = -1;
  private barSlice = 0;
  /** Seconds since the last contact, as of the last frame: tells a fresh touch from a continuing one (`evaluateBreakage`). */
  quietPrev = 0;
  /** The car's velocity (x, z), yaw rate and vertical velocity at the last door-swing sample: their change is the pendulum's drive. */
  readonly motion = new Float64Array(4);
  /** Pendulum drive, car frame: acceleration right, acceleration forward (m/s²), yaw rate (rad/s), yaw acceleration (rad/s²), acceleration up (m/s², world). */
  readonly swingDrive = new Float64Array(5);
  /** The air's velocity (world x, z; m/s) the wind on an open door or lid is read against: still air, but a frame swap (`DoorRig.carMoves`) carries it with the car. */
  readonly air = new Float64Array(2);
  /**
   * Once a frame, with the skin: an undamaged car casts its sun shadow from `restCaster` alone (body and every flush part
   * at rest as one decimated shell, one draw per style), so overhanging parts are not missing from it. Once the car has been hit or a part has hinged,
   * swung or come off, the caster stops and the body, hood, boot lid, doors and bumpers cast, one draw each.
   */
  protected settleCasters(): void {
    let flush = !this.crashed;
    for (let i = 0; i < this.parts.length && flush; i++) {
      const p = this.parts[i]!;
      flush = !p.detached && p.hingeT <= FLUSH_HINGE && (p.swing === null || p.swing.theta <= FLUSH_HINGE);
    }
    this.body.castShadow = !flush;
    this.restCasts = flush;
    for (let i = 0; i < this.flushCasters.length; i++) this.flushCasters[i]!.castShadow = !flush;
  }

  /** What the last `syncAttachedParts` read (`hingesRest`: four numbers of the hit, one a sensor, three a part), and whether it moved no hinge. */
  private readonly hingeReads = new Float64Array(4 + SENSORS.length + 3 * PART_SLOTS).fill(NaN);
  private hingesRested = false;

  /** Whether the hit, the crush sensors and the parts all stand as the last `syncAttachedParts` read them, which moved no hinge: this one would move none either. Notes them for the next. */
  private hingesRest(): boolean {
    const { deform, parts, hingeReads: reads } = this;
    let same = this.hingesRested;
    let k = 0;
    if (noted(reads, k++, deform.impactInward.x)) same = false;
    if (noted(reads, k++, deform.impactInward.z)) same = false;
    if (noted(reads, k++, deform.bidirectional ? 1 : 0)) same = false;
    if (noted(reads, k++, this.barLoad())) same = false;
    for (let s = 0; s < SENSORS.length; s++) if (noted(reads, k++, deform.sensorCompression(s))) same = false;
    for (let pi = 0; pi < parts.length; pi++) {
      const p = parts[pi]!;
      if (noted(reads, k++, p.detached ? 2 : p.folding ? 1 : 0)) same = false;
      if (noted(reads, k++, p.hingeT)) same = false;
      if (noted(reads, k++, p.hingeMax)) same = false;
    }
    return same;
  }

  protected syncAttachedParts(dt: number): void {
    this.advanceFlap(dt);
    this.partsDirty = true;
    if (this.hingesRest()) return;
    this.hingesRested = true;
    const ix = this.deform.impactInward.x;
    const iz = this.deform.impactInward.z;
    const parts = this.parts;
    for (let pi = 0; pi < parts.length; pi++) {
      const p = parts[pi]!;
      if (p.detached) continue;
      const left = this.deform.sensorCompression(p.attachL);
      const right = this.deform.sensorCompression(p.attachR);
      const crush = Math.max(left, right, this.deform.partCompression(p.cage));
      const local = Math.min(left, right);
      const onHit = this.partOnHit(p);

      let target = 0;
      if (p.mirror) {
        // C3: the mirror folds with the door skin under it (sensors 6/7 and 4/5), on its own side only.
        if (onHit) target = THREE.MathUtils.clamp((Math.max(left, right) - 0.04) / 0.3, 0, 1);
      } else if (p.hinge === "door") {
        const open = THREE.MathUtils.clamp((Math.max(local, crush) - 0.08) / 0.5, 0, 1);
        const endOn = !this.deform.bidirectional && Math.abs(ix) <= Math.abs(iz);
        if (onHit) target = open;
        else if (endOn && (crush > 0.16 || local > 0.12)) target = Math.min(open, DOOR_AJAR);
      } else if (p.hinge === "bar") {
        target = Math.min(this.barLoad(), 0.95);
      } else if (onHit) {
        if (p.hinge === "two-point") target = THREE.MathUtils.clamp((crush - 0.04) / 0.55, 0, 1);
        else if (p.hinge === "cowl") target = THREE.MathUtils.clamp((crush - HOOD_CRUSH_ON) / HOOD_CRUSH_RANGE, 0, 1);
        else if (p.hinge === "tail") target = THREE.MathUtils.clamp((this.deform.partCompression("bumperRear") - LID_CRUSH_ON) / LID_CRUSH_RANGE, 0, 1);
        else if (p.region) target = THREE.MathUtils.clamp((crush - PANEL_HINGE[p.region.kind].on) / PANEL_HINGE[p.region.kind].range, 0, 1);
      }
      const was = p.hingeT;
      p.hingeT = Math.min(p.hingeMax, Math.max(p.hingeT, Math.min(target, p.hingeT + Math.max(dt * HINGE_RATE, 0.012))));
      // `folding` is read by the net state and the recorder's keyframes at every step, so it is set here, not in the frame's pose.
      p.folding = p.hingeT > foldAt(p);
      // Only fresh crush springs a latch: a part pushed shut and latched again over an old crush stays latched.
      if ((p.hinge === "door" || p.hinge === "tail" || p.hinge === "cowl") && onHit && p.hingeT > was) this.springSwing(p);
      if (p.hingeT !== was) this.hingesRested = false;
    }
  }

  /**
   * Set when `syncAttachedParts` moved a part's state; `poseParts` (once per rendered frame, from `updateSkin`) writes the
   * poses. A pose is presentation only and a step is 1/240 s: writing it every step cost 10 % of a crowded crash race.
   */
  protected partsDirty = false;

/** What the parts were last posed from (`poseInputsChanged`): null before the first pose of a crash. */
  protected poseSig: Float64Array | null = null;

  /** Whether the last pose lifted a door or a bumper off the ground under it (`liftDoor`, `hangBumper`): while one stands lifted, a car that is no wreck keeps its own pose in the signature, so it is re-posed once it drives off that ground. */
  private poseLifted = false;

  /**
   * Whether anything `posePart` reads differs from the last pose: each part's hinge, swing, flap and attach sensors, a wreck's own position and turn (the ground the
   * doors and bumpers clear, the world matrix; a car that is no wreck rides its wheels and has none while nothing stands lifted off the ground, but reads the road under its plan corners, to 1 cm), the struck direction, the bumpers' masses. The crush skin the panels bend over is the caller's check (`skinnedThisFrame`).
   * Inputs within `POSE_EPSILON` of the last pose are the same; it records the inputs it read when they differ.
   */
  private poseInputsChanged(): boolean {
    const parts = this.parts;
    const n = parts.length * 7 + 24;
    const now = _poseSig;
    let k = 0;
    for (let pi = 0; pi < parts.length; pi++) {
      const p = parts[pi]!;
      now[k++] = p.detached ? 1 : 0;
      now[k++] = p.hingeT;
      now[k++] = p.swing === null ? 0 : p.swing.theta;
      now[k++] = p.swing === null ? 0 : p.swing.mirrorFold;
      now[k++] = this.flapAngle(p);
      now[k++] = this.deform.sensorCompression(p.attachL);
      now[k++] = this.deform.sensorCompression(p.attachR);
    }
    const g = this.group;
    now[k++] = g.position.x;
    now[k++] = g.position.y;
    now[k++] = g.position.z;
    now[k++] = g.quaternion.x;
    now[k++] = g.quaternion.y;
    now[k++] = g.quaternion.z;
    now[k++] = g.quaternion.w;
    // A car that is no wreck rides its wheels: the road its doors and bumpers clear moves with it, so its own pose is no input (a driven, load-crushed car re-posed every part every frame) — unless a part stands lifted off the ground (`poseLifted`): then the pose is an input until a pose finds nothing to lift. What it does read is the road under its plan corners, to 1 cm: a car posed clear on flat ground that drives on to a ramp or kerb is re-posed, so its door and bumper lift off it. A wreck's pose is its input, so its ground slots are 0.
    if (!this.crashed && !this.poseLifted) now.fill(0, k - 7, k);
    if (this.crashed) {
      now.fill(0, k, k + 4);
      k += 4;
    } else {
      const half = this.frame.half;
      for (let c = 0; c < 4; c++) {
        _probe.set(c & 1 ? half.x : -half.x, half.y, c & 2 ? half.z : -half.z).applyQuaternion(g.quaternion).add(g.position);
        const y = activeGround().heightAt(_probe.x, _probe.z, _probe.y);
        now[k++] = y === NO_FLOOR ? POSE_NO_FLOOR : Math.round(y * 100) / 100;
      }
    }
    now[k++] = this.deform.impactInward.z;
    for (let m = 0; m < 4; m++) {
      const l = this.deform.massBaked(POSE_BUMPERS[m]!, _bakedL);
      now[k++] = l.x;
      now[k++] = l.y;
      now[k++] = l.z;
    }
    const last = this.poseSig;
    let same = last !== null && last.length === n;
    if (same) for (let i = 0; i < n; i++) if (Math.abs(last![i]! - now[i]!) > POSE_EPSILON) same = false;
    if (!same) {
      if (last === null || last.length !== n) this.poseSig = new Float64Array(n);
      const sig = this.poseSig!;
      for (let i = 0; i < n; i++) sig[i] = now[i]!;
    }
    return !same;
  }

  /** Every attached part posed from its current state, if a step moved any (`updateSkin`, before lamps, panels and glass follow). */
  protected poseParts(): void {
    // A load crush moves the masses with no crash step (`syncAttachedParts`): its parts are posed on them whenever what a pose reads moved, as a wreck's are.
    const loaded = !this.crashed && this.deform.loadCrushed();
    if (loaded) {
      this.partsDirty = false;
      if (!this.poseInputsChanged()) return;
    } else {
      if (!this.partsDirty) return;
      this.partsDirty = false;
      // A car reset since the step that set the flag has its parts back at rest: nothing to pose (and the last signature no longer describes them).
      if (!this.crashed) {
        this.poseSig = null;
        return;
      }
      if (EPICENTER.presentSkip === 1 && !this.deform.skinnedThisFrame && !this.poseInputsChanged()) return;
    }
    this.poseLifted = false;
    const parts = this.parts;
    for (let pi = 0; pi < parts.length; pi++) if (!parts[pi]!.detached) this.posePart(parts[pi]!);
  }

  /** Counts every write of an attached part's pose (`posePart`, the reset): a car whose count has not moved has nothing new for `PoseBlend` to take. */
  partWrites = 0;

  protected readonly wait = new PartPoseWait();

  /** The engine's verdict that no camera sees this car this frame. */
  setPartsUnseen(unseen: boolean): void {
    this.wait.unseen = unseen;
  }

  /** Whether no camera saw this car as of the engine's last verdict. */
  get unseen(): boolean {
    return this.wait.unseen;
  }

  /** Whether poses were left to `settleParts`. */
  get partsOwed(): boolean {
    return this.wait.owed;
  }

  /** After the camera has moved: poses every part left unposed while no camera saw the car, if one does now, before it is drawn. */
  settleParts(): void {
    if (!this.wait.owed || this.wait.unseen) return;
    this.settleOwed();
    // The group is at the frame's blended pose here: the next frame's pose is read against the sim's own, so it is made again.
    this.poseSig = null;
  }

  /** `poseOwed` for whoever asks for a drawn part out of the frame's turn (a lamp, a pane, a shot, a keyframe), the skin finished again under what it posed (`DeformableCar`). */
  protected settleOwed(): void {
    this.poseOwed();
  }

  /** Poses the parts `posePart` left to `settleParts`. */
  private poseOwed(): void {
    const unseen = this.wait.unseen;
    this.wait.unseen = false;
    this.wait.owed = false;
    this.poseLifted = false;
    const parts = this.parts;
    for (let pi = 0; pi < parts.length; pi++) if (!parts[pi]!.detached && parts[pi]!.region === null) this.posePart(parts[pi]!);
    this.wait.unseen = unseen;
  }

  override snapshot(): Record<string, unknown> {
    if (this.wait.owed) this.settleOwed();
    return super.snapshot();
  }

  /**
   * Rest pose plus the hinge value `hingeT` (crash) and, on doors and mirrors, the free swing. `onRoad` false poses an arch shell free of
   * the road under it, where its hinge alone puts it: a torn shell leaves from that pose (`detachPart`), which replays read.
   */
  protected posePart(p: DetachPart, onRoad = true): void {
    const t = p.hingeT;
    p.folding = t > foldAt(p);
    if (this.wait.defers(p, onRoad)) return;
    const fromOwnState = posesFromOwnState(p);
    // A drawn mirror stands on its door's dent too: one leaving the car is the sim's, and is posed again without.
    if (fromOwnState && (onRoad || !p.mirror) && standsAsPosed(p)) return;
    this.partWrites++;
    p.object.position.copy(p.restPos);
    p.object.quaternion.copy(p.restQuat);
    p.object.scale.copy(p.restScale);

    if (p.hinge === "two-point") {
      if (p.bumper) {
        const front = p.name === BUMPER_F;
        // What finds where it hangs, and what tears it off, reads its fitting on it.
        const fitting = this.fittingOnBody(front ? 0 : 1);
        fitting?.standOn(null);
        // On the car it stands on the masses as the skin under its cover was baked from them; one leaving the car is the sim's, and leaves from where they are.
        const fl = onRoad ? this.deform.massBaked(front ? "bumperFL" : "bumperRL", _bakedL) : this.deform.massLocal(front ? "bumperFL" : "bumperRL");
        const fr = onRoad ? this.deform.massBaked(front ? "bumperFR" : "bumperRR", _bakedR) : this.deform.massLocal(front ? "bumperFR" : "bumperRR");
        const restL = this.deform.massRest(front ? "bumperFL" : "bumperRL");
        const restR = this.deform.massRest(front ? "bumperFR" : "bumperRR");
        // Its seat plus how far its corners' masses moved: the masses stand up to 18 cm off the seat at rest (the monster's front 17.5 cm over it, the sedan's rear 15 cm under).
        p.object.position.x += (fl.x - restL.x + fr.x - restR.x) * 0.5;
        p.object.position.y += (fl.y - restL.y + fr.y - restR.y) * 0.5;
        p.object.position.z += (fl.z - restL.z + fr.z - restR.z) * 0.5;
        // It turns with the line of its two corners: a corner hit carries its end in with that corner. A rigid cover reaches past its
        // corner seats, so it turns by the corners' gap over its own width: its ends move as far as their corners, not further.
        p.object.rotation.y = detAtan2(fl.z - restL.z - (fr.z - restR.z), 2 * bumperHalfWidth(p.object));
        if (front) this.foldBar(p, fl, fr);
        // Squashed by the more-pushed corner: a hit on either corner squashes it alike (it read the left corner alone).
        const span = Math.max(Math.abs(fl.z - restL.z), Math.abs(fr.z - restR.z));
        p.object.scale.set(1 + t * 0.04, Math.max(0.45, 1 - t * 0.28), Math.max(0.18, 1 - span * 0.45));
        // Hangs by the corner that took less: rolls about it, the struck end drops.
        const left = this.deform.sensorCompression(p.attachL);
        const right = this.deform.sensorCompression(p.attachR);
        const asym = THREE.MathUtils.clamp((left - right) / Math.max(left, right, 0.05), -1, 1);
        const roll = this.style.bumpers[front ? "front" : "rear"].level ? 0 : t * BUMPER_ROLL * asym;
        const flap = (asym < 0 ? -1 : 1) * this.flapAngle(p);
        const px = (asym < 0 ? -0.6 : 0.6) * p.object.scale.x;
        p.object.updateMatrix();
        this.fitCover(p, onRoad);
        if (onRoad && fitting !== null) this.moveGrilleStand();
        // The ancestors' matrices do not change while a roll is searched (`hangBumper`): brought up to date once, each probe then poses the bumper alone.
        p.object.parent?.updateWorldMatrix(true, false);
        if (onRoad && flap !== 0) {
          const x = p.object.position.x;
          const y = p.object.position.y;
          this.hangBumper(p, roll, px);
          this.noteHang(p);
          p.object.position.x = x;
          p.object.position.y = y;
        }
        this.hangBumper(p, roll + flap, px);
        if (flap === 0) this.noteHang(p);
        if (onRoad) fitting?.standOn(this.grilleStand);
      } else {
        const side = p.name === "mirrorL" ? -1 : 1;
        p.object.rotation.z += side * t * 1.4;
        p.object.rotation.y = p.swing!.mirrorFold;
        p.object.position.y -= t * 0.12;
        p.object.position.x += side * t * 0.18;
        if (onRoad) p.object.position.add(this.mirrorRides[side < 0 ? 0 : 1]!);
      }
    } else if (p.hinge === "cowl" || p.hinge === "tail" || p.hinge === "bar") {
      hingePose(p, this.deform, _hinge, 0, true);
      p.object.position.set(_hinge[0]!, _hinge[1]!, _hinge[2]!);
      p.object.quaternion.set(_hinge[3]!, _hinge[4]!, _hinge[5]!, _hinge[6]!);
    } else if (p.hinge === "door") {
      const sign = p.name === "doorL" ? -1 : 1;
      const open = Math.max(t * p.swing!.spec.jam, p.swing!.theta);
      p.object.rotation.y = -sign * open;
      p.object.position.x += sign * t * 0.06;
      p.object.updateWorldMatrix(true, true);
      // A shut door on the car is as low as the body round it: lifted, it was drawn 7 cm out of its opening on a wreck on its roof. One leaving the car is the sim's, and leaves from over the ground.
      if (open > STANDS_OPEN || !onRoad) this.liftDoor(p.object);
    } else if (p.region) {
      if (p.folding) {
        if (!p.open || p.hingeT !== p.posed) this.shellPose(p, onRoad);
        else if (!onRoad) {
          if (p.held) this.bendShell(p, null);
        } else {
          // The car moved over the road: a shell resting on it follows it, and one its drop now reaches comes to rest on it.
          const floor = this.shellFloor(p);
          if (p.held || (floor !== null && shellReaches(p.region, this.shellSkin(), p.posed, p.shellFlutter, floor))) this.bendShell(p, floor);
        }
        const a = this.flapAngle(p);
        if (a > 0) flutterShell(p.region, p.object, a);
      } else if (p.open) this.closePanel(p);
    }
    if (fromOwnState) notePosed(p);
  }

  /** The drawn push bar folded back onto its bumper's face as the cage's box and the face's hold fold it (`barReach`, but never flatter than `PUSH_BAR_DRAWN_MIN`): each point by the crush of the bumper corners either side of it. */
  private foldBar(p: DetachPart, fl: THREE.Vector3, fr: THREE.Vector3): void {
    if (this.drawnBar === undefined) {
      const mesh = p.object.children[0] as THREE.Mesh;
      const bar = mesh.geometry.userData.bar as { from: number; to: number; face: number } | undefined;
      const pos = mesh.geometry.getAttribute("position").array;
      this.drawnBar = bar ? { ...bar, part: p, mesh, restZ: Float32Array.from({ length: bar.to - bar.from }, (_, k) => pos[(bar.from + k) * 3 + 2]!), crush: new Float64Array(2).fill(NaN), ahead: 0 } : null;
    }
    const bar = this.drawnBar;
    if (bar === null) return;
    const left = this.deform.massRest("bumperFL").z - fl.z;
    const right = this.deform.massRest("bumperFR").z - fr.z;
    if (left === bar.crush[0] && right === bar.crush[1]) return;
    bar.crush[0] = left;
    bar.crush[1] = right;
    this.placeBar();
  }

  /** Every point of the drawn push bar from its rest reach, its crush and its face's place at once: never from where it stood, so it stands the same however many frames were drawn before. */
  private placeBar(): void {
    const bar = this.drawnBar!;
    const geometry = bar.mesh.geometry;
    const attr = geometry.getAttribute("position") as THREE.BufferAttribute;
    const arr = attr.array as Float32Array;
    const restL = this.deform.massRest("bumperFL").x;
    const across = this.deform.massRest("bumperFR").x - restL;
    const left = bar.crush[0]!;
    const right = bar.crush[1]!;
    // shortcut: the folded tubes keep their rest normals; recompute them if a folded bar reads wrong in the light.
    for (let v = bar.from; v < bar.to; v++) {
      const t = THREE.MathUtils.clamp((arr[v * 3]! - restL) / across, 0, 1);
      const z = bar.restZ[v - bar.from]!;
      arr[v * 3 + 2] = bar.ahead + z - ((PUSH_BAR_REACH - Math.max(PUSH_BAR_DRAWN_MIN, barReach(PUSH_BAR_REACH, left + (right - left) * t))) * Math.max(0, z - bar.face)) / PUSH_BAR_REACH;
    }
    attr.needsUpdate = true;
    this.coverWrites++;
    geometry.boundingBox = null;
    geometry.boundingSphere = null;
  }

  /** The drawn push bar back at its rest reach (`resetVisual`), its folds forgotten; a held reset leaves a torn bumper's bar as it lies. */
  protected unfoldBar(keepTorn: boolean): void {
    const bar = this.drawnBar;
    if (!bar || (keepTorn && bar.part.detached)) return;
    const attr = bar.mesh.geometry.getAttribute("position") as THREE.BufferAttribute;
    const arr = attr.array as Float32Array;
    for (let v = bar.from; v < bar.to; v++) arr[v * 3 + 2] = bar.restZ[v - bar.from]!;
    attr.needsUpdate = true;
    bar.mesh.geometry.boundingBox = null;
    bar.mesh.geometry.boundingSphere = null;
    bar.crush.fill(NaN);
    bar.ahead = 0;
  }

  /** The drawn push bar moved with its bumper's face, which the cover laid on a dented skin (`rideCover`) puts `ahead` (m) of its rest place: its fold is read from the face. */
  protected standBar(ahead: number): void {
    const bar = this.drawnBar;
    // Not folded since it was built or reset (`crush` NaN): the pose that folds it reads `ahead` then.
    if (!bar || ahead === bar.ahead) return;
    bar.ahead = ahead;
    if (!Number.isNaN(bar.crush[0]!)) this.placeBar();
  }

  /**
   * `p` hung by its corner at `px` (car-frame m from its middle) and rolled `roll` about it, the struck end dropping and the whole bumper
   * sagging with its hinge value. The road is under the free end: its box stays `BUMPER_CLEAR` above the ground there, so the roll is the
   * largest one up to `roll` that lets it rest on the road (a bumper 0.16 m off the road hangs a few degrees, not 34), and a bumper crushed
   * down to the road is lifted by what it still lacks. A torn bumper leaves in this pose (`detachPart`), so it no longer starts under the road.
   * Only on its wheels is the car's up the road's (as for the doors, `posePart`): lying over, it hangs at its full roll, unfitted (lifted along
   * the car's up, an upside-down pickup's front bumper went 2.58 m the wrong way, 2.3 m into a 10° slope).
   */
  private hangBumper(p: DetachPart, roll: number, px: number): void {
    const o = p.object;
    const x0 = o.position.x;
    const y0 = o.position.y - p.hingeT * BUMPER_SAG;
    if (!this.hungLow(o, x0, y0, px, roll) || this.group.matrixWorld.elements[5]! < UPRIGHT_UP_Y) return;
    this.poseLifted = true;
    const flat = this.hungLack(o, x0, y0, px, 0);
    if (flat > 0) {
      o.position.y += flat;
      return;
    }
    let lo = 0;
    let hi = roll;
    for (let i = 0; i < BUMPER_REST_ITER; i++) {
      const mid = (lo + hi) * 0.5;
      if (this.hungLow(o, x0, y0, px, mid)) hi = mid;
      else lo = mid;
    }
    this.poseHung(o, x0, y0, px, lo);
  }

  /**
   * Keeps door `o`'s bottom `DOOR_CLEAR` over the ground under it (not where there is none: off the fleet disc's rim). On its wheels it is
   * lifted along the car's up over the ground at its hinge; lying over, where that points into the ground, along the world's up in its
   * parent's frame (as `CarUnderbody.stub`) over the highest ground under its plan box (lying, it spans a metre of slope), a drawn pose only:
   * a pickup on its left side drew its jammed-out left door 25.8 cm in the slope it lay on.
   */
  private liftDoor(o: THREE.Object3D): void {
    growDrawn(o, _box.makeEmpty());
    const upright = this.group.matrixWorld.elements[5]! >= UPRIGHT_UP_Y;
    const g = _doorW.setFromMatrixPosition(o.matrixWorld);
    const gy = upright ? activeGround().heightAt(g.x, g.z, g.y) : groundUnderBox(_box);
    if (gy === NO_FLOOR || _box.min.y >= gy + DOOR_CLEAR) return;
    this.poseLifted = true;
    const lift = gy + DOOR_CLEAR - _box.min.y;
    if (upright) {
      o.position.y += lift;
      return;
    }
    // The world's up in the parent's frame: its world matrix's row 1 (the car's groups carry no scale).
    const e = o.parent!.matrixWorld.elements;
    o.position.x += lift * e[1]!;
    o.position.y += lift * e[5]!;
    o.position.z += lift * e[9]!;
  }

  /** Pose `o` rolled `r` about its corner at `px` from (`x0`, `y0`), its world matrix brought up to date. */
  private poseHung(o: THREE.Object3D, x0: number, y0: number, px: number, r: number): void {
    o.rotation.z = r;
    o.position.x = x0 + px * (1 - detCos(r));
    o.position.y = y0 - px * detSin(r);
    o.updateWorldMatrix(false, true);
  }

  /** Pose `o` (`poseHung`); true when its box stands `BUMPER_CLEAR` over the highest ground under it (or there is none), so no vertex can be low. */
  private hungClear(o: THREE.Object3D, x0: number, y0: number, px: number, r: number): boolean {
    this.poseHung(o, x0, y0, px, r);
    // A dented cover reaches past its rest box: read at rest, its low end hung 2 mm in the road.
    growDrawn(o, _box.makeEmpty(), null, true);
    const high = groundUnderBox(_box);
    return high === NO_FLOOR || _box.min.y >= high + BUMPER_CLEAR;
  }

  /** Pose `o` (`poseHung`) and return how far (m) it stands under `BUMPER_CLEAR` above the ground there: positive is too low, and exact; at most 0 is not. */
  private hungLack(o: THREE.Object3D, x0: number, y0: number, px: number, r: number): number {
    return this.hungClear(o, x0, y0, px, r) ? 0 : BUMPER_CLEAR - lowestClearance(o, -Infinity, clearOverBox(_box));
  }

  /** Whether `o` posed so (`poseHung`) stands too low (`hungLack` > 0), read only up to its first vertex under the clearance. */
  private hungLow(o: THREE.Object3D, x0: number, y0: number, px: number, r: number): boolean {
    return !this.hungClear(o, x0, y0, px, r) && lowestClearance(o, BUMPER_CLEAR, clearOverBox(_box)) < BUMPER_CLEAR;
  }

  /** Door hinge state; `side` −1 is the left door, +1 the right. */
  doorHinge(side: number): DoorHinge {
    return this.doorParts[side < 0 ? 0 : 1]!.swing!;
  }

  /** The trunk lid's (hatch's, tailgate's) hinge state. */
  lidHinge(): DoorHinge {
    return this.lidPart.swing!;
  }

  /** The hood's hinge state. */
  hoodHinge(): DoorHinge {
    return this.hoodPart.swing!;
  }

  /** Whether the trunk lid has left the car. */
  lidOff(): boolean {
    return this.lidPart.detached;
  }

  /** A blow on the shut trunk lid's latch springs it: the lid is off its latch at rest and swings on its struts or weight, to its stop (`swingHinges`). */
  springLidLatch(): void {
    const hinge = this.lidPart.swing!;
    if (this.lidPart.detached || !hinge.latched) return;
    hinge.latched = false;
    this.popLatch(hinge);
  }

  /** How far (m) the tail's rear bumper masses stand pushed forward of their rest: the crush at the lid's latch end of the car. */
  tailCrushM(): number {
    const masses = this.deform.masses;
    let crush = 0;
    for (let i = 0; i < masses.length; i++) {
      const m = masses[i]!;
      if (m.name === "bumperRL" || m.name === "bumperRR") crush = Math.max(crush, m.local.z - m.rest.z);
    }
    return crush;
  }

  private lidStruck = false;

  /** A striker met the shut lid's tail this slice (`hitLid`): the step's end reads whether it crushed the tail far enough to spring the latch (`settleLidStrike`). */
  noteLidStruck(): void {
    this.lidStruck = true;
  }

  /** Once per step, as the crash rules run (never mid-slice: the arming slice throws the tail's masses 3-4 cm past where they settle): a strike that left the tail crushed `LID_LATCH_CRUSH_M` springs the latch. */
  settleLidStrike(): void {
    const struck = this.lidStruck;
    this.lidStruck = false;
    if (struck && this.tailCrushM() >= LID_LATCH_CRUSH_M) this.springLidLatch();
  }

  /** Whether the trunk lid hangs unlatched on its stop (a hatch, an SUV gate or a deck lid up; a drop gate level on its cables), still on the car. */
  lidHangsOnStop(): boolean {
    const hinge = this.lidPart.swing!;
    return !this.lidPart.detached && !hinge.latched && hinge.theta >= hinge.spec.stop - 1e-4;
  }

  /** The trunk lid as the side view sees it, open `theta` rad (the angle it hangs at now by default; car frame, m): its hinge line (`hingeY`, `hingeZ`), its free edge (`edgeY`, `edgeZ`) and its half width across the car. */
  lidProfile(out: LidProfile, theta = this.lidPart.swing!.theta): LidProfile {
    const s = this.lidPart.swing!.spec;
    const turn = s.dir * theta;
    const c = detCos(turn);
    const sn = detSin(turn);
    const [hingeY, hingeZ] = bootPivot(this.style.boot);
    out.hingeY = hingeY;
    out.hingeZ = hingeZ;
    out.edgeY = hingeY + s.length * (s.uy * c - s.uz * sn);
    out.edgeZ = hingeZ + s.length * (s.uy * sn + s.uz * c);
    const { min, max } = REST_BOX.get(this.trunk.geometry)!;
    out.halfWidth = Math.max(-min.x, max.x);
    return out;
  }

  /** The strap or cables of a lid on its stop take `energy` (J): once the total passes the hinge's `tearJ` it tears off with `push` (car-space m/s). True if it did. */
  loadLidStop(energy: number, push: THREE.Vector3): boolean {
    return this.loadStop(this.lidPart, energy, push);
  }

  /** Whether the bonnet has left the car. */
  hoodOff(): boolean {
    return this.hoodPart.detached;
  }

  /** The mesh of one-sided sheet `k` (`CAR_INSIDES`) while its inside can be looked at, else null: a bumper's cover torn off, folding on the car or with the lid over it gone (the rear one's also with its lid open, or the window a hatch carries broken: both look down on it); the backing of the front one's grille along with it. */
  openInside(k: number): THREE.Mesh | PartSeat | null {
    const p = this.bumperParts[k === 1 ? 1 : 0]!;
    if (!p.detached && !p.folding && !this.uncovered(k)) return null;
    if (k !== 2) return this.bumperMeshes[k]!;
    const grille = this.fittingOf(0);
    return grille.drawn.userData.backing === undefined ? null : grille;
  }

  /** Whether what lies over a snug bumper lets one look down on it: its lid gone, a boot lid open, a hatch's window broken. */
  private uncovered(k: number): boolean {
    return k === 1 ? this.lidPart.detached || lidSwings(this.lidPart) || this.hatchWindowOut() : this.hoodPart.detached;
  }

  /** Whether the rear window is broken on a car whose boot lid carries it (`addGlass`): the shut lid is open through its frame. */
  private hatchWindowOut(): boolean {
    const rear = this.glassPanes[1]!;
    return rear.state === "shattered" && rear.mesh.parent === this.trunk;
  }

  /** Whether a door, mirror or quarter panel has left the car; a torn door drops its mirror. */
  partOff(name: "doorL" | "doorR" | "mirrorL" | "mirrorR" | "quarterL" | "quarterR"): boolean {
    const i = name.endsWith("L") ? 0 : 1;
    if (name.startsWith(PART_FAMILY.quarter)) return this.quarterParts[i]!.detached;
    const door = this.doorParts[i]!.detached;
    return name.startsWith(PART_FAMILY.door) ? door : door || this.mirrorParts[i]!.detached;
  }

  /** Unlatch a door and leave it at rest `theta` open (rad, up to the stop); 0 shuts and latches it. */
  setDoorOpen(side: number, theta: number): void {
    this.poked?.(this, POKE.door, side, theta, 0);
    this.setSwingOpen(this.doorParts[side < 0 ? 0 : 1]!, theta);
  }

  /** `setDoorOpen` for a civilian's clip, which every peer plays and swings the door by himself (`partsOffRest`). */
  setClipDoor(side: number, theta: number): void {
    this.setDoorOpen(side, theta);
    const swing = this.doorHinge(side);
    swing.clipAngle = swing.theta;
  }

  /** Unlatch the trunk lid and leave it at rest `theta` open (rad, up to its stop); 0 shuts and latches it. */
  setLidOpen(theta: number): void {
    this.setSwingOpen(this.lidPart, theta);
  }

  /**
   * Pose a car just reset (`spawnFacing`) for display, nothing stepped: "open" swings the doors and boot to their stops and the hood up on its rear edge as a real one opens;
   * "stripped" takes every part and pane off the drawn car (none handed to the world); "intact" leaves it as built. A reset (`resetVisual`) undoes it.
   */
  showPose(pose: CarPose): void {
    // A stripped part is off the car without the world holding it (`detachPart`), which only an uncrashed car's steps leave alone.
    if (this.crashed || this.deform.massActive) throw new Error("showPose: a crashed car steps its parts; pose one just reset (spawnFacing)");
    if (pose === "intact") return;
    // A door's pose reads the group's world matrix (its clearance over the ground).
    this.group.updateMatrixWorld(true);
    if (pose === "open") {
      this.setDoorOpen(-1, this.doorHinge(-1).spec.stop);
      this.setDoorOpen(1, this.doorHinge(1).spec.stop);
      this.setLidOpen(this.lidHinge().spec.stop);
      this.setSwingOpen(this.hoodPart, this.hoodPart.swing!.spec.stop);
      return;
    }
    for (const p of this.parts) {
      if (p.detached) continue;
      if (p.region) this.openPanel(p);
      if (p.bare) setBare(p.bare, this.body.geometry, true);
      p.detached = true;
      p.object.visible = false;
    }
    for (const g of this.glassPanes) {
      g.state = "shattered";
      g.mesh.visible = false;
    }
  }

  private setSwingOpen(p: DetachPart, theta: number): void {
    if (p.detached) return;
    const h = p.swing!;
    h.theta = THREE.MathUtils.clamp(theta, 0, h.spec.stop);
    h.omega = 0;
    h.latched = h.theta === 0;
    this.sampleMotion();
    this.posePart(p);
  }

  /** The angle (rad) door `side` is drawn open at: the free swing, or the crash's jam when that holds it further out; 0 once it is off. */
  doorAngle(side: number): number {
    return this.swingAngle(this.doorParts[side < 0 ? 0 : 1]!);
  }

  /** The trunk lid's drawn open angle (rad), as `doorAngle`. */
  lidAngle(): number {
    return this.swingAngle(this.lidPart);
  }

  /** The rearmost point (m, in the car's own frame, wherever it stands) the rear seat's back draws at: the cabin's rear wall, which nothing striking the tail may pass. A seat's world matrix is the part batch's, drawn from its own `matrix`, so the car frame is read down that chain (`pose` groups included). */
  rearSeatBackZ(): number {
    const seat = this.partSeats[PART_KIND.seatRear]!;
    if (seat.drawn.boundingBox === null) seat.drawn.computeBoundingBox();
    _carInverse.copy(seat.matrix);
    for (let o = seat.parent; o !== null && o !== this.group; o = o.parent) _carInverse.premultiply(o.matrix);
    return _lidBox.copy(seat.drawn.boundingBox!).applyMatrix4(_carInverse).min.z;
  }

  private swingAngle(p: DetachPart): number {
    return p.detached ? 0 : Math.max(p.hingeT * p.swing!.spec.jam, p.swing!.theta);
  }

  /**
   * A fixed solid shuts door `side` to `angle` (rad) at closing rate `rate` (rad/s): the door swings in to it, latching at 0, and
   * a slam past its `slamJ` wrenches it off (`closeSwing`). A door the crash jammed open past `angle` cannot shut: the solid
   * tears it off. True if it tore off.
   */
  shutDoor(side: number, angle: number, rate: number): boolean {
    return this.shutSwing(this.doorParts[side < 0 ? 0 : 1]!, angle, rate);
  }

  /**
   * What the trunk lid meets shuts it to `angle` at `rate`, as `shutDoor`. One that was on its way up does not latch: it is held down with the pop spring wound and comes up once there
   * is room, however long it was held. True if it tore off.
   */
  shutLid(angle: number, rate: number): boolean {
    const h = this.lidPart.swing!;
    const rising = h.omega > LATCH_CATCH_RATE;
    const tore = this.shutSwing(this.lidPart, angle, rate);
    if (rising && !tore) {
      h.latched = false;
      this.popLatch(h);
    }
    return tore;
  }

  /** The angle (rad) the crash jams the trunk lid open at: nothing shuts it further. */
  lidJam(): number {
    return this.lidPart.hingeT * this.lidPart.swing!.spec.jam;
  }

  private shutSwing(p: DetachPart, angle: number, rate: number): boolean {
    if (p.detached) return false;
    if (p.hingeT * p.swing!.spec.jam > angle) {
      this.detachPart(p, 0, this.wrenchPush(p, 0));
      return true;
    }
    p.swing!.omega = -rate;
    const tore = this.closeSwing(p, angle);
    if (!tore) this.posePart(p);
    return tore;
  }

  /**
   * The check strap takes `energy` (J) past the stop. Once the total passes the hinge's `tearJ` the
   * door tears off with `push` (car-space m/s on top of the car's velocity). Returns whether it did.
   */
  loadDoorStop(side: number, energy: number, push: THREE.Vector3): boolean {
    return this.loadStop(this.doorParts[side < 0 ? 0 : 1]!, energy, push);
  }

  private loadStop(p: DetachPart, energy: number, push: THREE.Vector3): boolean {
    if (p.detached) return false;
    p.swing!.load += energy;
    if (p.swing!.load < p.swing!.spec.tearJ) return false;
    this.detachPart(p, 0, push);
    return true;
  }

  /** Fold a mirror about its base (rad, its `rotation.y` in door space). */
  setMirrorFold(side: number, angle: number): void {
    const m = this.mirrorParts[side < 0 ? 0 : 1]!;
    if (m.detached) return;
    m.swing!.mirrorFold = angle;
    this.posePart(m);
  }

  /** Snap a mirror off its door with `push` (car-space m/s). */
  breakMirror(side: number, push: THREE.Vector3): void {
    this.detachPart(this.mirrorParts[side < 0 ? 0 : 1]!, 0, push);
  }

  /**
   * Free swing of the doors, the hood and the trunk lid: the car's acceleration drives a door's pendulum (`swingAccel`), weight, struts and
   * the car's surge a lid's (`lidAccel`), and the wind either's; hinge friction damps them, and each ends on its stop, on the crash jam (`hingeT`) or in
   * the latch (`closeSwing`: the ram's shut scene and the car's own swing alike).
   */
  swingHinges(dt: number): void {
    // A crashed car's flap clock turns with its crash rules (`syncAttachedParts`); the wind beats on an uncrashed car's open door or lid too.
    if (!this.crashed) this.advanceFlap(dt);
    this.sampleDrive(dt);
    const doors = !this.doorParts[0]!.swing!.latched || !this.doorParts[1]!.swing!.latched;
    for (let i = 0; i < 2 && doors; i++) {
      const p = this.doorParts[i]!;
      if (p.detached || (!p.swing!.latched && this.swingStep(p, dt))) continue;
      this.posePart(p);
      const m = this.mirrorParts[i]!;
      if (!m.detached) this.posePart(m);
    }
    if (lidSwings(this.hoodPart) && !this.swingStep(this.hoodPart, dt)) this.posePart(this.hoodPart);
    if (lidSwings(this.lidPart) && !this.swingStep(this.lidPart, dt)) this.posePart(this.lidPart);
  }

  /** Whether a door, the hood or the trunk lid hangs off its latch (`swingHinges` has work). */
  protected swingFree(): boolean {
    return !this.doorParts[0]!.swing!.latched || !this.doorParts[1]!.swing!.latched || lidSwings(this.hoodPart) || lidSwings(this.lidPart);
  }

  /** One step of an unlatched part's swing. True if it tore off. */
  private swingStep(p: DetachPart, dt: number): boolean {
    const h = p.swing!;
    const s = h.spec;
    // A part the crash jammed open never shuts past its jam.
    const jam = Math.min(p.hingeT * s.jam, s.stop);
    // A safety catch hooks a part rising from under it a little past its jam; a hand-opened one is above it.
    const top = s.catch === undefined || h.theta > jam + s.catch ? s.stop : Math.min(s.stop, jam + s.catch);
    const resting = h.theta >= top;
    h.omega += this.hingeAccel(p) * dt;
    const dry = s.dry * dt;
    h.omega = Math.abs(h.omega) <= dry ? 0 : h.omega - Math.sign(h.omega) * dry;
    h.theta += h.omega * dt;
    h.omega *= Math.exp(-DOOR_DAMP * dt);
    if (h.theta >= top && h.omega > 0) {
      h.theta = top;
      // The stop takes the free edge's blow when it arrives; the detent then holds it, and the push that keeps it there loads nothing.
      const e = resting ? 0 : 0.5 * s.inertia * h.omega * h.omega;
      this.edgeVelocity(p, _push);
      h.omega = 0;
      return e > 0 && this.loadStop(p, e, _push);
    }
    if (h.theta <= jam && h.omega < 0) {
      if (-h.omega < LATCH_CATCH_RATE) {
        h.theta = jam;
        h.omega = 0;
        return false;
      }
      return this.closeSwing(p, jam);
    }
    if (h.theta < jam) h.theta = jam;
    return false;
  }

  /** Opening acceleration (rad/s²) of swinging part `p` now. */
  private hingeAccel(p: DetachPart): number {
    const h = p.swing!;
    const d = this.swingDrive;
    // The airflow's rearward push acts as a forward acceleration's pseudo force does.
    const surge = d[1]! + this.windOn(p);
    if (p.hinge === "door") return swingAccel(h.spec, p.name === "doorL" ? -1 : 1, h.theta, d[0]!, surge, d[2]!, d[3]!);
    // The world's up in the car's frame (its y and z): the column of the car's rotation that turns car y.
    const q = this.group.quaternion;
    return lidAccel(h.spec, h.theta, 1 - 2 * (q.x * q.x + q.z * q.z), 2 * (q.y * q.z - q.w * q.x), surge, d[4]!);
  }

  /** The airflow's push (m/s², rearward along the car) on open part `p`, beating at its flutter's phase; forward when the car backs through the air. */
  private windOn(p: DetachPart): number {
    const forward = (this.velocity.x - this.air[0]!) * this.fwdFlat.x + (this.velocity.z - this.air[1]!) * this.fwdFlat.z;
    return forward >= 0 ? windPush(forward, this.flapPhase(p)) : -windPush(-forward, this.flapPhase(p));
  }

  /** The free edge's velocity (car-frame m/s) as part `p` swings: what its stop takes, and what it leaves with if that tears it off. */
  private edgeVelocity(p: DetachPart, out: THREE.Vector3): THREE.Vector3 {
    const h = p.swing!;
    return this.openDir(p, out).multiplyScalar(h.omega * h.spec.length);
  }

  /** The way (car frame, unit) part `p`'s free edge moves as it opens. */
  private openDir(p: DetachPart, out: THREE.Vector3): THREE.Vector3 {
    const h = p.swing!;
    const s = h.spec;
    if (p.hinge === "door") return out.set((p.name === "doorL" ? -1 : 1) * detCos(h.theta), 0, detSin(h.theta));
    const turn = s.dir * h.theta;
    const c = detCos(turn);
    const sn = detSin(turn);
    // The chord's rate of turn: the chord turned a quarter toward opening.
    return out.set(0, -(s.uy * sn + s.uz * c), s.uy * c - s.uz * sn).multiplyScalar(s.dir);
  }

  /** A part torn out of its hinges against its frame leaves outward (a door, rearward at its centre's swing rate `omega`) or up and back (a lid). */
  private wrenchPush(p: DetachPart, omega: number): THREE.Vector3 {
    if (p.hinge !== "door") return _push.set(0, 0.6, -1.2);
    return _push.set(p.name === "doorL" ? -1.2 : 1.2, 0.6, 0.5 * p.swing!.spec.length * omega);
  }

  /**
   * A part swung into its frame at closing rate ω < 0: it stops at `jam` (0, or the crash's), where the latch takes it if the jam leaves its free edge within
   * the latch's reach (`LATCH_REACH_M`), or past its `slamJ` it is wrenched off. True if it tore off.
   */
  private closeSwing(p: DetachPart, jam: number): boolean {
    const h = p.swing!;
    h.theta = jam;
    if (0.5 * h.spec.inertia * h.omega * h.omega >= h.spec.slamJ) {
      this.detachPart(p, 0, this.wrenchPush(p, h.omega));
      return true;
    }
    h.omega = 0;
    h.latched = jam * h.spec.length <= LATCH_REACH_M;
    return false;
  }

  /** A door or lid a hit has crushed past its `ajar` is off its latch: it hangs at least as far open as the crash jam (`hingeT`) and swings with the car. */
  private springSwing(p: DetachPart): void {
    const h = p.swing!;
    if (h.latched) {
      if (p.hingeT <= h.spec.ajar) return;
      h.latched = false;
      if (p.hinge !== "door") this.popLatch(h);
      else {
        h.omega = 0;
        this.sampleMotion();
      }
    }
    h.theta = Math.max(h.theta, Math.min(p.hingeT * h.spec.jam, h.spec.stop));
  }

  /** A lid's latch lets go: its pop spring throws the free edge up at `LATCH_POP_MPS`, and the swing carries it on from where it is. */
  private popLatch(h: DoorHinge): void {
    h.omega = LATCH_POP_MPS / h.spec.length;
    this.sampleMotion();
  }

  /** Remember the car's velocity and yaw rate: the next `sampleDrive` reads their change as acceleration. Call after setting either by hand. */
  sampleMotion(): void {
    this.motion[0] = this.velocity.x;
    this.motion[1] = this.velocity.z;
    this.motion[2] = this.yawRate;
    this.motion[3] = this.velocity.y;
  }

  /**
   * The car-frame acceleration since the last sample, the level ones capped (`DOOR_ACC_MAX`), into `swingDrive`; zero while the car is in contact (the crash
   * rules own that moment). The vertical is not capped: a landing's jolt on its wheels, which no contact rule reads, is what swings an open lid shut.
   */
  private sampleDrive(dt: number): void {
    const m = this.motion;
    const inv = dt > 0 ? 1 / dt : 0;
    const ax = (this.velocity.x - m[0]!) * inv;
    const az = (this.velocity.z - m[1]!) * inv;
    const d = this.swingDrive;
    const free = this.deform.quietTime() > DOOR_QUIET_S;
    d[0] = free ? THREE.MathUtils.clamp(ax * this.rightFlat.x + az * this.rightFlat.z, -DOOR_ACC_MAX, DOOR_ACC_MAX) : 0;
    d[1] = free ? THREE.MathUtils.clamp(ax * this.fwdFlat.x + az * this.fwdFlat.z, -DOOR_ACC_MAX, DOOR_ACC_MAX) : 0;
    d[2] = free ? this.yawRate : 0;
    d[3] = free ? THREE.MathUtils.clamp((this.yawRate - m[2]!) * inv, -DOOR_YAW_ACC_MAX, DOOR_YAW_ACC_MAX) : 0;
    d[4] = free ? (this.velocity.y - m[3]!) * inv : 0;
    this.sampleMotion();
  }

  /** The flap clock turns with the car's ground speed. */
  private advanceFlap(dt: number): void {
    this.flapSpeed = hypot2(this.velocity.x, this.velocity.z);
    this.flapClock += flapRate(this.flapSpeed) * dt;
  }

  /** A fresh car's flutter, contact timing, door motion sample and drive (`resetVisual`). The sample is zero, not the last life's velocity: `resetVisual` runs ahead of the placing. */
  protected resetWear(): void {
    this.glassReadAt = -1;
    this.flapClock = 0;
    this.air.fill(0);
    this.flapSpeed = 0;
    this.quietPrev = 0;
    this.motion.fill(0);
    this.swingDrive.fill(0);
  }

  /** The contact timing and door motion sample of a car whose state was just written (`writeNetState`): the next frame reads them as a continuing one. */
  protected restoreWear(): void {
    this.glassReadAt = -1;
    this.quietPrev = this.deform.quietTime();
    this.sampleMotion();
  }

  /** Flutter of `p` now (rad, ≥ 0): 0 at rest and for a part not hinged. */
  private flapAngle(p: DetachPart): number {
    const a = flapAmp(this.flapSpeed, p.hingeT);
    return a > 0 ? a * flapWave(this.flapPhase(p)) : 0;
  }

  /** The phase `p` beats at in the wind: the car's flap clock, offset by its rest spot so no two parts beat together. */
  private flapPhase(p: DetachPart): number {
    return this.flapClock + p.restPos.x * 13.1 + p.restPos.z * 7.7;
  }

  /** Netplay client, every frame: the flap clock turns with the car's speed and hinged panels and bumpers are re-posed with it. */
  flutterParts(dt: number): void {
    this.advanceFlap(dt);
    const parts = this.parts;
    for (let pi = 0; pi < parts.length; pi++) {
      const p = parts[pi]!;
      if (p.folding && !p.detached && (p.region || p.bumper)) this.posePart(p);
    }
  }

  /** The quarter panel on `side` (−1 left, +1 right), on the car or not. */
  quarterPanel(side: number): DetachPart {
    return this.quarterParts[side < 0 ? 0 : 1]!;
  }

  /**
   * A striker moves the quarter panel to hinge value `t`: pushed back onto the body it stays dented (`hingeMax`, and never
   * flat: `PANEL_SMUSH_MIN`), pushed out it opens up to full hinge.
   */
  bendPanel(side: number, t: number): void {
    const p = this.quarterPanel(side);
    if (p.detached) return;
    const to = THREE.MathUtils.clamp(t, Math.min(PANEL_SMUSH_MIN, p.hingeT), 1);
    if (to < p.hingeT) p.hingeMax = to;
    p.hingeT = to;
    this.posePart(p);
  }

  /** Hinge a quarter panel to `t` with no crash (the Doors scene's start), whole again. */
  setPanelOpen(side: number, t: number): void {
    const p = this.quarterPanel(side);
    if (p.detached) return;
    p.hingeMax = 1;
    p.fatigue = 0;
    p.hingeT = THREE.MathUtils.clamp(t, 0, 1);
    this.posePart(p);
  }

  /** A striker tears the quarter panel off with `push` (car-space m/s on top of the car's velocity). */
  ripPanel(side: number, push: THREE.Vector3): void {
    this.detachPart(this.quarterPanel(side), 0, push);
  }

  /** Tear the trunk lid off with `push` (car-space m/s on top of the car's velocity). */
  ripLid(push: THREE.Vector3): void {
    this.detachPart(this.lidPart, 0, push);
  }

  /** The energy (J) that tears quarter panel `side` off: pushed back onto the body (`back`) or pulled out, or a nudge once it is stretched (`PANEL_FRAGILE_T`). */
  panelTearJ(side: number, back: boolean): number {
    return this.quarterPanel(side).hingeT >= PANEL_FRAGILE_T ? PANEL_FRAGILE_J : back ? PANEL_SLAM_J : PANEL_PULL_J;
  }

  /**
   * A hit from the dummies' world (`HIT_PARTS[code]`): a pane takes it as a torso's (`hitGlass`); a mirror snaps off and a hanging quarter panel tears
   * off past the gates the ram meets (`MIRROR_BREAK_J`, `panelTearJ`); an unlatched door, boot lid or hood swings (`strikeSwing`). `energy` (J) and `push` (car-space
   * m/s: the striker's closing velocity along the contact normal) are the striker's. Writes part state only: the car neither wakes nor thaws.
   */
  hitPart(code: number, energy: number, push: THREE.Vector3Like): void {
    if (code < HIT_MIRROR) {
      this.hitGlass(GLASS_NAMES[code]!);
      return;
    }
    const p = this.struckPart(code);
    if (p === null) return;
    _hit.copy(push);
    const side = (code & 1) === 0 ? -1 : 1;
    if (code >= HIT_DOOR) this.strikeSwing(p, energy, _hit);
    else if (code >= HIT_PANEL) {
      if (energy >= this.panelTearJ(side, _hit.x * side < 0)) this.ripPanel(side, _hit);
    } else if (energy >= MIRROR_BREAK_J) this.breakMirror(side, _hit);
  }

  /** Something small (a club, a ball, a shot) has struck the car at (x, y, z): the lamp there goes out, or the mirror there snaps off. False where there is neither. Authority only: both ride the net's part state. */
  strikeFitting(x: number, y: number, z: number): boolean {
    for (let lamp = 0; lamp < this.lamps.length; lamp++) {
      if (this.lampWorld(lamp, _struckAt, _struckOut) === null) continue;
      if (hypot3(_struckAt.x - x, _struckAt.y - y, _struckAt.z - z) > LAMP_HIT) continue;
      this.breakFitting(lamp);
      return true;
    }
    _struckAt.set(x, y, z);
    for (let side = 0; side < this.mirrorParts.length; side++) {
      const mirror = this.mirrorParts[side]!;
      if (mirror.detached || !_struckBox.setFromObject(mirror.object).expandByScalar(MIRROR_SKIN).containsPoint(_struckAt)) continue;
      this.breakFitting(-1 - side);
      return true;
    }
    return false;
  }

  /** Lamp `code` goes out, or (-1 the left, -2 the right) a mirror snaps off, and the recorder hears of it. */
  breakFitting(code: number): void {
    this.poked?.(this, POKE.fitting, code, 0, 0);
    if (code >= 0) {
      const lamp = this.lamps[code];
      if (lamp) this.breakLamp(lamp);
      return;
    }
    const side = code === -1 ? -1 : 1;
    this.breakMirror(side, _hit.set(side, 0.5, 0));
  }

  /** Part `HIT_PARTS[code]` while it stands out of the body for a knocked prop to meet (a mirror on its door, a hanging quarter panel, an unlatched door, boot lid or hood): its `parts` slot, else -1. */
  strikeSlot(code: number): number {
    const p = this.struckPart(code);
    return p === null ? -1 : this.parts.indexOf(p);
  }

  /** Poses what was left owed and brings the meshes' world matrices up to date: a shot's ray meets the drawn parts, whoever sees the car. */
  poseNow(): void {
    if (!this.wait.owed) return;
    this.settleOwed();
    this.group.updateMatrixWorld(true);
  }

  /** A door pane rides its door's drawn pose: settled first, whoever sees the car (the ejection places a driver from it). */
  override glassWorld(name: GlassName, out: THREE.Vector3): THREE.Vector3 {
    if (this.wait.owed) this.settleOwed();
    return super.glassWorld(name, out);
  }

  /** A lit siren rides the light bar's drawn pose and lights what the player may see even when the car is not: settled once it is asked for. */
  override lampWorld(i: number, pos: THREE.Vector3, dir: THREE.Vector3, parentsCurrent = false): GlowKind | null {
    const kind = super.lampWorld(i, pos, dir, parentsCurrent);
    if (!this.wait.owed || (kind !== "red" && kind !== "blue")) return kind;
    this.settleOwed();
    return super.lampWorld(i, pos, dir, false);
  }

  /** Shards burst from the pane's drawn place, which rides its door: settled first. */
  protected override shatterGlass(g: GlassPane): void {
    if (this.wait.owed) this.settleOwed();
    super.shatterGlass(g);
  }

  /** Part `slot`'s drawn box in its own frame into `out`; returns its object, its world matrix current: the dummies' world's stand-in for it. */
  partBox(slot: number, out: THREE.Box3): THREE.Object3D {
    if (this.wait.owed) this.settleOwed();
    const o = this.parts[slot]!.object;
    o.updateWorldMatrix(true, true);
    growDrawn(o, out.makeEmpty(), _frame.copy(o.matrixWorld).invert());
    return o;
  }

  private struckPart(code: number): DetachPart | null {
    if (code === HIT_HOOD) return this.hoodPart.detached || this.hoodPart.swing!.latched ? null : this.hoodPart;
    if (code === HIT_LID) return this.lidPart.detached || this.lidPart.swing!.latched ? null : this.lidPart;
    const i = code & 1;
    if (code >= HIT_DOOR) {
      const d = this.doorParts[i]!;
      return d.detached || d.swing!.latched ? null : d;
    }
    if (code >= HIT_PANEL) {
      const q = this.quarterParts[i];
      return q !== undefined && !q.detached && q.folding ? q : null;
    }
    const m = this.mirrorParts[i]!;
    return m.detached || this.doorParts[i]!.detached ? null : m;
  }

  /**
   * A striker meets free door or lid `p`: pushed further open on its stop, the stop takes its energy (`loadStop`); else it kicks the swing by the
   * ram's own impulse law (`swingImpulse`), met at the slab's middle (no contact point rides the hit), and `swingHinges` carries it on to its latch or stop.
   */
  private strikeSwing(p: DetachPart, energy: number, push: THREE.Vector3): void {
    const h = p.swing!;
    const s = h.spec;
    const speed2 = push.lengthSq();
    const u = push.dot(this.openDir(p, _open));
    if (u === 0 || speed2 === 0) return;
    if (u > 0 && h.theta >= s.stop - 1e-4) {
      this.loadStop(p, energy, push);
      return;
    }
    const way = Math.sign(u);
    const k = s.length / 2;
    const closing = way * u - way * k * h.omega;
    if (closing <= 0) return;
    h.omega += (way * swingImpulse(s.inertia, (2 * energy) / speed2, closing, k) * k) / s.inertia;
  }

  /** Counts the writes of the body's drawn skin (`DeformableCar`). */
  abstract get skinSerial(): number;

  protected fitInterior(): void {
    if (!this.deform.massActive) {
      this.interior.scale.set(1, 1, 1);
      this.interior.position.set(0, 0, 0);
      this.cabin.fit(null, 0);
      this.underbody?.fit(null);
      this.cabin.squeezeUnderRoof(this.deform);
      return;
    }
    const l = this.deform.massLocal(INTERIOR_MASSES[0]);
    const r = this.deform.massLocal(INTERIOR_MASSES[1]);
    const cell = this.deform.massLocal(INTERIOR_MASSES[2]);
    const cellRest = this.deform.massRest(INTERIOR_MASSES[2]);
    interiorPose(l.x, r.x, cell.y - cellRest.y, cell.z - cellRest.z, _interior);
    this.interior.scale.x = _interior[0]!;
    this.interior.position.set(_interior[1]!, _interior[2]!, _interior[3]!);
    if (this.cabin.fit(this.deform, this.skinSerial)) this.partWrites++;
    this.underbody?.fit(this.deform);
    this.cabin.squeezeUnderRoof(this.deform);
    this.cabin.standOnGround();
  }

  /** Once a frame on a crashed car (`updateSkin`, after the skin): the parts' poses, those a step left pending first. */
  protected followParts(): void {
    if (this.wait.owed && !this.wait.unseen) this.poseOwed();
    this.poseParts();
  }

  /** Whether the current hit loads this part. Doors and the mirrors on them (C1/C3) take a hit only
   *  from their own side; every other part must sit on the struck end. */
  private partOnHit(p: DetachPart): boolean {
    const ix = this.deform.impactInward.x;
    const iz = this.deform.impactInward.z;
    if (this.deform.bidirectional) return Math.abs(p.restPos.z) > 0.8 || Math.abs(p.restPos.x) > 0.5;
    const side = p.cage === "doorLeft" ? -1 : p.cage === "doorRight" ? 1 : 0;
    if (side !== 0) return Math.abs(ix) > Math.abs(iz) && Math.sign(ix) === -side;
    return -(p.restPos.x * ix + p.restPos.z * iz) > 0.12;
  }

  /** Whether pane `g` sits in the roof's frame: a swung or torn door has carried its own out of it. */
  private paneFramed(g: GlassPane): boolean {
    for (let k = 0; k < this.parts.length; k++) {
      const p = this.parts[k]!;
      if (p.object === g.mesh.parent) return !p.detached && p.swing!.latched;
    }
    return true;
  }

  /** `StreamedDeformation.cornerSerial` as `breakGlass` last read the panes' frames; -1: not since a reset or a written state. */
  private glassReadAt = -1;
  /** A pane the roof has come down past is spared by the door that carries it out of the frame: shut again, it goes. */
  private glassSpared = false;

  /** Each pane against its frame's distortion and the roof over it. */
  private breakGlass(): void {
    this.glassSpared = false;
    for (let k = 0; k < this.glassPanes.length; k++) {
      const g = this.glassPanes[k]!;
      if (g.state === "shattered") continue;
      const frame = g.skin ?? (g.parts.includes(DOOR_LEFT) ? DOOR_LEFT : DOOR_RIGHT);
      const laminated = g.skin === "glassFront";
      if (laminated && g.state === "intact" && this.deform.glassDistortion(frame) > GLASS_CRACK) this.crackGlass(g);
      const underRoof = this.deform.roofPast(g.header) > GLASS_TEMPERED;
      if (this.deform.shatterDistortion(frame) > (laminated ? GLASS_LAMINATED : GLASS_TEMPERED) || (underRoof && this.paneFramed(g))) this.shatterGlass(g);
      else if (underRoof) this.glassSpared = true;
    }
  }

  protected evaluateBreakage(impulse: number, dt: number): void {
    // The frames and the roof stand where the skin was last solved.
    if (this.glassReadAt !== this.deform.cornerSerial || this.glassSpared) {
      this.glassReadAt = this.deform.cornerSerial;
      this.breakGlass();
    }

    const ebs = this.deform.hitSpeedValue;
    // Contact resumed after a pause is a fresh touch (a wall, a car, a prop: whatever feeds `notifyContact`).
    const quiet = this.deform.quietTime();
    const touched = quiet < TOUCH_NOW && this.quietPrev > TOUCH_GAP;
    this.quietPrev = quiet;
    const parts = this.parts;
    for (let pi = 0; pi < parts.length; pi++) {
      const p = parts[pi]!;
      if (p.detached) continue;
      if (p.mirror) {
        const side = p === this.mirrorParts[0] ? 0 : 1;
        if (!this.doorParts[side]!.detached && this.mirrorUnderGround(side)) {
          this.detachPart(p, impulse, _push.set(0, MIRROR_POP, 0).applyQuaternion(_q.copy(this.group.quaternion).invert()));
          continue;
        }
      }
      if (p.hinge === "bar") {
        if (this.barForce > BAR_HOLD_N || (ebs >= BAR_TEAR_MPS && this.deform.crushElapsed > 0.05)) this.detachPart(p, impulse);
        continue;
      }
      if ((p.region || p.bumper) && this.wornOff(p, dt, touched)) {
        this.detachPart(p, impulse);
        continue;
      }
      if (this.deform.bidirectional && p.hinge !== "door" && p.hinge !== "two-point") continue;
      if (!this.partOnHit(p)) continue;
      let should = false;
      if (p.mirror) should = p.hingeT > 0.5;
      else if (p.bumper) should = p.hingeT > 0.7 && ebs >= BUMPER_TEAR_MPS;
      else if (p.hinge === "cowl") should = p.hingeT > LID_TEAR_T;
      else if (p.hinge === "door" || p.hinge === "tail") {
        // A lid crushed this far is off whatever the speed; an open door or lid hit hard enough past its `tearT` is torn off (C1).
        const s = p.swing!.spec;
        should = (p.hinge === "tail" && p.hingeT > LID_TEAR_T) || (p.hingeT > s.tearT && (this.deform.bidirectional || ebs >= s.tearMps));
      } else if (p.region) should = p.hingeT > PANEL_TEAR && ebs >= PANEL_TEAR_MPS;
      if (should) this.detachPart(p, impulse);
    }

    for (let k = 0; k < this.lamps.length; k++) {
      const lamp = this.lamps[k]!;
      if (!lamp.intact) continue;
      let crush = 0;
      for (let q = 0; q < lamp.sensors.length; q++) crush = Math.max(crush, this.deform.sensorCompression(lamp.sensors[q]!));
      if (crush > 0.18 && this.deform.crushElapsed > 0.02) this.breakLamp(lamp);
    }
  }

  /**
   * What a hinged panel or bumper takes between hits (docs/PANEL_FLAP.md): a stretched (`PANEL_FRAGILE_T`) quarter panel or arch
   * flare goes on a fresh contact, a quarter panel also on a scrape of the ground (an arch flare's box includes the sill, which the body
   * sinks to the road on its own); a bumper never on contact timing (its hulls shape the crash, a replay could not reproduce it); any
   * hinged part goes in sustained speed (`windWear`). True once it is off.
   */
  private wornOff(p: DetachPart, dt: number, touched: boolean): boolean {
    if (p.hingeT <= WEAR_MIN_T) {
      p.fatigue = 0;
      return false;
    }
    if (p.hingeT >= PANEL_FRAGILE_T && p.region !== null && (touched || (p.hinge === "quarter" && this.scrapes(p)))) return true;
    p.fatigue = Math.max(0, p.fatigue + windWear(this.flapSpeed, p.hingeT) * dt);
    return p.fatigue >= 1;
  }

  /**
   * Whether the part's box reaches the ground under it. The panel's shell on the body's rest skin, bent to its hinge value,
   * carried by the car's pose: sim state only. The drawn shell (its skin's solve, the suspension's heave, its flutter) depends
   * on how often and where the car is drawn, and the replay of a crash drew at other times than the live sim did.
   */
  private scrapes(p: DetachPart): boolean {
    shellBox(p.region!, this.deform.restSkin, p.hingeT, this.group.position, this.group.quaternion, cageLift(this), _box).getCenter(_doorW);
    const g = activeGround().heightAt(_doorW.x, _doorW.z, _doorW.y);
    return g !== NO_FLOOR && _box.min.y < g;
  }

  /** Mirror `i`'s box on its rest seat (its door's, then its own on the door), in the car's frame. */
  private mirrorRestBox(i: number): THREE.Box3 {
    const cached = this.mirrorRestBoxes[i];
    if (cached) return cached;
    const door = this.doorParts[i]!;
    const mirror = this.mirrorParts[i]!;
    const geometry = partGeometry(i === 0 ? PART_KIND.mirrorL : PART_KIND.mirrorR);
    geometry.computeBoundingBox();
    _seatDoor.compose(door.restPos, door.restQuat, _unitScale);
    _seatMirror.compose(mirror.restPos, mirror.restQuat, mirror.restScale);
    const box = geometry.boundingBox!.clone().applyMatrix4(_seatDoor.multiply(_seatMirror));
    this.mirrorRestBoxes[i] = box;
    return box;
  }

  /**
   * Whether a car lying over has put mirror `i` into the ground: a mirror stands its door's `mirrorReach` out from the body side, so past `UPRIGHT_UP_Y` it is
   * lower than the body it sits on. Sim state only (the rest box on the car's pose, as `scrapes`): the drawn door swings and sinks with the frame it is drawn at.
   */
  private mirrorUnderGround(i: number): boolean {
    const q = this.group.quaternion;
    if (1 - 2 * (q.x * q.x + q.z * q.z) >= UPRIGHT_UP_Y) return false;
    const box = this.mirrorRestBox(i);
    const lift = cageLift(this);
    let low = Infinity;
    for (let corner = 0; corner < 8; corner++) {
      _c.set(corner & 1 ? box.max.x : box.min.x, (corner & 2 ? box.max.y : box.min.y) + lift, corner & 4 ? box.max.z : box.min.z).applyQuaternion(q).add(this.group.position);
      low = Math.min(low, _c.y);
    }
    box.getCenter(_c);
    _c.y += lift;
    _c.applyQuaternion(q).add(this.group.position);
    const g = activeGround().heightAt(_c.x, _c.z, _c.y);
    return g !== NO_FLOOR && low < g;
  }

  /** Out for good until the next reset; `LampBatch` draws it dark. */
  protected breakLamp(lamp: Lamp): void {
    lamp.intact = false;
  }

  /** Each door card rides in with the dent its door's skin has taken (`rideDoorCard`): the batch draws it as one rigid shape, which a dented skin otherwise leaves standing out through it. Its mirror goes with the skin at its foot. A torn or restored door's have none. */
  protected seatDoorCards(): void {
    for (const side of [0, 1] as const) {
      const sign = side === 0 ? -1 : 1;
      const mesh = side === 0 ? this.doorMeshL : this.doorMeshR;
      const rest = side === 0 ? this.doorLRest : this.doorRRest;
      const now = this.doorParts[side]!.detached ? rest : mesh.geometry.getAttribute("position").array;
      const seat = this.partSeats[side === 0 ? PART_KIND.liningL : PART_KIND.liningR]!;
      rideDoorCard(this.doorCardFaces[side]!, sign, rest, now, doorSkinZ(this.style), seat.matrix);
      seat.matrixWorldNeedsUpdate = true;
      this.seatMirror(side, rest, now);
    }
  }

  /** The mirror of door `side` where the skin at its foot has gone from `rest` to `now`: posed again when that moved. */
  private seatMirror(side: 0 | 1, rest: ArrayLike<number>, now: ArrayLike<number>): void {
    const ride = this.mirrorRides[side]!;
    const at = this.mirrorFeet[side]!;
    const x = now[at]! - rest[at]!;
    const y = now[at + 1]! - rest[at + 1]!;
    const z = now[at + 2]! - rest[at + 2]!;
    if (ride.x === x && ride.y === y && ride.z === z) return;
    ride.set(x, y, z);
    const mirror = this.mirrorParts[side]!;
    if (mirror.detached) return;
    // What it was last posed from no longer tells its pose (`standsAsPosed`).
    mirror.poseMemo[0] = NaN;
    this.posePart(mirror);
  }

  /**
   * Hand a part to the world where it tore, at the velocity its car had at its seat (the car's, ω × r on top); `push` is car-space m/s on top of that.
   * Its start and loose shape are sim: read off the car's state now (the last bake, its hinge, the ride its springs' last slice left), never off what the last frame drew.
   */
  protected detachPart(p: DetachPart, impulse: number, push?: THREE.Vector3): void {
    if (p.detached) return;
    // A door's mirror breaks off it as it tears, a part of its own: left on, it is a post the door sliding on that face trips over, or sinks into the road.
    const door = this.doorParts.indexOf(p);
    if (door >= 0) this.detachPart(this.mirrorParts[door]!, impulse, push);
    // The mirror before its door: the door's lift off the ground measures the mirror on it (`liftDoor`), and the mirror's pose does not read the door.
    this.posePart(p, false);
    const under = p.mirror ? this.doorParts[this.mirrorParts.indexOf(p)]! : p;
    if (under !== p && !under.detached) this.posePart(under, false);
    p.detached = true;
    // ponytail: a torn door flies as its rest shell; flying dented moves the sim.
    if (p === this.doorParts[0]) this.restoreRest(this.doorMeshL.geometry, this.doorLRest, this.drawnRest("doorL"));
    else if (p === this.doorParts[1]) this.restoreRest(this.doorMeshR.geometry, this.doorRRest, this.drawnRest("doorR"));
    // Its sill and strips fly on the rest shell too, not at the dent they last stood on.
    for (const t of this.trims) if (t.door !== null && this.doorParts[t.door] === p) this.restoreRest(t.mesh.geometry, t.rest);
    for (const g of this.glassPanes) if (g.mesh.parent === p.object && g.paint) this.restoreRest(g.mesh.geometry, g.restVerts);
    this.seatDoorCards();
    this.group.updateMatrixWorld();
    const wpos = new THREE.Vector3();
    const wquat = new THREE.Quaternion();
    if (p.region) {
      this.openPanel(p);
      this.cutShell(p);
    } else this.skinTorn(p);
    if (p.bare) setBare(p.bare, this.body.geometry, true);
    p.object.getWorldPosition(wpos);
    p.object.getWorldQuaternion(wquat);
    if (p.region) {
      // The shell tumbles about its middle, not the rest origin.
      recentre((p.object as THREE.Mesh).geometry, _c);
      wpos.add(_c.applyQuaternion(wquat));
    }
    this.group.remove(p.object);
    this.world.add(p.object);
    // Loose, the part is the world's, not the car's: the distance detail's cuts (`CarDetail`) took its meshes off the camera while it was on the car.
    looseOnCamera(p.object);
    for (const mesh of this.bumperMeshes) if (mesh.parent === p.object) showLamps(mesh, true);
    boxShape(p.shape, p.object);
    if (p.region) this.trackShell(p);
    // Where the part sits about the body's centre of mass (a wreck's masses' centroid, else the box's): the car's spin carries it at ω × r, whatever else it is thrown with.
    _com.copy(rigidCentre(this)).applyQuaternion(this.group.quaternion).add(this.group.position);
    _n.crossVectors(this.angular, _n.copy(wpos).sub(_com));
    p.object.position.copy(wpos);
    p.object.quaternion.copy(wquat);
    p.velocity.copy(this.velocity).add(_n);
    if (push) p.velocity.add(_p.copy(push).applyQuaternion(this.group.quaternion));
    // A fixed hash of the part and the hit, not Math.random: a replay throws it the same way, so its dents land the same.
    const hash = (k: number): number => {
      const s = detSin((this.parts.indexOf(p) + 1) * 12.9898 + k * 78.233 + impulse * 0.37) * 43758.5453;
      return s - Math.floor(s) - 0.5;
    };
    // It leaves turning with the car, its own tumble on top.
    p.angular.set(hash(1) * 6, hash(2) * 5, hash(3) * 6).add(this.angular);
    if (p.hinge === "door") p.angular.y += (p.name === "doorL" ? -1 : 1) * (3.2 + p.hingeT * 2.4);
    else if (p.hinge === "cowl") p.angular.x -= 3.4;
    else if (p.hinge === "tail") p.angular.x += 3.4 * p.swing!.spec.dir;
  }

  /** The roof mass's rest height (m) on this car's frame: the baseline a sinking roof is measured from. */
  get roofRestY(): number {
    return this.frame.rig.masses.find((m) => m.name === "roof")!.rest[1];
  }

  /** 0 to 1 and over: how near this step's press on the light bar, or a hit this fast, is to shearing its mounts (`evaluateBreakage` tears it at 1). */
  private barLoad(): number {
    return Math.max(this.barForce / BAR_HOLD_N, this.deform.hitSpeedValue / BAR_TEAR_MPS);
  }

  /** A contact of slice `tick` pressing `down` (N) into the roof at car-local plan (`x`, `z`): the light bar's mounts bear the sum of a slice's presses on it. */
  pressBar(x: number, z: number, down: number, tick: number): void {
    if (Math.abs(x - this.lightBarOrigin.x) > LIGHT_BAR_PLAN.x || Math.abs(z - this.lightBarOrigin.z) > LIGHT_BAR_PLAN.z) return;
    if (this.barTick !== tick) {
      this.barTick = tick;
      this.barSlice = 0;
    }
    this.barSlice += down;
    this.barForce = Math.max(this.barForce, this.barSlice);
  }

  /** A panel's shell, built if need be and bent to its hinge value on the current skin: attached (`onRoad`), its drop rests on the road under it. */
  protected shellPose(p: DetachPart, onRoad = true): void {
    this.openPanel(p);
    p.posed = p.hingeT;
    p.shellFlutter = detSin(this.deform.crushElapsed * SHELL_FLUTTER_RATE);
    this.bendShell(p, onRoad ? this.shellFloor(p) : null);
  }

  /** The shell of torn panel `p` as the sim's last bake has the body under it: no tyre hold, no smoothed normals, no frame's age. */
  private cutShell(p: DetachPart): void {
    const skin = tornSkinFor(this.body.geometry);
    this.deform.readBakedSkin(skin);
    poseShell(p.region!, (p.object as THREE.Mesh).geometry, skin, p.hingeT, detSin(this.deform.crushElapsed * SHELL_FLUTTER_RATE));
  }

  /** `p`, a bumper on the car posed but not yet hung: its cover laid over the skin round it (`DeformableCar`), the drawn one, or for one leaving the car (`drawn` false) the sim's last bake. */
  protected fitCover(_p: DetachPart, _drawn: boolean): void {}

  /** `p`, a bumper hung as it would in still air: the skin under it is sunk for that (`DeformableCar`), not for each beat of the wind. */
  protected noteHang(_p: DetachPart): void {}

  /** The skin of a lid or light bar just torn off, as the sim's last bake has it (`DeformableCar`): its loose shape is measured off it. */
  protected skinTorn(_p: DetachPart): void {}

  /** The body's drawn skin as a hinged shell is bent from it: nothing of it sunk under a panel (`DeformableCar`). */
  protected shellSkin(): THREE.BufferGeometry {
    return this.body.geometry;
  }

  /** Bend the open shell to its last pose's hinge value and flutter, its drop held off `floor` (`poseShell`; null: free of the road). */
  private bendShell(p: DetachPart, floor: Float64Array | null): void {
    p.held = poseShell(p.region!, (p.object as THREE.Mesh).geometry, this.shellSkin(), p.posed, p.shellFlutter, floor);
  }

  /** Every hinged panel's shell bent again as it was last posed: the tyre hold moved the skin under it. */
  protected bendOpenShells(): void {
    for (const p of this.parts) if (p.region && p.open && !p.detached) this.bendShell(p, this.shellFloor(p));
  }

  /**
   * The road under arch shell `p` as `poseShell`'s `floor` in the body's frame: the plane the ground's height and normal under the
   * shell's middle give, lifted `SHELL_CLEAR`. Null for a quarter panel (it never drops) and with no ground under it.
   */
  private shellFloor(p: DetachPart): Float64Array | null {
    if (p.region!.kind === "quarter") return null;
    const frame = this.body.parent!;
    frame.updateWorldMatrix(true, false);
    const e = frame.matrixWorld.elements;
    const at = _floorAt.copy(p.region!.origin).applyMatrix4(frame.matrixWorld);
    const ground = activeGround();
    const gy = ground.heightAt(at.x, at.z, at.y);
    if (gy === NO_FLOOR) return null;
    const n = ground.normalAt(at.x, at.z, _floorN, at.y);
    _floor[0] = n.x * e[0]! + n.y * e[1]! + n.z * e[2]!;
    _floor[1] = n.x * e[4]! + n.y * e[5]! + n.z * e[6]!;
    _floor[2] = n.x * e[8]! + n.y * e[9]! + n.z * e[10]!;
    _floor[3] = n.x * (e[12]! - at.x) + n.y * (e[13]! - gy) + n.z * (e[14]! - at.z) - SHELL_CLEAR;
    return _floor;
  }

  /** A torn shell counts against the car's cap while it is drawn: past `LIVE_SHELLS` the oldest stops being. One the street sweeper took stays in the list, not drawn: that tells the two apart (`PART_GONE`). */
  private trackShell(p: DetachPart): void {
    this.liveShells.push(p);
    let drawn = 0;
    for (const { object } of this.liveShells) if (object.visible) drawn++;
    if (drawn <= LIVE_SHELLS) return;
    const oldest = this.liveShells.findIndex(({ object }) => object.visible);
    this.liveShells.splice(oldest, 1)[0]!.object.visible = false;
  }

  /** Lays on the drawn skins any tyre-hold lift a car no camera sees still owes (`DeformableCar`), before a shell is drawn on them. */
  protected layOwedHold(): void {}

  /** First hinge or tear: the panel's shell joins the car (in the body's own frame: class lift, suspension pose) and its patch of body turns to primer. */
  protected openPanel(p: DetachPart): void {
    if (p.open) return;
    this.layOwedHold();
    p.open = true;
    setPrimer(p.region!, this.body.geometry, true);
    this.addShell(p);
  }

  /** Panel `p`'s shell, built on its first use, joins the scene. */
  private addShell(p: DetachPart): void {
    const mesh = p.object as THREE.Mesh;
    if (!mesh.geometry.getAttribute("position")) mesh.geometry = makeShell(p.region!, this.body.geometry);
    this.body.parent!.add(mesh);
  }

  /** Puts a closed panel's shell in the scene for a warm-up to see what the first torn one draws; returns how to take it out again. */
  stagePanel(): () => void {
    const p = this.parts.find((part) => part.region && !part.open);
    if (!p) return () => {};
    this.addShell(p);
    return () => void p.object.removeFromParent();
  }

  /** The panel is back on the car (reset): the shell leaves the scene and the body is paint again. */
  protected closePanel(p: DetachPart): void {
    p.open = false;
    p.held = false;
    p.object.visible = true;
    p.object.removeFromParent();
    const at = this.liveShells.indexOf(p);
    if (at >= 0) this.liveShells.splice(at, 1);
    this.unbare(p);
  }

  /** Panel or bumper `p` is back on its car: the skin it bared is its rest tone again, but where a panel still open or a bumper still off bares the same vertices. */
  protected unbare(p: DetachPart): void {
    const body = this.body.geometry;
    if (p.region) setPrimer(p.region, body, false);
    if (p.bare) setBare(p.bare, body, false);
    for (const q of this.parts) {
      if (q === p) continue;
      if (q.region && q.open) setPrimer(q.region, body, true);
      if (q.bare && q.detached) setBare(q.bare, body, true);
    }
  }

  /**
   * This car's torn parts and popped wheels (`stepLoose`): rigid bodies that land on the ground, the prisms and the other cars' tops, never this car's (`slot`).
   * `roofs` (the world's `CarSurfaces`): its `partMet` hears them meet another car's top, and a sleeper wakes only for a top whose car moves (`cars`).
   * `wheels` false: the parts only (a netplay client's wheels ride the host's poses on the wire; its parts are its own, debris is per player).
   */
  protected stepLooseParts(dt: number, slot: number, roofs: { readonly partMet: TopMet | undefined; readonly cars: readonly DeformableCar[] } | null, wheels = true): void {
    const met = roofs?.partMet;
    const cars = roofs?.cars ?? null;
    for (let k = 0; k < this.parts.length; k++) {
      const p = this.parts[k]!;
      // A torn shell past `LIVE_SHELLS` is hidden for good (until the reset): nothing to see, nothing to move.
      if (!p.detached || !p.object.visible) continue;
      if (stepLoose(p, dt, slot, p.dent, met, partMass(p, carClass(this)), cars)) this.noteStirred(k);
      applyDents(p.dent, p.object);
    }
    if (!wheels) return;
    for (let k = 0; k < this.looseWheels.length; k++) if (this.looseWheels[k]!.loose && this.looseWheels[k]!.object.visible && stepLoose(this.looseWheels[k]!, dt, slot, undefined, met, 0, cars)) this.noteStirred(PART_SLOTS + k);
  }

  private noteStirred(body: number): void {
    this.stirredBodies[body]! |= this.sliceBit;
    this.anyBodyStirred = true;
  }

  /** Loose body `body` (`stirredBodies`' index) wakes from sleep: a replay's stir, which its own world cannot make (a car it leaves out stirred it). A body the car does not have is ignored. */
  wakeBody(body: number): void {
    const shape = body < PART_SLOTS ? this.parts[body]?.shape : this.looseWheels[body - PART_SLOTS]?.shape;
    if (shape) shape.asleep = false;
  }

  /** Forgets the stirs of the step before (`stepWorld`, as a step begins). */
  clearStirredBodies(): void {
    if (!this.anyBodyStirred) return;
    this.stirredBodies.fill(0);
    this.anyBodyStirred = false;
  }

  /** Into `out` from index `n` on: the objects this car has put in the world instead of on its group, torn parts and popped wheels (`stepLooseParts` moves them). Returns the count past the last one written. */
  freeObjects(out: THREE.Object3D[], n: number): number {
    for (let k = 0; k < this.parts.length; k++) if (this.parts[k]!.detached && this.parts[k]!.object.visible) out[n++] = this.parts[k]!.object;
    for (let k = 0; k < this.looseWheels.length; k++) if (this.looseWheels[k]!.loose && this.looseWheels[k]!.object.visible) out[n++] = this.looseWheels[k]!.object;
    return n;
  }

  /** Loose body `i` (`LOOSE_BODIES` order: a part by its slot, then a popped wheel by its hub) while it flies, drawn and measured, else null: what the dummies' world takes a collider of. */
  looseBody(i: number): LooseBody | null {
    if (i >= PART_SLOTS) {
      const w = this.looseWheels[i - PART_SLOTS];
      return w?.loose && w.object.visible && w.shape.count > 0 ? w : null;
    }
    const p = this.parts[i];
    return p?.detached && p.object.visible && p.shape.count > 0 ? p : null;
  }

  /** Loose body `i`'s mass (kg): a torn part's (`partMass`), a popped wheel's its disk's at `WHEEL_KG_PER_M3`. What it strikes a dummy with. */
  looseKg(i: number): number {
    if (i < PART_SLOTS) return partMass(this.parts[i]!, carClass(this));
    const half = this.looseWheels[i - PART_SLOTS]!.shape.half;
    return WHEEL_KG_PER_M3 * Math.PI * half.y * half.y * 2 * half.x;
  }

  /** Into `out` from index `n` on: the parts drawn off their rest (a door, the hood or lid swung open, a hinged or hanging panel or bumper) and the torn ones still drawn. Returns the count past the last one written. */
  displacedParts(out: THREE.Object3D[], n: number): number {
    for (const p of this.parts) if (p.object.visible && (p.detached || p.hingeT > 0 || (p.swing !== null && p.swing.theta > 0))) out[n++] = p.object;
    return n;
  }

  /** Every part's object, torn or not, in `parts` order, then the crash bars and the stand of a grille that stays on the nose: what `PoseBlend` draws between two poses while it is on the car and in view (`partOn`). */
  partObjects(): THREE.Object3D[] {
    const objects = [...this.parts.map((p) => p.object), ...this.cabin.bars];
    return this.fittingOnBody(0) === null ? objects : [...objects, this.grilleStand];
  }

  /** Object `i` of `partObjects` is still on the car (a torn one is a `freeObjects` body): a crash bar while no bumper hides it, the grille's stand while the front bumper is. */
  partOn(i: number): boolean {
    if (i < this.parts.length) return !this.parts[i]!.detached;
    const k = i - this.parts.length;
    return k < this.cabin.bars.length ? this.cabin.bars[k]!.showIf!() : !this.bumperParts[0].detached;
  }

  /** A popped hub's wheel leaves the car: a world object where its hub is, at the hub's velocity. */
  protected dropWheel(i: number, hub: MassName): void {
    const w = this.looseWheels[i]!;
    w.loose = true;
    this.group.updateMatrixWorld();
    w.object.getWorldQuaternion(_lampQ);
    this.group.remove(w.object);
    this.world.add(w.object);
    w.object.position.copy(this.deform.massWorld(hub));
    w.object.quaternion.copy(_lampQ);
    w.velocity.copy(this.deform.massVel(hub));
    // Rolls on about its axle (the car's x) at the hub's ground speed.
    _n.set(1, 0, 0).applyQuaternion(this.group.quaternion);
    w.angular.copy(_n).multiplyScalar(hypot2(w.velocity.x, w.velocity.z) / this.frame.rig.tyre.r);
    fitWheelShape(w);
  }

  /** Netplay: array sizes for a `PartNetState`; parts are `PART_SLOTS` on every style (one shared layout). */
  partNetSizes(): { parts: number; lamps: number; glass: number; wheels: number } {
    return { parts: PART_SLOTS, lamps: this.lamps.length, glass: this.glassPanes.length, wheels: this.wheels.length };
  }

  /** Netplay host: part, lamp and glass state, and each loose part's world pose. */
  readPartNetState(out: PartNetState): void {
    out.flags.fill(0, this.parts.length);
    for (let i = 0; i < this.parts.length; i++) {
      const p = this.parts[i]!;
      const s = p.swing;
      out.flags[i] = (p.detached ? 1 : 0) | (p.folding ? 2 : 0) | (s?.latched ? 4 : 0) | (p.detached && !p.object.visible && (!p.region || this.liveShells.includes(p)) ? PART_GONE : 0);
      out.hinge[i * 3] = p.hingeT;
      // Parts with no swing leave slots 1 and 2 free: they carry the host's wind wear and dent cap (`1 − hingeMax`, so 0 is "uncapped"
      // and old data reads as before), which a headless replay re-simulating from a keyframe needs to tear the same parts at the same time.
      out.hinge[i * 3 + 1] = s ? s.theta : p.fatigue;
      out.hinge[i * 3 + 2] = s ? s.mirrorFold : 1 - p.hingeMax;
    }
    let lamps = 0;
    for (let i = 0; i < this.lamps.length; i++) if (this.lamps[i]!.intact) lamps |= 1 << i;
    out.lamps = lamps;
    out.glass = this.glassBits();
    for (let i = 0; i < this.glassPanes.length; i++) out.glassAt[i] = this.glassPanes[i]!.crackAt;
    let wheels = 0;
    for (let i = 0; i < this.wheels.length; i++) {
      if (!this.looseWheels[i]!.loose) continue;
      wheels |= (this.wheels[i]!.visible ? 1 : 1 | (1 << WHEEL_GONE)) << i;
      this.wheels[i]!.position.toArray(out.wheels, i * 7);
      this.wheels[i]!.quaternion.toArray(out.wheels, i * 7 + 3);
    }
    out.wheelLoose = wheels;
    out.scrapes.set(this.scratches.list);
    out.scrapeCount = this.scratches.count;
    out.dints.set(this.hits.list);
    out.dintCount = this.hits.count;
  }

  /** A part is off the car (a torn mirror, panel or bumper): its net state rides a highlight keyframe even if the car is no wreck. */
  hasLoosePart(): boolean {
    for (let i = 0; i < this.parts.length; i++) if (this.parts[i]!.detached) return true;
    return false;
  }

  /** Whether a pane, a lamp or a part stands otherwise than as built: broken, off, bent, folded or open. A door a clip holds open is as built (`setClipDoor`). */
  partsOffRest(): boolean {
    if (this.glassBits() !== 0) return true;
    for (let i = 0; i < this.lamps.length; i++) if (!this.lamps[i]!.intact) return true;
    for (let i = 0; i < this.parts.length; i++) {
      const p = this.parts[i]!;
      if (p.detached || p.hingeT !== 0) return true;
      const swing = p.swing;
      if (swing !== null && (swing.mirrorFold !== 0 || (!swing.latched && swing.theta !== swing.clipAngle))) return true;
    }
    return false;
  }

  /** The parts' sim state as doubles (`part-state.ts`): the replay keyframe's. */
  partState(buf: Float64Array, write: boolean): void {
    partState(this, this.parts, buf, write);
  }

  /** The torn parts' and popped wheels' bodies as doubles (`part-state.ts`): the replay keyframe's. Returns the numbers used. */
  looseState(buf: Float64Array, write: boolean): number {
    return looseState(this.parts, this.looseWheels, buf, write);
  }
}
