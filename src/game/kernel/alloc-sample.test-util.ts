import { Session, type HeapProfiler } from "node:inspector";
import { detSin } from "./physics-core.js";

/** Mean gap (B) between the sampling heap profiler's samples: a read of a few hundred KB is good to a few percent. */
const SAMPLE_B = 64;

/**
 * The function whose callees' allocation a read keeps: its name and the end of its file's URL. Only for a function too big for V8 to inline (over 460 bytes of
 * bytecode): the profiler sees no frame of an inlined one, so the read is 0 whatever it allocates. Prove each use with an allocation put into the function.
 */
export interface Within {
  fn: string;
  file: string;
}

/** Bytes sampled as allocated under `node`; with `within`, only those made under a call of it. */
function sampled(node: HeapProfiler.SamplingHeapProfileNode, within: Within | undefined, inside: boolean): number {
  const here = inside || within === undefined || (node.callFrame.functionName === within.fn && node.callFrame.url.endsWith(within.file));
  let bytes = here ? node.selfSize : 0;
  for (const child of node.children) bytes += sampled(child, within, here);
  return bytes;
}

/**
 * Bytes `run` allocates: V8's sampling heap profiler counts every object made, dead by the end or not, so neither where a scavenge
 * falls nor how big the heap is moves the read (a `heapUsed` delta moves with both). What it does not see is whether V8 has
 * optimized the code yet: cold code boxes every double, and the optimizing compile lands late on a loaded box (`untilQuiet`).
 * A loop that calls the measured code is part of the read: a second callee at its call site costs the first its inlining.
 */
export function allocatedBytes(run: () => void, within?: Within): number {
  const session = new Session();
  session.connect();
  session.post("HeapProfiler.startSampling", { samplingInterval: SAMPLE_B, includeObjectsCollectedByMajorGC: true, includeObjectsCollectedByMinorGC: true });
  run();
  let bytes = NaN;
  session.post("HeapProfiler.stopSampling", (err, result) => {
    if (err) throw err;
    bytes = sampled(result.profile.head, within, false);
  });
  session.disconnect();
  return bytes;
}

/** Wall seconds a row's reading may stay above its bound without falling before it is called a real allocation (cold code keeps falling as tiers land). */
export const COMPILE_WAIT_S = 5;
/** Reads of a row's, at least, that stay above the bound without falling before it is called a real allocation: a slow read must not spend the wait on its own. */
export const FLAT_READS = 8;
/** A reading has fallen when it is under this share of the reading it was last compared with: a real allocation reads within a few percent of itself. */
const FALLEN = 0.9;
/** Wall seconds in all that a falling reading may keep a row waiting. */
const COMPILE_CAP_S = 120;

/** `read` (given the attempt's number) again, until a reading is at most `bound`, or stays above it `FLAT_READS` reads and `waitS` without falling, or `COMPILE_CAP_S` have passed; the last reading. */
export function untilQuiet(read: (attempt: number) => number, bound: number, waitS = COMPILE_WAIT_S): number {
  const start = performance.now();
  let reading = read(0);
  let fellAt = start;
  let fellFrom = reading;
  let flat = 0;
  for (let attempt = 1; reading > bound; attempt++) {
    const now = performance.now();
    if ((flat >= FLAT_READS && now - fellAt > waitS * 1000) || now - start > COMPILE_CAP_S * 1000) break;
    reading = read(attempt);
    if (reading < fellFrom * FALLEN) {
      fellFrom = reading;
      fellAt = performance.now();
      flat = 0;
    } else flat++;
  }
  return reading;
}

const YARDSTICK_LENGTH = 4096;
const YARDSTICK_PASSES = 200;
const YARDSTICK_TRIES = 5;

/**
 * Microseconds one pass of summing `detSin` over 4,096 doubles takes on this box (the fastest of five timings): a timing row
 * divides by it, so its bound is a ratio that holds on a slow box as on a fast one.
 */
export function yardstickMicros(): number {
  const values = Float64Array.from({ length: YARDSTICK_LENGTH }, (_, at) => at * 0.001);
  let fastest = Number.POSITIVE_INFINITY;
  let sink = 0;
  for (let attempt = 0; attempt < YARDSTICK_TRIES; attempt++) {
    const start = performance.now();
    for (let pass = 0; pass < YARDSTICK_PASSES; pass++) for (let at = 0; at < YARDSTICK_LENGTH; at++) sink += detSin(values[at]!);
    fastest = Math.min(fastest, performance.now() - start);
  }
  if (Number.isNaN(sink)) throw new Error("yardstick: NaN sum");
  return (fastest * 1000) / YARDSTICK_PASSES;
}

// The first reads of a process pay for the inspector's own cold code (up to hundreds of KB): taken here, before any row's.
for (let primed = 0; primed < 3; primed++) allocatedBytes(() => {});
