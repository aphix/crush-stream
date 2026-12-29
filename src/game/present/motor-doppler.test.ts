import { describe, expect, it } from "vitest";
import { firstMismatch } from "../kernel/compare-arrays.test-util.ts";
import { todoRow } from "../kernel/todo-row.test-util.ts";
import { once } from "../kernel/scalar.ts";
import { distanceCutoff, distanceHighpass, distanceHighpassQ, dopplerDelay, farCutoff, HIGHPASS_NEAR_HZ, HIGHPASS_Q_NEAR_DB, MAX_DOPPLER_DELAY_S, SPEED_OF_SOUND } from "./motor-layers.ts";
import { MotorSound } from "./motor-sound.ts";
import { SAMPLE_RATE, BLOCK } from "./motor-level.test-util.ts";
import { fft, renderVoice } from "./motor-render.test-util.ts";
import type * as THREE from "three";
import type { DeformableCar } from "../vehicle/car.ts";
import type { VehicleClassId } from "../vehicle/vehicle-classes.ts";

const TICK_S = 1 / 30;
/** The engine voice's own lowpass resonance (dB): the Web Audio default, which `lowpass()` leaves. */
const LOWPASS_Q_DB = 1;

/** An AudioParam that records what it is told: kind, value and time of every call. */
class RecordedParam {
  readonly calls: { kind: "set" | "target" | "ramp"; value: number; at: number; tau?: number }[] = [];
  /** The times `cancelScheduledValues` was asked to drop what was pending from. */
  readonly cancels: number[] = [];
  setValueAtTime(value: number, at: number): void {
    this.calls.push({ kind: "set", value, at });
  }
  setTargetAtTime(value: number, at: number, tau?: number): void {
    this.calls.push({ kind: "target", value, at, tau });
  }
  linearRampToValueAtTime(value: number, at: number): void {
    this.calls.push({ kind: "ramp", value, at });
  }
  cancelScheduledValues(from: number): void {
    this.cancels.push(from);
  }
}

type Voice = Parameters<MotorSound["driveAir"]>[1];
type ViewVoice = Parameters<MotorSound["driveView"]>[1];

/** A recording stand-in for a voice's nodes: only the params the drivers write exist. */
function standIn<T>(nodes: object): T {
  return nodes as T;
}

/** The recording params `driveAir` writes, and the stand-in voice that holds them. */
interface Air {
  high: { frequency: RecordedParam; Q: RecordedParam };
  delay: { delayTime: RecordedParam };
  node: Voice;
}

/** A voice whose highpass and delay record what `driveAir` tells them. */
function airVoice(): Air {
  const high = { frequency: new RecordedParam(), Q: new RecordedParam() };
  const delay = { delayTime: new RecordedParam() };
  return { high, delay, node: standIn<Voice>({ high, delay }) };
}

/** The fastest a delay moves (s per s) before a step is a cut: a 300 m/s closing speed. Pins `CUT_RATE` in motor-layers. */
const CUT_RATE = 300 / SPEED_OF_SOUND;

/** `ticks` ticks from tick `from` of `sound` driving slot 0's `air` for a car `meters` m away (`other` false: the followed car). */
function drive(sound: MotorSound, air: Air, from: number, ticks: number, meters: number, other = true): void {
  for (let k = from; k < from + ticks; k++) sound["driveAir"](0, air.node, other, meters * meters, TICK_S, k * TICK_S);
}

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

/** The pitch is read from the first second on: the delay line starts at the distance's delay, but its first `delay` seconds are silence. */
const SETTLED_S = 1;

describe("given a voice whose car drives straight at the listener from 60 m, through it and away", () => {
  const SOURCE_HZ = 400;
  const START_M = 60;
  /** The sine as the delay line the voice drives renders it, the car closing at `speed` m/s, passing the listener at `START_M / speed` s and receding as far. */
  function pass(speed: number): Float32Array {
    const sound = new MotorSound(1);
    const air = airVoice();
    const seconds = (2 * START_M) / speed;
    for (let k = 0; k * TICK_S < seconds; k++) sound["driveAir"](0, air.node, true, (START_M - speed * k * TICK_S) ** 2, TICK_S, k * TICK_S);
    return throughDelay(SOURCE_HZ, seconds - 0.5, air.delay.delayTime.calls);
  }

  it("when its delay line is rendered at 10 and 30 m/s, then the pitch is 343 / (343 - v) of the source's approaching and 343 / (343 + v) receding, within 2%", () => {
    for (const speed of [10, 30]) {
      const heard = pass(speed);
      const passS = START_M / speed;
      const approaching = pitchOf(heard, SETTLED_S, passS - 0.3) / SOURCE_HZ / (SPEED_OF_SOUND / (SPEED_OF_SOUND - speed));
      const receding = pitchOf(heard, passS + 0.3, 2 * passS - 0.6) / SOURCE_HZ / (SPEED_OF_SOUND / (SPEED_OF_SOUND + speed));
      expect(approaching, `${speed} m/s approaching, measured over the physical ratio`).toBeGreaterThan(0.98);
      expect(approaching, `${speed} m/s approaching`).toBeLessThan(1.02);
      expect(receding, `${speed} m/s receding, measured over the physical ratio`).toBeGreaterThan(0.98);
      expect(receding, `${speed} m/s receding`).toBeLessThan(1.02);
    }
  });

  it("when a car stands still, then its pitch is the source's from the first second on", () => {
    const sound = new MotorSound(1);
    const air = airVoice();
    drive(sound, air, 0, 90, 40);
    expect(pitchOf(throughDelay(SOURCE_HZ, 2.5, air.delay.delayTime.calls), 0.5, 2.4) / SOURCE_HZ).toBeCloseTo(1, 3);
  });
});

/** The least and greatest slope (s of delay per s) of a recorded `delayTime` from `from` to `to`, sampled each millisecond: a read rate is one minus it. */
function slopeRange(calls: RecordedParam["calls"], from: number, to: number): { min: number; max: number } {
  let min = Infinity;
  let max = -Infinity;
  for (let t = from; t < to; t += 0.001) {
    const slope = (delayAt(calls, t + 0.001) - delayAt(calls, t)) / 0.001;
    min = Math.min(min, slope);
    max = Math.max(max, slope);
  }
  return { min, max };
}

describe("given the delay a voice's distance asks of it", () => {
  it("when a voice is first driven, then its delay is the distance over 343 m/s from its first tick and never moves at a steady distance: no pitch slide", () => {
    const sound = new MotorSound(1);
    const air = airVoice();
    const calls = air.delay.delayTime.calls;
    drive(sound, air, 0, 1, 50);
    expect(calls.map((c) => c.kind), "one start, no ramp").toEqual(["set"]);
    expect(calls[0]!.value, "the start").toBeCloseTo(50 / SPEED_OF_SOUND, 9);
    drive(sound, air, 1, 30, 50);
    expect(calls, "nothing more is written").toHaveLength(1);
    expect(slopeRange(calls, 0, 31 * TICK_S), "the delay's slope (read rate 1 - slope)").toEqual({ min: 0, max: 0 });
  });

  it("when a car closes at 120 m/s (4 m a tick) from 80 m, then its delay ramps with it tick by tick at its real rate and no tick is a cut or dips; at 11 m a tick (330 m/s) it is a cut", () => {
    const sound = new MotorSound(1);
    const air = airVoice();
    const calls = air.delay.delayTime.calls;
    const step = 120 * TICK_S;
    let cuts = 0;
    for (let k = 0; k < 15; k++) if (sound["driveAir"](0, air.node, true, (80 - step * k) ** 2, TICK_S, k * TICK_S)) cuts++;
    expect(cuts, "ticks reported as a cut").toBe(0);
    expect(calls[0]?.kind, "the start is set, not ramped").toBe("set");
    expect(calls[0]?.value, "the start: 80 m's delay").toBeCloseTo(80 / SPEED_OF_SOUND, 9);
    expect(calls[0]?.at, "at the first tick").toBe(0);
    expect(calls.filter((c) => c.kind === "ramp").length, "a ramp each tick after the first").toBe(14);
    const { min, max } = slopeRange(calls, 0, 15 * TICK_S);
    expect(min, "the delay falls at the car's own rate").toBeCloseTo(-120 / SPEED_OF_SOUND, 6);
    expect(max, "the steepest climb").toBeLessThanOrEqual(CUT_RATE + 1e-6);
    expect(sound["driveAir"](0, air.node, true, (80 - step * 14 - 11) ** 2, TICK_S, 15 * TICK_S), "11 m in a tick is a cut").toBe(true);
  });

  it("when a car 40 m away becomes the followed car, then its delay is set to its camera distance at once, with no ramp, and the voice is told it was a cut", () => {
    const sound = new MotorSound(1);
    const air = airVoice();
    const calls = air.delay.delayTime.calls;
    drive(sound, air, 0, 60, 40);
    const cut = sound["driveAir"](0, air.node, false, 5 * 5, TICK_S, 60 * TICK_S);
    expect(cut, "reported as a cut").toBe(true);
    expect(calls.at(-1)?.kind, "the last write is a set").toBe("set");
    expect(calls.at(-1)?.value, "its value: 5 m's delay").toBeCloseTo(5 / SPEED_OF_SOUND, 9);
    expect(calls.at(-1)?.at, "at the cut").toBe(60 * TICK_S);
    expect(calls.filter((c) => c.kind === "ramp"), "no ramp, so no glide").toHaveLength(0);
    expect(delayAt(calls, 60 * TICK_S), "the delay at the cut").toBeCloseTo(5 / SPEED_OF_SOUND, 9);
  });

  it("when the followed car stops being followed 40 m away, then its delay is set to that distance at once, with no ramp: the line is never read backwards", () => {
    const sound = new MotorSound(1);
    const air = airVoice();
    const calls = air.delay.delayTime.calls;
    drive(sound, air, 0, 60, 5, false);
    expect(sound["driveAir"](0, air.node, true, 40 * 40, TICK_S, 60 * TICK_S), "a cut").toBe(true);
    expect(delayAt(calls, 60 * TICK_S), "the delay at the cut").toBeCloseTo(40 / SPEED_OF_SOUND, 9);
    expect(calls.filter((c) => c.kind === "ramp"), "no ramp").toHaveLength(0);
  });

  it("when a cut comes while a ramp is still pending, then what was pending is dropped from the cut on, so it cannot ramp the delay back", () => {
    const sound = new MotorSound(1);
    const air = airVoice();
    drive(sound, air, 0, 2, 10);
    sound["driveAir"](0, air.node, true, 12 * 12, TICK_S, 2 * TICK_S);
    expect(air.delay.delayTime.cancels, "nothing pending to drop at a plain ramp").toHaveLength(0);
    sound["driveAir"](0, air.node, true, 50 * 50, TICK_S, 2.5 * TICK_S);
    expect(air.delay.delayTime.cancels.length, "one drop").toBe(1);
    expect(air.delay.delayTime.cancels[0], "the pending ramp is dropped at the cut").toBe(2.5 * TICK_S);
  });

  it("when a slot takes a new car after another's fade, then its delay jumps to the new distance at once and does not slide", () => {
    const sound = new MotorSound(1);
    const air = airVoice();
    sound["voices"] = [standIn<MotorSound["voices"][number]>({ rpm: new RecordedParam() })];
    drive(sound, air, 0, 30, 50);
    const calls = air.delay.delayTime.calls;
    expect(delayAt(calls, 30 * TICK_S), "control: the old car's delay").toBeCloseTo(50 / SPEED_OF_SOUND, 9);
    sound["retire"](0, 30 * TICK_S);
    drive(sound, air, 30, 1, 60);
    expect(delayAt(calls, 30 * TICK_S), "the new car's delay at the swap").toBeCloseTo(60 / SPEED_OF_SOUND, 9);
    expect(delayAt(calls, 31 * TICK_S), "a tick on").toBeCloseTo(60 / SPEED_OF_SOUND, 9);
  });

  /** What `setTargetAtTime(0, from, tau)` leaves of a gain that stood at 1: its level at `t`. */
  const faded = (t: number, from: number, tau: number): number => (t < from ? 1 : Math.exp(-(t - from) / tau));

  /** A slot fades the car on it out at tick 30, takes a car 60 m away `afterS` later, and is driven 30 ticks at that distance; the old car's sine (440 Hz, full level until the fade) is read through the recorded gain and delay for 0.3 s from the swap. The loudest sample heard of it. */
  function oldCarHeard(afterS: number | null): { loudest: number; calls: RecordedParam["calls"]; at: number } {
    const sound = new MotorSound(1);
    const air = airVoice();
    const gain = new RecordedParam();
    sound["voices"] = [standIn<MotorSound["voices"][number]>({ gain: { gain }, rpm: new RecordedParam() })];
    drive(sound, air, 0, 30, 50);
    const fadeAt = 30 * TICK_S;
    sound["fadeOut"](0, fadeAt, 60 / SPEED_OF_SOUND, TICK_S);
    const at = fadeAt + (afterS ?? sound["fadeLeftS"][0]!);
    sound["retire"](0, at);
    for (let k = 0; k < 30; k++) sound["driveAir"](0, air.node, true, 60 * 60, TICK_S, at + k * TICK_S);
    const tau = gain.calls[0]!.tau!;
    const calls = air.delay.delayTime.calls;
    let loudest = 0;
    for (let i = 0; i < 0.3 * SAMPLE_RATE; i++) {
      const t = at + i / SAMPLE_RATE;
      const heard = t - delayAt(calls, t);
      if (heard < at) loudest = Math.max(loudest, Math.abs(Math.sin(2 * Math.PI * 440 * heard) * faded(heard, fadeAt, tau)));
    }
    return { loudest, calls, at };
  }

  it("when a slot swaps to a car 60 m away, then its delay is 60 m over 343 m/s from the swap's first tick with no slide, and the line plays none of the old car: with the hold it is under 1% of the old level, with the bare fade (0.12 s) it was at full level", () => {
    const { loudest, calls, at } = oldCarHeard(null);
    expect(delayAt(calls, at), "the delay at the swap").toBeCloseTo(60 / SPEED_OF_SOUND, 9);
    expect(slopeRange(calls, at, at + 0.9), "the delay's slope after it").toEqual({ min: 0, max: 0 });
    expect(loudest, "the old car's level heard after the swap").toBeLessThan(0.01);
    expect(oldCarHeard(0.12).loudest, "control: the fade alone leaves the old car in the line").toBeGreaterThan(0.5);
  });

  it("when a tick comes 0.2 s late, then the ramp is pinned at the delay it had, so the value does not jump", () => {
    const sound = new MotorSound(1);
    const air = airVoice();
    drive(sound, air, 0, 30, 50);
    const calls = air.delay.delayTime.calls;
    const before = delayAt(calls, 30 * TICK_S);
    const now = 30 * TICK_S + 0.2;
    sound["driveAir"](0, air.node, true, 49 * 49, TICK_S, now);
    const pin = calls.at(-2)!;
    expect(pin.kind, "the pin is a set").toBe("set");
    expect(pin.value, "of the old delay").toBe(before);
    expect(pin.at, "at the late tick").toBe(now);
    expect(calls.at(-1)!.kind, "then the ramp").toBe("ramp");
    expect(delayAt(calls, now), "the delay at the late tick").toBe(before);
  });

  /** The fade of a swapped slot: pins `SWAP_FADE_S` in motor-sound. */
  const SWAP_FADE_S = 0.12;
  const STILL_CAMERA = standIn<THREE.Camera>({ matrixWorld: { elements: new Array<number>(16).fill(0) } });
  const standing = (x: number) => standIn<DeformableCar>({ group: { position: { x, y: 0, z: 0, copy() {} }, visible: true }, vaporized: false, deform: { drivetrainAlive: true } });

  /** A one-slot sound whose slot holds a car 50 m off when the followed car, `meters` away, takes it: the seconds from that tick to the slot driving the new car, the hold it was given (s) and the tick it was given in. */
  function followedTakesTheSlot(meters: number): { heardAfter: number; held: number; tick: number } {
    const sound = new MotorSound(1);
    sound["ready"] = true;
    sound["context"] = standIn<AudioContext>({ currentTime: 0 });
    sound["voices"] = [standIn<MotorSound["voices"][number]>({ gain: { gain: new RecordedParam() }, rpm: new RecordedParam(), pan: { pan: new RecordedParam() }, distance: { gain: new RecordedParam() } })];
    const far = standing(50);
    const followed = standing(meters);
    // The far car takes the slot (a frame shorter than a tick only seats cars), and its voice is on it.
    sound.update(TICK_S / 10, [far, followed], STILL_CAMERA, null, 1, false);
    sound["voiced"][0] = 0;
    let heardAfter = -1;
    let elapsed = 0;
    sound["driveVoice"] = () => {
      if (heardAfter < 0) heardAfter = elapsed;
    };
    sound.update(TICK_S, [far, followed], STILL_CAMERA, followed, 1, false);
    const tick = sound["tickDt"];
    const held = sound["fadeLeftS"][0]! + tick;
    for (let k = 0; k < 30 && heardAfter < 0; k++) {
      elapsed += TICK_S;
      sound.update(TICK_S, [far, followed], STILL_CAMERA, followed, 1, false);
    }
    return { heardAfter, held, tick };
  }

  it("when the followed car 4 m off takes the slot of a car 50 m off, then the slot is held for the fade, its own delay and a tick, not the longest delay, and it is heard within that", () => {
    const { heardAfter, held, tick } = followedTakesTheSlot(4);
    expect(held, "the hold (s)").toBeCloseTo(SWAP_FADE_S + dopplerDelay(4) + tick, 9);
    expect(held, "shorter than the longest delay's").toBeLessThan(SWAP_FADE_S + MAX_DOPPLER_DELAY_S);
    expect(heardAfter, "the new car is heard after the fade").toBeGreaterThan(SWAP_FADE_S);
    expect(heardAfter, "the new car is heard within the fade, its delay and two ticks (s)").toBeLessThanOrEqual(SWAP_FADE_S + dopplerDelay(4) + 2 * TICK_S);
  });

  it("when a slot is swapped to a car 70 m off, then it is held for the fade, that car's own delay and a tick", () => {
    const { held, tick } = followedTakesTheSlot(70);
    expect(held, "the hold (s)").toBeCloseTo(SWAP_FADE_S + dopplerDelay(70) + tick, 9);
  });

  /** A sedan at a standstill as `driveVoice` reads it. */
  const sedan = standIn<DeformableCar>({ style: { id: "sedan" }, velocity: { x: 0, z: 0 }, fwdFlat: { x: 0, z: 1 }, crashed: false, gridRev: 0, drive: { spinSpeed: 0, throttle: 0, boostK: 0 }, deform: { drivetrainAlive: true, drivetrainHealth: 1, wheelsOn: 4, impactInward: { x: 0 } } });

  /** The gain writes of a voice driven three ticks at `first` m then at `second` m from the camera (other car). */
  function gainWritesAcross(first: number, second: number): RecordedParam["calls"] {
    const sound = new MotorSound(1);
    const air = airVoice();
    const gain = new RecordedParam();
    const gainNode = () => ({ gain: new RecordedParam() });
    sound["voices"] = [standIn<MotorSound["voices"][number]>({ ...air.node, gain: { gain }, rpm: new RecordedParam(), intake: gainNode(), block: gainNode(), outlet: gainNode(), boom: gainNode(), filter: { frequency: new RecordedParam() }, filter2: { frequency: new RecordedParam() } })];
    // The engine's parts are not what this row reads, and the stand-in car has none.
    sound["driveParts"] = () => {};
    for (let k = 0; k < 4; k++) sound["driveVoice"](0, sedan, false, false, (k < 3 ? first : second) ** 2, TICK_S, 1, false, k * TICK_S);
    return gain.calls;
  }

  it("when a playing voice's delay is cut by a 40 m jump in one tick, then its gain dips to a tenth at that tick; a steady voice's does not", () => {
    const jumped = gainWritesAcross(10, 50);
    const dip = jumped.filter((c) => c.kind === "set");
    expect(dip, "one dip, at the cut's tick").toHaveLength(1);
    expect(dip[0]!.at, "at the tick of the jump").toBe(3 * TICK_S);
    const level = jumped.find((c) => c.kind === "target")!.value;
    expect(dip[0]!.value / level, "to a tenth of the level").toBeCloseTo(0.1, 6);
    expect(gainWritesAcross(10, 10).filter((c) => c.kind === "set"), "no dip while steady").toHaveLength(0);
  });
});

/** Uneven 60 Hz frames (s). */
const FRAMES_S = [0.0135, 0.02, 0.0145, 0.019] as const;
const PASS_M = 4;
const PASS_SPEED = 30;
const PASS_S = 8;
/** The pass is read a second either side of the car being nearest: heard since 2.8 s before it, its ramps have settled ahead of the clock. */
const READ_FROM_S = PASS_S / 2 - 1;
const READ_TO_S = PASS_S / 2 + 1;
/** How far (m) the passing car is at second `t`. */
const passAway = (t: number): number => Math.hypot(PASS_M, PASS_SPEED * (t - PASS_S / 2));

/** `away(t)` driven for `seconds` by uneven frames against an audio clock that moves `stepS` at a time and runs `clockRate` as fast as the frames: the delay's writes, and the furthest (s) one ends past the clock it was written at. */
function againstClock(away: (t: number) => number, seconds: number, stepS: number, clockRate = 1): { calls: RecordedParam["calls"]; lead: number } {
  const sound = new MotorSound(1);
  const air = airVoice();
  const calls = air.delay.delayTime.calls;
  let lead = 0;
  let tick = 0;
  let t = 0;
  for (let f = 0; t < seconds; f++) {
    const dt = FRAMES_S[f % FRAMES_S.length]!;
    t += dt;
    tick += dt;
    if (tick < TICK_S) continue;
    const now = Math.floor((t * clockRate) / stepS) * stepS;
    sound["driveAir"](0, air.node, true, away(t) ** 2, tick, now);
    lead = Math.max(lead, calls.at(-1)!.at - now);
    tick = 0;
  }
  return { calls, lead };
}

/** The most (cents) the pitch heard through `calls` is off a passing car's true shift, at the one lag (up to 0.2 s, the ramps ending ahead of the clock) that fits best; read over 20 ms. */
function wobbleCents(calls: RecordedParam["calls"]): number {
  const readS = 0.02;
  const cents = (delay: (t: number) => number, t: number): number => 1200 * Math.log2(1 - (delay(t + readS) - delay(t)) / readS);
  let best = Infinity;
  for (let lag = 0; lag <= 0.2; lag += 0.005) {
    let worst = 0;
    for (let t = READ_FROM_S; t < READ_TO_S; t += 0.005) worst = Math.max(worst, Math.abs(cents((at) => delayAt(calls, at), t) - cents((at) => dopplerDelay(passAway(at - lag)), t)));
    best = Math.min(best, worst);
  }
  return best;
}

describe("given an audio clock that moves one output buffer at a time under uneven 60 Hz frames", () => {
  for (const stepMs of [20, 43, 85]) {
    // mutation: sed -i 's/^    const from = Math.max(this.end, now);/    const from = now;/' src/game/present/motor-layers.ts
    it(`when a car passes 4 m away at 30 m/s on a clock that moves ${stepMs} ms at a time, then its pitch falls smoothly: the delay never jumps by 0.25 ms and the pitch is within 15 cents of the true shift`, () => {
      const { calls } = againstClock(passAway, PASS_S, stepMs / 1000);
      let jump = 0;
      for (let t = READ_FROM_S; t < READ_TO_S; t += 0.001) jump = Math.max(jump, Math.abs(delayAt(calls, t + 0.001) - delayAt(calls, t)));
      expect(calls.filter((c) => c.kind === "ramp").length, "ramps written").toBeGreaterThan(60);
      expect(jump * 1000, "the delay's largest step in a millisecond (ms)").toBeLessThan(0.25);
      expect(wobbleCents(calls), "the pitch off the true shift (cents)").toBeLessThan(15);
    });
  }

  // mutation: sed -i 's/^const MAX_LEAD_S = 0.15;/const MAX_LEAD_S = 15;/' src/game/present/motor-layers.ts
  it("when the frames run 1% ahead of the clock for a minute, then the delay follows no more than 0.15 s behind and still moves", () => {
    const away = (t: number): number => 30 + 20 * Math.sin(t);
    const { calls, lead } = againstClock(away, 60, 0.043, 0.99);
    expect(lead, "the furthest a ramp ends past the clock (s)").toBeLessThanOrEqual(0.15 + 1e-9);
    expect(calls.at(-1)!.value, "the last delay written is the last distance's (s)").toBeCloseTo(dopplerDelay(away(60)), 2);
  });

  // mutation: sed -i 's/^      if (this.end > now) param.cancelScheduledValues(now);/      if (cut \&\& this.end > now) param.cancelScheduledValues(now);/' src/game/present/motor-layers.ts
  it("when a voice takes another car while a ramp of the last one is pending, then what was pending is dropped, so the new car's pitch does not slide", () => {
    const sound = new MotorSound(1);
    const air = airVoice();
    sound["voices"] = [standIn<MotorSound["voices"][number]>({ rpm: new RecordedParam() })];
    for (const meters of [40, 39, 38]) sound["driveAir"](0, air.node, true, meters ** 2, TICK_S, 1);
    sound["retire"](0, 1);
    sound["driveAir"](0, air.node, true, 60 ** 2, TICK_S, 1);
    expect(air.delay.delayTime.cancels.length, "one drop").toBe(1);
    expect(air.delay.delayTime.cancels[0], "from the new car's first tick on").toBe(1);
    expect(air.delay.delayTime.calls.at(-1)!.kind, "then the new delay is set").toBe("set");
    expect(air.delay.delayTime.calls.at(-1)!.value, "to 60 m's").toBeCloseTo(60 / SPEED_OF_SOUND, 9);
  });
});

describe("given the air of voices that need no new write", () => {
  it("when a car stands still, then its highpass, resonance and delay are written once, on its first tick, and never again", () => {
    const sound = new MotorSound(1);
    const air = airVoice();
    drive(sound, air, 0, 20, 40);
    const written = [air.delay.delayTime.calls.length, air.high.frequency.calls.length, air.high.Q.calls.length];
    drive(sound, air, 20, 80, 40);
    const after = [air.delay.delayTime.calls.length, air.high.frequency.calls.length, air.high.Q.calls.length];
    expect(firstMismatch(after, written), "writes after 100 ticks, against after 20").toBeUndefined();
    expect(written.slice(1), "the highpass and its resonance were written once").toEqual([1, 1]);
  });

  it("when the voice is the followed car's, then its delay is its real distance from the camera, and its highpass stays open and flat", () => {
    const sound = new MotorSound(1);
    const air = airVoice();
    drive(sound, air, 0, 30, 9, false);
    expect(delayAt(air.delay.delayTime.calls, 30 * TICK_S)).toBeCloseTo(9 / SPEED_OF_SOUND, 9);
    expect(air.high.frequency.calls.length, "one corner written").toBe(1);
    expect(air.high.frequency.calls[0]!.value, "the corner").toBe(HIGHPASS_NEAR_HZ);
    expect(air.high.Q.calls.length, "one resonance written").toBe(1);
    expect(air.high.Q.calls[0]!.value, "the resonance (dB)").toBe(HIGHPASS_Q_NEAR_DB);
  });

  it("when a voice's distance is not finite (its car is gone from the scene), then the delay and the highpass are left where they were", () => {
    const sound = new MotorSound(1);
    const air = airVoice();
    sound["driveAir"](0, air.node, true, Infinity, TICK_S, 1);
    expect(air.delay.delayTime.calls).toHaveLength(0);
    expect(air.high.frequency.calls).toHaveLength(0);
    expect(air.high.Q.calls).toHaveLength(0);
  });
});

const EDGES = [0, 120, 250, 500, 1000, 2000, SAMPLE_RATE / 2] as const;
/** The energy of `x` (its last 2^16 samples, Hann-windowed) in each band of `EDGES`. */
function energies(x: Float32Array): number[] {
  const n = 1 << 16;
  const re = Float64Array.from({ length: n }, (_, i) => x[x.length - n + i]! * (0.5 - 0.5 * Math.cos((2 * Math.PI * i) / (n - 1))));
  const im = new Float64Array(n);
  fft(re, im);
  const bands = new Float64Array(EDGES.length - 1);
  for (let k = 1; k < n / 2; k++) {
    const hz = (k * SAMPLE_RATE) / n;
    bands[EDGES.findIndex((edge, at) => hz >= edge && hz < EDGES[at + 1]!)]! += re[k]! * re[k]! + im[k]! * im[k]!;
  }
  return Array.from(bands);
}

/** Percent of the energy of `x` in each band of `EDGES`. */
function shares(x: Float32Array): number[] {
  const bands = energies(x);
  const total = bands.reduce((sum, v) => sum + v, 0);
  return bands.map((v) => (100 * v) / total);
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

/** `source` heard from `distance` m, through the corners `driveView` and `driveAir` post for it. */
function heardThrough(source: Float32Array, distance: number): { heard: Float32Array; high: number; q: number; low: number; low2: number } {
  const sound = new MotorSound(1);
  const view = { intake: { gain: new RecordedParam() }, block: { gain: new RecordedParam() }, outlet: { gain: new RecordedParam() }, boom: { gain: new RecordedParam() }, filter: { frequency: new RecordedParam() }, filter2: { frequency: new RecordedParam() } };
  const air = airVoice();
  sound["driveView"](0, standIn<ViewVoice>(view), "sedan", false, false, distance * distance, 1);
  sound["driveAir"](0, air.node, true, distance * distance, TICK_S, 1);
  const low = view.filter.frequency.calls[0]!.value;
  const low2 = view.filter2.frequency.calls[0]!.value;
  const high = air.high.frequency.calls[0]!.value;
  const q = air.high.Q.calls[0]!.value;
  return { heard: biquad(biquad(biquad(source, "highpass", high, q), "lowpass", low, LOWPASS_Q_DB), "lowpass", low2, LOWPASS_Q_DB), high, q, low, low2 };
}

/** Percent of a distant car's energy at 120-250, 250-500, 500-1000 Hz and over 1 kHz: `car-mountain-distant.wav` (7, 56, 35 and none over 1 kHz), read with `low-bands.mjs`. */
const DISTANT_REFERENCE = [7, 56, 35, 0] as const;
const BAND_TOLERANCE_PERCENT = 15;
const SOURCES: readonly (readonly [VehicleClassId, number, number])[] = [["sedan", 0.3, 0.3], ["sedan", 0.6, 0.6], ["muscle", 0.5, 0.5], ["truck", 0.5, 0.5]];
/** The four engine voices, rendered once. */
const rendered = once(() => Promise.all(SOURCES.map(([cls, rev, load]) => renderVoice(cls, Math.round((2 * SAMPLE_RATE) / BLOCK), () => ({ rev, load })))));

/** The shares at 120-250, 250-500, 500-1000 Hz and over 1 kHz of `x`, and how far (points, summed) they are from `DISTANT_REFERENCE`. */
function distantness(x: Float32Array): { seen: number[]; off: number } {
  const h = shares(x);
  const seen = [h[1]!, h[2]!, h[3]!, h[4]! + h[5]!];
  return { seen, off: seen.reduce((sum, s, band) => sum + Math.abs(s - DISTANT_REFERENCE[band]!), 0) };
}

describe("given an engine voice at the edge of hearing, 70 m from the listener", () => {
  it("when it is rendered through the filters its distance sets, then its energy sits in the bands of a distant recording, each within 15 points", async () => {
    const sources = await rendered();
    for (const [at, [cls, rev]] of SOURCES.entries()) {
      const { heard, high, q, low, low2 } = heardThrough(sources[at]!, 70);
      expect(firstMismatch([high, q, low, low2], [distanceHighpass(70), distanceHighpassQ(70), distanceCutoff(70), farCutoff(70)]), "the corners posted (Hz, dB, Hz, Hz)").toBeUndefined();
      const { seen } = distantness(heard);
      for (let band = 0; band < seen.length; band++) expect(Math.abs(seen[band]! - DISTANT_REFERENCE[band]!), `${cls} ${rev}: band ${band} is ${seen[band]!.toFixed(1)}% (reference ${DISTANT_REFERENCE[band]}%)`).toBeLessThanOrEqual(BAND_TOLERANCE_PERCENT);
      const raw = shares(sources[at]!);
      expect(raw[2]! + raw[3]!, `${cls} ${rev}: unfiltered, the 250-1000 Hz share (%)`).toBeLessThan(30);
    }
  });

  /** The summed distance of each source's four bands from the distant recording at each of `steps` m. */
  async function stepsOff(steps: readonly number[]): Promise<number[][]> {
    const sources = await rendered();
    return sources.map((source) => steps.map((distance) => distantness(heardThrough(source, distance).heard).off));
  }

  it("when the car is nearer, then each step closer sits nearer the voice as it was recorded: the sum of its four bands' distances from a distant recording's is greater at 30 m than at 50 m, and at 50 m than at 60 m", async () => {
    const STEPS = [30, 50, 60];
    for (const [at, off] of (await stepsOff(STEPS)).entries()) {
      const [cls, rev] = SOURCES[at]!;
      for (let step = 1; step < off.length; step++) expect(off[step]!, `${cls} ${rev}: summed distance of the four bands from a distant recording (points), at ${STEPS[step]} m after ${STEPS[step - 1]} m`).toBeLessThan(off[step - 1]!);
    }
  });

  todoRow(
    "when the car goes from 60 to 70 m, then it sits nearer the distant recording too",
    "with the engine model the low-rev sedan (rev 0.3) is 26.4 points off at 70 m against 19.3 at 60 m: the highpass's climb to 425 Hz strips its 250-500 Hz band (48.7% against the recording's 56%) and leaves 48.9% at 500-1000 Hz; a 380 Hz highpass at 70 m puts it at 9.8, but then the muscle's 500-1000 Hz share falls to 16.9% (18 points under the recording, the 70 m band row's bound is 15): the classes want different corners",
    async () => {
      for (const [at, [before, after]] of (await stepsOff([60, 70])).entries()) {
        const [cls, rev] = SOURCES[at]!;
        expect(after!, `${cls} ${rev}: summed distance at 70 m after 60 m (points)`).toBeLessThan(before!);
      }
    },
  );

  it("when the car is anywhere from 20 to 70 m, then the filters never raise the 120-250 Hz band: the highpass's resonance stands no bump up in it", async () => {
    const sources = await rendered();
    for (const [at, [cls, rev]] of SOURCES.entries()) {
      for (const distance of [20, 30, 40, 50, 60, 70]) {
        const gain = energies(heardThrough(sources[at]!, distance).heard)[1]! / energies(sources[at]!)[1]!;
        expect(gain, `${cls} ${rev} at ${distance} m: the 120-250 Hz band's energy over the unfiltered`).toBeLessThanOrEqual(1.01);
      }
    }
  });

  it("when the car is inside 8 m, then the filters leave its energy where it was (guard)", async () => {
    const sources = await rendered();
    for (const [at, [cls, rev]] of SOURCES.entries()) {
      const raw = shares(sources[at]!);
      const heard = shares(heardThrough(sources[at]!, 5).heard);
      for (let band = 0; band < raw.length; band++) expect(Math.abs(heard[band]! - raw[band]!), `${cls} ${rev}: band ${band}`).toBeLessThan(2);
    }
  });
});
