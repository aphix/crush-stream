import { hypot2, hypot3 } from "../kernel/physics-core.js";
import { SHOT_RATE } from "./ambient-shots.ts";
import { slowRate } from "./audio-mix.ts";
import { renderOffThread } from "./audio-render-remote.ts";
import type { SoundBuffer, SoundContext, SoundFilter, SoundGain, SoundNode, SoundPanner, SoundSource } from "./hit-sound.ts";
import { distanceCutoff } from "./hit-synth.ts";
import { DISTANCE_MODEL, PANNING_MODEL } from "./motor-sound.ts";

/** Heard as far as this (m), and as loud as it gets within `NEAR_M`. */
const HEARD_M = 150;
const NEAR_M = 9;
/** Its level close to the truck (the tune is at an RMS of 0.1). */
const LEVEL = 1.6;
/** Under this speed (m/s) the truck stands; it plays on this long (s) at a stop, then is quiet for the neighbors until it drives off. */
const STANDS_MS = 0.5;
const STOP_S = 9;
/** How fast the level follows the distance (time constant, s), and how long a voice faded out goes on before it is dropped (s). */
const FADE_TAU_S = 0.25;
const FADED_S = 1.2;
/** A level is sent again once it moved by this share of the full one. */
const LEVEL_STEP = 0.01;

/** The car it plays on. */
export type JingleCar = { readonly group: { readonly position: { readonly x: number; readonly y: number; readonly z: number } }; readonly velocity: { readonly x: number; readonly z: number } };

/** How loud (0 to 1) the jingle is `distance` m off. */
function jingleGain(distance: number): number {
  return distance >= HEARD_M ? 0 : (NEAR_M / Math.max(NEAR_M, distance)) ** 0.8 * (1 - distance / HEARD_M);
}

/** The ice cream truck's jingle: one looping voice on the truck (gain, lowpass, panner into `out`), there only while somebody can hear it. The tune is rendered off the game's frames the first time a truck is out. */
export class TruckJingle {
  private readonly ctx: SoundContext;
  private readonly listener: ArrayLike<number>;
  private readonly gain: SoundGain;
  private readonly filter: SoundFilter;
  private readonly panner: SoundPanner;
  private readonly render: typeof renderOffThread;
  private tune: SoundBuffer | null = null;
  private rendering: ReturnType<typeof renderOffThread> | null = null;
  private source: SoundSource | null = null;
  /** The level last sent, and how long the voice has been at 0 and the truck stood still (s). */
  private level = 0;
  private silent = 0;
  private stood = 0;

  constructor(ctx: SoundContext, out: SoundNode, listener: ArrayLike<number>, render = renderOffThread) {
    this.ctx = ctx;
    this.listener = listener;
    this.render = render;
    this.gain = ctx.createGain();
    this.gain.gain.value = 0;
    this.filter = ctx.createBiquadFilter();
    this.panner = ctx.createPanner();
    this.panner.panningModel = PANNING_MODEL;
    this.panner.distanceModel = DISTANCE_MODEL;
    this.panner.rolloffFactor = 0;
    this.gain.connect(this.filter).connect(this.panner).connect(out);
  }

  /** Once a frame: `car` is the ice cream truck, null while there is none; `rate` the presented time's. */
  frame(dt: number, car: JingleCar | null, rate: number): void {
    if (car === null) {
      if (this.source !== null) this.follow(dt, 0);
      return;
    }
    if (this.tune === null) {
      if (this.rendering === null) this.ask();
      return;
    }
    this.stood = hypot2(car.velocity.x, car.velocity.z) < STANDS_MS ? this.stood + dt : 0;
    const { x, y, z } = car.group.position;
    const distance = hypot3(x - this.listener[12]!, y - this.listener[13]!, z - this.listener[14]!);
    this.follow(dt, this.stood < STOP_S ? LEVEL * jingleGain(distance) : 0);
    if (this.source === null) return;
    this.source.playbackRate.value = slowRate(rate);
    this.panner.positionX.value = x;
    this.panner.positionY.value = y;
    this.panner.positionZ.value = z;
    this.filter.frequency.value = distanceCutoff(distance);
  }

  /** The voice goes toward `level`: started when it is first heard, dropped once it has faded out. */
  private follow(dt: number, level: number): void {
    if (level > 0 && this.source === null) {
      const { tune } = this;
      if (tune === null) return;
      this.source = this.ctx.createBufferSource();
      this.source.buffer = tune;
      this.source.loop = true;
      this.source.connect(this.gain);
      this.source.start(0, this.ctx.currentTime % tune.duration);
    }
    this.silent = level > 0 ? 0 : this.silent + dt;
    if (this.source !== null && this.silent > FADED_S) this.drop();
    if (level === this.level || (level > 0 && Math.abs(level - this.level) < LEVEL_STEP * LEVEL)) return;
    this.level = level;
    this.gain.gain.setTargetAtTime(level, this.ctx.currentTime, FADE_TAU_S);
  }

  private ask(): void {
    this.rendering = this.render([{ kind: "jingle" }], (_job, data) => this.receive(data));
  }

  private receive(data: Float32Array | null): void {
    if (data === null) return;
    const tune = this.ctx.createBuffer(1, data.length, SHOT_RATE);
    tune.getChannelData(0).set(data);
    this.tune = tune;
  }

  private drop(): void {
    this.source?.stop();
    this.source?.disconnect();
    this.source = null;
  }

  dispose(): void {
    this.rendering?.cancel();
    this.drop();
  }
}
