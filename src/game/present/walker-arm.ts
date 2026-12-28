import { detAcos, detAsin, detAtan2, detCos, detSin } from "../kernel/physics-core.js";
import { PALM_UP } from "../world/openworld/held-items.ts";
import { JOINTS, PARTS } from "./ragdoll-body.ts";

/** The dummy's arm (`PARTS`): from the shoulder joint to the elbow's, and from there to the middle of the palm. */
const UPPER = JOINTS[1][3] - JOINTS[2][3];
const FORE = JOINTS[2][3] - PALM_UP;
/** The shoulder joint from the torso's centre: out to a side and up. */
export const SHOULDER_OUT = JOINTS[3][2];
export const SHOULDER_UP = JOINTS[3][3] - PARTS[0].c[1];
/** The arm stretches this far (m): a hair under straight, so the elbow never locks. */
const ARM_MAX = (UPPER + FORE) * 0.995;
/** Folded to the elbow's 120 degrees the palm is this near (m) the shoulder. */
const ARM_MIN = 0.33;
/** How far (rad) the arm swings back, and up in front of him: well short of the half turn, where a shoulder's angle wraps. */
const SWING_BACK = 0.9;
const SWING_UP = -2.85;
/** How far (rad) an arm leans out to its side or across him. */
const ROLL_MOST = 0.9;
/** The elbow's own limit (rad). */
const ELBOW_MOST = -2.05;

/** Shoulder swing (negative: forward and up), shoulder roll (positive: toward +x) and elbow bend (negative: the forearm forward) of one arm: where each lands in a `solveArm` output. */
export const ARM = { SWING: 0, ROLL: 1, ELBOW: 2 } as const;

/** Solves the arm whose palm is at (`dx`, `dy`, `dz`) from its shoulder joint, in the torso's own frame (x to the side, y up, z forward), into `out`: the elbow behind a hand that is down, before one that is up. A palm out of reach is brought in. */
export function solveArm(out: Float64Array, dx: number, dy: number, dz: number): void {
  const far = Math.sqrt(dx * dx + dy * dy + dz * dz);
  const reach = Math.max(ARM_MIN, Math.min(ARM_MAX, far));
  const toward = detAtan2(-dz, -dy);
  const wrapped = toward > SWING_BACK ? toward - 2 * Math.PI : toward;
  const elbow = Math.max(ELBOW_MOST, detAcos((UPPER * UPPER + FORE * FORE - reach * reach) / (2 * UPPER * FORE)) - Math.PI);
  // The palm in the upper arm's frame: along it, and before it by the elbow's bend. The roll takes only the first out to a side.
  const along = UPPER + FORE * detCos(elbow);
  const side = far > 1e-9 ? (dx * reach) / (far * along) : 0;
  const roll = Math.max(-ROLL_MOST, Math.min(ROLL_MOST, detAsin(Math.max(-1, Math.min(1, side)))));
  out[ARM.SWING] = Math.max(SWING_UP, Math.min(SWING_BACK, wrapped + detAtan2(-FORE * detSin(elbow), along * detCos(roll))));
  out[ARM.ROLL] = roll;
  out[ARM.ELBOW] = elbow;
}
