import { afterEach, describe, expect, it, vi } from "vitest";
import { CityVoice, RANK, type Speaker } from "./city-voice.ts";

const RATE = 24000;
/** The silence left behind a line (samples). */
const TAIL = 0.06 * RATE;

/** A load under way, ended from outside. */
function pendingLoad() {
  let resolve: (speaker: Speaker) => void = () => {};
  let reject: (reason: Error) => void = () => {};
  const promise = new Promise<Speaker>((yes, no) => {
    resolve = yes;
    reject = no;
  });
  return { promise, resolve, reject };
}

/** The voices, whose loads the test ends itself, and that speak half a second and are silent another half for each line, made in `spokenMs`. */
function voiceOf({ spokenMs = 100 } = {}) {
  const loads: ReturnType<typeof pendingLoad>[] = [];
  const said: string[] = [];
  let bytes: (loaded: number) => void = () => {};
  let disposed = 0;
  let now = 0;
  vi.spyOn(performance, "now").mockImplementation(() => now);
  const speaker: Speaker = {
    sampleRate: RATE,
    synth: async (text, { voice, seed }) => {
      said.push(seed === undefined ? `${voice}: ${text}` : `${voice} ${seed}: ${text}`);
      now += spokenMs;
      return new Float32Array(RATE).fill(0.3, 0, RATE / 2);
    },
    dispose: () => void disposed++,
  };
  const changes: string[] = [];
  const voice: CityVoice = new CityVoice(
    () => void changes.push(`${voice.phase} ${voice.megabytes}`),
    (onBytes) => {
      bytes = onBytes;
      const load = pendingLoad();
      loads.push(load);
      return load.promise;
    },
  );
  const settle = async (): Promise<void> => {
    for (let n = 0; n < 40; n++) await Promise.resolve();
  };
  const takes = (ms: number): void => void (spokenMs = ms);
  return { voice, loads, said, changes, speaker, settle, takes, load: (loaded: number) => bytes(loaded), disposed: () => disposed };
}

afterEach(() => void vi.restoreAllMocks());

describe("given the city's voices switched off", () => {
  it("when somebody has something to say, then nothing is loaded and nothing said", () => {
    const { voice, loads } = voiceOf();
    voice.set(false);
    const clip = voice.ask("Word is.", "freya", RANK.story);
    expect([loads.length, voice.phase, clip.samples]).toEqual([0, "off", null]);
  });

  it("when it is switched on, then the model is loaded once, the megabytes are told as they come, and it is on when all is there", async () => {
    const { voice, loads, changes, speaker, settle, load } = voiceOf();
    voice.set(true);
    voice.set(true);
    load(900_000);
    load(12_400_000);
    load(12_900_000);
    loads[0]!.resolve(speaker);
    await settle();
    expect(loads.length, "loads").toBe(1);
    expect(changes).toEqual(["loading 0", "loading 12", "on 12"]);
  });

  it("when it is switched off again while it loads, then what comes later is let go", async () => {
    const { voice, loads, speaker, settle, disposed } = voiceOf();
    voice.set(true);
    voice.set(false);
    loads[0]!.resolve(speaker);
    await settle();
    expect([voice.phase, disposed()]).toEqual(["off", 1]);
  });

  it("when it is switched off and on again and again while it loads, then it is loaded once, and on when that is there", async () => {
    const { voice, loads, speaker, settle, disposed } = voiceOf();
    voice.set(true);
    for (let n = 0; n < 5; n++) {
      voice.set(false);
      voice.set(true);
    }
    expect(loads.length, "loads").toBe(1);
    loads[0]!.resolve(speaker);
    await settle();
    expect([voice.phase, disposed()]).toEqual(["on", 0]);
  });
});

describe("given the city's voices switched on", () => {
  it("when a line is asked for again and again, then it is made once, in the voice asked for, without the silence behind it", async () => {
    const { voice, loads, said, speaker, settle } = voiceOf();
    voice.set(true);
    loads[0]!.resolve(speaker);
    await settle();
    const first = voice.ask("Word is.", "freya", RANK.story);
    await settle();
    const again = voice.ask("Word is.", "freya", RANK.story);
    await settle();
    expect(said).toEqual(["freya: Word is."]);
    expect(again, "the same clip").toBe(first);
    expect(first.samples?.length).toBe(RATE / 2 + TAIL);
    expect(first.rate).toBe(RATE);
  });

  it("when a cry is asked for while others wait to be made, then it is the next, before the story, and what is made ahead comes last", async () => {
    const { voice, loads, said, speaker, settle } = voiceOf();
    voice.set(true);
    loads[0]!.resolve(speaker);
    await settle();
    voice.ask("Oof!", "delia", RANK.ahead);
    voice.ask("Ugg!", "delia", RANK.ahead);
    voice.ask("Word is.", "freya", RANK.story);
    voice.ask("Ouch!", "micah", RANK.cry, 1);
    await settle();
    expect(said).toEqual(["delia: Oof!", "micah 1: Ouch!", "freya: Word is.", "delia: Ugg!"]);
  });

  it("when more has been said than is kept, then the line not asked for the longest is made anew, and one asked for since is not", async () => {
    const { voice, loads, said, speaker, settle } = voiceOf();
    voice.set(true);
    loads[0]!.resolve(speaker);
    await settle();
    voice.ask("first", "delia", RANK.cry);
    voice.ask("second", "delia", RANK.cry);
    await settle();
    voice.ask("first", "delia", RANK.cry);
    const bytes = (RATE / 2 + TAIL) * Float32Array.BYTES_PER_ELEMENT;
    for (let line = 0; line < Math.floor(12e6 / bytes) - 1; line++) {
      voice.ask(`line ${line}`, "delia", RANK.cry);
      await settle();
    }
    const before = said.length;
    voice.ask("first", "delia", RANK.cry);
    await settle();
    expect(said.length - before, "kept").toBe(0);
    voice.ask("second", "delia", RANK.cry);
    await settle();
    expect(said.slice(before)).toEqual(["delia: second"]);
  });

  it("when the model does not come, or the machine falls more than four seconds behind what people say, then it has failed, says so once in the console, and loads anew once it is switched off and on", async () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    const { voice, loads, speaker, settle, disposed } = voiceOf({ spokenMs: 3000 });
    voice.set(true);
    loads[0]!.reject(new Error("no such file"));
    await settle();
    expect([voice.phase, warn.mock.calls.length], "no model").toEqual(["failed", 1]);
    voice.set(false);
    voice.set(true);
    loads[1]!.resolve(speaker);
    await settle();
    for (const text of ["Word is.", "Word is, again.", "And again."]) voice.ask(text, "freya", RANK.story);
    await settle();
    expect(voice.phase, "four seconds behind").toBe("on");
    voice.ask("And once more.", "freya", RANK.story);
    await settle();
    expect([voice.phase, disposed(), warn.mock.calls.length], "too slow").toEqual(["failed", 1, 2]);
  });

  it("when the files of three voices are slow to come, and the machine is busy for three lines and then quick again, then the voices stay on", async () => {
    const { voice, loads, speaker, settle, takes } = voiceOf({ spokenMs: 9000 });
    voice.set(true);
    loads[0]!.resolve(speaker);
    await settle();
    for (const name of ["freya", "delia", "easton"] as const) voice.ask("Ouch!", name, RANK.cry);
    await settle();
    for (let round = 0; round < 3; round++) {
      takes(2000);
      for (let line = 0; line < 3; line++) voice.ask(`Slow ${round} ${line}.`, "freya", RANK.story);
      await settle();
      takes(100);
      for (let line = 0; line < 4; line++) voice.ask(`Quick ${round} ${line}.`, "freya", RANK.story);
      await settle();
    }
    expect(voice.phase).toBe("on");
  });
});
