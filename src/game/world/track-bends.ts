import { detCos } from "../kernel/physics-core.js";
import type { TrackPath } from "./track.ts";

/** One turn of a course, as a co-driver calls it; `from`, `tightest` and `to` are arc lengths (m) on the loop. */
export type Bend = {
  /** 1 (tightest) to 6 (nearly flat out). */
  grade: number;
  isHairpin: boolean;
  /** For a car going the course's way; it is the other side for one going against it. */
  isLeft: boolean;
  from: number;
  tightest: number;
  to: number;
};

/** The road's bend is read over this length (m): about what a car at speed can round off, and it joins a bend drawn in pieces. */
const SPAN = 20;
/** Gentler than this (1/m) the road is straight. */
const STRAIGHT = 1 / 200;
/** A bend is called as far as the road bends this share of its tightest: one that opens and closes, or tightens a lot, is two calls. */
const OPENS = 0.5;
/** Its tight part is where the road bends this share of its tightest. */
const EVEN = 0.8;
/** What a car keeps from the road's edge (m) as it takes a bend from the outside in: about half its width. */
const EDGE = 1;
/** The widest line (m of radius) through a bend of each grade, 1 first: about 55, 70, 85, 105, 130 and 180 km/h at 1 g. Wider than the last, nobody lifts for it. */
const GRADE_RADIUS = [25, 40, 60, 90, 140, 250] as const;
const HAIRPIN_TURN = (120 * Math.PI) / 180;

/** The radius (m) of the line from the outside to the inside and out again through a bend of radius `radius` that turns by `turn` rad, on a road with `room` m each side of its middle. */
function lineRadius(radius: number, turn: number, room: number): number {
  const half = detCos(Math.min(turn, Math.PI) / 2);
  return radius + (room * (1 + half)) / (1 - half);
}

/** Signed curvature (1/m) of the loop `path` read over `SPAN`, by sample. */
function openedCurvature(path: TrackPath): Float64Array {
  const { count, curv, length } = path;
  const reach = Math.max(1, Math.round((SPAN * count) / length / 2));
  const out = new Float64Array(count);
  let sum = 0;
  for (let k = -reach; k <= reach; k++) sum += curv[(k + count) % count]!;
  for (let k = 0; k < count; k++) {
    out[k] = sum / (2 * reach + 1);
    sum += curv[(k + reach + 1) % count]! - curv[(k - reach + count) % count]!;
  }
  return out;
}

/** The turns of the closed loop `path` a driver lifts for, in driving order. */
export function bendsOf(path: TrackPath): readonly Bend[] {
  const { count, length } = path;
  const step = length / count;
  const opened = openedCurvature(path);
  const at = (k: number): number => opened[k % count]!;
  const bends: Bend[] = [];

  const call = (from: number, to: number): void => {
    let peak = 0;
    let turn = 0;
    let room = 0;
    for (let k = from; k < to; k++) {
      peak = Math.max(peak, Math.abs(at(k)));
      turn += Math.abs(at(k)) * step;
      room += (path.half[k % count]! - EDGE) / (to - from);
    }
    const line = lineRadius(1 / peak, turn, room);
    const grade = GRADE_RADIUS.findIndex((radius) => line < radius) + 1;
    if (grade === 0) return;
    // The middle of its tight part, not the one sample that happens to be the tightest: a long even curve has no such place.
    const isTight = (k: number): boolean => Math.abs(at(k)) >= EVEN * peak;
    let first = from;
    let last = to - 1;
    while (!isTight(first)) first++;
    while (!isTight(last)) last--;
    const place = (k: number): number => (k % count) * step;
    bends.push({ grade, isHairpin: grade <= 2 && turn >= HAIRPIN_TURN, isLeft: at(first) > 0, from: place(from), tightest: place((first + last) >> 1), to: place(to) });
  };

  /** Calls the stretch from `from` to `to`, which bends one way: its tightest part, as far as the road bends half as much, and what is left on either side by itself. */
  const cut = (from: number, to: number): void => {
    if ((to - from) * step < SPAN) return;
    let peak = from;
    for (let k = from; k < to; k++) if (Math.abs(at(k)) > Math.abs(at(peak))) peak = k;
    const isIn = (k: number): boolean => Math.abs(at(k)) >= OPENS * Math.abs(at(peak));
    let first = peak;
    let end = peak + 1;
    while (first > from && isIn(first - 1)) first--;
    while (end < to && isIn(end)) end++;
    // What is left too short to be a call of its own is this one's way in or out.
    if ((first - from) * step < SPAN) first = from;
    if ((to - end) * step < SPAN) end = to;
    cut(from, first);
    call(first, end);
    cut(end, to);
  };

  /** Which way the road bends at `k`; 0 where it is straight. */
  const sideAt = (k: number): number => (Math.abs(at(k)) < STRAIGHT ? 0 : Math.sign(at(k)));
  // Read from a straight on, so no bend lies across the ends of the walk.
  let start = 0;
  while (start < count && sideAt(start) !== 0) start++;
  for (let from = start; from < start + count; ) {
    const side = sideAt(from);
    let to = from + 1;
    while (to < start + count && sideAt(to) === side) to++;
    if (side !== 0) cut(from, to);
    from = to;
  }
  return bends.sort((one, other) => one.from - other.from);
}

/** How far (m) on from `along` the place `to` of a loop `length` round lies, driven the course's way or (`isBack`) against it. */
function onward(length: number, along: number, to: number, isBack: boolean): number {
  const gap = isBack ? along - to : to - along;
  return ((gap % length) + length) % length;
}

/** Index of the next bend from `along` on: the one whose tightest place he reaches first; -1 with none. */
export function nextBend(bends: readonly Bend[], length: number, along: number, isBack: boolean): number {
  let next = -1;
  let least = Infinity;
  for (let i = 0; i < bends.length; i++) {
    const gap = onward(length, along, bends[i]!.tightest, isBack);
    if (gap >= least) continue;
    least = gap;
    next = i;
  }
  return next;
}

/** Metres from `along` to where `bend` begins; 0 from there to its tightest place. */
export function metresTo(bend: Bend, length: number, along: number, isBack: boolean): number {
  const begins = onward(length, along, isBack ? bend.to : bend.from, isBack);
  return begins > onward(length, along, bend.tightest, isBack) ? 0 : begins;
}
