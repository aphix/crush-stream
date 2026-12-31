import { hypot2 } from "../kernel/physics-core.js";
import { clamp } from "../kernel/scalar.ts";
import type { CityMarker } from "./city-markers.ts";

/** More labels than this would hide the view they are to help with. */
export const SENSES_MOST = 40;
/** More of the HUD's own boxes than this are not kept clear of. */
const KEPT_MOST = 24;
/** A label is this many times its own size up to `near` m from the player and its own size from `far` m on. */
const SIZE = { near: 25, far: 250, most: 1.7 } as const;
/** Labels keep this far (px) from the view's sides and foot, this far from its top, where the compass is, and this far from each other. */
const EDGE = 12;
const TOP = 84;
const GAP = 6;

/** Whether the senses pass over `marker` for `other` of its kind, for a player at (x, z): an open one goes before a shut one, then the nearer. */
function yieldsTo(marker: CityMarker, other: CityMarker, x: number, z: number): boolean {
  if (other === marker || other.kind !== marker.kind) return false;
  if (other.open !== marker.open) return other.open;
  return hypot2(other.x - x, other.z - z) < hypot2(marker.x - x, marker.z - z);
}

/** Writes 1 into `wanted` for each of `markers` that the senses show a player at (x, z), else 0: the best one of each kind, and whatever he has picked. Six bus stops would hide the one he can use. */
export function pickSensed(markers: readonly CityMarker[], x: number, z: number, selected: string | null, wanted: Uint8Array): void {
  for (let at = 0; at < markers.length; at++) {
    const marker = markers[at]!;
    wanted[at] = 1;
    if (marker.id === selected) continue;
    for (let other = 0; other < markers.length; other++) {
      if (!yieldsTo(marker, markers[other]!, x, z)) continue;
      wanted[at] = 0;
      break;
    }
  }
}

/** Finds a place on the page for the label of everything the senses show, each frame. Allocates nothing. */
export class SensesLayout {
  /** In: x, y, z (m) of the point each label stands over. */
  readonly points = new Float32Array(SENSES_MOST * 3);
  /** In: each label's width and height (px) at its own size. */
  readonly boxes = new Float32Array(SENSES_MOST * 2);
  /** In: how far (m) each is from the player; 1 in `first` for one that gets its place before the others whatever is nearer. */
  readonly away = new Float32Array(SENSES_MOST);
  readonly first = new Uint8Array(SENSES_MOST);
  /** In: 0 for one that is not to be shown and takes no room. */
  readonly wanted = new Uint8Array(SENSES_MOST).fill(1);
  /** The boxes (left, top, right, bottom in px) no label may lie on: first the HUD's own (`keepOff`), then each label once it has its place. */
  private readonly taken = new Float32Array((KEPT_MOST + SENSES_MOST) * 4);
  private keptCount = 0;
  private takenCount = 0;
  /** Out: 1 where there was room for it; its left and top (px) and its size; -1 or 1 for one at the left or right side because what it stands for is beyond it or behind the player. */
  readonly shown = new Uint8Array(SENSES_MOST);
  readonly left = new Float32Array(SENSES_MOST);
  readonly top = new Float32Array(SENSES_MOST);
  readonly size = new Float32Array(SENSES_MOST);
  readonly beyond = new Int8Array(SENSES_MOST);
  private readonly order = new Uint8Array(SENSES_MOST);

  /** From now on no label lies on `boxes`, the parts of the HUD that are read or pressed while the senses are up. */
  keepOff(boxes: readonly Pick<DOMRectReadOnly, "left" | "top" | "right" | "bottom">[]): void {
    this.keptCount = Math.min(boxes.length, KEPT_MOST);
    for (let at = 0; at < this.keptCount; at++) {
      const { left, top, right, bottom } = boxes[at]!;
      this.taken.set([left, top, right, bottom], at * 4);
    }
  }

  /** Lays the first `count` out on a `width` x `height` (px) page. `clip`: the camera's projection times its view, column by column. */
  lay(clip: ArrayLike<number>, count: number, width: number, height: number): void {
    this.shown.fill(0);
    this.takenCount = this.keptCount;
    const ranked = this.sort(count);
    for (let rank = 0; rank < ranked; rank++) {
      const at = this.order[rank]!;
      const size = SIZE.most - (SIZE.most - 1) * clamp((this.away[at]! - SIZE.near) / (SIZE.far - SIZE.near), 0, 1);
      this.size[at] = size;
      this.stand(at, clip, width, height, size);
      if (!this.findRoom(at, height)) continue;
      this.shown[at] = 1;
      this.take(at);
    }
  }

  /** Orders the wanted ones, the nearest first and before them those marked `first`; how many there are. */
  private sort(count: number): number {
    const { order, first, away } = this;
    let ranked = 0;
    for (let at = 0; at < count; at++) {
      if (this.wanted[at] === 0) continue;
      let to = ranked++;
      for (; to > 0; to--) {
        const before = order[to - 1]!;
        if (first[before]! > first[at]! || (first[before] === first[at] && away[before]! <= away[at]!)) break;
        order[to] = before;
      }
      order[to] = at;
    }
    return ranked;
  }

  /** Label `at` over its point, or at the side it lies beyond. */
  private stand(at: number, clip: ArrayLike<number>, width: number, height: number, size: number): void {
    const x = this.points[at * 3]!;
    const y = this.points[at * 3 + 1]!;
    const z = this.points[at * 3 + 2]!;
    const wide = this.boxes[at * 2]! * size;
    const high = this.boxes[at * 2 + 1]! * size;
    const depth = clip[3]! * x + clip[7]! * y + clip[11]! * z + clip[15]!;
    const across = clip[0]! * x + clip[4]! * y + clip[8]! * z + clip[12]!;
    const isAhead = depth > 0 && Math.abs(across) <= depth;
    const down = isAhead ? (0.5 - (clip[1]! * x + clip[5]! * y + clip[9]! * z + clip[13]!) / depth / 2) * height : height / 2;
    const last = width - EDGE - wide;
    this.beyond[at] = isAhead ? 0 : across < 0 ? -1 : 1;
    this.left[at] = isAhead ? clamp((across / depth / 2 + 0.5) * width - wide / 2, EDGE, last) : across < 0 ? EDGE : last;
    this.top[at] = clamp(down - high, TOP, height - EDGE - high);
  }

  /** Moves label `at` off every box that is taken: up as long as there is room, else down; false where there is none. */
  private findRoom(at: number, height: number): boolean {
    const from = this.top[at]!;
    const high = this.boxes[at * 2 + 1]! * this.size[at]!;
    for (let box = this.covered(at); box >= 0; box = this.covered(at)) this.top[at] = this.taken[box + 1]! - GAP - high;
    if (this.top[at]! >= TOP) return true;
    this.top[at] = from;
    for (let box = this.covered(at); box >= 0; box = this.covered(at)) this.top[at] = this.taken[box + 3]! + GAP;
    return this.top[at]! + high <= height - EDGE;
  }

  /** Where in `taken` a box begins that label `at` lies on, -1 for none. */
  private covered(at: number): number {
    // Half a pixel less than the gap a label was just moved by, or rounding would have it moved forever.
    const gap = GAP - 0.5;
    const left = this.left[at]! - gap;
    const top = this.top[at]! - gap;
    const right = this.left[at]! + this.boxes[at * 2]! * this.size[at]! + gap;
    const bottom = this.top[at]! + this.boxes[at * 2 + 1]! * this.size[at]! + gap;
    for (let box = 0; box < this.takenCount * 4; box += 4) {
      if (left < this.taken[box + 2]! && this.taken[box]! < right && top < this.taken[box + 3]! && this.taken[box + 1]! < bottom) return box;
    }
    return -1;
  }

  private take(at: number): void {
    const box = this.takenCount++ * 4;
    this.taken[box] = this.left[at]!;
    this.taken[box + 1] = this.top[at]!;
    this.taken[box + 2] = this.left[at]! + this.boxes[at * 2]! * this.size[at]!;
    this.taken[box + 3] = this.top[at]! + this.boxes[at * 2 + 1]! * this.size[at]!;
  }
}
