import { ARM, armChannel, CHANNEL, LEG, legChannel, MAIN, OTHER } from "./civilian-anim-channels.ts";
import { POSE_ARM_OUT } from "./civilian-art-constants.ts";

/** A key: seconds into the clip (or its period) and the channel's value then; values ease between keys. */
type Key = readonly [time: number, value: number];
/**
 * One channel over time. A track with a `period` repeats it (first and last value equal); `aboveSurface` adds the seat or counter height to a hand's `handY`; `ofFloor`: the keys are shares of a car's floor
 * height (`ActivityPose.floor`); `onTop`: the value is added to what the walk and the tracks before it made of the channel, not put in its place; `when`: the track is there only while she has a partner, only
 * while there is a seat under her (then in full, through the clip's blends too: she sat before it and sits after it), or only as she sits down or gets up on a floor or on a stoop's steps.
 */
type When = "partner" | "seated" | "floor" | "steps";
export type TrackSpec = { channel: number; keys: readonly Key[]; period?: number; aboveSurface?: true; ofFloor?: true; onTop?: true; when?: When };
/**
 * A clip blends in over `blendIn` and out over `blendOut` seconds from the walk or stand it runs on, tracks authored for a main
 * side: the side the partner is on (`side: "partner"`), her right (-x) always (`"right"`), the hand that holds things (+x) while something is in it (`"held"`: the clip itself moves what she holds) or always
 * (`"left"`), else her dominant one. Channels no track names keep the walk. A clip that `stands` is done on her feet: it leaves her hips and legs to her walk while she goes, and her own bearing shows through it.
 * With a `beat` (s) every person's loops run at one pace, a whole number of beats apart.
 */
export type ClipSpec = { blendIn: number; blendOut: number; side?: "partner" | "right" | "held" | "left"; stands?: true; beat?: number; tracks: readonly TrackSpec[] };

const keys = (...pairs: number[]): Key[] => {
  const out: Key[] = [];
  for (let at = 0; at < pairs.length; at += 2) out.push([pairs[at]!, pairs[at + 1]!]);
  return out;
};
export const track = (channel: number, ...pairs: number[]): TrackSpec => ({ channel, keys: keys(...pairs) });
export const hold = (channel: number, value: number): TrackSpec => track(channel, 0, value);
/** `spec` played `seconds` later (sooner when negative: what is over by then is where it left off). */
export const later = (seconds: number, spec: TrackSpec): TrackSpec => ({ ...spec, keys: spec.keys.map(([time, value]): Key => [time + seconds, value]) });
export const loop = (channel: number, period: number, ...pairs: number[]): TrackSpec => ({ channel, period, keys: keys(...pairs) });
export const armPart = (group: number, field: keyof typeof ARM): number => armChannel(group, ARM[field]);
export const legPart = (group: number, field: keyof typeof LEG): number => legChannel(group, LEG[field]);
export const bothArms = (field: keyof typeof ARM, make: (channel: number) => TrackSpec): TrackSpec[] => [make(armPart(MAIN, field)), make(armPart(OTHER, field))];

/**
 * `plant` so far past 1 (`solveLegs` caps it) that the feet are planted from the first frame of a clip's blend to the last, however little of the clip that frame holds: planted by the blend's own share, the hips sink faster
 * than the legs bend and the shoes go through the floor; let go while the clip still runs, a walker's feet jump to her stride in a frame (`PoseSmoothing` eases only what a change of clip does).
 */
export const PLANTED_THROUGHOUT = 1e9;

/** How long (s) most clips take to blend in or out; `settling`: one she eases her whole weight into, on planted feet or a knee. */
export const BLEND = { usual: 0.3, gentle: 0.4, settling: 0.7 } as const;

/** An arm by its joints (rad): forward is negative, out and twist outward positive, the elbow's bend negative. */
export type ArmPose = readonly [swing: number, out: number, twist: number, elbow: number];
/** An arm hanging at rest beside her. */
export const HANGING: ArmPose = [0, POSE_ARM_OUT, -0.1, -0.14];
/** The arm channel of each place in an `ArmPose`. */
const ARM_JOINTS = [ARM.swing, ARM.out, ARM.twist, ARM.elbow] as const;

/** Arm `group` from one pose to the next, each reached at its time and eased between; with a `period` it repeats. */
export const armThrough = (group: number, period: number | null, ...stops: readonly (readonly [time: number, pose: ArmPose])[]): TrackSpec[] =>
  ARM_JOINTS.map((field, joint) => {
    const pairs = stops.flatMap(([time, pose]) => [time, pose[joint]!]);
    const channel = armChannel(group, field);
    return period === null ? track(channel, ...pairs) : loop(channel, period, ...pairs);
  });
export const armHeld = (group: number, pose: ArmPose): TrackSpec[] => armThrough(group, null, [0, pose]);
export const only = (when: When, specs: readonly TrackSpec[]): TrackSpec[] => specs.map((spec) => ({ ...spec, when }));

/** A seated civilian's feet (m ahead of the hips, main side then other), her back, and the arms (rad: the guards' seated ones) her hands go to and come from her thighs by (`lap`). */
export const SEATED_FOOT_Z = [0.3, 0.26] as const;
export const SEATED_PITCH = 0.05;
export const IN_LAP: ArmPose = [-0.35, POSE_ARM_OUT, 0, -0.9];
/** The seated body every sit clip holds: the pelvis on the seat, the feet on the floor. */
export const seated = (): TrackSpec[] => [
  hold(CHANNEL.seat, 1),
  hold(CHANNEL.plant, 1),
  hold(legPart(MAIN, "footZ"), SEATED_FOOT_Z[0]),
  hold(legPart(OTHER, "footZ"), SEATED_FOOT_Z[1]),
];

/** A breath (s) at rest, and how far it lifts the chest back (rad) and the arms out. */
const BREATH_SECONDS = 4.1;
const BREATH_CHEST = 0.018;
const BREATH_ARMS = 0.02;
/** She breathes, whatever else she does: `depth` times a standing person's breath. Named last in a clip, over its other tracks. */
export const breath = (depth = 1): TrackSpec[] => {
  const drawn = (channel: number, most: number): TrackSpec => ({ ...loop(channel, BREATH_SECONDS, 0, 0, 1.6, most, 2, most, BREATH_SECONDS, 0), onTop: true });
  return [drawn(CHANNEL.torsoPitch, -BREATH_CHEST * depth), drawn(CHANNEL.headPitch, 0.7 * BREATH_CHEST * depth), ...bothArms("out", (channel) => drawn(channel, BREATH_ARMS * depth))];
};

/** Her weight on one foot and then the other, on planted feet: the hips go `side` m toward the main one, the chest leans back over the other. */
export const weightShift = (period: number, ...stops: readonly (readonly [time: number, side: number])[]): TrackSpec[] => [
  hold(CHANNEL.plant, PLANTED_THROUGHOUT),
  loop(CHANNEL.pelvisSide, period, ...stops.flat()),
  loop(CHANNEL.torsoRoll, period, ...stops.flatMap(([time, side]) => [time, -1.5 * side])),
];
