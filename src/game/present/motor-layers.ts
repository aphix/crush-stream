import type { DamageStage, VehicleClassId } from "../vehicle/vehicle-classes.ts";

/**
 * One class's voice layers on top of the generator (the worklet's `motor-layers.js` reads these by name): the block's firing-locked thump,
 * the load-driven shaping of exhaust and intake, induction whine, off-load pops and the gear-shift thump.
 */
export interface DspTone {
  /** Filled from the class's tuning: cylinders, idle and redline rpm. */
  cylinders: number;
  idleRpm: number;
  redlineRpm: number;
  /** The block's thump, a resonance every firing strikes: its pitch (Hz), how long it rings (s), its level, and how unevenly the cylinders strike it (0..1: the lump at idle and the low rumble under high revs). */
  bodyHz: number;
  bodyTauS: number;
  bodyGain: number;
  lope: number;
  /** Exhaust and intake: gain and saturation drive at no load, and what a full pedal adds to each. */
  exhaustGain: number;
  exhaustGainLoad: number;
  exhaustDrive: number;
  exhaustDriveLoad: number;
  intakeGain: number;
  intakeGainLoad: number;
  intakeDrive: number;
  intakeDriveLoad: number;
  /** The block channel (generator vibration and the shift thump) through the same shaping; the body thump is added after it, clean. */
  blockDrive: number;
  blockDriveLoad: number;
  /** The intake's breath noise at full load. */
  suckGain: number;
  /** The exhaust's crack at every firing, harder on the pedal: its level and the pitch of its ring (Hz). */
  barkGain: number;
  barkHz: number;
  /** Induction: whine pitch (Hz) at no boost, what full boost adds, the multiple of the crank's frequency it adds, its level, boost lag (s) rising and falling, the blow-off hiss level. */
  whineHz: number;
  whineSpan: number;
  whineCrank: number;
  whineGain: number;
  boostRiseS: number;
  boostFallS: number;
  blowoffGain: number;
  /** Off-load pops: pops a second at full overrun, level, the pitch they ring at (Hz), and how many more a lift-off brings (times). */
  burbleRate: number;
  popGain: number;
  popHz: number;
  liftPops: number;
  /** The gear-shift thump: pitch (Hz), decay (s), level and the click's level. */
  shiftHz: number;
  shiftTauS: number;
  shiftGain: number;
  clickGain: number;
}

type ClassDsp = Omit<DspTone, "cylinders" | "idleRpm" | "redlineRpm">;

/**
 * A plain engine. The low end is the thump's (40-60 Hz and under, where the generator alone is thin once the revs rise); the shapers stay near linear and the
 * noise layers low, since driven hard they filled 500 Hz-2 kHz with a buzz 10 dB over the bare generator (measured per band against the generator alone).
 */
const BASE: ClassDsp = {
  bodyHz: 52,
  bodyTauS: 0.022,
  bodyGain: 3.6,
  blockDrive: 1,
  blockDriveLoad: 0.3,
  lope: 0.15,
  exhaustGain: 1,
  exhaustGainLoad: 0.3,
  exhaustDrive: 1,
  exhaustDriveLoad: 0.4,
  intakeGain: 1,
  intakeGainLoad: 0.2,
  intakeDrive: 1,
  intakeDriveLoad: 0.2,
  suckGain: 0.15,
  barkGain: 0.42,
  barkHz: 650,
  whineHz: 0,
  whineSpan: 0,
  whineCrank: 0,
  whineGain: 0,
  boostRiseS: 0.3,
  boostFallS: 0.25,
  blowoffGain: 0,
  burbleRate: 0.6,
  popGain: 0.35,
  popHz: 900,
  liftPops: 1.5,
  shiftHz: 80,
  shiftTauS: 0.08,
  shiftGain: 5,
  clickGain: 0.7,
};

/** Each class's character on top of `BASE`: the sporty ones pop and whine a little, the heavy ones are deeper, slower and lumpier. */
const CLASS_DSP: Readonly<Record<VehicleClassId, Partial<ClassDsp>>> = {
  sedan: {},
  police: { barkGain: 0.5, barkHz: 600, bodyHz: 49, bodyTauS: 0.025, bodyGain: 4, lope: 0.25, burbleRate: 2, popGain: 0.5, liftPops: 2, shiftHz: 70, shiftTauS: 0.09, shiftGain: 5.5, clickGain: 0.8 },
  muscle: {
    bodyHz: 41,
    barkGain: 0.77,
    barkHz: 450,
    bodyTauS: 0.03,
    bodyGain: 4.8,
    lope: 0.55,
    exhaustGainLoad: 0.5,
    suckGain: 0.3,
    whineCrank: 5.5,
    whineGain: 0.12,
    boostRiseS: 0.25,
    boostFallS: 0.2,
    burbleRate: 9,
    popGain: 0.9,
    popHz: 700,
    liftPops: 3,
    shiftHz: 62,
    shiftTauS: 0.09,
    shiftGain: 7,
    clickGain: 1,
  },
  truck: {
    bodyHz: 32,
    barkGain: 0.63,
    barkHz: 320,
    bodyTauS: 0.035,
    bodyGain: 5.2,
    lope: 0.35,
    suckGain: 0.25,
    whineHz: 700,
    whineSpan: 900,
    whineGain: 0.04,
    boostRiseS: 0.6,
    boostFallS: 0.5,
    burbleRate: 0,
    shiftHz: 50,
    shiftTauS: 0.14,
    shiftGain: 9,
    clickGain: 1.1,
  },
  monster: {
    bodyHz: 27,
    barkGain: 0.5,
    barkHz: 260,
    bodyTauS: 0.04,
    bodyGain: 5.6,
    lope: 0.6,
    exhaustGainLoad: 0.5,
    intakeGainLoad: 0.8,
    suckGain: 1,
    whineCrank: 4,
    whineGain: 0.18,
    boostRiseS: 0.4,
    boostFallS: 0.3,
    burbleRate: 3.5,
    popGain: 1.2,
    popHz: 350,
    liftPops: 2,
    shiftHz: 42,
    shiftTauS: 0.16,
    shiftGain: 10,
    clickGain: 0.9,
  },
  hatch: {
    bodyHz: 66,
    barkGain: 0.35,
    barkHz: 1000,
    bodyTauS: 0.018,
    bodyGain: 2.8,
    lope: 0.1,
    whineHz: 1200,
    whineSpan: 2600,
    whineGain: 0.08,
    boostRiseS: 0.45,
    boostFallS: 0.3,
    blowoffGain: 0.55,
    burbleRate: 6,
    popGain: 0.5,
    popHz: 1300,
    liftPops: 3,
    shiftHz: 100,
    shiftTauS: 0.06,
    shiftGain: 3.5,
    clickGain: 0.8,
  },
  suv: { bodyHz: 42, bodyTauS: 0.027, bodyGain: 4, burbleRate: 0, shiftHz: 58, shiftTauS: 0.1, shiftGain: 6, clickGain: 0.6 },
};

/** A damaged engine's induction is hurt (a split turbo whines less) and it backfires more; a stalled one is silent anyway. */
const STAGE_SHARES: Readonly<Record<DamageStage, { whine: number; pops: number }>> = {
  healthy: { whine: 1, pops: 1 },
  dented: { whine: 1, pops: 1 },
  damaged: { whine: 0.5, pops: 1.5 },
  limping: { whine: 0.2, pops: 2 },
  dead: { whine: 0, pops: 0 },
};

/** The class's layers at a damage stage; the generator tuning's cylinders and revs come from the caller. */
export function dspTone(cls: VehicleClassId, stage: DamageStage, cylinders: number, idleRpm: number, redlineRpm: number): DspTone {
  const share = STAGE_SHARES[stage];
  const c = { ...BASE, ...CLASS_DSP[cls] };
  return { cylinders, idleRpm, redlineRpm, ...c, whineGain: c.whineGain * share.whine, blowoffGain: c.blowoffGain * share.whine, burbleRate: c.burbleRate * share.pops };
}

/** Which ear the voice is heard from: another car at a distance, the followed car from behind, or from inside its cabin. */
type Perspective = "other" | "chase" | "cabin";

/** Per perspective: multipliers on the class's intake, block and outlet channel gains, the cabin boom's boost (dB) and the most the lowpass opens (Hz). */
interface PerspectiveMix {
  intake: number;
  block: number;
  outlet: number;
  boomDb: number;
  openHz: number;
}

/** The chase view hears the exhaust's weight; the cabin hears the block and the intake through glass and a boomy shell, the exhaust far behind. */
export const PERSPECTIVES: Readonly<Record<Perspective, PerspectiveMix>> = {
  other: { intake: 1, block: 0.9, outlet: 1.15, boomDb: 0, openHz: 20000 },
  chase: { intake: 0.8, block: 1.15, outlet: 1.35, boomDb: 0, openHz: 20000 },
  cabin: { intake: 1.25, block: 1.7, outlet: 0.45, boomDb: 5, openHz: 2400 },
};

/** The cabin's boom sits here (Hz), where a sedan's shell resonates. */
export const CABIN_BOOM_HZ = 105;

/** The perspectives by index (what `perspectiveFor` returns). */
export const PERSPECTIVE_NAMES: readonly Perspective[] = ["other", "chase", "cabin"];

/** The perspective index of a voice: any car but the followed one is `other`; the followed one is `cabin` in the first-person view (the eye is in it), else `chase`. */
export function perspectiveFor(isPriority: boolean, firstPerson: boolean): number {
  if (!isPriority) return 0;
  return firstPerson ? 2 : 1;
}

/** The lowpass ceiling falls to this share at each doubling of distance past `AIR_REF_M`, never under `AIR_FLOOR_HZ`: at 70 m, the farthest a car is heard, a car in the recordings has no energy over 1 kHz. */
const AIR_FALLOFF_PER_DOUBLING = 0.4;
const AIR_REF_M = 8;
const AIR_FLOOR_HZ = 1100;

/** The lowpass ceiling (Hz) for a car `distance` m from the listener. */
export function distanceCutoff(distance: number): number {
  const doublings = Math.log2(Math.max(distance, AIR_REF_M) / AIR_REF_M);
  return Math.max(AIR_FLOOR_HZ, 20000 * AIR_FALLOFF_PER_DOUBLING ** doublings);
}

/** A far car also loses its lows: the highpass climbs from `HIGHPASS_NEAR_HZ` at `AIR_REF_M` to `HIGHPASS_FAR_HZ` at `HIGHPASS_FAR_M`, the farthest a car is heard (a distant recording keeps 56% of its energy in 250-500 Hz), and stays there. */
export const HIGHPASS_NEAR_HZ = 10;
const HIGHPASS_FAR_HZ = 450;
const HIGHPASS_FAR_M = 70;
/** The highpass's resonance (dB): flat (Butterworth) up close, rising to `HIGHPASS_Q_FAR_DB` at the far point, where it stands the 250-500 Hz band up over the 120-250 Hz one a 12 dB/oct slope alone leaves. It rises with the eighth power of the distance's reach, so the peak does not sweep through the low harmonics of a car at mid distance. */
export const HIGHPASS_Q_NEAR_DB = -3.01;
const HIGHPASS_Q_FAR_DB = 6;
const HIGHPASS_Q_POWER = 8;

/** How far along its climb the highpass is at `distance` m: 0 up to `AIR_REF_M`, 1 from `HIGHPASS_FAR_M` on. */
function highpassReach(distance: number): number {
  return Math.min(1, Math.log2(Math.max(distance, AIR_REF_M) / AIR_REF_M) / Math.log2(HIGHPASS_FAR_M / AIR_REF_M));
}

/** The highpass corner (Hz) for a car `distance` m from the listener. */
export function distanceHighpass(distance: number): number {
  return HIGHPASS_NEAR_HZ * (HIGHPASS_FAR_HZ / HIGHPASS_NEAR_HZ) ** highpassReach(distance);
}

/** The highpass's resonance (dB) for a car `distance` m from the listener. */
export function distanceHighpassQ(distance: number): number {
  return HIGHPASS_Q_NEAR_DB + (HIGHPASS_Q_FAR_DB - HIGHPASS_Q_NEAR_DB) * highpassReach(distance) ** HIGHPASS_Q_POWER;
}

/** Speed of sound (m/s): a voice is delayed by its distance over this. */
export const SPEED_OF_SOUND = 343;
/** The longest a voice is delayed (s): the delay node's capacity, 0.25 s is 85 m, past the farthest voice that is heard (`VOICE_KEEP_DISTANCE`, 77 m). */
export const MAX_DOPPLER_DELAY_S = 0.25;

/** The delay (s) of a voice `distance` m from the listener; the delay's slope as the distance changes is the Doppler shift. */
export function dopplerDelay(distance: number): number {
  return Math.min(MAX_DOPPLER_DELAY_S, distance / SPEED_OF_SOUND);
}

/** The fastest a delay moves (s per s) as real motion: a car closing at 30 m/s moves it 0.09. A step of more than this per tick is a cut (a respawn, a camera cut, a car newly followed): no car makes it, and gliding through it would bend the pitch by a third for half a second. */
const DELAY_SLEW = 0.3;

/** One voice's delay line, driven a tick at a time: the line's `delayTime` ramps to the distance's delay over each tick, and a cut (a step over `DELAY_SLEW` a second) sets it at once, which `step` reports so the owner can dip its gain over the click. A line that takes a new source (`restart`) also sets straight to its target delay: its owner holds the line's input silent for the new car's delay first, so the jump reads only silence and the new car arrives `delay` late, as sound does. Remembers what it last wrote so a ramp is anchored where it began and a delay that did not move writes nothing. */
export class DopplerDelay {
  private last = 0;
  /** The audio time the last write ends at; negative: the line starts over. */
  private end = -1;

  /** The next source is another one: the line jumps to its delay at its next `step`. */
  restart(): void {
    this.end = -1;
  }

  /** Moves `param` toward the delay of `distance` m over the tick from `now`; true when it was a cut and the delay was set at once (the voice is playing: it clicks unless dipped). */
  step(param: AudioParam, distance: number, tick: number, now: number): boolean {
    const want = dopplerDelay(distance);
    if (this.end < 0) {
      param.setValueAtTime(want, now);
      this.last = want;
      this.end = now;
      return false;
    }
    if (want === this.last) return false;
    const cut = Math.abs(want - this.last) > DELAY_SLEW * tick;
    if (cut) {
      // A write at or before the ramp still pending would make it ramp back from here.
      if (this.end > now) param.cancelScheduledValues(now);
      param.setValueAtTime(want, now);
    } else {
      // A ramp interpolates from the event before it: after a late tick that event is in the past, so the value is pinned at `now` first.
      if (now > this.end) param.setValueAtTime(this.last, now);
      param.linearRampToValueAtTime(want, now + tick);
    }
    this.last = want;
    this.end = cut ? now : now + tick;
    return cut;
  }
}

/** `out` as the class's channel gains times the perspective's multipliers. */
export function perspectiveGains(out: Float64Array, gains: ArrayLike<number>, view: Perspective): void {
  const mix = PERSPECTIVES[view];
  out[0] = gains[0]! * mix.intake;
  out[1] = gains[1]! * mix.block;
  out[2] = gains[2]! * mix.outlet;
}

/** A gear change only thumps after this long (s) since the last one, so a speed hovering at a bucket's edge does not chatter. */
export const SHIFT_GAP_S = 0.35;
/** The torque cut of a shift: the load is this share of itself for this long (s), and the revs fall at the slower time constant (s). */
export const SHIFT_CUT_SHARE = 0.15;
export const SHIFT_CUT_S = 0.14;
export const SHIFT_RPM_TAU_S = 0.1;
/** The shift trigger stays up this long (s), and the thump lands this share of the torque cut after the shift (the clutch comes back in). */
export const SHIFT_PULSE_S = 0.03;
export const SHIFT_THUMP_AT = 0.6;

/** The thump's strength (0..1) for a shift at `load`: a hard upshift is heavy, a downshift a blip's worth. */
export function shiftStrength(load: number, up: boolean): number {
  return up ? 0.4 + 0.6 * load : 0.3 + 0.2 * load;
}

/** What a change of gear (`previous` to `gear`, 0 is reverse or a standstill) is to the sound: 1 an upshift, -1 a downshift, 0 nothing (no change, reverse, a jump of more than one gear (a respawn), or one inside `SHIFT_GAP_S` of the last). */
export function shiftKind(previous: number, gear: number, sinceShiftS: number): number {
  if (Math.abs(gear - previous) !== 1 || gear === 0 || previous === 0 || sinceShiftS < SHIFT_GAP_S) return 0;
  return gear > previous ? 1 : -1;
}
