import { detAtan2, detCos, detSin } from "./physics-core.js";

/** Scalar helpers every context shares (kernel: imports only physics-core; `once` memoizes a constant, nothing here holds state). */

/** A direction (a unit vector, or metres) whose level part is under this is straight up or down: it has no heading. */
export const STRAIGHT_UP = 1e-6;

export function clamp(v: number, lo: number, hi: number): number {
  return v < lo ? lo : v > hi ? hi : v;
}

export function clamp01(v: number): number {
  return v < 0 ? 0 : v > 1 ? 1 : v;
}

/** `v` rounded to the nearest 1/`perUnit` (an integer count per unit, so 1.4 at 20 per unit is exactly 1.4, not 28 x 0.05): a reading published at the resolution its display can show changes only when the display does. */
export function quantize(v: number, perUnit: number): number {
  return Math.round(v * perUnit) / perUnit;
}

/** Angle wrapped into [-π, π) by floor (not the atan2 form: the two differ in the last bits). */
export function wrapPi(a: number): number {
  return a - Math.PI * 2 * Math.floor((a + Math.PI) / (Math.PI * 2));
}

/** Angle wrapped into (-π, π] by atan2 (the camera and piston-orbit form). */
export function wrapPiClosed(a: number): number {
  return detAtan2(detSin(a), detCos(a));
}

/** Deterministic 0..1 per (id, k): the shader-style sin hash the AIs roll their dice with. */
export function hash01(id: number, k: number): number {
  const x = detSin(id * 127.1 + k * 311.7 + 17.13) * 43758.5453;
  return x - Math.floor(x);
}

/** Number of set bits in a 32-bit mask. */
export function popcount(x: number): number {
  let n = 0;
  for (let v = x >>> 0; v !== 0; v &= v - 1) n++;
  return n;
}

/** Throws: simulation value `what` read `value` (non-finite, or far past any real body's), which no step can go on from. Kept out of the hot callers, which only compare and call it. */
export function nonFinite(what: string, value: number): never {
  throw new Error(`${what} is ${value}: no simulation step can go on from it`);
}

/**
 * `make()` on the first call, that same value after: a lazily built shared constant (a texture, a material, a
 * table) that never changes once made, so a second engine or a test sharing it inherits nothing.
 */
export function once<T>(make: () => T): () => T {
  let value: T | undefined;
  return () => (value ??= make());
}

/** Runs a job, resolving with it. */
export type Turn = (job: () => Promise<void>) => Promise<void>;

/** Jobs one at a time, in the order they come; one that fails lets the next go on. */
export function inTurn(): Turn {
  let last = Promise.resolve();
  return (job) => {
    const done = last.then(job);
    last = done.catch(() => undefined);
    return done;
  };
}

/**
 * Rewrites each own data field of `o` once, to another value and back, as it is built. V8 treats a field as constant (and folds its value into optimised code)
 * until the first time it is stored again, and that first store gives every object of the class a new hidden class mid-run, deoptimising each function that touched one.
 * A field already holding exactly 0.5 or `undefined` is stored the same value, so it is not cleared and stays constant.
 */
export function generalizeFields(o: object): void {
  const fields = o as Record<string, unknown>;
  for (const key of Object.keys(fields)) {
    const own = Object.getOwnPropertyDescriptor(fields, key);
    if (own === undefined || !("value" in own) || own.writable !== true) continue;
    const value = fields[key];
    // A number goes to a fraction: the field becomes a raw double now, so its first fractional store later neither changes the class (a whole number's field would) nor, as an `undefined` would, makes it a tagged field that boxes every store.
    fields[key] = typeof value === "number" ? 0.5 : undefined;
    fields[key] = value;
  }
}
