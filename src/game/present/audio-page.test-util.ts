import { vi } from "vitest";

/** A song's file as the page's `<audio>` elements play it: this long (s). */
const SONG_SECONDS = 120;

class Param {
  value: number;
  constructor(value: number) {
    this.value = value;
  }
  setTargetAtTime(value: number): void {
    this.value = value;
  }
  setValueAtTime(value: number): void {
    this.value = value;
  }
  linearRampToValueAtTime(value: number): void {
    this.value = value;
  }
  exponentialRampToValueAtTime(value: number): void {
    this.value = value;
  }
  cancelScheduledValues(): void {}
}

/** Any node of the graph: what it is connected to, and the settings a sound passes on its way. */
class PageNode {
  readonly outputs = new Set<PageNode>();
  readonly gain = new Param(1);
  readonly frequency = new Param(Infinity);
  readonly pan = new Param(0);
  readonly Q = new Param(1);
  readonly detune = new Param(0);
  readonly playbackRate = new Param(1);
  readonly delayTime = new Param(0);
  readonly threshold = new Param(0);
  readonly knee = new Param(0);
  readonly ratio = new Param(1);
  readonly attack = new Param(0);
  readonly release = new Param(0);
  type = "";
  buffer: unknown = null;
  /** What made it (`createGain`): a filter's gain is in dB and no volume. */
  readonly maker: string;
  constructor(maker = "") {
    this.maker = maker;
  }
  connect(to: PageNode): PageNode {
    this.outputs.add(to);
    return to;
  }
  disconnect(): void {
    this.outputs.clear();
  }
  addEventListener(): void {}
  removeEventListener(): void {}
  start(): void {}
  stop(): void {}
}

/** An `<audio>` element whose file is there at once, and plays as the page's time passes. As in a browser, a jump past what is seekable ends at the last second that is, and while it seeks it stands. */
class PageSong extends EventTarget {
  src = "";
  preload = "";
  crossOrigin: string | null = null;
  preservesPitch = true;
  playbackRate = 1;
  paused = true;
  seeking = false;
  private at = 0;
  /** The last second it can jump to. */
  lastSeekable: () => number = () => this.duration;
  error: { message: string } | null = null;
  readonly duration = SONG_SECONDS;
  private loaded = "";
  /** The browser wants a tap before this one may play. */
  isRefused: () => boolean = () => false;
  get currentTime(): number {
    return this.at;
  }
  set currentTime(second: number) {
    this.at = Math.min(second, this.lastSeekable());
    this.seeking = true;
  }
  get seekable(): Pick<TimeRanges, "length" | "start" | "end"> {
    return { length: 1, start: () => 0, end: () => this.lastSeekable() };
  }
  /** `seconds` pass. */
  pass(seconds: number): void {
    if (this.seeking) this.seeking = false;
    else if (!this.paused) this.at += seconds * this.playbackRate;
  }
  async play(): Promise<void> {
    if (this.isRefused()) throw new DOMException("play() needs a tap", "NotAllowedError");
    this.paused = false;
    this.load();
  }
  pause(): void {
    this.paused = true;
  }
  load(): void {
    if (this.src === this.loaded) return;
    this.loaded = this.src;
    this.at = 0;
    queueMicrotask(() => this.arrive());
  }
  removeAttribute(): void {
    this.src = "";
  }
  private arrive(): void {
    if (!this.src.endsWith(".mp3")) return;
    for (const type of this.src.includes("missing") ? ["error"] : ["loadedmetadata", "canplay"]) this.dispatchEvent(new Event(type));
  }
}

/** One tune as it reaches the speakers: its file, how loud (0 silent), the lowest cutoff on its way (Hz) and the second it is at. */
type Heard = { file: string; loudness: number; cutoff: number; second: number };

const TRACK = { artist: "Band", attribution: [], links: [] };

/**
 * A browser page with sound in it, for `GameAudio` to run in under Node: every `<audio>` element's way to the speakers can be read (`heard`).
 * `high` and `calm` name the songs of either station; a file named `missing…` never loads. `refuses`: only the first element may play, until `allow`. `ranges` false: the server answers no byte ranges, so nothing can be sought until `loadWhole`.
 */
export function audioPage({ high, calm, refuses = false, ranges = true }: { high: readonly string[]; calm: readonly string[]; refuses?: boolean; ranges?: boolean }) {
  let refused = refuses;
  let isSeekable = ranges;
  const destination = new PageNode();
  const songs: { song: PageSong; node: PageNode }[] = [];
  const made: PageSong[] = [];
  const asked: string[] = [];
  const own: Record<string, unknown> = {
    destination,
    currentTime: 0,
    sampleRate: 48000,
    state: "running",
    listener: new PageNode(),
    resume: async () => {},
    suspend: async () => {},
    close: async () => {},
    createMediaElementSource: (song: PageSong) => {
      const node = new PageNode();
      songs.push({ song, node });
      return node;
    },
    createBuffer: (channels: number, length: number, sampleRate: number) => {
      const data = Array.from({ length: channels }, () => new Float32Array(length));
      return { length, sampleRate, duration: length / sampleRate, numberOfChannels: channels, getChannelData: (channel: number) => data[channel], copyToChannel() {} };
    },
  };
  const context = new Proxy(own, { get: (target, key) => target[String(key)] ?? (String(key).startsWith("create") ? () => new PageNode(String(key)) : undefined) });
  const manifest = {
    tracks: [...high.map((name) => ({ ...TRACK, file: `${name}.mp3`, title: name, station: "high" })), ...calm.map((name) => ({ ...TRACK, file: `${name}.mp3`, title: name, station: "calm" }))],
  };
  vi.stubGlobal("window", { AudioContext: function () { return context; }, location: { search: "?voices=0" } });
  vi.stubGlobal("document", { visibilityState: "visible", addEventListener() {}, removeEventListener() {} });
  vi.stubGlobal("Audio", class extends PageSong {
    constructor() {
      super();
      if (made.length > 0) this.isRefused = () => refused;
      this.lastSeekable = () => (isSeekable ? this.duration : 0);
      made.push(this);
    }
  });
  vi.stubGlobal("fetch", async (url: string) => {
    asked.push(url);
    return new Response(JSON.stringify(manifest));
  });
  return {
    /** The page's requests so far, for the list of songs. */
    asked,
    /** From now on the browser lets every element play. */
    allow(): void {
      refused = false;
    },
    /** Every song is there to its end, and can be sought. */
    loadWhole(): void {
      isSeekable = true;
    },
    /** The songs streaming now, playing or not. */
    streaming: (): string[] => made.filter((song) => song.src.endsWith(".mp3")).map((song) => song.src),
    /** `seconds` pass for what plays. */
    pass(seconds: number): void {
      for (const song of made) song.pass(seconds);
    },
    /** What comes out of the speakers, silent tunes left out. */
    heard(): Heard[] {
      return songs.flatMap(({ song, node }) => {
        if (song.paused || !song.src.endsWith(".mp3")) return [];
        const way = wayOut(node, destination);
        return way.loudness > 0 ? [{ file: song.src.split("/").pop()!, second: song.currentTime, ...way }] : [];
      });
    },
  };
}

/** What becomes of a sound from `node` to `end`: along the way that lets the most pitches through, of those the loudest. */
function wayOut(node: PageNode, end: PageNode): { loudness: number; cutoff: number } {
  if (node === end) return { loudness: 1, cutoff: Infinity };
  let best = { loudness: 0, cutoff: Infinity };
  for (const output of node.outputs) {
    const on = wayOut(output, end);
    if (on.loudness > 0 && (best.loudness === 0 || on.cutoff > best.cutoff || (on.cutoff === best.cutoff && on.loudness > best.loudness))) best = on;
  }
  return { loudness: best.loudness * (node.maker === "createGain" ? node.gain.value : 1), cutoff: Math.min(best.cutoff, node.type === "lowpass" ? node.frequency.value : Infinity) };
}
