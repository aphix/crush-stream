// One triangle mesh thinned for several shapes at once: vertices are dropped where no shape misses them, so all keep one topology and every vertex left is one of the source's.

/** Of a dropped edge's length, how much counts as error whatever the surface does: it keeps flat skin's triangles even. */
const EVEN = 0.045;
/** A triangle may turn at most this far (cosine) by one drop, and is never thinner than this (its area over its longest side squared). */
const TURN = 0.5;
const THIN = 0.09;
/** No drop and no turned diagonal leaves an edge longer than this (m). */
const LONGEST = 0.07;

const sub = (P, a, b) => [P[a * 3] - P[b * 3], P[a * 3 + 1] - P[b * 3 + 1], P[a * 3 + 2] - P[b * 3 + 2]];
const cross = (u, w) => [u[1] * w[2] - u[2] * w[1], u[2] * w[0] - u[0] * w[2], u[0] * w[1] - u[1] * w[0]];
const dot = (u, w) => u[0] * w[0] + u[1] * w[1] + u[2] * w[2];
/** Twice triangle (a, b, c)'s area along its outward normal. */
const normalOf = (P, a, b, c) => cross(sub(P, b, a), sub(P, c, a));
/** How far from a sliver triangle (a, b, c) is: 0.43 for an equilateral one. */
function fullness(P, a, b, c) {
  const longest = Math.max(dot(sub(P, a, b), sub(P, a, b)), dot(sub(P, b, c), sub(P, b, c)), dot(sub(P, c, a), sub(P, c, a)));
  return Math.sqrt(dot(normalOf(P, a, b, c), normalOf(P, a, b, c))) / 2 / longest;
}

/** A binary heap of [cost, ...] entries, least first. */
class Heap {
  items = [];
  push(item) {
    const { items } = this;
    let at = items.push(item) - 1;
    for (let up; at > 0 && items[(up = (at - 1) >> 1)][0] > item[0]; at = up) items[at] = items[up];
    items[at] = item;
  }
  pop() {
    const { items } = this;
    const [first, last] = [items[0], items.pop()];
    if (items.length === 0) return first;
    let at = 0;
    for (let down; (down = 2 * at + 1) < items.length; at = down) {
      if (down + 1 < items.length && items[down + 1][0] < items[down][0]) down++;
      if (items[down][0] >= last[0]) break;
      items[at] = items[down];
    }
    items[at] = last;
    return first;
  }
}

/** The corners of a mesh as sets of triangles round each vertex. */
class Mesh {
  constructor(count, triangles) {
    this.triangles = triangles;
    this.round = Array.from({ length: count }, () => new Set());
    for (const [t, corners] of triangles.entries()) for (const v of corners) this.round[v].add(t);
  }
  near(v) {
    const out = new Set();
    for (const t of this.round[v]) for (const u of this.triangles[t]) if (u !== v) out.add(u);
    return out;
  }
  set(t, corners) {
    for (const v of this.triangles[t] ?? []) this.round[v].delete(t);
    this.triangles[t] = corners;
    for (const v of corners ?? []) this.round[v].add(t);
  }
}

/** `v`'s share of each shape's quadric: the planes of the triangles about it, by their area, as the ten numbers of a symmetric 4x4. */
function quadric(P, mesh, v) {
  const q = new Float64Array(10);
  for (const t of mesh.round[v]) {
    const n = normalOf(P, ...mesh.triangles[t]);
    const twice = Math.hypot(...n);
    if (twice === 0) continue;
    const [a, b, c] = n.map((x) => x / twice);
    const d = -(a * P[v * 3] + b * P[v * 3 + 1] + c * P[v * 3 + 2]);
    for (const [k, x] of [a * a, a * b, a * c, a * d, b * b, b * c, b * d, c * c, c * d, d * d].entries()) q[k] += (twice / 6) * x;
  }
  return q;
}

const off = (q, x, y, z) => q[0] * x * x + q[4] * y * y + q[7] * z * z + 2 * (q[1] * x * y + q[2] * x * z + q[5] * y * z + q[3] * x + q[6] * y + q[8] * z) + q[9];

/**
 * `triangles` over `shapes` (positions, m) with vertices dropped into a neighbour, the least missed first, until `wanted[part]` of each part are left (`partOf(v)`: a part's own budget, so a new chin moves no vertex of a waist). `worth(v)`: how many times dearer than plain skin the error at a vertex is.
 * `isSeam(v)`: a vertex on the mesh's cut edge, which only ever goes along that edge. Returns the triangles left.
 */
export function thinned(shapes, triangles, wanted, partOf, worth, isSeam) {
  const count = shapes[0].length / 3;
  const mesh = new Mesh(count, triangles.map((corners) => [...corners]));
  const quadrics = shapes.map((P) => Array.from({ length: count }, (_, v) => quadric(P, mesh, v)));
  const version = new Uint32Array(count);
  const heap = new Heap();
  const costOf = (v, u) => {
    let sum = 0;
    for (const [s, P] of shapes.entries()) {
      const e = sub(P, v, u);
      const long = dot(e, e);
      sum += Math.max(0, off(quadrics[s][v], P[u * 3], P[u * 3 + 1], P[u * 3 + 2])) + (EVEN * long) ** 2;
    }
    return sum * worth(v);
  };
  const offer = (v) => {
    for (const u of mesh.near(v)) if (!isSeam(v) || isSeam(u)) heap.push([costOf(v, u), v, u, version[v], version[u]]);
  };
  const mayGo = (v, u) => {
    const shared = [...mesh.near(v)].filter((w) => mesh.near(u).has(w));
    const between = [...mesh.round[v]].filter((t) => mesh.round[u].has(t));
    // A sheet stays a sheet: the two ends share just the corners of the triangles between them; a seam's ends share one triangle.
    if (shared.length !== between.length || (isSeam(v) && between.length !== 1)) return false;
    for (const t of mesh.round[v]) {
      if (between.includes(t)) continue;
      const now = mesh.triangles[t];
      const then = now.map((w) => (w === v ? u : w));
      for (const P of shapes) {
        const [a, b] = [normalOf(P, ...now), normalOf(P, ...then)];
        if (dot(a, b) < TURN * Math.hypot(...a) * Math.hypot(...b)) return false;
        for (const w of now) if (w !== v && w !== u && dot(sub(P, w, u), sub(P, w, u)) > LONGEST ** 2) return false;
        const full = fullness(P, ...then);
        if (full < THIN && full < fullness(P, ...now)) return false;
      }
    }
    return true;
  };
  const left = wanted.map(() => 0);
  for (let v = 0; v < count; v++) if (mesh.round[v].size > 0) left[partOf(v)]++;
  for (let v = 0; v < count; v++) offer(v);
  while (left.some((many, part) => many > wanted[part]) && heap.items.length > 0) {
    const [, v, u, atV, atU] = heap.pop();
    if (version[v] !== atV || version[u] !== atU || mesh.round[v].size === 0 || left[partOf(v)] <= wanted[partOf(v)] || !mayGo(v, u)) continue;
    const touched = mesh.near(v);
    for (const t of [...mesh.round[v]]) mesh.set(t, mesh.triangles[t].includes(u) ? null : mesh.triangles[t].map((w) => (w === v ? u : w)));
    for (const all of quadrics) for (let k = 0; k < 10; k++) all[u][k] += all[v][k];
    left[partOf(v)]--;
    for (const w of touched) version[w]++;
    for (const w of touched) offer(w);
    // Whoever may fall into a touched vertex is offered anew too.
    for (const w of touched) for (const x of mesh.near(w)) if (!touched.has(x) && (!isSeam(x) || isSeam(w))) heap.push([costOf(x, w), x, w, version[x], version[w]]);
  }
  evenDiagonals(shapes, mesh);
  return mesh.triangles.filter((corners) => corners !== null);
}

/** Each pair of triangles cut along their other diagonal where that leaves the thinner of them fuller on every shape and the surface no more bent. */
function evenDiagonals(shapes, mesh) {
  const bend = (P, a, b, c, d) => {
    const [m, n] = [normalOf(P, a, b, c), normalOf(P, a, d, b)];
    return dot(m, n) / (Math.hypot(...m) * Math.hypot(...n) || 1);
  };
  for (let pass = 0, turned = 1; pass < 8 && turned > 0; pass++) {
    turned = 0;
    for (let t = 0; t < mesh.triangles.length; t++) {
      for (let k = 0; k < 3 && mesh.triangles[t] !== null; k++) {
        const [a, b, c] = [0, 1, 2].map((i) => mesh.triangles[t][(k + i) % 3]);
        const other = [...mesh.round[a]].find((s) => s !== t && mesh.round[b].has(s));
        if (other === undefined) continue;
        const d = mesh.triangles[other].find((v) => v !== a && v !== b);
        if (mesh.near(c).has(d) || shapes.some((P) => dot(sub(P, c, d), sub(P, c, d)) > LONGEST ** 2)) continue;
        const gain = shapes.map((P) => Math.min(fullness(P, a, d, c), fullness(P, d, b, c)) - Math.min(fullness(P, a, b, c), fullness(P, a, d, b)));
        const bent = shapes.map((P) => bend(P, c, d, b, a) - bend(P, a, b, c, d));
        const isFlat = shapes.every((P) => dot(normalOf(P, a, d, c), normalOf(P, d, b, c)) > 0 && bend(P, a, b, c, d) > 0.8);
        if (!isFlat || Math.min(...gain) < 0.01 || Math.min(...bent) < -0.03) continue;
        mesh.set(t, [a, d, c]);
        mesh.set(other, [d, b, c]);
        turned++;
      }
    }
  }
}
