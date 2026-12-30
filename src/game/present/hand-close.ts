import type * as THREE from "three";
import { hypot2 } from "../kernel/physics-core.js";
import { PALM_OUT, PALM_UP } from "../world/openworld/held-items.ts";
import { FINGER_REST_BEND, restFits } from "./dummy-fit.ts";
import { BUILD } from "./dummy-rig.ts";
import { smoothstep } from "./walker-math.ts";

/**
 * The hand that holds something closes round it: its fingers bend round the thing's radius (`HeldItem.round`) in place of their loose curl, its thumb lies across it from the other
 * side, and skin that would be inside it lies on it. One rule for the shader (`closeHandGlsl`) and for the CPU's twin of it (`closeHand`).
 */

/** The hand that holds things is this part (`PARTS`). */
export const HOLDING = 5;
/** Texels of the pose row whose fourth float, which a part's place leaves free, says how the hand is closed (`DummyMesh.closeHand`): round what radius (m), and how the thing's axis leans in the hand: that much out and up for each metre toward the thumb. */
export const CLOSED_AT = 2 * HOLDING;
export const LEAN_OUT_AT = CLOSED_AT - 2;
export const LEAN_UP_AT = CLOSED_AT - 4;
/** Half a finger's and half a thumb's thickness (m); and a fist is never smaller inside than this radius (m), or its fingertips would come out of the palm. */
const HALF_FINGER = 0.0135;
const HALF_THUMB = 0.0105;
const LEAST_FIST = 0.0175;
/** A finger has followed the thing's lean out of the palm's line once it has bent this far (rad). */
const FOLLOWS_BY = 0.6;
/** The thumb of the resting hand, measured: it leaves the hand this far (m) ahead of the arm's middle, its own middle this far in from the palm there, and for each metre on it goes that much farther in and down. */
const THUMB_FROM = 0.055;
const THUMB_IN = 0.019;
const THUMB_SLANTS_IN = 0.5;
const THUMB_SLANTS_DOWN = 0.45;
/** It bends across the hand on an arc of this radius (m) until it has turned this far (rad), and is wholly on its new way this far (m) from where it leaves the hand. */
const THUMB_BEND = 0.018;
const THUMB_TURN = 1.75;
const THUMB_EASE = 0.012;
/** No finger has skin this far (m) over its knuckles. */
const OVER_KNUCKLES = 0.004;

/** The holding hand of a build at rest (m, out from the middle line and up): where its fingers begin, the middle of its palm's skin, and how far over that its thumb leaves it. */
type Hand = { readonly knuckle: readonly [number, number]; readonly palm: readonly [number, number]; readonly thumbUp: number };

const fits = restFits();
/** A palm's middle is this far (m) over the knuckles in every build. */
const PALM_OVER = PALM_UP - fits.man.knuckle[1];
const HANDS: { readonly [build in "man" | "woman" | "portly"]: Hand } = {
  man: { knuckle: fits.man.knuckle, palm: [PALM_OUT, PALM_UP], thumbUp: 0.04 },
  woman: { knuckle: fits.woman.knuckle, palm: [PALM_OUT - 0.018, fits.woman.knuckle[1] + PALM_OVER], thumbUp: 0.028 },
  portly: { knuckle: fits.portly.knuckle, palm: [PALM_OUT - 0.013, fits.portly.knuckle[1] + PALM_OVER], thumbUp: 0.034 },
};

/** What the node graph of the closing hand (`dummy-body-nodes.ts`) reads of this file. */
export const HAND_LOOK = {
  restBend: FINGER_REST_BEND,
  halfFinger: HALF_FINGER,
  halfThumb: HALF_THUMB,
  leastFist: LEAST_FIST,
  followsBy: FOLLOWS_BY,
  thumb: { from: THUMB_FROM, inward: THUMB_IN, slantsIn: THUMB_SLANTS_IN, slantsDown: THUMB_SLANTS_DOWN, bend: THUMB_BEND, turn: THUMB_TURN, ease: THUMB_EASE },
  overKnuckles: OVER_KNUCKLES,
  hands: HANDS,
} as const;

const handOf = (flags: number): Hand => ((flags & BUILD.WOMAN) !== 0 ? HANDS.woman : (flags & BUILD.PORTLY) !== 0 ? HANDS.portly : HANDS.man);

/** The middle of the holding palm's skin of a body of build `flags` as it stands at rest, into `out`. */
export function palmRest(flags: number, out: THREE.Vector3): THREE.Vector3 {
  const { palm } = handOf(flags);
  return out.set(palm[0], palm[1], 0);
}

/** How much shorter (m) the arm of a body of build `flags` is than the rig's, which is the man's. */
export function armShort(flags: number): number {
  return handOf(flags).palm[1] - PALM_UP;
}

/** Rest point `v` (m) of the holding hand of a body of build `flags`, closed round something `round` m in radius whose axis leans by `leanOut` and `leanUp`, in place. */
export function closeHand(v: THREE.Vector3, flags: number, round: number, leanOut: number, leanUp: number): void {
  const hand = handOf(flags);
  const { palm } = hand;
  const grip = Math.max(round, LEAST_FIST);
  if (v.z > THUMB_FROM && v.y > hand.knuckle[1] + OVER_KNUCKLES) closeThumb(v, hand, grip, leanOut, leanUp);
  else closeFinger(v, hand, grip, leanOut, leanUp);
  const fromX = v.x - (palm[0] - grip + leanOut * v.z);
  const fromY = v.y - (palm[1] + leanUp * v.z);
  const from = hypot2(fromX, fromY);
  if (from >= round || from === 0) return;
  v.x += fromX * (round / from - 1);
  v.y += fromY * (round / from - 1);
}

function closeFinger(v: THREE.Vector3, { knuckle, palm }: Hand, grip: number, leanOut: number, leanUp: number): void {
  // The finger straight again: how high, and how far out from its middle line.
  let y = v.y;
  let out = v.x - knuckle[0];
  if (v.y < knuckle[1]) {
    const across = out + FINGER_REST_BEND;
    const down = knuckle[1] - v.y;
    y = knuckle[1] - Math.atan2(down, across) * FINGER_REST_BEND;
    out = hypot2(across, down) - FINGER_REST_BEND;
  }
  const bend = grip + HALF_FINGER;
  const middle = palm[1] + leanUp * v.z;
  const angle = Math.max(0, (middle - y) / bend);
  v.x = knuckle[0] - bend + (bend + out) * Math.cos(angle) + leanOut * v.z * Math.min(1, angle / FOLLOWS_BY);
  v.y = Math.max(y, middle) - (bend + out) * Math.sin(angle);
}

/** The thumb turns across the hand and goes round the thing on the wrist's side, opposite the fingers. */
function closeThumb(v: THREE.Vector3, { palm, thumbUp }: Hand, grip: number, leanOut: number, leanUp: number): void {
  const along = v.z - THUMB_FROM;
  const aside = v.x - (palm[0] - THUMB_IN - THUMB_SLANTS_IN * along);
  const over = v.y - (palm[1] + thumbUp - THUMB_SLANTS_DOWN * along);
  const turn = Math.min(THUMB_TURN, along / THUMB_BEND);
  const straight = along - THUMB_BEND * turn;
  const z = THUMB_FROM + THUMB_BEND * Math.sin(turn) + straight * Math.cos(turn) + aside * Math.sin(turn);
  const round = THUMB_BEND * (1 - Math.cos(turn)) + straight * Math.sin(turn) - aside * Math.cos(turn);
  const baseOut = grip - THUMB_IN - leanOut * THUMB_FROM;
  const baseUp = thumbUp - leanUp * THUMB_FROM;
  const from = hypot2(baseOut, baseUp);
  const lies = grip + HALF_THUMB;
  const away = from + (lies - from) * (turn / THUMB_TURN) + over;
  const angle = Math.atan2(baseUp, baseOut) + round / lies;
  const share = smoothstep(Math.min(1, along / THUMB_EASE));
  v.x += share * (palm[0] - grip + leanOut * z + away * Math.cos(angle) - v.x);
  v.y += share * (palm[1] + leanUp * z + away * Math.sin(angle) - v.y);
  v.z += share * (z - v.z);
}

const float = (value: number): string => value.toFixed(6);
const point = (at: readonly [number, number]): string => `vec2(${at.map(float).join(", ")})`;
/** A build's own value of a hand in the shader. */
const byBuild = (value: (hand: Hand) => string): string => `((flags & ${BUILD.WOMAN}) != 0 ? ${value(HANDS.woman)} : ((flags & ${BUILD.PORTLY}) != 0 ? ${value(HANDS.portly)} : ${value(HANDS.man)}))`;

/** `closeHand` for a vertex shader, the normal turned with the fingers and the thumb. */
export const closeHandGlsl = (): string => /* glsl */ `
void dollCloseFinger(inout vec3 p, inout vec3 n, vec2 knuckle, vec2 palm, float grip, vec2 lean) {
  float y = p.y;
  float away = p.x - knuckle.x;
  float curled = 0.0;
  if (p.y < knuckle.y) {
    vec2 across = vec2(away + ${float(FINGER_REST_BEND)}, knuckle.y - p.y);
    curled = atan(across.y, across.x);
    y = knuckle.y - curled * ${float(FINGER_REST_BEND)};
    away = length(across) - ${float(FINGER_REST_BEND)};
  }
  float bend = grip + ${float(HALF_FINGER)};
  float middle = palm.y + lean.y * p.z;
  float angle = max(0.0, (middle - y) / bend);
  p.xy = vec2(knuckle.x - bend + (bend + away) * cos(angle) + lean.x * p.z * min(1.0, angle / ${float(FOLLOWS_BY)}), max(y, middle) - (bend + away) * sin(angle));
  float turned = angle - curled;
  n.xy = vec2(n.x * cos(turned) + n.y * sin(turned), n.y * cos(turned) - n.x * sin(turned));
}
void dollCloseThumb(inout vec3 p, inout vec3 n, vec2 palm, float up, float grip, vec2 lean) {
  float along = p.z - ${float(THUMB_FROM)};
  float aside = p.x - (palm.x - ${float(THUMB_IN)} - ${float(THUMB_SLANTS_IN)} * along);
  float over = p.y - (palm.y + up - ${float(THUMB_SLANTS_DOWN)} * along);
  float turn = min(${float(THUMB_TURN)}, along / ${float(THUMB_BEND)});
  float straight = along - ${float(THUMB_BEND)} * turn;
  float z = ${float(THUMB_FROM)} + ${float(THUMB_BEND)} * sin(turn) + straight * cos(turn) + aside * sin(turn);
  float around = ${float(THUMB_BEND)} * (1.0 - cos(turn)) + straight * sin(turn) - aside * cos(turn);
  vec2 base = vec2(grip - ${float(THUMB_IN)}, up) - lean * ${float(THUMB_FROM)};
  float lies = grip + ${float(HALF_THUMB)};
  float away = mix(length(base), lies, turn / ${float(THUMB_TURN)}) + over;
  float angle = atan(base.y, base.x) + around / lies;
  float share = smoothstep(0.0, ${float(THUMB_EASE)}, along);
  vec2 outward = vec2(cos(angle), sin(angle));
  vec2 onward = vec2(-outward.y, outward.x);
  p = mix(p, vec3(vec2(palm.x - grip, palm.y) + lean * z + away * outward, z), share);
  vec3 turned = vec3(n.y * outward + (n.z * sin(turn) - n.x * cos(turn)) * onward, n.z * cos(turn) + n.x * sin(turn));
  n = normalize(mix(n, turned, share));
}
void dollCloseHand(inout vec3 p, inout vec3 n, int flags, float radius, vec2 lean) {
  vec2 knuckle = ${byBuild((hand) => point(hand.knuckle))};
  vec2 palm = ${byBuild((hand) => point(hand.palm))};
  float grip = max(radius, ${float(LEAST_FIST)});
  if (p.z > ${float(THUMB_FROM)} && p.y > knuckle.y + ${float(OVER_KNUCKLES)}) dollCloseThumb(p, n, palm, ${byBuild((hand) => float(hand.thumbUp))}, grip, lean);
  else dollCloseFinger(p, n, knuckle, palm, grip, lean);
  vec2 from = p.xy - (vec2(palm.x - grip, palm.y) + lean * p.z);
  float gap = length(from);
  if (gap < radius && gap > 0.0) p.xy += from * (radius / gap - 1.0);
}`;
