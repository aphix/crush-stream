import type * as THREE from "three";
import { ACTIVITY, ACTIVITY_OPEN_ENDED, ACTIVITY_SECONDS, isHandInHand, isHop, isSittingOrRising } from "../ai/civilians/civilian-activity.ts";
import { STATURE_OF_AGE } from "../ai/civilians/civilian-ages.ts";
import { atTable, type CrowdPoses, sizeOf } from "../ai/civilians/crowd-poses.ts";
import { detCos, detSin } from "../kernel/physics-core.js";
import { PREFABS } from "../world/catalog.ts";
import { PREFAB } from "../world/constants.ts";
import { HOP } from "../ai/openworld-crime/hurdles.ts";
import type { Geometry } from "../world/openworld/openworld-layout.ts";
import { STOOP } from "../world/openworld/openworld-facade-solids.ts";
import type { Stoops } from "../world/openworld/openworld-stoops.ts";
import type { Placed } from "../world/placements.ts";
import { type ActivityPose, GRIP, gripSide, isAtCarDoor, poseActivity, readCarried } from "./civilian-anim.ts";
import type { PoseSmoothing } from "./civilian-anim-smoothing.ts";
import type { HeadTurns } from "./civilian-gaze.ts";
import { EYES_KEPT } from "./dummy-eyes.ts";
import type { DummyMesh } from "./ragdoll-mesh.ts";
import { ROAD_LIFT } from "./track-mesh.ts";

/** A cell's side (m): over one, half on the sidewalk and half on the road, a figure goes up the curb. */
const CELL = 0.25;
/** A cell holds its height in these (m). */
const UNIT = 0.001;
const [SLAB_ACROSS, SLAB_TOP, SLAB_ALONG] = PREFABS[PREFAB.sidewalk].size;

/**
 * How high the open world's street is drawn over the flat ground its people walk on: a table over the city, filled once from the sidewalk's slabs and the road's ribbon.
 * A figure reads the four cells about it, so it goes up a curb over a quarter of a meter and not in a jump.
 */
export class DrawnFloor {
  private readonly cells: Uint8Array;
  /**
   * The cells a slab's edge runs through, for who asks for the very spot (`top`): each a chain in `chain` from its last slab to what is drawn there under them all. A link is two numbers: a slab's place in
   * `slabs`, or at the end that height (m), and the next link (-1: this is the end).
   */
  private readonly edges = new Map<number, number>();
  private readonly chain: number[] = [];
  /** Per slab: its middle (x, z), the cosine and sine of its turn, its half sides across and along, and its top (m). */
  private readonly slabs: number[] = [];
  private readonly columns: number;
  private readonly rows: number;
  private readonly halfX: number;
  private readonly halfZ: number;

  /** `drawn` is the course's drawn scenery (`TrackArt.sceneryPlaced`), the slabs among it. */
  constructor(drawn: readonly Placed[], city: Pick<Geometry, "halfX" | "halfZ" | "streetX" | "streetZ" | "carriageway">) {
    this.halfX = city.halfX;
    this.halfZ = city.halfZ;
    this.columns = Math.ceil((2 * city.halfX) / CELL);
    this.rows = Math.ceil((2 * city.halfZ) / CELL);
    this.cells = new Uint8Array(this.columns * this.rows);
    const half = city.carriageway / 2;
    for (const x of city.streetX) this.layRoad(x - half, -city.halfZ, x + half, city.halfZ);
    for (const z of city.streetZ) this.layRoad(-city.halfX, z - half, city.halfX, z + half);
    for (const placed of drawn) if (placed.prefab === PREFAB.sidewalk) this.laySlab(placed);
  }

  /**
   * `feet[to]`, the height (m) of somebody's feet at (`xs[at]`, `zs[at]`) over the flat ground, is raised to what is drawn there: in arrays, so no number is boxed.
   * Whoever is higher (a stoop, a roof) or lower stays; going down a cellar's steps she is let go over as much of them as she was raised.
   */
  raise(xs: ArrayLike<number>, zs: ArrayLike<number>, at: number, feet: Float32Array, to: number): void {
    const column = (xs[at]! + this.halfX) / CELL - 0.5;
    const row = (zs[at]! + this.halfZ) / CELL - 0.5;
    // Off the table, or no number at all: nothing is drawn there.
    if (!(column >= 0 && row >= 0 && column < this.columns - 1 && row < this.rows - 1)) return;
    const left = Math.floor(column);
    const near = Math.floor(row);
    const right = column - left;
    const far = row - near;
    const cell = near * this.columns + left;
    const nearer = this.cells[cell]! * (1 - right) + this.cells[cell + 1]! * right;
    const farther = this.cells[cell + this.columns]! * (1 - right) + this.cells[cell + this.columns + 1]! * right;
    feet[to] = Math.max(feet[to]!, (nearer * (1 - far) + farther * far) * UNIT + 2 * Math.min(0, feet[to]!));
  }

  /** `point[to]`: how high (m) the street is drawn right at (`point[0]`, `point[2]`), a curb's step and not the way up it. In place, so no number is boxed. */
  top(point: Float64Array, to: number): void {
    const column = Math.floor((point[0]! + this.halfX) / CELL);
    const row = Math.floor((point[2]! + this.halfZ) / CELL);
    if (!(column >= 0 && row >= 0 && column < this.columns && row < this.rows)) {
      point[to] = 0;
      return;
    }
    const cell = row * this.columns + column;
    let link = this.edges.get(cell);
    if (link === undefined) {
      point[to] = this.cells[cell]! * UNIT;
      return;
    }
    const { chain, slabs } = this;
    while (chain[link + 1]! >= 0) {
      const slab = chain[link]!;
      const dx = point[0]! - slabs[slab]!;
      const dz = point[2]! - slabs[slab + 1]!;
      const cos = slabs[slab + 2]!;
      const sin = slabs[slab + 3]!;
      if (Math.abs(dx * cos - dz * sin) <= slabs[slab + 4]! && Math.abs(dx * sin + dz * cos) <= slabs[slab + 5]!) {
        point[to] = slabs[slab + 6]!;
        return;
      }
      link = chain[link + 1]!;
    }
    point[to] = chain[link]!;
  }

  private columnOf(x: number): number {
    return Math.max(0, Math.min(this.columns, Math.round((x + this.halfX) / CELL)));
  }

  private rowOf(z: number): number {
    return Math.max(0, Math.min(this.rows, Math.round((z + this.halfZ) / CELL)));
  }

  private layRoad(x0: number, z0: number, x1: number, z1: number): void {
    for (let row = this.rowOf(z0); row < this.rowOf(z1); row++) this.cells.fill(ROAD_LIFT / UNIT, row * this.columns + this.columnOf(x0), row * this.columns + this.columnOf(x1));
  }

  /** The cells whose middles `slab` covers, and those its edge runs through. */
  private laySlab(slab: Placed): void {
    const cos = detCos(slab.yaw);
    const sin = detSin(slab.yaw);
    const across = (SLAB_ACROSS * slab.sx) / 2;
    const along = (SLAB_ALONG * slab.sz) / 2;
    const reachX = Math.abs(cos) * across + Math.abs(sin) * along;
    const reachZ = Math.abs(sin) * across + Math.abs(cos) * along;
    // Half a cell, as far as it reaches along a slab turned as this one is.
    const half = (CELL / 2) * (Math.abs(cos) + Math.abs(sin));
    const index = this.slabs.push(slab.x, slab.z, cos, sin, across, along, SLAB_TOP * slab.sy) - 7;
    for (let row = this.rowOf(slab.z - reachZ - CELL / 2); row < this.rowOf(slab.z + reachZ + CELL / 2); row++) {
      for (let column = this.columnOf(slab.x - reachX - CELL / 2); column < this.columnOf(slab.x + reachX + CELL / 2); column++) {
        const dx = (column + 0.5) * CELL - this.halfX - slab.x;
        const dz = (row + 0.5) * CELL - this.halfZ - slab.z;
        const outAcross = Math.abs(dx * cos - dz * sin) - across;
        const outAlong = Math.abs(dx * sin + dz * cos) - along;
        const cell = row * this.columns + column;
        if (outAcross < half && outAlong < half && (outAcross > -half || outAlong > -half)) this.linkEdge(cell, index);
        if (outAcross <= 0 && outAlong <= 0) this.cells[cell] = (SLAB_TOP * slab.sy) / UNIT;
      }
    }
  }

  /** The edge of slab `slab` runs through `cell`; the first to do so finds there what is drawn under it. */
  private linkEdge(cell: number, slab: number): void {
    const last = this.edges.get(cell) ?? this.chain.push(this.cells[cell]! * UNIT, -1) - 2;
    this.edges.set(cell, this.chain.push(slab, last) - 2);
  }
}

/** Somebody grown up standing at the origin, facing +z, with nothing in hand. */
export const standingPose = (): ActivityPose => ({
  x: 0,
  y: 0,
  z: 0,
  yaw: 0,
  turnLeft: 0,
  stride: 0,
  speed: 0,
  size: 1,
  activity: 0,
  clock: 0,
  left: ACTIVITY_OPEN_ENDED,
  surface: 0,
  floor: 0,
  hasPartner: false,
  bearing: 0,
  variant: 0,
  marks: 0,
  nerve: 0,
  onSpur: false,
  stoops: null,
  street: 0,
  gazed: false,
  gazeYaw: 0,
  gazePitch: 0,
  gazeTorso: 0,
  held: 0,
  use: 0,
  tableAhead: 0,
  tableUp: 0,
  grip: GRIP.none,
  gripAside: 0,
  gripUp: 0,
  gripAhead: 0,
  farDoor: false,
});

const pose = standingPose();

/** What her size is taken about: x and z, and how far (0 to 1) it is up on what she sits or lies on. */
const sizedAbout = new Float64Array(3);

const WHOLE_TREAD = STOOP.tread;
/** Somebody younger (years) is drawn so much smaller about her root that it stays with the tread her feet are on. */
const EVEN_CLIMBER = 14;
const liftX = new Float32Array(1);
const liftZ = new Float32Array(1);
const liftY = new Float32Array(1);

/** A spur walker's or sitter's root stands on the tread under where she is DRAWN (`pose.x`, `pose.z`, which the smoothing lags behind her spot), not under her spot: walking down onto her seat and sliding in she stays on the tread she is over, and the hand-over between the two does not step. Off the stoop there she is at the street's height, though her own spot is already on the first tread. `evenly`: a grown-up who walks goes up evenly over the whole tread, her feet alone from step to step. */
function liftAtDrawnSpot(stoops: Stoops, evenly: boolean): void {
  liftX[0] = pose.x;
  liftZ[0] = pose.z;
  if (evenly) stoops.liftFeet(liftX, liftZ, liftY, 0, WHOLE_TREAD);
  else stoops.liftFeet(liftX, liftZ, liftY, 0);
  pose.y = liftY[0]!;
}

/** She stands no lower than the street is drawn where she is drawn, nor do her feet as she comes off a stoop. */
function standOnStreet(floor: DrawnFloor): void {
  liftX[0] = pose.x;
  liftZ[0] = pose.z;
  liftY[0] = pose.y;
  floor.raise(liftX, liftZ, 0, liftY, 0);
  pose.y = liftY[0]!;
  if (!pose.onSpur) return;
  liftY[0] = 0;
  floor.raise(liftX, liftZ, 0, liftY, 0);
  pose.street = liftY[0]!;
}

/** The hand (m, her frame) a grown-up gives a child beside her: low, a little out, and this share of the way after a child who is farther off or ahead or behind, to these most (m). */
const GIVEN = { up: 0.72, aside: 0.27, ahead: 0.08, beside: 0.62, follows: 0.5, farAside: 0.2, farAhead: 0.25 } as const;

/** Hand in hand: the child's palm goes to `palm`, the grown-up's as she is drawn this frame (null: no dummy draws her); the grown-up's hand goes out to where the child is. */
function joinHands(poses: CrowdPoses, civilian: number, palm: THREE.Vector3 | null): void {
  const sin = Math.sin(pose.yaw);
  const cos = Math.cos(pose.yaw);
  const size = sizeOf(poses, civilian);
  if (pose.activity === ACTIVITY.ledByHand) {
    if (palm === null) return;
    const dx = palm.x - pose.x;
    const dz = palm.z - pose.z;
    pose.grip = GRIP.palm;
    pose.gripAside = (dx * cos - dz * sin) / size;
    pose.gripUp = (palm.y - pose.y) / size;
    pose.gripAhead = (dx * sin + dz * cos) / size;
    return;
  }
  const child = poses.partner[civilian]!;
  const dx = poses.x[child]! - poses.x[civilian]!;
  const dz = poses.z[child]! - poses.z[civilian]!;
  const aside = dx * cos - dz * sin;
  const ahead = dx * sin + dz * cos;
  const farther = Math.max(0, Math.min(GIVEN.farAside, GIVEN.follows * (Math.abs(aside) - GIVEN.beside)));
  pose.grip = GRIP.tips;
  pose.gripAside = (gripSide(pose) === 0 ? -1 : 1) * (GIVEN.aside + farther);
  pose.gripUp = GIVEN.up;
  pose.gripAhead = GIVEN.ahead + Math.max(-GIVEN.farAhead, Math.min(GIVEN.farAhead, GIVEN.follows * ahead));
}

/**
 * Slot `slot` of `mesh` posed as civilian `civilian` of `poses` stands, walks or does her activity: on her feet at her place facing her yaw, her pose not snapping (`smoothing`), her walk drawn smoothed
 * (`PoseSmoothing.walk`), with `stoops` her feet planted on the treads when she walks a stoop's spur, and with `gaze` her head, torso and eyes turned where she looks; `palm`: whose hand a led child holds (`joinHands`). Allocates nothing.
 */
export function poseCivilian(mesh: DummyMesh, slot: number, poses: CrowdPoses, civilian: number, smoothing: PoseSmoothing, stoops: Stoops | null, gaze: HeadTurns | null = null, floor: DrawnFloor | null = null, palm: THREE.Vector3 | null = null): void {
  pose.x = poses.x[civilian]!;
  pose.y = poses.feetY[civilian]!;
  pose.z = poses.z[civilian]!;
  pose.yaw = poses.yaw[civilian]!;
  pose.stride = poses.stride[civilian]!;
  pose.speed = poses.speed[civilian]!;
  // Read here, not through `sizeOf`: a number that comes back from a call is boxed, once for each of them every frame.
  pose.size = STATURE_OF_AGE[poses.age[civilian]!]!;
  pose.onSpur = poses.onSpur[civilian] === 1;
  pose.variant = poses.look[civilian]!;
  pose.marks = poses.marks[civilian]!;
  smoothing.walk(civilian, pose);
  pose.stoops = stoops;
  pose.activity = poses.activity[civilian]!;
  if (stoops !== null && (pose.onSpur || isSittingOrRising(pose.activity))) liftAtDrawnSpot(stoops, !isSittingOrRising(pose.activity) && poses.age[civilian]! >= EVEN_CLIMBER);
  pose.street = 0;
  if (floor !== null) standOnStreet(floor);
  pose.clock = poses.activityClock[civilian]!;
  // Over a fence she is as far into her clip as she is drawn, which is behind her spot.
  if (isHop(pose.activity)) pose.clock = Math.max(0, pose.clock - Math.sqrt((poses.x[civilian]! - pose.x) ** 2 + (poses.z[civilian]! - pose.z) ** 2) / HOP.pace);
  pose.left = poses.activityLeft[civilian]!;
  pose.surface = poses.surfaceY[civilian]! - pose.y;
  pose.floor = poses.floorY[civilian]! - pose.y;
  pose.held = poses.held[civilian]!;
  pose.use = poses.use[civilian]!;
  const isAtTable = atTable(poses, civilian);
  pose.tableAhead = isAtTable ? poses.tableAhead[civilian]! : 0;
  pose.tableUp = isAtTable ? poses.tableTop[civilian]! - pose.y : 0;
  pose.farDoor = poses.farDoor[civilian] === 1;
  smoothing.refreshNerve(poses.look, civilian);
  pose.nerve = smoothing.nerve[civilian]!;
  pose.gazed = gaze !== null;
  if (gaze !== null) {
    pose.gazeYaw = gaze.headYaw[civilian]!;
    pose.gazePitch = gaze.headPitch[civilian]!;
    pose.gazeTorso = gaze.torsoTwist[civilian]!;
  }
  mesh.keepEyes(slot, pose.activity === ACTIVITY.asleep ? EYES_KEPT.asleep : EYES_KEPT.awake);
  mesh.eyes(slot, gaze === null ? 0 : gaze.eyeYaw[civilian]!, gaze === null ? 0 : gaze.eyePitch[civilian]!, gaze === null || gaze.aimless[civilian] === 1);
  const partner = poses.partner[civilian]!;
  pose.hasPartner = partner >= 0 && partner < poses.count;
  if (pose.hasPartner) {
    const dx = poses.x[partner]! - pose.x;
    const dz = poses.z[partner]! - pose.z;
    const yaw = pose.yaw;
    pose.bearing = Math.atan2(dx * Math.cos(yaw) - dz * Math.sin(yaw), dx * Math.sin(yaw) + dz * Math.cos(yaw));
  }
  pose.grip = GRIP.none;
  if (pose.hasPartner && isHandInHand(pose.activity)) joinHands(poses, civilian, palm);
  poseActivity(mesh, slot, pose, smoothing, civilian);
  // A child ends on the car's seat, not beside it: her size is taken about where the clip has brought her.
  if (isAtCarDoor(pose.activity)) readCarried(pose, sizedAbout);
  else {
    sizedAbout[0] = pose.x;
    sizedAbout[1] = pose.z;
    sizedAbout[2] = offFeet();
  }
  // One call for both: V8 inlines the one that everybody takes, and boxes the numbers of a rarer one.
  mesh.sizeAbout(slot, sizedAbout[0]!, pose.y + pose.surface * sizedAbout[2]!, sizedAbout[1]!);
}

/** 1 by the code of what she does wholly on a seat or a bed. A table: with a compare each `offFeet` is too long for V8 to inline, and boxes what it returns. */
const OFF_FEET = new Uint8Array(256);
for (const code of [ACTIVITY.sit, ACTIVITY.asleep, ACTIVITY.watch, ACTIVITY.play]) OFF_FEET[code] = 1;

/** How far from her feet to what she sits or lies on her size is taken about, 0 to 1, from the pose just filled: a child on a grown-up's chair sits on it with her feet off the floor, and does not sink or hop as she sits down and gets up. */
function offFeet(): number {
  if (OFF_FEET[pose.activity] === 1) return 1;
  if (pose.activity === ACTIVITY.sitDown) return Math.min(1, pose.clock / ACTIVITY_SECONDS.sitDown);
  return pose.activity === ACTIVITY.standUp ? Math.max(0, 1 - pose.clock / ACTIVITY_SECONDS.standUp) : 0;
}
