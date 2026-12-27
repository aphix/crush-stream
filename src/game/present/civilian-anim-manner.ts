import { marksAge, marksDrunk, marksSpirits, marksStrength, marksWeight } from "../ai/civilians/civilian-marks.ts";
import type { ActivityPose } from "./civilian-anim.ts";

/** Bits of her look word give her a pace and an amplitude of her own; none set is neither. */
const PACE_LOOK_SHIFT = 12;
const AMPLITUDE_LOOK_SHIFT = 19;
const SPREAD_BITS = 7;
const SPREAD_SIZE = 1 << SPREAD_BITS;
/** The bits as a number from -1 (the top half set, all of it) to just under 1, 0 for none set. */
const CENTRED = Float64Array.from({ length: SPREAD_SIZE }, (_, raw) => (raw >= SPREAD_SIZE / 2 ? raw - SPREAD_SIZE : raw) / (SPREAD_SIZE / 2));

/** What shapes how somebody moves, each 0 to 1 but the two of her own, which go either way of 0. */
export const MANNER = { old: 0, child: 1, heavy: 2, strong: 3, drunk: 4, low: 5, high: 6, brisk: 7, ample: 8 } as const;
const MANNERS = 9;
/** How old each age band of the marks moves, and how much a child. */
const OLD = Float64Array.of(0, 0, 0, 0, 0.15, 0.45, 0.75, 1);
const CHILD = Float64Array.of(1, 0.7, 0.25, 0, 0, 0, 0, 0);
/** The marks' build that is nobody's in particular. */
const USUAL_BUILD = 0.5;

/** The manner of the person posed (`readManner`): a slot each, not arguments, for the reason `solve` gives. */
export const manner = new Float64Array(MANNERS);

/** `manner` = how `pose`'s person moves, from what shows on her and from her look word. */
export function readManner(pose: ActivityPose): void {
  const { marks, variant } = pose;
  const age = marksAge(marks);
  const spirits = marksSpirits(marks);
  manner[MANNER.old] = OLD[age]!;
  manner[MANNER.child] = CHILD[age]!;
  manner[MANNER.heavy] = Math.max(0, marksWeight(marks) - USUAL_BUILD) / USUAL_BUILD;
  manner[MANNER.strong] = Math.max(0, marksStrength(marks) - USUAL_BUILD) / USUAL_BUILD;
  manner[MANNER.drunk] = marksDrunk(marks);
  manner[MANNER.low] = spirits < 0 ? 1 : 0;
  manner[MANNER.high] = spirits > 0 ? 1 : 0;
  manner[MANNER.brisk] = CENTRED[(variant >>> PACE_LOOK_SHIFT) & (SPREAD_SIZE - 1)]!;
  manner[MANNER.ample] = CENTRED[(variant >>> AMPLITUDE_LOOK_SHIFT) & (SPREAD_SIZE - 1)]!;
}

/** What each whole manner adds to a row of figures. */
type MannerTable<Figure extends string> = Readonly<Partial<Record<keyof typeof MANNER, Readonly<Partial<Record<Figure, number>>>>>>;

/** `table` as rows of `names`' figures, one row a manner, for `addManners`. */
export function packManners<Figure extends string>(table: MannerTable<Figure>, names: readonly Figure[]): Float64Array {
  const packed = new Float64Array(MANNERS * names.length);
  for (const [name, row] of Object.entries(MANNER)) for (let at = 0; at < names.length; at++) packed[row * names.length + at] = table[name as keyof typeof MANNER]?.[names[at]!] ?? 0;
  return packed;
}

/** `into` and what the posed person's manner adds to it. */
export function addManners(packed: Float64Array, into: Float64Array): void {
  for (let row = 0; row < MANNERS; row++) {
    const share = manner[row]!;
    if (share === 0) continue;
    const from = row * into.length;
    for (let at = 0; at < into.length; at++) into[at] = into[at]! + share * packed[from + at]!;
  }
}
