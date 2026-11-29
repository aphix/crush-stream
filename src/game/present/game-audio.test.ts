import { describe, expect, it } from "vitest";
import * as THREE from "three";
import { firstMismatch } from "../kernel/compare-arrays.test-util.ts";
import { FRAME_HZ } from "../kernel/constants.ts";
import { BUS_FULL, busGain, DUCK, duckGain, engineBusGain, musicGain, TRIM_SLIDER, VOICES, type Volumes } from "./audio-mix.ts";
import { GameAudio, type AmbientScene, type UiName } from "./game-audio.ts";
import type { HitEvent } from "./hit-sound.ts";

/** A player standing in for `MusicPlayer`: counts what the audio asks of it. */
class PlayerStub {
  plays = 0;
  pauses = 0;
  play(): void {
    this.plays++;
  }
  pause(): void {
    this.pauses++;
  }
}

/** A bus that keeps the last target its gain was sent to. */
function bus() {
  const sent = { last: NaN, count: 0 };
  return { sent, gain: { setTargetAtTime: (value: number) => void ((sent.last = value), sent.count++) } };
}

const SCENE: AmbientScene = { place: "track", hour: 13, speed: 0, indoors: false };
const FRAME = 1 / FRAME_HZ;
/** The ambient bus at the World slider's 0.35: the trim it had before it had a slider. */
const AMBIENT = busGain(TRIM_SLIDER, BUS_FULL.ambient);
/** Every slider at the default, each of these moved alone in the rows below. */
const SLIDERS: Volumes = { music: 0.4, engines: 0.5, crashes: 0.35, world: 0.35, interface: 0.25 };

/** The audio as `unlock` leaves it, audio on, its voices swapped for stubs that count what they are asked. */
function unlocked(desktop = true) {
  (globalThis as { document?: unknown }).document ??= { visibilityState: "visible", addEventListener() {}, removeEventListener() {} };
  const camera = new THREE.PerspectiveCamera();
  const audio = new GameAudio(camera, desktop);
  const player = new PlayerStub();
  const now = { t: 0 };
  const buses = { music: bus(), engine: bus(), ambient: bus(), hits: bus(), ui: bus() };
  const heard: { e: HitEvent; at: number[] }[] = [];
  const ui: UiName[] = [];
  const motor = { update: () => false, playerLevel: 0, releaseVoices() {}, dispose() {} };
  Object.assign(audio, {
    context: { get currentTime() { return now.t; } },
    musicBus: buses.music,
    engineBus: buses.engine,
    ambientBus: buses.ambient,
    slowmoFilter: { frequency: { setTargetAtTime() {} } },
    music: player,
    motor,
    hits: { hit: (e: HitEvent, lx: number, ly: number, lz: number) => void heard.push({ e: { ...e }, at: [lx, ly, lz] }), scrape() {}, frame() {}, dispose() {} },
    ambient: { set() {}, frame() {}, dispose() {} },
    ui: { play: (name: UiName) => void ui.push(name), dispose() {} },
    on: true,
  });
  return { audio, player, now, buses, heard, ui, camera };
}

/** `unlocked()` with the hit and ui buses wired too (a hit then also starts its thump, which this stub context cannot make). */
function unlockedWithAllBuses() {
  const made = unlocked();
  Object.assign(made.audio, { hitBus: made.buses.hits, uiBus: made.buses.ui });
  return made;
}

/** A hit of `impulse` at the listener (the camera stands at the origin), or `away` m along x. */
const hit = (impulse: number, away = 0): HitEvent => ({ impulse, x: away, y: 0, z: 0, a: "steel", b: "steel" });

describe("given the audio on, with a music player", () => {
  const testCases = [
    { it: "when the music slider goes to 0, then the player pauses (no streaming, the playlist holds its place)", from: 0.4, to: 0, expectedPlays: 0, expectedPauses: 1 },
    { it: "when the music slider comes back up from 0, then the player plays again", from: 0, to: 0.4, expectedPlays: 1, expectedPauses: 0 },
  ] as const;
  for (const c of testCases) {
    it(c.it, () => {
      const { audio, player } = unlocked();
      Object.assign(audio, { musicLevel: c.from });
      audio.setVolumes({ ...SLIDERS, music: c.to });
      expect(player.plays, "plays").toBe(c.expectedPlays);
      expect(player.pauses, "pauses").toBe(c.expectedPauses);
    });
  }
});

describe("given the volume sliders", () => {
  const BUSES = ["music", "engine", "hits", "ui", "ambient"] as const;
  const snapshot = (buses: ReturnType<typeof unlocked>["buses"]): number[] => BUSES.map((name) => buses[name].sent.last);
  const gains = (v: Volumes) => [musicGain(v.music, 1, 1), engineBusGain(v.engines), busGain(v.crashes, BUS_FULL.hits), busGain(v.interface, BUS_FULL.ui), busGain(v.world, BUS_FULL.ambient)];

  it("when all five are set, then each bus follows its own slider", () => {
    const { audio, buses } = unlockedWithAllBuses();
    audio.setVolumes(SLIDERS);
    expect(firstMismatch(snapshot(buses), gains(SLIDERS))).toBeUndefined();
  });

  const moves = [
    { slider: "music", to: 0.2, bus: 0 },
    { slider: "engines", to: 1, bus: 1 },
    { slider: "crashes", to: 0.9, bus: 2 },
    { slider: "interface", to: 0.7, bus: 3 },
    { slider: "world", to: 0.05, bus: 4 },
  ] as const;
  for (const m of moves) {
    it(`when only the ${m.slider} slider moves, then only its bus changes and the other four keep their gains`, () => {
      const { audio, buses } = unlockedWithAllBuses();
      audio.setVolumes(SLIDERS);
      const before = snapshot(buses);
      const next = { ...SLIDERS, [m.slider]: m.to };
      audio.setVolumes(next);
      const after = snapshot(buses);
      expect(after[m.bus], `the ${m.slider} bus`).toBeCloseTo(gains(next)[m.bus]!, 9);
      expect(after[m.bus], `the ${m.slider} bus moved`).not.toBeCloseTo(before[m.bus]!, 3);
      for (let k = 0; k < BUSES.length; k++) if (k !== m.bus) expect(after[k], `the ${BUSES[k]} bus`).toBe(before[k]);
    });
  }

  it("when crashes, world and interface sit at 0.35, then their buses are the trims they had before they had sliders: hits 0.42, ambient 0.09, ui 0.18", () => {
    expect(busGain(TRIM_SLIDER, BUS_FULL.hits)).toBeCloseTo(0.42, 12);
    expect(busGain(TRIM_SLIDER, BUS_FULL.ambient)).toBeCloseTo(0.09, 12);
    expect(busGain(TRIM_SLIDER, BUS_FULL.ui)).toBeCloseTo(0.18, 12);
  });

  it("when a slider is 0, then its bus is silent, and a wild one is clamped to 0..1", () => {
    expect(busGain(0, BUS_FULL.hits)).toBe(0);
    expect(busGain(-3, BUS_FULL.ui)).toBe(0);
    expect(busGain(9, BUS_FULL.ambient)).toBe(BUS_FULL.ambient);
    const { audio, buses } = unlockedWithAllBuses();
    audio.setVolumes({ ...SLIDERS, crashes: 0, world: 0, interface: 0 });
    expect([buses.hits.sent.last, buses.ui.sent.last, buses.ambient.sent.last]).toEqual([0, 0, 0]);
  });

  it("when Crashes is 0 and a 40 m/s hit lands, then the music is still pulled down (the hit bus itself is silent, above): the duck is about the crash, not its loudness", () => {
    const { audio, buses } = unlocked();
    audio.setVolumes({ ...SLIDERS, crashes: 0 });
    audio.hit(hit(40));
    expect(buses.music.sent.last, "music ducked").toBeCloseTo(musicGain(SLIDERS.music, 1, duckGain(1, DUCK.musicDb)), 9);
  });
});

describe("given a big hit, then a quiet stretch", () => {
  it("when a 40 m/s hit lands, then the music is pulled 6 dB and the ambience 4.5 dB at once, and both are back to full within 4 s", () => {
    const { audio, buses } = unlocked();
    audio.setVolumes(SLIDERS);
    audio.hit(hit(40));
    expect(buses.music.sent.last, "music ducked").toBeCloseTo(musicGain(0.4, 1, duckGain(1, DUCK.musicDb)), 9);
    expect(buses.ambient.sent.last, "ambience ducked").toBeCloseTo(AMBIENT * duckGain(1, DUCK.ambientDb), 9);
    for (let f = 0; f < 240; f++) audio.frame(FRAME, [], null, 1, true, SCENE);
    expect(buses.music.sent.last, "music back").toBeCloseTo(musicGain(0.4, 1, 1), 9);
    expect(buses.ambient.sent.last, "ambience back").toBeCloseTo(AMBIENT, 9);
  });

  it("when a 10 m/s hit lands, then the duck is shallower than a 40 m/s one's", () => {
    const small = unlocked();
    small.audio.hit(hit(10));
    const big = unlocked();
    big.audio.hit(hit(40));
    expect(small.buses.ambient.sent.last).toBeGreaterThan(big.buses.ambient.sent.last);
  });

  it("when a touch of 2 m/s lands, then it is heard and ducks nothing", () => {
    const { audio, buses, heard } = unlocked();
    audio.hit(hit(2));
    expect(heard.length).toBe(1);
    expect(buses.ambient.sent.last).toBe(AMBIENT);
  });

  it("when a 40 m/s hit lands 500 m away, then it is dropped: not played, no duck", () => {
    const { audio, buses, heard } = unlocked();
    audio.hit(hit(40, 500));
    expect(heard.length).toBe(0);
    expect(buses.ambient.sent.count).toBe(0);
  });

  it("when the same 40 m/s hit lands 60 m away, then it ducks by what is heard there: shallower than beside the listener", () => {
    const near = unlocked();
    near.audio.hit(hit(40));
    const far = unlocked();
    far.audio.hit(hit(40, 60));
    expect(far.heard.length, "still played").toBe(1);
    expect(far.buses.ambient.sent.last).toBeGreaterThan(near.buses.ambient.sent.last);
  });

  it("when the game pauses with no engine voice ticking, then the ambient bed dims at once, and comes back when it runs again", () => {
    const { audio, buses } = unlocked();
    audio.frame(FRAME, [], null, 1, false, SCENE);
    expect(buses.ambient.sent.last).toBeCloseTo(AMBIENT * 0.35, 9);
    audio.frame(FRAME, [], null, 1, true, SCENE);
    expect(buses.ambient.sent.last).toBeCloseTo(AMBIENT, 9);
  });
});

describe("given the hit bus's voice budget", () => {
  it("when twelve equal hits land in a tenth of a second, then ten reach the hit voices on a desktop and six on a phone; a much harder one is let in", () => {
    const desktop = unlocked(true);
    for (let k = 0; k < 12; k++) desktop.audio.hit(hit(10));
    expect(desktop.heard.length).toBe(VOICES.hitsDesktop);
    desktop.audio.hit(hit(40));
    expect(desktop.heard.length, "a harder hit displaces the weakest").toBe(VOICES.hitsDesktop + 1);
    const phone = unlocked(false);
    for (let k = 0; k < 12; k++) phone.audio.hit(hit(10));
    expect(phone.heard.length).toBe(VOICES.hitsPhone);
  });

  it("when they have ended, then the budget is free again", () => {
    const { audio, heard, now } = unlocked(false);
    for (let k = 0; k < 8; k++) audio.hit(hit(10));
    now.t = 2;
    for (let k = 0; k < 8; k++) audio.hit(hit(10));
    expect(heard.length).toBe(2 * VOICES.hitsPhone);
  });

  it("when a hit is heard, then it is given the listener's place", () => {
    const { audio, heard, camera } = unlocked();
    camera.position.set(7, 8, 9);
    camera.updateMatrixWorld();
    audio.hit(hit(10));
    expect(heard[0]!.at).toEqual([7, 8, 9]);
  });
});

describe("given the UI bus", () => {
  it("when three cues come at once, then two sound; a third a second later does", () => {
    const { audio, ui, now } = unlocked();
    audio.playUi("select");
    audio.playUi("confirm");
    audio.playUi("back");
    expect(ui).toEqual(["select", "confirm"]);
    now.t = 1;
    audio.playUi("back");
    expect(ui).toEqual(["select", "confirm", "back"]);
  });
});

describe("given the audio on, its context recording the tones it is asked for", () => {
  it("when a hard hit, a second like it in the same instant and later a tap land at the listener, then the pair starts one tone and the tap another, each falling from 65 to 28 Hz into the hit bus, the tap's the fainter", () => {
    const { audio, now } = unlocked();
    const tones: { from: number; to: number }[] = [];
    const levels: { level: number; into: unknown }[] = [];
    const hitBus = {};
    Object.assign(audio, {
      hitBus,
      context: {
        get currentTime() {
          return now.t;
        },
        createOscillator() {
          const tone = { from: 0, to: 0 };
          tones.push(tone);
          return { frequency: { setValueAtTime: (hz: number) => void (tone.from = hz), exponentialRampToValueAtTime: (hz: number) => void (tone.to = hz) }, connect: (node: unknown) => node, start() {}, stop() {} };
        },
        createGain() {
          const sent = { level: 0, into: null as unknown };
          levels.push(sent);
          return { gain: { setValueAtTime: (level: number) => void (sent.level = level), exponentialRampToValueAtTime() {} }, connect: (node: unknown) => void (sent.into = node) };
        },
      },
    });
    audio.hit(hit(20));
    audio.hit(hit(20));
    now.t = 2;
    audio.hit(hit(2));
    expect(tones.length, "one tone for the pair, one for the tap").toBe(2);
    for (const tone of tones) {
      expect(tone.from, "starts at (Hz)").toBe(65);
      expect(tone.to, "falls to (Hz)").toBe(28);
    }
    for (const sent of levels) expect(sent.into, "into the hit bus").toBe(hitBus);
    expect(levels[1]!.level, "the tap's level").toBeLessThan(levels[0]!.level / 2);
    expect(levels[1]!.level, "the tap is heard").toBeGreaterThan(0);
  });
});
