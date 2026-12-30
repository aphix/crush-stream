import { Biquad, filtered, scaledToRms } from "./ambient-dsp.ts";
import { SHOT_RATE } from "./ambient-shots.ts";

/** One beat of the tune (s). */
const BEAT_S = 0.34;
/** A bar's beats: it is a waltz. */
const BAR = 3;
const REST = 0;
/** The ice cream truck's tune, made up for it: MIDI notes, one a beat, a bar a line. */
const TUNE = [
  [79, 83, 86],
  [88, REST, 84],
  [86, 83, 79],
  [81, REST, REST],
  [78, 81, 84],
  [83, REST, 86],
  [84, 81, 78],
  [79, REST, REST],
  [76, 79, 84],
  [83, 81, 79],
  [81, 78, 74],
  [79, REST, REST],
] as const;
/** The low note on each bar's first beat, and the two struck together on its others. */
const UNDER = [
  [55, 71, 74],
  [60, 72, 76],
  [55, 71, 74],
  [62, 69, 74],
  [62, 69, 72],
  [55, 71, 74],
  [62, 69, 72],
  [55, 71, 74],
  [60, 72, 76],
  [55, 71, 74],
  [62, 69, 72],
  [55, 67, 71],
] as const;
/** A struck tine: its partials' ratios, levels and decay times (s). */
const TINE = [
  [1, 1, 0.5],
  [2, 0.4, 0.3],
  [3, 0.22, 0.2],
  [6.27, 0.12, 0.05],
] as const;
/** A tine has rung out after this long (s). */
const RING_S = 1.6;
/** How loud the notes under the tune are against it. */
const LOW_LEVEL = 0.5;
const CHORD_LEVEL = 0.22;
/** The horn on the truck's roof passes this band (Hz), and overdrives this much. */
const HORN_LOW_HZ = 420;
const HORN_HIGH_HZ = 4200;
const HORN_DRIVE = 1.6;
/** The tune's level (RMS) before the voice sets how loud it is heard. */
export const JINGLE_RMS = 0.1;

/** How long the tune is (s). */
export const JINGLE_SECONDS = TUNE.length * BAR * BEAT_S;

/** Adds the note `midi`, struck at sample `from`, to the loop `out`: what rings past its end rings on at its start. */
function strike(out: Float64Array, from: number, midi: number, level: number): void {
  const hz = 440 * 2 ** ((midi - 69) / 12);
  const samples = Math.round(RING_S * SHOT_RATE);
  for (const [ratio, partial, decay] of TINE) {
    const w = (2 * Math.PI * hz * ratio) / SHOT_RATE;
    const fall = Math.exp(-1 / (decay * SHOT_RATE));
    // A decaying sine by its own two last samples: no sine a sample.
    const turn = 2 * fall * Math.cos(w);
    let before = 0;
    let now = level * partial * fall * Math.sin(w);
    for (let i = 1; i < samples; i++) {
      out[(from + i) % out.length]! += now;
      const next = turn * now - fall * fall * before;
      before = now;
      now = next;
    }
  }
}

/** The ice cream truck's jingle, a loop at `SHOT_RATE` as its horn plays it. */
export function renderJingle(): Float32Array {
  const dry = new Float64Array(Math.round(JINGLE_SECONDS * SHOT_RATE));
  const at = (beat: number): number => Math.round(beat * BEAT_S * SHOT_RATE);
  for (const [bar, notes] of TUNE.entries()) {
    const [low, ...chord] = UNDER[bar]!;
    strike(dry, at(bar * BAR), low, LOW_LEVEL);
    for (const beat of [1, 2]) for (const note of chord) strike(dry, at(bar * BAR + beat), note, CHORD_LEVEL);
    for (const [beat, note] of notes.entries()) if (note !== REST) strike(dry, at(bar * BAR + beat), note, 1);
  }
  // Through the horn twice, and the second time kept: the loop's start then follows on from its end.
  const twice = new Float32Array(2 * dry.length);
  for (let i = 0; i < twice.length; i++) twice[i] = Math.tanh(HORN_DRIVE * dry[i % dry.length]!);
  filtered(twice, Biquad.high(HORN_LOW_HZ, SHOT_RATE), Biquad.low(HORN_HIGH_HZ, SHOT_RATE));
  return scaledToRms(twice.slice(dry.length), JINGLE_RMS);
}
