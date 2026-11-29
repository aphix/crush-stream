import { hypot2 } from "../kernel/physics-core.js";
import type { DeformableCar } from "../vehicle/car.ts";
import { SURFACE_IDS, SURFACES } from "../world/catalog.ts";
import { C_SURF, HIT_SIZE } from "../world/surfaces.ts";
import { SCRUB, scrubLevel, slowRate, squealHz, squealLevel, thudGain, TYRE } from "./audio-mix.ts";
import { LandingWatch } from "./landing.ts";
import { bandpass, lowpass } from "./motor-sound.ts";

/** The squeal's parameters follow the car at this rate (s), like the engine voices'. */
const TICK_S = 1 / 30;
/** Time constant (s) of the squeal's pitch following the car's speed. */
const HZ_TAU_S = 0.05;
/** The shared noise buffer's length (s). */
const BUFFER_S = 2;
/** Per surface index (`SURFACE_IDS`, what `wheelHit` carries): 1 where rubber squeals (a sealed surface), and the scrub's band (Hz), level and rolling share on loose ground. */
const SEALED = SURFACE_IDS.map((id) => (SURFACES[id].paved ? 1 : 0));
const LOOSE_HZ = SURFACE_IDS.map((id) => SCRUB.hz[id] ?? SCRUB.sealedHz);
const LOOSE_LEVEL = SURFACE_IDS.map((id) => SCRUB.level[id] ?? 0);
const LOOSE_ROLL = SURFACE_IDS.map((id) => SCRUB.roll[id] ?? 0);

/**
 * The focus car's tyre voices on `bus` (`TYRE`, `SCRUB` in `audio-mix.ts`): a squeal that follows its slide state on sealed ground, a rough scrub on loose ground
 * (and under the squeal's threshold on sealed: the tyre nearing its limit), each by the share of its standing wheels on that ground, and a thud on each landing
 * (`LandingWatch`, the camera's own landing). One noise buffer feeds them all. Audio only reads the car.
 */
export class TyreSound {
  private readonly context: AudioContext;
  private readonly bus: AudioNode;
  private readonly noise: AudioBuffer;
  private readonly band: BiquadFilterNode;
  private readonly squeal: GainNode;
  private readonly scrubBand: BiquadFilterNode;
  private readonly scrub: GainNode;
  private readonly watch = new LandingWatch();
  private car: DeformableCar | null = null;
  private tickS = 0;
  /** The slow-time rate (`slowRate`) every pitch here is scaled by, and the sources it is set on. */
  private rate = 1;
  private readonly pitched: AudioBufferSourceNode[] = [];
  private readonly wobble: OscillatorNode;
  private readonly grain: AudioBufferSourceNode;
  private readonly grainRate: number;

  constructor(context: AudioContext, bus: AudioNode) {
    this.context = context;
    this.bus = bus;
    this.noise = context.createBuffer(1, Math.round(context.sampleRate * BUFFER_S), context.sampleRate);
    const data = this.noise.getChannelData(0);
    for (let i = 0; i < data.length; i++) data[i] = Math.random() * 2 - 1;

    const source = context.createBufferSource();
    source.buffer = this.noise;
    source.loop = true;
    this.band = bandpass(context, TYRE.hzSlide, TYRE.bandQ);
    this.squeal = context.createGain();
    this.squeal.gain.value = 0;
    source.connect(this.band).connect(this.squeal).connect(bus);
    source.start();
    this.pitched.push(source);

    const lfo = context.createOscillator();
    lfo.frequency.value = TYRE.wobbleHz;
    this.wobble = lfo;
    const depth = context.createGain();
    depth.gain.value = TYRE.wobbleCents;
    lfo.connect(depth).connect(this.band.detune);
    lfo.start();

    // The scrub: the same noise from another place in its loop, a wide band, its level fluttered by the noise played very slowly (grains, not a hiss).
    const rough = context.createBufferSource();
    rough.buffer = this.noise;
    rough.loop = true;
    this.scrubBand = bandpass(context, SCRUB.sealedHz, SCRUB.q);
    const flutter = context.createGain();
    this.scrub = context.createGain();
    this.scrub.gain.value = 0;
    rough.connect(this.scrubBand).connect(flutter).connect(this.scrub).connect(bus);
    rough.start(0, BUFFER_S / 2);
    this.pitched.push(rough);
    const slow = context.createBufferSource();
    slow.buffer = this.noise;
    slow.loop = true;
    slow.playbackRate.value = (2 * SCRUB.grainHz) / context.sampleRate;
    const flutterDepth = context.createGain();
    flutterDepth.gain.value = SCRUB.grain;
    slow.connect(flutterDepth).connect(flutter.gain);
    slow.start();
    this.grain = slow;
    this.grainRate = (2 * SCRUB.grainHz) / context.sampleRate;
  }

  /** One frame: a landing thuds at once; the squeal and the scrub retune every `TICK_S`. `car` is the focus car (null: none, both fade out). `rate` is the presented-time rate: in slow time the voices play slower and lower. */
  frame(dt: number, car: DeformableCar | null, rate = 1): void {
    this.rate = slowRate(rate);
    if (car !== this.car) {
      this.car = car;
      this.watch.reset();
    }
    if (car) {
      const fall = this.watch.step(car, dt);
      if (fall > 0) this.thud(thudGain(fall));
    }
    this.tickS += dt;
    if (this.tickS < TICK_S) return;
    this.tickS = 0;
    const now = this.context.currentTime;
    let level = 0;
    let scrub = 0;
    let scrubHz = SCRUB.sealedHz;
    let speed = 0;
    if (car) {
      const d = car.drive;
      speed = hypot2(car.velocity.x, car.velocity.z);
      // What each standing wheel is on: rubber squeals only on a sealed surface; on loose ground it scrubs.
      let down = 0;
      let sealed = 0;
      let hz = 0;
      let loose = 0;
      let roll = 0;
      for (let wheel = 0; wheel < 4; wheel++) {
        if ((car.wheelsDown & (1 << wheel)) === 0) continue;
        const surface = car.wheelHit[wheel * HIT_SIZE + C_SURF]!;
        down++;
        if (SEALED[surface] === 1) sealed++;
        else {
          hz += LOOSE_HZ[surface]!;
          loose += LOOSE_LEVEL[surface]!;
          roll += LOOSE_ROLL[surface]!;
        }
      }
      const grounded = !car.airborne && down !== 0;
      const share = down > 0 ? sealed / down : 1;
      level = squealLevel(d.slide, d.lock, d.spin, speed, grounded, share);
      const onLoose = down - sealed;
      scrub = scrubLevel(d.slide, d.lock, d.spin, speed, grounded, share, onLoose > 0 ? loose / onLoose : 0, onLoose > 0 ? roll / onLoose : 0);
      if (down > sealed) scrubHz = hz / (down - sealed);
    }
    this.squeal.gain.setTargetAtTime(level * TYRE.squealGain, now, TYRE.fadeTau);
    if (car) this.band.frequency.setTargetAtTime(squealHz(car.drive.slide, car.drive.lock, car.drive.spin) * this.rate, now, HZ_TAU_S);
    this.scrub.gain.setTargetAtTime(scrub * SCRUB.gain, now, TYRE.fadeTau);
    this.scrubBand.frequency.setTargetAtTime(scrubHz * this.rate, now, HZ_TAU_S);
    for (let at = 0; at < this.pitched.length; at++) this.pitched[at]!.playbackRate.setTargetAtTime(this.rate, now, HZ_TAU_S);
    this.grain.playbackRate.setTargetAtTime(this.grainRate * this.rate, now, HZ_TAU_S);
    this.wobble.frequency.setTargetAtTime(TYRE.wobbleHz * this.rate, now, HZ_TAU_S);
  }

  /** A low sine sweeping down under a short dark noise burst (a few nodes per landing; landings are rare). */
  private thud(gain: number): void {
    const context = this.context;
    const t = context.currentTime;
    const body = context.createOscillator();
    const bodyGain = context.createGain();
    const bodyS = TYRE.thudS / this.rate;
    body.frequency.setValueAtTime(TYRE.thudStartHz * this.rate, t);
    body.frequency.exponentialRampToValueAtTime(TYRE.thudEndHz * this.rate, t + bodyS);
    bodyGain.gain.setValueAtTime(gain, t);
    bodyGain.gain.exponentialRampToValueAtTime(0.001, t + bodyS);
    body.connect(bodyGain).connect(this.bus);
    body.start(t);
    body.stop(t + bodyS);

    const burst = context.createBufferSource();
    burst.buffer = this.noise;
    const dark = lowpass(context, TYRE.noiseHz * this.rate);
    const burstGain = context.createGain();
    const burstS = TYRE.noiseS / this.rate;
    burstGain.gain.setValueAtTime(gain * TYRE.noiseShare, t);
    burstGain.gain.exponentialRampToValueAtTime(0.001, t + burstS);
    burst.connect(dark).connect(burstGain).connect(this.bus);
    burst.playbackRate.value = this.rate;
    burst.start(t, Math.random() * (BUFFER_S - TYRE.noiseS));
    burst.stop(t + burstS);
  }
}
