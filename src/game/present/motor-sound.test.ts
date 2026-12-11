import { describe, expect, it, vi } from "vitest";
import * as THREE from "three";
import { firstMismatch } from "../kernel/compare-arrays.test-util.ts";
import type { DeformableCar } from "../vehicle/car.ts";
import { CLASSES } from "../vehicle/vehicle-classes.ts";
import { distanceCutoff, farCutoff, PERSPECTIVES, perspectiveGains, SHIFT_CUT_S, SHIFT_PULSE_S, SHIFT_THUMP_AT, shiftStrength } from "./motor-layers.ts";
import { MotorSound, REF_DISTANCE, ROLLOFF_FACTOR } from "./motor-sound.ts";
import { channelGains } from "./motor-tone.ts";

/** A camera at the origin; `update` reads only its world matrix. */
const CAMERA = { matrixWorld: { elements: new Array<number>(16).fill(0) } } as unknown as THREE.Camera;
/** Short enough that the few frames of a test stay under a parameter tick (1/30 s), so no voice is driven. */
const FRAME_S = 1 / 300;

function carAt(x: number): DeformableCar {
  return { group: { position: { x, y: 0, z: 0, copy() {} }, visible: true }, vaporized: false, deform: { drivetrainAlive: true } } as unknown as DeformableCar;
}

/** A ready sound with no voices: frames shorter than a tick only seat cars in the pool. */
function seatedSound(): { sound: MotorSound; held: () => number } {
  const sound = new MotorSound(1);
  const state = sound as unknown as { ready: boolean; context: object; pool: { car: Int32Array } };
  state.ready = true;
  state.context = {};
  return { sound, held: () => state.pool.car[0]! };
}

describe("given a car with a voice that drifts across the 70 m cutoff", () => {
  it("when it hovers between 70 and 77 m, then it keeps its voice", () => {
    const { sound, held } = seatedSound();
    const car = carAt(60);
    sound.update(FRAME_S, [car], CAMERA, null, 1, false);
    expect(held()).toBe(0);
    for (const x of [71, 69, 74, 70.5, 76]) {
      car.group.position.x = x;
      sound.update(FRAME_S, [car], CAMERA, null, 1, false);
      expect(held(), `lost its voice at ${x} m`).toBe(0);
    }
  });

  it("when it passes 77 m, then it frees the voice, and it needs to come back under 70 m to take one again", () => {
    const { sound, held } = seatedSound();
    const car = carAt(60);
    sound.update(FRAME_S, [car], CAMERA, null, 1, false);
    car.group.position.x = 78;
    sound.update(FRAME_S, [car], CAMERA, null, 1, false);
    expect(held()).toBe(-1);
    car.group.position.x = 72;
    sound.update(FRAME_S, [car], CAMERA, null, 1, false);
    expect(held()).toBe(-1);
    car.group.position.x = 69;
    sound.update(FRAME_S, [car], CAMERA, null, 1, false);
    expect(held()).toBe(0);
  });
});

describe("given a voiced car 20 m to the camera's right", () => {
  it("when the frame is updated, then its voice is panned hard right and given the inverse model's distance gain, both written at the clock", () => {
    const { sound } = seatedSound();
    const pan = new RecordedParam();
    const gain = new RecordedParam();
    Object.assign(sound, { context: { currentTime: 7 }, voices: [{ pan: { pan }, distance: { gain } }] });
    sound["voiced"][0] = 0;
    const camera = new THREE.PerspectiveCamera();
    camera.updateMatrixWorld(true);
    sound.update(FRAME_S, [carAt(20)], camera, null, 1, false);
    expect(pan.calls, "one pan write").toHaveLength(1);
    expect(pan.calls[0]!.kind, "a jump").toBe("set");
    expect(pan.calls[0]!.value, "hard right").toBeCloseTo(1, 9);
    expect(pan.calls[0]!.at, "at the clock").toBe(7);
    expect(gain.calls, "one gain write").toHaveLength(1);
    expect(gain.calls[0]!.kind, "a jump").toBe("set");
    expect(gain.calls[0]!.value, "the inverse model at 20 m").toBeCloseTo(REF_DISTANCE / (REF_DISTANCE + ROLLOFF_FACTOR * (20 - REF_DISTANCE)), 9);
    expect(gain.calls[0]!.at, "at the clock").toBe(7);
  });
});

/** An AudioParam that records what it is told: kind, value and time of every call. */
class RecordedParam {
  readonly calls: { kind: "set" | "target"; value: number; at: number }[] = [];
  setValueAtTime(value: number, at: number): void {
    this.calls.push({ kind: "set", value, at });
  }
  setTargetAtTime(value: number, at: number): void {
    this.calls.push({ kind: "target", value, at });
  }
}

/** The one voice of a one-slot sound, its params recording; the node fields the two methods under test never touch are left out. */
function recordingVoice() {
  return { shift: new RecordedParam(), intake: { gain: new RecordedParam() }, block: { gain: new RecordedParam() }, outlet: { gain: new RecordedParam() }, boom: { gain: new RecordedParam() }, filter: { frequency: new RecordedParam() }, filter2: { frequency: new RecordedParam() } };
}

/** The two private drivers that follow the car's gear and the camera's view, which the rows call as `driveVoice` does. */
interface VoiceDrivers {
  trackGear(slot: number, voice: unknown, car: unknown, load: number, fresh: boolean, tick: number, now: number): void;
  driveView(slot: number, voice: unknown, cls: "sedan", isPriority: boolean, firstPerson: boolean, distSq: number, now: number): void;
}

const SEDAN = CLASSES.sedan;
const TICK_S = 1 / 30;
const speedInGear = (gear: number): number => (SEDAN.gears[gear - 2]! + 0.01) * SEDAN.topSpeed;
/** A sedan rolling at the middle of gear `gear` (1-based, 2 and up). */
function sedanInGear(gear: number) {
  return { style: { id: "sedan" as const }, velocity: { x: 0, z: speedInGear(gear) }, fwdFlat: { x: 0, z: 1 }, drive: { spinSpeed: 0 } };
}

describe("given a voice that follows its car's gear", () => {
  const rig = () => {
    const sound = new MotorSound(1);
    return { sound, drivers: sound as unknown as VoiceDrivers, voice: recordingVoice() };
  };

  it("when the car upshifts after a first look at it, then one thump is struck at the clutch's return and let go after its pulse, and the torque is cut", () => {
    const { sound, drivers, voice } = rig();
    drivers.trackGear(0, voice, sedanInGear(2), 1, true, TICK_S, 10);
    expect(voice.shift.calls, "the first look is no shift").toHaveLength(0);
    drivers.trackGear(0, voice, sedanInGear(3), 1, false, TICK_S, 10.1);
    const strike = 10.1 + SHIFT_CUT_S * SHIFT_THUMP_AT;
    expect(voice.shift.calls, "a pulse up and down").toHaveLength(2);
    expect(voice.shift.calls[0]!.value, "the thump's strength").toBe(shiftStrength(1, true));
    expect(voice.shift.calls[0]!.at, "struck at the clutch's return").toBe(strike);
    expect(voice.shift.calls[1]!.value, "let go").toBe(0);
    expect(voice.shift.calls[1]!.at, "after the pulse").toBe(strike + SHIFT_PULSE_S);
    expect(sound["shiftCutS"][0], "the torque cut").toBe(SHIFT_CUT_S);
  });

  it("when the car changes gear again inside the gap, then nothing more is struck", () => {
    const { drivers, voice } = rig();
    drivers.trackGear(0, voice, sedanInGear(2), 1, true, TICK_S, 10);
    drivers.trackGear(0, voice, sedanInGear(3), 1, false, TICK_S, 10.1);
    drivers.trackGear(0, voice, sedanInGear(4), 1, false, TICK_S, 10.2);
    expect(voice.shift.calls).toHaveLength(2);
  });

  it("when the car downshifts, then it thumps at once and the torque is not cut", () => {
    const { sound, drivers, voice } = rig();
    drivers.trackGear(0, voice, sedanInGear(3), 0.5, true, TICK_S, 10);
    drivers.trackGear(0, voice, sedanInGear(2), 0.5, false, TICK_S, 10.1);
    expect(voice.shift.calls[0]!.value, "a blip's worth").toBe(shiftStrength(0.5, false));
    expect(voice.shift.calls[0]!.at, "struck now").toBe(10.1);
    expect(sound["shiftCutS"][0]).toBe(0);
  });
});

describe("given a voice heard from the followed car's seat", () => {
  const gains = (view: "chase" | "cabin"): number[] => {
    const base = new Float64Array(3);
    channelGains(base, "sedan");
    const out = new Float64Array(3);
    perspectiveGains(out, base, view);
    return [...out];
  };
  const read = (voice: ReturnType<typeof recordingVoice>) => ({
    outlet: voice.outlet.gain.calls.map((c) => c.value),
    boom: voice.boom.gain.calls.map((c) => c.value),
    filter: voice.filter.frequency.calls.map((c) => c.value),
  });

  it("when the view goes first-person and back, then the outlet, the boom and the lowpass take the cabin's values and then the chase's", () => {
    const voice = recordingVoice();
    const drivers = new MotorSound(1) as unknown as VoiceDrivers;
    drivers.driveView(0, voice, "sedan", true, true, 0, 1);
    drivers.driveView(0, voice, "sedan", true, false, 0, 2);
    const seen = read(voice);
    expect(seen.outlet[0], "cabin outlet gain").toBe(gains("cabin")[2]);
    expect(seen.outlet[1], "chase outlet gain").toBe(gains("chase")[2]);
    expect(seen.boom[0], "cabin boom (dB)").toBe(PERSPECTIVES.cabin.boomDb);
    expect(seen.boom[1], "chase boom (dB)").toBe(PERSPECTIVES.chase.boomDb);
    expect(seen.filter[0], "cabin lowpass (Hz)").toBe(PERSPECTIVES.cabin.openHz);
    expect(seen.filter[1], "chase lowpass (Hz)").toBe(PERSPECTIVES.chase.openHz);
    expect(voice.filter2.frequency.calls.map((c) => c.value), "the followed car keeps one lowpass: the second stage stays open, posted once (Hz)").toEqual([20000]);
  });

  it("when the same view is asked for again, then the gains and the boom are not touched and only the lowpass follows", () => {
    const voice = recordingVoice();
    const drivers = new MotorSound(1) as unknown as VoiceDrivers;
    drivers.driveView(0, voice, "sedan", true, true, 0, 1);
    drivers.driveView(0, voice, "sedan", true, true, 0, 2);
    expect(voice.intake.gain.calls, "intake").toHaveLength(1);
    expect(voice.block.gain.calls, "block").toHaveLength(1);
    expect(voice.outlet.gain.calls, "outlet").toHaveLength(1);
    expect(voice.boom.gain.calls, "boom").toHaveLength(1);
    expect(voice.filter.frequency.calls).toHaveLength(2);
  });

  it("when a car that is not the followed one is heard, then it is the plain mix with its lowpass closing by distance, even if the camera is first-person; the second stage closes past 50 m, is open at 40 m, and a car that stays put writes it once", () => {
    const voice = recordingVoice();
    const drivers = new MotorSound(1) as unknown as VoiceDrivers;
    drivers.driveView(0, voice, "sedan", false, true, 60 * 60, 1);
    drivers.driveView(0, voice, "sedan", false, true, 60 * 60, 2);
    expect(read(voice).boom, "one boom event").toHaveLength(1);
    expect(read(voice).boom[0], "no boom").toBe(PERSPECTIVES.other.boomDb);
    expect(read(voice).filter[0]).toBe(distanceCutoff(60));
    expect(farCutoff(60), "closing past 50 m").toBeLessThan(20000);
    drivers.driveView(0, voice, "sedan", false, true, 40 * 40, 3);
    expect(firstMismatch(voice.filter2.frequency.calls.map((c) => c.value), [farCutoff(60), 20000]), "the second stage at 60 m once, then open at 40 m (Hz)").toBeUndefined();
  });
});

/** A recording context: its nodes note what they connect to and what they are, and a listener to hang the voices on. As much as `MotorSound.load` builds on. */
class RecordingContext {
  readonly sampleRate = 48000;
  readonly currentTime = 0;
  private readonly outputs = new Map<object, unknown[]>();
  private readonly kinds = new Map<object, string>();

  private param = () => ({ value: 0, setTargetAtTime() {}, setValueAtTime() {}, linearRampToValueAtTime() {} });

  private wire(kind: string, extra: object = {}): object {
    const made: { connect: (next: unknown) => unknown } = { connect: (next) => (this.outputs.get(made)!.push(next), next), ...extra };
    this.outputs.set(made, []);
    this.kinds.set(made, kind);
    return made;
  }

  createGain = () => this.wire("gain", { gain: this.param() });
  createDelay = () => this.wire("delay", { delayTime: this.param() });
  createBiquadFilter = () => this.wire("biquad", { frequency: this.param(), Q: this.param(), gain: this.param() });
  createOscillator = () => this.wire("oscillator", { frequency: this.param(), start() {} });
  createStereoPanner = () => this.wire("stereoPanner", { pan: this.param() });
  readonly listener = { context: this, timeDelta: 0, getInput: () => this.wire("listener") };

  /** The node `from` was first connected to. */
  next(from: unknown): unknown {
    return typeof from === "object" && from !== null ? this.outputs.get(from)?.[0] : undefined;
  }

  /** What `node` is: its kind, and for a filter its type. */
  label(node: unknown): string {
    if (typeof node !== "object" || node === null) return "none";
    return "type" in node ? `${this.kinds.get(node)}:${String(node.type)}` : (this.kinds.get(node) ?? "other");
  }
}

describe("given the engine voice as it is built", () => {
  it("when its nodes are followed from its outlet, then the sound passes the gain, two lowpasses in series, the highpass, the cabin boom and the delay on the way to the pan, and on through the distance gain to the listener", async () => {
    const recording = new RecordingContext();
    const sound = new MotorSound(1);
    const warned = vi.spyOn(console, "warn").mockImplementation(() => {});
    try {
      // The context and listener are the recording's stand-ins for a browser's (`MotorSound.load` reads only what they carry).
      await sound.load(recording as never, recording.listener as never);
    } finally {
      warned.mockRestore();
    }
    const voice = sound["voices"][0]!;
    const chain: string[] = [];
    let at = recording.next(voice.outlet);
    for (let hops = 0; hops < 12 && recording.label(at) !== "stereoPanner"; hops++) {
      chain.push(recording.label(at));
      at = recording.next(at);
    }
    expect(chain, "after the outlet").toEqual(["gain", "biquad:lowpass", "biquad:lowpass", "biquad:highpass", "biquad:peaking", "delay"]);
    expect(at, "then the voice's own pan").toBe(voice.pan);
    expect(recording.next(voice.pan), "which feeds its distance gain").toBe(voice.distance);
    expect(recording.label(recording.next(voice.distance)), "which feeds the listener").toBe("listener");
  });
});
