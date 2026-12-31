/** Quads it holds, a power of two: about ten minutes of a snowy evening's feet and wheels, whose crowd is drawn no further than 80 m from the lens. */
const PAST_QUADS = 65536;
/** Steps the maps' eight bits have: the deepest print has filled up after as many. */
const DEPTH_STEPS = 255;

/** A quad's floats here: its corners (x, z each), how far across it reaches, where along it begins and ends, its kind, and its half width, half length and depth. */
const ROW = 15;
const ACROSS = 8;
const FROM = 9;
const TO = 10;
const KIND_AT = 11;
const SIZE = 12;
/** Its middle (x, z) and how far (m) it reaches round that. */
const PLACE = 3;

/** The vertex buffers of `SnowTracks`: floats a corner in each. */
export type QuadBuffers = { readonly at: Float32Array; readonly on: Float32Array; readonly size: Float32Array };
export const CORNER = 3;
export const SIZE_FLOATS = 4;

/** A window's low corner (x, z). */
type Low = ArrayLike<number>;

/** What was pressed into the snow of late, wherever the fine window was: ground it comes back to is drawn from this, as shallow as it would have become. */
export class SnowPast {
  /** Steps of depth every print has lost to the fades since the first. */
  faded = 0;
  private readonly places = new Float32Array(PAST_QUADS * PLACE);
  private readonly rows = new Float32Array(PAST_QUADS * ROW);
  private readonly made = new Int32Array(PAST_QUADS);
  /** Quads kept since the start, and the first of them still here: a quad's number is its place in that count. */
  private kept = 0;
  private oldest = 0;

  /** Quad `quad` of `from` was pressed now. */
  keep({ at, on, size }: QuadBuffers, quad: number): void {
    const slot = this.kept++ & (PAST_QUADS - 1);
    if (this.kept - this.oldest > PAST_QUADS) this.oldest++;
    const { rows, places } = this;
    const row = slot * ROW;
    const q = quad * 4 * CORNER;
    const s = quad * 4 * SIZE_FLOATS;
    let x = 0;
    let z = 0;
    for (let corner = 0; corner < 4; corner++) {
      x += rows[row + corner * 2] = at[q + corner * CORNER]!;
      z += rows[row + corner * 2 + 1] = at[q + corner * CORNER + 2]!;
    }
    x /= 4;
    z /= 4;
    let reach = 0;
    for (let corner = 0; corner < 4; corner++) reach = Math.max(reach, Math.abs(rows[row + corner * 2]! - x), Math.abs(rows[row + corner * 2 + 1]! - z));
    rows[row + ACROSS] = Math.abs(on[q]!);
    rows[row + FROM] = on[q + 1]!;
    rows[row + TO] = on[q + 2 * CORNER + 1]!;
    rows[row + KIND_AT] = on[q + 2]!;
    for (let part = 0; part < 3; part++) rows[row + SIZE + part] = size[s + part]!;
    places[slot * PLACE] = x;
    places[slot * PLACE + 1] = z;
    places[slot * PLACE + 2] = reach;
    this.made[slot] = this.faded;
  }

  /** The first quad from number `from` on that has not filled up and touches the window of `size` m at `low`, but for what lies in the one at `was` alone (NaN: there was none); -1: no more. */
  next(from: number, low: Low, was: Low, size: number): number {
    const mask = PAST_QUADS - 1;
    const { places, rows, made, faded } = this;
    while (this.oldest < this.kept && faded - made[this.oldest & mask]! >= DEPTH_STEPS) this.oldest++;
    const lowX = low[0]!;
    const lowZ = low[1]!;
    const wasX = was[0]!;
    const wasZ = was[1]!;
    for (let quad = Math.max(from, this.oldest); quad < this.kept; quad++) {
      const slot = quad & mask;
      const x = places[slot * PLACE]!;
      const z = places[slot * PLACE + 1]!;
      const reach = places[slot * PLACE + 2]!;
      if (x + reach < lowX || x - reach > lowX + size || z + reach < lowZ || z - reach > lowZ + size) continue;
      if (x - reach >= wasX && x + reach <= wasX + size && z - reach >= wasZ && z + reach <= wasZ + size) continue;
      if (rows[slot * ROW + SIZE + 2]! * DEPTH_STEPS > faded - made[slot]!) return quad;
    }
    return -1;
  }

  /** Quad number `quad` goes into `into` as its `at`th, with what it has lost since it was pressed. */
  lay(quad: number, { at, on, size }: QuadBuffers, to: number): void {
    const { rows } = this;
    const slot = quad & (PAST_QUADS - 1);
    const row = slot * ROW;
    const across = rows[row + ACROSS]!;
    const lost = (this.faded - this.made[slot]!) / DEPTH_STEPS;
    for (let corner = 0; corner < 4; corner++) {
      const q = (to * 4 + corner) * CORNER;
      at[q] = rows[row + corner * 2]!;
      at[q + 2] = rows[row + corner * 2 + 1]!;
      on[q] = corner === 0 || corner === 3 ? -across : across;
      on[q + 1] = rows[row + (corner < 2 ? FROM : TO)]!;
      on[q + 2] = rows[row + KIND_AT]!;
      const s = (to * 4 + corner) * SIZE_FLOATS;
      for (let part = 0; part < 3; part++) size[s + part] = rows[row + SIZE + part]!;
      size[s + 3] = lost;
    }
  }

  forget(): void {
    this.oldest = this.kept;
  }
}
