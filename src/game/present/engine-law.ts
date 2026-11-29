import { REV_IDLE, type VehicleClassId } from "../vehicle/vehicle-classes.ts";
import { approach } from "./audio-mix.ts";

/**
 * How loud an engine is as the gauge's revs and the pedal's load change: BMW M5 Active Sound Design's shape (load is the dominant
 * control: quiet at idle and cruise, a steep rise past half load, a plateau at full), at spans compressed for play. The level is in dB
 * under a redline at full load, which is the voice's `MOTOR_OUTPUT_GAIN` peak (-12 dBFS).
 */

/** Full load over coast at the same rpm. Real cars run 10-16 dB; games compress it (8 dB keeps a lifted engine audible beside the music). */
const LOAD_SPAN_DB = 8;
/** The M5 load curve, as shares of the span: nothing under `LOAD_KNEE`, `LOAD_MID_SHARE` (8 of the M5's 22 dB) at half load, all of it at 1. */
const LOAD_KNEE = 0.15;
const LOAD_MID = 0.5;
const LOAD_MID_SHARE = 8 / 22;
/**
 * dB per doubling of rpm. Real cars gain about 6 (a 30 dB idle-to-redline span), which left idle inaudible at the default slider; 3.3 over
 * the 3 doublings from idle (about 12% of the redline's rpm) plus the load span puts idle coast at -18 dB, the top of the M5's idle range.
 */
const RPM_DB_PER_DOUBLING = 3.3;
const IDLE_RPM_SHARE = 0.12;
/** The load term eases in with this time constant (s) when the pedal goes down (the M5's 50-150 ms attack) and out with this one when it lifts. */
const ATTACK_TAU_S = 0.1;
const RELEASE_TAU_S = 0.3;

/**
 * Each class's voice output (RMS, dBFS at `MOTOR_OUTPUT_GAIN`) at 33 evenly spaced revs from `REV_IDLE` to 1, healthy, with the engine at no load, at half load and at
 * full load, measured by `motor-level.test-util.ts`. The kernel's resonances swing it +-4 dB with rpm and its load scales each ignition and the intake noise, so the
 * correction is a function of rev, load and class. A damaged engine is louder at the outlet and quieter in the cylinders (parts, `motor-parts.ts`): the table is the healthy engine's.
 */
const NATURAL_DB: Readonly<Record<VehicleClassId, readonly [readonly number[], readonly number[], readonly number[]]>> = {
  sedan: [[-26.4, -25.0, -24.1, -23.4, -22.5, -22.1, -20.9, -19.3, -18.6, -18.9, -19.3, -19.7, -20.1, -20.5, -20.5, -20.4, -20.1, -19.9, -19.9, -20.8, -22.7, -24.2, -24.9, -25.0, -25.2, -25.8, -26.3, -26.8, -27.3, -28.7, -29.0, -26.3, -24.4], [-25.0, -23.6, -22.8, -22.2, -21.3, -20.8, -19.5, -17.9, -17.1, -17.4, -17.8, -18.2, -18.5, -18.9, -19.0, -18.8, -18.5, -18.3, -18.4, -19.3, -21.1, -22.7, -23.4, -23.5, -23.7, -24.2, -24.9, -25.5, -26.2, -27.6, -28.0, -24.9, -22.9], [-23.5, -22.1, -21.3, -20.7, -19.9, -19.4, -18.0, -16.3, -15.6, -15.8, -16.2, -16.5, -16.8, -17.1, -17.2, -17.0, -16.7, -16.6, -16.7, -17.6, -19.5, -21.1, -21.8, -22.0, -22.1, -22.6, -23.4, -24.1, -25.0, -26.4, -26.9, -23.4, -21.2]],
  police: [[-25.2, -25.0, -26.9, -28.0, -28.1, -27.3, -28.2, -28.4, -28.4, -27.5, -26.1, -26.0, -26.9, -27.3, -27.6, -27.5, -27.6, -27.4, -27.0, -26.3, -26.2, -26.2, -26.1, -26.0, -25.8, -25.6, -25.4, -25.4, -25.2, -25.2, -25.5, -25.7, -25.8], [-23.9, -23.2, -24.6, -25.6, -26.0, -25.9, -27.9, -27.8, -27.1, -26.2, -24.8, -24.9, -25.7, -25.9, -26.0, -26.0, -26.3, -26.2, -25.8, -25.3, -25.5, -25.6, -25.6, -25.6, -25.4, -25.1, -25.0, -24.9, -24.7, -24.6, -24.9, -25.1, -25.2], [-22.9, -21.9, -23.1, -23.7, -24.0, -24.2, -26.9, -26.6, -26.0, -25.4, -23.9, -24.2, -25.0, -25.2, -25.0, -24.9, -25.4, -25.3, -25.0, -24.6, -24.9, -25.3, -25.2, -25.2, -24.9, -24.7, -24.6, -24.5, -24.1, -24.0, -24.4, -24.6, -24.8]],
  muscle: [[-25.6, -25.5, -27.6, -28.6, -28.6, -27.5, -28.7, -29.7, -28.7, -27.2, -25.8, -25.6, -26.8, -27.0, -27.4, -26.9, -26.7, -26.1, -25.6, -24.7, -24.1, -23.8, -23.6, -23.2, -23.0, -22.9, -23.0, -23.0, -23.2, -23.3, -23.6, -24.0, -24.4], [-23.5, -22.7, -24.6, -25.9, -26.2, -25.8, -27.7, -27.7, -26.3, -24.9, -23.6, -23.4, -24.6, -25.1, -25.2, -24.8, -24.7, -24.4, -23.9, -23.5, -23.2, -23.2, -23.1, -23.1, -22.9, -22.7, -22.6, -22.7, -22.7, -22.6, -22.8, -23.1, -23.3], [-22.4, -21.0, -22.4, -23.5, -23.9, -23.9, -26.3, -25.9, -24.4, -23.7, -22.6, -22.3, -23.2, -23.7, -23.6, -23.1, -23.1, -23.1, -23.0, -22.6, -22.5, -22.8, -22.7, -22.8, -22.6, -22.3, -22.1, -22.2, -22.1, -21.9, -22.1, -22.4, -22.7]],
  truck: [[-26.0, -25.6, -27.0, -27.4, -26.9, -26.5, -27.7, -27.9, -26.5, -25.7, -25.1, -25.0, -26.0, -26.7, -26.7, -26.3, -25.8, -25.6, -25.3, -25.0, -24.7, -24.4, -24.3, -24.3, -24.2, -24.1, -24.1, -24.2, -24.3, -24.4, -24.4, -24.4, -24.6], [-24.4, -23.4, -24.5, -25.0, -25.1, -25.1, -26.1, -25.8, -24.8, -24.4, -24.0, -23.6, -24.1, -25.0, -25.0, -24.3, -23.9, -24.1, -24.2, -24.2, -24.1, -24.0, -24.0, -24.0, -23.9, -23.7, -23.7, -23.7, -23.8, -23.8, -23.8, -23.6, -23.8], [-23.3, -22.0, -22.7, -23.2, -23.5, -23.7, -24.8, -24.5, -23.9, -23.8, -23.4, -22.7, -23.0, -23.7, -23.9, -23.3, -22.9, -23.1, -23.4, -23.6, -23.4, -23.4, -23.6, -23.7, -23.7, -23.5, -23.3, -23.3, -23.3, -23.3, -23.2, -23.0, -23.1]],
  monster: [[-26.7, -28.1, -29.5, -29.3, -30.2, -32.8, -30.5, -29.5, -28.1, -28.9, -30.0, -30.7, -30.3, -30.2, -29.6, -27.8, -25.8, -25.4, -25.8, -26.3, -27.0, -27.9, -28.7, -28.5, -27.5, -28.7, -30.5, -29.4, -30.2, -30.8, -31.8, -31.4, -30.4], [-23.7, -25.2, -26.6, -26.9, -28.1, -30.2, -27.3, -26.2, -25.1, -25.8, -27.1, -27.6, -27.4, -27.3, -25.6, -24.0, -22.2, -21.7, -21.9, -22.5, -23.4, -24.6, -25.4, -26.1, -26.0, -27.1, -28.3, -29.1, -29.7, -30.5, -30.9, -31.0, -30.3], [-21.0, -22.4, -23.8, -24.3, -25.7, -27.5, -24.4, -23.3, -22.3, -22.9, -24.2, -24.5, -24.4, -23.9, -22.3, -20.8, -19.3, -19.0, -19.1, -19.5, -20.3, -21.2, -22.0, -22.7, -22.8, -23.9, -25.2, -26.0, -26.9, -27.4, -27.7, -27.8, -27.3]],
  hatch: [[-25.8, -24.8, -23.5, -22.8, -22.3, -22.6, -22.4, -21.0, -19.4, -18.7, -18.9, -19.5, -20.1, -20.5, -20.8, -20.9, -21.1, -21.1, -20.9, -20.6, -20.3, -20.4, -21.5, -23.4, -25.2, -26.4, -26.9, -27.1, -27.3, -27.8, -28.5, -29.1, -30.1], [-24.3, -23.3, -22.0, -21.6, -21.0, -21.2, -20.9, -19.5, -17.8, -17.0, -17.2, -17.7, -18.3, -18.8, -19.0, -19.2, -19.3, -19.3, -19.1, -18.8, -18.6, -18.7, -19.8, -21.7, -23.4, -24.5, -25.0, -25.2, -25.4, -25.9, -26.4, -27.1, -28.0], [-23.0, -21.8, -20.7, -20.4, -19.8, -19.9, -19.5, -18.0, -16.4, -15.5, -15.6, -16.0, -16.6, -17.0, -17.2, -17.4, -17.5, -17.5, -17.3, -17.1, -16.8, -17.0, -18.1, -19.9, -21.6, -22.7, -23.1, -23.4, -23.6, -24.1, -24.7, -25.2, -26.1]],
  suv: [[-26.5, -25.4, -24.7, -25.6, -27.6, -27.2, -27.1, -26.7, -27.0, -26.5, -24.6, -24.2, -24.9, -25.4, -25.2, -24.9, -24.4, -23.9, -24.2, -24.8, -25.1, -25.1, -25.0, -24.6, -24.2, -24.2, -24.6, -24.7, -24.8, -24.8, -24.5, -23.9, -23.9], [-25.9, -24.9, -23.9, -24.4, -26.6, -26.8, -26.8, -26.3, -26.3, -25.4, -24.0, -23.2, -23.6, -24.2, -24.7, -24.3, -23.4, -22.6, -22.9, -23.9, -24.3, -24.4, -24.2, -23.8, -23.4, -23.4, -24.0, -24.1, -24.3, -24.4, -23.8, -23.0, -23.0], [-25.2, -24.2, -23.0, -23.0, -25.4, -26.0, -26.0, -25.4, -24.8, -24.1, -22.9, -22.2, -22.4, -22.8, -23.6, -23.5, -22.4, -21.3, -21.6, -22.8, -23.4, -23.4, -23.2, -22.8, -22.3, -22.3, -23.1, -23.4, -23.7, -23.7, -22.9, -21.9, -21.8]],
};

/** The target level (dB, <= 0) at the dial's `rpmFrac` (`REV_IDLE`..1, as `motorRev`) and `load` (0..1), under a redline at full load. */
export function engineLawDb(rpmFrac: number, load: number): number {
  const x = Math.min(1, Math.max(REV_IDLE, rpmFrac));
  const rpmShare = IDLE_RPM_SHARE + ((1 - IDLE_RPM_SHARE) * (x - REV_IDLE)) / (1 - REV_IDLE);
  const l = Math.min(1, Math.max(0, load));
  const loadShare = l <= LOAD_KNEE ? 0 : l <= LOAD_MID ? (LOAD_MID_SHARE * (l - LOAD_KNEE)) / (LOAD_MID - LOAD_KNEE) : LOAD_MID_SHARE + ((1 - LOAD_MID_SHARE) * (l - LOAD_MID)) / (1 - LOAD_MID);
  return RPM_DB_PER_DOUBLING * Math.log2(rpmShare) - LOAD_SPAN_DB * (1 - loadShare);
}

/** The grid of `cls` (0 no load, 1 half load, 2 full load) at `rpmFrac`, linearly interpolated between its revs. */
function gridDb(cls: VehicleClassId, rpmFrac: number, grid: 0 | 1 | 2): number {
  const row = NATURAL_DB[cls][grid];
  const last = row.length - 1;
  const at = ((Math.min(1, Math.max(REV_IDLE, rpmFrac)) - REV_IDLE) / (1 - REV_IDLE)) * last;
  const i = Math.min(last - 1, Math.floor(at));
  return row[i]! + (row[i + 1]! - row[i]!) * (at - i);
}

/** The class voice's own level (dB) at `rpmFrac` and `load` (0..1, interpolated between the no-load, half-load and full-load grids), relative to its level at the redline at full load. */
function naturalDb(cls: VehicleClassId, rpmFrac: number, load: number): number {
  const l = Math.min(1, Math.max(0, load));
  const half = 2 * l <= 1;
  const t = half ? 2 * l : 2 * l - 1;
  const lower = gridDb(cls, rpmFrac, half ? 0 : 1);
  const upper = gridDb(cls, rpmFrac, half ? 1 : 2);
  return lower + (upper - lower) * t - gridDb(cls, 1, 2);
}

/** The linear gain on the voice's `MOTOR_OUTPUT_GAIN` that makes its output follow `engineLawDb`: law minus the voice's natural level at that load (`shaped` false for the flat oscillator fallback). */
export function engineLawGain(cls: VehicleClassId, rpmFrac: number, load: number, shaped: boolean): number {
  return 10 ** ((engineLawDb(rpmFrac, load) - (shaped ? naturalDb(cls, rpmFrac, load) : 0)) / 20);
}

/** `current` load moved toward `target` by `dt` seconds: fast when the pedal goes down, slower on a lift. */
export function easeLoad(current: number, target: number, dt: number): number {
  return approach(current, target, dt, target > current ? ATTACK_TAU_S : RELEASE_TAU_S);
}
