import { BODY_VERTICES, bodyIndex } from "./dummy-bodies.ts";
import { restFits, RIG_NECK_Y } from "./dummy-fit.ts";
import type { Fit } from "./dummy-rig.ts";
import { once } from "../kernel/scalar.ts";

/** A fitted body's head, measured: chin, crown and rings, and where the face, the hairline and a cap's rim sit on it. */

/** The head of a fitted body: chin and crown heights and, from the chin up, rings (y, half width in x, half depth, z of the middle) over the vertices that ride the head bone alone. */
export type Head = { chin: number; top: number; rings: readonly (readonly [number, number, number, number])[] };
/** A face front is at least this far (m) in front of the neck's: the chin is the first height above the neck's joint whose centre line reaches it. */
const JAW_FRONT_Z = 0.07;
const CHIN_SEARCH_STEP = 0.005;
/** The centre line the chin is looked for on is this wide (m, half), and this thick (half); the head's rings are this far (m) apart. */
const CENTRE_HALF_WIDTH = 0.03;
const CHIN_BAND = 0.0075;
const HEAD_RING_STEP = 0.015;

export function measureHead(fit: Fit): Head {
  const isHead = (i: number) => fit.neckWeight[i] === 1;
  let top = 0;
  for (let i = 0; i < BODY_VERTICES; i++) if (isHead(i)) top = Math.max(top, fit.rest[i * 3 + 1]!);
  let chin = 0;
  for (let y = RIG_NECK_Y; y < top && chin === 0; y += CHIN_SEARCH_STEP) {
    for (let i = 0; i < BODY_VERTICES; i++) {
      if (isHead(i) && Math.abs(fit.rest[i * 3]!) < CENTRE_HALF_WIDTH && Math.abs(fit.rest[i * 3 + 1]! - y) < CHIN_BAND && fit.rest[i * 3 + 2]! > JAW_FRONT_Z) chin = y;
    }
  }
  const index = bodyIndex();
  const rest = fit.rest;
  const rings: [number, number, number, number][] = [];
  for (let y = chin; y < top; y += HEAD_RING_STEP) {
    let [halfWidth, back, front] = [0, Infinity, -Infinity];
    for (let t = 0; t < index.length; t += 3) {
      for (let e = 0; e < 3; e++) {
        const [a, b] = [index[t + e]!, index[t + ((e + 1) % 3)]!];
        if (!isHead(a) || !isHead(b) || rest[a * 3 + 1]! < y === rest[b * 3 + 1]! < y) continue;
        const f = (y - rest[a * 3 + 1]!) / (rest[b * 3 + 1]! - rest[a * 3 + 1]!);
        const [x, z] = [rest[a * 3]! + f * (rest[b * 3]! - rest[a * 3]!), rest[a * 3 + 2]! + f * (rest[b * 3 + 2]! - rest[a * 3 + 2]!)];
        halfWidth = Math.max(halfWidth, Math.abs(x));
        [back, front] = [Math.min(back, z), Math.max(front, z)];
      }
    }
    rings.push([y, halfWidth, (front - back) / 2, (front + back) / 2]);
  }
  return { chin, top, rings };
}

/** The head's half width, half depth and middle z at height `y`, between its rings. */
export function headAt(head: Head, y: number): readonly [number, number, number] {
  const rings = head.rings;
  if (y <= rings[0]![0]) return [rings[0]![1], rings[0]![2], rings[0]![3]];
  for (let i = 0; i + 1 < rings.length; i++) {
    const [low, high] = [rings[i]!, rings[i + 1]!];
    if (y > high[0]) continue;
    const t = (y - low[0]) / (high[0] - low[0]);
    return [low[1] + t * (high[1] - low[1]), low[2] + t * (high[2] - low[2]), low[3] + t * (high[3] - low[3])];
  }
  const last = rings[rings.length - 1]!;
  return [last[1], last[2], last[3]];
}

/** The cap's rim sits at this fraction of the head's height above the chin: just over the brows. */
export const RIM_AT = 0.74;

/** The face print's v runs from the chin up over this share of the head's height, its u over `FACE_HALF_WIDTH` m either side of the middle. */
export const FACE_SPAN = 0.885;
export const FACE_HALF_WIDTH = 0.117;
/** The print is drawn for a head this many times as wide as the man's, and laid on narrower by as much: eyes, brows and cheeks lie where his skull has them. */
export const PRINT_WIDER = 1.12;
/** The atlas's pupils sit this share of u off its middle: 0.0375 m, as wide-set as the reference's. */
export const EYE_U = 0.16;
/** A head vertex's (z - middle) / half depth: the face print fades in from `FACE_FRONT_FROM` to whole at `FACE_FRONT_TO`. */
export const FACE_FRONT_FROM = 0.15;
export const FACE_FRONT_TO = 0.45;

/** The man's head: every build's face print is laid out on it, and a vertex is the same anatomy on each. */
const hisHead = once(() => measureHead(restFits().man));
/** Metres the face print spans up his head. */
export const printTall = (): number => FACE_SPAN * (hisHead().top - hisHead().chin);
/** The face print's v at height `y` (m) of the man's head. */
export const printV = (y: number): number => (y - hisHead().chin) / printTall();

/** A place up a face (m): its height on the man's head, where the print has it, and on the build's own. */
type Place = { print: number; own: number };
/** Where a build's face has its mouth's line, the underside of its nose, its nose's tip, its eye sockets and its brow ridge. */
export type Face = { mouth: Place; nostrils: Place; tip: Place; eyes: Place; brows: Place };

/** A face is read up the man's head in steps of this (m). */
const PROFILE_STEP = 0.001;
/** The nostrils' middles, out from the face's (m). */
const NOSTRIL_X = 0.0066;
/** The nose's underside lies within this (m) under its tip. */
const NOSE_UNDER = 0.025;
/** The mouth's line is looked for between these shares of the way from the nostrils down to the chin: past the nose's foot, short of the chin's own fullness. */
const MOUTH_WITHIN = [0.25, 0.5] as const;
/** The lips are fullest against the face this far (m) over and under them. */
const LIPS_REACH = 0.007;
/** A socket's floor is as much of it as is this share as deep as its deepest. */
const FLOOR_SHARE = 0.8;

/** The front of a build's face up one column of the print: its own height and depth (m) at each step up the man's. */
type Profile = { y: Float64Array; z: Float64Array };

/** `fit`'s profile over the man's head `x` m out from the middle, from his chin to a cap's rim. */
function profileOf(fit: Fit, x: number): Profile {
  const { chin, top } = hisHead();
  const { rest: his, neckWeight } = restFits().man;
  const index = bodyIndex();
  const steps = Math.floor((RIM_AT * (top - chin)) / PROFILE_STEP);
  const [y, z, foremost] = [new Float64Array(steps), new Float64Array(steps), new Float64Array(steps).fill(-Infinity)];
  for (let t = 0; t < index.length; t += 3) {
    const [a, b, c] = [index[t]! * 3, index[t + 1]! * 3, index[t + 2]! * 3];
    if (neckWeight[a / 3]! < 1 || neckWeight[b / 3]! < 1 || neckWeight[c / 3]! < 1) continue;
    const area = (his[b + 1]! - his[c + 1]!) * (his[a]! - his[c]!) + (his[c]! - his[b]!) * (his[a + 1]! - his[c + 1]!);
    if (Math.abs(area) < 1e-12) continue;
    const lowest = Math.max(0, Math.ceil((Math.min(his[a + 1]!, his[b + 1]!, his[c + 1]!) - chin) / PROFILE_STEP));
    const highest = Math.min(steps - 1, Math.floor((Math.max(his[a + 1]!, his[b + 1]!, his[c + 1]!) - chin) / PROFILE_STEP));
    for (let step = lowest; step <= highest; step++) {
      const up = chin + step * PROFILE_STEP - his[c + 1]!;
      const onA = ((his[b + 1]! - his[c + 1]!) * (x - his[c]!) + (his[c]! - his[b]!) * up) / area;
      const onB = ((his[c + 1]! - his[a + 1]!) * (x - his[c]!) + (his[a]! - his[c]!) * up) / area;
      const on = (from: Float32Array, axis: number) => onA * from[a + axis]! + onB * from[b + axis]! + (1 - onA - onB) * from[c + axis]!;
      if (onA < 0 || onB < 0 || onA + onB > 1 || on(his, 2) <= foremost[step]!) continue;
      foremost[step] = on(his, 2);
      y[step] = on(fit.rest, 1);
      z[step] = on(fit.rest, 2);
    }
  }
  return { y, z };
}

/** The step of `[from, to]` where `worth` is most. */
function mostAt(from: number, to: number, worth: (step: number) => number): number {
  let best = from;
  for (let step = from + 1; step <= to; step++) if (worth(step) > worth(best)) best = step;
  return best;
}

/** The deepest hollow of a profile over step `from`, under the lines that would close it: the middle of its floor and its upper rim. */
function hollowOver({ y, z }: Profile, from: number): { floor: number; rim: number } {
  const under = (low: number, high: number, step: number) => z[low]! + ((z[high]! - z[low]!) * (y[step]! - y[low]!)) / (y[high]! - y[low]!) - z[step]!;
  const hull: number[] = [];
  for (let step = from; step < z.length; step++) {
    while (hull.length > 1 && under(hull.at(-2)!, step, hull.at(-1)!) >= 0) hull.pop();
    hull.push(step);
  }
  let [low, rim, deepest] = [from, from, 0];
  for (let k = 1; k < hull.length; k++) {
    const depth = under(hull[k - 1]!, hull[k]!, mostAt(hull[k - 1]!, hull[k]!, (step) => under(hull[k - 1]!, hull[k]!, step)));
    if (depth > deepest) [low, rim, deepest] = [hull[k - 1]!, hull[k]!, depth];
  }
  const isFloor = (step: number) => under(low, rim, step) >= FLOOR_SHARE * deepest;
  let [first, last] = [low, rim];
  while (!isFloor(first)) first++;
  while (!isFloor(last)) last--;
  return { floor: Math.round((first + last) / 2), rim };
}

/** Where `fit`'s face has its features, read off its own surface. */
export function measureFace(fit: Fit): Face {
  const [middle, nostril, eye] = [profileOf(fit, 0), profileOf(fit, NOSTRIL_X / PRINT_WIDER), profileOf(fit, (2 * FACE_HALF_WIDTH * EYE_U) / PRINT_WIDER)];
  const tip = mostAt(0, middle.z.length - 1, (step) => middle.z[step]!);
  const underside = nostril.z.subarray(tip - NOSE_UNDER / PROFILE_STEP, tip + 1);
  const halfBack = (Math.min(...underside) + Math.max(...underside)) / 2;
  let below = tip - 1;
  while (nostril.z[below]! > halfBack) below--;
  // Between two steps: a nose's underside is so steep that one is 3 mm of its depth.
  const nostrils = below + (halfBack - nostril.z[below]!) / (nostril.z[below + 1]! - nostril.z[below]!);
  const reach = LIPS_REACH / PROFILE_STEP;
  const [over, under] = MOUTH_WITHIN.map((share) => Math.round(nostrils * (1 - share)));
  const mouth = mostAt(under!, over!, (step) => middle.z[step]! - (middle.z[step - reach]! + middle.z[step + reach]!) / 2);
  const socket = hollowOver(eye, tip);
  const placeAt = ({ y }: Profile, step: number): Place => {
    const [low, share] = [Math.floor(step), step % 1];
    return { print: hisHead().chin + step * PROFILE_STEP, own: share === 0 ? y[low]! : y[low]! + share * (y[low + 1]! - y[low]!) };
  };
  return { mouth: placeAt(middle, mouth), nostrils: placeAt(nostril, nostrils), tip: placeAt(middle, tip), eyes: placeAt(eye, socket.floor), brows: placeAt(eye, socket.rim) };
}

/** The man's face: where the print has its features. */
export const hisFace = once(() => measureFace(restFits().man));

/** An eye keeps its shape within this (m) over and under its middle, where a face is bent to fit another. */
export const EYE_ROUND = 0.0065;

/** `at` carried from where the `knots` (from, to; rising) have it to where they put it: linear between two, and past the ends moved as the end is. */
export function bent(knots: readonly (readonly [from: number, to: number])[], at: number): number {
  const over = knots.findIndex(([from]) => at < from);
  const [low, high] = [knots.at(over < 0 ? -1 : Math.max(0, over - 1))!, knots.at(over)!];
  return low === high ? at + low[1] - low[0] : low[1] + ((at - low[0]) / (high[0] - low[0])) * (high[1] - low[1]);
}

/** The height on the man's head whose print shows at height `y` of it on `face`'s: her features take his places on the print, and her eyes and mouth keep their shapes. */
export function printedAs(face: Face, y: number): number {
  const his = hisFace();
  const overLips = [face.mouth.print + EYE_ROUND, his.mouth.print + EYE_ROUND] as const;
  const underEyes = [face.eyes.print - EYE_ROUND, his.eyes.print - EYE_ROUND] as const;
  return bent([overLips, [face.nostrils.print, his.nostrils.print], [face.tip.print, his.tip.print], underEyes], y);
}
