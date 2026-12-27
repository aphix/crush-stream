/**
 * The tyre hold's sag pass (`liftSaggingTriangles`, `car-tyre-skin.ts`) in Rust -> WASM (`kernels/skin`, `tyre.rs`), the JS's exact bits.
 * Each call copies its inputs into one scratch arena shared by every car and its results out.
 */

/** WebAssembly page size (bytes): the memory grows in whole pages. */
export const WASM_PAGE_BYTES = 65536;

/** A tyre's size at scale 1 (m): `CarFrame["rig"]["tyre"]`. */
export interface TyreSize {
  r: number;
  halfW: number;
}

/** What a sag pass reads of one skin and writes back: the `TyreSkin`'s own arrays, by reference (its per-wheel arrays are filled in place). */
export interface SagSkin {
  weld: Int32Array;
  /** Per vertex, bit w: it rests over wheel w's tyre (`over[w]` is not NaN). */
  liftable: Uint8Array;
  /** Per vertex, 1: the pass never reads a triangle with it (a wheel well's liner). */
  sagFree: Uint8Array;
  rest: Float32Array;
  lift: Float32Array;
  dirty: Uint8Array;
  overTris: readonly Int32Array[];
  /** Per wheel, how many entries of its `overTris` (a buffer kept, longer than what it holds) are in use. */
  overTrisN: Int32Array;
  /** Per wheel, its axle then its hub in the mesh's frame (`HELD_ELEMENTS` long each). */
  heldAt: Float64Array;
  /** Per wheel, its hub when the rest skin's clearances are read, and (element 2) the wheel scale they are read at. */
  restHub: Float64Array;
  restScale: Float64Array;
  /** The shares of the tyre's radius out along the road the top is read whole to and not past. */
  sagTop: Float64Array;
  /** Per wheel, the share of its hold it keeps: under 1 while a torn-off wheel leaves its seat. */
  fade: Float64Array;
}

/** The triangles of one skin a pass reads over one wheel, each corner an entry of its own (`SagNear`): the first `corners` entries of buffers all as long in corners. */
interface SagTriangles {
  readonly corners: number;
  readonly pos: Float32Array;
  readonly rest: Float32Array;
  readonly liftable: Uint8Array;
  /** The welded point of the skin each corner's lift is read at and written to. */
  readonly points: Int32Array;
  /** Each corner's lift when a pass last read it. */
  readonly read: Float32Array;
}

export type TyreSagExports = {
  memory: WebAssembly.Memory;
  sag_pass: (...args: number[]) => number;
};

type Lanes = Float32Array | Float64Array | Int32Array | Uint8Array;
interface LaneKind<T extends Lanes> {
  readonly BYTES_PER_ELEMENT: number;
  new (buffer: ArrayBuffer, byteOffset: number, length: number): T;
}

/** One block of the arena: `cap` elements at byte address `at`, `perCorner` for each corner there is room for, `view` over them (rebound when the memory's buffer is replaced). */
class Scratch<T extends Lanes> {
  at = 0;
  cap = 0;
  view: T;
  readonly perCorner: number;
  private readonly kind: LaneKind<T>;

  constructor(kind: LaneKind<T>, perCorner: number) {
    this.kind = kind;
    this.perCorner = perCorner;
    this.view = new kind(new ArrayBuffer(0), 0, 0);
  }

  get bytes(): number {
    return (this.cap * this.kind.BYTES_PER_ELEMENT + 7) & ~7;
  }

  bind(buffer: ArrayBuffer): void {
    this.view = new this.kind(buffer, this.at, this.cap);
  }
}

/** Elements of the job block (`tyre.rs` `JOB_*`): the wheel's axle and hub, the tyre's size, the rest hub and scale, the wheel's index, the top's extent, the hold's share. */
const SAG_JOB = { held: 0, tyreR: 6, tyreHalfW: 7, restHub: 8, restScale: 11, wheel: 12, topFull: 13, topNone: 14, fade: 15 } as const;
const JOB_LENGTH = 16;
const HELD_LENGTH = 6;

export class TyreSagArena {
  private readonly ex: TyreSagExports;
  private buf: ArrayBuffer | null = null;
  private readonly pos = new Scratch(Float32Array, 3);
  private readonly rest = new Scratch(Float32Array, 3);
  private readonly liftable = new Scratch(Uint8Array, 1);
  /** Each entry its own number: every corner is a vertex and a welded point of its own to the kernel. */
  private readonly corner = new Scratch(Int32Array, 1);
  /** All zero: the pass is given no triangle it must not read. */
  private readonly sagFree = new Scratch(Uint8Array, 1);
  private readonly lift = new Scratch(Float32Array, 1);
  /** The pass's per-point bump: zero between calls, which the arena keeps because the kernel zeroes what it sets. */
  private readonly bump = new Scratch(Float32Array, 1);
  /** Zero between calls: a pass's marks are taken off as they are read. */
  private readonly dirty = new Scratch(Uint8Array, 1);
  private readonly read = new Scratch(Float32Array, 1);
  /** The pass's list of triangles to read (scratch). */
  private readonly cand = new Scratch(Int32Array, 1);
  private readonly job = new Scratch(Float64Array, 1);
  private readonly blocks = [this.pos, this.rest, this.liftable, this.corner, this.sagFree, this.lift, this.bump, this.dirty, this.read, this.cand, this.job];

  constructor(ex: TyreSagExports) {
    this.ex = ex;
  }

  /**
   * One read of wheel `wheel`'s tyre against `near`, the triangles that may sag into it (`again`: an earlier pass of this hold read them):
   * `skin.lift` and `skin.dirty` as the JS leaves them. True when any corner was lifted.
   */
  sagPass(skin: SagSkin, near: SagTriangles, wheel: number, again: boolean, tyre: TyreSize): boolean {
    const { corners, points, read } = near;
    if (corners === 0) return false;
    this.room(points.length);
    const lift = this.lift.view;
    const was = this.read.view;
    let rose = !again;
    for (let k = 0; k < corners; k++) {
      const now = skin.lift[points[k]!]!;
      if (now !== read[k]) rose = true;
      was[k] = read[k]!;
      read[k] = now;
      lift[k] = now;
    }
    if (!rose) return false;
    this.pos.view.set(near.pos);
    this.rest.view.set(near.rest);
    this.liftable.view.set(near.liftable);
    const job = this.job.view;
    for (let k = 0; k < HELD_LENGTH; k++) job[SAG_JOB.held + k] = skin.heldAt[wheel * HELD_LENGTH + k]!;
    job[SAG_JOB.tyreR] = tyre.r;
    job[SAG_JOB.tyreHalfW] = tyre.halfW;
    for (let k = 0; k < 3; k++) job[SAG_JOB.restHub + k] = skin.restHub[wheel * 3 + k]!;
    job[SAG_JOB.restScale] = skin.restScale[2]!;
    job[SAG_JOB.wheel] = wheel;
    job[SAG_JOB.topFull] = skin.sagTop[0]!;
    job[SAG_JOB.topNone] = skin.sagTop[1]!;
    job[SAG_JOB.fade] = skin.fade[wheel]!;
    const own = this.corner.at;
    if (this.ex.sag_pass(this.pos.at, this.rest.at, own, this.liftable.at, this.sagFree.at, own, corners, this.lift.at, this.bump.at, this.dirty.at, this.read.at, this.cand.at, again ? 1 : 0, this.job.at) === 0) return false;
    const dirty = this.dirty.view;
    for (let k = 0; k < corners; k++) {
      if (dirty[k] === 0) continue;
      dirty[k] = 0;
      const p = points[k]!;
      skin.dirty[p] = 1;
      // Corners at one welded point were raised apart: the highest is as its own highest bump raises it.
      if (lift[k]! > skin.lift[p]!) skin.lift[p] = lift[k]!;
    }
    return true;
  }

  /** Room for `corners` corners: the arena moves only here, all at once into new pages at the memory's end (the old ones are left, bounded by the lists' doubling), its views rebound whenever the memory's buffer was replaced. */
  private room(corners: number): void {
    const { memory } = this.ex;
    if (corners > this.corner.cap) {
      const base = memory.buffer.byteLength;
      let end = base;
      for (const b of this.blocks) {
        b.cap = Math.max(JOB_LENGTH, corners * b.perCorner);
        b.at = end;
        end += b.bytes;
      }
      memory.grow(Math.ceil((end - base) / WASM_PAGE_BYTES));
    }
    if (this.buf === memory.buffer) return;
    for (const b of this.blocks) b.bind(memory.buffer);
    this.buf = memory.buffer;
    for (let k = 0; k < this.corner.cap; k++) this.corner.view[k] = k;
  }
}
