// The bones' shares of the skin made gentle along it: a joint rounds as it bends, and no share climbs faster than its joint's band allows.

/** The steepest a share may climb (1/m), a little under what `ragdoll-mesh.test.ts` allows for the arm, the elbow and the knee. */
const STEEPEST = { arm: 19, elbow: 14, knee: 14.2 };
/** How many times a share is averaged with its neighbours'. */
const PASSES = { arm: 12, elbow: 3, knee: 33 };

/** Averaging leaves long faint tails: a share this near none or all of a joint's is none or all, and what is between fills the span. */
const TAIL = { arm: 0.05, elbow: 0.12, knee: 0.08 };

/** This little of a bone, or this little short of all of it (of 255), is none and all: a garment off the joint rides one bone. */
const TRACE = 6;
/** No arm moves the neck: its share fades out toward the body's middle between these distances from it (m). The neck's skin follows the head, and a vertex has two bones. */
const [NECK_SIDE, ARM_WHOLE] = [0.1, 0.15];

/** `triangles`' edges both ways as [from, to, length on `P`]. */
function edgesOf(P, triangles) {
  const edges = new Map();
  for (const [a, b, c] of triangles) for (const [from, to] of [[a, b], [b, c], [c, a], [b, a], [c, b], [a, c]]) edges.set(`${from},${to}`, [from, to, Math.hypot(P[from * 3] - P[to * 3], P[from * 3 + 1] - P[to * 3 + 1], P[from * 3 + 2] - P[to * 3 + 2])]);
  return [...edges.values()];
}

/** The largest whole numbers (0 to 255) under `share` that climb no faster than `steepest` along `edges`. */
function eased(share, edges, steepest) {
  const under = share.map((w) => Math.round(255 * w));
  for (let moved = true; moved; ) {
    moved = false;
    for (const [from, to, length] of edges) {
      const most = under[from] + Math.floor(255 * steepest * length);
      if (under[to] > most) [under[to], moved] = [most, true];
    }
  }
  return under;
}

/** Each of `shares` (0 to 1 by vertex) evened out over the skin of `triangles` on `P` and held to its joint's steepest climb, as whole numbers of 255. */
export function gentle(shares, P, triangles) {
  const edges = edgesOf(P, triangles);
  const out = {};
  for (const [joint, share] of Object.entries(shares)) {
    let now = Float64Array.from(share);
    for (let pass = 0; pass < PASSES[joint]; pass++) {
      const [sum, all] = [new Float64Array(now.length), new Float64Array(now.length)];
      for (const [from, to] of edges) [sum[to], all[to]] = [sum[to] + now[from], all[to] + 1];
      now = now.map((own, v) => (all[v] === 0 ? own : 0.5 * own + (0.5 * sum[v]) / all[v]));
    }
    now = now.map((w) => Math.min(1, Math.max(0, (w - TAIL[joint]) / (1 - 2 * TAIL[joint]))));
    if (joint === "arm") now = now.map((w, v) => w * Math.min(1, Math.max(0, (Math.abs(P[v * 3]) - NECK_SIDE) / (ARM_WHOLE - NECK_SIDE))));
    // Held from under and from over by turns, the middle of the two stays where the joint is.
    const low = eased(now, edges, STEEPEST[joint]);
    const high = eased(now.map((w) => 1 - w), edges, STEEPEST[joint]).map((w) => 255 - w);
    out[joint] = eased(low.map((w, v) => (w + high[v]) / 510), edges, STEEPEST[joint]).map((w) => (w <= TRACE ? 0 : w >= 255 - TRACE ? 255 : w));
  }
  return out;
}
