import { LANGUAGE } from "../kernel/constants.ts";
import { DEE_VOICE, voiceUrls, type VoiceName } from "./voice-model.ts";

/** What speaks: the model in its worker. */
export type Speaker = {
  readonly sampleRate: number;
  synth(text: string, options: { voice: string; seed?: number }): Promise<Float32Array>;
  dispose(): void;
};
/** Loads the speaker, telling how many bytes are there so far. */
type SpeakerLoader = (onBytes: (loaded: number) => void) => Promise<Speaker>;

/** A line as one voice says it: its sound once that is made, null until then. Whoever asked for it holds it and sees it come. */
export type Clip = { samples: Float32Array | null; rate: number };

/** What is made first, the highest before the others: `ahead` nobody waits for yet. */
export const RANK = { ahead: 0, story: 1, cry: 2, toHim: 3 } as const;

/** The switch: `failed` until it is switched off and on again. */
type VoicePhase = "off" | "loading" | "on" | "failed";

type Order = { readonly text: string; readonly voice: VoiceName; readonly take: number; readonly clip: Clip; rank: number };

/** A machine so many seconds of work behind what it has made people say is too slow for it. */
const BEHIND_S = 4;
const BYTES_PER_MB = 1e6;
/** The sound of so many lines (bytes) is kept; past it the ones not asked for the longest go. */
const KEPT_BYTES = 12e6;
/** The model ends every line with silence: what stays behind the last sound louder than this (s). */
const SILENCE = 0.005;
const TAIL_S = 0.06;
/** The model's text rules, all but the one that cuts a drawn-out word short. */
const TEXT_RULES = "numbers,currency,dashed-digits,codes,emails,urls,abbreviations,local-dates,letters";

/** Phonon from our own server, in a worker of its own, kept by the browser (`phonon-tts` does all three). One thread: more need page headers the site does not send. */
async function loadPhonon(onBytes: (loaded: number) => void): Promise<Speaker> {
  // Not imported above: nobody who leaves the voices off is to load any of it.
  const { PhononTTS } = await import("phonon-tts");
  const urls = voiceUrls(import.meta.env?.BASE_URL ?? "/");
  const loaded = new Map<string, number>();
  return PhononTTS.load({
    lang: LANGUAGE,
    rewrites: TEXT_RULES,
    model: { weights: { q8: urls.model }, tokenizer: urls.tokenizer, config: urls.config, voices: urls.voices, defaultVoice: DEE_VOICE },
    device: "cpu",
    threads: 1,
    onProgress: (progress) => {
      loaded.set(progress.file, progress.loaded);
      onBytes([...loaded.values()].reduce((sum, bytes) => sum + bytes, 0));
    },
  });
}

/** The spoken voices of the city, the pirate radio's among them. Nothing of them is loaded before they are switched on; whatever goes wrong leaves the captions as they are without them. */
export class CityVoice {
  phase: VoicePhase = "off";
  /** Whole megabytes there so far, while it loads. */
  megabytes = 0;
  private readonly load: SpeakerLoader;
  private readonly onChange: () => void;
  private speaker: Speaker | null = null;
  /** The load under way. It cannot be broken off: switched off and on again, the voice waits for the same one. */
  private loading: Promise<Speaker> | null = null;
  /** Every line made or to be made, by voice, take and text; the one asked for last at the end. */
  private readonly orders = new Map<string, Order>();
  private keptBytes = 0;
  private isMaking = false;
  /** How far (s) the making is behind the saying: each line adds what it took and takes off what it lasts. */
  private behind = 0;
  /** The voices whose files are there. */
  private readonly used = new Set<VoiceName>();
  /** Which switching-on the answers under way belong to. */
  private turn = 0;

  constructor(onChange: () => void, load: SpeakerLoader = loadPhonon) {
    this.onChange = onChange;
    this.load = load;
  }

  set(on: boolean): void {
    if (on === (this.phase !== "off")) return;
    if (on) void this.start();
    else this.stop("off");
  }

  /** `text` as `voice` says it, made once and kept: the same clip for everybody who asks. `take`: a second way of saying it. */
  ask(text: string, voice: VoiceName, rank: number, take = 0): Clip {
    const key = `${voice} ${take} ${text}`;
    const known = this.orders.get(key);
    const order = known ?? { text, voice, take, clip: { samples: null, rate: 1 }, rank };
    if (this.speaker === null) return order.clip;
    order.rank = Math.max(order.rank, rank);
    this.orders.delete(key);
    this.orders.set(key, order);
    void this.makeNext(this.speaker);
    return order.clip;
  }

  dispose(): void {
    this.stop("off");
  }

  private async start(): Promise<void> {
    const turn = ++this.turn;
    this.phase = "loading";
    this.megabytes = 0;
    this.onChange();
    try {
      this.loading ??= this.load((bytes) => this.count(bytes));
      const speaker = await this.loading;
      this.loading = null;
      if (turn !== this.turn) {
        if (this.phase !== "loading" && this.speaker !== speaker) speaker.dispose();
        return;
      }
      this.speaker = speaker;
      this.phase = "on";
      this.onChange();
    } catch (reason) {
      this.loading = null;
      this.fail(turn, reason);
    }
  }

  /** Makes line after line, the most urgent first, until none is left. */
  private async makeNext(speaker: Speaker): Promise<void> {
    if (this.isMaking) return;
    this.isMaking = true;
    const { turn } = this;
    try {
      for (let order = this.mostUrgent(); order !== null; order = this.mostUrgent()) {
        const from = performance.now();
        const samples = await speaker.synth(order.text, { voice: order.voice, ...(order.take > 0 && { seed: order.take }) });
        if (turn !== this.turn) return;
        // A voice's first line waits for its file as well: that says nothing of the machine.
        if (this.used.has(order.voice)) this.behind = Math.max(0, this.behind + (performance.now() - from) / 1000 - samples.length / speaker.sampleRate);
        this.used.add(order.voice);
        if (this.behind > BEHIND_S) throw new Error("this machine speaks more slowly than one talks");
        order.clip.rate = speaker.sampleRate;
        order.clip.samples = samples.slice(0, spokenLength(samples, speaker.sampleRate));
        this.keptBytes += order.clip.samples.byteLength;
        this.forgetOldest();
      }
      this.isMaking = false;
    } catch (reason) {
      this.fail(turn, reason);
    }
  }

  private mostUrgent(): Order | null {
    let best: Order | null = null;
    for (const order of this.orders.values()) if (order.clip.samples === null && (best === null || order.rank > best.rank)) best = order;
    return best;
  }

  private forgetOldest(): void {
    for (const [key, { clip }] of this.orders) {
      if (this.keptBytes <= KEPT_BYTES) return;
      if (clip.samples === null) continue;
      this.keptBytes -= clip.samples.byteLength;
      this.orders.delete(key);
    }
  }

  private count(bytes: number): void {
    const megabytes = Math.floor(bytes / BYTES_PER_MB);
    if (this.phase !== "loading" || megabytes === this.megabytes) return;
    this.megabytes = megabytes;
    this.onChange();
  }

  private fail(turn: number, reason: unknown): void {
    if (turn !== this.turn) return;
    console.warn("the voices: off, the captions stay", reason);
    this.stop("failed");
  }

  private stop(phase: "off" | "failed"): void {
    this.turn++;
    this.speaker?.dispose();
    this.speaker = null;
    this.orders.clear();
    this.keptBytes = 0;
    this.isMaking = false;
    this.behind = 0;
    this.used.clear();
    this.phase = phase;
    this.onChange();
  }
}

/** How many of `samples` are left without the silence behind them. */
function spokenLength(samples: Float32Array, rate: number): number {
  let end = samples.length;
  while (end > 0 && Math.abs(samples[end - 1]!) < SILENCE) end--;
  return Math.min(samples.length, end + Math.round(TAIL_S * rate));
}
