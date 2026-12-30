import { BODY_BUST, bodyPositions, bodyShare } from "./dummy-bodies.ts";
import { archFeet } from "./dummy-curves.ts";
import { smooth, type Fit } from "./dummy-rig.ts";
import { JOINTS } from "./ragdoll-body.ts";

/** The three baked bodies as the rig's: their bones' shares of the skin, and what is done to them at load (her feet arched onto heels, the fingers curled). */

const RIG_ANKLE_Y = JOINTS[10][3];
export const RIG_NECK_Y = JOINTS[0][3];

/** An adult hand, wrist crease to fingertip (m): the wrist is this far back along the arm from the fitted fingertip. */
export const HAND_LENGTH = 0.19;
/**
 * The thigh's weight climbs from 0 at `HIP_TOP` to 1 at `HIP_BOTTOM` (m; the hip joint sits in the middle). The crotch's
 * centre is lifted by `CROTCH_LIFT` into the torso's side of that over `CROTCH_WIDTH` of |x|, so the two legs do not tear the fork apart.
 */
const HIP_TOP = 0.92;
const HIP_BOTTOM = 0.76;
const CROTCH_LIFT = 0.06;
const CROTCH_WIDTH = 0.1;
/** The thigh's weight at height `y` (m) and distance `out` (m) from the centre line: the body's blend from the torso into the thigh, which a garment hung over the hips follows too. */
export const hipShare = (y: number, out: number): number => smooth(HIP_TOP, HIP_BOTTOM, y + CROTCH_LIFT * (1 - smooth(0, CROTCH_WIDTH, out)));
/** The ankle's blend half width (m): the shoe's weight climbs across it; the trouser hem over the shoe rides it. */
const ANKLE_HALF_BAND = 0.04;
/** The blend's middle stands this far (m) above the ankle joint: the trouser hem over the shoe's collar rides the foot part of the way, so a bent ankle cannot swing its rim under the sole. */
const ANKLE_RISE = 0.02;
/** The foot's share (0..1) of a point at height `y` (m) on the leg, the shin's the rest: the body and a shoe over the ankle blend alike, so no ankle bend pulls one through the other. */
export const ankleShare = (y: number): number => smooth(RIG_ANKLE_Y + ANKLE_RISE + ANKLE_HALF_BAND, RIG_ANKLE_Y + ANKLE_RISE - ANKLE_HALF_BAND, y);
/**
 * The head's weight climbs over `NECK_FROM`..`NECK_TO` (m) in a height that sheds `NECK_SLANT` m per metre of |x| beyond the
 * neck's half width `NECK_HALF_WIDTH`, so the trapezius beside the neck never rides the head while the jaw is rigid on it, and
 * `NAPE_SLANT` m per metre behind `NAPE_FROM_Z`: the nape bends higher than the throat, so a collar lies still on it.
 */
const NECK_FROM = 1.4;
const NECK_TO = 1.5;
const NECK_HALF_WIDTH = 0.07;
const NECK_SLANT = 1.2;
const NAPE_FROM_Z = 0.02;
const NAPE_SLANT = 0.5;
/** How much higher (m) the neck bends `z` m ahead of the rig's middle than at its throat. */
const napeRise = (z: number): number => NAPE_SLANT * Math.max(0, NAPE_FROM_Z - z);
/** The head's share (0..1) of the neck's skin at height `y` (m), distance `out` (m) from the centre line and `z` (m) ahead, the torso's the rest: a collar over it blends alike. */
export const neckShare = (y: number, out: number, z: number): number => smooth(NECK_FROM, NECK_TO, y - NECK_SLANT * Math.max(0, out - NECK_HALF_WIDTH) - napeRise(z));
/** Her long hair hangs outside that blend: its share climbs over a band a little lower and wider and on a gentler slant, so its ends lie still on her shoulders and its strands are not wrung as tight as the skin. */
const HAIR_FROM = 1.39;
const HAIR_TO = 1.49;
const HAIR_SLANT = 0.5;
/** The head's share (0..1) of her long hair at height `y` (m), distance `out` (m) from the centre line and `z` (m) ahead, the torso's the rest. */
export const hairShare = (y: number, out: number, z: number): number => smooth(HAIR_FROM, HAIR_TO, y - HAIR_SLANT * Math.max(0, out - NECK_HALF_WIDTH) - napeRise(z));
/** The fingers (m above the fitted fingertip) curl toward the palm, `FINGER_CURL` rad at the tip: the reference's relaxed hands. */
const FINGERS = 0.09;
const FINGER_CURL = 1.15;
/** The radius (m) of the arc they lie on at rest. */
export const FINGER_REST_BEND = FINGERS / FINGER_CURL;
/** The hand's middle at its knuckles is read off its skin this close (m) to their height. */
const KNUCKLE_BAND = 0.012;

/** Which half of the body vertex `v` of `rest` is on: -1 for x < 0. */
export const sideOf = (rest: Float32Array, v: number): number => (rest[v * 3]! < 0 ? -1 : 1);

const armShare = bodyShare("arm");
const elbowShare = bodyShare("elbow");

/** `rest` with its bones' shares: the baked ones and those that go by height. */
function fitOf(rest: Float32Array): Fit {
  const count = armShare.length;
  const [hipWeight, neckWeight] = [new Float32Array(count), new Float32Array(count)];
  let fingertipY = Infinity;
  for (let i = 0; i < count; i++) {
    const [out, y, z] = [Math.abs(rest[i * 3]!), rest[i * 3 + 1]!, rest[i * 3 + 2]!];
    hipWeight[i] = armShare[i]! > 0 ? 0 : hipShare(y, out);
    neckWeight[i] = armShare[i]! > 0 ? 0 : neckShare(y, out, z);
    if (armShare[i]! >= 1) fingertipY = Math.min(fingertipY, y);
  }
  return { rest, shoulderWeight: armShare, elbowWeight: elbowShare, hipWeight, neckWeight, fingertipY, knuckle: [0, 0] };
}

/**
 * `fit`'s fingers bent in place toward the palms (in, toward the thighs), the hand below the knuckles laid round an arc so every
 * vertex keeps its distance along it; `fingertipY`, and so the wrist, stays the straight hand's.
 */
function curlFingers(fit: Fit): Fit {
  const [rest, knuckle, radius] = [fit.rest, fit.fingertipY + FINGERS, FINGER_REST_BEND];
  const [sum, count] = [[0, 0], [0, 0]];
  for (let i = 0; i < fit.shoulderWeight.length; i++) {
    if (fit.shoulderWeight[i]! < 1 || Math.abs(rest[i * 3 + 1]! - knuckle) > KNUCKLE_BAND) continue;
    const hand = rest[i * 3]! < 0 ? 0 : 1;
    sum[hand] += rest[i * 3]!;
    count[hand]++;
  }
  for (let i = 0; i < fit.shoulderWeight.length; i++) {
    if (fit.shoulderWeight[i]! < 1 || rest[i * 3 + 1]! >= knuckle) continue;
    const side = rest[i * 3]! < 0 ? -1 : 1;
    const pivot = sum[(side + 1) / 2]! / count[(side + 1) / 2]!;
    const [arc, angle] = [radius + side * (rest[i * 3]! - pivot), (knuckle - rest[i * 3 + 1]!) / radius];
    rest[i * 3] = pivot + side * (arc * Math.cos(angle) - radius);
    rest[i * 3 + 1] = knuckle - arc * Math.sin(angle);
  }
  fit.knuckle = [sum[1]! / count[1]!, knuckle];
  return fit;
}

const woman = curlFingers(fitOf(bodyPositions("slenderWoman")));
archFeet(woman.rest);
const man = curlFingers(fitOf(bodyPositions("slenderMan")));
const portly = curlFingers(fitOf(bodyPositions("obeseMan")));
const fits = { man, woman, portly };
/** The three baked bodies as they stand (computed once, on load). */
export function restFits(): { man: Fit; woman: Fit; portly: Fit } {
  return fits;
}

/** The owner's "about 25-30%" bigger, still round bust: its footprint grows by the cube root. */
const BUST_VOLUME = 1.28;
/** Her bust: each orb's centre across (x) and up her chest, the chest wall's z behind it, its tip's, and how far (m) from its centre its weight on the chest is gone. */
export const BUST = { ...BODY_BUST, r: 0.13 * BUST_VOLUME ** (1 / 3) } as const;
