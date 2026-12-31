import { hypot3 } from "../kernel/physics-core.js";
import { HORN_PATTERNS, SHOT_RATE } from "./ambient-shots.ts";
import { slowRate } from "./audio-mix.ts";
import { renderOffThread } from "./audio-render-remote.ts";
import type { SoundBuffer, SoundContext, SoundFilter, SoundGain, SoundNode, SoundPanner } from "./hit-sound.ts";
import { distanceCutoff, hash32 } from "./hit-synth.ts";
import { DISTANCE_MODEL, PANNING_MODEL } from "./motor-sound.ts";

/** Heard as far as this (m), and as loud as it gets within `NEAR_M`. */
const HEARD_M = 90;
const NEAR_M = 8;
/** Its level close by (a horn's peak is 0.5). */
const LEVEL = 0.7;
/** At most this many sound at once. */
const VOICES = 3;
/** A car's horn is up to this share higher or lower than another's, by the car. */
const PITCH_SPREAD = 0.12;

/** How loud (0 to 1) a horn is `distance` m off. */
const hornGain = (distance: number): number => (distance >= HEARD_M ? 0 : (NEAR_M / Math.max(NEAR_M, distance)) * (1 - distance / HEARD_M));

/** The cars' horns: one placed one-shot a honk into `out`. The patterns are rendered off the game's frames when the first car honks, which is not heard. */
export class HornSound {
  /** The presented-time rate (1 real time). Set once a frame. */
  rate = 1;
  private readonly ctx: SoundContext;
  private readonly voices: { gain: SoundGain; filter: SoundFilter; panner: SoundPanner }[] = [];
  /** Per voice, when its horn is over (the audio's s). */
  private readonly ends = new Float64Array(VOICES);
  private readonly listener: ArrayLike<number>;
  private readonly render: typeof renderOffThread;
  private readonly patterns: (SoundBuffer | null)[] = Array.from({ length: HORN_PATTERNS }, () => null);
  private rendering: ReturnType<typeof renderOffThread> | null = null;
  private serial = 0;

  constructor(ctx: SoundContext, out: SoundNode, listener: ArrayLike<number>, render = renderOffThread) {
    this.ctx = ctx;
    this.listener = listener;
    this.render = render;
    for (let voice = 0; voice < VOICES; voice++) {
      const gain = ctx.createGain();
      const filter = ctx.createBiquadFilter();
      const panner = ctx.createPanner();
      panner.panningModel = PANNING_MODEL;
      panner.distanceModel = DISTANCE_MODEL;
      panner.rolloffFactor = 0;
      gain.connect(filter).connect(panner).connect(out);
      this.voices.push({ gain, filter, panner });
    }
  }

  /** Car `car` at (x, y, z) honks. */
  honk(car: number, x: number, y: number, z: number): void {
    if (this.rendering === null) this.rendering = this.render(this.patterns.map((_, pattern) => ({ kind: "horn" as const, pattern })), (job, data) => this.receive(job.kind === "horn" ? job.pattern : 0, data));
    const distance = hypot3(x - this.listener[12]!, y - this.listener[13]!, z - this.listener[14]!);
    const level = LEVEL * hornGain(distance);
    const buffer = this.patterns[hash32(this.serial++, car) % HORN_PATTERNS]!;
    const { ctx } = this;
    const voice = this.ends.findIndex((end) => end <= ctx.currentTime);
    if (level === 0 || buffer === null || voice < 0) return;
    const { gain, filter, panner } = this.voices[voice]!;
    const rate = (1 + ((hash32(car, 0) & 255) / 255 - 0.5) * 2 * PITCH_SPREAD) * slowRate(this.rate);
    gain.gain.value = level;
    filter.frequency.value = distanceCutoff(distance);
    panner.positionX.value = x;
    panner.positionY.value = y;
    panner.positionZ.value = z;
    const source = ctx.createBufferSource();
    source.buffer = buffer;
    source.playbackRate.value = rate;
    source.connect(gain);
    source.start();
    this.ends[voice] = ctx.currentTime + buffer.duration / rate;
  }

  private receive(pattern: number, data: Float32Array | null): void {
    if (data === null) return;
    const buffer = this.ctx.createBuffer(1, data.length, SHOT_RATE);
    buffer.getChannelData(0).set(data);
    this.patterns[pattern] = buffer;
  }

  dispose(): void {
    this.rendering?.cancel();
  }
}
