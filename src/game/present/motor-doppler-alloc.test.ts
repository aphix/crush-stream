import { describe, expect, it } from "vitest";
import { allocatedBytes, untilQuiet } from "../kernel/alloc-sample.test-util.ts";
import { MotorSound } from "./motor-sound.ts";

// A file, so a process, of its own: other rows' stand-ins at the same call sites delay V8's inlining of the drive for seconds, and until then its doubles are boxed.

const TICK_S = 1 / 30;
const TICKS = 5000;
/** A heap number: the host call takes its arguments tagged, so a double passed to it is boxed. */
const BOXED_NUMBER_B = 16;

type Voice = Parameters<MotorSound["driveAir"]>[1];

/** `TICKS` numbers boxed ahead of the read (the null keeps the array from storing raw doubles), so passing one to the voice allocates nothing. */
function boxedAhead(valueAt: (tick: number) => number): (number | null)[] {
  const values: (number | null)[] = [null];
  for (let k = 0; k < TICKS; k++) values.push(valueAt(k));
  return values;
}

describe("given the air of a voice whose distance changes every tick", () => {
  it("when a voice is driven for 5000 ticks, then it allocates no more than the one boxed number a tick that the audio API takes as an argument", () => {
    const quiet = { value: 0, setTargetAtTime() {}, setValueAtTime() {}, linearRampToValueAtTime() {}, cancelScheduledValues() {} };
    const sound = new MotorSound(1);
    const nodes: object = { high: { frequency: quiet, Q: quiet }, delay: { delayTime: quiet } };
    const voice = nodes as Voice;
    const distSq = boxedAhead((k) => (10 + (k % 60)) ** 2);
    const now = boxedAhead((k) => k * TICK_S);
    const run = (): void => {
      for (let k = 1; k <= TICKS; k++) sound["driveAir"](0, voice, true, distSq[k]!, TICK_S, now[k]!);
    };
    const bound = TICKS * BOXED_NUMBER_B * 1.5;
    // Everything counts, not only what is under `driveAir`: once V8 inlines it into `run` the profiler has no frame of it, and such a read is 0 whatever it allocates.
    const read = untilQuiet(() => allocatedBytes(run), bound);
    expect(read, "bytes allocated over the ticks").toBeLessThanOrEqual(bound);
    const control = allocatedBytes(() => {
      let keep: number[][] = [];
      for (let k = 0; k < TICKS; k++) keep = [[k], keep[0] ?? [], [k]];
      if (keep.length > 3) throw new Error("unreachable");
    });
    expect(control, "the reader sees an allocation").toBeGreaterThan(bound);
  });
});
