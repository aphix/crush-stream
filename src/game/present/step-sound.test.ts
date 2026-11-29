import { describe, expect, it } from "vitest";
import { allocatedBytes, untilQuiet } from "../kernel/alloc-sample.test-util.ts";
import { firstMismatch } from "../kernel/compare-arrays.test-util.ts";
import { FakeContext, FakeNode, type FakeSource } from "./hit-sound.test-util.ts";
import { BANK_RATE } from "./hit-synth.ts";
import { StepSound } from "./step-sound.ts";
import { renderStep, STEP_BANKS, STEP_HEARD_M, STEP_VARIATIONS, stepSamples } from "./step-synth.ts";
import { RUN_SPEED, SPRINT_SPEED, WALK_SPEED } from "./walker-locomotion.ts";

/** Voices a sound holds, and steps heard together by a test that fills them. */
const VOICES = 8;
/** Steps a level or a pitch is averaged over, so the seeded spread in a step's level does not decide a row. */
const SAMPLES = 16;
/** Steps driven for an allocation reading, and what one step and one frame may allocate (B): a boxed double each (16 B), a few at most. */
const CALLS = 2000;
const STEP_BOUND_B = 64;
const FRAME_BOUND_B = 32;

function recorded(): { ctx: FakeContext; sound: StepSound } {
  const ctx = new FakeContext(true);
  return { ctx, sound: new StepSound(ctx, new FakeNode(true)) };
}

const lastSource = (ctx: FakeContext): FakeSource => ctx.sources[ctx.sources.length - 1]!;

/** The level a step was given: its voice's gain, read right after it was asked. */
function levelOf(ctx: FakeContext): number {
  return lastSource(ctx).sentTo!.gain.value;
}

/** The mean level of `SAMPLES` steps at `speed`, `distance` m along x from the listener at the origin, a second apart. */
function meanLevel(speed: number, distance: number): number {
  const { ctx, sound } = recorded();
  let total = 0;
  for (let step = 0; step < SAMPLES; step++) {
    ctx.currentTime = step;
    sound.frame(0, 0, 0, 1);
    sound.step(3, speed, distance, 0, step * 0.37);
    total += levelOf(ctx);
  }
  return total / SAMPLES;
}

describe("given a foot that touches down on each bank", () => {
  it("when it is heard, then the buffer played is one of that bank's variations, and no other bank's", () => {
    for (let bank = 0; bank < STEP_BANKS.length; bank++) {
      const { ctx, sound } = recorded();
      expect(sound.step(bank, WALK_SPEED, 2, 0, 0), `${STEP_BANKS[bank]} heard`).toBe(true);
      const played = lastSource(ctx).buffer!.data;
      const own = Array.from({ length: STEP_VARIATIONS }, (_, variation) => {
        const out = new Float32Array(stepSamples(STEP_BANKS[bank]!, BANK_RATE));
        renderStep(STEP_BANKS[bank]!, variation, BANK_RATE, out);
        return firstMismatch(played, out) === undefined;
      });
      expect(own.includes(true), `${STEP_BANKS[bank]}: played one of its own variations`).toBe(true);
    }
  });

  it("when time passes and no foot touches down, then nothing is played", () => {
    const { ctx, sound } = recorded();
    for (let frame = 0; frame < 200; frame++) {
      ctx.currentTime = frame / 60;
      sound.frame(0, 0, 0, 1);
    }
    expect(ctx.sources).toHaveLength(0);
  });
});

describe("given feet at different speeds and distances", () => {
  it("when steps at standing, a walk, a run and a sprint are heard from the same place, then their mean level rises with the speed", () => {
    const levels = [0, WALK_SPEED, RUN_SPEED, SPRINT_SPEED].map((speed) => meanLevel(speed, 2));
    for (let at = 1; at < levels.length; at++) expect(levels[at]!, `level at speed ${at}`).toBeGreaterThan(levels[at - 1]!);
  });

  it("when a step is heard from 2 m and from 20 m, then the far one is quieter, and one past the limit of hearing plays nothing", () => {
    expect(meanLevel(RUN_SPEED, 20)).toBeLessThan(meanLevel(RUN_SPEED, 2));
    const { ctx, sound } = recorded();
    expect(sound.step(0, RUN_SPEED, STEP_HEARD_M + 1, 0, 0), "past the limit").toBe(false);
    expect(ctx.sources, "no source").toHaveLength(0);
  });

  it("when a step is heard to the right, then its panner stands there: the voice is placed at the foot", () => {
    const { ctx, sound } = recorded();
    sound.step(0, WALK_SPEED, 4, 0.5, -2);
    const panner = lastSource(ctx).sentTo!.sentTo!.sentTo!;
    expect([panner.positionX.value, panner.positionY.value, panner.positionZ.value].join(" ")).toBe("4 0.5 -2");
  });
});

describe("given slow time", () => {
  it("when the presented-time rate is a half, then a step plays at half the rate it plays at in real time, and a step still sounding follows a rate that falls", () => {
    const real = recorded();
    real.sound.step(1, WALK_SPEED, 2, 0, 0);
    const slow = recorded();
    slow.sound.frame(0, 0, 0, 0.5);
    slow.sound.step(1, WALK_SPEED, 2, 0, 0);
    expect(lastSource(slow.ctx).playbackRate.value / lastSource(real.ctx).playbackRate.value).toBeCloseTo(0.5, 9);
    const sounding = lastSource(real.ctx);
    const before = sounding.playbackRate.value;
    real.sound.frame(0, 0, 0, 0.5);
    const targets = sounding.playbackRate.events.filter((event) => event.kind === "target");
    expect(targets[targets.length - 1]!.value / before).toBeCloseTo(0.5, 9);
  });

  it("when the rate is under the floor, then steps play at a quarter of real time", () => {
    const { ctx, sound } = recorded();
    sound.frame(0, 0, 0, 0.01);
    sound.step(1, WALK_SPEED, 2, 0, 0);
    const real = recorded();
    real.sound.step(1, WALK_SPEED, 2, 0, 0);
    expect(lastSource(ctx).playbackRate.value / lastSource(real.ctx).playbackRate.value).toBeCloseTo(0.25, 9);
  });
});

describe("given the voices of a sound", () => {
  it("when every voice sounds, then a step quieter than all of them is dropped and a louder one takes the quietest", () => {
    const { ctx, sound } = recorded();
    for (let voice = 0; voice < VOICES; voice++) expect(sound.step(0, 0, 20, 0, voice * 0.5), `quiet step ${voice}`).toBe(true);
    expect(sound.step(0, 0, STEP_HEARD_M, 0, 0), "a quieter step").toBe(false);
    expect(sound.step(0, SPRINT_SPEED, 1, 0, 0), "a louder step").toBe(true);
    expect(ctx.sources, "a source a step heard").toHaveLength(VOICES + 1);
  });

  it("when a hundred steps are heard, then no gain, filter, panner or buffer is made after load: the voices are pooled", () => {
    const ctx = new FakeContext(false);
    const sound = new StepSound(ctx, new FakeNode(false));
    const made = { gain: 0, filter: 0, panner: 0, buffer: 0 };
    const gain = ctx.createGain.bind(ctx);
    const filter = ctx.createBiquadFilter.bind(ctx);
    const panner = ctx.createPanner.bind(ctx);
    const buffer = ctx.createBuffer.bind(ctx);
    ctx.createGain = () => (made.gain++, gain());
    ctx.createBiquadFilter = () => (made.filter++, filter());
    ctx.createPanner = () => (made.panner++, panner());
    ctx.createBuffer = (channels, length, rate) => (made.buffer++, buffer(channels, length, rate));
    for (let step = 0; step < 100; step++) {
      ctx.currentTime = step * 0.2;
      sound.frame(0, 0, 0, 1);
      sound.step(step % STEP_BANKS.length, RUN_SPEED, 2 + (step % 5), 0, step * 0.1);
    }
    expect(made).toEqual({ gain: 0, filter: 0, panner: 0, buffer: 0 });
  });
});

describe("given the step path after load", () => {
  /** Bytes a call of `within` allocates over a driven run, once V8 has compiled it. */
  function perCall(run: (sound: StepSound, ctx: FakeContext, call: number) => void, fn: string, bound: number): number {
    const ctx = new FakeContext(false);
    const sound = new StepSound(ctx, new FakeNode(false));
    let next = 0;
    return untilQuiet(() => {
      const from = next;
      next += CALLS;
      return allocatedBytes(() => {
        for (let call = from; call < next; call++) run(sound, ctx, call);
      }, { fn, file: "step-sound.ts" }) / CALLS;
    }, bound);
  }

  it("when a step is heard, then it allocates a few unboxed numbers, and a frame allocates none", () => {
    const step = perCall((sound, ctx, call) => {
      ctx.currentTime = call * 0.1;
      sound.step(call % STEP_BANKS.length, WALK_SPEED + (call % 7) * 0.5, 2 + (call % 9), 0.1, (call % 11) * 0.3);
    }, "step", STEP_BOUND_B);
    expect(step, "bytes a step").toBeLessThanOrEqual(STEP_BOUND_B);
    const frame = perCall((sound, ctx, call) => {
      ctx.currentTime = call * 0.016;
      sound.frame(call % 5, 1.6, call % 3, 1);
    }, "frame", FRAME_BOUND_B);
    expect(frame, "bytes a frame").toBeLessThanOrEqual(FRAME_BOUND_B);
  });
});
