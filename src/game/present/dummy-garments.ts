import { detCos, detSin } from "../kernel/physics-core.js";
import { BODY_VERTICES } from "./dummy-bodies.ts";
import { HAND_LENGTH, sideOf } from "./dummy-fit.ts";
import { BODY_INDEX, box, ringCorner, surfaceZ } from "./dummy-loft.ts";
import { BELTED, BUILD, LEFT_ARM, LEFT_FOOT, LEFT_LEG, LONG_SLEEVES, RIGHT_ARM, RIGHT_FOOT, RIGHT_LEG, ROLE, SHORT_SLEEVES, smooth, SNEAKERS, TORSO, type Decal, type Fit, type Ring, type Shell } from "./dummy-rig.ts";
import { LACES_SIZE, PRINT_CELL, TOE_CAP_SIZE } from "./dummy-texture.ts";

/**
 * Garments fitted over a build's own body: `fitted` lofts a shell whose every ring holds the body's exact cross-section at
 * its height, so no body vertex pokes through; `casualWear` is the casual man's belt, tee hem, sleeve hems, cuffs, jeans
 * hems and sneakers. Each shell rides the one bone the body under it is rigid on, so no pose opens a gap.
 */

/** Which body vertices (by index) a garment is fitted over. */
export type Take = (vertex: number) => boolean;

/**
 * One ring of a fitted shell: `out` m off the body's section at `y` (negative: tucked under the skin; or one `out` per side, a
 * patch standing out over part of the ring), or at `at` when the ring stands where the body is not (a sole's underside under
 * the footprint); `holds` widens it to the section at that height too where that is wider (a skirt falling straight from its top).
 */
type Step = { y: number; out: number | readonly number[]; role: number; at?: number; holds?: number };

/**
 * A fitted shell's bone, kinds and sides; `axis` (x, z) its centre line (default: the middle of the first ring's section), or
 * with `centred` each ring laid straight about its own section (`wrappedRing`: a foot, long and turned out, whose toes one corner a bearing would pull into a spike).
 */
type Fitting = { bone: number; shin?: number; kinds: number; sides: number; axis?: readonly [number, number]; centred?: boolean; bottom?: number;
  /** A band that lies on the skin: each corner starts from the skin at its own bearing, not from the widest its side sees, which on a flat oval of hips is 1 cm farther out. */
  snug?: boolean };

/** Points sampled along each triangle's crossing of a ring's height: a 6 cm edge leaves no gap past 1 cm. */
const SECTION_SAMPLES = 6;
/** A ring holds the sections this far (m) above and below it too: the body bulging between two rings stays inside. */
const SECTION_SPREAD = 0.005;
/** A `snug` corner's bearing is this share of a side either way: 2 degrees of 24 sides, where every section has a point. */
const SNUG_SHARE = 0.15;

/** Skin that is no more than this the arm's hangs with the shirt: the back beside the armpit goes partly with the arm far down, and a sleeve does not reach it. */
export const SLEEVE_FROM_SHARE = 0.5;

/** The torso and both thighs in one: what a band round the hips lies on, since the hip's blend into the thigh begins a hand's breadth over the fork and at her belt already. */
export const hipsOf = (fit: Fit): Take => (vertex) => fit.shoulderWeight[vertex] === 0;
export const torsoOf = (fit: Fit): Take => (vertex) => fit.shoulderWeight[vertex] === 0 && fit.hipWeight[vertex] === 0;
/** The trunk's skin with the back beside the armpits, which goes partly with the arm: what a shirt falls from. */
const shirtOf = (fit: Fit): Take => (vertex) => fit.shoulderWeight[vertex]! < SLEEVE_FROM_SHARE && fit.hipWeight[vertex] === 0;
/** The arm on `side` (-1: x < 0), from where it is the arm's alone down to the fingertips. */
export const armOf = (fit: Fit, side: number): Take => (vertex) => fit.shoulderWeight[vertex]! >= 1 && sideOf(fit.rest, vertex) === side;
export const legOf = (fit: Fit, side: number): Take => (vertex) => fit.hipWeight[vertex]! > 0 && fit.shoulderWeight[vertex] === 0 && sideOf(fit.rest, vertex) === side;

/** The corners (index triples) of the body triangles whose three corners are all taken. */
function takenTriangles(taken: Take): number[] {
  const triangles: number[] = [];
  for (let t = 0; t < BODY_INDEX.length; t += 3) {
    if (taken(BODY_INDEX[t]!) && taken(BODY_INDEX[t + 1]!) && taken(BODY_INDEX[t + 2]!)) triangles.push(BODY_INDEX[t]!, BODY_INDEX[t + 1]!, BODY_INDEX[t + 2]!);
  }
  return triangles;
}

/** (x, z) pairs into `points` along every crossing of `triangles` (rest positions of `fit`) with height `y`. */
function sectionAt(fit: Fit, triangles: readonly number[], y: number, points: number[]): void {
  const rest = fit.rest;
  const ends: number[] = [];
  for (let t = 0; t < triangles.length; t += 3) {
    const isUnder = rest[triangles[t]! * 3 + 1]! < y;
    if (rest[triangles[t + 1]! * 3 + 1]! < y === isUnder && rest[triangles[t + 2]! * 3 + 1]! < y === isUnder) continue;
    ends.length = 0;
    for (let e = 0; e < 3; e++) {
      const [a, b] = [triangles[t + e]!, triangles[t + ((e + 1) % 3)]!];
      const [ya, yb] = [rest[a * 3 + 1]!, rest[b * 3 + 1]!];
      if (ya < y === yb < y) continue;
      const f = (y - ya) / (yb - ya);
      ends.push(rest[a * 3]! + f * (rest[b * 3]! - rest[a * 3]!), rest[a * 3 + 2]! + f * (rest[b * 3 + 2]! - rest[a * 3 + 2]!));
    }
    for (let s = 0; s <= SECTION_SAMPLES; s++) {
      const f = s / SECTION_SAMPLES;
      points.push(ends[0]! + f * (ends[2]! - ends[0]!), ends[1]! + f * (ends[3]! - ends[1]!));
    }
  }
}

/**
 * Radii (m) about (x, z), one per loft side (side k at angle (k + 1/2) 2π/sides), of a polygon holding every (x, z) pair of
 * `points`: each side takes its nearest points' farthest (`snug`: only of those at its own bearing), then each edge a point still pokes past is pushed out to it, its nearer end first: a toe's long end is left where it is.
 */
function enclose(points: readonly number[], x: number, z: number, sides: number, snug: boolean): number[] {
  const step = (2 * Math.PI) / sides;
  const polar: [number, number][] = [];
  for (let p = 0; p < points.length; p += 2) {
    const [dx, dz] = [points[p]! - x, points[p + 1]! - z];
    polar.push([Math.sqrt(dx * dx + dz * dz), ((((Math.atan2(dz, dx) - step / 2) / step) % sides) + sides) % sides]);
  }
  if (polar.length === 0) throw new RangeError(`no body section about (${x}, ${z}) to fit a garment to`);
  const radii = new Array<number>(sides).fill(Math.min(...polar.map(([reach]) => reach)));
  for (const [reach, at] of polar) {
    if (snug && Math.abs(at - Math.round(at)) > SNUG_SHARE) continue;
    const k = Math.round(at) % sides;
    radii[k] = Math.max(radii[k]!, reach);
  }
  for (const [reach, at] of polar) {
    const k = Math.floor(at);
    const next = (k + 1) % sides;
    const across = (at - k) * step;
    const [a, b] = [radii[k]!, radii[next]!];
    const edge = (a * b * Math.sin(step)) / (a * Math.sin(across) + b * Math.sin(step - across));
    if (reach <= edge) continue;
    // The nearer end alone, if that does; past the other's reach, both.
    const [far, sinFar, sinNear] = a > b ? [a, Math.sin(step - across), Math.sin(across)] : [b, Math.sin(across), Math.sin(step - across)];
    const left = Math.sin(step) / reach - sinFar / far;
    const raised = left > 0 ? sinNear / left : Infinity;
    if (raised <= far) radii[a > b ? next : k] = raised;
    else radii[k] = radii[next] = (reach * (sinFar + sinNear)) / Math.sin(step);
  }
  return radii;
}

/** The middle (x, z) of the section of `triangles` at height `y`. */
function sectionMiddle(fit: Fit, triangles: readonly number[], y: number): [number, number] {
  const points: number[] = [];
  sectionAt(fit, triangles, y, points);
  let [x0, x1, z0, z1] = [Infinity, -Infinity, Infinity, -Infinity];
  for (let p = 0; p < points.length; p += 2) {
    [x0, x1] = [Math.min(x0, points[p]!), Math.max(x1, points[p]!)];
    [z0, z1] = [Math.min(z0, points[p + 1]!), Math.max(z1, points[p + 1]!)];
  }
  return [(x0 + x1) / 2, (z0 + z1) / 2];
}

/** Radii (m, one per side about (x, z)) of a polygon holding the section of `triangles` at `y` and `SECTION_SPREAD` either side of it. */
function sectionRadii(fit: Fit, triangles: readonly number[], y: number, x: number, z: number, sides: number, snug = false): number[] {
  const points: number[] = [];
  for (const dy of snug ? [0] : [-SECTION_SPREAD, 0, SECTION_SPREAD]) sectionAt(fit, triangles, y + dy, points);
  return enclose(points, x, z, sides, snug);
}

/** `step`'s ring as straight edges laid against the foot from `sides` even bearings, each `step.out` m off it, its corners where neighbouring edges meet: it holds the whole section, and no corner runs far out. */
function wrappedRing(fit: Fit, triangles: readonly number[], { y, at = y, out, role }: Step, x: number, sides: number): Ring {
  if (typeof out !== "number") throw new RangeError("a wrapped ring stands evenly off the body");
  const points: number[] = [];
  for (const dy of [-SECTION_SPREAD, 0, SECTION_SPREAD]) sectionAt(fit, triangles, at + dy, points);
  if (points.length === 0) throw new RangeError(`no body section at ${at} m to wrap`);
  const step = (2 * Math.PI) / sides;
  const edges = Array.from({ length: sides + 1 }, (_, k) => {
    const [cos, sin] = [detCos(k * step), detSin(k * step)];
    let far = -Infinity;
    for (let p = 0; p < points.length; p += 2) far = Math.max(far, points[p]! * cos + points[p + 1]! * sin);
    return [cos, sin, far + out] as const;
  });
  const corners = Array.from({ length: sides }, (_, k): [number, number] => {
    const [[cosA, sinA, a], [cosB, sinB, b]] = [edges[k]!, edges[k + 1]!];
    return [(a * sinB - b * sinA) / detSin(step), (b * cosA - a * cosB) / detSin(step)];
  });
  const span = (axis: 0 | 1): [middle: number, half: number] => {
    const [low, high] = [Math.min(...corners.map((corner) => corner[axis])), Math.max(...corners.map((corner) => corner[axis]))];
    return [(low + high) / 2, (high - low) / 2];
  };
  const [[middleX, halfWidth], [middleZ, halfDepth]] = [span(0), span(1)];
  return [y, halfWidth, halfDepth, middleZ, role, 1, undefined, middleX - x, corners.map(([cx, cz]) => [cx - middleX, cz - middleZ])];
}

/** A shell over the `taken` body of `fit`: one ring per step (top to bottom), each holding the body's section at its height `out` off it. */
export function fitted(fit: Fit, taken: Take, steps: readonly Step[], fitting: Fitting): Shell {
  const triangles = takenTriangles(taken);
  const [x, z] = fitting.axis ?? sectionMiddle(fit, triangles, steps[0]!.at ?? steps[0]!.y);
  const sides = fitting.sides;
  const rings = steps.map((step): Ring => {
    const at = step.at ?? step.y;
    if (fitting.centred) return wrappedRing(fit, triangles, step, x, sides);
    const own = sectionRadii(fit, triangles, at, x, z, sides, fitting.snug);
    const held = step.holds === undefined ? own : sectionRadii(fit, triangles, step.holds, x, z, sides, fitting.snug);
    const radii = own.map((radius, k) => Math.max(radius, held[k]!) + (typeof step.out === "number" ? step.out : step.out[k]!));
    return [step.y, 1, 1, z, step.role, 1, radii];
  });
  return { x, sides, kinds: fitting.kinds, bone: fitting.bone, shin: fitting.shin, rings, bottom: fitting.bottom };
}

const { SHIRT, LEGS, SHOE, BELT, BUCKLE, SOLE } = ROLE;

/** Sides of a torso band (a 0.15 m radius: 24 keeps a chord within 1.3 mm of its arc) and of a limb's or a foot's ring. */
export const TORSO_SIDES = 24;
export const LIMB_SIDES = 16;

/** Below this (m, the man's rest) the torso is the trousers': just under the belt's top, so the belt or a shirt's hem lip hides the line. */
export const TROUSERS_FROM = 0.97;
/** The belt (m): a band at the trousers' top, standing off the hips, its lips tucked under the skin. */
export const BELT_TOP = 0.975;
export const BELT_BOTTOM = 0.935;
export const BELT_OUT = 0.006;
export const TUCK = -0.002;
/** A band's lips end this far (m) under the skin, all round: a corner of its ring stands up to 1 cm off a skin that curves away between two corners, and a lip that ends out there is a slot one sees into. */
export const BAND_TUCK = -0.014;
/** The builds that wear the belt (a cop may be a woman; every build wears cuffs), and the casual man's tee sleeves and hem, jeans and sneakers. */
const BELT_BUILDS = BUILD.MAN | BUILD.WOMAN;
const CASUAL_BUILDS = BUILD.MAN;
/** The buckle: a plate (m wide, tall, deep) on the belt's front, its back this far (m) in the belt. */
const BUCKLE_SIZE = [0.055, 0.042, 0.008] as const;
const BUCKLE_SUNK = 0.001;
/** The tee's untucked hem: a lip resting on the belt, a little proud of it. */
const HEM_TOP = 1.01;
const HEM_LIP = 0.99;
const HEM_OUT = 0.0045;

/** Where a short sleeve ends on the arm (m): half way down the upper arm, as the reference tee's. Its hem is a thin lip over the hung sleeve, its top below the shoulder's blend, armpit and all. */
export const SHORT_SLEEVE_END = 1.17;
const SLEEVE_TOP = 1.19;
const SLEEVE_FLARE = 1.18;
const SLEEVE_OUT = 0.002;
/** A long sleeve ends here (m, the man's rest: the cut, vertex for vertex the same wrist on every build). */
export const LONG_SLEEVE_END = 0.79;
/** Its cuff (m from the build's own wrist): a ribbed band over the wrist crease, on the forearm; a fixed height would sink into her hand, her wrist 5 cm higher. */
const CUFF_TOP = 0.068;
const CUFF_RIB = 0.048;
const CUFF_END = -0.012;
const CUFF_OUT = 0.008;
/** A sleeve's hang ends at the cuff's top (m, the man's rest). */
const SLEEVE_HANG_TO = 0.87;

/**
 * A hung trouser leg's hem (m): a tube continuing the hung leg's width from where the leg stops hanging (above a sneaker's
 * collar, so the high-top stays fitted to the foot) down over the shoe's collar, flaring a little at the break, then closing in to the shoe.
 */
const LEG_HANG_TO = 0.165;
/** A hung leg's inner side stays up to this far (m) off the body's middle, growing from none at the thigh to all of it at the hem: pressed thighs part down the leg, as the reference's trouser legs do below the fork. */
const LEG_GAP = 0.03;
const HEM_TUBE_TOP = 0.245;
const HEM_BREAK = 0.18;
const HEM_TUBE_OUT = 0.003;
const HEM_FLARE = 0.009;
/** The jeans' hem stands over the sneaker's collar. */
const JEANS_HEM = 0.12;

/** The sneaker (m): a grey canvas high-top over the foot and a white rubber sole; its laces and toe cap are prints. */
const SNEAKER_COLLAR = 0.15;
const SNEAKER_UPPER = [0.12, 0.09, 0.06, 0.035] as const;
const SNEAKER_OUT = 0.008;
const SOLE_TOP = 0.03;
const SOLE_OUT = 0.012;
const SOLE_BOTTOM = -0.001;
/** The sole's underside takes the footprint: the foot's outline this high (m), just off the floor. */
export const FOOTPRINT_AT = 0.005;
/** The laces print's middle (m up): over the instep, from just above the toe cap to under the collar. */
const LACES_MIDDLE = 0.105;
/** The toe cap's band (m off the foot): proud of the canvas, under the sole's lip, from the sole's top up the print's height. */
const TOE_CAP_OUT = 0.011;

/**
 * A stretch the casual clothes hang straight over rather than cling to: from height `from` (m, the man's rest) down to `to`,
 * standing `ease` m (at each end) off the sections of the body it `takes`, eased in from nothing over `fade` m above `from`; at
 * the bottom never narrower than `keep` of the top's width, so a jeans leg falls straight instead of tapering to the ankle and a
 * sleeve narrows only part way to the wrist. Each body vertex moves its `share` of the way (a sleeve fades out across the shoulder's blend, no ledge at its
 * top), and is never pushed nearer the body's middle than `gap` m (none at `from`, all of it at `to`), so two hung legs falling from pressed thighs part.
 * One that `rests` is never wider at a height than the body's widest from `from` down to there: it falls from a belly instead of standing off the chest above it.
 * One that `leans` falls about the line its limb hangs in, not about a plumb line: an arm leans out from the shoulder.
 */
type Hang = { taken: (fit: Fit, side: number) => Take; share: (fit: Fit, side: number) => (vertex: number) => number; sides: readonly number[]; from: number; to: number; fade: number; ease: readonly [number, number]; keep: number; gap: number; rests: boolean; leans: boolean };
/** The tee falls from under the pecs, off the trunk's own skin and not the armpits' folds, to its hem (above them the chest is the shoulders' blend), a sleeve from the deltoid narrowing to its cuff as the reference's do (a short one is cut at its end), the jeans from the thigh to the hem. */
const HANGS: readonly Hang[] = [
  { taken: torsoOf, share: (fit) => (vertex) => (shirtOf(fit)(vertex) ? 1 - smooth(0, SLEEVE_FROM_SHARE, fit.shoulderWeight[vertex]!) : 0), sides: [0], from: 1.25, to: HEM_TOP, fade: 0.04, ease: [0.001, 0.008], keep: 0, gap: 0, rests: true, leans: false },
  { taken: armOf, share: (fit, side) => (vertex) => (sideOf(fit.rest, vertex) === side ? smooth(SLEEVE_FROM_SHARE, 1, fit.shoulderWeight[vertex]!) : 0), sides: [-1, 1], from: 1.24, to: SLEEVE_HANG_TO, fade: 0.07, ease: [0.008, 0], keep: 0.65, gap: 0, rests: false, leans: true },
  { taken: legOf, share: (fit, side) => (vertex) => (legOf(fit, side)(vertex) ? 1 : 0), sides: [-1, 1], from: 0.7, to: LEG_HANG_TO, fade: 0.1, ease: [0.01, 0.012], keep: 0.9, gap: LEG_GAP, rests: false, leans: false },
];
/** Sides of the polygons a hang's width is read off, between which it is interpolated by angle. */
const HANG_SIDES = 32;
/** A hang's top holds the body's widest (per side) down the upper half of its stretch, read this often (m): a tee falls from the pecs and the lats alike, a sleeve over the biceps. */
const HANG_TOP_STEP = 0.02;

/** The line a hang falls about: its (x, z) at height `y`. */
type Axis = (y: number) => readonly [x: number, z: number];

/** `hang`'s line on `fit`: upright through the middle of its stretch, or, where it `leans`, through its limb's middle a quarter of the way down (over that the shoulder's blend has part of the arm's section) and at its end. */
function hangAxis(fit: Fit, triangles: readonly number[], { from, to, leans }: Hang): Axis {
  if (!leans) {
    const middle = sectionMiddle(fit, triangles, (from + to) / 2);
    return () => middle;
  }
  const whole = from - (from - to) / 4;
  const [upper, lower] = [sectionMiddle(fit, triangles, whole), sectionMiddle(fit, triangles, to)];
  return (y) => {
    const down = (whole - y) / (whole - to);
    return [upper[0] + down * (lower[0] - upper[0]), upper[1] + down * (lower[1] - upper[1])];
  };
}

/** Radii (one per `HANG_SIDES` side about `axis`) holding the sections of `triangles` from `from` down to `from - n * HANG_TOP_STEP`, for each n while that stays above `to`. */
function widestDown(fit: Fit, triangles: readonly number[], from: number, to: number, axis: Axis): number[][] {
  const widest = [sectionRadii(fit, triangles, from, ...axis(from), HANG_SIDES)];
  for (let n = 1; from - n * HANG_TOP_STEP > to; n++) {
    const [above, y] = [widest[n - 1]!, from - n * HANG_TOP_STEP];
    widest.push(sectionRadii(fit, triangles, y, ...axis(y), HANG_SIDES).map((radius, k) => Math.max(radius, above[k]!)));
  }
  return widest;
}

/** How far (m, per body vertex: x, y, z) each body vertex of `fit` moves out to where a man's clothes hang (the shader's hang push, cut by the slot's cuts and scaled by its outfit). Built once per fit; read only. */
export function hangOffsets(fit: Fit): Float32Array {
  let offsets = hangs.get(fit);
  if (offsets) return offsets;
  offsets = new Float32Array(BODY_VERTICES * 3);
  hangs.set(fit, offsets);
  const step = (2 * Math.PI) / HANG_SIDES;
  for (const hang of HANGS) {
    for (const side of hang.sides) {
      const taken = hang.taken(fit, side);
      const shareOf = hang.share(fit, side);
      const triangles = takenTriangles(taken);
      const middle = (hang.from + hang.to) / 2;
      const axis = hangAxis(fit, triangles, hang);
      const widest = widestDown(fit, triangles, hang.from, hang.to, axis);
      const [top, bottom] = [widest[Math.ceil((hang.from - middle) / HANG_TOP_STEP) - 1]!, sectionRadii(fit, triangles, hang.to, ...axis(hang.to), HANG_SIDES)];
      for (let i = 0; i < BODY_VERTICES; i++) {
        const [y, share] = [fit.rest[i * 3 + 1]!, shareOf(i)];
        if (y < hang.to || y > hang.from + hang.fade || share === 0) continue;
        const [x, z] = axis(y);
        const [dx, dz] = [fit.rest[i * 3]! - x, fit.rest[i * 3 + 2]! - z];
        const at = (((Math.atan2(dz, dx) / step - 0.5) % HANG_SIDES) + HANG_SIDES) % HANG_SIDES;
        const [k, f] = [Math.floor(at), at - Math.floor(at)];
        const [next, along] = [(k + 1) % HANG_SIDES, Math.min(1, Math.max(0, (hang.from - y) / (hang.from - hang.to)))];
        const width = (radii: readonly number[], ease: number) => radii[k]! * (1 - f) + radii[next]! * f + ease;
        const fallsFrom = width(top, hang.ease[0]);
        let falls = (1 - along) * fallsFrom + along * Math.max(width(bottom, hang.ease[1]), hang.keep * fallsFrom);
        if (hang.rests) {
          const below = Math.max(0, (hang.from - y) / HANG_TOP_STEP);
          const [upper, lower] = [widest[Math.min(widest.length - 1, Math.floor(below))]!, widest[Math.min(widest.length - 1, Math.floor(below) + 1)]!];
          const ease = (1 - along) * hang.ease[0] + along * hang.ease[1];
          falls = Math.min(falls, width(upper, ease) + (below - Math.floor(below)) * (width(lower, ease) - width(upper, ease)));
        }
        const reach = Math.sqrt(dx * dx + dz * dz);
        const out = share * Math.max(0, falls - reach) * (1 - smooth(hang.from, hang.from + hang.fade, y));
        const across = fit.rest[i * 3]!;
        offsets[i * 3] += side === 0 ? (out * dx) / reach : side * Math.max(side * (across + (out * dx) / reach), Math.min(side * across, along * hang.gap)) - across;
        offsets[i * 3 + 2] += (out * dz) / reach;
      }
    }
  }
  return offsets;
}
const hangs = new WeakMap<Fit, Float32Array>();

/**
 * How much of `hang` a suit's and a uniform's torso and sleeves, then trousers, take: a padded, boxy jacket and a bloused
 * uniform shirt stand further off than a tee; both trousers hang as jeans do, so one dress shoe and hem fit under either.
 */
const TROUSERS_HANG = 1;
export const SUIT_HANG = [1.2, TROUSERS_HANG] as const;
export const UNIFORM_HANG = [1.3, TROUSERS_HANG] as const;

/** `fit` with its body hung out by `hangOffsets`, the legs taking `share[1]` of it and the rest `share[0]` (the shader's split): what the clothes over a hung body are fitted over. */
export function hangingFit(fit: Fit, share: readonly [number, number] = [1, 1]): Fit {
  const offsets = hangOffsets(fit);
  return { ...fit, rest: fit.rest.map((v, i) => v + (offsets[i] ?? 0) * (fit.hipWeight[Math.floor(i / 3)]! > 0 ? share[1] : share[0])) };
}

/** The hang push for `vertices` vertices (the body's first, the wear's zero): each body vertex's level push (x, z) under the man's clothes, then under the portly man's; the shape and normal attributes carry it in w. */
export function hangAttribute(man: Fit, portly: Fit, vertices: number): Float32Array {
  const packed = new Float32Array(vertices * 4);
  for (const [at, fit] of [[0, man], [2, portly]] as const) {
    const offsets = hangOffsets(fit);
    for (let i = 0; i < BODY_VERTICES; i++) {
      packed[i * 4 + at] = offsets[i * 3]!;
      packed[i * 4 + at + 1] = offsets[i * 3 + 2]!;
    }
  }
  return packed;
}

/** The belt with its buckle, and a casual shirt's untucked hem over the hung tee (over the belt or, unbelted, over the jeans' top). */
function beltAndHem(build: number, fit: Fit, hanging: Fit): Shell[] {
  const kinds = build | BELTED;
  const belt = fitted(fit, hipsOf(fit), [
    { y: BELT_TOP, out: BAND_TUCK, role: BELT },
    { y: BELT_TOP, out: BELT_OUT, role: BELT },
    { y: BELT_BOTTOM, out: BELT_OUT, role: BELT },
    { y: BELT_BOTTOM, out: BAND_TUCK, role: BELT },
  ], { bone: TORSO, kinds, sides: TORSO_SIDES, snug: true });
  const middle = (BELT_TOP + BELT_BOTTOM) / 2;
  const upright = box(0, middle, 0, BUCKLE_SIZE, BUCKLE, kinds, TORSO);
  // It leans as the belly under it does, its back on the belt at its two sides: no gap behind it.
  const buckle = { ...upright, rings: upright.rings.map(([y, halfWidth, halfDepth]): Ring => [y, halfWidth, halfDepth, surfaceZ(fit, BUCKLE_SIZE[0] / 2, y) + BELT_OUT - BUCKLE_SUNK + BUCKLE_SIZE[2] / 2, BUCKLE]) };
  if ((build & CASUAL_BUILDS) === 0) return [belt, buckle];
  const hem = fitted(hanging, torsoOf(hanging), [
    { y: HEM_TOP, out: TUCK, role: SHIRT },
    { y: HEM_LIP, out: HEM_OUT, role: SHIRT },
    { y: BELT_TOP, out: HEM_OUT, role: SHIRT },
    { y: BELT_TOP, out: BAND_TUCK, role: SHIRT },
  ], { bone: TORSO, kinds: build | SNEAKERS, sides: TORSO_SIDES });
  return [belt, buckle, hem];
}

/** Each arm's long-sleeve cuff (on the forearm) and, on the casual man, his tee's short-sleeve hem (on the upper arm). */
function sleeves(build: number, fit: Fit, hanging: Fit): Shell[] {
  const shells: Shell[] = [];
  const wrist = fit.fingertipY + HAND_LENGTH;
  for (const [side, upperArm] of [[-1, LEFT_ARM], [1, RIGHT_ARM]] as const) {
    const arm = armOf(fit, side);
    shells.push(
      fitted(fit, arm, [
        { y: wrist + CUFF_TOP, out: TUCK, role: SHIRT },
        { y: wrist + CUFF_RIB, out: CUFF_OUT, role: SHIRT },
        { y: wrist + CUFF_END, out: CUFF_OUT, role: SHIRT },
        { y: wrist + CUFF_END, out: TUCK, role: SHIRT },
      ], { bone: upperArm + 1, kinds: build | LONG_SLEEVES, sides: LIMB_SIDES, snug: true }),
    );
    if ((build & CASUAL_BUILDS) === 0) continue;
    shells.push(
      fitted(hanging, armOf(hanging, side), [
        { y: SLEEVE_TOP, out: BAND_TUCK, role: SHIRT },
        { y: SLEEVE_FLARE, out: SLEEVE_OUT, role: SHIRT },
        { y: SHORT_SLEEVE_END, out: SLEEVE_OUT, role: SHIRT },
        { y: SHORT_SLEEVE_END, out: TUCK, role: SHIRT },
      ], { bone: upperArm, kinds: build | SHORT_SLEEVES, sides: LIMB_SIDES }),
    );
  }
  return shells;
}

/** The hem of the leg on `side` (-1: x < 0) of `hanging` (a body hung by its trousers' share), down to `hem` (m) and closing in `shoeOut` m off the leg there. */
export function trouserHem(hanging: Fit, side: number, fitting: Fitting, hem: number, shoeOut: number): Shell {
  return fitted(hanging, legOf(hanging, side), [
    { y: HEM_TUBE_TOP, out: TUCK, role: LEGS },
    { y: HEM_BREAK, out: HEM_TUBE_OUT, role: LEGS },
    { y: hem, out: HEM_FLARE, role: LEGS, at: HEM_BREAK },
    { y: hem, out: shoeOut, role: LEGS },
  ], fitting);
}

/** The corners (x, z) of a shoe's `ring`. */
const cornersOf = (shoe: Shell, ring: Ring): [x: number, z: number][] => Array.from({ length: shoe.sides }, (_, k) => ringCorner(shoe, ring, k));

/** Where (x) a shoe's instep runs `tall` m about height `y`: the mean of its rings' foremost corners. */
function ridgeOf(shoe: Shell, y: number, tall: number): number {
  const rings = shoe.rings.filter((ring) => Math.abs(ring[0] - y) <= tall / 2);
  return rings.reduce((sum, ring) => sum + cornersOf(shoe, ring).reduce((front, corner) => (corner[1] > front[1] ? corner : front))[0], 0) / rings.length;
}

/** The middle (x) of a shoe's front half at its first ring under height `y`. */
function toeMiddle(shoe: Shell, y: number): number {
  const ring = shoe.rings.find((step) => step[0] < y)!;
  const front = cornersOf(shoe, ring).filter(([, z]) => z > ring[3]).map(([x]) => x);
  return (Math.min(...front) + Math.max(...front)) / 2;
}

/** Each leg's sneaker (its laces printed over the instep's front half), the band round its toe the cap is printed on, both on the foot, and the hung jeans' hem over it on the shin, about the ankle's middle. */
function feet(build: number, fit: Fit, hanging: Fit): Shell[] {
  const shells: Shell[] = [];
  const kinds = build | SNEAKERS;
  for (const [side, thigh, foot] of [[-1, LEFT_LEG, LEFT_FOOT], [1, RIGHT_LEG, RIGHT_FOOT]] as const) {
    const leg = legOf(fit, side);
    const axis = sectionMiddle(fit, takenTriangles(leg), SNEAKER_COLLAR);
    const fitting = { bone: thigh + 1, kinds, sides: LIMB_SIDES, axis };
    const shoe = { ...fitting, bone: foot, shin: thigh + 1 };
    const upper = fitted(fit, leg, [
      { y: SNEAKER_COLLAR, out: TUCK, role: SHOE },
      { y: SNEAKER_COLLAR, out: SNEAKER_OUT, role: SHOE },
      ...SNEAKER_UPPER.map((y) => ({ y, out: SNEAKER_OUT, role: SHOE })),
      { y: SOLE_TOP, out: SOLE_OUT, role: SOLE },
      { y: SOLE_BOTTOM, out: SOLE_OUT, role: SOLE, at: FOOTPRINT_AT },
    ], { ...shoe, centred: true, bottom: 0 });
    const laces = { cell: PRINT_CELL.LACES, centre: [ridgeOf(upper, LACES_MIDDLE, LACES_SIZE[1]), LACES_MIDDLE], size: LACES_SIZE, along: "z", from: axis[1] } as const;
    const toeCap = { cell: PRINT_CELL.TOE_CAP, centre: [toeMiddle(upper, SOLE_TOP + TOE_CAP_SIZE[1]), SOLE_TOP + TOE_CAP_SIZE[1] / 2], size: TOE_CAP_SIZE, along: "z", from: axis[1] } as const;
    shells.push(
      trouserHem(hanging, side, shoe, JEANS_HEM, SNEAKER_OUT),
      { ...upper, print: laces },
      {
        ...fitted(fit, leg, [
          { y: SOLE_TOP + TOE_CAP_SIZE[1], out: TUCK, role: SHOE },
          { y: SOLE_TOP + TOE_CAP_SIZE[1], out: TOE_CAP_OUT, role: SHOE },
          ...SNEAKER_UPPER.filter((y) => y < SOLE_TOP + TOE_CAP_SIZE[1]).map((y) => ({ y, out: TOE_CAP_OUT, role: SHOE })),
          { y: SOLE_TOP, out: TOE_CAP_OUT, role: SHOE },
        ], { ...shoe, centred: true }),
        print: toeCap,
      },
    );
  }
  return shells;
}

/** Build `build`'s share of the clothes over its own fit: belts and cuffs for any who wear them; the casual man's tee hems, jeans hems and sneakers over his hung body. */
export function casualWear(build: number, fit: Fit): Shell[] {
  const hanging = (build & CASUAL_BUILDS) === 0 ? fit : hangingFit(fit);
  const shells = [...sleeves(build, fit, hanging)];
  if ((build & BELT_BUILDS) !== 0) shells.push(...beltAndHem(build, fit, hanging));
  if ((build & CASUAL_BUILDS) !== 0) shells.push(...feet(build, fit, hanging));
  return shells;
}

/** A stitched seam: overlapping round dots (m across) every `STITCH_STEP` m along a path on face `face`, sunk and shaded as a groove. */
const STITCH_STEP = 0.003;
const STITCH_DOT = 0.006;
const SEAM_SINK = -0.0003;
const SEAM_SHADE = 0.86;
/** Denim's seams and stitching wear paler than the cloth beside them. */
const WORN_SHADE = 1.18;

/** Grooves along the polyline `path` ((across, y) points, m) on `face`. */
export function seam(face: Decal["face"], path: readonly (readonly [number, number])[], shade = SEAM_SHADE): Decal[] {
  const dots: Decal[] = [];
  for (let p = 1; p < path.length; p++) {
    const [[ax, ay], [bx, by]] = [path[p - 1]!, path[p]!];
    const steps = Math.max(1, Math.ceil(Math.sqrt((bx - ax) ** 2 + (by - ay) ** 2) / STITCH_STEP));
    for (let s = p === 1 ? 0 : 1; s <= steps; s++) {
      const [x, y] = [ax + ((bx - ax) * s) / steps, ay + ((by - ay) * s) / steps];
      dots.push({ face, x0: x - STITCH_DOT / 2, x1: x + STITCH_DOT / 2, y0: y - STITCH_DOT / 2, y1: y + STITCH_DOT / 2, round: 1, edge: 0, raise: SEAM_SINK, shade, paint: -1, taper: 1 });
    }
  }
  return dots;
}

/** A rivet: a silver dot (m across) at each front pocket's corners. */
const RIVET = 0.007;
const rivet = (x: number, y: number): Decal => ({ face: "+z", x0: x - RIVET / 2, x1: x + RIVET / 2, y0: y - RIVET / 2, y1: y + RIVET / 2, round: 1, edge: 0, raise: 0.0003, shade: 1, paint: ROLE.BUCKLE, taper: 1 });

/** A front pocket's curved opening (m, his right; the left mirrors it) and a back pocket, its outline stitched paler, narrowing to the bottom. */
const FRONT_POCKET = [[0.085, BELT_BOTTOM], [0.1, 0.905], [0.125, 0.885], [0.16, 0.873], [0.2, 0.868]] as const;
const BACK_YOKE = [[0, 0.875], [0.08, 0.895], [0.16, 0.915]] as const;
const BACK_POCKET = { x0: 0.035, x1: 0.15, y0: 0.76, y1: 0.89, taper: 0.88, stitch: 0.004 } as const;
const BOTH_SIDES = [1, -1] as const;

/** Faded denim: each thigh's and knee's front washed lighter to `peak` times the cloth (m: middle, half width, half height), over `FADE_STEPS` nested ellipses so the wash has no edge. */
const FADE_STEPS = 16;
/** The reference's thighs read 1.4-1.8 times their shins' luminance, its knees 1.2-1.4; the knee's wash also lifts the shadow under the body's kneecap. */
const THIGH_FADE = { x: 0.085, y: 0.6, halfX: 0.07, halfY: 0.2, peak: 1.95 } as const;
const KNEE_FADE = { x: 0.09, y: 0.45, halfX: 0.05, halfY: 0.05, peak: 1.6 } as const;

function fade(wash: { x: number; y: number; halfX: number; halfY: number; peak: number }): Decal[] {
  return Array.from({ length: FADE_STEPS }, (_, k): Decal => {
    const share = 1 - k / FADE_STEPS;
    return { face: "+z", x0: wash.x - wash.halfX * share, x1: wash.x + wash.halfX * share, y0: wash.y - wash.halfY * share, y1: wash.y + wash.halfY * share, round: 1, edge: 0, raise: 0, shade: wash.peak ** (1 / FADE_STEPS), paint: -1, taper: 1 };
  });
}

/** A crew neck (the slot's scoop texel): the height (m, the man's rest) of the tip of the cone that cuts it, nothing, and its rib's width (m) down the cloth. On the man the ring stands 1.445 m up in front, 1.465 behind and 1.475 over the shoulders. */
const CREW_TIP = 1.378;
export const CREW_NECK = [CREW_TIP, 0, 0.0176] as const;
/** The same ring, wider and with no rib, under a suit's and a uniform's shirt collar: outside the collar's top, or cloth shows over it, and inside what the collar covers, or skin shows below it. */
export const JACKET_NECK = [1.375, 0, 0] as const;
export const UNIFORM_NECK = [1.3743, 0, 0] as const;

/**
 * The casual outfits' seams in the man's rest metres (the shorts wear the same over their own cut): the jeans' fly
 * (centre seam and J stitch), front pockets' curved openings with rivets, outer and inner leg seams, back yoke and pockets, faded thighs and knees.
 */
export const JEANS_DECALS: readonly Decal[] = [
  ...seam("+z", [[0, BELT_BOTTOM], [0, 0.79]]),
  ...seam("+z", [[0.032, BELT_BOTTOM], [0.032, 0.83], [0.022, 0.805], [0, 0.795]], WORN_SHADE),
  ...BOTH_SIDES.flatMap((side) => seam("+z", FRONT_POCKET.map(([x, y]) => [side * x, y] as const))),
  ...BOTH_SIDES.flatMap((side) => [rivet(side * FRONT_POCKET[0][0], BELT_BOTTOM - RIVET), rivet(side * FRONT_POCKET[4][0], FRONT_POCKET[4][1])]),
  ...seam("+x", [[-0.01, BELT_BOTTOM], [-0.01, HEM_TUBE_TOP]], WORN_SHADE),
  ...seam("-x", [[-0.01, BELT_BOTTOM], [-0.01, HEM_TUBE_TOP]], WORN_SHADE),
  ...BOTH_SIDES.flatMap((side) => seam("-z", BACK_YOKE.map(([x, y]) => [side * x, y] as const))),
  ...BOTH_SIDES.map((side): Decal => ({ face: "-z", x0: Math.min(side * BACK_POCKET.x0, side * BACK_POCKET.x1), x1: Math.max(side * BACK_POCKET.x0, side * BACK_POCKET.x1), y0: BACK_POCKET.y0, y1: BACK_POCKET.y1, round: 0.2, edge: BACK_POCKET.stitch, raise: SEAM_SINK, shade: WORN_SHADE, paint: -1, taper: BACK_POCKET.taper })),
  ...BOTH_SIDES.flatMap((side) => [...fade({ ...THIGH_FADE, x: side * THIGH_FADE.x }), ...fade({ ...KNEE_FADE, x: side * KNEE_FADE.x })]),
];
