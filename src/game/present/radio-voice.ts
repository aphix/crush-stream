import { LANGUAGE } from "../kernel/constants.ts";
import { DEE_VOICE, voiceUrls, type VoiceName } from "./voice-model.ts";

/** What speaks: the model in its worker. */
export type Speaker = {
  readonly sampleRate: number;
  synth(text: string, options: { voice: string }): Promise<Float32Array>;
  dispose(): void;
};
/** Loads the speaker, telling how many bytes are there so far. */
type SpeakerLoader = (onBytes: (loaded: number) => void) => Promise<Speaker>;

/** A line spoken: whose story it is, and its sound. */
export type VoiceLine = { readonly key: number; readonly samples: Float32Array; readonly rate: number };

/** The switch: `failed` until it is switched off and on again. */
type VoicePhase = "off" | "loading" | "on" | "failed";

const BYTES_PER_MB = 1e6;

/** Phonon from our own server, in a worker of its own, kept by the browser (`phonon-tts` does all three). One thread: more need page headers the site does not send. */
async function loadPhonon(onBytes: (loaded: number) => void): Promise<Speaker> {
  // Not imported above: nobody who leaves the voice off is to load any of it.
  const { PhononTTS } = await import("phonon-tts");
  const urls = voiceUrls(import.meta.env?.BASE_URL ?? "/");
  const loaded = new Map<string, number>();
  return PhononTTS.load({
    lang: LANGUAGE,
    model: { weights: { q8: urls.model }, tokenizer: urls.tokenizer, config: urls.config, voices: urls.voices, defaultVoice: DEE_VOICE },
    device: "cpu",
    threads: 1,
    onProgress: (progress) => {
      loaded.set(progress.file, progress.loaded);
      onBytes([...loaded.values()].reduce((sum, bytes) => sum + bytes, 0));
    },
  });
}

/** The spoken voice of the pirate radio. Nothing of it is loaded before it is switched on; whatever goes wrong leaves the captions as they are without it. */
export class RadioVoice {
  phase: VoicePhase = "off";
  /** Whole megabytes there so far, while it loads. */
  megabytes = 0;
  /** The last line made; null before the first. */
  line: VoiceLine | null = null;
  private readonly load: SpeakerLoader;
  private readonly onChange: () => void;
  private speaker: Speaker | null = null;
  /** The load under way. It cannot be broken off: switched off and on again, the voice waits for the same one. */
  private loading: Promise<Speaker> | null = null;
  private asked = -1;
  /** Lines in a row that took longer to make than to say. */
  private slowLines = 0;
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

  /** Has `text` spoken by `voice` as the line of story `key`, once a story. */
  ask(key: number, text: string, voice: VoiceName): void {
    if (this.speaker === null || key === this.asked) return;
    this.asked = key;
    void this.speak(this.speaker, key, text, voice);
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

  private async speak(speaker: Speaker, key: number, text: string, voice: VoiceName): Promise<void> {
    const { turn } = this;
    try {
      const from = performance.now();
      const samples = await speaker.synth(text, { voice });
      if (turn !== this.turn) return;
      // One slow line may have waited for the file of a voice not used before.
      this.slowLines = performance.now() - from > (samples.length / speaker.sampleRate) * 1000 ? this.slowLines + 1 : 0;
      if (this.slowLines > 1) throw new Error("this machine speaks more slowly than one talks");
      this.line = { key, samples, rate: speaker.sampleRate };
    } catch (reason) {
      this.fail(turn, reason);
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
    console.warn("the radio's voice: off, the captions stay", reason);
    this.stop("failed");
  }

  private stop(phase: "off" | "failed"): void {
    this.turn++;
    this.speaker?.dispose();
    this.speaker = null;
    this.line = null;
    this.asked = -1;
    this.slowLines = 0;
    this.phase = phase;
    this.onChange();
  }
}
