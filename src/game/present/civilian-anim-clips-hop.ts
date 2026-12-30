import { HOP } from "../ai/openworld-crime/hurdles.ts";
import { CHANNEL, MAIN, OTHER } from "./civilian-anim-channels.ts";
import { armPart, type ClipSpec, hold, legPart, track, type TrackSpec } from "./civilian-anim-tracks.ts";
import { HIP_Y } from "./civilian-anim-rig.ts";
import { GAIT } from "./walker-gait.ts";
import { HANDS, HIPS, LAND, LEAP, STANDING } from "./walker-leap-moves.ts";
import { GRIP_IN, GRIP_OUT_LEANING, LeapPose, PALM_OVER } from "./walker-leap-pose.ts";
import { OFF_EDGE, OVER, OVER_ON_HAND, PAST_EDGE } from "./walker-leap-plan.ts";
import { Leap } from "./walker-leap.ts";
import { smoothstep } from "./walker-math.ts";
import { Reach } from "./walker-reach.ts";

/** The player's leap is read this often a second, and a key set every so many readings. */
const READ_HZ = 480;
const KEY_EVERY = 12;
/** The rail (m) each clip is read over; how high she goes follows the one before her (`ofFloor`). */
const RAIL = { hop: 0.45, vault: 0.9 } as const;
/** A crowd's hand is led by its fingers' ends, which hang this far (m) under a palm laid on the rail. */
const FINGERS = 0.08;
/** With her knees up she passes this much (m) higher than he does: her feet are blended in from her run and hang a little. */
const CLEAR = 0.05;
/** Her hand is on its way to the rail from this far (m) before its near edge, on it from the next to the third, and back at her side by the last. */
const HAND_AT = [-0.85, -0.45, 0.15, 0.45] as const;

/** A crowd's figure goes over a rail as the player does: his own vault (`LeapPose`), read once along the way of `HOP`, a key a reading, by how far she has come and not by the time, so whoever is slower takes longer. `over`: how far (m) his torso passes over the top. */
function overRail(rail: number, over: number, onHand: boolean): ClipSpec {
  const leap = new Leap(new Reach());
  leap.kind = LEAP.vault;
  leap.hands = HANDS.both;
  leap.top = leap.rise = rail;
  leap.from[1] = STANDING;
  const pose = new LeapPose();
  const joints = new Float64Array(GAIT.COUNT);
  const rates = new Float64Array(GAIT.COUNT);
  const upright = [0, 0, 0, 1];
  const keys = new Map<number, number[]>();
  const key = (channel: number, seconds: number, value: number): void => void (keys.get(channel) ?? keys.set(channel, []).get(channel)!).push(seconds, value);
  const up: number[] = [];
  const last = Math.round(((HOP.before + HOP.after) / HOP.pace) * READ_HZ);
  for (let read = 0; read <= last; read++) {
    const seconds = read / READ_HZ;
    const past = seconds * HOP.pace - HOP.before;
    leap.along = past;
    leap.phase = past < -OFF_EDGE ? "way" : past < PAST_EDGE ? "cross" : "air";
    const falls = Math.max(0, (past - PAST_EDGE) / (HOP.after - PAST_EDGE));
    const risen = smoothstep((past + HOP.before) / (HOP.before - OFF_EDGE)) * (1 - falls * falls);
    const bent = falls * falls * (STANDING - LAND);
    const high = STANDING + risen * (rail + over - STANDING) - bent;
    leap.speed[1] = leap.phase === "air" ? (high - leap.at[1]!) * READ_HZ : 0;
    leap.speed[2] = HOP.pace;
    leap.at[1] = high;
    leap.above = Math.max(0, high - LAND);
    pose.hold(1 / READ_HZ, leap, upright, 0, joints, rates);
    if (read % KEY_EVERY !== 0 && read !== last) continue;
    // His joints turn on a torso that leans; hers hang from hips that do not.
    const { pitch, roll } = pose;
    key(CHANNEL.torsoPitch, seconds, pitch);
    key(CHANNEL.torsoRoll, seconds, roll);
    key(CHANNEL.headPitch, seconds, joints[GAIT.NECK_NOD]!);
    key(CHANNEL.pelvisDrop, seconds, HIP_Y - STANDING - risen * (over - STANDING) + bent + HIPS * Math.cos(pitch) * Math.cos(roll));
    up.push(seconds, -risen);
    for (const group of [MAIN, OTHER]) {
      const out = group === MAIN ? -1 : 1;
      key(legPart(group, "swing"), seconds, joints[GAIT.HIP_L + group]! + pitch);
      key(legPart(group, "knee"), seconds, joints[GAIT.KNEE_L + group]!);
      key(legPart(group, "out"), seconds, out * (joints[GAIT.ROLL_L + group]! + roll));
      key(armPart(group, "swing"), seconds, joints[GAIT.ARM_L + group]!);
      key(armPart(group, "out"), seconds, out * joints[GAIT.ARM_ROLL_L + group]!);
      key(armPart(group, "elbow"), seconds, joints[GAIT.ELBOW_L + group]!);
    }
    if (onHand) key(armPart(MAIN, "handZ"), seconds, GRIP_IN - past);
  }
  const tracks: TrackSpec[] = Array.from(keys, ([channel, pairs]) => track(channel, ...pairs));
  tracks.push({ ...track(CHANNEL.pelvisDrop, ...up), ofFloor: true, onTop: true });
  // Off the ground a foot follows its shin: turned over its toes as her run left it, it hung into the rail.
  for (const group of [MAIN, OTHER]) tracks.push(hold(legPart(group, "rolled"), 0));
  if (onHand) {
    const [leaves, on, off, back] = HAND_AT.map((past) => (past + HOP.before) / HOP.pace) as [number, number, number, number];
    tracks.push(track(armPart(MAIN, "hand"), leaves, 0, on, 1, off, 1, back, 0), hold(armPart(MAIN, "handOut"), GRIP_OUT_LEANING));
    tracks.push({ ...hold(armPart(MAIN, "handY"), 1), ofFloor: true }, { ...hold(armPart(MAIN, "handY"), PALM_OVER - FINGERS), onTop: true });
  }
  return { blendIn: 0.07, blendOut: 0.16, side: "right", tracks };
}

/** Over something low with her knees up, and over something higher leaning on a hand, her legs by on the other side. */
export const HOP_CLIP = overRail(RAIL.hop, OVER + CLEAR, false);
export const VAULT_CLIP = overRail(RAIL.vault, OVER_ON_HAND, true);
