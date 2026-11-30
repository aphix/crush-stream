import { describe, expect, it } from "vitest";
import { allocatedBytes, untilQuiet } from "../kernel/alloc-sample.test-util.ts";
import { distanceCutoff, distanceHighpass, HIGHPASS_NEAR_HZ, HIGHPASS_Q_DB, SPEED_OF_SOUND } from "./motor-layers.ts";
import { MotorSound } from "./motor-sound.ts";
import { SAMPLE_RATE, BLOCK } from "./motor-level.test-util.ts";
import { fft, renderVoice } from "./motor-render.test-util.ts";
import type { VehicleClassId } from "../vehicle/vehicle-classes.ts";

const TICK_S = 1 / 30;
const TICKS = 5000;
/** A heap number: the host call takes its arguments tagged, so a double passed to it is boxed. */
const BOXED_NUMBER_B = 16;
/** The engine voice's own lowpass resonance (dB): the Web Audio default, which `lowpass()` leaves. */
const LOWPASS_Q_DB = 1;

/** An AudioParam that records what it is told: kind, value and time of every call. */
class RecordedParam {
  readonly calls: { kind: "set" | "target" | "ramp"; value: number; at: number }[] = [];
  setValueAtTime(value: number, at: number): void {
    this.calls.push({ kind: "set", value, at });
  }
  setTargetAtTime(value: number, at: number): void {
    this.calls.push({ kind: "target", value, at });
  }
  linearRampToValueAtTime(value: number, at: number): void {
    this.calls.push({ kind: "ramp", value, at });
  }
}

/** The two nodes `driveAir` writes, recording, and the private driver itself. */
const airVoice = () => ({ high: { frequency: new RecordedParam() }, delay: { delayTime: new RecordedParam() } });
interface AirDrivers {
  driveAir(voice: unknown, other: boolean, distSq: number, fresh: boolean, tick: number, now: number): void;
  driveView(slot: number, voice: unknown, cls: "sedan", isPriority: boolean, firstPerson: boolean, distSq: number, cutoffHz: number, now: number): void;
}
const drivers = new MotorSound(1) as unknown as AirDrivers;

/** The delay (s) a recorded `delayTime` has at time `t`: held at a set, linear along a ramp from the event before it. */
function delayAt(calls: RecordedParam["calls"], t: number): number {
  let at = 0;
  while (at + 1 < calls.length && calls[at + 1]!.at <= t) at++;
  const from = calls[at]!;
  const to = calls[at + 1];
  if (to === undefined || to.kind !== "ramp" || t <= from.at) return from.value;
  return from.value + ((to.value - from.value) * (t - from.at)) / (to.at - from.at);
}

/** A sine at `hz` read through the recorded delay line as a Web Audio `DelayNode` reads it (linear interpolation), for `seconds`. */
function throughDelay(hz: number, seconds: number, calls: RecordedParam["calls"]): Float32Array {
  const input = Float32Array.from({ length: Math.round((seconds + 1) * SAMPLE_RATE) }, (_, i) => Math.sin((2 * Math.PI * hz * i) / SAMPLE_RATE));
  return Float32Array.from({ length: Math.round(seconds * SAMPLE_RATE) }, (_, i) => {
    const read = i - delayAt(calls, i / SAMPLE_RATE) * SAMPLE_RATE;
    const whole = Math.floor(read);
    return whole < 0 ? 0 : input[whole]! + (input[whole + 1]! - input[whole]!) * (read - whole);
  });
}

/** The frequency (Hz) of `x` between seconds `from` and `to`: upward zero crossings, interpolated, counted over their span. */
function pitchOf(x: Float32Array, from: number, to: number): number {
  const crossings: number[] = [];
  for (let i = Math.round(from * SAMPLE_RATE); i < Math.round(to * SAMPLE_RATE); i++) {
    if (x[i]! < 0 && x[i + 1]! >= 0) crossings.push(i + -x[i]! / (x[i + 1]! - x[i]!));
  }
  return ((crossings.length - 1) * SAMPLE_RATE) / (crossings[crossings.length - 1]! - crossings[0]!);
}

describe("given a voice whose car drives straight at the listener from 60 m, through it and away", () => {
  const SOURCE_HZ = 400;
  const START_M = 60;
  /** The sine as the delay line the voice drives renders it, the car closing at `speed` m/s, passing the listener at `START_M / speed` s and receding as far. */
  function pass(speed: number): Float32Array {
    const voice = airVoice();
    const seconds = (2 * START_M) / speed;
    for (let k = 0; k * TICK_S < seconds; k++) drivers.driveAir(voice, true, (START_M - speed * k * TICK_S) ** 2, k === 0, TICK_S, k * TICK_S);
    return throughDelay(SOURCE_HZ, seconds - 0.5, voice.delay.delayTime.calls);
  }

  it("when its delay line is rendered at 10 and 30 m/s, then the pitch is 343 / (343 - v) of the source's approaching and 343 / (343 + v) receding, within 2%", () => {
    for (const speed of [10, 30]) {
      const heard = pass(speed);
      const passS = START_M / speed;
      const approaching = pitchOf(heard, 0.3, passS - 0.3) / SOURCE_HZ / (SPEED_OF_SOUND / (SPEED_OF_SOUND - speed));
      const receding = pitchOf(heard, passS + 0.3, 2 * passS - 0.6) / SOURCE_HZ / (SPEED_OF_SOUND / (SPEED_OF_SOUND + speed));
      expect(approaching, `${speed} m/s approaching, measured over the physical ratio`).toBeGreaterThan(0.98);
      expect(approaching, `${speed} m/s approaching`).toBeLessThan(1.02);
      expect(receding, `${speed} m/s receding, measured over the physical ratio`).toBeGreaterThan(0.98);
      expect(receding, `${speed} m/s receding`).toBeLessThan(1.02);
    }
  });

  it("when a car stands still, then its pitch is the source's", () => {
    const voice = airVoice();
    for (let k = 0; k < 90; k++) drivers.driveAir(voice, true, 40 * 40, k === 0, TICK_S, k * TICK_S);
    expect(pitchOf(throughDelay(SOURCE_HZ, 2.5, voice.delay.delayTime.calls), 0.5, 2.4) / SOURCE_HZ).toBeCloseTo(1, 3);
  });
});

describe("given the air between a car and the listener", () => {
  it("when a voice is first driven, then its delay jumps to the distance over 343 m/s and the next ticks ramp it to each new one over the tick", () => {
    const voice = airVoice();
    drivers.driveAir(voice, true, 50 * 50, true, TICK_S, 1);
    drivers.driveAir(voice, true, 48 * 48, false, TICK_S, 1 + TICK_S);
    const calls = voice.delay.delayTime.calls;
    expect(calls.map((c) => c.kind), "a jump and then a ramp").toEqual(["set", "ramp"]);
    expect(calls[0]!.value).toBeCloseTo(50 / SPEED_OF_SOUND, 9);
    expect(calls[1]!.value).toBeCloseTo(48 / SPEED_OF_SOUND, 9);
    expect(calls[1]!.at, "the ramp ends a tick on").toBeCloseTo(1 + 2 * TICK_S, 9);
  });

  it("when the voice is the followed car's, then it is not delayed and its highpass stays open", () => {
    const voice = airVoice();
    drivers.driveAir(voice, false, 6 * 6, true, TICK_S, 1);
    drivers.driveAir(voice, false, 9 * 9, false, TICK_S, 2);
    expect(voice.delay.delayTime.calls.map((c) => c.value).every((s) => s === 0)).toBe(true);
    expect(voice.high.frequency.calls.map((c) => c.value).every((hz) => hz === HIGHPASS_NEAR_HZ)).toBe(true);
  });

  it("when a voice's distance is not finite (its car is gone from the scene), then the delay and the highpass are left where they were", () => {
    const voice = airVoice();
    drivers.driveAir(voice, true, Infinity, false, TICK_S, 1);
    expect(voice.delay.delayTime.calls).toHaveLength(0);
    expect(voice.high.frequency.calls).toHaveLength(0);
  });

  it("when a voice is driven for 5000 ticks, then it allocates no more than the one boxed number a tick that the audio API takes as an argument", () => {
    const quiet = { value: 0, setTargetAtTime() {}, setValueAtTime() {}, linearRampToValueAtTime() {} };
    const voice = { high: { frequency: quiet }, delay: { delayTime: quiet } };
    const run = (): void => {
      for (let k = 0; k < TICKS; k++) drivers.driveAir(voice, true, (10 + (k % 60)) ** 2, k % 1000 === 0, TICK_S, k * TICK_S);
    };
    const bound = TICKS * BOXED_NUMBER_B * 1.5;
    const read = untilQuiet(() => allocatedBytes(run, { fn: "driveAir", file: "motor-sound.ts" }), bound);
    expect(read, "bytes allocated over the ticks").toBeLessThanOrEqual(bound);
    const control = allocatedBytes(() => {
      let keep: number[][] = [];
      for (let k = 0; k < TICKS; k++) keep = [[k], keep[0] ?? [], [k]];
      if (keep.length > 3) throw new Error("unreachable");
    });
    expect(control, "the reader sees an allocation").toBeGreaterThan(bound);
  });
});

const EDGES = [0, 120, 250, 500, 1000, 2000, SAMPLE_RATE / 2] as const;
/** Percent of the energy of `x` (its last 2^16 samples, Hann-windowed) in each band of `EDGES`. */
function shares(x: Float32Array): number[] {
  const n = 1 << 16;
  const re = Float64Array.from({ length: n }, (_, i) => x[x.length - n + i]! * (0.5 - 0.5 * Math.cos((2 * Math.PI * i) / (n - 1))));
  const im = new Float64Array(n);
  fft(re, im);
  const bands = new Float64Array(EDGES.length - 1);
  for (let k = 1; k < n / 2; k++) {
    const hz = (k * SAMPLE_RATE) / n;
    bands[EDGES.findIndex((edge, at) => hz >= edge && hz < EDGES[at + 1]!)]! += re[k]! * re[k]! + im[k]! * im[k]!;
  }
  const total = bands.reduce((sum, v) => sum + v, 0);
  return Array.from(bands, (v) => (100 * v) / total);
}

/** `x` through a Web Audio biquad of `type` (lowpass or highpass) at `hz` with resonance `qDb`, as the spec defines it. */
function biquad(x: Float32Array, type: "lowpass" | "highpass", hz: number, qDb: number): Float32Array {
  const w = (2 * Math.PI * hz) / SAMPLE_RATE;
  const alpha = Math.sin(w) / (2 * 10 ** (qDb / 20));
  const cos = Math.cos(w);
  const b0 = ((type === "lowpass" ? 1 - cos : 1 + cos) / 2) / (1 + alpha);
  const b1 = (type === "lowpass" ? 1 - cos : -(1 + cos)) / (1 + alpha);
  const a1 = (-2 * cos) / (1 + alpha);
  const a2 = (1 - alpha) / (1 + alpha);
  const out = new Float32Array(x.length);
  let x1 = 0;
  let x2 = 0;
  let y1 = 0;
  let y2 = 0;
  for (let i = 0; i < x.length; i++) {
    const y = b0 * x[i]! + b1 * x1 + b0 * x2 - a1 * y1 - a2 * y2;
    x2 = x1;
    x1 = x[i]!;
    y2 = y1;
    y1 = y;
    out[i] = y;
  }
  return out;
}

/** The engine voice of `cls` at (rev, load) heard from `distance` m, through the corners `driveView` and `driveAir` post for it. */
async function heardFrom(distance: number, cls: VehicleClassId, rev: number, load: number): Promise<{ raw: number[]; heard: number[]; high: number; low: number }> {
  const source = await renderVoice(cls, "healthy", Math.round((2 * SAMPLE_RATE) / BLOCK), () => ({ rev, load }));
  const view = { intake: { gain: new RecordedParam() }, block: { gain: new RecordedParam() }, outlet: { gain: new RecordedParam() }, boom: { gain: new RecordedParam() }, filter: { frequency: new RecordedParam() } };
  const air = airVoice();
  drivers.driveView(0, view, "sedan", false, false, distance * distance, 20000, 1);
  drivers.driveAir(air, true, distance * distance, true, TICK_S, 1);
  const low = view.filter.frequency.calls[0]!.value;
  const high = air.high.frequency.calls[0]!.value;
  return { raw: shares(source), heard: shares(biquad(biquad(source, "highpass", high, HIGHPASS_Q_DB), "lowpass", low, LOWPASS_Q_DB)), high, low };
}

/** Percent of a distant car's energy at 120-250, 250-500, 500-1000 Hz and over 1 kHz: `car-mountain-distant.wav` (7, 56, 35 and none over 1 kHz), read with `low-bands.mjs`. */
const DISTANT_REFERENCE = [7, 56, 35, 0] as const;
const BAND_TOLERANCE_PERCENT = 15;
const SOURCES: readonly (readonly [VehicleClassId, number, number])[] = [["sedan", 0.3, 0.3], ["sedan", 0.6, 0.6], ["muscle", 0.5, 0.5], ["truck", 0.5, 0.5]];

describe("given an engine voice 100 m from the listener", () => {
  it("when it is rendered through the filters its distance sets, then its energy sits in the bands of a distant recording, each within 15 points", async () => {
    for (const [cls, rev, load] of SOURCES) {
      const { raw, heard, high, low } = await heardFrom(100, cls, rev, load);
      expect(high, "the highpass corner (Hz)").toBe(distanceHighpass(100));
      expect(low, "the lowpass corner (Hz)").toBe(distanceCutoff(100));
      const seen = [heard[1]!, heard[2]!, heard[3]!, heard[4]! + heard[5]!];
      for (let band = 0; band < seen.length; band++) expect(Math.abs(seen[band]! - DISTANT_REFERENCE[band]!), `${cls} ${rev}: band ${band} is ${seen[band]!.toFixed(1)}% (reference ${DISTANT_REFERENCE[band]}%)`).toBeLessThanOrEqual(BAND_TOLERANCE_PERCENT);
      expect(raw[2]! + raw[3]!, `${cls} ${rev}: unfiltered, the 250-1000 Hz share (%)`).toBeLessThan(30);
    }
  });

  it("when the car is inside 8 m, then the filters leave its energy where it was (guard)", async () => {
    for (const [cls, rev, load] of SOURCES) {
      const { raw, heard } = await heardFrom(5, cls, rev, load);
      for (let band = 0; band < raw.length; band++) expect(Math.abs(heard[band]! - raw[band]!), `${cls} ${rev}: band ${band}`).toBeLessThan(2);
    }
  });
});
