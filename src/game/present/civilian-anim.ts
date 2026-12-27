import * as THREE from "three";
import { ACTIVITY, ACTIVITY_SECONDS, type ActivityName, isSittingOrRising } from "../ai/civilians/civilian-activity.ts";
import { CAR_DOOR, carDoorOpennessOf, type DoorPoint, HELD_DOORS, type HeldDoor } from "../ai/civilians/civilian-car-door.ts";
import { ARM, armChannel, CHANNEL, CHANNELS, EXPRESSIVE, LEG, legChannel, MIRROR_CHANNEL, MIRROR_SIGN, sideSign } from "./civilian-anim-channels.ts";
import { CLIPS, EAR, type TrackSpec } from "./civilian-anim-clips.ts";
import type { PoseSmoothing } from "./civilian-anim-smoothing.ts";
import { FOREARM_LENGTH, HIP_X, HIP_Y, renderRig, setTorsoRotation, SHIN_LENGTH, SHOULDER_X, SIP, SIP_SHORT, THIGH_LENGTH, UPPER_ARM_LENGTH, type PoseSink } from "./civilian-anim-rig.ts";
import { DRIVER_SIDE } from "../vehicle/constants.ts";
import { type Carry, HELD, heldItem, isTasted, isWeapon } from "../world/openworld/held-items.ts";
import { STOOP } from "../world/openworld/openworld-facade-solids.ts";
import type { Stoops } from "../world/openworld/openworld-stoops.ts";
import { WALK_SPEED } from "./walker-locomotion.ts";
import { POSE_ARM_OUT, POSE_FOOT_FOLLOW } from "./civilian-art-constants.ts";
import { HEAD_YAW_LIMIT, PITCH_LIMIT, TORSO_YAW_LIMIT } from "./civilian-gaze-constants.ts";
import { FOOT_RISE, FOOT_TURN, LEVEL_THIGHS, readFoot, readSeat, SEAT_DEPTH, SEAT_PITCH, SEAT_REAR, SEAT_SWING, seatQuery } from "./dummy-seat.ts";
import { blankStance, walkStance, type Stance } from "./people.ts";
import { raisedAt } from "./hand-grips.ts";
import { ANKLE_Y, PARTS, SHOULDER_Y } from "./ragdoll-body.ts";

/** One civilian's drawing state: where she stands, her walk, and the activity (`ACTIVITY`) she is in. */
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
  /** How jumpy she is (`TRAIT.neuroticism` of her look word, 0..1): the flinch's size and pace. */
  nerve: number;
  /** She walks a stoop's door spur, and the stoops that tell the height of the tread under a foot: her feet stand on the treads (`plantOnTreads`). */
  onSpur: boolean;
  stoops: Stoops | null;
  /** Her gaze (`CrowdGaze`) turns her head, its pitch (down positive) and her torso by these (rad) in place of the clip's turn toward her partner; false: the clip's turn. */
  gazed: boolean;
  gazeYaw: number;
  gazePitch: number;
  gazeTorso: number;
  /** What is in the +x hand (`HELD`), which keeps a clip's main limbs on the other side, and how far through a use of it she is: 0 to 1 through a sip or a bite, 1 to 2 through a throw. */
  held: number;
  use: number;
};

const ACTIVITY_NAMES = Object.keys(ACTIVITY) as ActivityName[];
const ACTIVITY_CODES = ACTIVITY_NAMES.length;
/** Which side a clip's main limbs take: the civilian's dominant one, the partner's, her right (-x) always, or the hand that holds things. */
const CLIP_SIDE = { handed: 0, partner: 1, right: 2, held: 3 } as const;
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
    trackChannel: new Int32Array(trackTotal),
    trackPeriod: new Float64Array(trackTotal),
    trackAboveSurface: new Uint8Array(trackTotal),
    trackOfFloor: new Uint8Array(trackTotal),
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
    for (const spec of clip.tracks) {
      validateTrack(name, spec);
      packed.trackChannel[nextTrack] = spec.channel;
      packed.trackPeriod[nextTrack] = spec.period ?? 0;
      packed.trackAboveSurface[nextTrack] = spec.aboveSurface === true ? 1 : 0;
      packed.trackOfFloor[nextTrack] = spec.ofFloor === true ? 1 : 0;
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
const { clipFirstTrack: CLIP_FIRST_TRACK, clipTrackCount: CLIP_TRACK_COUNT, clipBlendIn: CLIP_BLEND_IN, clipBlendOut: CLIP_BLEND_OUT, clipSeconds: CLIP_SECONDS, clipSide: CLIP_SIDES } = PACKED;
const { trackChannel: TRACK_CHANNEL, trackPeriod: TRACK_PERIOD, trackAboveSurface: TRACK_ABOVE_SURFACE, trackOfFloor: TRACK_OF_FLOOR, trackKeyStart: TRACK_KEY_START, trackKeyCount: TRACK_KEY_COUNT, keyTime: KEY_TIME, keyValue: KEY_VALUE } = PACKED;

/** A limb's walk, read off `walkStance` at its widest each way and at rest (as the guards walk): the swing and the bend's three levels. */
type Gait = { swing: number; bendAtRest: number; bendForward: number; bendBack: number };
const WALK_AT_FORWARD = Math.PI / 2;
const WALK_AT_BACK = -Math.PI / 2;
const WALK_AT_REST = 0;

function makeGait(isArm: boolean, side: number, forward: Stance, back: Stance, rest: Stance): Gait {
  const angle = (stance: Stance): number => (isArm ? stance.arm[side]! : stance.thigh[side]!);
  const bend = (stance: Stance): number => (isArm ? stance.elbow[side]! : stance.knee[side]!);
  return { swing: angle(forward), bendAtRest: bend(rest), bendForward: bend(forward) - bend(rest), bendBack: bend(back) - bend(rest) };
}

const WALK_FORWARD = walkStance(WALK_AT_FORWARD, false, blankStance());
const WALK_BACK = walkStance(WALK_AT_BACK, false, blankStance());
const WALK_REST = walkStance(WALK_AT_REST, false, blankStance());
const ARM_GAITS = [makeGait(true, 0, WALK_FORWARD, WALK_BACK, WALK_REST), makeGait(true, 1, WALK_FORWARD, WALK_BACK, WALK_REST)] as const;
const LEG_GAITS = [makeGait(false, 0, WALK_FORWARD, WALK_BACK, WALK_REST), makeGait(false, 1, WALK_FORWARD, WALK_BACK, WALK_REST)] as const;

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
/** A channel weight under this is not worth solving. */
const NEGLIGIBLE_WEIGHT = 1e-4;
/** Seated, her thigh's underside rests on the seat: the hip joint sits one thigh half-thickness over its top. */
const THIGH_HALF_THICKNESS = CAR_DOOR.hipOverSeat;
/** The lowest the hips go (m) on a very low seat. */
const LOWEST_SEATED_HIP_Y = 0.25;

/**
 * The leg swing is a sine rounded toward a triangle wave (`asin(FLAT * sin) / asin(FLAT)`): a foot on the ground then goes back at nearly the pace the body goes forward, instead of
 * 1.6 times it mid-stance and none at its ends, so it does not slide. The stride's own length (`STRIDE_METRES`) and the legs' swing match: a foot's whole stance stands 0.75 m behind the last.
 */
const STANCE_FLAT = 0.95;
const STANCE_FLAT_SCALE = 1 / Math.asin(STANCE_FLAT);
/** The shoulders turn this far (rad) against the hips each step, the head half turning back to hold its gaze, the hips fall this far (m) as the legs spread, and the head nods this far (rad) twice a stride. */
const SHOULDER_TWIST = 0.1;
const HEAD_COUNTER_TWIST = 0.7;
const HIP_DROP = 0.03;
const HEAD_NOD = 0.02;
/** An arm swung forward bends its elbow this much more (rad). */
const ELBOW_FORWARD_BEND = 0.3;
/** The knee's bend at its swing through (rad), from the guards' walk. */
const KNEE_SWING_BEND = Math.max(LEG_GAITS[0].bendForward, LEG_GAITS[1].bendBack);

/** Bits of her look word give her her pace (the clip's clock runs this much faster or slower) and amplitude (how far she moves from her walk), a tenth and an eighth either way; none set is neither. */
const PACE_SPREAD = 0.1;
const PACE_LOOK_SHIFT = 12;
const AMPLITUDE_SPREAD = 0.125;
const AMPLITUDE_LOOK_SHIFT = 19;
const SPREAD_BITS = 7;
const SPREAD_SIZE = 1 << SPREAD_BITS;
/** The bits as a number from -1 (the top half set, all of it) to just under 1, 0 for none set. */
const CENTRED = Float64Array.from({ length: SPREAD_SIZE }, (_, raw) => (raw >= SPREAD_SIZE / 2 ? raw - SPREAD_SIZE : raw) / (SPREAD_SIZE / 2));
/** A flinch is quicker and bigger the jumpier the person (`TRAIT.neuroticism`): the pace and the amplitude of the calmest and the jumpiest. */
const RECOIL_PACE = { calm: 0.85, jumpy: 1.25 } as const;
const RECOIL_AMPLITUDE = { calm: 0.7, jumpy: 1.3 } as const;

/**
 * The numbers the functions below hand each other. A double passed as an argument or returned is boxed on the heap whenever the call is not inlined, and forty dummies posed a
 * frame must allocate nothing, so doubles go through these slots and the functions take indices and objects: the two-bone solve's reach and answer, a car door's openness
 * and the reach's weight, and the pace and the amplitude of the person.
 */
const scratch = new Float64Array(18);
const SOLVE_UPPER = 0;
const SOLVE_LOWER = 1;
const SOLVE_FORWARD = 2;
const SOLVE_DOWN = 3;
const SOLVE_LINE = 4;
const SOLVE_OFFSET = 5;
const SOLVE_BEND = 6;
/** The highest tread (m) under a foot (`readTread`). */
const TREAD = 7;
const REACH_OPENNESS = 8;
const REACH_WEIGHT = 9;
const PACE = 10;
const AMPLITUDE = 11;
const SEATED_DEPTH = 12;
const RISER_SHIFT = 13;
/** 1 while her seat is a stoop tread whose table the hips follow: her root stands on the tread, so no floor under the hips is added to it. */
const ON_STOOP_SEAT = 14;
/** How much shorter (m) than the rig's the arm is that reaches with what one hand holds: a thing goes where it goes whoever holds it. */
const HOLD_SHORT = 17;
const SEATED_HIP = 15;
/** How far (0 to 1) she is walking up a stoop's steps (`readClimb`). */
const CLIMB = 16;

const channels = new Float64Array(CHANNELS);
const torsoInverse = new THREE.Quaternion();
const target = new THREE.Vector3();

/** The walk is the full swing at `WALK_SPEED`; a slower or faster pace scales it (`gait` is the pace over that, to `MAX_GAIT`) between these limits. */
const MAX_GAIT = 2.3;
const LEG_GAIT_FLOOR = 0.3;
/** Under this drawn speed (m/s) the leg swing has no floor: a civilian coming to a stop settles her legs. */
const LEG_FLOOR_ABOVE = 0.3;
const LEG_GAIT_CEILING = 1.6;
const ARM_GAIT_FLOOR = 0.3;
const ARM_GAIT_CEILING = 1.8;
/** The torso leans forward this much (rad) a unit of gait over a walk's, the gait's excess clamped to `MAX_LEAN_GAIT`; the knee bends `KNEE_BEND_FLOOR` of its swing-through at a stand and the rest with gait. */
const LEAN_PER_GAIT = 0.15;
const MAX_LEAN_GAIT = 1.3;
const KNEE_BEND_FLOOR = 0.6;
/** She walks above this pace (m/s): under it she stands. */
export const WALKING_ABOVE = 0.05;

/** The stride at `pose.stride` in every limb's channels and the body's counter-turn, bob and nod, on top of the standing channels `fillBase` made; the pace (`pose.speed`) sets how big each is. */
function fillWalk(pose: ActivityPose): void {
  const gait = Math.min(MAX_GAIT, pose.speed / WALK_SPEED);
  const legGain = Math.min(LEG_GAIT_CEILING, Math.max(pose.speed > LEG_FLOOR_ABOVE ? LEG_GAIT_FLOOR : 0, gait));
  const armGain = Math.min(ARM_GAIT_CEILING, Math.max(ARM_GAIT_FLOOR, gait));
  const kneeGain = KNEE_BEND_FLOOR + (1 - KNEE_BEND_FLOOR) * gait;
  const sine = Math.sin(pose.stride);
  const passing = Math.cos(pose.stride);
  const swing = Math.asin(STANCE_FLAT * sine) * STANCE_FLAT_SCALE;
  for (let side = 0; side < 2; side++) {
    const armGait = ARM_GAITS[side]!;
    const arm = armChannel(side, 0);
    channels[arm + ARM.swing] = armGait.swing * sine * armGain;
    channels[arm + ARM.elbow] = armGait.bendAtRest - ELBOW_FORWARD_BEND * Math.max(0, (-armGait.swing * sine) / Math.abs(armGait.swing));
    const legGait = LEG_GAITS[side]!;
    const leg = legChannel(side, 0);
    channels[leg + LEG.swing] = legGait.swing * swing * legGain;
    channels[leg + LEG.knee] = KNEE_SWING_BEND * kneeGain * Math.max(0, side === 0 ? passing : -passing);
  }
  channels[CHANNEL.torsoTwist] = -SHOULDER_TWIST * sine * legGain;
  channels[CHANNEL.headYaw] = HEAD_COUNTER_TWIST * SHOULDER_TWIST * sine * legGain;
  channels[CHANNEL.pelvisDrop] = HIP_DROP * sine * sine * legGain;
  channels[CHANNEL.torsoPitch] = LEAN_PER_GAIT * Math.min(MAX_LEAN_GAIT, Math.max(0, gait - 1));
  channels[CHANNEL.headPitch] = HEAD_NOD * Math.cos(2 * pose.stride);
}

/** Standing in every channel, and walking at `pose.stride` when she moves (`pose.speed` above `WALKING_ABOVE`). */
function fillBase(pose: ActivityPose): void {
  channels.fill(0);
  for (let side = 0; side < 2; side++) {
    const arm = armChannel(side, 0);
    channels[arm + ARM.out] = sideSign(side) * POSE_ARM_OUT;
    channels[arm + ARM.handZ] = REST_HAND_Z;
    channels[arm + ARM.handY] = REST_HAND_Y;
    channels[arm + ARM.handOut] = HAND_TARGET_X;
  }
  if (pose.speed > WALKING_ABOVE) fillWalk(pose);
}

/** Which of the two mirrorings (0: main limbs on -x, 1: on +x) a clip runs in: her right for a right-sided clip, clear of what she holds or moving it, toward a partner it reacts to, else her handedness. */
function mirrorIndexOf(pose: ActivityPose, side: number): number {
  if (pose.held !== HELD.none && side === CLIP_SIDE.held) return MAIN_ON_PLUS_X;
  if (side === CLIP_SIDE.right || pose.held !== HELD.none) return MAIN_ON_MINUS_X;
  if (side === CLIP_SIDE.partner && pose.hasPartner && Math.abs(pose.bearing) > BEARING_DEAD_ZONE) return pose.bearing > 0 ? 1 : 0;
  return (pose.variant & HANDEDNESS_BIT) === 0 ? 1 : 0;
}

/** Getting into or out of a car: its roof and door post leave everyone the same way, and its door swings on the clip's own clock, so she has no amplitude, no pace and no gaze of her own. */
const isAtCarDoor = (activity: number): boolean => activity === ACTIVITY.carIn || activity === ACTIVITY.carOut || activity === ACTIVITY.carInLed || activity === ACTIVITY.carOutLed;

/** `scratch` holds the pace and the amplitude her look word gives her for activity `code`: the flinch by how jumpy she is. */
function fillPersonal(code: number, pose: ActivityPose): void {
  if (code === ACTIVITY.recoil) {
    scratch[PACE] = RECOIL_PACE.calm + (RECOIL_PACE.jumpy - RECOIL_PACE.calm) * pose.nerve;
    scratch[AMPLITUDE] = RECOIL_AMPLITUDE.calm + (RECOIL_AMPLITUDE.jumpy - RECOIL_AMPLITUDE.calm) * pose.nerve;
    return;
  }
  const own = isAtCarDoor(code) ? 0 : 1;
  scratch[PACE] = 1 + own * PACE_SPREAD * CENTRED[(pose.variant >>> PACE_LOOK_SHIFT) & (SPREAD_SIZE - 1)]!;
  scratch[AMPLITUDE] = 1 + own * AMPLITUDE_SPREAD * CENTRED[(pose.variant >>> AMPLITUDE_LOOK_SHIFT) & (SPREAD_SIZE - 1)]!;
}

/**
 * Clip `code`'s tracks at the pose's clock (at her pace), each channel moved by the clip's weight (it eases in from the walk and out over its last seconds; more or less by her amplitude, on the channels
 * that are hers to exaggerate) of the way from the walk to the track's value. Keys are eased between; a loop repeats and grows from its rest value.
 */
function applyClip(code: number, pose: ActivityPose): void {
  const first = CLIP_FIRST_TRACK[code]!;
  const end = first + CLIP_TRACK_COUNT[code]!;
  fillPersonal(code, pose);
  const clock = pose.clock * scratch[PACE]!;
  const amplitude = scratch[AMPLITUDE]!;
  const scalesAll = code === ACTIVITY.recoil;
  const blendIn = CLIP_BLEND_IN[code]!;
  const blendOut = CLIP_BLEND_OUT[code]!;
  const seconds = CLIP_SECONDS[code]!;
  const rising = blendIn > 0 ? Math.min(1, Math.max(0, pose.clock / blendIn)) : 1;
  const remaining = seconds > 0 ? Math.min(pose.left, seconds - pose.clock) : pose.left;
  const falling = blendOut > 0 ? Math.min(1, Math.max(0, remaining / blendOut)) : 1;
  const weight = rising * rising * (3 - 2 * rising) * (falling * falling * (3 - 2 * falling));
  const growing = Math.min(1, Math.max(0, pose.clock / FIDGET_RAMP_SECONDS));
  const fidgetRamp = growing * growing * (3 - 2 * growing);
  const loopOffset = (((pose.variant >>> LOOP_OFFSET_SHIFT) & LOOP_OFFSET_STEPS) / LOOP_OFFSET_STEPS) * LOOP_OFFSET_SECONDS;
  const mirrorAt = mirrorIndexOf(pose, CLIP_SIDES[code]!) * CHANNELS;
  for (let track = first; track < end; track++) {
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
    const strength = EXPRESSIVE[channel] === 1 ? weight * amplitude : scalesAll ? Math.min(1, weight * amplitude) : weight;
    channels[channel] = channels[channel]! + strength * (MIRROR_SIGN[slot]! * value - channels[channel]!);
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

/** A limb of segments `SOLVE_UPPER` and `SOLVE_LOWER` reaching `SOLVE_FORWARD` ahead and `SOLVE_DOWN` below its root: the answer is the straight reach's angle (swing convention: negative is forward), how far off that line the upper segment sits, and the joint's bend, in `SOLVE_LINE`, `SOLVE_OFFSET` and `SOLVE_BEND`. */
function solveTwoBone(): void {
  const upper = scratch[SOLVE_UPPER]!;
  const lower = scratch[SOLVE_LOWER]!;
  const forward = scratch[SOLVE_FORWARD]!;
  const down = scratch[SOLVE_DOWN]!;
  const reach = Math.min(upper + lower, Math.max(Math.abs(upper - lower) + NEGLIGIBLE_WEIGHT, Math.sqrt(forward * forward + down * down)));
  scratch[SOLVE_LINE] = Math.atan2(-forward, down);
  scratch[SOLVE_OFFSET] = Math.acos(Math.max(-1, Math.min(1, (upper * upper + reach * reach - lower * lower) / (2 * upper * reach))));
  scratch[SOLVE_BEND] = Math.PI - Math.acos(Math.max(-1, Math.min(1, (upper * upper + lower * lower - reach * reach) / (2 * upper * lower))));
}

/** Whether activity `code` sits her down or gets her up: her feet are on the treads from its first frame to its last, though her seat has hardly begun (or has all but gone). */
function getsOnOrOffStoop(code: number): boolean {
  return code === ACTIVITY.sitDown || code === ACTIVITY.standUp;
}

/** The tread heights under a foot: `Stoops.liftFeet` reads a spot out of, and writes its answer into, rows of arrays. */
const FOOT_SAMPLES = 5;
const footX = new Float32Array(FOOT_SAMPLES);
const footZ = new Float32Array(FOOT_SAMPLES);
const footY = new Float32Array(FOOT_SAMPLES);
const ANKLE_AT = 0;
const TOE_AT = 1;
const HEEL_AT = 2;
const OTHER_TOE_AT = 3;
const OTHER_HEEL_AT = 4;
/** How far (m) a shoe's heel stands behind its ankle: the foot part's near end. */
const HEEL_BEHIND = PARTS[10].h[2] - PARTS[10].c[2];
/** A sitting foot is also looked for this much (m) behind its heel: the shoe's sole extends past the foot part's box, so a foot at a riser's edge is set on the higher step. */
const SEATED_HEEL_MARGIN_M = 0.02;
/** A sitting foot rises or lowers over this much (m) of its travel, so it lifts and lands over several frames; it is sampled half of it behind its heel so a foot leaving a step stays up until the heel has passed the nosing. */
const SEATED_EASE_M = 0.09;
/** How far (m) a shoe's toe stands ahead of its ankle, and its corners to either side: the foot part's far end. */
const TOE_AHEAD = PARTS[10].c[2] + PARTS[10].h[2];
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
  scratch[CLIMB] = Math.min(1, rise / CLIMB_FULL_M) * Math.min(1, pose.speed / LEG_FLOOR_ABOVE + Math.abs(pose.turnLeft));
}

/** Going up, each foot is held level on its tread: following its bent shin, as on the flat, it would tip its toe into the step. */
function levelClimbingFeet(): void {
  for (let side = 0; side < 2; side++) {
    const leg = legChannel(side, 0);
    channels[leg + LEG.turnedOver] = channels[leg + LEG.turnedOver]! - scratch[CLIMB]! * POSE_FOOT_FOLLOW * (channels[leg + LEG.swing]! + channels[leg + LEG.knee]!);
  }
}

/** Where the ankle on `side` is: `scratch[SOLVE_FORWARD]` ahead of and `[SOLVE_DOWN]` below its hip, over (`footX[ANKLE_AT]`, `footZ[ANKLE_AT]`). */
function readAnkle(pose: ActivityPose, side: number): void {
  const leg = legChannel(side, 0);
  const upper = channels[leg + LEG.swing]!;
  const lower = upper + channels[leg + LEG.knee]!;
  const forward = -(THIGH_LENGTH * Math.sin(upper) + SHIN_LENGTH * Math.sin(lower));
  const ahead = forward + channels[CHANNEL.pelvisForward]!;
  const across = sideSign(side) * HIP_X + channels[CHANNEL.pelvisSide]!;
  const sine = Math.sin(pose.yaw);
  const cosine = Math.cos(pose.yaw);
  scratch[SOLVE_FORWARD] = forward;
  scratch[SOLVE_DOWN] = THIGH_LENGTH * Math.cos(upper) + SHIN_LENGTH * Math.cos(lower);
  footX[ANKLE_AT] = pose.x + cosine * across + sine * ahead;
  footZ[ANKLE_AT] = pose.z - sine * across + cosine * ahead;
}

/** The leg on `side` bends to put its ankle at `scratch[SOLVE_FORWARD]`, `[SOLVE_DOWN]` from its hip; one it cannot reach leaves it as it was. */
function reachAnkle(side: number): void {
  const forward = scratch[SOLVE_FORWARD]!;
  const down = scratch[SOLVE_DOWN]!;
  const reach = Math.sqrt(forward * forward + down * down);
  if (reach > THIGH_LENGTH + SHIN_LENGTH || reach < Math.abs(THIGH_LENGTH - SHIN_LENGTH) + NEGLIGIBLE_WEIGHT) return;
  scratch[SOLVE_UPPER] = THIGH_LENGTH;
  scratch[SOLVE_LOWER] = SHIN_LENGTH;
  solveTwoBone();
  const leg = legChannel(side, 0);
  channels[leg + LEG.swing] = scratch[SOLVE_LINE]! - scratch[SOLVE_OFFSET]!;
  channels[leg + LEG.knee] = scratch[SOLVE_BEND]!;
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
  let highest = 0;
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
    const rise = scratch[TREAD]! - pose.y;
    if (Math.abs(rise) < NEGLIGIBLE_RISE) continue;
    scratch[SOLVE_DOWN] = scratch[SOLVE_DOWN]! - rise;
    reachAnkle(side);
  }
}

/** `seatQuery[FOOT_RISE]` = how high (m) the ankle of slot `slot`'s foot stands over the floor with the foot turned over by `seatQuery[FOOT_TURN]`: on her own shoe, or (a sink with no tables) on the foot part's toe. */
function readFootRise(sink: PoseSink, slot: number): void {
  if (sink.seatAt !== undefined) {
    readFoot(sink.seatTables!, sink.seatAt(slot));
    return;
  }
  // Past a quarter turn the sole is on top: the ankle's height is the toe's reach alone.
  const over = seatQuery[FOOT_TURN]!;
  seatQuery[FOOT_RISE] = ANKLE_Y * Math.max(0, Math.cos(over)) + TOE_AHEAD * Math.sin(over);
}

/** With `plant`, each leg reaches its ankle to the floor `footZ` ahead of the hip (higher as `turnedOver` stands the foot on its toes): the knee bends as the pelvis sinks, the feet stay put. */
function solveLegs(sink: PoseSink, slot: number): void {
  const plant = Math.min(1, channels[CHANNEL.plant]!);
  if (plant <= NEGLIGIBLE_WEIGHT) return;
  channels[CHANNEL.plant] = plant;
  const hipY = HIP_Y - channels[CHANNEL.pelvisDrop]!;
  for (let side = 0; side < 2; side++) {
    const leg = legChannel(side, 0);
    scratch[SOLVE_UPPER] = THIGH_LENGTH;
    scratch[SOLVE_LOWER] = SHIN_LENGTH;
    scratch[SOLVE_FORWARD] = channels[leg + LEG.footZ]! - channels[CHANNEL.pelvisForward]!;
    // A foot turns over only as it is planted: the leg lifts the ankle for the turn by `plant` too, so a turn ahead of it puts the toes through the floor.
    const over = channels[leg + LEG.turnedOver]! * plant * plant;
    channels[leg + LEG.turnedOver] = over;
    seatQuery[FOOT_RISE] = ANKLE_Y;
    if (over !== 0) {
      seatQuery[FOOT_TURN] = over;
      readFootRise(sink, slot);
    }
    scratch[SOLVE_DOWN] = (hipY - seatQuery[FOOT_RISE]! - channels[leg + LEG.raise]!) / Math.cos(channels[leg + LEG.out]!);
    solveTwoBone();
    channels[leg + LEG.swing] = channels[leg + LEG.swing]! + plant * (scratch[SOLVE_LINE]! - scratch[SOLVE_OFFSET]! - channels[leg + LEG.swing]!);
    channels[leg + LEG.knee] = channels[leg + LEG.knee]! + plant * (scratch[SOLVE_BEND]! - channels[leg + LEG.knee]!);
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
    scratch[SOLVE_UPPER] = UPPER_ARM_LENGTH;
    scratch[SOLVE_LOWER] = FOREARM_LENGTH;
    // Taken off after, not chosen between two lengths: that choice boxes a double for every hand solved.
    if (side === HELD_SIDE) scratch[SOLVE_LOWER] = scratch[SOLVE_LOWER]! - scratch[HOLD_SHORT]!;
    scratch[SOLVE_FORWARD] = horizontal;
    scratch[SOLVE_DOWN] = SHOULDER_Y - HIP_Y - target.y;
    solveTwoBone();
    const held = Math.min(1, horizontal / SWEEP_HELD_RADIUS);
    const sweepWeight = weight * held * held * (3 - 2 * held);
    channels[arm + ARM.swing] = channels[arm + ARM.swing]! + weight * (scratch[SOLVE_LINE]! + scratch[SOLVE_OFFSET]! - channels[arm + ARM.swing]!);
    channels[arm + ARM.elbow] = channels[arm + ARM.elbow]! + weight * (-scratch[SOLVE_BEND]! - channels[arm + ARM.elbow]!);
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
 * the point in her own frame, through where she has stepped (`shift*`) and turned (`bodyYaw`).
 */
function reachForDoorPoint(side: number, door: HeldDoor, point: DoorPoint): void {
  const swing = scratch[REACH_OPENNESS]! * CAR_DOOR.openRad;
  const cosine = Math.cos(swing);
  const sine = Math.sin(swing);
  const fromHingeAcross = point.across - door.hinge.across;
  const fromHingeAlong = point.along - door.hinge.along;
  const swungAcross = door.hinge.across + fromHingeAcross * cosine - fromHingeAlong * sine;
  const swungAlong = door.hinge.along + fromHingeAlong * cosine + fromHingeAcross * sine;
  const toLeft = DRIVER_SIDE * (swungAlong + CAR_DOOR.behindSeat) - channels[CHANNEL.shiftSide]!;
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
    reachForDoorPoint(REAR_ARM, door, door.outsideHandle);
  }
  if (insideHandle > NEGLIGIBLE_WEIGHT) {
    scratch[REACH_WEIGHT] = insideHandle;
    reachForDoorPoint(FRONT_ARM, door, door.insideHandle);
  }
  if (outsidePanel > NEGLIGIBLE_WEIGHT) {
    scratch[REACH_WEIGHT] = outsidePanel;
    reachForDoorPoint(FRONT_ARM, door, door.outsidePanel);
  }
}

/** Seated, her fingertips lie this far (m) down a level thigh from the hip, a little above the knee, less the steeper it is (her arms are too short for a bar stool's), this far over the bone (the cloth and half a hand) and this far out from the middle line; the forearm rolls this much (rad) to turn the palm down. Tuned by eye. */
const LAP_ALONG = 0.38;
const LAP_OVER = 0.1;
const LAP_OUT = 0.11;
const PALM_DOWN = 1.2;

/** With `lap`, each hand reaches for the top of its own thigh as the legs have it, whatever the seat's height. */
function restHands(): void {
  const weight = channels[CHANNEL.lap]!;
  if (weight <= NEGLIGIBLE_WEIGHT) return;
  const hipY = HIP_Y - channels[CHANNEL.pelvisDrop]!;
  for (let side = 0; side < 2; side++) {
    const arm = armChannel(side, 0);
    const thigh = channels[legChannel(side, 0) + LEG.swing]!;
    const sine = Math.sin(thigh);
    const cosine = Math.cos(thigh);
    const along = -sine * LAP_ALONG;
    channels[arm + ARM.handZ] = channels[CHANNEL.pelvisForward]! - sine * along + cosine * LAP_OVER;
    channels[arm + ARM.handY] = hipY - cosine * along - sine * LAP_OVER;
    channels[arm + ARM.handOut] = LAP_OUT;
    channels[arm + ARM.hand] = Math.max(channels[arm + ARM.hand]!, weight);
    channels[arm + ARM.roll] = -sideSign(side) * PALM_DOWN * weight;
  }
}

/** The fingertips of the hand that holds something (both hands', of a load), by how it is carried (m): how far over the waist, ahead and out: a drink clear over a table, a gun held out, a phone at the ear, a broom's shaft and a load before the chest; what hangs leaves the arm to the walk. Tuned by eye, as `HOLD_ARM` holds a body's. */
const HOLD_HAND = {
  upright: { over: 0.28, ahead: 0.38, out: 0.2 },
  aimed: { over: 0.47, ahead: 0.6, out: 0.22 },
  ear: { over: EAR.up - HIP_Y, ahead: EAR.ahead, out: EAR.out },
  pole: { over: 0.2, ahead: 0.36, out: 0.22 },
  front: { over: 0.24, ahead: 0.44, out: 0.24 },
  hanging: null,
} as const satisfies Record<Carry, { over: number; ahead: number; out: number } | null>;
const HELD_SIDE = 1;

/** Whether the arm that holds something is posed by what it holds, not by a clip that moves it (`side: "held"`). */
const armHolds = (pose: ActivityPose): boolean => pose.held !== HELD.none && (pose.activity >= ACTIVITY_CODES || CLIP_SIDES[pose.activity] !== CLIP_SIDE.held);

/** The hand that holds something is where such a thing is carried; `PoseSmoothing` eases it there. */
function holdItem(pose: ActivityPose, sink: PoseSink, slot: number): void {
  scratch[HOLD_SHORT] = 0;
  if (!armHolds(pose)) return;
  const { carry, hands } = heldItem(pose.held);
  if (hands === 1 && !isWeapon(pose.held) && sink.armShort !== undefined) scratch[HOLD_SHORT] = sink.armShort(slot);
  const at = HOLD_HAND[carry];
  if (at === null) return;
  for (let side = HELD_SIDE; side > HELD_SIDE - hands; side--) {
    const arm = armChannel(side, 0);
    channels[arm + ARM.handY] = HIP_Y + at.over - channels[CHANNEL.pelvisDrop]!;
    channels[arm + ARM.handZ] = at.ahead;
    channels[arm + ARM.handOut] = at.out;
    channels[arm + ARM.hand] = 1;
    channels[arm + ARM.roll] = 0;
  }
}

/** The arm on its way from where a thing is held (`solveHands`) to her lips. */
function sip(pose: ActivityPose): void {
  const raised = armHolds(pose) && isTasted(pose.held) ? raisedAt(pose.use) : 0;
  if (raised <= 0) return;
  const arm = armChannel(HELD_SIDE, 0);
  const short = scratch[HOLD_SHORT]!;
  channels[arm + ARM.sweep] = channels[arm + ARM.sweep]! + raised * (SIP.sweep + short * SIP_SHORT.sweep - channels[arm + ARM.sweep]!);
  channels[arm + ARM.swing] = channels[arm + ARM.swing]! + raised * (SIP.swing + short * SIP_SHORT.swing - channels[arm + ARM.swing]!);
  channels[arm + ARM.twist] = channels[arm + ARM.twist]! + raised * (SIP.twist + short * SIP_SHORT.twist - channels[arm + ARM.twist]!);
  channels[arm + ARM.elbow] = channels[arm + ARM.elbow]! + raised * (SIP.elbow + short * SIP_SHORT.elbow - channels[arm + ARM.elbow]!);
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

/** Her gaze on top of the clip's head and torso (it looks at her partner itself), the head within its limits; what the two head turns ask past the neck's is the torso's, inside the gaze's own torso limit. */
function applyGaze(pose: ActivityPose): void {
  const turn = Math.max(-OVER_SHOULDER, Math.min(OVER_SHOULDER, channels[CHANNEL.headYaw]! + pose.gazeYaw));
  const neck = Math.max(-HEAD_YAW_LIMIT, Math.min(HEAD_YAW_LIMIT, turn));
  channels[CHANNEL.headYaw] = neck;
  channels[CHANNEL.torsoTwist] = channels[CHANNEL.torsoTwist]! + Math.max(-TORSO_YAW_LIMIT, Math.min(TORSO_YAW_LIMIT, pose.gazeTorso + turn - neck));
  channels[CHANNEL.headPitch] = Math.max(-PITCH_LIMIT, Math.min(PITCH_LIMIT, channels[CHANNEL.headPitch]! + pose.gazePitch));
}

/** Slot `slot` of `sink` posed as `pose` says: the walk or stand, with her activity's clip blended over it; with `smoothing`, civilian `civilian`'s pose does not snap when her activity or her walk changes. Allocates nothing. */
export function poseActivity(sink: PoseSink, slot: number, pose: ActivityPose, smoothing?: PoseSmoothing, civilian = 0): void {
  fillBase(pose);
  const code = pose.activity;
  if (code < ACTIVITY_CODES && CLIP_TRACK_COUNT[code]! > 0) applyClip(code, pose);
  const seatAt = sink.seatAt !== undefined && isSittingOrRising(pose.activity) && onStoopTread(pose) ? sink.seatAt(slot) : -1;
  if (seatAt >= 0) {
    readSeatFor(sink, seatAt, LEVEL_THIGHS);
    scratch[SEATED_DEPTH] = seatQuery[SEAT_DEPTH]!;
    scratch[ON_STOOP_SEAT] = 1;
  } else {
    scratch[SEATED_DEPTH] = THIGH_HALF_THICKNESS;
    scratch[ON_STOOP_SEAT] = 0;
  }
  seatPelvis(pose);
  if (pose.onSpur) {
    readClimb(pose);
    plantOnTreads(pose);
    levelClimbingFeet();
  }
  if (pose.gazed && !isAtCarDoor(pose.activity)) applyGaze(pose);
  solveLegs(sink, slot);
  const seated = channels[CHANNEL.seat]! > NEGLIGIBLE_WEIGHT;
  if (!pose.onSpur && (seated || getsOnOrOffStoop(pose.activity))) {
    plantOnTreads(pose, true);
    if (seated && seatAt >= 0) settleOnTread(pose, sink, slot, seatAt);
  }
  reachForDoor(pose);
  restHands();
  holdItem(pose, sink, slot);
  solveHands();
  sip(pose);
  if (!pose.gazed) lookAtPartner(pose);
  // Feet a clip plants have stopped walking: a clip begins in the walk's pose and plants them a frame later, which is eased as a stop is.
  smoothing?.apply(civilian, pose.activity, pose.speed > WALKING_ABOVE && channels[CHANNEL.plant]! < 1 ? 1 : 0, channels, pose.held);
  renderRig(sink, slot, pose, channels);
}
