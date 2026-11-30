import { type DspTone, dspTone } from "./motor-layers.ts";
import { CLASSES, REV_IDLE, VEHICLE_CLASS_IDS, type VehicleClassId } from "../vehicle/vehicle-classes.ts";

/** Share of the gas that revs a standing or airborne car above idle (`motorRev`): the gauge's fake revs know only speed. */
const FREE_REV_SHARE = 0.35;
/** Forward acceleration (m/s²) that reads as full load on a car with no pedal (a netplay client's cars carry no `drive`). */
const LOAD_ACCEL = 4;
/** Slow-mo pitches the engines down by the presented-time rate, but no lower than this share of their pitch. */
const SLOWMO_PITCH_FLOOR = 0.25;
/**
 * The three kernel channels summed (class tilt applied) swing up to +-9 (the noise in them varies run to run) and sit at an RMS
 * of 0.7-2.1; full scale is 1, and the demo's own master slider is 10%. This scales the sum so the loudest moment of any class,
 * stage or rev stays under -6 dBFS and a redline peaks near -12 dBFS (`motor-level.test.ts` measures both through the
 * real worklet). The sum is never clipped.
 */
export const MOTOR_OUTPUT_GAIN = 0.1;
/** Seconds a dead or stalled engine takes to wind down to rpm 0. */
export const DIE_DOWN_S = 0.8;

/** The engine sound's credit (MIT licence): the credits dialog shows it. The same licence text ships in `kernels/motor/LICENSE`. */
export const MOTOR_SOUND_CREDIT = {
  name: "engine-sound-generator",
  author: "Antonio-R1",
  url: "https://github.com/Antonio-R1/engine-sound-generator",
  license: "MIT",
  licenseUrl: "https://github.com/Antonio-R1/engine-sound-generator/blob/main/LICENSE",
  notice: "Copyright (c) 2021-2022 Antonio-R1",
} as const;

/** The kernel's waveguide lengths are in samples at this rate (the upstream demo's); other rates scale them. */
const TONE_SAMPLE_RATE = 44100;
/** Reflection factors the upstream demo uses for every class: open ends reflect little, closed ends nearly all. */
const OPEN_REFLECTION = 0.01;
const CLOSED_REFLECTION = 0.95;

/** Where each tuning value sits in the kernel's `cfg` array (`kernels/engine/src/lib.rs` has the same table). */
export const KERNEL_CFG = {
  cylinders: 0,
  intake: 1,
  exhaust: 2,
  extractor: 3,
  intakeOpen: 4,
  intakeClosed: 5,
  exhaustOpen: 6,
  exhaustClosed: 7,
  ignition: 8,
  pipe: 9,
  pipeReflection: 10,
  mufflerCount: 11,
  mufflerLengths: 12,
  action: 18,
  outlet: 19,
  outletReflection: 20,
  banks: 21,
  pipeSecondBank: 22,
  ignitionFloor: 23,
  blockHz: 24,
  crankJitter: 25,
  fire: 26,
  bank: 34,
  intakeFloor: 42,
  lope: 43,
  cycleVariation: 44,
  bodyHz: 45,
  bodyTau: 46,
  bodyGain: 47,
  intakeNoiseHz: 48,
  highpassHz: 49,
  bodyLope: 50,
  bodyRollRpm: 51,
  outletLowpassHz: 52,
  bodyLow: 53,
  bankDelay: 54,
  bodyLowMix: 55,
  length: 64,
} as const;
/** The kernel's most muffler elements and cylinders. */
const MAX_MUFFLER_ELEMENTS = 6;
const MAX_CYLINDERS = 8;

/** How a layout's cylinders fire: each one's firing time as a share of the 720-degree cycle, and its bank, in firing order. */
interface Layout {
  fire: readonly number[];
  bank: readonly number[];
  /** The second bank's collector pipe, as a share of the first's length (two collectors are never quite the same). */
  secondPipe: number;
  /** How long (ms) after the first bank's outlet the second's is heard: the two tailpipes' path difference, which keeps a cross-plane V8's uneven bank pulses from cancelling where the banks meet. */
  bankDelayMs: number;
}

const evenFiring = (cylinders: number): number[] => Array.from({ length: cylinders }, (_, k) => k / cylinders);

/** Inline four: even pulses on one collector. V6: even pulses, banks alternating. Cross-plane V8: even 90-degree crank steps, but order 1-8-4-3-6-5-7-2 (odd cylinders on one bank) fires the banks L R R L R L L R, so each bank's gaps are 270, 180, 90, 180 degrees (columbuscorvette.com/wp/?page_id=6794). */
const INLINE_FOUR = "inline4";
const V6 = "v6";
const CROSS_PLANE_V8 = "crossPlaneV8";
const LAYOUTS = {
  [INLINE_FOUR]: { fire: evenFiring(4), bank: [0, 0, 0, 0], secondPipe: 1, bankDelayMs: 0 },
  [V6]: { fire: evenFiring(6), bank: [0, 1, 0, 1, 0, 1], secondPipe: 1.05, bankDelayMs: 0 },
  [CROSS_PLANE_V8]: { fire: evenFiring(8), bank: [0, 1, 1, 0, 1, 0, 0, 1], secondPipe: 1.06, bankDelayMs: 1.09 },
} as const satisfies Record<string, Layout>;
type LayoutId = keyof typeof LAYOUTS;

/** What no load leaves of each ignition's push and of the intake noise (idle is not silent): the default, which a class's factors may replace. */
const IGNITION_FLOOR = 0.6;
const INTAKE_FLOOR = 0.7;
/** How much the crank's speed wanders from one firing to the next (the upstream's own noise is 1): a steadier crank keeps an idle's lumps clean. */
const CRANK_JITTER = 0.5;
/** The engine's channels are high-passed here (Hz): nothing under it is audible, and it eats a speaker's headroom. */
const HIGHPASS_HZ = 20;

/** One class's engine: the kernel's parameters (lengths in samples at `TONE_SAMPLE_RATE`), its layout, rpm range and channel mix. */
interface ClassTone {
  layout: LayoutId;
  idleRpm: number;
  redlineRpm: number;
  intake: number;
  exhaust: number;
  extractor: number;
  ignition: number;
  straightPipe: number;
  mufflers: readonly number[];
  action: number;
  outlet: number;
  /** How uneven the cylinders fire at idle: the weakest one's share short of the strongest (fixed), and the share each firing varies by. Both fade as the load rises. */
  lope: number;
  cycleVariation: number;
  /** The block's thump: a resonance every firing strikes: its pitch (Hz), how long it rings (s) and its level. */
  bodyHz: number;
  bodyTauS: number;
  bodyGain: number;
  /** How much weaker than the strongest a cylinder's strike on the block may be, at every load (0..0.4: no healthy cylinder is under 0.6 of the strongest, or the engine would lope at its cycle rate like a dead one). The pattern repeats every 720 degrees (rpm/120, rpm/60 Hz). */
  bodyLope: number;
  /** How much weaker again at full load (scaled by the load): the crank's half and first orders (rpm/120, rpm/60 Hz), the low end of a revving engine. */
  bodyLow: number;
  /** The share of that low pattern that is once a cycle (crank order 0.5); the rest is twice a cycle (order 1). */
  bodyLowMix: number;
  /** The rpm over which the block's strikes weaken (0: they do not). */
  bodyRollRpm: number;
  /** The intake noise's low-pass, the outlet's low-pass and the block channel's low-pass (Hz). */
  intakeNoiseHz: number;
  outletLowpassHz: number;
  blockHz: number;
  /** What no load leaves of each ignition's push and of the intake noise. */
  ignitionFloor: number;
  intakeFloor: number;
  /** Intake, engine block and outlet channel levels (before `MOTOR_OUTPUT_GAIN`). */
  gains: readonly [number, number, number];
}

/** The upstream demo's defaults (its "muscle-y, beefy" setup; lengths in samples): what every class is a factor of. */
const BASELINE = {
  intake: 100,
  exhaust: 100,
  extractor: 100,
  ignition: 0.016,
  straightPipe: 128,
  mufflers: [10, 15, 20, 25],
  action: 0.1,
  outlet: 5,
  channelGain: 1,
} as const;

/** One class as its layout, idle rpm and factors on `BASELINE` (1 = the demo's value); the redline is the class's (`CLASSES[cls].redlineRpm`), shared with the gauge. */
interface ClassFactors {
  layout: LayoutId;
  idleRpm: number;
  intake: number;
  exhaust: number;
  extractor: number;
  ignition: number;
  straightPipe: number;
  mufflers: number;
  action: number;
  outlet: number;
  lope: number;
  cycleVariation: number;
  bodyHz: number;
  bodyTauS: number;
  bodyGain: number;
  bodyLope: number;
  bodyLow: number;
  bodyLowMix: number;
  bodyRollRpm: number;
  intakeNoiseHz: number;
  outletLowpassHz: number;
  blockHz: number;
  /** What no load leaves of each ignition's push and of the intake noise, where the class is not `IGNITION_FLOOR` / `INTAKE_FLOOR`: the muscle holds more of its ignition at idle (its glug) and less of its intake noise (the pedal still adds 3 dB above 250 Hz). */
  ignitionFloor?: number;
  intakeFloor?: number;
  /** The class's overall level: each class's redline at full load is as loud as the class was before the engine model. */
  level: number;
  gains: readonly [number, number, number];
}

/** The class table: sedan and hatch inline fours (the hatch lighter and buzzier), police and muscle cross-plane V8s (the police one muffled), the SUV a smooth V6, the truck a slow V8 on long pipes, the monster a V8 with the longest. */
const CLASS_FACTORS: Readonly<Record<VehicleClassId, ClassFactors>> = {
  sedan: { layout: INLINE_FOUR, idleRpm: 850, intake: 0.9, exhaust: 0.9, extractor: 0.9, ignition: 0.9, straightPipe: 0.85, mufflers: 0.9, action: 0.9, outlet: 0.8, lope: 0.253, cycleVariation: 0.15, bodyHz: 59.03, bodyTauS: 0.0699, bodyGain: 60.96, bodyLope: 0.4, bodyLow: 0, bodyLowMix: 0.5, bodyRollRpm: 6000, intakeNoiseHz: 3272, outletLowpassHz: 2000, blockHz: 78.13, level: 0.316, gains: [0.2722, 0.5962, 1] },
  police: { layout: CROSS_PLANE_V8, idleRpm: 800, intake: 0.95, exhaust: 1, extractor: 1.05, ignition: 0.95, straightPipe: 1.05, mufflers: 1, action: 1, outlet: 1, lope: 0.498, cycleVariation: 0.02, bodyHz: 33.94, bodyTauS: 0.0364, bodyGain: 12.12, bodyLope: 0.01, bodyLow: 0.8278, bodyLowMix: 0.2188, bodyRollRpm: 0, intakeNoiseHz: 861.1, outletLowpassHz: 2000, blockHz: 250, level: 1.034, gains: [0.02187, 0.5266, 1] },
  muscle: { layout: CROSS_PLANE_V8, idleRpm: 700, intake: 1.05, exhaust: 1.1, extractor: 1.1, ignition: 1.1, straightPipe: 1.2, mufflers: 1.1, action: 1.1, outlet: 1.2, lope: 0.288, cycleVariation: 0.02, bodyHz: 30.94, bodyTauS: 0.0975, bodyGain: 7.6, bodyLope: 0.085, bodyLow: 0.8835, bodyLowMix: 0.1, bodyRollRpm: 0, intakeNoiseHz: 3801, outletLowpassHz: 2000, blockHz: 60, level: 1.195, ignitionFloor: 0.74, intakeFloor: 0.4, gains: [0.3664, 1.1367, 1] },
  truck: { layout: CROSS_PLANE_V8, idleRpm: 650, intake: 1.2, exhaust: 1.25, extractor: 1.2, ignition: 1.25, straightPipe: 1.5, mufflers: 1.3, action: 0.85, outlet: 1.6, lope: 0.0679, cycleVariation: 0.0425, bodyHz: 32.73, bodyTauS: 0.158, bodyGain: 5.395, bodyLope: 0.118, bodyLow: 0.8799, bodyLowMix: 0.1, bodyRollRpm: 0, intakeNoiseHz: 1444, outletLowpassHz: 2000, blockHz: 108.1, level: 1.154, gains: [0.399, 0.8059, 1] },
  monster: { layout: CROSS_PLANE_V8, idleRpm: 600, intake: 1.3, exhaust: 1.4, extractor: 1.3, ignition: 1.4, straightPipe: 1.8, mufflers: 1.5, action: 1.2, outlet: 2, lope: 0.13, cycleVariation: 0.0617, bodyHz: 33.11, bodyTauS: 0.0265, bodyGain: 1.122, bodyLope: 0.055, bodyLow: 0.93, bodyLowMix: 0.1553, bodyRollRpm: 12000, intakeNoiseHz: 3108, outletLowpassHz: 2000, blockHz: 60, level: 1.095, gains: [0.3374, 1.681, 1] },
  hatch: { layout: INLINE_FOUR, idleRpm: 900, intake: 0.85, exhaust: 0.85, extractor: 0.85, ignition: 0.85, straightPipe: 0.75, mufflers: 0.9, action: 0.9, outlet: 0.7, lope: 0.2, cycleVariation: 0.15, bodyHz: 24, bodyTauS: 0.0391, bodyGain: 42.23, bodyLope: 0.4, bodyLow: 0, bodyLowMix: 0.5, bodyRollRpm: 5000, intakeNoiseHz: 3571, outletLowpassHz: 2000, blockHz: 250, level: 0.6817, gains: [0.2652, 0.1053, 1] },
  suv: { layout: V6, idleRpm: 700, intake: 1.05, exhaust: 1.05, extractor: 1, ignition: 1.05, straightPipe: 1.1, mufflers: 1.15, action: 0.95, outlet: 1.1, lope: 0.31, cycleVariation: 0.216, bodyHz: 39.05, bodyTauS: 0.116, bodyGain: 334.2, bodyLope: 0.344, bodyLow: 0, bodyLowMix: 0.5, bodyRollRpm: 8000, intakeNoiseHz: 4406, outletLowpassHz: 2000, blockHz: 60, level: 0.95, gains: [0.2256, 0.1204, 1] },
};

/** A class's kernel parameters: the baseline times its factors. */
function tone(cls: VehicleClassId): ClassTone {
  const f = CLASS_FACTORS[cls];
  const b = BASELINE;
  return {
    layout: f.layout,
    idleRpm: f.idleRpm,
    redlineRpm: CLASSES[cls].redlineRpm,
    intake: b.intake * f.intake,
    exhaust: b.exhaust * f.exhaust,
    extractor: b.extractor * f.extractor,
    ignition: b.ignition * f.ignition,
    straightPipe: b.straightPipe * f.straightPipe,
    mufflers: b.mufflers.map((m) => m * f.mufflers),
    action: b.action * f.action,
    outlet: b.outlet * f.outlet,
    lope: f.lope,
    cycleVariation: f.cycleVariation,
    bodyHz: f.bodyHz,
    bodyTauS: f.bodyTauS,
    bodyGain: f.bodyGain,
    bodyLope: f.bodyLope,
    bodyLow: f.bodyLow,
    bodyLowMix: f.bodyLowMix,
    bodyRollRpm: f.bodyRollRpm,
    intakeNoiseHz: f.intakeNoiseHz,
    outletLowpassHz: f.outletLowpassHz,
    blockHz: f.blockHz,
    ignitionFloor: f.ignitionFloor ?? IGNITION_FLOOR,
    intakeFloor: f.intakeFloor ?? INTAKE_FLOOR,
    gains: [b.channelGain * f.level * f.gains[0], b.channelGain * f.level * f.gains[1], b.channelGain * f.level * f.gains[2]],
  };
}

const CLASS_TONE: Readonly<Record<VehicleClassId, ClassTone>> = {
  sedan: tone("sedan"),
  police: tone("police"),
  muscle: tone("muscle"),
  truck: tone("truck"),
  monster: tone("monster"),
  hatch: tone("hatch"),
  suv: tone("suv"),
};

/** What a voice is told when it is tuned to a class: the kernel's parameter array (`KERNEL_CFG`) and the voice layers' tuning. The worklet takes it as its first tuning and as every re-tune. */
export interface ToneMessage {
  cfg: number[];
  dsp: DspTone;
  /** The kernel's noise seed; a voice that is given none takes its own. */
  seed?: number;
}

/** How many cylinders the class's engine has. */
export function cylinderCount(cls: VehicleClassId): number {
  return LAYOUTS[CLASS_TONE[cls].layout].fire.length;
}

/** The class's firing frequency (Hz) at `rpm`: a four-stroke of N cylinders fires N x rpm / 120 times a second. */
export function firingHz(cls: VehicleClassId, rpm: number): number {
  return (cylinderCount(cls) * rpm) / 120;
}

/** Revs 0-1 of the dial: the gauge's, lifted by the gas so a standing or airborne car still revs. */
export function motorRev(gaugeRev: number, load: number): number {
  return Math.max(gaugeRev, REV_IDLE + FREE_REV_SHARE * load);
}

/** A car's forward acceleration (m/s²) as load 0-1, from two samples of its speed along its heading `dt` apart. */
export function accelLoad(along: number, prevAlong: number, dt: number): number {
  return Math.min(1, Math.max(0, (along - prevAlong) / dt / LOAD_ACCEL));
}

/** Engine load 0-1: the boost's thrust (`drive.boostK`, 0-1) if it is more than the pedal (reverse too), else how hard the car is being accelerated. */
export function motorLoad(throttle: number, boost: number, accel: number): number {
  return Math.max(boost, Math.abs(throttle), accel);
}

/** Real engine rpm for the kernel: the class's idle at `REV_IDLE` up to its redline at 1, pitched down by slow-mo's `rate`. */
export function motorRpm(cls: VehicleClassId, rev: number, rate: number): number {
  const tone = CLASS_TONE[cls];
  const rpm = tone.idleRpm + ((tone.redlineRpm - tone.idleRpm) * (rev - REV_IDLE)) / (1 - REV_IDLE);
  return rpm * Math.max(SLOWMO_PITCH_FLOOR, rate);
}

/** Writes the class's intake, engine-block and outlet levels into `out[0..2]`: the demo's 100% each, tilted per class. Set once per tuning, ahead of `MOTOR_OUTPUT_GAIN`. */
export function channelGains(out: Float64Array, cls: VehicleClassId): void {
  const gains = CLASS_TONE[cls].gains;
  out[0] = gains[0];
  out[1] = gains[1];
  out[2] = gains[2];
}

function samples(length: number, sampleRate: number): number {
  return Math.max(1, Math.round((length * sampleRate) / TONE_SAMPLE_RATE));
}

/** The kernel's parameter array for the class at `sampleRate`. */
function kernelCfg(t: ClassTone, sampleRate: number): number[] {
  const layout = LAYOUTS[t.layout];
  const cfg = new Array<number>(KERNEL_CFG.length).fill(0);
  const pipe = samples(t.straightPipe, sampleRate);
  cfg[KERNEL_CFG.cylinders] = layout.fire.length;
  cfg[KERNEL_CFG.intake] = samples(t.intake, sampleRate);
  cfg[KERNEL_CFG.exhaust] = samples(t.exhaust, sampleRate);
  cfg[KERNEL_CFG.extractor] = samples(t.extractor, sampleRate);
  cfg[KERNEL_CFG.intakeOpen] = OPEN_REFLECTION;
  cfg[KERNEL_CFG.intakeClosed] = CLOSED_REFLECTION;
  cfg[KERNEL_CFG.exhaustOpen] = OPEN_REFLECTION;
  cfg[KERNEL_CFG.exhaustClosed] = CLOSED_REFLECTION;
  cfg[KERNEL_CFG.ignition] = t.ignition;
  cfg[KERNEL_CFG.pipe] = pipe;
  cfg[KERNEL_CFG.pipeReflection] = OPEN_REFLECTION;
  cfg[KERNEL_CFG.mufflerCount] = Math.min(MAX_MUFFLER_ELEMENTS, t.mufflers.length);
  for (let m = 0; m < Math.min(MAX_MUFFLER_ELEMENTS, t.mufflers.length); m++) cfg[KERNEL_CFG.mufflerLengths + m] = samples(t.mufflers[m]!, sampleRate);
  cfg[KERNEL_CFG.action] = t.action;
  cfg[KERNEL_CFG.outlet] = samples(t.outlet, sampleRate);
  cfg[KERNEL_CFG.outletReflection] = OPEN_REFLECTION;
  cfg[KERNEL_CFG.banks] = Math.max(...layout.bank) + 1;
  cfg[KERNEL_CFG.pipeSecondBank] = Math.round(pipe * layout.secondPipe);
  cfg[KERNEL_CFG.ignitionFloor] = t.ignitionFloor;
  cfg[KERNEL_CFG.blockHz] = t.blockHz;
  cfg[KERNEL_CFG.crankJitter] = CRANK_JITTER;
  cfg[KERNEL_CFG.intakeFloor] = t.intakeFloor;
  cfg[KERNEL_CFG.lope] = t.lope;
  cfg[KERNEL_CFG.cycleVariation] = t.cycleVariation;
  cfg[KERNEL_CFG.bodyHz] = t.bodyHz;
  cfg[KERNEL_CFG.bodyTau] = t.bodyTauS;
  cfg[KERNEL_CFG.bodyGain] = t.bodyGain;
  cfg[KERNEL_CFG.bodyLope] = t.bodyLope;
  cfg[KERNEL_CFG.bodyLow] = t.bodyLow;
  cfg[KERNEL_CFG.bodyLowMix] = t.bodyLowMix;
  cfg[KERNEL_CFG.bankDelay] = Math.round((layout.bankDelayMs * sampleRate) / 1000);
  cfg[KERNEL_CFG.bodyRollRpm] = t.bodyRollRpm;
  cfg[KERNEL_CFG.outletLowpassHz] = t.outletLowpassHz;
  cfg[KERNEL_CFG.intakeNoiseHz] = t.intakeNoiseHz;
  cfg[KERNEL_CFG.highpassHz] = HIGHPASS_HZ;
  for (let k = 0; k < Math.min(MAX_CYLINDERS, layout.fire.length); k++) {
    cfg[KERNEL_CFG.fire + k] = layout.fire[k]!;
    cfg[KERNEL_CFG.bank + k] = layout.bank[k]!;
  }
  return cfg;
}

/** The tuning message for the class at `sampleRate`. Built once per class at unlock. */
export function toneMessage(cls: VehicleClassId, sampleRate: number): ToneMessage {
  const t = CLASS_TONE[cls];
  return { cfg: kernelCfg(t, sampleRate), dsp: dspTone(cls, t.idleRpm, t.redlineRpm) };
}

/** Every class's tuning message, built once at unlock, in `VEHICLE_CLASS_IDS` order. */
export function toneMessages(sampleRate: number): ToneMessage[] {
  return VEHICLE_CLASS_IDS.map((cls) => toneMessage(cls, sampleRate));
}
