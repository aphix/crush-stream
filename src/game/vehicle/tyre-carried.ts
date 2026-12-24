import { hypot2, hypot3 } from "../kernel/physics-core.js";
import type { CarFrame } from "./car-rig.ts";

/** How steeply (m/m) the tyre's surface is carried on past the tread's edges and the arc's ends: a point near an edge is held a little, never with a step. */
export const FALL = 1;
/** How far (m) over the tyre's surface a skin point may rest and still be held: the hood and fenders, not the roof. */
export const REACH = 0.5;
/** The elements of a wheel's matrix that place its tyre: the axle (first column) and the hub (last). */
export const HELD_ELEMENTS = [0, 1, 2, 12, 13, 14] as const;
/** How far (m, summed over x, y and z) the crush must carry a skin vertex off its rest before the hold reads it as carried onto a tyre: the rest set holds what barely moved. */
const CARRIED_MIN = 0.01;
/** How far (m) over a tyre's surface a carried vertex must come to be held: the skin a lift there moves with a frame's crush to spare; all of `REACH` held every crushed nose point and doubled the hold. */
const CARRIED_REACH = 0.1;

/** How far (m) a hub may go before the vertices near its tyre are listed again (`Carried.moved`): in a race one search in 6 to 15 makes a new list. */
const LIST_ROOM = 0.05;
/** Numbers in a wheel's `listed` record: the sphere's middle and its radius. */
const LISTED = 4;

/**
 * The share of two skin points' rest height apart that a lift under the lower one leaves between them: a held point lifts the skin resting above it, less
 * the rest of the way between. Each held point lifted to its own height alone, a crushed nose's side stacked into one band and crossed itself.
 */
export const ROW_KEEP = 0.1;

/** Bytes of a hold's `dirty` read at once to pass the clean ones: few of a hold's points are dirty. */
export const DIRTY_WORD = Uint32Array.BYTES_PER_ELEMENT;

/** `v` to the nearest multiple of `step`. */
export function onGrid(v: number, step: number): number {
  return Math.round(v / step) * step;
}

/** Whether poses `a` and `b` (wheels' axles and hubs, NaN for a wheel gone) are each within `step` of one another, and the same wheels are gone in both. */
export function poseWithin(a: Float64Array, b: Float64Array, step: number): boolean {
  for (let k = 0; k < a.length; k++) {
    if (Number.isNaN(a[k]!) !== Number.isNaN(b[k]!)) return false;
    if (Math.abs(a[k]! - b[k]!) > step) return false;
  }
  return true;
}

/** How far (m) point `i` of `pos` stands over the upper surface of tyre `tyre` of hub h, unit axle a and scale `scale`, less `gap`; the surface carried on past its edges at `FALL`. */
export function clearOver(tyre: CarFrame["rig"]["tyre"], pos: ArrayLike<number>, i: number, h: ArrayLike<number>, a: ArrayLike<number>, scale: number, gap: number): number {
  const dx = pos[i]! - h[0]!;
  const dy = pos[i + 1]! - h[1]!;
  const dz = pos[i + 2]! - h[2]!;
  const flat = hypot2(a[0]!, a[2]!);
  const fx = -a[2]! / flat;
  const fz = a[0]! / flat;
  const up = -fz * a[1]! * dx + (fz * a[0]! - fx * a[2]!) * dy + fx * a[1]! * dz;
  const ahead = dx * fx + dz * fz;
  const along = dx * a[0]! + dy * a[1]! + dz * a[2]!;
  const r = tyre.r * scale;
  const top = Math.sqrt(Math.max(0, r * r - ahead * ahead)) - FALL * (Math.max(0, Math.abs(ahead) - r) + Math.max(0, Math.abs(along) - tyre.halfW * scale));
  return up - top - gap;
}

/** The tyre hold's carried set and caps: its own buffers, and the hold's tables they read and write (the same arrays, held here). */
export type Carried = {
  /** Per vertex, bit w: it rests inside wheel w's tyre (the wheel well behind it): never held, wherever the crush carries it. */
  restInside: Uint8Array;
  /** Per wheel, the vertices added to `over` (the first `n` entries, ascending): buffers made with `over`, written in place. */
  at: Int32Array[];
  n: Int32Array;
  /** The scratch a wheel's carried set is listed into. */
  scratch: Int32Array;
  /** Per wheel, what its set was last made from (`ADMIT_KEY` numbers: its `wheelNow` elements, whether it was gone, whether the skin was crushed), and whether it still stands as made (`admitCarried`). */
  admitted: Float64Array;
  admitOk: Uint8Array;
  /** The standing tyres' highest top plus the gap over them (m) this hold (`findCaps`): what caps a point's lift (`capLift`). */
  tyreTop: number;
  /** Per wheel, the vertices written `CARRIED_MIN` off their rest that a tyre there can carry however it is steered (the first `movedN[w]`, ascending), and the sphere they were listed in (its hub then, and the radius): listed again once the skin is written, or the hub has left the room the sphere has (`LIST_ROOM`). */
  moved: Int32Array[];
  movedN: Int32Array;
  listed: Float64Array;
  written: Float32Array;
  rest: Float32Array;
  liftable: Uint8Array;
  over: Float32Array[];
  wheelNow: Float64Array;
  heldAt: Float64Array;
  ownLift: Float32Array;
  lift: Float32Array;
  rep: Int32Array;
  push: Float32Array;
  pushDir: Float32Array;
  dirty: Uint8Array;
  dirtyWords: Uint32Array;
  start: Int32Array;
  to: Int32Array;
  drop: Float32Array;
  /** The edges the other way (`downTo[downStart[q]..downStart[q + 1]]` are the points with an upward edge to `q`): who a lowered point's carry is owed from. */
  downStart: Int32Array;
  downTo: Int32Array;
  /** The points `carryLift` processed or raised since the last cap (the first `touchedN`, each once by `mark`): the only ones a cap can lower. */
  touched: Int32Array;
  touchedN: number;
  mark: Uint8Array;
};

/** The carried set's buffers for a skin of `vertices` vertices, over the hold's tables `tables`: only what one hold leaves for the next is this car's own. */
export function newCarried(vertices: number, tables: Omit<Carried, "restInside" | "at" | "n" | "admitted" | "admitOk" | "moved" | "movedN" | "listed" | "touchedN" | "tyreTop">): Carried {
  return { restInside: new Uint8Array(vertices), at: [], n: new Int32Array(4), admitted: new Float64Array(4 * ADMIT_KEY), admitOk: new Uint8Array(4), moved: Array.from({ length: 4 }, () => new Int32Array(vertices)), movedN: new Int32Array(4), listed: new Float64Array(4 * LISTED).fill(NaN), touchedN: 0, tyreTop: -Infinity, ...tables };
}

/** Lists into `c.moved[w]` the vertices written `CARRIED_MIN` off their rest inside wheel `w`'s sphere (`listed`), ascending; how many. */
function listMoved(c: Carried, w: number): number {
  const { written, rest, listed } = c;
  const moved = c.moved[w]!;
  const x = listed[w * LISTED]!;
  const y = listed[w * LISTED + 1]!;
  const z = listed[w * LISTED + 2]!;
  const radius = listed[w * LISTED + 3]!;
  let n = 0;
  for (let v = 0, i = 0; i < written.length; v++, i += 3) {
    const dz = written[i + 2]! - z;
    if (Math.abs(dz) > radius) continue;
    const dx = written[i]! - x;
    const dy = written[i + 1]! - y;
    if (dx * dx + dy * dy + dz * dz > radius * radius) continue;
    if (Math.abs(written[i]! - rest[i]!) + Math.abs(written[i + 1]! - rest[i + 1]!) + Math.abs(written[i + 2]! - rest[i + 2]!) >= CARRIED_MIN) moved[n++] = v;
  }
  return n;
}

/**
 * Each standing tyre's carried set, from the skin as last written and the wheels now (`wheelNow`): the vertices the crush carried to within `CARRIED_REACH` over the tyre's top half
 * (a fender resting farther ahead, carried back onto the tyre, stood through it unheld), held at `REACH` so they keep the full gap; only a vertex written `CARRIED_MIN` off its rest
 * counts, and none while the skin is uncrushed. The last set is put back first, so the set never depends on what earlier holds read. Returns the wheels (bit w) whose set changed. `skinWritten`: the skin was written since the last call, so the vertices it moved are listed again.
 */
export function admitCarried(c: Carried, tyre: { r: number; halfW: number }, count: number, gone: number, crushed: boolean, skinWritten: boolean): number {
  if (skinWritten) {
    c.admitOk.fill(0);
    c.listed.fill(NaN);
  }
  let changed = 0;
  for (let w = 0; w < count; w++) {
    // A wheel made from what it is made from now stands as made: nothing but `over` found again (which clears `admitOk`) or a written skin changes its set.
    if (c.admitOk[w] === 1 && sameAdmission(c, w, gone, crushed)) continue;
    changed |= admitWheel(c, tyre, w, gone, crushed);
    noteAdmission(c, w, gone, crushed);
  }
  return changed;
}

/** Numbers in a wheel's `admitted` record: its `wheelNow` elements, then whether it was gone and whether the skin was crushed. */
const ADMIT_KEY = HELD_ELEMENTS.length + 2;

/** Whether wheel `w` is as `admitted` has it (a gone wheel's NaN pose matches itself). */
function sameAdmission(c: Carried, w: number, gone: number, crushed: boolean): boolean {
  const at = w * ADMIT_KEY;
  const o = w * HELD_ELEMENTS.length;
  for (let k = 0; k < HELD_ELEMENTS.length; k++) {
    const now = c.wheelNow[o + k]!;
    const was = c.admitted[at + k]!;
    if (now !== was && !(now !== now && was !== was)) return false;
  }
  return c.admitted[at + HELD_ELEMENTS.length] === ((gone >> w) & 1) && c.admitted[at + HELD_ELEMENTS.length + 1] === (crushed ? 1 : 0);
}

function noteAdmission(c: Carried, w: number, gone: number, crushed: boolean): void {
  const at = w * ADMIT_KEY;
  const o = w * HELD_ELEMENTS.length;
  for (let k = 0; k < HELD_ELEMENTS.length; k++) c.admitted[at + k] = c.wheelNow[o + k]!;
  c.admitted[at + HELD_ELEMENTS.length] = (gone >> w) & 1;
  c.admitted[at + HELD_ELEMENTS.length + 1] = crushed ? 1 : 0;
  c.admitOk[w] = 1;
}

/** `admitCarried` for wheel `w`: a function of its own, so its long loops are not OSR entries of a caller that left them deopting on every exit. Bit `w` when its set changed. */
function admitWheel(c: Carried, tyre: { r: number; halfW: number }, w: number, gone: number, crushed: boolean): number {
  const { written, restInside, liftable, scratch: next, listed } = c;
  const e = c.wheelNow;
  const over = c.over[w];
  if (over === undefined) return 0;
  const wasN = c.n[w]!;
  const was = c.at[w]!;
  for (let k = 0; k < wasN; k++) {
    over[was[k]!] = NaN;
    liftable[was[k]!]! &= ~(1 << w);
  }
  let n = 0;
  const o = w * HELD_ELEMENTS.length;
  const scale = hypot3(e[o]!, e[o + 1]!, e[o + 2]!);
  if (crushed && !((gone >> w) & 1) && scale > 0) {
    const ax = e[o]! / scale;
    const ay = e[o + 1]! / scale;
    const az = e[o + 2]! / scale;
    const flat = hypot2(ax, az);
    const fx = -az / flat;
    const fz = ax / flat;
    const ux = -fz * ay;
    const uy = fz * ax - fx * az;
    const uz = fx * ay;
    const r = tyre.r * scale;
    const halfW = tyre.halfW * scale;
    const reach = halfW + CARRIED_REACH;
    const hx = e[o + 3]!;
    const hy = e[o + 4]!;
    const hz = e[o + 5]!;
    // No point the tyre can carry stands farther than this off its hub.
    const far = hypot2(r + CARRIED_REACH, reach);
    const sphere = w * LISTED;
    if (!(hypot3(hx - listed[sphere]!, hy - listed[sphere + 1]!, hz - listed[sphere + 2]!) + far <= listed[sphere + 3]!)) {
      listed[sphere] = hx;
      listed[sphere + 1] = hy;
      listed[sphere + 2] = hz;
      listed[sphere + 3] = far + LIST_ROOM;
      c.movedN[w] = listMoved(c, w);
    }
    const moved = c.moved[w]!;
    // Plan test first: `FALL` carries the tyre's surface on past the tread, where most of a crushed nose stands under it.
    for (let m = 0; m < c.movedN[w]!; m++) {
      const v = moved[m]!;
      const i = v * 3;
      const dx = written[i]! - hx;
      const dz = written[i + 2]! - hz;
      const ahead = dx * fx + dz * fz;
      if (Math.abs(ahead) >= r) continue;
      const dy = written[i + 1]! - hy;
      const along = dx * ax + dy * ay + dz * az;
      if (Math.abs(along) >= reach || !Number.isNaN(over[v]!) || (restInside[v]! >> w) & 1) continue;
      const up = ux * dx + uy * dy + uz * dz;
      if (up > 0 && up - Math.sqrt(r * r - ahead * ahead) + FALL * Math.max(0, Math.abs(along) - halfW) < CARRIED_REACH) next[n++] = v;
    }
  }
  let same = n === wasN;
  for (let k = 0; same && k < n; k++) same = next[k] === was[k];
  for (let k = 0; k < n; k++) {
    was[k] = next[k]!;
    over[next[k]!] = REACH;
    liftable[next[k]!]! |= 1 << w;
  }
  c.n[w] = n;
  return same ? 0 : 1 << w;
}

/**
 * Caps every lift (`capLift`): no carried, sag or levelled lift raises a point over the higher of where it rested and the standing tyres' top plus `gap` over them; its own tyre lift stays whole.
 * One top for every point keeps the cap rising with rest height, so it keeps the rest order `carryLift` holds: a per-point tyre folded rows the crush moved over a tyre.
 */
export function findCaps(c: Carried, tyre: { r: number; halfW: number }, gap: number, wheels: number, gone: number): void {
  const { heldAt, lift } = c;
  let tyreTop = -Infinity;
  for (let w = 0; w < wheels; w++) {
    if ((gone >> w) & 1) continue;
    const o = w * HELD_ELEMENTS.length;
    // The axle's columns carry the wheel's scale.
    tyreTop = Math.max(tyreTop, heldAt[o + 4]! + Math.abs(heldAt[o + 1]!) * tyre.halfW + hypot2(heldAt[o]!, heldAt[o + 2]!) * tyre.r + gap);
  }
  c.tyreTop = tyreTop;
  // No cap is under 0: a point with no lift is under its own.
  for (let p = 0; p < lift.length; p++) if (lift[p]! > 0) capLift(c, p);
  forgetTouched(c);
  recarry(c);
}

/**
 * Point `p`'s lift is cut to its cap, and the column it is in is owed a carry again (`recarry`): `p` for the points above it, and the points below it that
 * lead to it for `p` itself, so a point that held its own lift keeps its rows over the tyre's top as one that was lowered does.
 */
function capLift(c: Carried, p: number): void {
  const y = c.rep[p]! * 3 + 1;
  const cap = Math.max(c.ownLift[p]!, Math.max(c.rest[y]!, c.tyreTop) - c.written[y]!);
  if (!(c.lift[p]! > cap)) return;
  c.lift[p] = cap;
  c.dirty[p] = 1;
  for (let e = c.downStart[p]!; e < c.downStart[p + 1]!; e++) c.dirty[c.downTo[e]!] = 1;
}

/** Every point is capped: none is owed one. */
function forgetTouched(c: Carried): void {
  for (let k = 0; k < c.touchedN; k++) c.mark[c.touched[k]!] = 0;
  c.touchedN = 0;
}

/**
 * Lowers to its cap the lift of each point `carryLift` touched since the last cap (every other lift is as `findCaps` left it, under its cap), then carries again over the columns it lowered a point of (`recarry`).
 * The cap cuts what a carry raised a point by, never the order the carry keeps: rows the crush wrote stacked at one spot under a tyre's top stay over one another by their kept share, not all on the cap.
 */
export function capAtRest(c: Carried): void {
  for (let k = 0; k < c.touchedN; k++) capLift(c, c.touched[k]!);
  forgetTouched(c);
  recarry(c);
}

/** Every lift and push carried up the mesh's edges, lowest point first: the higher end of an edge stands at most its `drop` short of the lower end's. It lists the points it processes or raises (`touched`) for the next cap. Only from points `dirty` (raised since they last carried): lifts only rise within a hold, so a point that has not risen has nothing new to carry. */
export function carryLift(c: Carried): void {
  const { start, to, drop, lift, push, pushDir, dirty, dirtyWords, mark, touched } = c;
  for (let word = 0; word < dirtyWords.length; word++) {
    if (dirtyWords[word] === 0) continue;
    // A byte set below by an earlier point of this word is read here, after it.
    for (let p = word * DIRTY_WORD; p < (word + 1) * DIRTY_WORD; p++) {
      if (dirty[p] === 0) continue;
      dirty[p] = 0;
      const up = lift[p]!;
      const out = push[p]!;
      if (up <= 0 && out <= 0) continue;
      if (mark[p] === 0) {
        mark[p] = 1;
        touched[c.touchedN++] = p;
      }
      for (let e = start[p]!; e < start[p + 1]!; e++) {
        const q = to[e]!;
        const carried = up - drop[e]!;
        if (carried > lift[q]!) {
          lift[q] = carried;
          dirty[q] = 1;
          if (mark[q] === 0) {
            mark[q] = 1;
            touched[c.touchedN++] = q;
          }
        }
        const carriedOut = out - drop[e]!;
        if (carriedOut > push[q]!) {
          push[q] = carriedOut;
          dirty[q] = 1;
          for (let a = 0; a < 3; a++) pushDir[q * 3 + a] = pushDir[p * 3 + a]!;
        }
      }
    }
  }
}

/**
 * The carry again after the cap, from the capped points and the points below them: a point above one stands over it by at most the kept share (`ROW_KEEP`) of their rest rise (or on its cap, if
 * that is higher), counted in drawn height. In lift space the carry would stretch with the crush: a point written far over the one below it stood that far over the tyre's top. It raises
 * lifts only up to what the carry before the cap gave, and lists nothing: what it raises is not capped again.
 */
function recarry(c: Carried): void {
  const { start, to, drop, lift, ownLift, rest, written, rep, dirty, dirtyWords, tyreTop } = c;
  for (let word = 0; word < dirtyWords.length; word++) {
    if (dirtyWords[word] === 0) continue;
    for (let p = word * DIRTY_WORD; p < (word + 1) * DIRTY_WORD; p++) {
      if (dirty[p] === 0) continue;
      dirty[p] = 0;
      const up = lift[p]!;
      if (up <= 0) continue;
      const yp = rep[p]! * 3 + 1;
      const drawn = written[yp]! + up;
      for (let e = start[p]!; e < start[p + 1]!; e++) {
        const q = to[e]!;
        let carried = up - drop[e]!;
        if (carried <= lift[q]!) continue;
        const yq = rep[q]! * 3 + 1;
        carried = Math.min(carried, Math.max(ownLift[q]!, Math.max(rest[yq]!, tyreTop) - written[yq]!, drawn + ROW_KEEP * (rest[yq]! - rest[yp]!) - written[yq]!));
        if (carried <= lift[q]!) continue;
        lift[q] = carried;
        dirty[q] = 1;
      }
    }
  }
}
