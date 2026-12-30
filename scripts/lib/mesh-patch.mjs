// Parts of a closed quad mesh replaced by a smooth surface over the same vertices: what a clothed, painted figure must not show (eye sockets, the mouth's inside, ears, toes).
import * as THREE from "three";

/** Each vertex's neighbours along the quads' edges, and round each vertex in no order. */
export function neighboursOf(count, quads) {
  const near = Array.from({ length: count }, () => new Set());
  for (const quad of quads) for (let k = 0; k < quad.length; k++) {
    near[quad[k]].add(quad[(k + 1) % quad.length]);
    near[quad[(k + 1) % quad.length]].add(quad[k]);
  }
  return near.map((set) => [...set]);
}

/** Solves the symmetric positive definite system `a` x = `b` (three columns) in place by Cholesky's way; x is left in `b`. */
function solve(a, b, n) {
  for (let j = 0; j < n; j++) {
    for (let k = 0; k < j; k++) {
      const ljk = a[j * n + k];
      if (ljk !== 0) for (let i = j; i < n; i++) a[i * n + j] -= a[i * n + k] * ljk;
    }
    const root = Math.sqrt(a[j * n + j]);
    for (let i = j; i < n; i++) a[i * n + j] /= root;
  }
  for (let c = 0; c < 3; c++) {
    for (let i = 0; i < n; i++) {
      let sum = b[i * 3 + c];
      for (let k = 0; k < i; k++) sum -= a[i * n + k] * b[k * 3 + c];
      b[i * 3 + c] = sum / a[i * n + i];
    }
    for (let i = n - 1; i >= 0; i--) {
      let sum = b[i * 3 + c];
      for (let k = i + 1; k < n; k++) sum -= a[k * n + i] * b[k * 3 + c];
      b[i * 3 + c] = sum / a[i * n + i];
    }
  }
}

/** `patch`'s vertices moved, in place, to the least sum of squared `terms` (each a list of [vertex, weight]) over them, the other vertices still. */
function settle(positions, patch, terms) {
  const slot = new Map(patch.map((v, i) => [v, i]));
  const n = patch.length;
  const a = new Float64Array(n * n);
  const b = new Float64Array(n * 3);
  for (const entries of terms) {
    for (const [v, w] of entries) {
      const i = slot.get(v);
      if (i === undefined) continue;
      for (const [u, x] of entries) {
        const j = slot.get(u);
        if (j !== undefined) a[i * n + j] += w * x;
        else for (let c = 0; c < 3; c++) b[i * 3 + c] -= w * x * positions[u * 3 + c];
      }
    }
  }
  solve(a, b, n);
  for (let i = 0; i < n; i++) for (let c = 0; c < 3; c++) positions[patch[i] * 3 + c] = b[i * 3 + c];
}

/** `patch`'s vertices moved, in place, onto a film stretched over its rim: every vertex in the middle of its neighbours. */
export function stretchOver(positions, near, patch) {
  const inside = new Set(patch);
  settle(positions, patch, patch.flatMap((v) => near[v].filter((u) => !inside.has(u) || u > v).map((u) => [[v, 1], [u, -1]])));
}

/** `patch`'s vertices moved, in place, onto the least bent surface that leaves the skin round it with no crease: the film first, then its curvature evened by the film's own shape (cotangent weights). */
export function roundOver(positions, near, quads, patch) {
  stretchOver(positions, near, patch);
  const about = new Set(patch.flatMap((v) => [v, ...near[v]]));
  const pull = new Map([...about].map((v) => [v, new Map()]));
  const area = new Map([...about].map((v) => [v, 0]));
  const add = (v, u, w) => pull.get(v)?.set(u, (pull.get(v).get(u) ?? 0) + w);
  for (const quad of quads) {
    if (!quad.some((v) => about.has(v))) continue;
    // Both ways of cutting the quad, half each, so no diagonal is favoured.
    for (const corners of [[0, 1, 2], [0, 2, 3], [0, 1, 3], [1, 2, 3]]) {
      const at = corners.map((k) => quad[k]);
      for (let k = 0; k < 3; k++) {
        const [o, v, u] = [at[k], at[(k + 1) % 3], at[(k + 2) % 3]];
        let [dot, vv, uu] = [0, 0, 0];
        for (let c = 0; c < 3; c++) {
          const [x, y] = [positions[v * 3 + c] - positions[o * 3 + c], positions[u * 3 + c] - positions[o * 3 + c]];
          [dot, vv, uu] = [dot + x * y, vv + x * x, uu + y * y];
        }
        const twice = Math.sqrt(Math.max(1e-16, vv * uu - dot * dot));
        const w = Math.max(0.05, Math.min(5, dot / twice)) / 4;
        add(v, u, w);
        add(u, v, w);
        if (area.has(o)) area.set(o, area.get(o) + twice / 12);
      }
    }
  }
  settle(positions, patch, [...about].map((v) => {
    const scale = 1 / Math.sqrt(area.get(v));
    const entries = [...pull.get(v)];
    return [[v, scale * entries.reduce((sum, [, w]) => sum + w, 0)], ...entries.map(([u, w]) => [u, -scale * w])];
  }));
}

/** Skin crammed together evened out: `P`'s vertices moved, in place, half way to the middle of their neighbours `passes` times, each by its `share` (0 to 1): along the skin, and out of it or into it by `sinks` of that, so a limb keeps its girth. */
export function relax(P, near, triangles, share, { passes, sinks }) {
  const moved = [];
  for (const [v, w] of share.entries()) if (w > 0) moved.push(v);
  const about = triangles.filter((corners) => corners.some((v) => share[v] > 0));
  const at = (v) => new THREE.Vector3().fromArray(P, v * 3);
  for (let pass = 0; pass < passes; pass++) {
    const out = new Map(moved.map((v) => [v, new THREE.Vector3()]));
    for (const [a, b, c] of about) {
      const normal = at(b).sub(at(a)).cross(at(c).sub(at(a)));
      for (const v of [a, b, c]) out.get(v)?.add(normal);
    }
    const next = moved.map((v) => {
      const step = near[v].reduce((sum, u) => sum.add(at(u)), new THREE.Vector3()).multiplyScalar(1 / near[v].length).sub(at(v));
      const normal = out.get(v).normalize();
      return step.addScaledVector(normal, (sinks - 1) * step.dot(normal)).multiplyScalar(0.5 * share[v]).add(at(v));
    });
    for (const [k, v] of moved.entries()) next[k].toArray(P, v * 3);
  }
}

/** `patch` with every vertex within `rings` edges of it. */
export function grown(near, patch, rings) {
  const all = new Set(patch);
  for (let ring = 0; ring < rings; ring++) for (const v of [...all]) for (const u of near[v]) all.add(u);
  return [...all];
}

/** `patch` split into its connected parts. */
export function partsOf(near, patch) {
  const left = new Set(patch);
  const parts = [];
  while (left.size > 0) {
    const part = [left.values().next().value];
    left.delete(part[0]);
    for (let at = 0; at < part.length; at++) for (const u of near[part[at]]) if (left.delete(u)) part.push(u);
    parts.push(part);
  }
  return parts;
}

/** The rings a cap is made of, as shares of its radius; its middle is one vertex. */
const RINGS = [0.86, 0.72, 0.58, 0.44, 0.3, 0.15];

/**
 * New skin for `patch` (a disc of skin, whose own quads would not lie flat: toes are tubes on narrow feet): rings about a middle, as many vertices a ring as its rim has. Its places are on the unit disc, its rim's vertices
 * in order on the circle by their share of the rim's length in `positions`. Returns the rim, whose vertices are outside the patch, the patch's vertices `used`, the place of each, and all `quads` with the patch's replaced.
 */
export function capped(positions, quads, patch) {
  const inside = new Set(patch);
  const next = new Map();
  for (const quad of quads) {
    if (!quad.some((v) => inside.has(v))) continue;
    for (let k = 0; k < quad.length; k++) {
      const [a, b] = [quad[k], quad[(k + 1) % quad.length]];
      if (inside.has(a) || inside.has(b)) continue;
      // An edge two of the patch's quads share runs both ways: it is inside the disc, not on its rim.
      if (next.get(b) === a) next.delete(b);
      else next.set(a, b);
    }
  }
  const rim = [next.keys().next().value];
  for (let v = next.get(rim[0]); v !== rim[0]; v = next.get(v)) {
    if (v === undefined || rim.length > next.size) throw new RangeError("the patch's rim is no single loop");
    rim.push(v);
  }
  const gap = (a, b) => Math.hypot(positions[a * 3] - positions[b * 3], positions[a * 3 + 1] - positions[b * 3 + 1], positions[a * 3 + 2] - positions[b * 3 + 2]);
  const lengths = rim.map((v, k) => gap(v, rim[(k + 1) % rim.length]));
  const whole = lengths.reduce((sum, length) => sum + length, 0);
  const used = patch.slice(0, RINGS.length * rim.length + 1);
  if (used.length <= RINGS.length * rim.length) throw new RangeError("the patch has too few vertices for its rings");
  const places = new Map();
  let along = 0;
  for (const [k, v] of rim.entries()) {
    const turn = (2 * Math.PI * along) / whole;
    places.set(v, [Math.cos(turn), Math.sin(turn)]);
    for (const [r, share] of RINGS.entries()) places.set(used[r * rim.length + k], [share * Math.cos(turn), share * Math.sin(turn)]);
    along += lengths[k];
  }
  const middle = used.at(-1);
  places.set(middle, [0, 0]);
  const loops = [rim, ...RINGS.map((_, r) => used.slice(r * rim.length, (r + 1) * rim.length))];
  const skin = loops.flatMap((loop, r) => loop.map((a, k) => {
    const b = loop[(k + 1) % loop.length];
    const under = loops[r + 1];
    return under === undefined ? [a, b, middle] : [a, b, under[(k + 1) % loop.length], under[k]];
  }));
  return { rim, used, at: (v) => places.get(v), quads: [...quads.filter((quad) => !quad.some((v) => inside.has(v))), ...skin] };
}
