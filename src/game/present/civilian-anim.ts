import * as THREE from "three";
import { ACTIVITY, ACTIVITY_SECONDS, type ActivityName, isHandInHand, isHop, isSittingOrRising } from "../ai/civilians/civilian-activity.ts";
import { CAR_DOOR, carDoorOpennessOf, type DoorPoint, HELD_DOORS, type HeldDoor } from "../ai/civilians/civilian-car-door.ts";
import { ARM, armChannel, CHANNEL, CHANNELS, EXPRESSIVE, LEG, legChannel, LOWER_BODY, MIRROR_CHANNEL, MIRROR_SIGN, sideSign } from "./civilian-anim-channels.ts";
import { CLIPS, EAR } from "./civilian-anim-clips.ts";
import type { TrackSpec } from "./civilian-anim-tracks.ts";
import { addManners, MANNER, manner, packManners, readManner } from "./civilian-anim-manner.ts";
import { HEEL_BEHIND, NEGLIGIBLE_WEIGHT, readFootRise, solve, SOLVE_BEND, SOLVE_DOWN, SOLVE_FORWARD, SOLVE_LINE, SOLVE_LOWER, SOLVE_OFFSET, SOLVE_UPPER, solveLeg, solveTwoBone, TOE_AHEAD } from "./civilian-anim-limbs.ts";
import type { PoseSmoothing } from "./civilian-anim-smoothing.ts";
import { fillWalk, STRIDE_LEVEL, strideQuery } from "./civilian-anim-walk.ts";
import { FOREARM_LENGTH, HIP_X, HIP_Y, renderRig, setTorsoRotation, SHIN_LENGTH, SHOULDER_X, SIP, SIP_LOW, SIP_SHORT, THIGH_LENGTH, UPPER_ARM_LENGTH, type PoseSink } from "./civilian-anim-rig.ts";
import { DRIVER_SIDE } from "../vehicle/constants.ts";
import { type Carry, HELD, heldItem, isTasted, isWeapon, PALM_UP } from "../world/openworld/held-items.ts";
import { STOOP } from "../world/openworld/openworld-facade-solids.ts";
import type { Stoops } from "../world/openworld/openworld-stoops.ts";
import { POSE_ARM_OUT, POSE_FOOT_FOLLOW } from "./civilian-art-constants.ts";
import { HEAD_YAW_LIMIT, PITCH_LIMIT, TORSO_YAW_LIMIT } from "./civilian-gaze-constants.ts";
import { FOOT_RISE, FOOT_TURN, LEVEL_THIGHS, readSeat, SEAT_DEPTH, SEAT_PITCH, SEAT_REAR, SEAT_SWING, seatQuery } from "./dummy-seat.ts";
import { overTable, raisedAt } from "./hand-grips.ts";
import { ANKLE_Y, JOINTS, PARTS, SHOULDER_Y } from "./ragdoll-body.ts";

/** One civilian's drawing state: where she stands, her walk, and the activity (`ACTIVITY`) she is in. */
/** What the hand toward her partner does of `ActivityPose.gripAside` and the rest: nothing is known of it, its fingertips go there, or its palm does. */
export const GRIP = { none: 0, tips: 1, palm: 2 } as const;
type Grip = (typeof GRIP)[keyof typeof GRIP];

export type ActivityPose = {
  x: number;
  y: number;
  z: number;
  yaw: number;
  /** How far (rad) she has still to turn from `yaw` to face the way she is headed (`PoseSmoothing.walk`): her drawn facing lags it. */
  turnLeft: number;
  /** Walk phase (rad) and speed (m/s): she strides while it is above 0. */
  stride: number;
  speed: number;
  /** How big she is to a grown-up (`STATURE_OF_AGE`): she is posed at his size and drawn at hers, so her strides cover as much less ground. */
  size: number;
  activity: number;
  /** Seconds since the activity began, and until it ends. */
  clock: number;
  left: number;
  /** Height of the seat top, or the counter top, over her feet (m). */
  surface: number;
  /** Height of her soles on the cabin's floor over her feet's ground (m), getting into or out of a car. */
  floor: number;
  /** Where her partner stands, in her frame: radians from straight ahead, positive toward her +x. */
  hasPartner: boolean;
  bearing: number;
  /** The civilian's look word: her handedness, where in a loop her fidgets start, her pace and her amplitude. */
  variant: number;
  /** What shows on her (`civilian-marks.ts`): her age, build, spirits and drink shape how she stands and walks (`readManner`). */
  marks: number;
  /** How jumpy she is (`TRAIT.neuroticism` of her look word, 0..1): the flinch's size and pace. */
  nerve: number;
  /** She walks a stoop's door spur, and the stoops that tell the height of the tread under a foot: her feet stand on the treads (`plantOnTreads`). */
  onSpur: boolean;
  stoops: Stoops | null;
  /** How high the sidewalk or the road is drawn under her (m, `DrawnFloor`): past the bottom tread her feet are on it. */
  street: number;
  /** Her gaze (`CrowdGaze`) turns her head, its pitch (down positive) and her torso by these (rad) in place of the clip's turn toward her partner; false: the clip's turn. */
  gazed: boolean;
  gazeYaw: number;
  gazePitch: number;
  gazeTorso: number;
  /** What is in the +x hand (`HELD`), which keeps a clip's main limbs on the other side, and how far through a use of it she is: 0 to 1 through a sip or a bite, 1 to 2 through a throw. */
  held: number;
  use: number;
  /** The table before her chair: how far ahead of her its things stand (m; 0: there is none), and its top over her feet. What she holds rests on it between sips and bites. */
  tableAhead: number;
  tableUp: number;
  /** Where the hand toward whoever she walks hand in hand with goes (m, her frame: toward her +x, up, ahead), and with what of it. */
  grip: Grip;
  gripAside: number;
  gripUp: number;
  gripAhead: number;
  /** She gets into or out of a car by the door across from the driver's: its clips are mirrored. */
  farDoor: boolean;
};

const ACTIVITY_NAMES = Object.keys(ACTIVITY) as ActivityName[];
const ACTIVITY_CODES = ACTIVITY_NAMES.length;
/** Which side a clip's main limbs take: the civilian's dominant one, the partner's, her right (-x) always, the hand that holds things while something is in it, or that hand (+x) always. */
const CLIP_SIDE = { handed: 0, partner: 1, right: 2, held: 3, left: 4 } as const;
/** When a track is there at all. */
const TRACK_WHEN = { always: 0, partner: 1, seated: 2, floor: 3, steps: 4 } as const;
/** The mirroring that puts a clip's main limbs on her -x side (her right), and on the side of the hand that holds things. */
const MAIN_ON_MINUS_X = 0;
const MAIN_ON_PLUS_X = 1;
const TIME_TOLERANCE = 1e-9;

/** Fails at load on a track that would misbehave: keys out of order, a loop that does not close, a clip's keys past its length. */
function validateTrack(name: ActivityName, spec: TrackSpec): void {
  const where = `${name} clip, channel ${spec.channel}`;
  const { keys, period } = spec;
  if (keys.length === 0) throw new Error(`${where}: no keys`);
  for (let at = 1; at < keys.length; at++) if (keys[at]![0] <= keys[at - 1]![0]) throw new Error(`${where}: key times must rise`);
  const last = keys[keys.length - 1]!;
  if (period !== undefined) {
    if (last[0] !== period || Math.abs(last[1] - keys[0]![1]) > TIME_TOLERANCE) throw new Error(`${where}: a loop's last key must be at its period and equal its first value`);
    return;
  }
  const seconds = ACTIVITY_SECONDS[name];
  if (seconds === 0 && keys.length > 1) throw new Error(`${where}: a looping activity's track must loop or hold one value`);
  if (seconds > 0 && last[0] > seconds + TIME_TOLERANCE) throw new Error(`${where}: key at ${last[0]} s past the clip's ${seconds} s`);
}

/** Every clip's tracks and keys in flat typed arrays, so a frame reads them without a lookup or an allocation. */
function packClips() {
  let trackTotal = 0;
  let keyTotal = 0;
  for (const name of ACTIVITY_NAMES) {
    const clip = CLIPS[name];
    if (clip === undefined) continue;
    trackTotal += clip.tracks.length;
    for (const spec of clip.tracks) keyTotal += spec.keys.length;
  }
  const packed = {
    clipFirstTrack: new Int32Array(ACTIVITY_CODES),
    clipTrackCount: new Int32Array(ACTIVITY_CODES),
    clipBlendIn: new Float64Array(ACTIVITY_CODES),
    clipBlendOut: new Float64Array(ACTIVITY_CODES),
    clipSeconds: new Float64Array(ACTIVITY_CODES),
    clipSide: new Uint8Array(ACTIVITY_CODES),
    clipStands: new Uint8Array(ACTIVITY_CODES),
    clipBeat: new Float64Array(ACTIVITY_CODES),
    trackChannel: new Int32Array(trackTotal),
    trackPeriod: new Float64Array(trackTotal),
    trackAboveSurface: new Uint8Array(trackTotal),
    trackOfFloor: new Uint8Array(trackTotal),
    trackOnTop: new Uint8Array(trackTotal),
    trackWhen: new Uint8Array(trackTotal),
    trackKeyStart: new Int32Array(trackTotal),
    trackKeyCount: new Int32Array(trackTotal),
    keyTime: new Float64Array(keyTotal),
    keyValue: new Float64Array(keyTotal),
  };
  let nextTrack = 0;
  let nextKey = 0;
  for (const name of ACTIVITY_NAMES) {
    const clip = CLIPS[name];
    if (clip === undefined) continue;
    const code = ACTIVITY[name];
    packed.clipFirstTrack[code] = nextTrack;
    packed.clipTrackCount[code] = clip.tracks.length;
    packed.clipBlendIn[code] = clip.blendIn;
    packed.clipBlendOut[code] = clip.blendOut;
    packed.clipSeconds[code] = ACTIVITY_SECONDS[name];
    packed.clipSide[code] = clip.side === undefined ? CLIP_SIDE.handed : CLIP_SIDE[clip.side];
    packed.clipStands[code] = clip.stands === true ? 1 : 0;
    packed.clipBeat[code] = clip.beat ?? 0;
    for (const spec of clip.tracks) {
      validateTrack(name, spec);
      packed.trackChannel[nextTrack] = spec.channel;
      packed.trackPeriod[nextTrack] = spec.period ?? 0;
      packed.trackAboveSurface[nextTrack] = spec.aboveSurface === true ? 1 : 0;
      packed.trackOfFloor[nextTrack] = spec.ofFloor === true ? 1 : 0;
      packed.trackOnTop[nextTrack] = spec.onTop === true ? 1 : 0;
      packed.trackWhen[nextTrack] = spec.when === undefined ? TRACK_WHEN.always : TRACK_WHEN[spec.when];
      packed.trackKeyStart[nextTrack] = nextKey;
      packed.trackKeyCount[nextTrack] = spec.keys.length;
      for (const [time, value] of spec.keys) {
        packed.keyTime[nextKey] = time;
        packed.keyValue[nextKey++] = value;
      }
      nextTrack++;
    }
  }
  return packed;
}

const PACKED = packClips();
const { clipFirstTrack: CLIP_FIRST_TRACK, clipTrackCount: CLIP_TRACK_COUNT, clipBlendIn: CLIP_BLEND_IN, clipBlendOut: CLIP_BLEND_OUT, clipSeconds: CLIP_SECONDS, clipSide: CLIP_SIDES, clipStands: CLIP_STANDS, clipBeat: CLIP_BEAT } = PACKED;
const { trackChannel: TRACK_CHANNEL, trackPeriod: TRACK_PERIOD, trackAboveSurface: TRACK_ABOVE_SURFACE, trackOfFloor: TRACK_OF_FLOOR, trackOnTop: TRACK_ON_TOP, trackWhen: TRACK_WHENS, trackKeyStart: TRACK_KEY_START, trackKeyCount: TRACK_KEY_COUNT, keyTime: KEY_TIME, keyValue: KEY_VALUE } = PACKED;

/** Where a hand's target sits until a clip names one: at the hip, so a hand's weight rising from 0 starts from a rest. */
const REST_HAND_Z = 0.1;
const REST_HAND_Y = 0.9;
/** A hand's target is this far (m) from the middle line, on its own side, until a clip names another. */
const HAND_TARGET_X = 0.1;
/** Fidgets (a loop's tracks) grow from their rest value over this long (s), so a loop starts on the pose it follows. */
const FIDGET_RAMP_SECONDS = 1.5;
/** Loops start at most this far (s) in, by civilian, so a bar of sitters does not glance together. */
const LOOP_OFFSET_SECONDS = 60;
const LOOP_OFFSET_STEPS = 1023;
const LOOP_OFFSET_SHIFT = 1;
const HANDEDNESS_BIT = 1;
/** A partner this close to straight ahead (rad) does not say which side a clip's main limbs are on. */
const BEARING_DEAD_ZONE = 0.05;
/** The head turns at most this far (rad) toward a partner. */
const LOOK_LIMIT = 1.1;
/** A hand's target this close (m) to straight over its shoulder leaves the arm's sweep where it was: the angle there flips with a hair's move. */
const SWEEP_HELD_RADIUS = 0.08;
/** Seated, her thigh's underside rests on the seat: the hip joint sits one thigh half-thickness over its top. */
const THIGH_HALF_THICKNESS = CAR_DOOR.hipOverSeat;
/** The lowest the hips go (m) on a very low seat. */
const LOWEST_SEATED_HIP_Y = 0.25;

/** Her look word gives her a pace (the clip's clock runs this much faster or slower) and an amplitude (how far she moves from her walk), a tenth and an eighth either way. */
const PACE_SPREAD = 0.1;
const AMPLITUDE_SPREAD = 0.125;
/** The old do everything this much slower. */
const OLD_PACE = 0.25;
/** The least somebody reels who is said to, and what being quite drunk adds. */
const REELING = { faint: 0.4, full: 1.1 } as const;
/** A flinch is quicker and bigger the jumpier the person (`TRAIT.neuroticism`): the pace and the amplitude of the calmest and the jumpiest. */
const RECOIL_PACE = { calm: 0.85, jumpy: 1.25 } as const;
const RECOIL_AMPLITUDE = { calm: 0.7, jumpy: 1.3 } as const;

/** The numbers the functions below hand each other in slots, as `solve` does: a car door's openness and the reach's weight, the pace and the amplitude of the person, her seat, her clip's clock. */
const scratch = new Float64Array(13);
/** The highest tread (m) under a foot (`readTread`). */
const TREAD = 0;
const REACH_OPENNESS = 1;
const REACH_WEIGHT = 2;
const PACE = 3;
const AMPLITUDE = 4;
const SEATED_DEPTH = 5;
const RISER_SHIFT = 6;
/** 1 while her seat is a stoop tread whose table the hips follow: her root stands on the tread, so no floor under the hips is added to it. */
const ON_STOOP_SEAT = 7;
const SEATED_HIP = 8;
/** How much shorter (m) than the rig's each arm is that reaches with what its hand holds: a thing goes where it goes whoever holds it. */
const handShort = new Float64Array(2);
const CLOCK = 12;
/** How far (0 to 1) she is walking up a stoop's steps (`readClimb`). */
const CLIMB = 9;
/** How much (0 to 1) of her own bearing shows: all of it as she stands, walks or does what leaves her standing (`ClipSpec.stands`). */
const BEARING = 10;
/** 1 while she sits down, sits or gets up on a stoop's steps, whatever draws her. */
const ON_STEPS = 11;
/** Added to a pace (m/s) over which a standing clip has none of her legs: `SETTLE_UNDER`'s, where her stride settles. */
const STANDS_UNDER = 0.3;

/** How each manner bears itself, standing or walking: a lean of the back forward, the head down, the arms out from the sides, forward (negative) and bent (rad). */
const BEARINGS = ["bowed", "headDown", "armOut", "armSwing", "elbow"] as const;
const LEAN = 0;
const HEAD_DOWN = 1;
const ARM_OUT = 2;
const ARM_FORWARD = 3;
const ELBOW_BENT = 4;
const MANNER_BEARINGS = packManners(
  {
    old: { bowed: 0.27, headDown: -0.06, armSwing: -0.16, elbow: -0.42 },
    child: { bowed: -0.02, headDown: -0.06 },
    heavy: { bowed: -0.05, headDown: 0.03, armOut: 0.16 },
    strong: { bowed: -0.02, armOut: 0.1, elbow: -0.1 },
    drunk: { bowed: 0.07, headDown: 0.14, armOut: 0.1 },
    low: { bowed: 0.09, headDown: 0.22, armSwing: -0.05 },
    high: { bowed: -0.03, headDown: -0.07 },
  },
  BEARINGS,
);
const ownBearing = new Float64Array(BEARINGS.length);

const channels = new Float64Array(CHANNELS);
const torsoInverse = new THREE.Quaternion();
const target = new THREE.Vector3();

/** She walks above this pace (m/s): under it she stands. */
export const WALKING_ABOVE = 0.05;

/** Standing in every channel, and walking at `pose.stride` when she moves (`pose.speed` above `WALKING_ABOVE`). */
function fillBase(pose: ActivityPose, sink: PoseSink, slot: number): void {
  channels.fill(0);
  for (let side = 0; side < 2; side++) {
    const arm = armChannel(side, 0);
    channels[arm + ARM.out] = sideSign(side) * POSE_ARM_OUT;
    channels[arm + ARM.handZ] = REST_HAND_Z;
    channels[arm + ARM.handY] = REST_HAND_Y;
    channels[arm + ARM.handOut] = HAND_TARGET_X;
  }
  if (pose.speed > WALKING_ABOVE) fillWalk(pose, channels, sink, slot);
}

/** Which of the two mirrorings (0: main limbs on -x, 1: on +x) a clip runs in: her right for a right-sided clip, clear of what she holds or moving it, toward a partner it reacts to, else her handedness. */
function mirrorIndexOf(pose: ActivityPose, side: number): number {
  if (pose.farDoor && isAtCarDoor(pose.activity)) return MAIN_ON_PLUS_X;
  if (side === CLIP_SIDE.left || (pose.held !== HELD.none && side === CLIP_SIDE.held)) return MAIN_ON_PLUS_X;
  if (side === CLIP_SIDE.right || pose.held !== HELD.none) return MAIN_ON_MINUS_X;
  if (side === CLIP_SIDE.partner && pose.hasPartner && Math.abs(pose.bearing) > BEARING_DEAD_ZONE) return pose.bearing > 0 ? 1 : 0;
  return (pose.variant & HANDEDNESS_BIT) === 0 ? 1 : 0;
}

/** Getting into or out of a car: its roof and door post leave everyone the same way, and its door swings on the clip's own clock, so she has no amplitude, no pace and no gaze of her own. */
export const isAtCarDoor = (activity: number): boolean => activity === ACTIVITY.carIn || activity === ACTIVITY.carOut || activity === ACTIVITY.carInLed || activity === ACTIVITY.carOutLed;

/** Of the figure `poseActivity` has just posed as `pose`: where its clip has carried it from its place (x, z), and how far onto a seat it is (0 to 1), into `out`. */
export function readCarried(pose: ActivityPose, out: Float64Array): void {
  const side = channels[CHANNEL.shiftSide]!;
  const forward = channels[CHANNEL.shiftForward]!;
  const sin = Math.sin(pose.yaw);
  const cos = Math.cos(pose.yaw);
  out[0] = pose.x + side * cos + forward * sin;
  out[1] = pose.z - side * sin + forward * cos;
  out[2] = channels[CHANNEL.seat]!;
}

/** `scratch` holds the pace and the amplitude her look word gives her for activity `code`: the flinch by how jumpy she is. */
function fillPersonal(code: number, pose: ActivityPose): void {
  if (code === ACTIVITY.recoil) {
    scratch[PACE] = RECOIL_PACE.calm + (RECOIL_PACE.jumpy - RECOIL_PACE.calm) * pose.nerve;
    scratch[AMPLITUDE] = RECOIL_AMPLITUDE.calm + (RECOIL_AMPLITUDE.jumpy - RECOIL_AMPLITUDE.calm) * pose.nerve;
    return;
  }
  const own = isAtCarDoor(code) || isHop(code) ? 0 : 1;
  // A clip of a set length keeps its clock for the old too: its owner ends it on time. The beat is everybody's.
  scratch[PACE] = CLIP_BEAT[code]! > 0 ? 1 : 1 + own * PACE_SPREAD * manner[MANNER.brisk]! - (CLIP_SECONDS[code] === 0 ? OLD_PACE * manner[MANNER.old]! : 0);
  // A sleeper's turned as far back as her bed lets her.
  scratch[AMPLITUDE] = code === ACTIVITY.asleep ? 1 : 1 + own * AMPLITUDE_SPREAD * manner[MANNER.ample]!;
  if (code === ACTIVITY.stagger) scratch[AMPLITUDE] = REELING.faint + (REELING.full - REELING.faint) * manner[MANNER.drunk]!;
}

/**
 * Clip `code`'s tracks at the pose's clock (at her pace), its main limbs on side `mirrorIndex`, each channel moved by the clip's weight (it eases in from the walk and out over its last seconds; more or less by her amplitude, on the channels
 * that are hers to exaggerate) of the way from the walk to the track's value. Keys are eased between; a loop repeats and grows from its rest value.
 */
function applyClip(code: number, pose: ActivityPose, mirrorIndex: number): void {
  const first = CLIP_FIRST_TRACK[code]!;
  const end = first + CLIP_TRACK_COUNT[code]!;
  fillPersonal(code, pose);
  const clock = pose.clock * scratch[PACE]!;
  const amplitude = scratch[AMPLITUDE]!;
  const scalesAll = code === ACTIVITY.recoil || code === ACTIVITY.stagger;
  const blendIn = CLIP_BLEND_IN[code]!;
  const blendOut = CLIP_BLEND_OUT[code]!;
  const seconds = CLIP_SECONDS[code]!;
  const rising = blendIn > 0 ? Math.min(1, Math.max(0, pose.clock / blendIn)) : 1;
  const remaining = seconds > 0 ? Math.min(pose.left, seconds - pose.clock) : pose.left;
  const falling = blendOut > 0 ? Math.min(1, Math.max(0, remaining / blendOut)) : 1;
  const weight = rising * rising * (3 - 2 * rising) * (falling * falling * (3 - 2 * falling));
  const growing = Math.min(1, Math.max(0, pose.clock / FIDGET_RAMP_SECONDS));
  const fidgetRamp = growing * growing * (3 - 2 * growing);
  const beat = CLIP_BEAT[code]!;
  const spread = (((pose.variant >>> LOOP_OFFSET_SHIFT) & LOOP_OFFSET_STEPS) / LOOP_OFFSET_STEPS) * LOOP_OFFSET_SECONDS;
  const loopOffset = beat > 0 ? Math.floor(spread / beat) * beat : spread;
  const stands = CLIP_STANDS[code] === 1;
  const still = stands ? Math.max(0, 1 - pose.speed / STANDS_UNDER) : 1;
  if (!stands) scratch[BEARING] = 1 - weight;
  const mirrorAt = mirrorIndex * CHANNELS;
  for (let track = first; track < end; track++) {
    const when = TRACK_WHENS[track]!;
    if ((when === TRACK_WHEN.partner && !pose.hasPartner) || (when === TRACK_WHEN.seated && pose.surface <= 0) || when === (scratch[ON_STEPS] === 1 ? TRACK_WHEN.floor : TRACK_WHEN.steps)) continue;
    const period = TRACK_PERIOD[track]!;
    const from = TRACK_KEY_START[track]!;
    const last = from + TRACK_KEY_COUNT[track]! - 1;
    const looped = clock + loopOffset;
    const time = period > 0 ? looped - Math.floor(looped / period) * period : clock;
    let value = KEY_VALUE[last]!;
    if (time <= KEY_TIME[from]!) value = KEY_VALUE[from]!;
    else if (time < KEY_TIME[last]!) {
      let key = from;
      while (KEY_TIME[key + 1]! <= time) key++;
      const progress = (time - KEY_TIME[key]!) / (KEY_TIME[key + 1]! - KEY_TIME[key]!);
      value = KEY_VALUE[key]! + (KEY_VALUE[key + 1]! - KEY_VALUE[key]!) * progress * progress * (3 - 2 * progress);
    }
    if (period > 0) value = KEY_VALUE[from]! + (value - KEY_VALUE[from]!) * fidgetRamp;
    if (TRACK_ABOVE_SURFACE[track] === 1) value += pose.surface;
    if (TRACK_OF_FLOOR[track] === 1) value *= pose.floor;
    const slot = mirrorAt + TRACK_CHANNEL[track]!;
    const channel = MIRROR_CHANNEL[slot]!;
    const share = EXPRESSIVE[channel] === 1 ? weight * amplitude : scalesAll ? Math.min(1, weight * amplitude) : weight;
    const strength = when === TRACK_WHEN.seated ? 1 : LOWER_BODY[channel] === 1 ? share * still : share;
    channels[channel] = channels[channel]! + strength * (MIRROR_SIGN[slot]! * value - (1 - TRACK_ON_TOP[track]!) * channels[channel]!);
  }
}

/** Her own bearing on top of her walk, her stand or a clip that leaves her standing. */
function bearHerself(): void {
  const share = scratch[BEARING]!;
  if (share <= NEGLIGIBLE_WEIGHT) return;
  ownBearing.fill(0);
  addManners(MANNER_BEARINGS, ownBearing);
  channels[CHANNEL.torsoPitch] = channels[CHANNEL.torsoPitch]! + share * ownBearing[LEAN]!;
  channels[CHANNEL.headPitch] = channels[CHANNEL.headPitch]! + share * (ownBearing[HEAD_DOWN]! - Math.max(0, ownBearing[LEAN]!));
  for (let side = 0; side < 2; side++) {
    const arm = armChannel(side, 0);
    channels[arm + ARM.out] = channels[arm + ARM.out]! + sideSign(side) * share * ownBearing[ARM_OUT]!;
    channels[arm + ARM.swing] = channels[arm + ARM.swing]! + share * ownBearing[ARM_FORWARD]!;
    channels[arm + ARM.elbow] = channels[arm + ARM.elbow]! + share * ownBearing[ELBOW_BENT]!;
  }
}

/** Whether she sits on a stoop's tread: her seat is the step itself, not a chair or bench the stoops know nothing of. */
function onStoopTread(pose: ActivityPose): boolean {
  if (pose.stoops === null) return false;
  footX[ANKLE_AT] = pose.x;
  footZ[ANKLE_AT] = pose.z;
  pose.stoops.liftFeet(footX, footZ, footY, ANKLE_AT);
  return footY[ANKLE_AT] !== 0;
}

/** The tread under (`footX[ANKLE_AT]`, `footZ[ANKLE_AT]`) with no ease: a sitter's step is the whole tread. */
const NO_EASE = 1e-3;
/** How far back (m) a sitter's seat is searched for the next riser, and how finely. */
const RISER_SEARCH_M = 0.4;
const RISER_SEARCH_ITERATIONS = 8;
/** The seat's back stands this far (m) clear of the riser: a vertex on the edge itself reads as inside it. */
const RISER_MARGIN_M = 0.01;
/** She is scooted off the riser in full by the time the seat is a quarter of the way under her: standing up she does not slide back into it. */
const RISER_SHIFT_RAMP = 4;

/** `scratch[RISER_SHIFT]` = how far (m) the back of a stoop sitter's seat, `seatQuery[SEAT_REAR]` behind her hips, reaches past the riser behind her (0: it clears it): she scoots forward by that much. */
function riserOverrun(pose: ActivityPose): void {
  const sine = Math.sin(pose.yaw);
  const cosine = Math.cos(pose.yaw);
  const hip = channels[CHANNEL.pelvisForward]! + channels[CHANNEL.shiftForward]!;
  const hipX = pose.x + sine * hip;
  const hipZ = pose.z + cosine * hip;
  footX[ANKLE_AT] = hipX;
  footZ[ANKLE_AT] = hipZ;
  pose.stoops!.liftFeet(footX, footZ, footY, ANKLE_AT, NO_EASE);
  const tread = footY[ANKLE_AT]!;
  let near = 0;
  let far = RISER_SEARCH_M;
  for (let step = 0; step < RISER_SEARCH_ITERATIONS; step++) {
    const middle = (near + far) / 2;
    footX[ANKLE_AT] = hipX - sine * middle;
    footZ[ANKLE_AT] = hipZ - cosine * middle;
    pose.stoops!.liftFeet(footX, footZ, footY, ANKLE_AT, NO_EASE);
    if (footY[ANKLE_AT]! > tread + STOOP.rise / 2) far = middle;
    else near = middle;
  }
  scratch[RISER_SHIFT] = Math.max(0, seatQuery[SEAT_REAR]! + RISER_MARGIN_M - far);
}

/** How many times the hips are moved to the tread and the legs reached again: each reach changes the thighs' tilt a little. */
const SETTLE_PASSES = 2;

/** `seatQuery[SEAT_DEPTH]` and `[SEAT_REAR]` for the seat at `at` in `sink`'s tables with her thighs swung `swing` rad and her torso at the clip's pitch. */
function readSeatFor(sink: PoseSink, at: number, swing: number): void {
  seatQuery[SEAT_SWING] = swing;
  seatQuery[SEAT_PITCH] = channels[CHANNEL.torsoPitch]!;
  readSeat(sink.seatTables!, at);
}

/** The feet fixed her thighs' tilt: the hips drop or rise to where that tilt's seat rests on the tread, and scoot forward off the riser behind, the legs reaching again. */
function settleOnTread(pose: ActivityPose, sink: PoseSink, slot: number, at: number): void {
  for (let pass = 0; pass < SETTLE_PASSES; pass++) {
    const used = scratch[SEATED_DEPTH]!;
    readSeatFor(sink, at, (channels[legChannel(0, 0) + LEG.swing]! + channels[legChannel(1, 0) + LEG.swing]!) / 2);
    channels[CHANNEL.pelvisDrop] = channels[CHANNEL.pelvisDrop]! + channels[CHANNEL.seat]! * (used - seatQuery[SEAT_DEPTH]!);
    scratch[SEATED_DEPTH] = seatQuery[SEAT_DEPTH]!;
    riserOverrun(pose);
    channels[CHANNEL.pelvisForward] = channels[CHANNEL.pelvisForward]! + Math.min(1, channels[CHANNEL.seat]! * RISER_SHIFT_RAMP) * scratch[RISER_SHIFT]!;
    solveLegs(sink, slot);
    plantOnTreads(pose, true);
  }
}

/** Sinks the pelvis onto a seat `pose.surface` high by the `seat` channel's share, her seat hanging `scratch[SEATED_DEPTH]` below her hips. */
function seatPelvis(pose: ActivityPose): void {
  scratch[SEATED_HIP] = pose.surface + scratch[SEATED_DEPTH]!;
  if (scratch[ON_STOOP_SEAT]! === 0) scratch[SEATED_HIP] = Math.max(LOWEST_SEATED_HIP_Y, scratch[SEATED_HIP]!);
  const seatedHipY = scratch[SEATED_HIP]!;
  channels[CHANNEL.pelvisDrop] = channels[CHANNEL.pelvisDrop]! + channels[CHANNEL.seat]! * Math.max(0, HIP_Y - seatedHipY);
}

/** Whether activity `code` sits her down or gets her up: her feet are on the treads from its first frame to its last, though her seat has hardly begun (or has all but gone). */
function getsOnOrOffStoop(code: number): boolean {
  return code === ACTIVITY.sitDown || code === ACTIVITY.standUp;
}

/** The tread heights under a foot: `Stoops.liftFeet` reads a spot out of, and writes its answer into, rows of arrays. */
const FOOT_SAMPLES = 5;
/** The tread (m) each foot stands on this frame, no lower than `PoseSmoothing.limitTreads` lets it be, and the highest it can be. */
const treads = new Float64Array(4);
const HIGHEST_TREAD = 2;
const footX = new Float32Array(FOOT_SAMPLES);
const footZ = new Float32Array(FOOT_SAMPLES);
const footY = new Float32Array(FOOT_SAMPLES);
const ANKLE_AT = 0;
const TOE_AT = 1;
const HEEL_AT = 2;
const OTHER_TOE_AT = 3;
const OTHER_HEEL_AT = 4;
/** A sitting foot is also looked for this much (m) behind its heel: the shoe's sole extends past the foot part's box, so a foot at a riser's edge is set on the higher step. */
const SEATED_HEEL_MARGIN_M = 0.02;
/** A sitting foot rises or lowers over this much (m) of its travel, so it lifts and lands over several frames; it is sampled half of it behind its heel so a foot leaving a step stays up until the heel has passed the nosing. */
const SEATED_EASE_M = 0.09;
/** How far (m) a shoe's corners stand to either side of its ankle. */
const SHOE_ASIDE = PARTS[10].h[0];
/** Going up, a foot looks this much (m) past its toe for the next tread and rises over this much: it is on top of the step when the toe gets to the riser, the stout man's too, whose shoe is 43 mm longer than the foot part. */
const CLIMB_TOE_M = 0.075;
const CLIMB_EASE_M = 0.11;
/** Turning round on the steps, it looks this much (m) past its whole outline: sideways on, toe, heel and side swing at the riser faster than she walks at it. */
const TURNING_LOOK_M = 0.1;
/** That look comes in over this much (rad) of the turn: all at once, both feet hop to the next tread. */
const TURNING_LOOK_EASE = 0.6;
/** She is going up where the steps rise between this far (m) behind her and this far ahead: a stride's reach of either foot. Behind stays short of `DOOR_DEPTH`, past which the house's inside reads as the street. */
const CLIMB_BEHIND_M = 0.28;
const CLIMB_AHEAD_M = 0.65;
/** A rise of this much (m) over that reach counts as climbing in full. */
const CLIMB_FULL_M = STOOP.rise / 2;
/** From this pace (m/s) up she climbs in full; standing on a step she does not. */
const CLIMB_PACE = 0.3;
/** A rise under this (m) is not worth a solve. */
const NEGLIGIBLE_RISE = 1e-4;

/** `scratch[CLIMB]` for a walker on a stoop's spur, or one turning round to go up it: 0 going down, on the flat or standing. Going down is left to the plain walk: its foot held level and longer on the tread behind floats over the one below. */
function readClimb(pose: ActivityPose): void {
  scratch[CLIMB] = 0;
  if (pose.stoops === null) return;
  // Along her heading, not her drawn facing: turning round to go up, she is climbing from the first frame.
  const sine = Math.sin(pose.yaw + pose.turnLeft);
  const cosine = Math.cos(pose.yaw + pose.turnLeft);
  footX[ANKLE_AT] = pose.x;
  footZ[ANKLE_AT] = pose.z;
  footX[TOE_AT] = pose.x + sine * CLIMB_AHEAD_M;
  footZ[TOE_AT] = pose.z + cosine * CLIMB_AHEAD_M;
  footX[HEEL_AT] = pose.x - sine * CLIMB_BEHIND_M;
  footZ[HEEL_AT] = pose.z - cosine * CLIMB_BEHIND_M;
  for (let sample = 0; sample <= HEEL_AT; sample++) pose.stoops.liftFeet(footX, footZ, footY, sample);
  const rise = Math.max(footY[ANKLE_AT]!, footY[TOE_AT]!) - Math.min(footY[ANKLE_AT]!, footY[HEEL_AT]!);
  scratch[CLIMB] = Math.min(1, rise / CLIMB_FULL_M) * Math.min(1, pose.speed / CLIMB_PACE + Math.abs(pose.turnLeft));
}

/** Going up, each foot is held level on its tread: following its bent shin, as on the flat, it would tip its toe into the step. */
function levelClimbingFeet(): void {
  for (let side = 0; side < 2; side++) {
    const leg = legChannel(side, 0);
    channels[leg + LEG.turnedOver] = channels[leg + LEG.turnedOver]! - scratch[CLIMB]! * (channels[leg + LEG.rolled]! + POSE_FOOT_FOLLOW * (channels[leg + LEG.swing]! + channels[leg + LEG.knee]!));
  }
}

/** Where the ankle on `side` is: `solve[SOLVE_FORWARD]` ahead of and `[SOLVE_DOWN]` below its hip in the leg's own plane, over (`footX[ANKLE_AT]`, `footZ[ANKLE_AT]`). */
function readAnkle(pose: ActivityPose, side: number): void {
  const leg = legChannel(side, 0);
  const upper = channels[leg + LEG.swing]!;
  const lower = upper + channels[leg + LEG.knee]!;
  const forward = -(THIGH_LENGTH * Math.sin(upper) + SHIN_LENGTH * Math.sin(lower));
  const ahead = forward + channels[CHANNEL.pelvisForward]!;
  const down = THIGH_LENGTH * Math.cos(upper) + SHIN_LENGTH * Math.cos(lower);
  const across = sideSign(side) * HIP_X + channels[CHANNEL.pelvisSide]! + down * Math.sin(channels[leg + LEG.out]!);
  const sine = Math.sin(pose.yaw);
  const cosine = Math.cos(pose.yaw);
  solve[SOLVE_FORWARD] = forward;
  solve[SOLVE_DOWN] = down;
  footX[ANKLE_AT] = pose.x + cosine * across + sine * ahead;
  footZ[ANKLE_AT] = pose.z - sine * across + cosine * ahead;
}

/** The leg on `side` bends to put its ankle at `solve[SOLVE_FORWARD]`, `[SOLVE_DOWN]` from its hip; one it cannot reach leaves it as it was: false. */
function reachAnkle(side: number): boolean {
  const forward = solve[SOLVE_FORWARD]!;
  const down = solve[SOLVE_DOWN]!;
  const reach = Math.sqrt(forward * forward + down * down);
  if (reach > THIGH_LENGTH + SHIN_LENGTH || reach < Math.abs(THIGH_LENGTH - SHIN_LENGTH) + NEGLIGIBLE_WEIGHT) return false;
  solveLeg();
  const leg = legChannel(side, 0);
  channels[leg + LEG.swing] = solve[SOLVE_LINE]! - solve[SOLVE_OFFSET]!;
  channels[leg + LEG.knee] = solve[SOLVE_BEND]!;
  return true;
}

/** `scratch[TREAD]` = the highest tread under the foot whose ankle `readAnkle` found: its ankle and the corners of its toe and heel are looked under (she may stand askew to the steps, turning round on them). */
function readTread(pose: ActivityPose, seated: boolean): void {
  const sine = Math.sin(pose.yaw);
  const cosine = Math.cos(pose.yaw);
  const turnLeft = Math.abs(pose.turnLeft);
  const around = seated ? 0 : scratch[CLIMB]! * TURNING_LOOK_M * Math.max(0, Math.min(1, turnLeft, (Math.PI - turnLeft) / TURNING_LOOK_EASE));
  const heelBehind = HEEL_BEHIND + (seated ? SEATED_HEEL_MARGIN_M + SEATED_EASE_M / 2 : around);
  const toeAhead = TOE_AHEAD + (seated ? 0 : Math.max(around, scratch[CLIMB]! * CLIMB_TOE_M));
  const aside = SHOE_ASIDE + around;
  footX[TOE_AT] = footX[ANKLE_AT]! + sine * toeAhead + cosine * aside;
  footZ[TOE_AT] = footZ[ANKLE_AT]! + cosine * toeAhead - sine * aside;
  footX[OTHER_TOE_AT] = footX[ANKLE_AT]! + sine * toeAhead - cosine * aside;
  footZ[OTHER_TOE_AT] = footZ[ANKLE_AT]! + cosine * toeAhead + sine * aside;
  footX[HEEL_AT] = footX[ANKLE_AT]! - sine * heelBehind + cosine * aside;
  footZ[HEEL_AT] = footZ[ANKLE_AT]! - cosine * heelBehind - sine * aside;
  footX[OTHER_HEEL_AT] = footX[ANKLE_AT]! - sine * heelBehind - cosine * aside;
  footZ[OTHER_HEEL_AT] = footZ[ANKLE_AT]! - cosine * heelBehind + sine * aside;
  const ease = seated ? SEATED_EASE_M : scratch[CLIMB]! > NEGLIGIBLE_WEIGHT ? CLIMB_EASE_M : undefined;
  let highest = pose.street;
  for (let sample = 0; sample < FOOT_SAMPLES; sample++) {
    pose.stoops!.liftFeet(footX, footZ, footY, sample, ease);
    highest = Math.max(highest, footY[sample]!);
  }
  scratch[TREAD] = highest;
}

/**
 * On a stoop's spur, each leg's ankle (where the walk put it) stands on the tread under it: the stoops give that tread's height, and the leg is solved again to reach the ankle that much higher (or lower)
 * than the walk had it, straight ahead of its hip as before. A leg that cannot reach is left as it was.
 */
function plantOnTreads(pose: ActivityPose, seated = false): void {
  const stoops = pose.stoops;
  if (stoops === null) return;
  if (seated) {
    // A sitter is planted only when she sits on a stoop: off one her floor is her own, not y = 0.
    footX[ANKLE_AT] = pose.x;
    footZ[ANKLE_AT] = pose.z;
    stoops.liftFeet(footX, footZ, footY, ANKLE_AT);
    if (footY[ANKLE_AT] === 0) return;
  }
  for (let side = 0; side < 2; side++) {
    readAnkle(pose, side);
    readTread(pose, seated);
    treads[side] = Math.min(treads[HIGHEST_TREAD + side]!, Math.max(treads[side]!, scratch[TREAD]!));
    const rise = treads[side]! - pose.y;
    if (Math.abs(rise) < NEGLIGIBLE_RISE) continue;
    // Straight up: a leg that stands out or in slants the more the shorter it gets.
    const outAt = legChannel(side, LEG.out);
    const aside = solve[SOLVE_DOWN]! * Math.sin(channels[outAt]!);
    const under = solve[SOLVE_DOWN]! * Math.cos(channels[outAt]!) - rise;
    solve[SOLVE_DOWN] = Math.sqrt(aside * aside + under * under);
    if (reachAnkle(side)) channels[outAt] = Math.atan2(aside, under);
  }
}

/** With `plant`, each leg reaches its ankle to the floor `footZ` ahead of the hip (higher as `turnedOver` stands the foot on its toes): the knee bends as the pelvis sinks, the feet stay put. */
function solveLegs(sink: PoseSink, slot: number): void {
  const plant = Math.min(1, channels[CHANNEL.plant]!);
  if (plant <= NEGLIGIBLE_WEIGHT) return;
  channels[CHANNEL.plant] = plant;
  const hipY = HIP_Y - channels[CHANNEL.pelvisDrop]!;
  for (let side = 0; side < 2; side++) {
    const leg = legChannel(side, 0);
    solve[SOLVE_FORWARD] = channels[leg + LEG.footZ]! - channels[CHANNEL.pelvisForward]!;
    // The hips go aside over planted feet.
    channels[leg + LEG.out] = channels[leg + LEG.out]! - plant * Math.atan(channels[CHANNEL.pelvisSide]! / (hipY - ANKLE_Y));
    // A foot turns over only as it is planted: the leg lifts the ankle for the turn by `plant` too, so a turn ahead of it puts the toes through the floor.
    const over = channels[leg + LEG.turnedOver]! * plant * plant;
    channels[leg + LEG.turnedOver] = over;
    seatQuery[FOOT_RISE] = ANKLE_Y;
    if (over !== 0) {
      seatQuery[FOOT_TURN] = over;
      readFootRise(sink, slot);
    }
    solve[SOLVE_DOWN] = (hipY - seatQuery[FOOT_RISE]! - channels[leg + LEG.raise]!) / Math.cos(channels[leg + LEG.out]!);
    solveLeg();
    channels[leg + LEG.swing] = channels[leg + LEG.swing]! + plant * (solve[SOLVE_LINE]! - solve[SOLVE_OFFSET]! - channels[leg + LEG.swing]!);
    channels[leg + LEG.knee] = channels[leg + LEG.knee]! + plant * (solve[SOLVE_BEND]! - channels[leg + LEG.knee]!);
  }
}

/** With an arm's `hand` weight, the arm reaches its hand to (`handZ`, `handY`) in the body frame, through the torso's lean and twist. */
function solveHands(): void {
  if (channels[armChannel(0, ARM.hand)]! <= NEGLIGIBLE_WEIGHT && channels[armChannel(1, ARM.hand)]! <= NEGLIGIBLE_WEIGHT) return;
  const waistY = HIP_Y - channels[CHANNEL.pelvisDrop]!;
  setTorsoRotation(channels, torsoInverse);
  torsoInverse.invert();
  for (let side = 0; side < 2; side++) {
    const arm = armChannel(side, 0);
    const weight = channels[arm + ARM.hand]!;
    if (weight <= NEGLIGIBLE_WEIGHT) continue;
    target.set(sideSign(side) * channels[arm + ARM.handOut]! - channels[CHANNEL.pelvisSide]!, channels[arm + ARM.handY]! - waistY, channels[arm + ARM.handZ]! - channels[CHANNEL.pelvisForward]!);
    target.applyQuaternion(torsoInverse);
    const lateral = target.x - sideSign(side) * SHOULDER_X;
    const horizontal = Math.sqrt(lateral * lateral + target.z * target.z);
    solve[SOLVE_UPPER] = UPPER_ARM_LENGTH;
    solve[SOLVE_LOWER] = FOREARM_LENGTH - handShort[side]!;
    solve[SOLVE_FORWARD] = horizontal;
    solve[SOLVE_DOWN] = SHOULDER_Y - HIP_Y - target.y;
    solveTwoBone();
    const held = Math.min(1, horizontal / SWEEP_HELD_RADIUS);
    const sweepWeight = weight * held * held * (3 - 2 * held);
    channels[arm + ARM.swing] = channels[arm + ARM.swing]! + weight * (solve[SOLVE_LINE]! + solve[SOLVE_OFFSET]! - channels[arm + ARM.swing]!);
    channels[arm + ARM.elbow] = channels[arm + ARM.elbow]! + weight * (-solve[SOLVE_BEND]! - channels[arm + ARM.elbow]!);
    channels[arm + ARM.sweep] = channels[arm + ARM.sweep]! + sweepWeight * (Math.atan2(lateral, target.z) - channels[arm + ARM.sweep]!);
    channels[arm + ARM.out] = channels[arm + ARM.out]! * (1 - weight);
    channels[arm + ARM.twist] = channels[arm + ARM.twist]! * (1 - weight);
  }
}

/** The arm that reaches the outer handle: the one toward the car's rear; the others reach with the one toward its front. */
const REAR_ARM = DRIVER_SIDE > 0 ? 0 : 1;
const FRONT_ARM = 1 - REAR_ARM;

/**
 * Arm `side`'s hand to `point` of the shut `door`, carried round that door's hinge by its swing (`REACH_OPENNESS`), `REACH_WEIGHT` of the way:
 * the point in her own frame, through where she has stepped (`shift*`) and turned (`bodyYaw`). At the door across, all of it mirrored: the other arm, and `along` to her other side.
 */
function reachForDoorPoint(near: number, door: HeldDoor, point: DoorPoint, far: boolean): void {
  const side = far ? 1 - near : near;
  const swing = scratch[REACH_OPENNESS]! * CAR_DOOR.openRad;
  const cosine = Math.cos(swing);
  const sine = Math.sin(swing);
  const fromHingeAcross = point.across - door.hinge.across;
  const fromHingeAlong = point.along - door.hinge.along;
  const swungAcross = door.hinge.across + fromHingeAcross * cosine - fromHingeAlong * sine;
  const swungAlong = door.hinge.along + fromHingeAlong * cosine + fromHingeAcross * sine;
  const toLeft = (far ? -DRIVER_SIDE : DRIVER_SIDE) * (swungAlong + CAR_DOOR.behindSeat) - channels[CHANNEL.shiftSide]!;
  const toCar = CAR_DOOR.outFromSeat - swungAcross - channels[CHANNEL.shiftForward]!;
  const turned = channels[CHANNEL.bodyYaw]!;
  const arm = armChannel(side, 0);
  channels[arm + ARM.handOut] = sideSign(side) * (toLeft * Math.cos(turned) - toCar * Math.sin(turned));
  channels[arm + ARM.handZ] = toLeft * Math.sin(turned) + toCar * Math.cos(turned);
  channels[arm + ARM.handY] = point.up;
  channels[arm + ARM.hand] = Math.max(channels[arm + ARM.hand]!, scratch[REACH_WEIGHT]!);
}

/** The reach weights of a car clip put a hand on the driver's door as it stands at this moment of the clip. */
function reachForDoor(pose: ActivityPose): void {
  const outsideHandle = channels[CHANNEL.reachOutsideHandle]!;
  const insideHandle = channels[CHANNEL.reachInsideHandle]!;
  const outsidePanel = channels[CHANNEL.reachOutsidePanel]!;
  if (outsideHandle <= NEGLIGIBLE_WEIGHT && insideHandle <= NEGLIGIBLE_WEIGHT && outsidePanel <= NEGLIGIBLE_WEIGHT) return;
  carDoorOpennessOf(pose, scratch, REACH_OPENNESS);
  let door = HELD_DOORS[0]!;
  for (let at = 1; at < HELD_DOORS.length; at++) if (Math.abs(HELD_DOORS[at]!.seatTop - pose.surface) < Math.abs(door.seatTop - pose.surface)) door = HELD_DOORS[at]!;
  if (outsideHandle > NEGLIGIBLE_WEIGHT) {
    scratch[REACH_WEIGHT] = outsideHandle;
    reachForDoorPoint(REAR_ARM, door, door.outsideHandle, pose.farDoor);
  }
  if (insideHandle > NEGLIGIBLE_WEIGHT) {
    scratch[REACH_WEIGHT] = insideHandle;
    reachForDoorPoint(FRONT_ARM, door, door.insideHandle, pose.farDoor);
  }
  if (outsidePanel > NEGLIGIBLE_WEIGHT) {
    scratch[REACH_WEIGHT] = outsidePanel;
    reachForDoorPoint(FRONT_ARM, door, door.outsidePanel, pose.farDoor);
  }
}

/** Seated, her fingertips lie this far (m) down a level thigh from the hip, a little above the knee, less the steeper it is (her arms are too short for a bar stool's), this far over the bone (the cloth and half a hand) and this far out from the middle line; the forearm rolls this much (rad) to turn the palm down. Tuned by eye. */
const LAP_ALONG = 0.335;
const LAP_OVER = 0.143;
const LAP_OUT = 0.11;
const LAP_UP_ALONG = 0.25;
const PALM_DOWN = 1.2;

/** With its `lap`, a hand reaches for the top of its own thigh as the legs have it, whatever the seat's height. */
function restHands(): void {
  const hipY = HIP_Y - channels[CHANNEL.pelvisDrop]!;
  for (let side = 0; side < 2; side++) {
    const arm = armChannel(side, 0);
    const weight = channels[arm + ARM.lap]!;
    if (weight <= NEGLIGIBLE_WEIGHT) continue;
    const thigh = channels[legChannel(side, 0) + LEG.swing]!;
    const sine = Math.sin(thigh);
    const cosine = Math.cos(thigh);
    // A thigh that rises past level (on a front step) carries the hand on toward the knee: over the bone alone it would lie in the belly.
    const along = -sine * LAP_ALONG + LAP_UP_ALONG * Math.max(0, -cosine);
    channels[arm + ARM.handZ] = channels[CHANNEL.pelvisForward]! - sine * along + cosine * LAP_OVER;
    channels[arm + ARM.handY] = hipY - cosine * along - sine * LAP_OVER;
    channels[arm + ARM.handOut] = LAP_OUT;
    channels[arm + ARM.hand] = Math.max(channels[arm + ARM.hand]!, weight);
    channels[arm + ARM.roll] = -sideSign(side) * PALM_DOWN * weight;
  }
}

/** The fingertips of the hand that holds something (both hands', of a load), by how it is carried (m): how far over the waist, ahead and out: a drink clear over a table, a gun held out, a phone at the ear, a broom's shaft and a load before the chest; what hangs leaves the arm to the walk. Tuned by eye, as `HOLD_ARM` holds a body's. */
const HOLD_HAND = {
  upright: { over: 0.28, ahead: 0.38, out: 0.2, turn: 0 },
  aimed: { over: 0.47, ahead: 0.6, out: 0.22, turn: 0 },
  ear: { over: EAR.up - HIP_Y, ahead: EAR.ahead, out: EAR.aside, turn: EAR.turn },
  pole: { over: 0.2, ahead: 0.36, out: 0.22, turn: 0 },
  front: { over: 0.24, ahead: 0.44, out: 0.24, turn: 0 },
  hanging: null,
  read: { over: 0.42, ahead: 0.34, out: 0.06, turn: 0.8 },
  shouldered: { over: 0.41, ahead: 0.24, out: 0.28, turn: 0 },
  lap: { over: 0.2, ahead: 0.39, out: 0.09, turn: 0.3 },
} as const satisfies Record<Carry, { over: number; ahead: number; out: number; turn: number } | null>;
const HELD_SIDE = 1;
/** Reading, her head is down this far (rad), and the hand bobs by this much (m) as the thumb goes over the screen (`ActivityPose.use`). */
const READING_NOD = 0.5;
const SCROLL_BOB = 0.008;

/** Standing, her other arm lies across her waist under it: folded, it would hide the thing (m, her frame). */
const UNDER_IT = { up: 1.02, ahead: 0.24, out: -0.08 } as const;

/** Her eyes are on what she reads, whatever else goes on around her. */
function readScreen(activity: number): void {
  channels[CHANNEL.headPitch] = READING_NOD;
  channels[CHANNEL.headYaw] = 0;
  if (activity !== ACTIVITY.idle) return;
  const arm = armChannel(1 - HELD_SIDE, 0);
  channels[arm + ARM.hand] = 1;
  channels[arm + ARM.handY] = UNDER_IT.up;
  channels[arm + ARM.handZ] = UNDER_IT.ahead;
  channels[arm + ARM.handOut] = UNDER_IT.out;
}

/** Whether the arm that holds something is posed by what it holds, not by a clip that moves it (`side: "held"`). */
const armHolds = (pose: ActivityPose): boolean => pose.held !== HELD.none && (pose.activity >= ACTIVITY_CODES || (CLIP_SIDES[pose.activity] !== CLIP_SIDE.held && CLIP_SIDES[pose.activity] !== CLIP_SIDE.left));

/** With what she holds stood on a table, her fingertips are this far (m) over her palm, and past the middle of her plate's place. Fitted to the drawn hand. */
const TABLE_HAND = { over: 0.008, past: 0.02 } as const;

/** Arm `arm`, in her chair at a table, has what she holds standing on it: from where it is carried as she sits down to it. */
function restOnTable(pose: ActivityPose, arm: number): void {
  const seated = channels[CHANNEL.seat]!;
  const palm = pose.tableUp + overTable(pose.held)[pose.held]! - heldItem(pose.held).grip[1];
  channels[arm + ARM.handY] = channels[arm + ARM.handY]! + seated * (palm + TABLE_HAND.over - channels[arm + ARM.handY]!);
  channels[arm + ARM.handZ] = channels[arm + ARM.handZ]! + seated * (pose.tableAhead + TABLE_HAND.past - channels[arm + ARM.handZ]!);
}

/** The hand that holds something is where such a thing is carried; `PoseSmoothing` eases it there. A clip that moves the thing itself begins and ends there. */
function holdItem(pose: ActivityPose, sink: PoseSink, slot: number): void {
  const { carry, hands } = heldItem(pose.held);
  if (hands === 1 && !isWeapon(pose.held) && sink.armShort !== undefined) handShort[HELD_SIDE] = sink.armShort(slot);
  const at = HOLD_HAND[carry];
  if (at === null) return;
  const bob = carry === "read" ? SCROLL_BOB * Math.sin(2 * Math.PI * pose.use) : 0;
  for (let side = HELD_SIDE; side > HELD_SIDE - hands; side--) {
    const arm = armChannel(side, 0);
    channels[arm + ARM.handY] = HIP_Y + at.over + bob - channels[CHANNEL.pelvisDrop]!;
    channels[arm + ARM.handZ] = at.ahead;
    channels[arm + ARM.handOut] = at.out;
    channels[arm + ARM.hand] = 1;
    channels[arm + ARM.roll] = sideSign(side) * at.turn;
    if (carry === "upright" && pose.tableAhead > 0) restOnTable(pose, arm);
  }
}

/** From the fingertips back to the middle of the palm (m), along a straight hand. */
const PALM_BACK = PALM_UP - (JOINTS[2][3] - FOREARM_LENGTH);

/** The arm on `side` reaches with its palm, however long it is. */
function shortenToPalm(sink: PoseSink, slot: number, side: number): void {
  if (sink.armShort !== undefined) handShort[side] = sink.armShort(slot);
  handShort[side] = handShort[side]! + PALM_BACK;
}

/** Hand in hand, her hand is where `pose.grip*` have it; on a pram's handle both palms are, however long her arms. */
function takeHold(pose: ActivityPose, sink: PoseSink, slot: number): void {
  const isPushing = pose.activity === ACTIVITY.pushPram;
  if (!isPushing && (pose.grip === GRIP.none || !isHandInHand(pose.activity))) return;
  if (isPushing) {
    for (let hand = 0; hand < 2; hand++) shortenToPalm(sink, slot, hand);
    return;
  }
  const side = mirrorIndexOf(pose, CLIP_SIDE.partner);
  const arm = armChannel(side, 0);
  if (pose.grip === GRIP.palm) shortenToPalm(sink, slot, side);
  channels[arm + ARM.handOut] = sideSign(side) * pose.gripAside;
  channels[arm + ARM.handY] = pose.gripUp;
  channels[arm + ARM.handZ] = pose.gripAhead;
}

/** The arm on its way from where a thing is held (`solveHands`) to her lips. */
function sip(pose: ActivityPose, sink: PoseSink, slot: number): void {
  const raised = armHolds(pose) && isTasted(pose.held) ? raisedAt(pose.use) : 0;
  if (raised <= 0) return;
  const arm = armChannel(HELD_SIDE, 0);
  // What is held farther down the hand comes to the lips as in the hand of a longer arm.
  const short = handShort[HELD_SIDE]! + heldItem(pose.held).grip[1];
  const low = sink.lipsLow === undefined ? 0 : sink.lipsLow(slot);
  channels[arm + ARM.sweep] = channels[arm + ARM.sweep]! + raised * (SIP.sweep + short * SIP_SHORT.sweep + low * SIP_LOW.sweep - channels[arm + ARM.sweep]!);
  channels[arm + ARM.swing] = channels[arm + ARM.swing]! + raised * (SIP.swing + short * SIP_SHORT.swing + low * SIP_LOW.swing - channels[arm + ARM.swing]!);
  channels[arm + ARM.twist] = channels[arm + ARM.twist]! + raised * (SIP.twist + short * SIP_SHORT.twist + low * SIP_LOW.twist - channels[arm + ARM.twist]!);
  channels[arm + ARM.elbow] = channels[arm + ARM.elbow]! + raised * (SIP.elbow + short * SIP_SHORT.elbow + low * SIP_LOW.elbow - channels[arm + ARM.elbow]!);
  channels[arm + ARM.out] = channels[arm + ARM.out]! * (1 - raised);
}

/** The head turned toward her partner by the `lookAtPartner` channel's share. */
function lookAtPartner(pose: ActivityPose): void {
  if (!pose.hasPartner) return;
  const turn = Math.max(-LOOK_LIMIT, Math.min(LOOK_LIMIT, pose.bearing));
  channels[CHANNEL.headYaw] = channels[CHANNEL.headYaw]! + channels[CHANNEL.lookAtPartner]! * turn;
}

/** The clip's and the gaze's head turns together go no farther than this (rad): over her shoulder, not behind her. */
const OVER_SHOULDER = Math.PI / 2;

/** Her gaze on top of the clip's head and torso (it looks at her partner itself), the head within its limits; what the two head turns ask past the neck's is the torso's, which turns no farther than the gaze's own limit or the clip's own turn. */
function applyGaze(pose: ActivityPose): void {
  const turn = Math.max(-OVER_SHOULDER, Math.min(OVER_SHOULDER, channels[CHANNEL.headYaw]! + pose.gazeYaw));
  const neck = Math.max(-HEAD_YAW_LIMIT, Math.min(HEAD_YAW_LIMIT, turn));
  channels[CHANNEL.headYaw] = neck;
  const twist = channels[CHANNEL.torsoTwist]!;
  const farthest = Math.max(TORSO_YAW_LIMIT, Math.abs(twist));
  channels[CHANNEL.torsoTwist] = Math.max(-farthest, Math.min(farthest, twist + pose.gazeTorso + turn - neck));
  channels[CHANNEL.headPitch] = Math.max(-PITCH_LIMIT, Math.min(PITCH_LIMIT, channels[CHANNEL.headPitch]! + pose.gazePitch));
}

/** Which side the hand is on that `poseActivity` gave whoever `pose` walks hand in hand with: 0 her -x, 1 her +x. */
export const gripSide = (pose: ActivityPose): number => mirrorIndexOf(pose, CLIP_SIDE.partner);

/** Slot `slot` of `sink` posed as `pose` says: the walk or stand, with her activity's clip blended over it; with `smoothing`, civilian `civilian`'s pose does not snap when her activity or her walk changes. Allocates nothing. */
export function poseActivity(sink: PoseSink, slot: number, pose: ActivityPose, smoothing?: PoseSmoothing, civilian = 0): void {
  scratch[CLIMB] = 0;
  if (pose.onSpur) readClimb(pose);
  strideQuery[STRIDE_LEVEL] = scratch[CLIMB]!;
  readManner(pose);
  fillBase(pose, sink, slot);
  const code = pose.activity;
  scratch[ON_STEPS] = isSittingOrRising(code) && onStoopTread(pose) ? 1 : 0;
  scratch[BEARING] = 1;
  const byClip = pose.held !== HELD.none && !armHolds(pose);
  handShort.fill(0);
  if (byClip) holdItem(pose, sink, slot);
  let side = 0;
  if (code < ACTIVITY_CODES && CLIP_TRACK_COUNT[code]! > 0) {
    side = mirrorIndexOf(pose, CLIP_SIDES[code]!);
    if (smoothing !== undefined && (code === ACTIVITY.bump || code === ACTIVITY.brush)) side = smoothing.sideBegun(civilian, code, side);
    applyClip(code, pose, side);
  }
  scratch[CLOCK] = pose.clock;
  bearHerself();
  const seatAt = sink.seatAt !== undefined && scratch[ON_STEPS] === 1 ? sink.seatAt(slot) : -1;
  if (seatAt >= 0) {
    readSeatFor(sink, seatAt, LEVEL_THIGHS);
    scratch[SEATED_DEPTH] = seatQuery[SEAT_DEPTH]!;
    scratch[ON_STOOP_SEAT] = 1;
  } else {
    scratch[SEATED_DEPTH] = THIGH_HALF_THICKNESS;
    scratch[ON_STOOP_SEAT] = 0;
  }
  seatPelvis(pose);
  treads.fill(0, 0, HIGHEST_TREAD);
  treads.fill(Infinity, HIGHEST_TREAD);
  smoothing?.limitTreads(civilian, code === ACTIVITY.sitDown, treads);
  if (pose.onSpur) {
    plantOnTreads(pose);
    levelClimbingFeet();
  }
  if (pose.held === HELD.screen) readScreen(pose.activity);
  else if (pose.gazed && !isAtCarDoor(pose.activity)) applyGaze(pose);
  solveLegs(sink, slot);
  const seated = channels[CHANNEL.seat]! > NEGLIGIBLE_WEIGHT;
  if (!pose.onSpur && (seated || getsOnOrOffStoop(pose.activity))) {
    plantOnTreads(pose, true);
    if (seated && seatAt >= 0) settleOnTread(pose, sink, slot, seatAt);
  }
  reachForDoor(pose);
  restHands();
  if (pose.held !== HELD.none && !byClip) holdItem(pose, sink, slot);
  takeHold(pose, sink, slot);
  solveHands();
  sip(pose, sink, slot);
  if (!pose.gazed) lookAtPartner(pose);
  // Feet a clip plants have stopped walking: a clip begins in the walk's pose and plants them a frame later, which is eased as a stop is.
  smoothing?.keepTreads(civilian, treads);
  smoothing?.apply(civilian, pose.activity, pose.speed > WALKING_ABOVE && channels[CHANNEL.plant]! < 1 ? 1 : 0, channels, pose.held, side, scratch, CLOCK);
  renderRig(sink, slot, pose, channels);
}
