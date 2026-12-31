import { sinCosAt } from "../../kernel/physics-core.js";
import type { Stoops } from "../../world/openworld/openworld-stoops.ts";
import { ACTIVITY, ACTIVITY_OPEN_ENDED } from "./civilian-activity.ts";
import { DECISION_HZ, FLAG, NO_PLACE, RESIDENT_FLOAT, RESIDENT_FLOAT_STRIDE, RESIDENT_INT, RESIDENT_INT_STRIDE } from "./civilian-constants.ts";
import { STRIDE_RADIANS_PER_METRE } from "./civilian-crowd-constants.ts";
import { hasLeftStreet, legPositionAtClock, type LegPose } from "./civilian-leg.ts";
import { lookBits } from "./civilian-look-word.ts";
import type { CrowdSeparation } from "./civilian-separation.ts";
import type { CityState } from "./civilian-state.ts";
import type { CrowdPoses } from "./crowd-poses.ts";

/**
 * An animal resting at a place lies this far (m) out from its door on the pavement, every other one `REST_STAGGER` m farther out, each in the spot its own number gives it, `REST_SPREAD` m apart along the face:
 * as many spots as the cast has animals (their numbers follow one another), so all of them at one door lie clear of each other. The row is no wider than the pavement between a rowhome's bay and its stoop's far side. Tuned by feel.
 */
const REST_OUT = 0.5;
const REST_STAGGER = 0.25;
const REST_SPREAD = 0.4;
const REST_SLOTS = 6;
/** Each spot's animal is turned this much (rad) more away from the row's middle than its neighbour, so a litter does not stare one way and no two heads meet: tuned by feel. */
const REST_TURN_STEP = 0.12;
/** A cat hit by something small darts so far (m) the way it faces, is out there after `out` s, turns back at `back` and is where it was at `over`. */
const DART = { metres: 1.8, out: 0.45, back: 2.2, over: 4.2 } as const;

/** The door's yaw in, its [sin, cos] out (`sinCosAt`: no boxed argument or result; `detSin`/`detCos` calls here boxed 34 KB over 300 frames of six resting animals). */
const doorTrig = new Float64Array(2);

/** Cat `row` of `poses`, hit by something small at second `hitAt[row]`, by `now[0]` darts off from where it is drawn and comes back. */
export function dart(poses: CrowdPoses, row: number, hitAt: Float64Array, now: Float64Array): void {
  const since = now[0]! - hitAt[row]!;
  if (!(since >= 0 && since < DART.over)) return;
  const isBack = since > DART.back;
  const metres = DART.metres * (isBack ? (DART.over - since) / (DART.over - DART.back) : Math.min(1, since / DART.out));
  doorTrig[0] = poses.yaw[row]!;
  sinCosAt(doorTrig, 0);
  poses.x[row] = poses.x[row]! + doorTrig[0]! * metres;
  poses.z[row] = poses.z[row]! + doorTrig[1]! * metres;
  poses.stride[row] = poses.stride[row]! + metres * STRIDE_RADIANS_PER_METRE;
  // Up on its feet, not lying as it did.
  poses.activityClock[row] = 0;
  if (poses.speed[row] !== 0) return;
  if (isBack) poses.yaw[row] = poses.yaw[row]! + Math.PI;
  poses.speed[row] = isBack ? DART.metres / (DART.over - DART.back) : since < DART.out ? DART.metres / DART.out : 0;
}

/**
 * Animal `resident` at the crowd time in `leg.clock`, written into `poses` and the separation's brain spot: walking its leg, or resting out at its place's door (`activityClock`: the seconds it has rested, which the drawing
 * sits or lies it by). Nothing is written, so it stays unshown, while it is hurt, held, hidden or at a place beyond the walls. A pure function of the rows and the time.
 * `onSpur` is 1 where the animal is on a stoop's door spur, or resting at a door (a rowhome's stoop stands there): the walkers `liftWalkers` lifts onto its treads, as it lifts people. Returns whether it walks a lane that is not such a spur, where `Stoops.keepOut` keeps it off the steps' foot.
 */
export function placeAnimal(state: CityState, resident: number, leg: LegPose, poses: CrowdPoses, separation: CrowdSeparation, stoops: Stoops | null): boolean {
  const { ints } = state;
  const seconds = leg.clock;
  let laneWalking = false;
  const base = resident * RESIDENT_INT_STRIDE;
  const tick = seconds * DECISION_HZ;
  if (ints[base + RESIDENT_INT.alive] === 0 || (ints[base + RESIDENT_INT.flags]! & (FLAG.hurt | FLAG.custody)) !== 0) return false;
  if (tick >= state.hiddenFromTick[resident]! && tick < state.hiddenUntilTick[resident]! && hasLeftStreet(state, resident, seconds)) return false;
  const departTick = ints[base + RESIDENT_INT.departTick]!;
  const arriveTick = ints[base + RESIDENT_INT.arriveTick]!;
  const leaving = ints[base + RESIDENT_INT.pathCount]! > 0;
  if (leaving && tick >= departTick && tick < arriveTick) {
    if (!legPositionAtClock(state, resident, leg)) return false;
    poses.onSpur[resident] = stoops !== null && stoops.leadsToDoor(leg.from, leg.to) ? 1 : 0;
    laneWalking = poses.onSpur[resident] === 0;
    poses.yaw[resident] = leg.yaw;
    poses.speed[resident] = Math.abs(leg.speed);
    poses.stride[resident] = state.floats[resident * RESIDENT_FLOAT_STRIDE + RESIDENT_FLOAT.speed]! * (seconds - departTick / DECISION_HZ) * STRIDE_RADIANS_PER_METRE;
    poses.activityClock[resident] = 0;
    separation.fixed[resident] = 0;
    separation.brainX[resident] = leg.x;
    separation.brainZ[resident] = leg.z;
    separation.velocityX[resident] = leg.dirX * leg.speed;
    separation.velocityZ[resident] = leg.dirZ * leg.speed;
  } else {
    const at = leaving && tick < departTick ? ints[base + RESIDENT_INT.fromPlace]! : ints[base + RESIDENT_INT.place]!;
    const place = at === NO_PLACE ? undefined : state.map.places[at];
    if (place === undefined || place.doorNode < 0) return false;
    doorTrig[0] = place.yaw;
    sinCosAt(doorTrig, 0);
    const normalX = doorTrig[1]!;
    const normalZ = -doorTrig[0]!;
    const spot = resident % REST_SLOTS;
    const fromMiddle = spot - (REST_SLOTS - 1) / 2;
    const lateral = fromMiddle * REST_SPREAD;
    const out = REST_OUT + (spot % 2) * REST_STAGGER;
    // Facing out along the door's normal (cos yaw, -sin yaw) is the place's yaw turned a quarter.
    poses.onSpur[resident] = 1;
    poses.yaw[resident] = place.yaw + Math.PI / 2 + fromMiddle * REST_TURN_STEP;
    poses.speed[resident] = 0;
    poses.stride[resident] = 0;
    poses.activityClock[resident] = tick >= arriveTick ? seconds - arriveTick / DECISION_HZ : 0;
    separation.fixed[resident] = 1;
    separation.brainX[resident] = place.doorX + normalX * out + normalZ * lateral;
    separation.brainZ[resident] = place.doorZ + normalZ * out - normalX * lateral;
    separation.velocityX[resident] = 0;
    separation.velocityZ[resident] = 0;
  }
  poses.shown[resident] = 1;
  separation.present[resident] = 1;
  poses.look[resident] = lookBits(state.seed, ints, base);
  poses.activity[resident] = ACTIVITY.none;
  poses.activityLeft[resident] = ACTIVITY_OPEN_ENDED;
  poses.partner[resident] = -1;
  poses.feetY[resident] = 0;
  poses.surfaceY[resident] = 0;
  return laneWalking;
}
