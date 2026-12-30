import { once } from "../kernel/scalar.ts";
import { BODY_VERTICES, bodyIndex } from "./dummy-bodies.ts";
import { KNEE_HALF_BAND, restFits, RIG_KNEE_Y } from "./dummy-fit.ts";
import { smooth } from "./dummy-rig.ts";

/**
 * How the body's skin is shared between the bones at its shoulders, elbows and knees. The bands of `dummy-fit.ts` bend the baked pose to the rig's and are cut straight across the limb; a joint that then bends
 * folds the skin at their edges. Here each share is evened out along the skin itself, so it climbs as the mesh runs. The resting body is as the bands left it.
 */
type SkinWeights = { arm: Float32Array; elbow: Float32Array; knee: Float32Array };

/** How many times each share is averaged with its neighbours': more rounds the joint further and drags more of the chest with the arm. */
const ARM_PASSES = 8;
const ELBOW_PASSES = 6;
const KNEE_PASSES = 4;
/** Averaging leaves long faint tails: a share this near none or all is none or all, and what is between is stretched to fill the span. */
const TAIL = 0.05;
/** Beside the neck, over this height (m), the arm takes no skin it did not have: the trapezius is shared with the head. */
const TRAPEZIUS_Y = 1.36;

/** Each baked body vertex's lowest-numbered vertex at the same point: the bake splits vertices along seams, and split vertices shade apart. */
export function seamTwins(rest: Float32Array): Int32Array {
  const first = new Map<string, number>();
  const twin = new Int32Array(BODY_VERTICES);
  for (let v = 0; v < BODY_VERTICES; v++) {
    const key = `${rest[v * 3]},${rest[v * 3 + 1]},${rest[v * 3 + 2]}`;
    const seen = first.get(key);
    if (seen === undefined) first.set(key, v);
    twin[v] = seen ?? v;
  }
  return twin;
}

/** `share` averaged `passes` times, half its own and half its neighbours' over the body's edges, where `isFree`; seam twins stay equal. */
function evened(share: Float32Array, passes: number, twin: Int32Array, isFree: (vertex: number) => boolean): Float32Array {
  const index = bodyIndex();
  let now = share.slice();
  for (let pass = 0; pass < passes; pass++) {
    const sums = new Float32Array(BODY_VERTICES);
    const counts = new Uint16Array(BODY_VERTICES);
    for (let t = 0; t < index.length; t += 3) {
      for (let k = 0; k < 3; k++) {
        const [a, b] = [twin[index[t + k]!]!, twin[index[t + ((k + 1) % 3)]!]!];
        sums[a]! += now[b]!;
        sums[b]! += now[a]!;
        counts[a]!++;
        counts[b]!++;
      }
    }
    now = now.map((own, v) => (isFree(v) && counts[twin[v]!]! > 0 ? 0.5 * own + (0.5 * sums[twin[v]!]!) / counts[twin[v]!]! : own));
  }
  return now.map((w) => Math.min(1, Math.max(0, (w - TAIL) / (1 - 2 * TAIL))));
}

/** Every build's shares, from the man's fit: the three share one topology, so a vertex is the same anatomy on each. */
export const skinWeights = once((): SkinWeights => {
  const { rest, shoulderWeight, elbowWeight, hipWeight, neckWeight } = restFits().man;
  const twin = seamTwins(rest);
  const isLeg = (v: number): boolean => shoulderWeight[v] === 0 && hipWeight[v]! >= 1;
  const knee = Float32Array.from({ length: BODY_VERTICES }, (_, v) => (isLeg(v) ? smooth(RIG_KNEE_Y + KNEE_HALF_BAND, RIG_KNEE_Y - KNEE_HALF_BAND, rest[v * 3 + 1]!) : 0));
  return {
    arm: evened(shoulderWeight, ARM_PASSES, twin, (v) => elbowWeight[v] === 0 && hipWeight[v] === 0 && neckWeight[v] === 0 && (shoulderWeight[v]! > 0 || rest[v * 3 + 1]! < TRAPEZIUS_Y)),
    // Only within its band: over it a cast on the forearm would climb past the elbow.
    elbow: evened(elbowWeight, ELBOW_PASSES, twin, (v) => elbowWeight[v]! > 0),
    knee: evened(knee, KNEE_PASSES, twin, isLeg),
  };
});
