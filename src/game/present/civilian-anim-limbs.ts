import { PARTS, ANKLE_Y } from "./ragdoll-body.ts";
import { SHIN_LENGTH, THIGH_LENGTH, type PoseSink } from "./civilian-anim-rig.ts";
import { FOOT_RISE, FOOT_TURN, readFoot, seatQuery } from "./dummy-seat.ts";

/** How far (m) a shoe's heel stands behind its ankle and its toe ahead of it: the foot part's near and far ends. */
export const HEEL_BEHIND = PARTS[10].h[2] - PARTS[10].c[2];
export const TOE_AHEAD = PARTS[10].c[2] + PARTS[10].h[2];
/** A weight or a reach under this is not worth solving. */
export const NEGLIGIBLE_WEIGHT = 1e-4;

/**
 * The two-bone solve's reach and answer. A double passed as an argument or returned is boxed on the heap whenever the call is not inlined, and forty dummies posed a frame must allocate nothing,
 * so doubles go through slots like these and the functions take indices and objects.
 */
export const solve = new Float64Array(7);
export const SOLVE_UPPER = 0;
export const SOLVE_LOWER = 1;
export const SOLVE_FORWARD = 2;
export const SOLVE_DOWN = 3;
export const SOLVE_LINE = 4;
export const SOLVE_OFFSET = 5;
export const SOLVE_BEND = 6;

/** A limb of segments `SOLVE_UPPER` and `SOLVE_LOWER` reaching `SOLVE_FORWARD` ahead and `SOLVE_DOWN` below its root: the answer is the straight reach's angle (swing convention: negative is forward), how far off that line the upper segment sits, and the joint's bend, in `SOLVE_LINE`, `SOLVE_OFFSET` and `SOLVE_BEND`. */
export function solveTwoBone(): void {
  const upper = solve[SOLVE_UPPER]!;
  const lower = solve[SOLVE_LOWER]!;
  const forward = solve[SOLVE_FORWARD]!;
  const down = solve[SOLVE_DOWN]!;
  const reach = Math.min(upper + lower, Math.max(Math.abs(upper - lower) + NEGLIGIBLE_WEIGHT, Math.sqrt(forward * forward + down * down)));
  solve[SOLVE_LINE] = Math.atan2(-forward, down);
  solve[SOLVE_OFFSET] = Math.acos(Math.max(-1, Math.min(1, (upper * upper + reach * reach - lower * lower) / (2 * upper * reach))));
  solve[SOLVE_BEND] = Math.PI - Math.acos(Math.max(-1, Math.min(1, (upper * upper + lower * lower - reach * reach) / (2 * upper * lower))));
}

/** `solveTwoBone` for a leg. */
export function solveLeg(): void {
  solve[SOLVE_UPPER] = THIGH_LENGTH;
  solve[SOLVE_LOWER] = SHIN_LENGTH;
  solveTwoBone();
}

/** `seatQuery[FOOT_RISE]` = how high (m) the ankle of slot `slot`'s foot stands over the floor with the foot turned over by `seatQuery[FOOT_TURN]`: on her own shoe, or (a sink with no tables) on the foot part's toe or heel. */
export function readFootRise(sink: PoseSink, slot: number): void {
  if (sink.seatAt !== undefined) {
    readFoot(sink.seatTables!, sink.seatAt(slot));
    return;
  }
  // Past a quarter turn the sole is on top: the ankle's height is the toe's reach alone.
  const over = seatQuery[FOOT_TURN]!;
  seatQuery[FOOT_RISE] = ANKLE_Y * Math.max(0, Math.cos(over)) + Math.max(TOE_AHEAD * Math.sin(over), -HEEL_BEHIND * Math.sin(over));
}
