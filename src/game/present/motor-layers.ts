import type { VehicleClassId } from "../vehicle/vehicle-classes.ts";

/**
 * One class's voice layers on top of the kernel (the worklet's `motor-layers.js` reads these by name): induction whine, off-load pops and the
 * gear-shift thump. What the kernel models itself (load, firing, the block's thump, broken parts) is not a layer.
 */
export interface DspTone {
  /** Filled from the class's tuning: idle and redline rpm. */
  idleRpm: number;
  redlineRpm: number;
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

type ClassDsp = Omit<DspTone, "idleRpm" | "redlineRpm">;

/** A plain engine: no induction, the sedan's pops, a mild shift. */
const BASE: ClassDsp = {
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

/** Each class's character on top of `BASE`: the sporty ones pop and whine a little, the heavy ones are deeper and slower. */
const CLASS_DSP: Readonly<Record<VehicleClassId, Partial<ClassDsp>>> = {
  sedan: { shiftGain: 11.4, clickGain: 1.59, popGain: 0.91 },
  police: { burbleRate: 2, popGain: 0.519, liftPops: 2, shiftHz: 70, shiftTauS: 0.09, shiftGain: 6.514, clickGain: 0.9417 },
  muscle: { whineCrank: 5.5, whineGain: 0.1067, boostRiseS: 0.25, boostFallS: 0.2, burbleRate: 9, popGain: 0.596, popHz: 700, liftPops: 3, shiftHz: 62, shiftTauS: 0.09, shiftGain: 2.386, clickGain: 0.3412 },
  truck: { whineHz: 700, whineSpan: 900, whineGain: 0.0512, boostRiseS: 0.6, boostFallS: 0.5, burbleRate: 0, shiftHz: 50, shiftTauS: 0.14, shiftGain: 3.286, clickGain: 0.4089, popGain: 0.7795 },
  monster: { whineCrank: 4, whineGain: 0.1919, boostRiseS: 0.4, boostFallS: 0.3, burbleRate: 3.5, popGain: 1.184, popHz: 350, liftPops: 2, shiftHz: 42, shiftTauS: 0.16, shiftGain: 1.487, clickGain: 0.4455 },
  hatch: { whineHz: 1200, whineSpan: 2600, whineGain: 0.08, boostRiseS: 0.45, boostFallS: 0.3, blowoffGain: 0.55, burbleRate: 6, popGain: 0.638, popHz: 1300, liftPops: 3, shiftHz: 100, shiftTauS: 0.06, shiftGain: 8.8, clickGain: 2.0 },
  suv: { burbleRate: 0, shiftHz: 58, shiftTauS: 0.1, shiftGain: 10.2, clickGain: 2.3 },
};

/** The class's layers; the kernel tuning's revs come from the caller. */
export function dspTone(cls: VehicleClassId, idleRpm: number, redlineRpm: number): DspTone {
  return { idleRpm, redlineRpm, ...BASE, ...CLASS_DSP[cls] };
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

/** The lowpass ceiling falls to this share at each doubling of distance from `AIR_REF_M` to `AIR_FAR_M`, then faster to `AIR_FAR_END_HZ` at `AIR_FAR_END_M`, the farthest a car is heard (two lowpass stages in series, 24 dB/oct): there a car in the recordings has no energy over 1 kHz. */
const AIR_FALLOFF_PER_DOUBLING = 0.4;
const AIR_REF_M = 8;
const AIR_FAR_M = 50;
const AIR_FAR_END_M = 70;
const AIR_FAR_END_HZ = 660;

/** The lowpass ceiling (Hz) for a car `distance` m from the listener. */
export function distanceCutoff(distance: number): number {
  const reach = Math.max(distance, AIR_REF_M);
  const near = 20000 * AIR_FALLOFF_PER_DOUBLING ** Math.log2(Math.min(reach, AIR_FAR_M) / AIR_REF_M);
  return reach <= AIR_FAR_M ? near : near * (AIR_FAR_END_HZ / near) ** Math.min(1, (reach - AIR_FAR_M) / (AIR_FAR_END_M - AIR_FAR_M));
}

/** The second lowpass stage's corner (Hz) for a car `distance` m away: open (20 kHz) to `AIR_FAR_M`, then closing geometrically onto `distanceCutoff` by `AIR_FAR_END_M`, so only a car at the edge of hearing loses its highs at 24 dB/oct and a car 20-50 m off keeps the one stage it had. */
export function farCutoff(distance: number): number {
  const reach = Math.max(distance, AIR_REF_M);
  if (reach <= AIR_FAR_M) return 20000;
  return 20000 * (distanceCutoff(reach) / 20000) ** Math.min(1, (reach - AIR_FAR_M) / (AIR_FAR_END_M - AIR_FAR_M));
}

/** A far car also loses its lows: the highpass climbs from `HIGHPASS_NEAR_HZ` at `AIR_REF_M` to `HIGHPASS_FAR_HZ` at `HIGHPASS_FAR_M`, the farthest a car is heard (a distant recording keeps 56% of its energy in 250-500 Hz), and stays there. */
export const HIGHPASS_NEAR_HZ = 10;
const HIGHPASS_FAR_HZ = 425;
const HIGHPASS_FAR_M = 70;
/** The highpass's resonance (dB): flat (Butterworth) up close, rising to `HIGHPASS_Q_FAR_DB` at the far point, where it stands the 250-500 Hz band up over the 120-250 Hz one a 12 dB/oct slope alone leaves. It rises with the eighth power of the distance's reach, so the peak does not sweep through the low harmonics of a car at mid distance. */
export const HIGHPASS_Q_NEAR_DB = -3.01;
const HIGHPASS_Q_FAR_DB = 3;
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

/** A delay step faster than this (s per s, a 300 m/s closing speed) in one tick is a cut (a respawn, a camera cut, a car newly followed): no car makes it, while two cars at 55 m/s head-on past a moving camera stay well under it and ramp at their real rate. */
const CUT_RATE = 300 / SPEED_OF_SOUND;

/** The ramps end at most this far (s) past the audio clock: a frame clock that runs ahead of it shortens a ramp in place of piling up delay. */
const MAX_LEAD_S = 0.15;

/** One voice's delay line, driven a tick at a time: the line's `delayTime` ramps to the distance's delay over each tick, each ramp from where the last one ended (the audio clock moves a whole output buffer at a time, so a ramp begun at its "now" would overlap the last one or leave a gap: a pitch that flutters), and a cut (a step over `CUT_RATE` a second) sets it at once, which `step` reports so the owner can dip its gain over the click. A line that takes a new source (`restart`) also sets straight to its target delay: its owner holds the line's input silent for the new car's delay first, so the jump reads only silence and the new car arrives `delay` late, as sound does. Remembers what it last wrote so a ramp is anchored where it began and a delay that did not move writes nothing. */
export class DopplerDelay {
  private last = 0;
  /** The audio time the last write ends at. */
  private end = 0;
  private started = false;

  /** The next source is another one: the line jumps to its delay at its next `step`. */
  restart(): void {
    this.started = false;
  }

  /** Moves `param` toward the delay of `distance` m over the tick from `now`; true when it was a cut and the delay was set at once (the voice is playing: it clicks unless dipped). */
  step(param: AudioParam, distance: number, tick: number, now: number): boolean {
    const want = dopplerDelay(distance);
    if (this.started && want === this.last) return false;
    const cut = this.started && Math.abs(want - this.last) > CUT_RATE * tick;
    if (cut || !this.started) {
      // A write before a ramp still pending would make it ramp on from here.
      if (this.end > now) param.cancelScheduledValues(now);
      param.setValueAtTime(want, now);
      this.started = true;
      this.last = want;
      this.end = now;
      return cut;
    }
    const from = Math.max(this.end, now);
    const to = Math.min(from + tick, now + MAX_LEAD_S);
    // The clock stands still (a suspended page, a buffer longer than the lead): the next ramp makes this tick's way too.
    if (to <= from) return false;
    // A ramp interpolates from the event before it: after a late tick that event is in the past, so the value is pinned at `now` first.
    if (now > this.end) param.setValueAtTime(this.last, now);
    param.linearRampToValueAtTime(want, to);
    this.last = want;
    this.end = to;
    return false;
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
