/** Quantities every context shares (kernel: no imports). The sim is SI; readouts, specs and bars speak km/h. */

/** km/h per m/s. */
export const KPH_PER_MS = 3.6;
/** The sim's gravity (m/s²): every fall, toss and debris arc uses it. */
export const GRAVITY = 9.6;
/**
 * The speed (m/s) and the spin (rad/s) under which a wreck, or a loose part on two points or more, is at rest: twice the pull of gravity over 1/120 s, the number it was tuned at, which is still 1.5 times what the pacer's coarsest
 * slice (1/90 s) lets gravity add. Never from a slice's own `dt`: that put a slide's stop at 0.16 m/s in a 1/120 s slice and 0.053 in a 1/360 s one, so the distance a part slid depended on how the world cut the step.
 */
export const REST_SPEED = (2 * GRAVITY) / 120;

/**
 * The sim's step rates (Hz). Two independent inputs, `FINE_HZ` and `SLICES_PER_STEP`; what follows from them is computed in code,
 * never a constant of its own (a slice is `1 / FINE_HZ`, a quiet step `1 / QUIET_HZ`). Going to a 120 Hz quiet step is
 * `SLICES_PER_STEP = 2`, and the step can never stop dividing the fine floor. Source: the owner's call, moved by measurement
 * (`docs/CONTACT_PARITY.md`, "The physics step").
 */
/** The fine floor: the finest slice (s⁻¹) the sim solves contact in, and the pacer's step on a device that keeps up. */
export const FINE_HZ = 240;
/** Fine slices in one quiet step, and in a step cut for contact: the quiet step is this many fine slices long. */
export const SLICES_PER_STEP = 3;
/** The quiet step's rate: how often the sim steps with nothing in contact (`SimPacer`'s coarse floor, `stepWorld`'s one-slice step). */
export const QUIET_HZ = FINE_HZ / SLICES_PER_STEP;
/** The display frame the engine's clock and the tests advance with. */
export const FRAME_HZ = 60;

/** A body this far (m) from a map's middle is out of the world: a runaway, not a ride. From about 1e16 m on a cell count no longer grows by one, and a loop over the cells round it never ends. */
export const OUT_OF_WORLD = 1e7;

/** A body drawn between two states that lie further apart than this (m) was placed (a respawn), not driven: it is drawn where it landed. */
export const TELEPORT_M = 5;

/** Cables alive at once; the oldest goes for one more. */
export const MAX_TETHERS = 6;
/** Numbers a cable takes in the rows `TetherSet.spans` fills: the car one end is on (-1: none), where that end is (x, y, z), and the same of the other end. */
export const CABLE_ROW = 8;
/** The language of everything the game writes and says. */
export const LANGUAGE = "en";
/** The winch's reeling speed (m/s), in the sim's cables and the dummies' world's ropes alike: a sedan 40 m out is within 4.5 m of its anchor in about 1.7 s (`tether.test.ts`). */
export const WINCH_SPEED = 28;
/** The shortest (m) a winch reels a cable to: a cable already shorter than this is left as it is. */
export const WINCH_MIN_LENGTH = 3;
