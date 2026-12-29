import { afterEach, describe, expect, it, vi } from "vitest";
import * as THREE from "three";
import { firstMismatch } from "../kernel/compare-arrays.test-util.ts";
import { FRAME_HZ } from "../kernel/constants.ts";
import { BASS_BRANCH, BUS_FULL, busGain, BUTTERWORTH_4TH_Q_DB, DEFAULT_VOLUMES, DUCK, duckGain, engineBusGain, musicGain, TRIM_SLIDER, VOICES, type Volumes } from "./audio-mix.ts";
import { SkidMarks } from "./engine-marks.ts";
import { GameAudio, masterChain, type AmbientScene, type UiName } from "./game-audio.ts";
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

const SCENE: AmbientScene = { place: "track", hour: 13, indoors: false };
const FRAME = 1 / FRAME_HZ;
/** The ambient bus at the World slider's default. */
const AMBIENT = busGain(DEFAULT_VOLUMES.world, BUS_FULL.ambient);
/** Every slider at the default, each of these moved alone in the rows below. */
const SLIDERS: Volumes = { music: 0.4, engines: 0.5, tyres: 0.3, crashes: 0.35, glass: 0.2, world: 0.35, interface: 0.25 };

/** The audio as `unlock` leaves it, audio on, its voices swapped for stubs that count what they are asked. */
function unlocked(desktop = true) {
  (globalThis as { document?: unknown }).document ??= { visibilityState: "visible", addEventListener() {}, removeEventListener() {} };
  const camera = new THREE.PerspectiveCamera();
  const audio = new GameAudio(camera, desktop, {} as never);
  const player = new PlayerStub();
  const now = { t: 0 };
  const buses = { music: bus(), engine: bus(), tyres: bus(), ambient: bus(), hits: bus(), glass: bus(), ui: bus() };
  const heard: { e: HitEvent; at: number[] }[] = [];
  const ui: UiName[] = [];
  const frames = { hitRates: [] as number[], ambientRates: [] as number[], windSpeeds: [] as number[], cabins: [] as boolean[] };
  const motor = { update: () => false, playerLevel: 0, releaseVoices() {}, dispose() {} };
  Object.assign(audio, {
    context: { get currentTime() { return now.t; } },
    musicBus: buses.music,
    engineBus: buses.engine,
    ambientBus: buses.ambient,
    slowmoFilter: { frequency: { setTargetAtTime() {} } },
    music: player,
    motor,
    hits: { hit: (e: HitEvent, lx: number, ly: number, lz: number) => void heard.push({ e: { ...e }, at: [lx, ly, lz] }), scrape() {}, frame: (_dt: number, _x: number, _y: number, _z: number, rate: number) => void frames.hitRates.push(rate), dispose() {} },
    ambient: { set: (_place: string, _hour: number, speed: number, _indoors: boolean, cabin: boolean) => void (frames.windSpeeds.push(speed), frames.cabins.push(cabin)), setRain() {}, thunder() {}, frame: (_dt: number, rate: number) => void frames.ambientRates.push(rate), dispose() {} },
    ui: { play: (name: UiName) => void ui.push(name), dispose() {} },
    on: true,
  });
  return { audio, player, now, buses, heard, ui, camera, frames };
}

/** `unlocked()` with the hit and ui buses wired too (a hit then also starts its thump, which this stub context cannot make). */
function unlockedWithAllBuses() {
  const made = unlocked();
  Object.assign(made.audio, { hitBus: made.buses.hits, glassBus: made.buses.glass, tyreBus: made.buses.tyres, uiBus: made.buses.ui });
  return made;
}

/** A hit of `impulse` at the listener (the camera stands at the origin), or `away` m along x. */
const hit = (impulse: number, away = 0): HitEvent => ({ impulse, x: away, y: 0, z: 0, a: "steel", b: "steel" });

/**
 * An audio context that answers every call, so the real `unlock` runs under Node: the buffers made in it, and the ones its sources were given to play.
 * No engine voices (`?voices=0`), so no worklet is asked for.
 */
function stubAudioPage() {
  const made: unknown[] = [];
  const played: unknown[] = [];
  const node: object = new Proxy(function () {}, { get: (_target, key) => (key === Symbol.toPrimitive ? () => 0 : node), apply: () => node });
  const source: object = new Proxy(function () {}, {
    get: () => node,
    set: (_target, key, value) => {
      if (key === "buffer") played.push(value);
      return true;
    },
  });
  const createBuffer = (channels: number, length: number, sampleRate: number) => {
    const data = Array.from({ length: channels }, () => new Float32Array(length));
    const buffer = { length, sampleRate, duration: length / sampleRate, getChannelData: (channel: number) => data[channel], copyToChannel() {} };
    made.push(buffer);
    return buffer;
  };
  const context = new Proxy({ createBuffer, createBufferSource: () => source, sampleRate: 48000, currentTime: 0 }, { get: (own, key) => Reflect.get(own, key) ?? node });
  class StubPlayer {
    addEventListener(): void {}
    removeEventListener(): void {}
    removeAttribute(): void {}
    pause(): void {}
    load(): void {}
  }
  const AudioContext = function (): object {
    return context;
  };
  vi.stubGlobal("window", { AudioContext, location: { search: "?voices=0" } });
  vi.stubGlobal("document", { visibilityState: "visible", addEventListener() {}, removeEventListener() {} });
  vi.stubGlobal("Audio", StubPlayer);
  return { made, played };
}

describe("given the audio unlocked by the player's first press", () => {
  afterEach(() => void vi.unstubAllGlobals());

  it("when he fires his first shot, then it plays a noise made at the unlock: no buffer is made in the shot", () => {
    const { made, played } = stubAudioPage();
    const audio = new GameAudio(new THREE.PerspectiveCamera(), false, new SkidMarks(1).wheels);
    audio.unlock();
    const before = made.length;
    const earlier = played.length;
    audio.shot("pistol");
    const after = made.length;
    audio.dispose();
    expect(played.length - earlier, "sources given a buffer by the shot").toBe(1);
    expect(made.includes(played[earlier]), "it is one of the buffers made").toBe(true);
    expect(after - before, "buffers made in the shot").toBe(0);
  });
});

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
  const BUSES = ["music", "engine", "tyres", "hits", "glass", "ui", "ambient"] as const;
  const snapshot = (buses: ReturnType<typeof unlocked>["buses"]): number[] => BUSES.map((name) => buses[name].sent.last);
  const gains = (v: Volumes) => [musicGain(v.music, 1, 1), engineBusGain(v.engines), busGain(v.tyres, BUS_FULL.tyres), busGain(v.crashes, BUS_FULL.hits), busGain(v.glass, BUS_FULL.glass), busGain(v.interface, BUS_FULL.ui), busGain(v.world, BUS_FULL.ambient)];

  it("when all seven are set, then each bus follows its own slider", () => {
    const { audio, buses } = unlockedWithAllBuses();
    audio.setVolumes(SLIDERS);
    expect(firstMismatch(snapshot(buses), gains(SLIDERS))).toBeUndefined();
  });

  const moves = [
    { slider: "music", to: 0.2, bus: 0 },
    { slider: "engines", to: 1, bus: 1 },
    { slider: "tyres", to: 0.8, bus: 2 },
    { slider: "crashes", to: 0.9, bus: 3 },
    { slider: "glass", to: 0.6, bus: 4 },
    { slider: "interface", to: 0.7, bus: 5 },
    { slider: "world", to: 0.05, bus: 6 },
  ] as const;
  for (const m of moves) {
    it(`when only the ${m.slider} slider moves, then only its bus changes and the other six keep their gains`, () => {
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

  it("when the sliders sit at the reference values the full gains are set against (0.35, tyres 0.35, ui 0.25), then the buses are hits 0.48, glass 0.78, tyres 0.595, ambient 0.33 and ui 0.18", () => {
    expect(busGain(TRIM_SLIDER, BUS_FULL.hits)).toBeCloseTo(0.48, 12);
    expect(busGain(TRIM_SLIDER, BUS_FULL.glass)).toBeCloseTo(0.78, 12);
    expect(busGain(0.35, BUS_FULL.tyres)).toBeCloseTo(0.595, 12);
    expect(busGain(TRIM_SLIDER, BUS_FULL.ambient)).toBeCloseTo(0.33, 12);
    expect(busGain(0.25, BUS_FULL.ui)).toBeCloseTo(0.18, 12);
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

describe("given the camera moves through the air", () => {
  /** Runs `seconds` of frames with the camera `speed` m/s along x. */
  function run(speed: number, seconds: number, firstPerson = false) {
    const made = unlocked();
    for (let f = 0; f < Math.round(seconds * FRAME_HZ); f++) {
      made.camera.position.x += speed * FRAME;
      made.camera.updateMatrixWorld(true);
      made.audio.frame(FRAME, [], null, 1, true, SCENE, firstPerson);
    }
    return made.frames;
  }

  it("when the camera stands still for a second, then the wind hears no speed whatever the cars do", () => {
    const heard = run(0, 1).windSpeeds;
    expect(Math.max(...heard), "greatest speed the bed was told (m/s)").toBe(0);
  });

  it("when the camera moves at 30 m/s for two seconds, then the bed is told about 30 m/s", () => {
    const heard = run(30, 2).windSpeeds;
    expect(heard[heard.length - 1]!, "speed at the end (m/s)").toBeGreaterThan(28);
    expect(heard[heard.length - 1]!, "speed at the end (m/s)").toBeLessThan(31);
  });

  it("when the camera is cut 5 km away in one frame, then that jump is not a speed", () => {
    const made = unlocked();
    made.audio.frame(FRAME, [], null, 1, true, SCENE);
    made.camera.position.x = 5000;
    made.camera.updateMatrixWorld(true);
    made.audio.frame(FRAME, [], null, 1, true, SCENE);
    expect(Math.max(...made.frames.windSpeeds)).toBe(0);
  });

  it("when the camera moves steadily at 10 m/s at 30 fps and then steps 4 m in one frame, then the step is a cut: its speed (120 m/s, under the speed bound) is not taken, the steady 10 m/s stays", () => {
    const dt = 1 / 30;
    const made = unlocked();
    for (let f = 0; f < 30; f++) {
      made.camera.position.x += 10 * dt;
      made.camera.updateMatrixWorld(true);
      made.audio.frame(dt, [], null, 1, true, SCENE);
    }
    const steady = made.audio["cameraSpeed"];
    expect(steady, "steady speed (m/s)").toBeGreaterThan(9.5);
    expect(steady, "steady speed (m/s)").toBeLessThan(10.5);
    made.camera.position.x += 4;
    made.camera.updateMatrixWorld(true);
    made.audio.frame(dt, [], null, 1, true, SCENE);
    expect(made.audio["cameraSpeed"], "after the 4 m step (m/s)").toBe(steady);
  });

  it("when the view is the car's cabin, then the bed is told so; from outside it is not", () => {
    expect(run(10, 0.2, true).cabins.every((cabin) => cabin)).toBe(true);
    expect(run(10, 0.2, false).cabins.some((cabin) => cabin)).toBe(false);
  });
});

describe("given the game runs in slow time", () => {
  it("when the time rate is 0.5, then the hit voices and the ambient bed are told 0.5, and at normal speed 1", () => {
    const { audio, frames } = unlocked();
    audio.frame(FRAME, [], null, 1, true, SCENE);
    audio.frame(FRAME, [], null, 0.5, true, SCENE);
    expect(firstMismatch(frames.hitRates, [1, 0.5])).toBeUndefined();
    expect(firstMismatch(frames.ambientRates, [1, 0.5])).toBeUndefined();
  });
});

describe("given a big hit, then a quiet stretch", () => {
  it("when a 40 m/s hit lands, then the music is pulled 6 dB and the ambience 4.5 dB at once, and both are back to full within 4 s", () => {
    const { audio, buses } = unlocked();
    audio.setVolumes(SLIDERS);
    audio.hit(hit(40));
    expect(buses.music.sent.last, "music ducked").toBeCloseTo(musicGain(0.4, 1, duckGain(1, DUCK.musicDb)), 9);
    expect(buses.ambient.sent.last, "ambience ducked").toBeCloseTo(busGain(SLIDERS.world, BUS_FULL.ambient) * duckGain(1, DUCK.ambientDb), 9);
    for (let f = 0; f < 240; f++) audio.frame(FRAME, [], null, 1, true, SCENE);
    expect(buses.music.sent.last, "music back").toBeCloseTo(musicGain(0.4, 1, 1), 9);
    expect(buses.ambient.sent.last, "ambience back").toBeCloseTo(busGain(SLIDERS.world, BUS_FULL.ambient), 9);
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

/** A node of a recording audio context: what it is, the settings given it, and where it was connected (`to` the first, `outs` all). */
class ChainNode {
  to: ChainNode | null = null;
  readonly outs: ChainNode[] = [];
  type = "";
  curve: Float32Array | null = null;
  oversample = "none";
  readonly frequency = { value: 0 };
  readonly gain = { value: 1 };
  readonly Q = { value: 1 };
  readonly threshold = { value: 0 };
  readonly ratio = { value: 0 };
  readonly knee = { value: 0 };
  readonly attack = { value: 0 };
  readonly release = { value: 0 };
  readonly kind: string;
  constructor(kind: string) {
    this.kind = kind;
  }
  connect(next: ChainNode): ChainNode {
    this.to ??= next;
    this.outs.push(next);
    return next;
  }
}

/** The master chain built on a recording context: its input. */
function recordedMaster(): ChainNode {
  const context = {
    destination: new ChainNode("destination"),
    createGain: () => new ChainNode("gain"),
    createBiquadFilter: () => new ChainNode("biquad"),
    createDynamicsCompressor: () => new ChainNode("compressor"),
    createWaveShaper: () => new ChainNode("shaper"),
  } as unknown as AudioContext;
  return masterChain(context) as unknown as ChainNode;
}

const describeNode = (node: ChainNode): string => {
  if (node.kind === "biquad") return `${node.type} ${node.frequency.value} Hz ${node.gain.value} dB Q ${node.Q.value.toFixed(2)}`;
  if (node.kind === "compressor") return `compressor ${node.threshold.value} dB ${node.ratio.value}:1`;
  return node.kind;
};

describe("given the master chain on a recording context", () => {
  it("when its input is followed to the destination, then the EQ comes first and ahead of the glue compressor: highpass, low-mid dip, air shelf, then glue, trim, limiter, ceiling", () => {
    const path: string[] = [];
    for (let node: ChainNode | null = recordedMaster(); node !== null; node = node.to) path.push(describeNode(node));
    expect(path).toEqual(["gain", "highpass 28 Hz 0 dB Q -3.01", "peaking 300 Hz -1 dB Q 0.90", "highshelf 10000 Hz 0.8 dB Q 1.00", "compressor -12 dB 2:1", "gain", "compressor -3.6 dB 20:1", "shaper", "destination"]);
  });

  it("when the EQ's rumble cut is followed on its second output, then it runs a 4th-order lowpass, drive, a soft curve with no oversampling, a 4th-order highpass at 105 Hz, a wet gain 42 dB down, and ends in the glue the dry path ends in", () => {
    const cut = recordedMaster().to!;
    expect(cut.outs.length, "the rumble cut feeds the dry EQ and the branch").toBe(2);
    const branch: ChainNode[] = [];
    let node: ChainNode = cut.outs[1]!;
    for (; node.kind !== "compressor"; node = node.to!) branch.push(node);
    const band = (n: ChainNode): string => (n.kind === "biquad" ? `${n.type} ${n.frequency.value} Hz Q ${n.Q.value.toFixed(2)}` : n.kind);
    const section = (type: string, hz: number): string[] => BUTTERWORTH_4TH_Q_DB.map((q) => `${type} ${hz} Hz Q ${q.toFixed(2)}`);
    expect(firstMismatch(branch.map(band), [...section("lowpass", 55), "gain", "shaper", ...section("highpass", 105), "gain"])).toBeUndefined();
    expect(branch[2]!.gain.value, "drive").toBe(BASS_BRANCH.drive);
    expect(branch[3]!.oversample, "oversample").toBe("none");
    expect(branch[3]!.curve?.length, "curve points").toBe(4097);
    expect(20 * Math.log10(branch[6]!.gain.value), "wet gain (dB)").toBeCloseTo(-42, 6);
    let dry: ChainNode = cut.outs[0]!;
    while (dry.kind !== "compressor") dry = dry.to!;
    expect(node, "the branch ends in the glue").toBe(dry);
  });
});
