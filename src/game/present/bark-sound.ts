import { hypot3 } from "../kernel/physics-core.js";
import { slowRate } from "./audio-mix.ts";
import { renderBark, SHOT_RATE, SHOT_VARIANTS } from "./ambient-shots.ts";
import type { SoundBuffer, SoundContext, SoundFilter, SoundGain, SoundNode, SoundPanner, SoundSource } from "./hit-sound.ts";
import { distanceCutoff, distanceGain } from "./hit-synth.ts";
import { DISTANCE_MODEL, PANNING_MODEL } from "./motor-sound.ts";

/** Barks at once: two dogs at each other, and a third. */
const VOICES = 3;
/** A bark is heard from this far (m), and is this loud (0 to 1) beside the dog. */
export const BARK_HEARD_M = 60;
const LOUDNESS = 0.5;

/**
 * The dogs near by, barking: `SHOT_VARIANTS` single barks rendered once at load, played through `VOICES` voices (gain, lowpass, panner into `out`), a small dog's higher and a big one's lower. A bark allocates the one source a Web
 * Audio one-shot needs.
 */
export class BarkSound {
  /** The presented-time rate (1 real time); each bark plays at its `slowRate`. */
  rate = 1;
  private readonly ctx: SoundContext;
  private readonly listener: ArrayLike<number>;
  private readonly buffers: SoundBuffer[] = [];
  private readonly gains: SoundGain[] = [];
  private readonly filters: SoundFilter[] = [];
  private readonly panners: SoundPanner[] = [];
  private readonly sources: (SoundSource | null)[] = [];
  private readonly ends = new Float64Array(VOICES);
  private serial = 0;

  constructor(ctx: SoundContext, out: SoundNode, listener: ArrayLike<number>) {
    this.ctx = ctx;
    this.listener = listener;
    for (let variant = 0; variant < SHOT_VARIANTS; variant++) {
      const samples = renderBark(variant);
      const buffer = ctx.createBuffer(1, samples.length, SHOT_RATE);
      buffer.getChannelData(0).set(samples);
      this.buffers.push(buffer);
    }
    for (let voice = 0; voice < VOICES; voice++) {
      const gain = ctx.createGain();
      const filter = ctx.createBiquadFilter();
      const panner = ctx.createPanner();
      panner.panningModel = PANNING_MODEL;
      panner.distanceModel = DISTANCE_MODEL;
      panner.rolloffFactor = 0;
      gain.connect(filter).connect(panner).connect(out);
      this.gains.push(gain);
      this.filters.push(filter);
      this.panners.push(panner);
      this.sources.push(null);
    }
  }

  /** A dog `size` times as big as a medium one barks once at (x, y, z). False when it is too far to hear, or every voice is barking. */
  bark(size: number, x: number, y: number, z: number): boolean {
    const distance = hypot3(x - this.listener[12]!, y - this.listener[13]!, z - this.listener[14]!);
    if (distance > BARK_HEARD_M) return false;
    const now = this.ctx.currentTime;
    let voice = 0;
    while (voice < VOICES && this.ends[voice]! > now) voice++;
    if (voice === VOICES) return false;
    this.sources[voice]?.disconnect();
    const source = this.ctx.createBufferSource();
    const buffer = this.buffers[this.serial++ % SHOT_VARIANTS]!;
    const rate = slowRate(this.rate) / size;
    source.buffer = buffer;
    source.playbackRate.value = rate;
    const panner = this.panners[voice]!;
    panner.positionX.value = x;
    panner.positionY.value = y;
    panner.positionZ.value = z;
    source.connect(this.gains[voice]!);
    this.gains[voice]!.gain.setValueAtTime(LOUDNESS * distanceGain(distance), now);
    this.filters[voice]!.frequency.setValueAtTime(distanceCutoff(distance), now);
    source.start(now);
    this.sources[voice] = source;
    this.ends[voice] = now + buffer.duration / rate;
    return true;
  }

  dispose(): void {
    for (const source of this.sources) source?.disconnect();
  }
}
