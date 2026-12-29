import { afterEach, describe, expect, it } from "vitest";
import { frameParts, PART } from "../kernel/frame-parts.ts";
import { display, restoreFrame, rig, STEADY_MS } from "./bench-frame.test-util.ts";
import { blocksOf } from "./bench-measure.ts";
import { soundAb, unlockSound, type SoundEngine } from "./bench-sound-ab.ts";
import type { PageWatch } from "./engine-bench-page.ts";
import { PHASE_AB_SOUND, soundVoid } from "./engine-bench-report.ts";
import { EngineInput } from "./engine-input.ts";

afterEach(restoreFrame);

/** The audio part of a frame (ms) with the sound on. */
const AUDIO_MS = 0.25;

/** The sound of an engine on the rig's display: its clock moves with the frames while the sound is on, unless the browser plays nothing (`plays` false). `asked` is what the bench asked of it. */
function soundOf(plays: boolean) {
  const asked: (boolean | null)[] = [];
  let audioS = 0;
  let from = -1;
  const engine: SoundEngine = {
    setBenchSound: (on) => {
      audioS = engine.benchSoundClock();
      from = plays && on === true ? display.shown : -1;
      asked.push(on);
    },
    benchSoundClock: () => audioS + (from < 0 ? 0 : ((display.shown - from) * STEADY_MS) / 1000),
  };
  return { engine, asked, playing: () => asked.at(-1) === true };
}

/** The sound A/B run on the rig with `plays`. */
async function runSoundAb(plays: boolean) {
  const { engine, parts, t, beat } = rig();
  const sound = soundOf(plays);
  const phases: number[] = [];
  const page: PageWatch = { phase: (index) => void phases.push(index), stop: () => [], changedWithin: () => false, tick() {}, seconds: () => ({ flags: "", phases: "", sky: "", epi: "" }) };
  const advance = engine.advance;
  const heard = {
    ...engine,
    ...sound.engine,
    advance: (seconds: number) => {
      advance(seconds);
      if (sound.playing()) frameParts.ms[PART.audio] = frameParts.ms[PART.audio]! + AUDIO_MS;
    },
  };
  const { run, clock } = await soundAb(heard, parts, t, beat, page, { set() {} });
  return { asked: sound.asked, phases, clock, blocks: blocksOf(run, { n: 0, block: new Int32Array(0), ms: new Float64Array(0) }) };
}

describe("given a bench page that asks for the sound's cost", () => {
  it("when the A/B runs, then the sound is off, on, on, off, the audio part is counted in the two blocks with it on alone, and the audio clock ran in those two alone", async () => {
    const { asked, phases, clock, blocks } = await runSoundAb(true);
    expect(asked.join()).toBe("false,true,true,false");
    expect(phases.join(), "the stretch entered").toBe(String(PHASE_AB_SOUND));
    expect(Object.values(blocks).map((b) => b.audioMs!.toFixed(2)).join(" "), "audio part a frame (ms)").toBe("0.00 0.25 0.25 0.00");
    expect(Object.values(clock).map((share) => share.toFixed(1)).join(" "), "share of each block the clock ran").toBe("0.0 1.0 1.0 0.0");
    expect(soundVoid(clock), "why it is void").toBe(null);
  });

  // mutation: sed -i 's/^    if (open !== null) clock\[open.key\] = .*/    if (open !== null) clock[open.key] = 1;/' src/game/engine/bench-sound-ab.ts
  it("when the browser plays nothing, then the reading is void", async () => {
    const { clock } = await runSoundAb(false);
    expect(soundVoid(clock)).toContain("stood still");
  });

  /** The tap asked for: what was asked of the sound by the time the tap was over, and how often the page asked for one. */
  async function tapped(engine: SoundEngine, asked: readonly (boolean | null)[]) {
    const seen: string[] = [];
    await unlockSound(engine, {
      press: async (_label, act) => {
        act();
        seen.push(asked.join());
      },
    });
    return seen;
  }

  it("when its first step starts, then the sound begins inside the tap and is off again before the run; a later step of the page asks for no tap", async () => {
    rig();
    const { engine, asked } = soundOf(true);
    expect((await tapped(engine, asked)).join(" | "), "asked of the sound inside the tap").toBe("true");
    expect(asked.join(), "then off for the sweep and the window").toBe("true,false");
    expect((await tapped(engine, asked)).length, "taps asked for by the next step").toBe(0);
    expect(asked.at(-1), "still off").toBe(false);
  });

  it("when the browser plays nothing after the tap, then the run goes on after two seconds with the sound off", async () => {
    rig();
    const { engine, asked } = soundOf(false);
    const from = display.shown;
    await tapped(engine, asked);
    expect(((display.shown - from) * STEADY_MS) / 1000, "seconds waited").toBeCloseTo(2, 1);
    expect(asked.at(-1)).toBe(false);
  });
});

/** The engine's own sound switch on a stand-in whose sound was `before`: every change as it was made. */
function switched(before: boolean, steps: readonly (boolean | null)[]): string[] {
  const log: string[] = [];
  const host = {
    audioOn: before,
    soundBefore: null,
    audio: { mute: (on: boolean) => void log.push(on ? "shut" : "open") },
    toggleAudio() {
      this.audioOn = !this.audioOn;
      log.push(this.audioOn ? "on" : "off");
    },
  };
  for (const step of steps) Reflect.apply(EngineInput.prototype.setBenchSound, host, [step]);
  return log;
}

describe("given the engine's sound taken over by a bench and given back", () => {
  const STEPS = [true, false, false, true, true, false, null] as const;

  // mutation: sed -i 's/^    if (on !== null) void this.audio.mute(true);/    if (on === false) void this.audio.mute(true);/' src/game/engine/engine-input.ts
  it("when the player had no sound, then the speakers are shut before the sound first goes on, and opened only at the end, after it went off", () => {
    expect(switched(false, STEPS).join(" ")).toBe("shut on shut off shut shut on shut shut off open");
  });

  // mutation: sed -i 's/^    if (this.audioOn !== (on ?? this.soundBefore)) this.toggleAudio();/    if (this.audioOn !== (on === true)) this.toggleAudio();/' src/game/engine/engine-input.ts
  it("when the player had his sound on, then it is on again at the end", () => {
    expect(switched(true, STEPS).slice(-2).join(" ")).toBe("on open");
  });
});
