import { setImmediate } from "node:timers/promises";
import { afterEach, describe, expect, it, vi } from "vitest";
import * as THREE from "three";
import { audioPage } from "./audio-page.test-util.ts";
import { DEFAULT_VOLUMES } from "./audio-mix.ts";
import { SkidMarks } from "./engine-marks.ts";
import { GameAudio } from "./game-audio.ts";
import type { WorldSong } from "./world-music.ts";

const FRAME = 0.1;
const HIGH = ["one", "two", "three", "four", "five"];
const GAME = "slow.mp3";

/** A place's music as one hears it who stands in the middle of it, `clock` seconds into the city's life. */
const inside = (clock: number): WorldSong => ({ place: 7, name: "The Pit", seed: 5, clock, claim: 1, gain: 1, cutoff: 18000, x: 0, z: 0 });

/** The tunes heard now, by file. */
const filesOf = (page: ReturnType<typeof audioPage>): string => page.heard().map(({ file }) => file).join(" ");

/** The game's sound switched on in a page with these songs, its own calm music playing; `run` lets `seconds` pass with `song` round him and calls `each` after every frame. */
async function playing({ high = HIGH, music = DEFAULT_VOLUMES.music, on = true, refuses = false, ranges = true } = {}) {
  const page = audioPage({ high, calm: ["slow"], refuses, ranges });
  const audio = new GameAudio(new THREE.PerspectiveCamera(), true, new SkidMarks(1).wheels);
  audio.setVolumes({ ...DEFAULT_VOLUMES, music });
  audio.setOn(on);
  audio.unlock();
  const run = async (seconds: number, song: ((passed: number) => WorldSong) | null, each: () => void = () => {}, rate = 1): Promise<void> => {
    for (let frame = 0; frame < Math.round(seconds / FRAME); frame++) {
      audio.frame(FRAME, [], null, rate, true, { place: "openworld", hour: 23, indoors: false, song: song?.(frame * FRAME * rate) ?? null });
      page.pass(FRAME);
      await setImmediate();
      each();
    }
  };
  await run(1, null);
  return { page, audio, run };
}

afterEach(() => void vi.unstubAllGlobals());

describe("given the game's music playing, and a place in the world with music of its own", () => {
  it("when the place goes on to its next song at once, then the game's own music does not come back in between", async () => {
    const { page, run } = await playing();
    await run(6, (passed) => inside(30 + passed));
    const before = filesOf(page);
    const heard = new Set<string>();
    await run(6, (passed) => inside(105 + passed), () => {
      for (const { file } of page.heard()) heard.add(file);
    });
    expect(heard.has(GAME), "the game's own").toBe(false);
    expect(filesOf(page), "another song").not.toBe(before);
  });

  it("when he goes there and away again, then the game's fades out, the place's comes in, the two are never heard together, and the game's goes on from the second it stopped at", async () => {
    const { page, run } = await playing();
    expect(filesOf(page), "at first").toBe(GAME);
    const together: string[] = [];
    const listen = (): void => {
      const files = page.heard().map(({ file }) => file);
      if (files.includes(GAME) && files.length > 1) together.push(files.join());
    };
    await run(6, (passed) => inside(30 + passed), listen);
    const there = page.heard();
    expect(there, "in the place").toHaveLength(1);
    expect(there[0]!.file, "one of the lively songs").not.toBe(GAME);
    await run(1.5, null, listen);
    const stoppedAt = page.heard().find(({ file }) => file === GAME)?.second;
    await run(4, null, listen);
    expect(filesOf(page), "back on the street").toBe(GAME);
    expect(page.heard()[0]!.second - (stoppedAt ?? 0), "it went on, not over again").toBeGreaterThan(3);
    expect(together, "frames with two tunes").toEqual([]);
  });

  it("when two machines stand in it at the same second of the city's life, one of them just come in, then both hear the same song at the same second", async () => {
    const first = await playing();
    await first.run(20, (passed) => inside(200 + passed));
    const [here] = first.page.heard();
    const second = await playing();
    await second.run(6, (passed) => inside(214 + passed));
    const [there] = second.page.heard();
    expect(there?.file).toBe(here?.file);
    expect(there?.second).toBeCloseTo(here?.second ?? 0, 0);
  });

  it("when a night goes by, then every song is played once before one comes again, and never more than two are fetched at a time", async () => {
    const { page, run } = await playing();
    const order: string[] = [];
    let most = 0;
    await run(105 * HIGH.length, (passed) => inside(passed), () => {
      most = Math.max(most, page.streaming().filter((file) => !file.endsWith(GAME)).length);
      const loudest = page.heard().sort((a, b) => b.loudness - a.loudness)[0]?.file;
      if (loudest !== undefined && loudest !== GAME && loudest !== order.at(-1)) order.push(loudest);
    });
    expect([...order].sort().join(" ")).toBe("five.mp3 four.mp3 one.mp3 three.mp3 two.mp3");
    expect(most, "songs at a time").toBeLessThanOrEqual(2);
  });

  it("when the walls let only the bass through, then only the bass is heard, and more quietly than inside", async () => {
    const { page, run } = await playing();
    await run(6, (passed) => inside(30 + passed));
    const [within] = page.heard();
    await run(3, (passed) => ({ ...inside(36 + passed), gain: 0.2, cutoff: 140 }));
    const [without] = page.heard();
    expect(without?.cutoff, "on the street").toBeCloseTo(140, 0);
    expect(within?.cutoff, "inside").toBeGreaterThan(10000);
    expect(without!.loudness).toBeLessThan(within!.loudness / 3);
  });

  it("when time runs slowly for a while, then the song neither jumps nor drags", async () => {
    const { page, run } = await playing();
    await run(6, (passed) => inside(30 + passed));
    const before = page.heard()[0]!.second;
    await run(8, (passed) => inside(36 + passed), undefined, 0.25);
    expect(page.heard()[0]!.second - before, "seconds of song in eight of his").toBeCloseTo(8, 0);
  });

  for (const { what, pace } of [{ what: "stands still for a clip", pace: 0 }, { what: "lags on a slow machine", pace: 0.8 }, { what: "runs twice as fast", pace: 2 }]) {
    it(`when the city's clock ${what}, then the song plays on at its own pace without a leap`, async () => {
      const { page, run } = await playing();
      await run(6, (passed) => inside(30 + passed));
      let before = page.heard()[0]!.second;
      let most = 0;
      let least = Infinity;
      await run(20, (passed) => inside(36 + passed * pace), () => {
        const { second } = page.heard()[0]!;
        most = Math.max(most, second - before);
        least = Math.min(least, second - before);
        before = second;
      });
      expect(least / FRAME, "its slowest frame").toBeGreaterThan(0.9);
      expect(most / FRAME, "its fastest").toBeLessThan(1.1);
    });
  }

  it("when the next song is asked for in the middle of one, then the old one is gone at once and none of its end is heard", async () => {
    const { page, run } = await playing();
    await run(6, (passed) => inside(30 + passed));
    const old = filesOf(page);
    const after: string[] = [];
    await run(5, (passed) => inside(105 + passed), () => void after.push(filesOf(page)));
    expect(after.slice(3).filter((files) => files.includes(old)), "frames with the old one").toEqual([]);
    expect(after.at(-1), "another").toMatch(/\.mp3$/);
  });

  it("when the browser refuses to play the place's songs, then the game's music plays on; after a tap that it takes, the place's is heard", async () => {
    const { page, audio, run } = await playing({ refuses: true });
    await run(8, (passed) => inside(30 + passed));
    expect(filesOf(page), "refused").toBe(GAME);
    page.allow();
    audio.unlock();
    await run(6, (passed) => inside(38 + passed));
    expect(page.heard(), "after a tap").toHaveLength(1);
    expect(filesOf(page), "after a tap").not.toBe(GAME);
  });

  it("when the server lets no song be sought until it is wholly there, then the song plays from its start instead of standing still, and goes to its second once it can", async () => {
    const { page, run } = await playing({ ranges: false });
    await run(8, (passed) => inside(50 + passed));
    const [early] = page.heard();
    expect(filesOf(page), "not the game's own").not.toBe(GAME);
    expect(early!.second, "how far it has played after 8 s").toBeGreaterThan(6);
    expect(early!.second).toBeLessThan(9);
    page.loadWhole();
    await run(2, (passed) => inside(58 + passed));
    expect(page.heard()[0]!.second, "once it is there").toBeCloseTo(60, 0);
  });

  it("when the sound goes off there and comes on again elsewhere, then the game's music is heard", async () => {
    const { page, audio, run } = await playing();
    await run(6, (passed) => inside(30 + passed));
    audio.setOn(false);
    await run(1, null);
    audio.setOn(true);
    await run(1, null);
    expect(filesOf(page)).toBe(GAME);
  });

  it("when its song comes on, then the notice names the song, who plays it and where", async () => {
    const { audio, page, run } = await playing();
    const told = audio.trackSerial;
    await run(6, (passed) => inside(30 + passed));
    expect(audio.trackSerial, "a notice").toBe(told + 1);
    expect(audio.nowPlaying).toBe(`Band – ${page.heard()[0]!.file.replace(".mp3", "")} · The Pit`);
  });

  it("when its songs cannot be fetched, then the game's music plays on", async () => {
    vi.spyOn(console, "warn").mockImplementation(() => {});
    const { page, run } = await playing({ high: ["missing-one", "missing-two"] });
    await run(8, (passed) => inside(30 + passed));
    expect(filesOf(page)).toBe(GAME);
  });

  for (const { off, options } of [{ off: "the music is at 0", options: { music: 0 } }, { off: "the sound is off", options: { on: false } }]) {
    it(`when ${off}, then nothing is heard there and nothing is fetched`, async () => {
      const { page, run } = await playing(options);
      await run(6, (passed) => inside(30 + passed));
      expect(page.heard()).toEqual([]);
      expect(page.streaming()).toEqual([]);
      expect(page.asked).toEqual([]);
    });
  }
});
