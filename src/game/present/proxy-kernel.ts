/**
 * The leaves of a car's proxy (`ProxyFitter.fit`) in the skin kernel's module (`kernels/skin/src/proxy.rs`), the JS's exact bits. The JS stays the reference, and the
 * fallback until the module loads (the dummies' worker never loads it). One scratch block serves every car: a fit's inputs are copied in and its leaves out.
 */

import { skinKernel, type SkinKernel } from "../deform/skin-kernel.ts";
import type { CageFields, CageStyle } from "../vehicle/car-cage.ts";

/** The most node lines a lattice has along one axis (`CageStyle.nu`, `nv`; 49 × 97 at the 5 cm step). */
export const LINES = 128;
/** The kernel holds a row of the lattice in a word this many bits long: a wider lattice is the JS's. */
const ROW_BITS = 64;
/** Where a leaf's numbers lie among its `LEAF_FLOATS`: its node rectangle, 1 for a roof leaf, the lowest and highest top over it. */
export const LEAF = { i0: 0, i1: 1, j0: 2, j1: 3, roof: 4, lo: 5, hi: 6 } as const;
export const LEAF_FLOATS = 7;
/** Bytes of the kernel's `Row` and `Moments`. */
const ROW_BYTES = 56;
const MOMENT_BYTES = 24;

type Blocks = "top" | "plan" | "covered" | "glass" | "rows" | "rank" | "lines" | "leaves";

/** The block's addresses and views over it (rebuilt when the memory grows and detaches its buffer). */
class LeafTables {
  buf: ArrayBuffer | null = null;
  top!: Float32Array;
  plan!: Float32Array;
  covered!: Uint8Array;
  glass!: Uint8Array;
  leaves!: Float64Array;
  readonly at: Readonly<Record<Blocks, number>>;
  private readonly leafFloats: number;

  constructor(at: Readonly<Record<Blocks, number>>, leafFloats: number) {
    this.at = at;
    this.leafFloats = leafFloats;
  }

  bind(buffer: ArrayBuffer): void {
    const nodes = LINES * LINES;
    this.top = new Float32Array(buffer, this.at.top, nodes);
    this.plan = new Float32Array(buffer, this.at.plan, nodes);
    this.covered = new Uint8Array(buffer, this.at.covered, nodes);
    this.glass = new Uint8Array(buffer, this.at.glass, nodes);
    this.leaves = new Float64Array(buffer, this.at.leaves, this.leafFloats);
    this.buf = buffer;
  }
}

const placed = new WeakMap<SkinKernel, LeafTables>();

function tablesOf(k: SkinKernel, leafFloats: number): LeafTables {
  const hit = placed.get(k);
  if (hit !== undefined) {
    if (hit.buf !== k.ex.memory.buffer) hit.bind(k.ex.memory.buffer);
    return hit;
  }
  const nodes = LINES * LINES;
  const bytes: Record<Blocks, number> = { top: nodes * 4, plan: nodes * 4, covered: nodes, glass: nodes, rows: LINES * ROW_BYTES, rank: nodes * 4, lines: 2 * LINES * MOMENT_BYTES, leaves: leafFloats * 8 };
  const blocks = Object.keys(bytes) as Blocks[];
  const at = { ...bytes };
  // Every block is a whole number of 8 bytes, so each starts aligned.
  let end = k.alloc(blocks.reduce((sum, block) => sum + bytes[block], 0));
  for (const block of blocks) {
    at[block] = end;
    end += bytes[block];
  }
  const t = new LeafTables(at, leafFloats);
  t.bind(k.ex.memory.buffer);
  placed.set(k, t);
  return t;
}

/**
 * The leaves cut from `f`'s nodes over and under `belt`, both starting from the node rectangle `rect` (first and last along i, then j), into `out` (`LEAF_FLOATS` each): how many.
 * `glass`: `ProxyFitter`'s `glassNode`. -1 (nothing written) while the kernel is not loaded, or for a lattice too wide for it.
 */
export function leavesInKernel(f: Pick<CageFields, "top" | "covered">, style: Pick<CageStyle, "nu" | "nv">, plan: Float32Array, glass: Uint8Array, belt: number, rect: Int32Array, out: Float64Array): number {
  const k = skinKernel();
  if (k === null || style.nu > ROW_BITS) return -1;
  const t = tablesOf(k, out.length);
  t.top.set(f.top);
  t.plan.set(plan);
  t.covered.set(f.covered);
  t.glass.set(glass);
  const a = t.at;
  const count = k.ex.proxy_leaves(style.nu, style.nv, belt, a.top, a.covered, a.plan, a.glass, rect[0]!, rect[1]!, rect[2]!, rect[3]!, a.rows, a.rank, a.lines, a.leaves);
  out.set(t.leaves);
  return count;
}
