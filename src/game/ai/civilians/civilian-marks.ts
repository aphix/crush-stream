import { BLACK_EYE_TICKS, drunkOf, strengthOf, weightOf } from "./civilian-body.ts";
import { dayOf } from "./civilian-clock.ts";
import { NO_PLACE, RESIDENT_INT, RESIDENT_INT_STRIDE } from "./civilian-constants.ts";
import { moodOf } from "./civilian-mood.ts";
import { MOOD } from "./civilian-names.ts";
import { ageOf, type CityState } from "./civilian-state.ts";
import { isExpecting, isMourning } from "./society-family.ts";
import { isFuneralToday } from "./society-funerals.ts";
import { VENUE } from "./society-venues.ts";

/**
 * What shows on a person, in one word the drawing reads; 0 is a plain sober adult of the usual build, so a figure nobody marks is one.
 * Bits 0-3 weight, 4-7 strength (sixteenths, exclusive-or 8), 8-10 how drunk (sevenths), 11-13 age band (exclusive-or 3), 14-15 spirits (1 low, 2 high), then `MARK`'s single bits.
 */
export const MARK = { blackEye: 1 << 16, bandage: 1 << 17, plaster: 1 << 18, mourning: 1 << 19, expecting: 1 << 20, paint: 1 << 21 } as const;

/** What a person has to wear, in the word's bits past `winter-wear.ts`'s two: dressed for a funeral (whoever is asked to one, all that day), and an ambulance crew's scrubs (no resident's). */
export const WEAR = { funeral: 1 << 24, crew: 1 << 25 } as const;

/** Where each field of the word starts (bits). */
const STRENGTH_SHIFT = 4;
const DRUNK_SHIFT = 8;
const AGE_SHIFT = 11;
const SPIRITS_SHIFT = 14;
/** Steps a build is told in. */
const BUILD_LEVELS = 16;
const BUILD_MASK = BUILD_LEVELS - 1;
/** The level of the usual build, stored as 0. */
const USUAL_BUILD = BUILD_LEVELS / 2;
const DRUNK_MOST = 7;
/** The age (years) each band after the first starts at. */
const AGE_BANDS = Uint8Array.of(6, 12, 18, 50, 65, 75, 85);
const ADULT_BAND = 3;
const SPIRITS = { plain: 0, low: 1, high: 2 } as const;
const LOW_MOODS = (1 << MOOD.sad) | (1 << MOOD.exhausted) | (1 << MOOD.lonely) | (1 << MOOD.worried) | (1 << MOOD.hurt);
const HIGH_MOODS = (1 << MOOD.happy) | (1 << MOOD.proud);

function buildLevel(value: number): number {
  return Math.min(BUILD_MASK, Math.floor(value * BUILD_LEVELS)) ^ USUAL_BUILD;
}

function ageBand(years: number): number {
  let band = 0;
  while (band < AGE_BANDS.length && years >= AGE_BANDS[band]!) band++;
  return band ^ ADULT_BAND;
}

function spiritsOf(mood: number): number {
  if (((LOW_MOODS >> mood) & 1) === 1) return SPIRITS.low;
  return ((HIGH_MOODS >> mood) & 1) === 1 ? SPIRITS.high : SPIRITS.plain;
}

/** The marks word of person `resident` at `tick`. */
export function marksWord(state: CityState, resident: number, tick: number): number {
  const { ints } = state;
  const base = resident * RESIDENT_INT_STRIDE;
  let word = buildLevel(weightOf(state, resident)) | (buildLevel(strengthOf(state, resident)) << STRENGTH_SHIFT);
  word |= Math.round(drunkOf(state, resident, tick) * DRUNK_MOST) << DRUNK_SHIFT;
  word |= ageBand(ageOf(state, resident, dayOf(tick, state.startHour))) << AGE_SHIFT;
  word |= spiritsOf(moodOf(state, resident, tick)) << SPIRITS_SHIFT;
  // The blow that gives it lands a little after the fight that writes it.
  const blackEyeLeft = ints[base + RESIDENT_INT.blackEyeUntilTick]! - tick;
  if (blackEyeLeft > 0 && blackEyeLeft <= BLACK_EYE_TICKS) word |= MARK.blackEye;
  if (tick < ints[base + RESIDENT_INT.bandageUntilTick]!) word |= MARK.bandage;
  if (tick < ints[base + RESIDENT_INT.plasterUntilTick]!) word |= MARK.plaster;
  if (isMourning(state, resident, tick)) word |= MARK.mourning;
  if (isFuneralToday(state, resident, tick)) word |= WEAR.funeral;
  if (isExpecting(state, resident)) word |= MARK.expecting;
  const work = ints[base + RESIDENT_INT.work]!;
  if (work !== NO_PLACE && state.venues.venueOf[work] === VENUE.studio) word |= MARK.paint;
  return word;
}

/** 0 the lightest build, 0.5 the usual one, towards 1 the heaviest. */
export function marksWeight(word: number): number {
  return ((word & BUILD_MASK) ^ USUAL_BUILD) / BUILD_LEVELS;
}

/** 0 the weakest build, 0.5 the usual one, towards 1 the strongest. */
export function marksStrength(word: number): number {
  return (((word >>> STRENGTH_SHIFT) & BUILD_MASK) ^ USUAL_BUILD) / BUILD_LEVELS;
}

/** 0 sober, 1 can hardly stand. */
export function marksDrunk(word: number): number {
  return ((word >>> DRUNK_SHIFT) & DRUNK_MOST) / DRUNK_MOST;
}

/** The age band, 0 to 7: under 6, under 12, under 18, a plain adult to 49, to 64, to 74, to 84, older. */
export function marksAge(word: number): number {
  return ((word >>> AGE_SHIFT) & AGE_BANDS.length) ^ ADULT_BAND;
}

/** -1 in low spirits, 0 plain, 1 in high spirits. */
export function marksSpirits(word: number): number {
  const spirits = (word >>> SPIRITS_SHIFT) & 3;
  return spirits === SPIRITS.high ? 1 : 0 - spirits;
}
