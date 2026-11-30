import * as THREE from "three";
import { hypot2, hypot3 } from "../kernel/physics-core.js";
import type { DeformableCar } from "../vehicle/car.ts";
import { SURFACE_IDS, SURFACES } from "../world/catalog.ts";
import { markInk, ROAD, roadHz, roadLevel, SCRUB, scrubWheel, slowRate, squealHz, squealLevel, thudGain, TYRE } from "./audio-mix.ts";
import type { SkidMarks } from "./engine-marks.ts";
import { distanceGain } from "./hit-synth.ts";
import { LandingWatch } from "./landing.ts";
import { DopplerDelay, dopplerDelay, MAX_DOPPLER_DELAY_S } from "./motor-layers.ts";
import { bandpass, DISTANCE_MODEL, lowpass, MISFIRE_DIP_S, MISFIRE_DIP_SHARE, MISFIRE_RECOVER_TAU_S, PANNING_MODEL, REF_DISTANCE, ROLLOFF_FACTOR, VOICE_MAX_DISTANCE } from "./motor-sound.ts";

/** The voices follow the cars at this rate (s), like the engine voices'. */
const TICK_S = 1 / 30;
/** Time constant (s) of the pitch and band centres following. */
const HZ_TAU_S = 0.05;
/** The tyres sit this far (m) behind a car's origin and below it when it is seen from outside: the rear axle, at the road. */
const REAR_M = 1.3;
const DROP_M = 0.3;
/** The shared noise buffer's length (s). */
const BUFFER_S = 2;
/** Tyre voices: the focus car's, always, and the loudest others' (a car shoved sideways lays marks and squeals as the player's does). */
const VOICES = 3;
/** A voice that is to take another car fades its own out for this long (s), then holds its line's input silent for the new car's own delay (no car: the longest), so the new car's delay jumps to its distance and reads only silence. */
const HANDOVER_FADE_S = 0.1;
/** The longest a handover holds a voice (s); a voice that is handing over has counted `handoverS` down from it. */
const HANDOVER_S = HANDOVER_FADE_S + MAX_DOPPLER_DELAY_S;
/** A car whose tyres score under this (level times the distance's gain) is not given a voice. */
const SCORE_MIN = 0.02;
/** A car that is not held takes a voice from the car that holds it when it scores this many times as much. */
const STEAL_RATIO = 2;
/** How much a scrub and a road roar count against a squeal when cars compete for a voice. */
const SCRUB_WEIGHT = 0.5;
const ROAD_WEIGHT = 0.3;
/** Per surface index (`SURFACE_IDS`, what `SkidMarks.wheels.surface` carries): 1 where rubber squeals (a sealed surface), and the scrub's band (Hz), level and rolling share on loose ground. */
const SEALED = SURFACE_IDS.map((id) => (SURFACES[id].paved ? 1 : 0));
const LOOSE_HZ = SURFACE_IDS.map((id) => SCRUB.hz[id] ?? 0);
const LOOSE_LEVEL = SURFACE_IDS.map((id) => SCRUB.level[id] ?? 0);
const LOOSE_ROLL = SURFACE_IDS.map((id) => SCRUB.roll[id] ?? 0);

/** One car's tyre levels (0..1 each) as its four wheels read them, and the band centres they ask for. */
type CarLevels = { squeal: Float64Array; scrub: Float64Array; scrubHz: Float64Array; road: Float64Array; roadSpeed: Float64Array; score: Float64Array; away: Float64Array };

/** One tyre voice: a squeal, a scrub and a road roar on one positional source, so each car's tyres sit at that car. */
class TyreVoice {
  car = -1;
  /** The car this voice fades out to take (-1: none), so no other voice takes it in the same handover. */
  next = -1;
  handoverS = 0;
  readonly mix: GainNode;
  /** Delays the mix by the car's distance over the speed of sound (`delayTo`), into the panner. */
  readonly delay: DelayNode;
  private readonly line = new DopplerDelay();
  /** The car the delay was last aimed for (-1: none): a new car starts the line over. */
  private delayCar = -1;
  readonly positional: THREE.PositionalAudio;
  readonly squeal: GainNode;
  readonly band: BiquadFilterNode;
  readonly scrub: GainNode;
  readonly scrubBand: BiquadFilterNode;
  readonly road: GainNode;
  readonly roadBand: BiquadFilterNode;
  /** The noise loops, their own rates, and the squeal's wobble: in slow time each is scaled by the rate (`set`). */
  private readonly loops: AudioBufferSourceNode[] = [];
  private readonly loopRates: number[] = [];
  private wobble: OscillatorNode | null = null;
  private rate = 1;

  constructor(context: AudioContext, bus: AudioNode, listener: THREE.AudioListener, noise: AudioBuffer, index: number) {
    this.mix = context.createGain();
    this.delay = context.createDelay(MAX_DOPPLER_DELAY_S);
    this.mix.connect(this.delay);
    this.positional = new THREE.PositionalAudio(listener);
    this.positional.setDistanceModel(DISTANCE_MODEL);
    this.positional.setRefDistance(REF_DISTANCE);
    this.positional.setRolloffFactor(ROLLOFF_FACTOR);
    this.positional.setMaxDistance(VOICE_MAX_DISTANCE);
    this.positional.panner.panningModel = PANNING_MODEL;
    this.positional.setNodeSource(this.delay);
    // The panner's output goes to `bus`, not the listener's own gain: the bus carries the slider.
    this.positional.gain.disconnect();
    this.positional.gain.connect(bus);
    // Each source reads the shared noise from its own place in the loop (and each voice from its own), so they are not one hiss.
    const loop = (part: number, rate = 1): AudioBufferSourceNode => this.noiseSource(context, noise, (((index * 4 + part) * BUFFER_S) / (VOICES * 4)) % BUFFER_S, rate);
    [this.squeal, this.band] = this.squealChain(context, loop(0));
    [this.scrub, this.scrubBand] = this.scrubChain(context, loop(1), loop(1, (2 * SCRUB.grainHz) / context.sampleRate));
    [this.road, this.roadBand] = this.noiseChain(context, loop(2), ROAD.hzLow, ROAD.q);
  }

  private noiseSource(context: AudioContext, noise: AudioBuffer, offsetS: number, rate: number): AudioBufferSourceNode {
    const source = context.createBufferSource();
    source.buffer = noise;
    source.loop = true;
    source.playbackRate.value = rate;
    source.start(0, offsetS);
    this.loops.push(source);
    this.loopRates.push(rate);
    return source;
  }

  /** `source` through a bandpass and a gain of 0 into the mix. */
  private noiseChain(context: AudioContext, source: AudioBufferSourceNode, hz: number, q: number): [GainNode, BiquadFilterNode] {
    const band = bandpass(context, hz, q);
    const gain = context.createGain();
    gain.gain.value = 0;
    source.connect(band).connect(gain).connect(this.mix);
    return [gain, band];
  }

  /** The squeal: a narrow band wobbled by a slow oscillator (a tone that wavers, not a hiss). */
  private squealChain(context: AudioContext, source: AudioBufferSourceNode): [GainNode, BiquadFilterNode] {
    const [gain, band] = this.noiseChain(context, source, TYRE.hzSlide, TYRE.bandQ);
    const lfo = context.createOscillator();
    lfo.frequency.value = TYRE.wobbleHz;
    this.wobble = lfo;
    const depth = context.createGain();
    depth.gain.value = TYRE.wobbleCents;
    lfo.connect(depth).connect(band.detune);
    lfo.start();
    return [gain, band];
  }

  /** The scrub: a wide band whose level is fluttered by `slow`, the same noise played very slowly (grains, not a hiss). */
  private scrubChain(context: AudioContext, source: AudioBufferSourceNode, slow: AudioBufferSourceNode): [GainNode, BiquadFilterNode] {
    const [gain, band] = this.noiseChain(context, source, SCRUB.hz.gravel!, SCRUB.q);
    const flutter = context.createGain();
    band.disconnect();
    band.connect(flutter).connect(gain);
    const flutterDepth = context.createGain();
    flutterDepth.gain.value = SCRUB.grain;
    slow.connect(flutterDepth).connect(flutter.gain);
    return [gain, band];
  }

  /** The Doppler delay for car `car` at `distance` m (`DopplerDelay`): its slope is the distance's change, so a car passing by is heard shifted up and then down. A new car jumps the line to its delay; a cut (a camera cut, a respawn) sets it at once under a dip of the mix's gain. */
  delayTo(car: number, distance: number, tick: number, now: number): void {
    if (car !== this.delayCar) {
      this.delayCar = car;
      this.line.restart();
    }
    if (!this.line.step(this.delay.delayTime, distance, tick, now)) return;
    this.mix.gain.setValueAtTime(MISFIRE_DIP_SHARE, now);
    this.mix.gain.setTargetAtTime(1, now + MISFIRE_DIP_S, MISFIRE_RECOVER_TAU_S);
  }

  /** The voice holds no car and is silent: its next car starts its delay over. */
  forgetCar(): void {
    this.delayCar = -1;
  }

  /** Aims the voice's levels (0..1 each) and band centres at `now`, every pitch scaled by the slow-time `rate` (`slowRate`). */
  set(now: number, squeal: number, squealHzNow: number, scrub: number, scrubHz: number, road: number, roadHzNow: number, rate: number): void {
    this.squeal.gain.setTargetAtTime(squeal * TYRE.squealGain, now, TYRE.fadeTau);
    this.band.frequency.setTargetAtTime(squealHzNow * rate, now, HZ_TAU_S);
    this.scrub.gain.setTargetAtTime(scrub * SCRUB.gain, now, TYRE.fadeTau);
    if (scrubHz > 0) this.scrubBand.frequency.setTargetAtTime(scrubHz * rate, now, HZ_TAU_S);
    this.road.gain.setTargetAtTime(road * ROAD.gain, now, TYRE.fadeTau);
    this.roadBand.frequency.setTargetAtTime(roadHzNow * rate, now, HZ_TAU_S);
    if (rate === this.rate) return;
    this.rate = rate;
    for (let at = 0; at < this.loops.length; at++) this.loops[at]!.playbackRate.setTargetAtTime(this.loopRates[at]! * rate, now, HZ_TAU_S);
    this.wobble?.frequency.setTargetAtTime(TYRE.wobbleHz * rate, now, HZ_TAU_S);
  }
}

/**
 * The tyre voices (`TYRE`, `SCRUB`, `ROAD` in `audio-mix.ts`), driven by what the skid marks, smoke and spatter read for every car (`SkidMarks.wheels`, car x 4 + wheel): a squeal
 * where a sealed-surface wheel lays a mark (the player's handbrake turn, or a stopped car shoved sideways: its rear wheels slip), a rough scrub where a loose-surface wheel throws
 * spatter (slipping or just rolling), a road roar from wheels rolling on sealed ground, and a thud on each of the focus car's landings
 * (`LandingWatch`, the camera's own landing). `VOICES` voices: the focus car's always, the others to the loudest cars after distance, a voice fading out `HANDOVER_S` before it
 * takes another car. Each is one positional source on `listener` (the engine voices' panner and distance model, so no second attenuation): around the listener in a first-person
 * view, else at its car's rear axle at the road. Audio only reads the cars.
 */
export class TyreSound {
  private readonly context: AudioContext;
  private readonly noise: AudioBuffer;
  private readonly voices: TyreVoice[] = [];
  private readonly levels: CarLevels;
  /** Each wheel slot's slip at the previous tick: a slip counts only when the tick before had it too. */
  private readonly lastSlip: Float32Array;
  private readonly watch = new LandingWatch();
  private car: DeformableCar | null = null;
  private tickS = 0;
  /** The slow-time rate (`slowRate`) every tyre pitch is scaled by. */
  private rate = 1;

  constructor(context: AudioContext, bus: AudioNode, listener: THREE.AudioListener, maxCars: number) {
    this.context = context;
    this.noise = context.createBuffer(1, Math.round(context.sampleRate * BUFFER_S), context.sampleRate);
    const data = this.noise.getChannelData(0);
    for (let i = 0; i < data.length; i++) data[i] = Math.random() * 2 - 1;
    for (let v = 0; v < VOICES; v++) this.voices.push(new TyreVoice(context, bus, listener, this.noise, v));
    this.lastSlip = new Float32Array(maxCars * 4);
    this.levels = {
      squeal: new Float64Array(maxCars),
      scrub: new Float64Array(maxCars),
      scrubHz: new Float64Array(maxCars),
      road: new Float64Array(maxCars),
      roadSpeed: new Float64Array(maxCars),
      score: new Float64Array(maxCars),
      away: new Float64Array(maxCars),
    };
  }

  /**
   * One frame: the voices move to their cars (round `camera`, the listener, for the focus car when `firstPerson`); a landing of the focus car `priority` thuds at once; every `TICK_S`
   * each car's tyre levels are read from `wheels` (`read` false: the wheel state is not these cars', all fade out), the voices are handed to cars, and each voice is aimed. `rate` is the
   * presented-time rate: in slow time the voices play slower and lower.
   */
  frame(dt: number, cars: readonly DeformableCar[], priority: DeformableCar | null, firstPerson: boolean, camera: THREE.Camera, wheels: SkidMarks["wheels"], read: boolean, rate = 1): void {
    this.rate = slowRate(rate);
    if (priority !== this.car) {
      this.car = priority;
      this.watch.reset();
    }
    if (priority) {
      const fall = this.watch.step(priority, dt);
      if (fall > 0) this.thud(thudGain(fall));
    }
    for (let v = 0; v < VOICES; v++) {
      const voice = this.voices[v]!;
      if (voice.car >= 0 && voice.car < cars.length) this.place(voice, cars[voice.car]!, firstPerson && cars[voice.car] === priority, camera);
    }
    this.tickS += dt;
    if (this.tickS < TICK_S) return;
    const tick = this.tickS;
    this.tickS = 0;
    const eye = camera.matrixWorld.elements;
    const n = read ? Math.min(cars.length, this.levels.score.length, wheels.slip.length >> 2) : 0;
    for (let c = 0; c < n; c++) this.measure(c, cars[c]!, wheels, cars[c] === priority, eye[12]!, eye[13]!, eye[14]!);
    this.assign(n, priority === null ? -1 : cars.indexOf(priority), tick);
    const now = this.context.currentTime;
    for (let v = 0; v < VOICES; v++) {
      const voice = this.voices[v]!;
      // A voice that just took a car is placed at it before it is aimed: its delay jumps to the distance it reads from its place.
      if (voice.car >= 0 && voice.car < cars.length) this.place(voice, cars[voice.car]!, firstPerson && cars[voice.car] === priority, camera);
      this.aim(voice, cars, n, tick, now, eye);
    }
  }

  /** Car `c`'s levels from its four wheel slots, and the score it competes for a voice with: its tyres' loudness times the distance's gain, 0 beyond the engines' range (the focus car is exempt). */
  private measure(c: number, car: DeformableCar, wheels: SkidMarks["wheels"], focus: boolean, ex: number, ey: number, ez: number): void {
    const l = this.levels;
    let inks = 0;
    let scrub = 0;
    let scrubHz = 0;
    let down = 0;
    let sealed = 0;
    // A rolling wheel's speed is its car's: the marks' wheel speeds are position differences over the sim step, which a frame that ran no or several slices distorts.
    const speed = hypot2(car.velocity.x, car.velocity.z);
    for (let wheel = 0; wheel < 4; wheel++) {
      const s = c * 4 + wheel;
      // A slip over a single tick is the wheel position's jitter between frames that ran unequal slices, not a slide.
      const slip = Math.min(wheels.slip[s]!, this.lastSlip[s]!);
      this.lastSlip[s] = wheels.slip[s]!;
      const surface = wheels.surface[s]!;
      if (surface === 255) continue;
      down++;
      if (SEALED[surface] === 1) {
        inks += markInk(slip);
        sealed++;
      } else {
        const level = scrubWheel(slip, speed, LOOSE_LEVEL[surface]!, LOOSE_ROLL[surface]!);
        scrub += level;
        scrubHz += LOOSE_HZ[surface]! * level;
      }
    }
    l.squeal[c] = squealLevel(inks);
    l.scrub[c] = down > 0 ? scrub / down : 0;
    l.scrubHz[c] = scrub > 0 ? scrubHz / scrub : 0;
    l.road[c] = roadLevel(speed, down > 0, down > 0 ? sealed / down : 0);
    l.roadSpeed[c] = speed;
    const p = car.group.position;
    const away = Math.sqrt((p.x - ex) * (p.x - ex) + (p.y - ey) * (p.y - ey) + (p.z - ez) * (p.z - ez));
    l.away[c] = away;
    const loudness = l.squeal[c]! + SCRUB_WEIGHT * l.scrub[c]! + ROAD_WEIGHT * l.road[c]!;
    l.score[c] = focus ? 1 : away > VOICE_MAX_DISTANCE ? 0 : loudness * distanceGain(away);
  }

  /** Hands voice 0 to the focus car (`focus`, its index among the cars; -1: none) and the others to the highest scoring other cars, each only after its voice has faded out `HANDOVER_FADE_S` and held silent for the new car's own delay. */
  private assign(n: number, focus: number, tick: number): void {
    const l = this.levels;
    for (let v = 0; v < VOICES; v++) {
      const voice = this.voices[v]!;
      let want = -1;
      if (v === 0) want = focus < n ? focus : -1;
      else {
        // The car it has stays while it scores, unless an unheld car scores `STEAL_RATIO` times as much.
        const held = voice.car >= 0 && voice.car < n && voice.car !== focus ? l.score[voice.car]! : 0;
        let best = Math.max(SCORE_MIN, held * STEAL_RATIO);
        want = held >= SCORE_MIN ? voice.car : -1;
        for (let c = 0; c < n; c++) {
          if (c === focus || l.score[c]! <= best || this.holds(c, v)) continue;
          best = l.score[c]!;
          want = c;
        }
      }
      if (want === voice.car || voice.car < 0) {
        voice.car = want;
        voice.next = -1;
        voice.handoverS = HANDOVER_S;
      } else {
        voice.next = want;
        voice.handoverS -= tick;
        // The line need only stay silent for the new car's own delay (a followed car sits metres off), not the longest one: the fade, that delay, and up to a tick.
        if (HANDOVER_S - voice.handoverS >= HANDOVER_FADE_S + (want >= 0 ? dopplerDelay(l.away[want]!) : MAX_DOPPLER_DELAY_S)) {
          voice.car = want;
          voice.next = -1;
        }
      }
    }
  }

  /** Whether a voice other than `self` holds car `c` or is fading out to take it. */
  private holds(c: number, self: number): boolean {
    for (let v = 0; v < VOICES; v++) if (v !== self && (this.voices[v]!.car === c || this.voices[v]!.next === c)) return true;
    return false;
  }

  /** Aims `voice` at the levels of the car it holds; a voice with no car, or one about to hand over, fades out. The focus voice rides the camera and is delayed by its real distance from it. */
  private aim(voice: TyreVoice, cars: readonly DeformableCar[], n: number, tick: number, now: number, eye: ArrayLike<number>): void {
    const c = voice.car;
    const l = this.levels;
    if (c < 0 || c >= n || voice.handoverS < HANDOVER_S) {
      voice.set(now, 0, TYRE.hzSlide, 0, 0, 0, ROAD.hzLow, this.rate);
      // Fading out to hand over, the delay stays where it is (moving it would cut the sound still heard); it moves once the new car is taken.
      if (c < 0 || c >= n) voice.forgetCar();
      return;
    }
    const d = cars[c]!.drive;
    voice.set(now, l.squeal[c]!, squealHz(d.slide, d.lock, d.spin), l.scrub[c]!, l.scrubHz[c]!, l.road[c]!, roadHz(l.roadSpeed[c]!), this.rate);
    const at = voice.positional.position;
    voice.delayTo(c, hypot3(at.x - eye[12]!, at.y - eye[13]!, at.z - eye[14]!), tick, now);
  }

  /** The voice's place: on the listener when its car is the one seen from its cabin, else at the car's rear axle at the road. */
  private place(voice: TyreVoice, car: DeformableCar, inCabin: boolean, camera: THREE.Camera): void {
    const at = voice.positional.position;
    if (inCabin) {
      const e = camera.matrixWorld.elements;
      at.set(e[12]!, e[13]!, e[14]!);
    } else {
      const p = car.group.position;
      at.set(p.x - car.fwdFlat.x * REAR_M, p.y - DROP_M, p.z - car.fwdFlat.z * REAR_M);
    }
    voice.positional.updateMatrixWorld(true);
  }

  /** A low sine sweeping down under a short dark noise burst (a few nodes per landing; landings are rare), at the focus voice's source. */
  private thud(gain: number): void {
    const context = this.context;
    const bus = this.voices[0]!.mix;
    const t = context.currentTime;
    const body = context.createOscillator();
    const bodyGain = context.createGain();
    const bodyS = TYRE.thudS / this.rate;
    body.frequency.setValueAtTime(TYRE.thudStartHz * this.rate, t);
    body.frequency.exponentialRampToValueAtTime(TYRE.thudEndHz * this.rate, t + bodyS);
    bodyGain.gain.setValueAtTime(gain, t);
    bodyGain.gain.exponentialRampToValueAtTime(0.001, t + bodyS);
    body.connect(bodyGain).connect(bus);
    body.start(t);
    body.stop(t + bodyS);

    const burst = context.createBufferSource();
    burst.buffer = this.noise;
    const dark = lowpass(context, TYRE.noiseHz * this.rate);
    const burstGain = context.createGain();
    const burstS = TYRE.noiseS / this.rate;
    burstGain.gain.setValueAtTime(gain * TYRE.noiseShare, t);
    burstGain.gain.exponentialRampToValueAtTime(0.001, t + burstS);
    burst.connect(dark).connect(burstGain).connect(bus);
    burst.playbackRate.value = this.rate;
    burst.start(t, Math.random() * (BUFFER_S - TYRE.noiseS));
    burst.stop(t + burstS);
  }
}
