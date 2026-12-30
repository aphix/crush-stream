// Her chest as the fitted top painted on it has it: a round dome each side, and cloth spanning her cleavage at their height under the neckline.

/** How much bigger the owner wanted her bust, in volume; its measures grow by the cube root. */
const BIGGER = 1.28 ** (1 / 3);
/** Each dome's middle (m, across and up her) and how far its tip stands ahead of her breastbone. */
const DOME = { x: 0.079, y: 1.2439, out: 0.078 * BIGGER };
/** Its footprint about that middle (m): over it, under it, toward the cleavage (past the middle line, so the two meet) and toward the armpit. */
const FOOT = { above: 0.135 * BIGGER, below: 0.078 * BIGGER, inner: 0.086 * BIGGER, outer: 0.055 * BIGGER };
/** Its height is (1 - d²)^power over the footprint's distance d: a long slope to the collarbone above, full and round underneath and to the sides (a power over 1 there hollows the flanks into a cone). It fades to nothing from `fades` of the way out. */
const ROUND = { across: 0.8, up: 1.4, down: 0.7, fades: 0.6 };
/** Her breastbone is the most forward skin within this (m) of the middle and of the domes' height. */
const BONE = { half: 0.006, tall: 0.03 };
/** The cloth is whole under this height (m), gone over the second, lets go of her this far (m) under the domes' middles and is whole this much higher. */
const SPAN = { whole: 1.31, gone: 1.37, low: 0.07, eases: 0.08 };

function smooth(from, to, value) {
  const share = Math.min(1, Math.max(0, (value - from) / (to - from)));
  return share * share * (3 - 2 * share);
}

/** The foremost z of the skin of `triangles` over `P` at (x, y); -Infinity off it. */
export function frontAt(P, triangles, x, y) {
  let front = -Infinity;
  for (const [a, b, c] of triangles) {
    const [ax, ay, bx, by, cx, cy] = [P[a * 3], P[a * 3 + 1], P[b * 3], P[b * 3 + 1], P[c * 3], P[c * 3 + 1]];
    const area = (by - cy) * (ax - cx) + (cx - bx) * (ay - cy);
    if (Math.abs(area) < 1e-14) continue;
    const u = ((by - cy) * (x - cx) + (cx - bx) * (y - cy)) / area;
    const v = ((cy - ay) * (x - cx) + (ax - cx) * (y - cy)) / area;
    if (u >= 0 && v >= 0 && u + v <= 1) front = Math.max(front, u * P[a * 3 + 2] + v * P[b * 3 + 2] + (1 - u - v) * P[c * 3 + 2]);
  }
  return front;
}

/** The height (0 to 1) of the dome on `side` (1: x > 0) at (x, y). */
function domeAt(side, x, y) {
  const across = (side * x - DOME.x) / (side * x < DOME.x ? FOOT.inner : FOOT.outer);
  const up = (y - DOME.y) / (y > DOME.y ? FOOT.above : FOOT.below);
  const far = across * across + up * up;
  if (far >= 1) return 0;
  const power = far === 0 ? 1 : ROUND.across + (((y > DOME.y ? ROUND.up : ROUND.down) - ROUND.across) * up * up) / far;
  return (1 - far) ** power * (1 - smooth(ROUND.fades, 1, Math.sqrt(far)));
}

/** The x >= 0 half `P` (m) of a woman's body, small-chested, given her bust under a fitted top, in place; returns it (m): a dome's middle, its tip's z and her breastbone's behind it. `arm(v)`: how much of a vertex is the arm's. */
export function fitTop(P, triangles, arm) {
  const count = P.length / 3;
  const chest = [];
  for (let v = 0; v < count; v++) if (arm[v] < 1 && P[v * 3] >= 0 && P[v * 3 + 2] > 0 && P[v * 3 + 1] > 1.05 && P[v * 3 + 1] < 1.45) chest.push(v);
  const inChest = new Set(chest);
  const skin = triangles.filter((corners) => corners.every((v) => inChest.has(v)));
  let wall = -Infinity;
  for (const v of chest) if (P[v * 3] <= BONE.half && Math.abs(P[v * 3 + 1] - DOME.y) <= BONE.tall) wall = Math.max(wall, P[v * 3 + 2]);
  const tip = wall + DOME.out;
  const rise = tip - frontAt(P, skin, DOME.x, DOME.y);
  for (const v of chest) P[v * 3 + 2] += rise * (domeAt(1, P[v * 3], P[v * 3 + 1]) + domeAt(-1, P[v * 3], P[v * 3 + 1]));
  const spans = [];
  for (const v of chest) {
    const [across, up, front] = [P[v * 3], P[v * 3 + 1], P[v * 3 + 2]];
    const share = (1 - smooth(SPAN.whole, SPAN.gone, up)) * smooth(DOME.y - SPAN.low, DOME.y - SPAN.low + SPAN.eases, up);
    if (across < DOME.x && share > 0) spans.push([v, front + share * Math.max(0, frontAt(P, skin, DOME.x, up) - front)]);
  }
  for (const [v, z] of spans) P[v * 3 + 2] = z;
  return { x: DOME.x, y: DOME.y, wall, tip };
}
