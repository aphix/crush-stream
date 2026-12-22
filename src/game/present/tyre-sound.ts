import * as THREE from "three";
import { hypot2, hypot3 } from "../kernel/physics-core.js";
import type { DeformableCar } from "../vehicle/car.ts";
import { SURFACE_IDS, SURFACES } from "../world/catalog.ts";
import { markInk, ROAD, roadHz, roadLevel, SCRUB, scrubWheel, slowRate, squealHz, squealLevel, thudGain, TYRE } from "./audio-mix.ts";
import type { SkidMarks } from "./engine-marks.ts";
import { distanceGain } from "./hit-synth.ts";
import { LandingWatch } from "./landing.ts";
import { DopplerDelay, dopplerDelay, MAX_DOPPLER_DELAY_S } from "./motor-layers.ts";
import { bandpass, lowpass, REF_DISTANCE, RETUNE_DIP_S, RETUNE_DIP_SHARE, RETUNE_RECOVER_TAU_S, ROLLOFF_FACTOR, VOICE_MAX_DISTANCE } from "./motor-sound.ts";
import { Ear } from "./spatial-pan.ts";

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
/** A voice asked for nothing this long (s) leaves the graph: its levels (`TYRE.fadeTau`, down 100 dB by twelve of them) have faded and its delay line has drained, so cutting it changes nothing heard. */
const IDLE_CUT_S = 12 * TYRE.fadeTau + MAX_DOPPLER_DELAY_S;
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

/** One tyre voice: a squeal, a scrub and a road roar heard from one place, so each car's tyres sit at that car. */
class TyreVoice {
  car = -1;
  /** The car this voice fades out to take (-1: none), so no other voice takes it in the same handover. */
  next = -1;
  handoverS = 0;
  readonly mix: GainNode;
  /** Delays the mix by the car's distance over the speed of sound (`delayTo`), into the pan. */
  readonly delay: DelayNode;
  private readonly line = new DopplerDelay();
  /** The car the delay was last aimed for (-1: none): a new car starts the line over. */
  private delayCar = -1;
  /** Where the voice sounds from; `place` moves it. Its pan and distance gain are written from it (`Ear`). */
  readonly position = new THREE.Vector3();
  readonly pan: StereoPannerNode;
  readonly distance: GainNode;
  /** Seconds the voice has been asked for nothing (negative: held in the graph for that long yet), and whether its mix still feeds the delay. */
  private silentS = 0;
  private joined = true;
  /** The voice came back into the graph and has not been aimed since: its next `set` jumps its pitches. */
  private rejoined = false;
  readonly squeal: GainNode;
  readonly band: BiquadFilterNode;
  readonly scrub: GainNode;
  readonly scrubBand: BiquadFilterNode;
  /** Rounds the grain noise's corners before it flutters the scrub's level. */
  readonly grainSmooth: BiquadFilterNode;
  readonly road: GainNode;
  readonly roadBand: BiquadFilterNode;
  /** The noise loops, their own rates, and the squeal's wobble: in slow time each is scaled by the rate (`set`). */
  private readonly loops: AudioBufferSourceNode[] = [];
  private readonly loopRates: number[] = [];
  private wobble: OscillatorNode | null = null;
  private rate = 1;

  constructor(context: AudioContext, bus: AudioNode, noise: AudioBuffer, index: number) {
    this.mix = context.createGain();
    this.delay = context.createDelay(MAX_DOPPLER_DELAY_S);
    this.mix.connect(this.delay);
    this.pan = context.createStereoPanner();
    this.distance = context.createGain();
    // The distance gain goes to `bus`, not the listener's own gain: the bus carries the slider.
    this.delay.connect(this.pan).connect(this.distance).connect(bus);
    // Each source reads the shared noise from its own place in the loop (and each voice from its own), so they are not one hiss.
    const loop = (part: number, rate = 1): AudioBufferSourceNode => this.noiseSource(context, noise, (((index * 4 + part) * BUFFER_S) / (VOICES * 4)) % BUFFER_S, rate);
    [this.squeal, this.band] = this.squealChain(context, loop(0));
    [this.scrub, this.scrubBand, this.grainSmooth] = this.scrubChain(context, loop(1), loop(1, (2 * SCRUB.grainHz) / context.sampleRate));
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

  /** The scrub: a wide band whose level is fluttered by `slow`, the same noise played very slowly and lowpassed (grains, not a hiss, and never a gap: its level stays within `1 +- SCRUB.grain` of itself). */
  private scrubChain(context: AudioContext, source: AudioBufferSourceNode, slow: AudioBufferSourceNode): [GainNode, BiquadFilterNode, BiquadFilterNode] {
    const [gain, band] = this.noiseChain(context, source, SCRUB.hz.gravel!, SCRUB.q);
    const flutter = context.createGain();
    band.disconnect();
    band.connect(flutter).connect(gain);
    const flutterDepth = context.createGain();
    flutterDepth.gain.value = SCRUB.grain;
    const smooth = lowpass(context, SCRUB.grainSmoothHz);
    slow.connect(smooth).connect(flutterDepth).connect(flutter.gain);
    return [gain, band, smooth];
  }

  /** The Doppler delay for car `car` at `distance` m (`DopplerDelay`): its slope is the distance's change, so a car passing by is heard shifted up and then down. A new car jumps the line to its delay; a cut (a camera cut, a respawn) sets it at once under a dip of the mix's gain. */
  delayTo(car: number, distance: number, tick: number, now: number): void {
    if (!this.joined) return;
    if (car !== this.delayCar) {
      this.delayCar = car;
      this.line.restart();
    }
    if (!this.line.step(this.delay.delayTime, distance, tick, now)) return;
    this.mix.gain.setValueAtTime(RETUNE_DIP_SHARE, now);
    this.mix.gain.setTargetAtTime(1, now + RETUNE_DIP_S, RETUNE_RECOVER_TAU_S);
  }

  /** The voice holds no car and is silent: its next car starts its delay over. */
  forgetCar(): void {
    this.delayCar = -1;
  }

  /** Writes the pan and the distance gain the voice's place has for `ear`, as jumps at the clock; a voice out of the graph is not written (it is placed again when it comes back). */
  hearFrom(ear: Ear, now: number): void {
    if (!this.joined) return;
    ear.hear(this.position.x, this.position.y, this.position.z, REF_DISTANCE, ROLLOFF_FACTOR);
    this.pan.pan.setValueAtTime(ear.pan, now);
    this.distance.gain.setValueAtTime(ear.gain, now);
  }

  /** Whether the voice, asked for `silent` nothing, is out of the graph (its noise chains then stop running): it leaves after `IDLE_CUT_S` of silence and comes back at the first ask for sound. */
  private parked(silent: boolean, tick: number): boolean {
    if (!silent) {
      this.wake(0);
      return false;
    }
    this.silentS += tick;
    if (this.joined && this.silentS >= IDLE_CUT_S) {
      this.mix.disconnect(this.delay);
      this.joined = false;
    }
    return !this.joined;
  }

  /** Puts the voice back in the graph and keeps it there `holdS` s: its delay starts over, as for a new car. True when it was out of the graph. */
  wake(holdS: number): boolean {
    this.silentS = -holdS;
    if (this.joined) return false;
    this.mix.connect(this.delay);
    this.joined = true;
    this.line.restart();
    this.delayCar = -1;
    this.rejoined = true;
    return true;
  }

  /** Aims the voice's levels (0..1 each) and band centres at `now`, every pitch scaled by the slow-time `rate` (`slowRate`); `tick` is the seconds since the last aim. A voice out of the graph is not written. Returns whether the voice has just come back into the graph: its pitches then jump to where they stand, since none was written while it was out. */
  set(now: number, squeal: number, squealHzNow: number, scrub: number, scrubHz: number, road: number, roadHzNow: number, rate: number, tick: number): boolean {
    if (this.parked(squeal === 0 && scrub === 0 && road === 0, tick)) return false;
    const back = this.rejoined;
    this.rejoined = false;
    const tau = back ? 0 : HZ_TAU_S;
    this.squeal.gain.setTargetAtTime(squeal * TYRE.squealGain, now, TYRE.fadeTau);
    this.band.frequency.setTargetAtTime(squealHzNow * rate, now, tau);
    this.scrub.gain.setTargetAtTime(scrub * SCRUB.gain, now, TYRE.fadeTau);
    if (scrubHz > 0) this.scrubBand.frequency.setTargetAtTime(scrubHz * rate, now, tau);
    this.road.gain.setTargetAtTime(road * ROAD.gain, now, TYRE.fadeTau);
    this.roadBand.frequency.setTargetAtTime(roadHzNow * rate, now, tau);
    if (rate !== this.rate || back) {
      this.rate = rate;
      for (let at = 0; at < this.loops.length; at++) this.loops[at]!.playbackRate.setTargetAtTime(this.loopRates[at]! * rate, now, tau);
      this.wobble?.frequency.setTargetAtTime(TYRE.wobbleHz * rate, now, tau);
    }
    return back;
  }
}

/**
 * The tyre voices (`TYRE`, `SCRUB`, `ROAD` in `audio-mix.ts`), driven by what the skid marks, smoke and spatter read for every car (`SkidMarks.wheels`, car x 4 + wheel): a squeal
 * where a sealed-surface wheel lays a mark (the player's handbrake turn, or a stopped car shoved sideways: its rear wheels slip), a rough scrub where a loose-surface wheel throws
 * spatter (slipping or just rolling), a road roar from wheels rolling on sealed ground, and a thud on each of the focus car's landings
 * (`LandingWatch`, the camera's own landing). `VOICES` voices: the focus car's always, the others to the loudest cars after distance, a voice fading out `HANDOVER_S` before it
 * takes another car. Each is one place heard from the camera (`Ear`: the engine voices' pan and distance model, so no second attenuation): around the listener in a first-person
 * view, else at its car's rear axle at the road. Audio only reads the cars.
 */
export class TyreSound {
  private readonly context: AudioContext;
  private readonly noise: AudioBuffer;
  private readonly ear = new Ear();
  private readonly voices: TyreVoice[] = [];
  private readonly levels: CarLevels;
  private readonly watch = new LandingWatch();
  private car: DeformableCar | null = null;
  private tickS = 0;
  /** The slow-time rate (`slowRate`) every tyre pitch is scaled by. */
  private rate = 1;

  constructor(context: AudioContext, bus: AudioNode, maxCars: number) {
    this.context = context;
    this.noise = context.createBuffer(1, Math.round(context.sampleRate * BUFFER_S), context.sampleRate);
    const data = this.noise.getChannelData(0);
    for (let i = 0; i < data.length; i++) data[i] = Math.random() * 2 - 1;
    for (let v = 0; v < VOICES; v++) this.voices.push(new TyreVoice(context, bus, this.noise, v));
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
   * presented-time rate: in slow time the voices play slower and lower. `simRate` is the sim's own (0 while it stands still, paused or waiting): a landing is timed by it.
   */
  frame(dt: number, cars: readonly DeformableCar[], priority: DeformableCar | null, firstPerson: boolean, camera: THREE.Camera, wheels: SkidMarks["wheels"], read: boolean, rate = 1, simRate = rate): void {
    this.rate = slowRate(rate);
    this.watch.rate = simRate;
    this.ear.set(camera.matrixWorld.elements);
    if (priority !== this.car) {
      this.car = priority;
      this.watch.reset();
    }
    let fall = 0;
    if (priority) fall = this.watch.step(priority, dt);
    for (let v = 0; v < VOICES; v++) {
      const voice = this.voices[v]!;
      if (voice.car >= 0 && voice.car < cars.length) this.place(voice, cars[voice.car]!, firstPerson && cars[voice.car] === priority, camera);
    }
    // After the voices are placed: a thud that wakes a parked voice places its delay from where the voice is now.
    if (fall > 0) this.thud(thudGain(fall), camera.matrixWorld.elements);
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
    // A rolling wheel's speed is its car's: the marks' wheel speeds are position differences, which a client's mirrored cars and a reel (no whole slices) distort.
    const speed = hypot2(car.velocity.x, car.velocity.z);
    for (let wheel = 0; wheel < 4; wheel++) {
      const s = c * 4 + wheel;
      const slip = wheels.slip[s]!;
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
      voice.set(now, 0, TYRE.hzSlide, 0, 0, 0, ROAD.hzLow, this.rate, tick);
      // Fading out to hand over, the delay stays where it is (moving it would cut the sound still heard); it moves once the new car is taken.
      if (c < 0 || c >= n) voice.forgetCar();
      return;
    }
    const d = cars[c]!.drive;
    const rejoined = voice.set(now, l.squeal[c]!, squealHz(d.slide, d.lock, d.spin), l.scrub[c]!, l.scrubHz[c]!, l.road[c]!, roadHz(l.roadSpeed[c]!), this.rate, tick);
    const at = voice.position;
    voice.delayTo(c, hypot3(at.x - eye[12]!, at.y - eye[13]!, at.z - eye[14]!), tick, now);
    // A voice that has just come back was not placed this frame (it was out of the graph): its pan and distance gain are written now, ahead of its first sound.
    if (rejoined) voice.hearFrom(this.ear, now);
  }

  /** The voice's place: on the listener when its car is the one seen from its cabin, else at the car's rear axle at the road. */
  private place(voice: TyreVoice, car: DeformableCar, inCabin: boolean, camera: THREE.Camera): void {
    const at = voice.position;
    if (inCabin) {
      const e = camera.matrixWorld.elements;
      at.set(e[12]!, e[13]!, e[14]!);
    } else {
      const p = car.group.position;
      at.set(p.x - car.fwdFlat.x * REAR_M, p.y - DROP_M, p.z - car.fwdFlat.z * REAR_M);
    }
    voice.hearFrom(this.ear, this.context.currentTime);
  }

  /** A low sine sweeping down under a short dark noise burst (a few nodes per landing; landings are rare), at the focus voice's source. `eye` is the camera's world matrix. */
  private thud(gain: number, eye: ArrayLike<number>): void {
    const context = this.context;
    const voice = this.voices[0]!;
    const bus = voice.mix;
    const t = context.currentTime;
    const body = context.createOscillator();
    const bodyGain = context.createGain();
    const bodyS = TYRE.thudS / this.rate;
    // The thud rides the focus voice's mix: a voice that had left the graph for its silence comes back for the thud and its tail.
    if (voice.wake(bodyS + IDLE_CUT_S) && voice.car >= 0) {
      // Its line starts over at the thud's own start, at the car's distance now, with its place current: the next tick must not jump the delay under the thud.
      const at = voice.position;
      voice.delayTo(voice.car, hypot3(at.x - eye[12]!, at.y - eye[13]!, at.z - eye[14]!), TICK_S, t);
      voice.hearFrom(this.ear, t);
    }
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
