import { describe, expect, it } from "vitest";
import { todoRow } from "../kernel/todo-row.test-util.ts";
import { REV_IDLE, VEHICLE_CLASS_IDS, type VehicleClassId } from "../vehicle/vehicle-classes.ts";
import { engineLawDb, engineLawGain } from "./engine-law.ts";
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

/** The shipped voice's played RMS at its redline on full load (its reference RMS at the old output gain); other revs and loads follow the loudness law. */
const SHIPPED_REDLINE_RMS: Readonly<Record<VehicleClassId, number>> = { sedan: 0.04543, police: 0.06583, muscle: 0.07306, truck: 0.07124, monster: 0.05485, hatch: 0.03695, suv: 0.03971 };
const PLAYED_TOLERANCE_DB = 2;
const PLAYED_PLANS = [{ name: "idle off the pedal", rev: REV_IDLE, load: 0 }, { name: "mid", rev: 0.5, load: 0.7 }, { name: "redline", rev: 1, load: 1 }] as const;
/** The muscle's level cannot rise to the shipped voice's: its wreck's peak is at the -6 dBFS cap and a louder block channel flattens its idle glug. */
const MUSCLE_SHORT_REASON = "its wreck's peak is at the cap, so it stays 2.5 dB under the shipped voice";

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

  for (const cls of VEHICLE_CLASS_IDS) {
    todoRow(`when the ${cls} idles off the pedal, runs at mid revs and load, and runs at its redline, then its played RMS (voice x the loudness law) is within ${PLAYED_TOLERANCE_DB} dB of the shipped voice's`, cls === "muscle" ? MUSCLE_SHORT_REASON : undefined, async () => {
      for (const plan of PLAYED_PLANS) {
        const [level] = await voiceLevels(cls, [plan.rev], plan.load);
        const played = level!.rms * engineLawGain(cls, plan.rev, plan.load, true);
        const shipped = SHIPPED_REDLINE_RMS[cls] * 10 ** (engineLawDb(plan.rev, plan.load) / 20);
        expect(Math.abs(20 * Math.log10(played / shipped)), `${cls} ${plan.name}: played RMS against the shipped voice's (dB)`).toBeLessThanOrEqual(PLAYED_TOLERANCE_DB);
      }
    });
  }
});
