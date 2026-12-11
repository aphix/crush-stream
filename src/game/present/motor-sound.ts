import * as THREE from "three";
import { MAX_CARS } from "../scenes/fleet.ts";
import type { DeformableCar } from "../vehicle/car.ts";
import { carClass, carGear, carRpm, VEHICLE_CLASS_IDS, type VehicleClassId } from "../vehicle/vehicle-classes.ts";
import { approach, HIGHPASS, LOWPASS } from "./audio-mix.ts";
import { easeLoad, engineLawGain } from "./engine-law.ts";
import { accelLoad, channelGains, cylinderCount, DIE_DOWN_S, firingHz, MOTOR_OUTPUT_GAIN, motorLoad, motorRev, motorRpm, toneMessages, type ToneMessage } from "./motor-tone.ts";
import { PART, partsOf } from "./motor-parts.ts";
import { CABIN_BOOM_HZ, distanceCutoff, distanceHighpass, distanceHighpassQ, DopplerDelay, dopplerDelay, farCutoff, HIGHPASS_NEAR_HZ, HIGHPASS_Q_NEAR_DB, MAX_DOPPLER_DELAY_S, PERSPECTIVE_NAMES, PERSPECTIVES, perspectiveFor, perspectiveGains, SHIFT_CUT_S, SHIFT_CUT_SHARE, SHIFT_GAP_S, SHIFT_PULSE_S, SHIFT_RPM_TAU_S, SHIFT_THUMP_AT, shiftKind, shiftStrength } from "./motor-layers.ts";
import { VoicePool } from "./motor-voices.ts";
import { Ear } from "./spatial-pan.ts";

const WORKLET_URL = `${import.meta.env?.BASE_URL ?? "/"}audio/motor-worklet.js`;
const PROCESSOR_NAME = "engine-sound-processor";
const FALLBACK_WAVE = "sawtooth";
export const PANNING_MODEL = "equalpower";
export const DISTANCE_MODEL = "inverse";
/** The engine voices' parameters update at this rate (positions every frame): a 1/30 s tick keeps `setTargetAtTime` events few. */
const AUDIO_TICK_S = 1 / 30;
/** A car farther than this (m) from the camera is never given a voice, unless it is the priority car. */
export const VOICE_MAX_DISTANCE = 70;
/** A car that already holds a voice keeps it out to this (m): a car dithering around 70 m would otherwise swap its slot every few frames. */
const VOICE_KEEP_DISTANCE = 77;
/** Panner: full level inside 6 m (the chase camera sits about that far behind the player's car), `inverse` rolloff 2 beyond (a car 12 m out is -9.5 dB, 20 m -15 dB), silent past `VOICE_MAX_DISTANCE`. HRTF costs too much on phones. */
export const REF_DISTANCE = 6;
export const ROLLOFF_FACTOR = 2;
/** A slot that changes car fades its voice out this long (s) before the new car's tuning is posted. */
const SWAP_FADE_S = 0.12;
/** Time constant (s) of every voice parameter ramp. */
const PARAM_TAU_S = 0.05;
/** A voice re-tuned to another class dips its gain to this share of its current level for `RETUNE_DIP_S`, then lets it back with `RETUNE_RECOVER_TAU_S`: the swap would click. A cut of the Doppler delay dips a voice the same way, on both the engine and the tyre voices. */
export const RETUNE_DIP_SHARE = 0.1;
export const RETUNE_DIP_S = 0.04;
export const RETUNE_RECOVER_TAU_S = 0.02;
/** A part's state is posted to its voice when any of its numbers moved this far. */
const PARTS_RESEND = 1 / 32;
/** The lowpass at the end of a voice opens to this (Hz): nothing for a car heard from outside at no distance. */
const FILTER_OPEN_HZ = 20000;
/** The fallback sawtooth's gain: a unit saw has an RMS of 0.58, the generator's three channels sum to about 1.1, so the fallback is as loud as the real engine. */
const FALLBACK_LEVEL = 2;
/** A dead or stalled voice's gain and rpm ramp with this time constant: DIE_DOWN_S / 5 leaves 0.7% (-43 dB) when the rpm is cut to 0. */
const DIE_TAU_S = DIE_DOWN_S / 5;
/** Smoothing (s) of the acceleration-derived load, and of the player's engine level that ducks the music. */
const ACCEL_TAU_S = 0.15;
const PLAYER_LEVEL_TAU_S = 0.3;
/** The time constant (s) a voice moves between perspectives. */
const VIEW_TAU_S = 0.06;
/** The cabin boom's quality factor. */
const CABIN_BOOM_Q = 1.1;

/** One engine voice: the generator (or its oscillator fallback) through three channel gains, a fade gain, a distance lowpass and highpass, the cabin boom and the Doppler delay into a stereo pan and a distance gain. */
interface Voice {
  /** The worklet's port, null for the oscillator fallback. */
  port: MessagePort | null;
  /** The worklet's rpm, or the oscillator's frequency. */
  rpm: AudioParam;
  /** The worklet's engine load and its shift trigger; null for the oscillator fallback. */
  throttle: AudioParam | null;
  shift: AudioParam | null;
  intake: GainNode;
  block: GainNode;
  outlet: GainNode;
  gain: GainNode;
  filter: BiquadFilterNode;
  /** A second lowpass in series with `filter`, for a car at the edge of hearing (`farCutoff`: open to 50 m, onto `filter`'s corner by 70 m): air takes the highs at 24 dB/oct there. */
  filter2: BiquadFilterNode;
  /** The distance highpass: far cars lose their lows. */
  high: BiquadFilterNode;
  /** The cabin's boom: a peaking filter, flat outside the followed car. */
  boom: BiquadFilterNode;
  /** The Doppler delay: the car's distance over the speed of sound, eased every tick. */
  delay: DelayNode;
  /** The pan and the distance gain written from the car's place (`Ear`). */
  pan: StereoPannerNode;
  distance: GainNode;
  /** The engine parts last posted to the worklet (`PART`), and the message that carries them (its `parts` is this array). */
  parts: Float32Array;
  partsMessage: { parts: Float32Array };
}

/** A lowpass filter at `hz`: the slow-mo bus filter and each voice's distance filter. */
export function lowpass(context: AudioContext, hz: number): BiquadFilterNode {
  const filter = context.createBiquadFilter();
  filter.type = LOWPASS;
  filter.frequency.value = hz;
  return filter;
}

/** A bandpass filter at `hz` with quality `q`: the crash hit's noise band and the tyre squeal. */
export function bandpass(context: AudioContext, hz: number, q: number): BiquadFilterNode {
  const filter = context.createBiquadFilter();
  filter.type = "bandpass";
  filter.frequency.value = hz;
  filter.Q.value = q;
  return filter;
}

/**
 * The engine voices: a pool of `slots` voices that follow the priority car and its nearest neighbours (`VoicePool`). Each
 * runs the vendored engine-sound-generator worklet, tuned per vehicle class (its parts posted as the crash left them), and is panned in 3D from the
 * camera's listener. Where there is no AudioWorklet (an insecure page) or it fails to load, each voice is a sawtooth
 * oscillator at the engine's firing frequency instead. Audio only reads the cars.
 */
export class MotorSound {
  /** The player's engine level (load x revs, smoothed, 0..1): the music ducks under it. */
  playerLevel = 0;
  /** Seconds the last parameter tick covered (valid when `update` returned true). */
  tickDt = 0;
  private readonly slots: number;
  private readonly pool: VoicePool;
  /** The listener's place and facing, taken from the camera each frame: the voices' pan and distance gain are worked out from it. */
  private readonly ear = new Ear();
  private readonly distSq = new Float64Array(MAX_CARS);
  private readonly gains = new Float64Array(3);
  private readonly viewGains = new Float64Array(3);
  /** Per slot: the car its voice voices (-1 none), seconds of fade-out left, the class and tone it is tuned to, its last speed along its heading, its smoothed acceleration load, seconds silenced. */
  private readonly voiced: Int32Array;
  private readonly fadeLeftS: Float64Array;
  private readonly classIndex: Int8Array;
  private readonly wanted = new Float32Array(PART.length);
  private readonly prevAlong: Float64Array;
  private readonly accel: Float64Array;
  private readonly silentS: Float64Array;
  /** Per slot: 1 while the fade gain is aimed at full, and 1 once a silenced voice's rpm was cut to 0. */
  private readonly gainOn: Uint8Array;
  private readonly rpmCut: Uint8Array;
  /** Per slot: 1 until its voice has driven a car since its last fade-out (the speed history then restarts, and no dip hides the re-tune). */
  private readonly fresh: Uint8Array;
  /** Per slot: the load the engine law's loudness follows (the pedal's load eased quick-attack, slow-release, `easeLoad`), and seconds a re-tune dip still holds the gain down. */
  private readonly lawLoad: Float64Array;
  private readonly dipS: Float64Array;
  /** Per slot: the perspective its channel gains were last set for (-1 none), the gear it saw last, seconds since its last shift thump and seconds of torque cut left. */
  private readonly viewIndex: Int8Array;
  private readonly gearPrev: Int8Array;
  private readonly sinceShiftS: Float64Array;
  private readonly shiftCutS: Float64Array;
  /** Per slot: its delay line's driver, and the highpass corner and resonance last aimed (NaN: none), so one that did not move is not written again. */
  private readonly delays: DopplerDelay[];
  private readonly highHz: Float64Array;
  private readonly highQ: Float64Array;
  /** The second lowpass corner last posted per slot (Hz; NaN: none yet), so a voice whose corner did not move writes nothing. */
  private readonly lowHz2: Float64Array;
  /** True for the generator worklet (its output follows `naturalDb`), false for the flat oscillator fallback. */
  private worklet = true;
  private voices: Voice[] = [];
  private messages: ToneMessage[] = [];
  /** Oscillator fallback: firing Hz per rpm of each class (cylinders / 120); 0 for the worklet. */
  private hzPerRpm = new Float64Array(VEHICLE_CLASS_IDS.length);
  private context: AudioContext | null = null;
  private ready = false;
  private disposed = false;
  private tickS = 0;
  private levelTarget = 0;

  constructor(slots: number) {
    this.slots = slots;
    this.pool = new VoicePool(slots);
    this.voiced = new Int32Array(slots).fill(-1);
    this.fadeLeftS = new Float64Array(slots);
    this.classIndex = new Int8Array(slots).fill(-1);
    this.prevAlong = new Float64Array(slots);
    this.accel = new Float64Array(slots);
    this.silentS = new Float64Array(slots);
    this.gainOn = new Uint8Array(slots);
    this.rpmCut = new Uint8Array(slots);
    this.fresh = new Uint8Array(slots).fill(1);
    this.lawLoad = new Float64Array(slots);
    this.dipS = new Float64Array(slots);
    this.viewIndex = new Int8Array(slots).fill(-1);
    this.gearPrev = new Int8Array(slots);
    this.sinceShiftS = new Float64Array(slots).fill(SHIFT_GAP_S);
    this.delays = Array.from({ length: slots }, () => new DopplerDelay());
    this.highHz = new Float64Array(slots).fill(Number.NaN);
    this.highQ = new Float64Array(slots).fill(Number.NaN);
    this.lowHz2 = new Float64Array(slots).fill(Number.NaN);
    this.shiftCutS = new Float64Array(slots);
  }

  /** Loads the worklet and builds the voices. `update` does nothing until this resolves. */
  async load(context: AudioContext, listener: THREE.AudioListener): Promise<void> {
    if (this.slots === 0) return;
    let worklet = true;
    try {
      if (!context.audioWorklet) throw new Error("no AudioWorklet (an insecure page has none)");
      await context.audioWorklet.addModule(WORKLET_URL);
    } catch (reason) {
      worklet = false;
      console.warn("motor sound: oscillator fallback", reason);
    }
    if (this.disposed) return;
    this.messages = toneMessages(context.sampleRate);
    this.worklet = worklet;
    for (let c = 0; c < VEHICLE_CLASS_IDS.length; c++) this.hzPerRpm[c] = worklet ? 1 : firingHz(VEHICLE_CLASS_IDS[c]!, 1);
    for (let s = 0; s < this.slots; s++) this.voices.push(this.buildVoice(context, listener, worklet ? this.messages[0]! : null));
    this.context = context;
    this.ready = true;
  }

  /** The per-voice chain; `options` null builds the oscillator fallback. */
  private buildVoice(context: AudioContext, listener: THREE.AudioListener, options: ToneMessage | null): Voice {
    const intake = context.createGain();
    const block = context.createGain();
    const outlet = context.createGain();
    const gain = context.createGain();
    gain.gain.value = 0;
    const filter = lowpass(context, FILTER_OPEN_HZ);
    const filter2 = lowpass(context, FILTER_OPEN_HZ);
    const high = context.createBiquadFilter();
    high.type = HIGHPASS;
    high.frequency.value = HIGHPASS_NEAR_HZ;
    high.Q.value = HIGHPASS_Q_NEAR_DB;
    const delay = context.createDelay(MAX_DOPPLER_DELAY_S);
    const boom = context.createBiquadFilter();
    boom.type = "peaking";
    boom.frequency.value = CABIN_BOOM_HZ;
    boom.Q.value = CABIN_BOOM_Q;
    let port: MessagePort | null = null;
    let node: AudioWorkletNode | null = null;
    let rpm: AudioParam;
    let throttle: AudioParam | null = null;
    let shift: AudioParam | null = null;
    if (options) {
      node = new AudioWorkletNode(context, PROCESSOR_NAME, { numberOfInputs: 0, numberOfOutputs: 3, outputChannelCount: [1, 1, 1], processorOptions: options });
      const param = node.parameters.get("rpm");
      if (!param) throw new Error(`${PROCESSOR_NAME} has no rpm parameter`);
      rpm = param;
      throttle = node.parameters.get("throttle") ?? null;
      shift = node.parameters.get("shift") ?? null;
      port = node.port;
      node.connect(intake, 0);
      node.connect(block, 1);
      node.connect(outlet, 2);
    } else {
      // A saw into the outlet channel; `FALLBACK_LEVEL` lifts its RMS to the worklet's (about 1.1 summed).
      const oscillator = context.createOscillator();
      oscillator.type = FALLBACK_WAVE;
      oscillator.frequency.value = 0;
      const level = context.createGain();
      level.gain.value = FALLBACK_LEVEL;
      oscillator.connect(level);
      level.connect(outlet);
      oscillator.start();
      rpm = oscillator.frequency;
    }
    // The three channels sum into the voice gain (`MOTOR_OUTPUT_GAIN`): the sum is scaled, never clipped.
    intake.connect(gain);
    block.connect(gain);
    outlet.connect(gain);
    gain.connect(filter);
    filter.connect(filter2);
    filter2.connect(high);
    high.connect(boom);
    boom.connect(delay);
    const pan = context.createStereoPanner();
    const distance = context.createGain();
    delay.connect(pan).connect(distance).connect(listener.getInput());
    const parts = new Float32Array(PART.length);
    parts.fill(1, PART.cylinders, PART.misfire);
    parts[PART.muffler] = 1;
    const voice: Voice = { port, rpm, throttle, shift, intake, block, outlet, gain, filter, filter2, high, boom, delay, pan, distance, parts, partsMessage: { parts } };
    const dead = node;
    if (dead) {
      // A processor that threw (an abort, a full heap) fires this on every render quantum: cut it off and stop posting to it.
      dead.onprocessorerror = () => {
        dead.disconnect();
        voice.port = null;
        console.warn("motor sound: a voice's processor failed; the voice is dropped");
      };
    }
    return voice;
  }

  /**
   * One audio frame: ranks the cars by distance from `camera` (the listener rides it; its matrix is current), seats them in
   * the pool, moves the voices, and every `AUDIO_TICK_S` retunes them. `rate` is the presented-time rate (slow-mo pitches the
   * engines down); `parked` holds every voice at rpm 0 (the engine volume is 0); `firstPerson`: the priority car is seen from inside (its hood or driver's view), so it is heard from its cabin. Returns true on a tick frame.
   */
  update(dt: number, cars: readonly DeformableCar[], camera: THREE.Camera, priority: DeformableCar | null, rate: number, parked: boolean, firstPerson = false): boolean {
    const context = this.context;
    if (!this.ready || !context) return false;
    const e = camera.matrixWorld.elements;
    this.ear.set(e);
    const lx = e[12]!;
    const ly = e[13]!;
    const lz = e[14]!;
    const n = Math.min(cars.length, MAX_CARS);
    let priorityIndex = -1;
    for (let i = 0; i < n; i++) {
      const car = cars[i]!;
      const isPriority = car === priority;
      if (isPriority) priorityIndex = i;
      const p = car.group.position;
      const d = (p.x - lx) * (p.x - lx) + (p.y - ly) * (p.y - ly) + (p.z - lz) * (p.z - lz);
      const range = this.pool.slotOf(i) >= 0 ? VOICE_KEEP_DISTANCE : VOICE_MAX_DISTANCE;
      const hearable = car.group.visible && !car.vaporized && (isPriority || (car.deform.drivetrainAlive && d <= range * range));
      this.distSq[i] = hearable ? d : Infinity;
    }
    this.pool.assign(this.distSq, n, priorityIndex, dt);
    const nowAt = context.currentTime;
    for (let s = 0; s < this.slots; s++) {
      const v = this.voiced[s]!;
      if (v < 0 || v >= n) continue;
      const voice = this.voices[s]!;
      const at = cars[v]!.group.position;
      this.ear.hear(at.x, at.y, at.z, REF_DISTANCE, ROLLOFF_FACTOR);
      voice.pan.pan.setValueAtTime(this.ear.pan, nowAt);
      voice.distance.gain.setValueAtTime(this.ear.gain, nowAt);
    }
    this.tickS += dt;
    if (this.tickS < AUDIO_TICK_S) return false;
    const tick = this.tickS;
    this.tickS = 0;
    this.tickDt = tick;
    const now = context.currentTime;
    this.levelTarget = 0;
    for (let s = 0; s < this.slots; s++) {
      if (this.pool.swapped[s]) {
        this.pool.swapped[s] = 0;
        const incoming = this.pool.car[s]!;
        // The new car's jump must read silence for its own delay, no longer: a followed car sits a few metres off.
        if (this.voiced[s]! >= 0) this.fadeOut(s, now, incoming >= 0 && incoming < n ? dopplerDelay(Math.sqrt(this.distSq[incoming]!)) : MAX_DOPPLER_DELAY_S, tick);
      }
      if (this.fadeLeftS[s]! > 0) {
        this.fadeLeftS[s]! -= tick;
        if (this.fadeLeftS[s]! > 0) continue;
        this.retire(s, now);
      }
      const want = this.pool.car[s]!;
      if (this.voiced[s]! < 0 && want >= 0 && want < n) this.voiced[s] = want;
      const v = this.voiced[s]!;
      if (v >= 0 && v < n) this.driveVoice(s, cars[v]!, v === priorityIndex, firstPerson, this.distSq[v]!, tick, rate, parked, now);
    }
    this.playerLevel = approach(this.playerLevel, this.levelTarget, tick, PLAYER_LEVEL_TAU_S);
    return true;
  }

  /** Aims the slot's fade gain at 0 and starts its fade-out clock: the fade, then `delayS` (the incoming car's own delay, `MAX_DOPPLER_DELAY_S` when there is none) of silence in the delay line so the new car's jump reads only silence, and a tick of margin. */
  private fadeOut(slot: number, now: number, delayS: number, tick: number): void {
    this.voices[slot]!.gain.gain.setTargetAtTime(0, now, SWAP_FADE_S / 4);
    this.gainOn[slot] = 0;
    this.fadeLeftS[slot] = SWAP_FADE_S + delayS + tick;
  }

  /** The fade-out is over: the voice is silent and free; it takes whichever car the pool holds in the slot next. It keeps its tuning, so a car of the same class and damage tone posts nothing. */
  private retire(slot: number, now: number): void {
    this.voiced[slot] = -1;
    this.fresh[slot] = 1;
    // The fade and the hold after it (as long as the longest delay) left its delay line only silence: the next car's delay jumps to its distance and reads that.
    this.delays[slot]!.restart();
    this.voices[slot]!.rpm.setValueAtTime(0, now);
    this.rpmCut[slot] = 1;
  }

  /**
   * Drives one voice from its car at a tick: the class's tuning and channel levels (a re-tune happens under a fade or a dip), the engine's parts
   * as the crash left them, rpm from the gauge's revs lifted by the load. A dead or parked engine winds down to silence.
   */
  private driveVoice(slot: number, car: DeformableCar, isPriority: boolean, firstPerson: boolean, distSq: number, tick: number, rate: number, parked: boolean, now: number): void {
    const voice = this.voices[slot]!;
    if (!car.deform.drivetrainAlive || parked) {
      this.windDown(slot, voice, tick, now);
      return;
    }
    this.silentS[slot] = 0;
    this.rpmCut[slot] = 0;
    const cls = carClass(car);
    const classIndex = VEHICLE_CLASS_IDS.indexOf(cls);
    const fresh = this.fresh[slot] === 1;
    if (fresh) {
      this.fresh[slot] = 0;
      this.prevAlong[slot] = car.velocity.x * car.fwdFlat.x + car.velocity.z * car.fwdFlat.z;
      this.accel[slot] = 0;
    }

    const along = car.velocity.x * car.fwdFlat.x + car.velocity.z * car.fwdFlat.z;
    const accel = approach(this.accel[slot]!, accelLoad(along, this.prevAlong[slot]!, tick), tick, ACCEL_TAU_S);
    this.accel[slot] = accel;
    this.prevAlong[slot] = along;
    // On the grid the sim holds the pedals at the brakes: the voice loads with the pedal the driver holds (`gridRev`).
    const load = motorLoad(car.drive.throttle || car.gridRev, car.drive.boostK, accel);
    this.trackGear(slot, voice, car, load, fresh, tick, now);
    const pedal = this.shiftCutS[slot]! > 0 ? load * SHIFT_CUT_SHARE : load;
    const rev = motorRev(carRpm(car), load);
    // The engine law's loudness follows the eased load (quick attack, slower release): `level` is the voice gain it asks for.
    this.lawLoad[slot] = fresh ? pedal : easeLoad(this.lawLoad[slot]!, pedal, tick);
    const level = MOTOR_OUTPUT_GAIN * engineLawGain(cls, rev, this.lawLoad[slot]!, this.worklet);
    if (this.dipS[slot]! > 0) this.dipS[slot]! -= tick;
    if (classIndex !== this.classIndex[slot]) {
      this.classIndex[slot] = classIndex;
      this.viewIndex[slot] = -1;
      // A live voice re-tunes under a dip, a fresh one (silent after a fade) needs none: the swap clicks, the dip hides it.
      if (!fresh) this.dip(voice, level, slot, now);
      voice.port?.postMessage(this.messages[classIndex]);
    }
    this.driveParts(voice, car, cylinderCount(cls));
    this.driveView(slot, voice, cls, isPriority, firstPerson, distSq, now);
    // A cut (a camera cut, a respawn, a car newly followed) set the delay at once: the gain dips over the jump, as a re-tune's does.
    if (this.driveAir(slot, voice, !isPriority, distSq, tick, now) && this.gainOn[slot]) this.dip(voice, level, slot, now);
    if (!this.gainOn[slot]) {
      voice.gain.gain.setTargetAtTime(level, now, PARAM_TAU_S);
      this.gainOn[slot] = 1;
    } else if (this.dipS[slot]! <= 0) {
      voice.gain.gain.setTargetAtTime(level, now, PARAM_TAU_S);
    }
    const rpm = motorRpm(cls, rev, rate);
    voice.rpm.setTargetAtTime(rpm * this.hzPerRpm[classIndex]!, now, this.shiftCutS[slot]! > 0 ? SHIFT_RPM_TAU_S : PARAM_TAU_S);
    voice.throttle?.setTargetAtTime(pedal, now, PARAM_TAU_S);
    if (isPriority) this.levelTarget = load * rev;
  }

  /** Posts the car's engine parts to the voice when any moved by `PARTS_RESEND`: a crash changes them for good, so they rarely change. */
  private driveParts(voice: Voice, car: DeformableCar, cylinders: number): void {
    partsOf(car, cylinders, this.wanted);
    let moved = 0;
    for (let p = 0; p < PART.length; p++) moved = Math.max(moved, Math.abs(this.wanted[p]! - voice.parts[p]!));
    if (moved < PARTS_RESEND) return;
    voice.parts.set(this.wanted);
    voice.port?.postMessage(voice.partsMessage);
  }

  /** A dead or parked engine winds down to silence; its next drive starts fresh, so a respawn's jump of gear is no shift. */
  private windDown(slot: number, voice: Voice, tick: number, now: number): void {
    this.silentS[slot]! += tick;
    this.fresh[slot] = 1;
    if (this.gainOn[slot]) {
      voice.gain.gain.setTargetAtTime(0, now, DIE_TAU_S);
      this.gainOn[slot] = 0;
    }
    if (this.silentS[slot]! < DIE_DOWN_S) {
      voice.rpm.setTargetAtTime(0, now, DIE_TAU_S);
    } else if (!this.rpmCut[slot]) {
      voice.rpm.setValueAtTime(0, now);
      this.rpmCut[slot] = 1;
    }
  }

  /** The drivetrain's gear changes: an upshift cuts the torque for `SHIFT_CUT_S` (the revs fall slowly meanwhile) and thumps as it re-engages; a downshift only thumps. */
  private trackGear(slot: number, voice: Voice, car: DeformableCar, load: number, fresh: boolean, tick: number, now: number): void {
    const gear = carGear(car);
    this.sinceShiftS[slot]! += tick;
    if (this.shiftCutS[slot]! > 0) this.shiftCutS[slot]! -= tick;
    const previous = this.gearPrev[slot]!;
    this.gearPrev[slot] = gear;
    const kind = fresh ? 0 : shiftKind(previous, gear, this.sinceShiftS[slot]!);
    if (kind === 0) return;
    this.sinceShiftS[slot] = 0;
    const up = kind > 0;
    if (up) this.shiftCutS[slot] = SHIFT_CUT_S;
    const strike = now + (up ? SHIFT_CUT_S * SHIFT_THUMP_AT : 0);
    voice.shift?.setValueAtTime(shiftStrength(load, up), strike);
    voice.shift?.setValueAtTime(0, strike + SHIFT_PULSE_S);
  }

  /** The air between car and ear: the highpass follows the distance, and so does the delay (distance over the speed of sound, a cut set at once), whose slope is the Doppler shift. The followed car keeps its lows (it rides the camera) and is delayed by its real distance from it. True when the delay was cut (set at once). */
  private driveAir(slot: number, voice: Voice, other: boolean, distSq: number, tick: number, now: number): boolean {
    if (distSq === Infinity) return false;
    const distance = Math.sqrt(distSq);
    const heard = other ? distance : 0;
    const hz = distanceHighpass(heard);
    if (hz !== this.highHz[slot]) {
      this.highHz[slot] = hz;
      voice.high.frequency.setTargetAtTime(hz, now, PARAM_TAU_S);
    }
    const q = distanceHighpassQ(heard);
    if (q !== this.highQ[slot]) {
      this.highQ[slot] = q;
      voice.high.Q.setTargetAtTime(q, now, PARAM_TAU_S);
    }
    return this.delays[slot]!.step(voice.delay.delayTime, distance, tick, now);
  }

  /** The ear the voice is heard from: the followed car from inside or behind, any other car at its distance. Gains and the cabin boom move on a change; the lowpass follows every tick. */
  private driveView(slot: number, voice: Voice, cls: VehicleClassId, isPriority: boolean, firstPerson: boolean, distSq: number, now: number): void {
    const view = perspectiveFor(isPriority, firstPerson);
    const name = PERSPECTIVE_NAMES[view]!;
    const mix = PERSPECTIVES[name];
    if (view !== this.viewIndex[slot]) {
      this.viewIndex[slot] = view;
      channelGains(this.gains, cls);
      perspectiveGains(this.viewGains, this.gains, name);
      voice.intake.gain.setTargetAtTime(this.viewGains[0]!, now, VIEW_TAU_S);
      voice.block.gain.setTargetAtTime(this.viewGains[1]!, now, VIEW_TAU_S);
      voice.outlet.gain.setTargetAtTime(this.viewGains[2]!, now, VIEW_TAU_S);
      voice.boom.gain.setTargetAtTime(mix.boomDb, now, VIEW_TAU_S);
    }
    const air = name === "other" ? distanceCutoff(Math.sqrt(distSq)) : mix.openHz;
    voice.filter.frequency.setTargetAtTime(air, now, PARAM_TAU_S);
    // Only a car at the edge of hearing gets the second stage: the followed car and cars inside 50 m keep one lowpass. Posted only when it moves.
    const air2 = name === "other" ? farCutoff(Math.sqrt(distSq)) : FILTER_OPEN_HZ;
    if (air2 !== this.lowHz2[slot]) {
      this.lowHz2[slot] = air2;
      voice.filter2.frequency.setTargetAtTime(air2, now, PARAM_TAU_S);
    }
  }

  /** Dips the voice gain to `RETUNE_DIP_SHARE` of `level` for `RETUNE_DIP_S`, then lets it back; the per-tick level waits out the dip (`dipS`). */
  private dip(voice: Voice, level: number, slot: number, now: number): void {
    voice.gain.gain.setValueAtTime(RETUNE_DIP_SHARE * level, now);
    voice.gain.gain.setTargetAtTime(level, now + RETUNE_DIP_S, RETUNE_RECOVER_TAU_S);
    this.dipS[slot] = RETUNE_DIP_S;
  }

  /** A scene reset: every slot fades out and frees. */
  releaseVoices(): void {
    this.pool.release();
  }

  dispose(): void {
    this.disposed = true;
    this.ready = false;
    this.context = null;
    this.voices = [];
  }
}
