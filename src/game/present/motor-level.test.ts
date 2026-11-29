import { describe, expect, it } from "vitest";
import { REV_IDLE, VEHICLE_CLASS_IDS, type VehicleClassId } from "../vehicle/vehicle-classes.ts";
import { engineLawGain } from "./engine-law.ts";
import { voiceLevels, type Level } from "./motor-level.test-util.ts";
import { PART } from "./motor-parts.ts";

const REVS = [REV_IDLE, 0.4, 0.6, 0.8, 1] as const;
/** Every voice's loudest moment as played, any class, rev or state of repair: at most -6 dBFS (the old output clipped the unscaled sum, which swings to +-9, at +-1). */
const VOICE_PEAK_LIMIT = 0.5;
/** A redline's peak sits in this band (-24 to -8 dBFS): the loudness is anchored on the shipped voice's RMS at the redline, and the new voices are smoother (a lower crest), so a quiet-peaked class sits near the bottom of it. */
const REDLINE_PEAK_MIN = 0.06;
const REDLINE_PEAK_MAX = 0.4;
/** The voice's loudness as the player hears it: raw level times the engine's loudness law at that rev and load (`engineLawGain`). */
function played(cls: VehicleClassId, levels: readonly Level[], load: number): Level[] {
  return levels.map((l, at) => ({ peak: l.peak * engineLawGain(cls, REVS[at]!, load, true), rms: l.rms * engineLawGain(cls, REVS[at]!, load, true) }));
}

/** A voice is never inaudibly thin: its own RMS (before the loudness law) at any rev stays above -34 dBFS. */
const VOICE_RMS_MIN = 0.02;
/** The pedal's two ends: the load scales each ignition and the intake noise in the kernel. */
const LOADS = [0, 1] as const;

/** An engine with two cylinders dead, no muffler, an exhaust and an intake leaking and the block rattling: the loudest a wreck gets. */
function wreck(): Float32Array {
  const parts = new Float32Array(PART.length);
  parts.fill(1, PART.cylinders, PART.misfire);
  parts[PART.cylinders + 1] = 0;
  parts[PART.cylinders + 4] = 0;
  parts[PART.muffler] = 0;
  parts[PART.exhaustLeak] = 1;
  parts[PART.intakeLeak] = 1;
  parts[PART.blockRattle] = 1;
  return parts;
}

describe("given each vehicle class's voice, rendered by the shipped worklet at both ends of the pedal", () => {
  for (const cls of VEHICLE_CLASS_IDS) {
    for (const load of LOADS) {
      it(`when the ${cls} runs from idle to redline at load ${load}, then no moment, as played (voice x the loudness law), passes -6 dBFS and the voice itself is never thin`, async () => {
        const raw = await voiceLevels(cls, REVS, load);
        const levels = played(cls, raw, load);
        expect(Math.max(...levels.map((l) => l.peak)), `${cls} peaks ${levels.map((l) => l.peak.toFixed(3)).join(" ")}`).toBeLessThanOrEqual(VOICE_PEAK_LIMIT);
        expect(Math.min(...raw.map((l) => l.rms)), `${cls} rms ${raw.map((l) => l.rms.toFixed(3)).join(" ")}`).toBeGreaterThanOrEqual(VOICE_RMS_MIN);
      });
      it(`when the ${cls} is at its redline at load ${load}, then its peak sits in the -24 to -8 dBFS band around -12`, async () => {
        const redline: Level = (await voiceLevels(cls, REVS, load)).at(-1)!;
        expect(redline.peak >= REDLINE_PEAK_MIN && redline.peak <= REDLINE_PEAK_MAX, `${cls} redline peak ${redline.peak.toFixed(3)}`).toBeTruthy();
      });
    }
  }
  const wrecked: readonly VehicleClassId[] = ["muscle", "monster", "hatch"];
  for (const cls of wrecked) {
    it(`when the ${cls} is a wreck (cylinders dead, no muffler, leaks) at full load, then no moment, as played, passes -6 dBFS`, async () => {
      const levels = played(cls, await voiceLevels(cls, REVS, 1, wreck()), 1);
      expect(Math.max(...levels.map((l) => l.peak)), `${cls} wreck peaks ${levels.map((l) => l.peak.toFixed(3)).join(" ")}`).toBeLessThanOrEqual(VOICE_PEAK_LIMIT);
    });
  }
});
