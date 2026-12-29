import { afterEach, describe, expect, it } from "vitest";
import * as THREE from "three";
import { SkidMarks } from "./engine-marks.ts";
import { GameAudio } from "./game-audio.ts";

/** A node, param or buffer that answers every call and every read with itself. */
const anything: object = new Proxy(function () {}, { get: (_target, key) => (key === Symbol.toPrimitive ? () => 0 : anything), apply: () => anything });

/** A page whose audio context runs the real `unlock` in node: `log` lists what the nodes that feed the speakers were set to and when the context was told to play and stop, in order. */
function page() {
  const entries: { node: object | null; text: string }[] = [];
  const note = (node: object | null, text: string): void => void entries.push({ node, text });
  const speakers = {};
  const feeds: object[] = [];
  let release = (): void => {};
  const gainNode = (): object => {
    let value = 1;
    const param = new Proxy({}, {
      get: (_target, key) => (key === "value" ? value : anything),
      set: (_target, key, to: number) => {
        if (key === "value") value = to;
        if (feeds.includes(node)) note(node, `speakers ${to}`);
        return true;
      },
    });
    const node: object = {
      gain: param,
      connect: (to: object) => {
        if (to !== speakers) return to;
        feeds.push(node);
        note(node, `speakers ${value}`);
        return to;
      },
      disconnect: () => void (feeds.includes(node) && feeds.splice(feeds.indexOf(node), 1)),
    };
    return node;
  };
  const createBuffer = (channels: number, length: number, sampleRate: number) => {
    const data = Array.from({ length: channels }, () => new Float32Array(length));
    return { length, sampleRate, duration: length / sampleRate, getChannelData: (channel: number) => data[channel], copyToChannel() {} };
  };
  const own = {
    sampleRate: 48000,
    currentTime: 0,
    destination: speakers,
    createBuffer,
    createGain: gainNode,
    resume: async () => note(null, "plays"),
    suspend: async () => {
      note(null, "told to stop");
      await new Promise<void>((resolve) => void (release = resolve));
    },
  };
  const context = new Proxy(own, { get: (target, key) => Reflect.get(target, key) ?? anything });
  class Player {
    addEventListener(): void {}
    removeEventListener(): void {}
    removeAttribute(): void {}
    pause(): void {}
    load(): void {}
  }
  const AudioContext = function (): object {
    return context;
  };
  Object.assign(globalThis, {
    window: { AudioContext, location: { search: "?voices=0" } },
    document: { visibilityState: "visible", addEventListener() {}, removeEventListener() {} },
    Audio: Player,
  });
  const audio = new GameAudio(new THREE.PerspectiveCamera(), false, new SkidMarks(1).wheels);
  // three's listener joins the speakers when it is made and is taken off them before anything plays: a node no longer joined is left out.
  const log = (): string[] => entries.filter(({ node }) => node === null || feeds.includes(node)).map(({ text }) => text);
  /** The context has stopped. */
  const stopped = (): void => release();
  return { audio, log, feeds, stopped };
}

afterEach(() => {
  for (const name of ["window", "document", "Audio"]) Reflect.deleteProperty(globalThis, name);
});

describe("given a bench that wants the sound made and not heard", () => {
  // mutation: sed -i 's/^    outlet.gain.value = this.muted ? 0 : 1;/    outlet.gain.value = 1;/' src/game/present/game-audio.ts
  // mutation: sed -i 's/^    if (!this.on) await context.suspend();//' src/game/present/game-audio.ts
  it("when it takes the sound, turns it on, off, on and off, and gives it back, then the one node before the speakers is at 0 before the sound first plays and until it has stopped for good: no burst between two blocks", async () => {
    const { audio, log, feeds, stopped } = page();
    void audio.mute(true);
    audio.setOn(true);
    audio.unlock();
    expect(feeds.length, "nodes that feed the speakers").toBe(1);
    expect(log().slice(0, 2).join(", "), "at 0 when it is joined to the speakers, before the sound plays").toBe("speakers 0, plays");
    audio.setOn(false);
    audio.setOn(true);
    audio.setOn(false);
    const given = audio.mute(false);
    expect(log().filter((entry) => entry === "plays").length, "times it played").toBe(2);
    await Promise.resolve();
    expect(log().includes("speakers 1"), "open while the sound is still stopping").toBe(false);
    stopped();
    await given;
    expect(log().at(-1), "opened once it has stopped").toBe("speakers 1");
    expect(log().filter((entry) => entry === "speakers 1").length, "times it was opened").toBe(1);
  });

  // mutation: sed -i 's/^    if (!this.muted) outlet.gain.value = 1;/    outlet.gain.value = 1;/' src/game/present/game-audio.ts
  it("when the next bench takes the sound while the last one's is still stopping, then the speakers stay shut", async () => {
    const { audio, log, stopped } = page();
    void audio.mute(true);
    audio.setOn(true);
    audio.unlock();
    audio.setOn(false);
    const given = audio.mute(false);
    void audio.mute(true);
    stopped();
    await given;
    expect(log().includes("speakers 0"), "shut").toBe(true);
    expect(log().includes("speakers 1"), "opened").toBe(false);
  });

  it("when a player turns his sound on with no bench, then the speakers are open from the start", () => {
    const { audio, log } = page();
    audio.setOn(true);
    audio.unlock();
    expect(log()[0]).toBe("speakers 1");
    expect(log().includes("speakers 0")).toBe(false);
  });
});
