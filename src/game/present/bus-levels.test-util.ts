import { ROAD, roadHz, roadLevel, TYRE, VOICES, BUS_FULL, busGain, DEFAULT_VOLUMES, engineBusGain, engineDuck, musicGain, type Volumes } from "./audio-mix.ts";
import { FRAME_HZ } from "../kernel/constants.ts";
import { renderBed } from "./ambient-render.test-util.ts";
import { HitSound } from "./hit-sound.ts";
import { FakeContext, FakeNode, mixRecording } from "./hit-sound.test-util.ts";
import { PANE_SHATTER_IMPULSE } from "./hit-synth.ts";
import { renderEngine } from "./mix-engine.test-util.ts";
import { admitHits, bandpass, mixAt, mixDown, noise, SAMPLE_RATE, type MixLevels, type Render, type Stems, type TimedHit } from "./mix-render.test-util.ts";
import { renderUi, UI_NAMES, UI_RATE } from "./ui-render.ts";

/** The Calm station's quiet passages, which it is least heard in: the 10th percentile of its ten tracks' 400 ms RMS (-22.8 dBFS, read from the files). */
const MUSIC_RMS_DB = -23;
/** The loudest music the game plays (NCS masters run near -8 dBFS RMS): the worst case's stand-in. */
const LOUD_MUSIC_RMS_DB = -8;
/** The window (s) of a momentary loudness reading, as BS.1770's momentary window. */
const MOMENTARY_S = 0.4;

const dbOf = (x: number): number => 20 * Math.log10(Math.max(x, 1e-9));

/** The loudest RMS (dBFS) of `x` over any `MOMENTARY_S` window, read at `rate`: a steady sound's RMS, an impact's body. */
export function momentaryDb(x: Float32Array, rate: number): number {
  const window = Math.min(x.length, Math.round(MOMENTARY_S * rate));
  let sum = 0;
  let best = 0;
  for (let i = 0; i < x.length; i++) {
    sum += x[i]! * x[i]!;
    if (i >= window) sum -= x[i - window]! * x[i - window]!;
    if (i >= window - 1) best = Math.max(best, sum);
  }
  return dbOf(Math.sqrt(best / window));
}

/** The peak (dBFS) of `x` scaled by `gain`. */
export function peakDb(x: Float32Array, gain = 1): number {
  let peak = 0;
  for (let i = 0; i < x.length; i++) peak = Math.max(peak, Math.abs(x[i]!));
  return dbOf(peak * gain);
}

/** The real `HitSound` on a recording context, its bank rendered: off the frames (a node has no worker: a timer task a job), so this waits for it. */
async function readyHitSound(): Promise<{ ctx: FakeContext; sound: HitSound }> {
  const ctx = new FakeContext(true);
  const sound = new HitSound(ctx, new FakeNode(true));
  while (!sound.bankReady) await new Promise((resolve) => setTimeout(resolve, 1));
  return { ctx, sound };
}

/** One hit of `a` on `b` at `impulse` m/s, 4 m from the listener, as the real `HitSound` voices it, resampled to `SAMPLE_RATE`: before any bus. */
export async function realHit(impulse: number, a: "steel" | "fibreglass" | "glass", b: "steel" | "fibreglass" | "glass"): Promise<Float32Array> {
  const { ctx, sound } = await readyHitSound();
  sound.hit({ impulse, x: 4, y: 0, z: 0, a, b }, 0, 0, 0);
  return mixRecording(ctx, 1.2, SAMPLE_RATE);
}

/** A panel dragged along asphalt at `speed` m/s, 7 m from the listener (behind the followed car), as the real `HitSound` voices it once steady: a second, before any bus. */
export async function realDrag(speed: number): Promise<Float32Array> {
  const seconds = 1.5;
  const { ctx, sound } = await readyHitSound();
  for (let frame = 0; frame < seconds * FRAME_HZ; frame++) {
    ctx.currentTime = frame / FRAME_HZ;
    sound.scrape({ id: 1, speed, force: 0.6, x: 7, y: 0, z: 0, a: "fibreglass", b: "asphalt" });
    sound.frame(1 / FRAME_HZ, 0, 0, 0);
  }
  return mixRecording(ctx, 1, SAMPLE_RATE, seconds - 1);
}

/** The tyre voices' sealed-road sounds before their bus: a full squeal through its narrow band, and the road roar at 22 m/s, from one noise. */
function realTyres(seconds: number): Float32Array {
  const rand = noise(5);
  const raw = Float32Array.from({ length: Math.round(seconds * SAMPLE_RATE) }, () => rand());
  const squeal = bandpass(raw, TYRE.hzSlide, TYRE.bandQ);
  const road = bandpass(raw, roadHz(22), ROAD.q);
  return squeal.map((v, i) => v * TYRE.squealGain + road[i]! * ROAD.gain * roadLevel(22, true, 1));
}

/** Chords of tones scaled to `rmsDb`. */
function musicStem(seconds: number, rmsDb: number): Float32Array {
  const out = new Float32Array(Math.round(seconds * SAMPLE_RATE));
  for (let bar = 0; bar < seconds / 2.5; bar++) {
    for (const hz of [[220, 277, 330], [196, 247, 294], [175, 220, 262]][bar % 3]!) {
      for (let i = Math.round(bar * 2.5 * SAMPLE_RATE); i < Math.min(out.length, Math.round((bar + 1) * 2.5 * SAMPLE_RATE)); i++) out[i] = out[i]! + Math.sin((2 * Math.PI * hz * i) / SAMPLE_RATE);
    }
  }
  let squares = 0;
  for (const v of out) squares += v * v;
  const scale = 10 ** (rmsDb / 20) / Math.sqrt(squares / out.length);
  return out.map((v) => v * scale);
}

/** An equal-power `PannerNode` sends cos(pi/4) to each channel for a source straight ahead: the engines', tyres', hits' and glass's buses all sit behind one. */
const PANNER_CENTRE = Math.SQRT1_2;

/** A bus's reference sound: what it is, its level (peak, and the loudest 400 ms RMS, dBFS) at its default slider before the master chain, and the sound itself (`samples` at `rate`, scaled by `gain` to that level). */
export type BusReading = { bus: string; sound: string; peakDb: number; momentaryDb: number; samples: Float32Array; rate: number; gain: number };

/** The player's engine level (load x revs) at the engine reading's loudest moment: full load at the ramp's top revs (0.25 + 0.7). */
const ENGINE_READ_LEVEL = 0.95;

/** Each bus's reference sound at `volumes`: the player's sedan at full load, a 20 m/s steel crash, a pane shattering, a full slide with road roar, the open world's bed, the median UI cue, and the stand-in music under the duck the player's engine puts on it at that moment (`engineDuck`), as the game plays them together. */
export async function busReadings(volumes: Volumes = DEFAULT_VOLUMES): Promise<BusReading[]> {
  const read = (bus: string, sound: string, x: Float32Array, rate: number, gain: number): BusReading => ({ bus, sound, peakDb: peakDb(x, gain), momentaryDb: momentaryDb(x, rate) + dbOf(gain), samples: x, rate, gain });
  const engine = await renderEngine("sedan", 4, (t) => 0.25 + ((ENGINE_READ_LEVEL - 0.25) * t) / 4, "chase");
  const cues = UI_NAMES.map((name) => read("ui", name, renderUi(name), UI_RATE, busGain(volumes.interface, BUS_FULL.ui))).sort((a, b) => a.momentaryDb - b.momentaryDb);
  const median = cues[Math.floor(cues.length / 2)]!;
  const music = musicStem(4, MUSIC_RMS_DB);
  return [
    read("engines", "sedan at full load, 0.25 to 0.95 revs", engine, SAMPLE_RATE, engineBusGain(volumes.engines) * PANNER_CENTRE),
    read("tyres", "a full slide and road roar at 22 m/s", realTyres(3), SAMPLE_RATE, busGain(volumes.tyres, BUS_FULL.tyres) * PANNER_CENTRE),
    read("hits", "steel on steel at 20 m/s", await realHit(20, "steel", "steel"), SAMPLE_RATE, busGain(volumes.crashes, BUS_FULL.hits) * PANNER_CENTRE),
    read("glass", "a pane shattering", await realHit(PANE_SHATTER_IMPULSE, "glass", "glass"), SAMPLE_RATE, busGain(volumes.glass, BUS_FULL.glass) * PANNER_CENTRE),
    read("ambient", "the open world's bed at noon", renderBed("openworld", 12, 0, false, 6).l, SAMPLE_RATE, busGain(volumes.world, BUS_FULL.ambient)),
    { ...median, sound: `the median UI cue (${median.sound})` },
    read("music", `music at ${MUSIC_RMS_DB} dBFS RMS under the engine's duck`, music, SAMPLE_RATE, musicGain(volumes.music, engineDuck(ENGINE_READ_LEVEL), 1)),
  ];
}

/** Seconds of the worst-case scene. */
const WORST_SECONDS = 6;

/** The worst case, every slider up: a pile-up of sixteen 45 m/s hits and six panes shattering over full engines, a full slide, a loud bed, a cue and the music. `stems` lets a row mix it again another way. */
export async function worstCase(): Promise<{ render: Render; levels: MixLevels; hits: TimedHit[]; stems: Stems }> {
  const redline = (): number => 0.95;
  const [player, rivalA, rivalB] = await Promise.all([renderEngine("sedan", WORST_SECONDS, redline, "chase"), renderEngine("muscle", WORST_SECONDS, redline), renderEngine("truck", WORST_SECONDS, redline)]);
  const n = player.length;
  const levels: MixLevels = { musicVolume: 1, engineVolume: 1, tyreVolume: 1, crashVolume: 1, glassVolume: 1, worldVolume: 1, uiVolume: 1, playerEngineLevel: 1, hitVoices: VOICES.hitsDesktop };
  const hits: TimedHit[] = Array.from({ length: 16 }, (_, k) => ({ t: 2 + k * 0.02, impulse: 45 }));
  const stems: Stems = {
    engines: Float32Array.from({ length: n }, (_, i) => player[i]! + 0.45 * rivalA[i]! + 0.35 * rivalB[i]!),
    tyres: realTyres(WORST_SECONDS),
    hits: new Float32Array(n),
    glass: new Float32Array(n),
    ambient: renderBed("city", 12, 45, false, WORST_SECONDS).l,
    ui: new Float32Array(n),
    music: musicStem(WORST_SECONDS, LOUD_MUSIC_RMS_DB),
  };
  const crash = await realHit(45, "steel", "steel");
  for (const hit of admitHits(hits, WORST_SECONDS, levels.hitVoices).admitted) mixAt(stems.hits, hit.t, crash);
  const shatter = await realHit(PANE_SHATTER_IMPULSE, "glass", "glass");
  for (let k = 0; k < 6; k++) mixAt(stems.glass, 2.02 + k * 0.08, shatter);
  mixAt(stems.ui, 2.2, renderUi("wrecked"));
  return { render: mixDown(stems, hits, levels), levels, hits, stems };
}

/** BS.1770 K-weighting as two RBJ biquads at the published shelf and highpass corner values: the highpass runs after the shelf. */
const K_SHELF = { hz: 1681.974450955533, gainDb: 3.999843853973347, q: 0.7071752369554196 } as const;
const K_HIGHPASS = { hz: 38.13547087602444, q: 0.5003270373238773 } as const;

function rbj(x: Float32Array, hz: number, q: number, shelfDb: number | null): Float32Array {
  const w0 = (2 * Math.PI * hz) / SAMPLE_RATE;
  const cos = Math.cos(w0);
  const alpha = Math.sin(w0) / (2 * q);
  let c: number[];
  if (shelfDb === null) c = [(1 + cos) / 2, -(1 + cos), (1 + cos) / 2, 1 + alpha, -2 * cos, 1 - alpha];
  else {
    const a = 10 ** (shelfDb / 40);
    const k = 2 * Math.sqrt(a) * alpha;
    c = [a * (a + 1 + (a - 1) * cos + k), -2 * a * (a - 1 + (a + 1) * cos), a * (a + 1 + (a - 1) * cos - k), a + 1 - (a - 1) * cos + k, 2 * (a - 1 - (a + 1) * cos), a + 1 - (a - 1) * cos - k];
  }
  const out = new Float32Array(x.length);
  let [x1, x2, y1, y2] = [0, 0, 0, 0];
  for (let i = 0; i < x.length; i++) {
    const y = (c[0]! * x[i]! + c[1]! * x1 + c[2]! * x2 - c[4]! * y1 - c[5]! * y2) / c[3]!;
    [x2, x1, y2, y1] = [x1, x[i]!, y1, y];
    out[i] = y;
  }
  return out;
}

/** The loudest short-term loudness (3 s window, 0.1 s hop, ungated) of a stereo signal in LUFS: the -0.691 offset over the channels' summed K-weighted mean squares. */
export function shortTermLufs(left: Float32Array, right: Float32Array): number {
  const squares = [left, right].map((c) => Float64Array.from(rbj(rbj(c, K_SHELF.hz, K_SHELF.q, K_SHELF.gainDb), K_HIGHPASS.hz, K_HIGHPASS.q, null), (v) => v * v));
  const window = Math.min(left.length, 3 * SAMPLE_RATE);
  let best = 0;
  for (let from = 0; from + window <= left.length; from += SAMPLE_RATE / 10) {
    let sum = 0;
    for (const c of squares) for (let i = from; i < from + window; i++) sum += c[i]! / window;
    best = Math.max(best, sum);
  }
  return -0.691 + 10 * Math.log10(Math.max(best, 1e-12));
}
