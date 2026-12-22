import type * as THREE from "three";

/** A part's top is read at its highest vertex in each plan cell this wide (m): a skin over the part clears every vertex of the cell to within its tilt over 5 cm. */
const TOP_CELL = 0.05;
/** Per part geometry, which cars share, its top samples in its own frame (`topSamples`). */
const topsOf = new WeakMap<THREE.BufferGeometry, Float32Array>();

/** `geometry`'s highest vertex (own frame, x y z each) in each `TOP_CELL` plan cell: what a skin over it must clear. */
export function topSamples(geometry: THREE.BufferGeometry): Float32Array {
  const known = topsOf.get(geometry);
  if (known) return known;
  const pos = geometry.getAttribute("position");
  const best = new Map<string, number>();
  for (let i = 0; i < pos.count; i++) {
    const key = `${Math.floor(pos.getX(i) / TOP_CELL)},${Math.floor(pos.getZ(i) / TOP_CELL)}`;
    const at = best.get(key);
    if (at === undefined || pos.getY(i) > pos.getY(at)) best.set(key, i);
  }
  const out = new Float32Array(best.size * 3);
  let n = 0;
  for (const i of best.values()) {
    out[n++] = pos.getX(i);
    out[n++] = pos.getY(i);
    out[n++] = pos.getZ(i);
  }
  topsOf.set(geometry, out);
  return out;
}

/** The plan rows (m of z) the samples are sorted into: about a bonnet triangle's span, so a triangle reads only the few rows it crosses. */
const ROW = 0.1;

/** Points of the parts under a skin, in the skin's frame, and the skin over each. Working room every car shares: filled and read within one hold. */
export class PartSamples {
  /** x, y, z of each sample (the first `count`), row by row once sorted. */
  at = new Float64Array(0);
  /** Per sample, the height of the highest up-facing triangle over it in plan and that triangle's first corner (-1: none), as last `read`. */
  skin = new Float64Array(0);
  corner = new Int32Array(0);
  count = 0;
  /** What `sort` writes into, then swaps with `at`. */
  private spare = new Float64Array(0);
  /** Each row's first sample; the rows start at z `low`. */
  private rowAt = new Int32Array(0);
  private rows = 0;
  private low = 0;

  /** Room for `count` samples in `at`, those written so far kept. */
  reserve(count: number): void {
    if (this.at.length >= count * 3) return;
    const grown = new Float64Array(2 * count * 3);
    grown.set(this.at);
    this.at = grown;
    this.spare = new Float64Array(grown.length);
    this.skin = new Float64Array(2 * count);
    this.corner = new Int32Array(2 * count);
  }

  /** The first `count` samples of `at` in their rows. */
  sort(count: number): void {
    const { at, spare } = this;
    let low = Infinity;
    let high = -Infinity;
    for (let n = 0; n < count; n++) {
      low = Math.min(low, at[n * 3 + 2]!);
      high = Math.max(high, at[n * 3 + 2]!);
    }
    this.count = count;
    this.low = low;
    this.rows = count === 0 ? 0 : Math.floor((high - low) / ROW) + 1;
    if (this.rowAt.length < this.rows + 2) this.rowAt = new Int32Array(2 * (this.rows + 2));
    const { rowAt } = this;
    rowAt.fill(0, 0, this.rows + 2);
    for (let n = 0; n < count; n++) rowAt[Math.floor((at[n * 3 + 2]! - low) / ROW) + 2]!++;
    for (let row = 0; row < this.rows; row++) rowAt[row + 2]! += rowAt[row + 1]!;
    for (let n = 0; n < count; n++) {
      const to = rowAt[Math.floor((at[n * 3 + 2]! - low) / ROW) + 1]!++ * 3;
      for (let k = 0; k < 3; k++) spare[to + k] = at[n * 3 + k]!;
    }
    this.at = spare;
    this.spare = at;
  }

  /** Reads the skin over every sample into `skin` and `corner`: the triangles of `corners` over `pos`, each vertex raised by the `lift` of its welded point (`weld`). */
  read(corners: ArrayLike<number>, pos: Float32Array, weld: Int32Array, lift: Float32Array): void {
    const { at, skin, corner, rowAt, rows, low } = this;
    skin.fill(-Infinity, 0, this.count);
    corner.fill(-1, 0, this.count);
    for (let t = 0; t + 2 < corners.length; t += 3) {
      const a = corners[t]! * 3;
      const b = corners[t + 1]! * 3;
      const c = corners[t + 2]! * 3;
      const zLow = Math.min(pos[a + 2]!, pos[b + 2]!, pos[c + 2]!);
      const zHigh = Math.max(pos[a + 2]!, pos[b + 2]!, pos[c + 2]!);
      const first = Math.max(0, Math.floor((zLow - low) / ROW));
      const last = Math.min(rows - 1, Math.floor((zHigh - low) / ROW));
      if (first > last) continue;
      if ((pos[b + 2]! - pos[a + 2]!) * (pos[c]! - pos[a]!) - (pos[b]! - pos[a]!) * (pos[c + 2]! - pos[a + 2]!) <= 0) continue;
      const den = (pos[b + 2]! - pos[c + 2]!) * (pos[a]! - pos[c]!) + (pos[c]! - pos[b]!) * (pos[a + 2]! - pos[c + 2]!);
      const xLow = Math.min(pos[a]!, pos[b]!, pos[c]!);
      const xHigh = Math.max(pos[a]!, pos[b]!, pos[c]!);
      const ya = pos[a + 1]! + lift[weld[corners[t]!]!]!;
      const yb = pos[b + 1]! + lift[weld[corners[t + 1]!]!]!;
      const yc = pos[c + 1]! + lift[weld[corners[t + 2]!]!]!;
      for (let n = rowAt[first]!; n < rowAt[last + 1]!; n++) {
        const x = at[n * 3]!;
        const z = at[n * 3 + 2]!;
        if (x < xLow || x > xHigh || z < zLow || z > zHigh) continue;
        const l1 = ((pos[b + 2]! - pos[c + 2]!) * (x - pos[c]!) + (pos[c]! - pos[b]!) * (z - pos[c + 2]!)) / den;
        const l2 = ((pos[c + 2]! - pos[a + 2]!) * (x - pos[c]!) + (pos[a]! - pos[c]!) * (z - pos[c + 2]!)) / den;
        if (l1 < 0 || l2 < 0 || l1 + l2 > 1) continue;
        const y = l1 * ya + l2 * yb + (1 - l1 - l2) * yc;
        if (y <= skin[n]!) continue;
        skin[n] = y;
        corner[n] = t;
      }
    }
  }
}
