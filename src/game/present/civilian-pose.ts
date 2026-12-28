import { ACTIVITY, ACTIVITY_OPEN_ENDED, ACTIVITY_SECONDS, isSittingOrRising } from "../ai/civilians/civilian-activity.ts";
import { atTable, type CrowdPoses } from "../ai/civilians/crowd-poses.ts";
import type { Stoops } from "../world/openworld/openworld-stoops.ts";
import { type ActivityPose, isAtCarDoor, poseActivity, readCarried } from "./civilian-anim.ts";
import type { PoseSmoothing } from "./civilian-anim-smoothing.ts";
import type { CrowdGaze } from "./civilian-gaze.ts";
import type { DummyMesh } from "./ragdoll-mesh.ts";

const pose: ActivityPose = {
  x: 0,
  y: 0,
  z: 0,
  yaw: 0,
  turnLeft: 0,
  stride: 0,
  speed: 0,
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
  gazed: false,
  gazeYaw: 0,
  gazePitch: 0,
  gazeTorso: 0,
  held: 0,
  use: 0,
  tableAhead: 0,
  tableUp: 0,
  farDoor: false,
};

/** What her size is taken about: x and z, and how far (0 to 1) it is up on what she sits or lies on. */
const sizedAbout = new Float64Array(3);

const liftX = new Float32Array(1);
const liftZ = new Float32Array(1);
const liftY = new Float32Array(1);

/** A spur walker's or sitter's root stands on the tread under where she is DRAWN (`pose.x`, `pose.z`, which the smoothing lags behind her spot), not under her spot: walking down onto her seat and sliding in she stays on the tread she is over, and the hand-over between the two does not step. Off the stoop there she is at the street's height, though her own spot is already on the first tread. */
function liftAtDrawnSpot(stoops: Stoops): void {
  liftX[0] = pose.x;
  liftZ[0] = pose.z;
  stoops.liftFeet(liftX, liftZ, liftY, 0);
  pose.y = liftY[0]!;
}

/**
 * Slot `slot` of `mesh` posed as civilian `civilian` of `poses` stands, walks or does her activity: on her feet at her place facing her yaw, her pose not snapping (`smoothing`), her walk drawn smoothed
 * (`PoseSmoothing.walk`), with `stoops` her feet planted on the treads when she walks a stoop's spur, and with `gaze` her head, torso and eyes turned where she looks. Allocates nothing.
 */
export function poseCivilian(mesh: DummyMesh, slot: number, poses: CrowdPoses, civilian: number, smoothing: PoseSmoothing, stoops: Stoops | null, gaze: CrowdGaze | null = null): void {
  pose.x = poses.x[civilian]!;
  pose.y = poses.feetY[civilian]!;
  pose.z = poses.z[civilian]!;
  pose.yaw = poses.yaw[civilian]!;
  pose.stride = poses.stride[civilian]!;
  pose.speed = poses.speed[civilian]!;
  pose.onSpur = poses.onSpur[civilian] === 1;
  pose.variant = poses.look[civilian]!;
  pose.marks = poses.marks[civilian]!;
  smoothing.walk(civilian, pose);
  pose.stoops = stoops;
  pose.activity = poses.activity[civilian]!;
  if (stoops !== null && (pose.onSpur || isSittingOrRising(pose.activity))) liftAtDrawnSpot(stoops);
  pose.clock = poses.activityClock[civilian]!;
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
  mesh.eyes(slot, gaze === null ? 0 : gaze.eyeYaw[civilian]!, gaze === null ? 0 : gaze.eyePitch[civilian]!);
  const partner = poses.partner[civilian]!;
  pose.hasPartner = partner >= 0 && partner < poses.count;
  if (pose.hasPartner) {
    const dx = poses.x[partner]! - pose.x;
    const dz = poses.z[partner]! - pose.z;
    const yaw = pose.yaw;
    pose.bearing = Math.atan2(dx * Math.cos(yaw) - dz * Math.sin(yaw), dx * Math.sin(yaw) + dz * Math.cos(yaw));
  }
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

/** How far from her feet to what she sits or lies on her size is taken about, 0 to 1, from the pose just filled: a child on a grown-up's chair sits on it with her feet off the floor, and does not sink or hop as she sits down and gets up. */
function offFeet(): number {
  if (pose.activity === ACTIVITY.sit || pose.activity === ACTIVITY.asleep) return 1;
  if (pose.activity === ACTIVITY.sitDown) return Math.min(1, pose.clock / ACTIVITY_SECONDS.sitDown);
  return pose.activity === ACTIVITY.standUp ? Math.max(0, 1 - pose.clock / ACTIVITY_SECONDS.standUp) : 0;
}
