import { alternate, enterPhase, nextFrame, type Beat, type FrameEngine } from "./bench-frame.ts";
import type { BenchParts, Tap } from "./bench-measure.ts";
import { SOUND_QUERY } from "./constants.ts";
import type { PageWatch } from "./engine-bench-page.ts";
import { PHASE_AB_SOUND, SOUND_ARMS, type SoundAb } from "./engine-bench-report.ts";

/** What the sound A/B drives on the engine: its sound with nothing let through to the speakers (`null`: the player's own back), and the audio clock (s; 0 before any sound). */
export interface SoundEngine {
  setBenchSound(on: boolean | null): void;
  benchSoundClock(): number;
}

/** How long (ms) the page waits after the tap for the audio clock to start: past it the run goes on and the card says void. */
const CLOCK_START_MS = 2000;

/** Asks for the tap a phone's browser wants before a page may sound, starts the sound inside it, waits for the audio clock's first movement, and switches the sound off for the rest of the run. A page tapped for an earlier step is not asked again. */
export async function unlockSound(engine: SoundEngine, ui: { press(label: string, act: () => void): Promise<void> }): Promise<void> {
  if (engine.benchSoundClock() === 0) {
    await ui.press("Tap to start: the sound runs, nothing is heard", () => engine.setBenchSound(true));
    const from = await nextFrame();
    while (engine.benchSoundClock() === 0 && (await nextFrame()) - from < CLOCK_START_MS);
  }
  engine.setBenchSound(false);
}

/** The sound A/B (`SOUND_ARMS`: off, on, on, off, so the race's drift falls on both alike), and the share of each block's wall time the audio clock moved, settling included. */
export async function soundAb(engine: SoundEngine & FrameEngine, parts: BenchParts, t: Tap, beat: Beat, page: PageWatch, ui: { set(text: string): void }) {
  enterPhase(beat, page, PHASE_AB_SOUND);
  const clock: SoundAb["clock"] = {};
  let open: { key: string; wallMs: number; audioS: number } | null = null;
  const closeBlock = (): void => {
    if (open !== null) clock[open.key] = (engine.benchSoundClock() - open.audioS) / ((beat.prev - open.wallMs) / 1000);
  };
  const arms = SOUND_ARMS.map(({ key, on }) => ({
    key,
    set: () => {
      closeBlock();
      engine.setBenchSound(on);
      open = { key, wallMs: beat.prev, audioS: engine.benchSoundClock() };
    },
  }));
  const run = await alternate(engine, parts, t, beat, ui, SOUND_QUERY, arms, 1);
  closeBlock();
  return { run, clock };
}
