import { afterEach, describe, expect, it, vi } from "vitest";
import { RadioVoice, type Speaker } from "./radio-voice.ts";

const RATE = 24000;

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

/** A voice whose loads the test ends itself, and that speaks a second for each line in `spokenMs`. */
function voiceOf({ spokenMs = 100 } = {}) {
  const loads: ReturnType<typeof pendingLoad>[] = [];
  const said: string[] = [];
  let bytes: (loaded: number) => void = () => {};
  let disposed = 0;
  let now = 0;
  vi.spyOn(performance, "now").mockImplementation(() => now);
  const speaker: Speaker = {
    sampleRate: RATE,
    synth: async (text, { voice }) => {
      said.push(`${voice}: ${text}`);
      now += spokenMs;
      return new Float32Array(RATE);
    },
    dispose: () => void disposed++,
  };
  const changes: string[] = [];
  const voice: RadioVoice = new RadioVoice(
    () => void changes.push(`${voice.phase} ${voice.megabytes}`),
    (onBytes) => {
      bytes = onBytes;
      const load = pendingLoad();
      loads.push(load);
      return load.promise;
    },
  );
  const settle = async (): Promise<void> => {
    for (let n = 0; n < 6; n++) await Promise.resolve();
  };
  return { voice, loads, said, changes, speaker, settle, load: (loaded: number) => bytes(loaded), disposed: () => disposed };
}

afterEach(() => void vi.restoreAllMocks());

describe("given the radio's voice switched off", () => {
  it("when a story comes on, then nothing is loaded and nothing said", () => {
    const { voice, loads } = voiceOf();
    voice.set(false);
    voice.ask(1, "Word is.", "freya");
    expect([loads.length, voice.phase, voice.line]).toEqual([0, "off", null]);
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

describe("given the radio's voice switched on", () => {
  it("when a story is asked for again and again, then it is spoken once, in the voice asked for", async () => {
    const { voice, loads, said, speaker, settle } = voiceOf();
    voice.set(true);
    loads[0]!.resolve(speaker);
    await settle();
    for (let n = 0; n < 3; n++) voice.ask(7, "Word is.", "freya");
    await settle();
    expect(said).toEqual(["freya: Word is."]);
    expect([voice.line?.key, voice.line?.samples.length, voice.line?.rate]).toEqual([7, 24000, 24000]);
  });

  it("when the model does not come, or the machine speaks two lines more slowly than one talks, then it has failed, says so once in the console, and loads anew once it is switched off and on", async () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    const { voice, loads, speaker, settle, disposed } = voiceOf({ spokenMs: 1500 });
    voice.set(true);
    loads[0]!.reject(new Error("no such file"));
    await settle();
    expect([voice.phase, warn.mock.calls.length], "no model").toEqual(["failed", 1]);
    voice.set(false);
    voice.set(true);
    loads[1]!.resolve(speaker);
    await settle();
    voice.ask(1, "Word is.", "freya");
    await settle();
    expect([voice.phase, voice.line?.key], "one slow line").toEqual(["on", 1]);
    voice.ask(2, "Word is.", "freya");
    await settle();
    expect([voice.phase, voice.line, disposed(), warn.mock.calls.length], "too slow").toEqual(["failed", null, 1, 2]);
  });
});
