import { HeardVoice } from "../kernel/voice-ear.ts";
import { voiceGain } from "../kernel/voice-range.ts";
import { BUS_FULL, busGain, DEFAULT_VOLUMES, HIGHPASS, slowRate } from "./audio-mix.ts";
import { DISTANCE_MODEL, PANNING_MODEL } from "./motor-sound.ts";
import type { Clip } from "./city-voice.ts";
import { CUTOFF_STEP, GAIN_STEP } from "./world-music.ts";

/** A small speaker a line is heard from, a radio or a phone: how loud (0 to 1), which pitches come through (Hz), and where. */
export type AirTap = { gain: number; cutoff: number; x: number; y: number; z: number };

/** What somebody says, as it reaches the ear: the line (its sound may still be on its way; null: nothing), how far into it (s), how fast it is played, how far off the speaker is in person (m; Infinity where that is not heard), and the small speakers that have the line on air. */
export type SpokenHeard = { line: Clip | null; at: number; pace: number; away: number; readonly radios: readonly AirTap[] };

/** A voice, with the World slider where a new game has it, at this share of the loudness it is made with: a little under a player's microphone. */
const VOICE_LEVEL = 0.65 / busGain(DEFAULT_VOLUMES.world, BUS_FULL.ambient);

/** A voice from somebody's mouth fades from this far (m) on and is at half this much (m) farther, within what a player's microphone keeps (`voiceGain`): the street is full of people. */
const MOUTH_NEAR_M = 2;
const MOUTH_REF_M = 8;

/** Loudness (0..1) left of a voice heard from `away` m. */
function mouthGain(away: number): number {
  const beyond = Math.max(0, away - MOUTH_NEAR_M) / MOUTH_REF_M;
  return 1 / (1 + beyond * Math.sqrt(beyond));
}

/** What a small radio's speaker gives back (Hz), how hard it is driven, and its hiss beside the voice. */
const SPEAKER_LOW_HZ = 300;
const SPEAKER_HIGH_HZ = 3400;
const DRIVE = 4;
const SPEAKER_LEVEL = 0.6;
const HISS_LEVEL = 0.02;
const HISS_S = 2;
const CURVE_POINTS = 257;
/** So many radios are heard at once at most. */
export const RADIOS_HEARD = 2;
/** So many people are heard at once at most, the pirate radio's host counted among them. */
export const MOUTHS_HEARD = 2;
/** How fast a tap follows (time constant, s). */
const TAP_TAU_S = 0.06;
/** A line that is this much (s) further on than a frame ago was not heard meanwhile (the sound was off, the tab hidden): it goes on from where it is by now. */
const JUMP_S = 0.5;

/** The speaker's bend: loud passages are flattened. */
function speakerCurve(): Float32Array<ArrayBuffer> {
  const curve = new Float32Array(CURVE_POINTS);
  for (let at = 0; at < CURVE_POINTS; at++) curve[at] = SPEAKER_LEVEL * Math.tanh(DRIVE * ((2 * at) / (CURVE_POINTS - 1) - 1));
  return curve;
}

/** One small speaker: gain, lowpass, panner. */
class Tap {
  private readonly gain: GainNode;
  private readonly filter: BiquadFilterNode;
  private readonly panner: PannerNode;
  private sentGain = 0;
  private sentCutoff = 0;

  constructor(context: AudioContext, from: AudioNode, out: AudioNode) {
    this.gain = context.createGain();
    this.gain.gain.value = 0;
    this.filter = context.createBiquadFilter();
    this.panner = context.createPanner();
    this.panner.panningModel = PANNING_MODEL;
    this.panner.distanceModel = DISTANCE_MODEL;
    this.panner.rolloffFactor = 0;
    from.connect(this.gain).connect(this.filter).connect(this.panner).connect(out);
  }

  follow(tap: AirTap, now: number): void {
    if (Math.abs(tap.gain - this.sentGain) > GAIN_STEP || (tap.gain === 0 && this.sentGain !== 0)) {
      this.sentGain = tap.gain;
      this.gain.gain.setTargetAtTime(tap.gain, now, TAP_TAU_S);
    }
    if (tap.gain === 0) return;
    if (Math.abs(tap.cutoff - this.sentCutoff) > CUTOFF_STEP * this.sentCutoff) {
      this.sentCutoff = tap.cutoff;
      this.filter.frequency.setTargetAtTime(tap.cutoff, now, TAP_TAU_S);
    }
    this.panner.positionX.value = tap.x;
    this.panner.positionY.value = tap.y;
    this.panner.positionZ.value = tap.z;
  }
}

/** One who speaks, as one hears him: each line is one sound that goes every way at once, plain from his mouth as a player's voice is heard (`HeardVoice`), and on air from the small speakers that carry it, if he has any. */
export class SpokenSound {
  /** How much of the ear the voice takes (0 to 1): the music makes room for the radio by it. */
  presence = 0;
  private readonly context: AudioContext;
  private readonly voice: GainNode;
  private readonly hiss: GainNode;
  private readonly inPerson: HeardVoice;
  private readonly level: GainNode;
  private readonly radios: readonly Tap[];
  private noise: AudioBuffer | null = null;
  /** The line's second in the frame before. */
  private at = 0;
  private playing: { readonly line: Clip; readonly sources: readonly AudioBufferSourceNode[] } | null = null;

  /** `onAir`: from how many small speakers at once. */
  constructor(context: AudioContext, out: AudioNode, onAir: number) {
    this.context = context;
    this.voice = context.createGain();
    this.hiss = context.createGain();
    this.hiss.gain.value = HISS_LEVEL;
    this.level = context.createGain();
    this.level.gain.value = VOICE_LEVEL;
    this.level.connect(out);
    this.inPerson = new HeardVoice(context);
    this.voice.connect(this.inPerson.gain).connect(this.level);
    this.radios = onAir === 0 ? [] : this.speakersOf(onAir);
  }

  /** Once a frame: what is `heard` (null: nothing); `rate` is the presented time's. */
  frame(heard: SpokenHeard | null, rate: number): void {
    if (heard === null) {
      this.stop();
      return;
    }
    const { line, at, pace, away, radios } = heard;
    let loudest = voiceGain(away);
    for (let tap = 0; tap < radios.length; tap++) loudest = Math.max(loudest, radios[tap]!.gain);
    const samples = line?.samples ?? null;
    const isOn = line !== null && samples !== null && at >= 0 && at * pace < samples.length / line.rate;
    const hasJumped = Math.abs(at - this.at) > JUMP_S;
    this.at = at;
    if (this.playing !== null && (!isOn || this.playing.line !== line || hasJumped)) this.stop();
    if (isOn && this.playing === null && loudest > 0) this.start(line, samples, at * pace);
    this.presence = this.playing === null ? 0 : loudest;
    if (this.playing === null) return;
    const now = this.context.currentTime;
    this.playing.sources[0]!.playbackRate.value = pace * slowRate(rate);
    this.inPerson.follow(mouthGain(away), away);
    for (let tap = 0; tap < this.radios.length; tap++) this.radios[tap]!.follow(radios[tap]!, now);
  }

  dispose(): void {
    this.stop();
    this.level.disconnect();
  }

  private speakersOf(count: number): Tap[] {
    const { context } = this;
    const low = context.createBiquadFilter();
    low.type = HIGHPASS;
    low.frequency.value = SPEAKER_LOW_HZ;
    const high = context.createBiquadFilter();
    high.frequency.value = SPEAKER_HIGH_HZ;
    const speaker = context.createWaveShaper();
    speaker.curve = speakerCurve();
    this.voice.connect(low);
    this.hiss.connect(low);
    low.connect(high).connect(speaker);
    return Array.from({ length: count }, () => new Tap(context, speaker, this.level));
  }

  private start(line: Clip, samples: Float32Array, at: number): void {
    const { context } = this;
    const buffer = context.createBuffer(1, samples.length, line.rate);
    buffer.getChannelData(0).set(samples);
    const speech = context.createBufferSource();
    speech.buffer = buffer;
    speech.connect(this.voice);
    speech.start(0, at);
    this.playing = { line, sources: [speech] };
    if (this.radios.length === 0) return;
    const hiss = context.createBufferSource();
    hiss.buffer = this.noise ??= hissOf(context);
    hiss.loop = true;
    hiss.connect(this.hiss);
    hiss.start();
    this.playing = { line, sources: [speech, hiss] };
  }

  private stop(): void {
    if (this.playing === null) return;
    for (const source of this.playing.sources) {
      source.stop();
      source.disconnect();
    }
    this.playing = null;
    this.presence = 0;
  }
}

function hissOf(context: AudioContext): AudioBuffer {
  const buffer = context.createBuffer(1, Math.round(HISS_S * context.sampleRate), context.sampleRate);
  const data = buffer.getChannelData(0);
  let state = 1;
  for (let at = 0; at < data.length; at++) {
    state = (Math.imul(state, 1664525) + 1013904223) >>> 0;
    data[at] = state / 2 ** 31 - 1;
  }
  return buffer;
}
