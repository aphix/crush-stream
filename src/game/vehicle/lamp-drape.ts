import * as THREE from "three";

/** A lamp point met on the skin: where, the skin's outward normal there, and whether it lies on a lid. `miter`: how far a layer 1 m up stands from it, the same for every layer, so no two of them cross at a fold; the normal without one. */
export interface SkinPoint {
  p: THREE.Vector3;
  n: THREE.Vector3;
  lid: boolean;
  miter?: THREE.Vector3;
}

/** Triangles over skin points. */
export interface Patch {
  points: SkinPoint[];
  index: number[];
}

/** One skin a lamp lies on: its triangles' corners (9 numbers each, car frame), and whether it is a lid's. */
export interface SkinSheet {
  corners: ArrayLike<number>;
  lid: boolean;
}

interface Facet {
  corners: readonly THREE.Vector3[];
  n: THREE.Vector3;
  miters: readonly THREE.Vector3[];
  lid: boolean;
}

/** A facet as the outline's eye sees it: its corners counter-clockwise, `depth` toward the eye at each. */
interface FlatFacet {
  facet: Facet;
  order: readonly number[];
  at: readonly THREE.Vector2[];
  depth: readonly number[];
  box: THREE.Box2;
}

type Outline = THREE.Vector2[];

/** Two skin vertices nearer than this (m) are one. */
const WELD = 1e-5;
/** A panel's folded edge stands edge-on to the lamp by more than this (cosine): it takes no part in the skin a lens follows. */
const EDGE_ON = 0.15;
/** The longest miter at a sharp fold, as a multiple of the layer's height. */
const MITER_MOST = 2.2;
/** An overlap or a piece under this (m²) is a shared edge, not an area. */
const NO_AREA = 1e-8;
/** Skin this far (m) before other skin hides it; nearer, the two are one sheet drawn twice. */
const BEFORE = 1e-5;
/** Skin deeper than this (m) behind the outline's own span is the car's inside seen through a shut line, not what the lamp lies on. */
const GAP_DEEP = 0.025;
/** A slit no wider than about this (m) between two outer facets: what shows in it that deep behind them is the car's inside too, however near the outline's span runs. */
const SLIT = 0.001;
/** A rim point this near (m) the line between its neighbours, the skin turning less than `RIM_TURN` over it, is dropped. */
const RIM_STRAIGHT = 0.0002;
const RIM_TURN = 0.08;
/** The height (m) a rim is read straight at too: a lens's. */
const RIM_LIFT = 0.003;
/** A fold sharper than this (cosine of its half) keeps each side's own normal to shade by. */
const CREASE = 0.94;

const cross = (a: THREE.Vector2, b: THREE.Vector2, c: THREE.Vector2): number => (b.x - a.x) * (c.y - a.y) - (b.y - a.y) * (c.x - a.x);

/** The part of `outline` on the left of the line a-b (`side` 1) or on its right (-1). */
function clipped(outline: Outline, a: THREE.Vector2, b: THREE.Vector2, side: 1 | -1): Outline {
  const out: Outline = [];
  for (let i = 0; i < outline.length; i++) {
    const [p, q] = [outline[i]!, outline[(i + 1) % outline.length]!];
    const [dp, dq] = [side * cross(a, b, p), side * cross(a, b, q)];
    if (dp >= 0) out.push(p);
    if ((dp > 0 && dq < 0) || (dp < 0 && dq > 0)) out.push(p.clone().lerp(q, dp / (dp - dq)));
  }
  return out;
}

const areaOf = (outline: Outline): number => (outline.length < 3 ? 0 : THREE.ShapeUtils.area(outline));

/** The part of `outline` over the triangle `at`. */
const over = (outline: Outline, at: readonly THREE.Vector2[]): Outline => at.reduce((left, a, k) => clipped(left, a, at[(k + 1) % 3]!, 1), outline);

/** `outline` less the triangle `at`, in pieces. */
function less(outline: Outline, at: readonly THREE.Vector2[]): Outline[] {
  const out: Outline[] = [];
  let rest = outline;
  for (let k = 0; k < 3; k++) {
    const [a, b] = [at[k]!, at[(k + 1) % 3]!];
    out.push(clipped(rest, a, b, -1));
    rest = clipped(rest, a, b, 1);
  }
  return out.filter((piece) => Math.abs(areaOf(piece)) > NO_AREA);
}

function middleOf(outline: Outline): THREE.Vector2 {
  const middle = new THREE.Vector2();
  for (const p of outline) middle.add(p);
  return middle.divideScalar(outline.length);
}

/** `p`'s shares of the corners of the triangle `at`. */
function sharesAt(at: readonly THREE.Vector2[], p: THREE.Vector2): [number, number, number] {
  const area = cross(at[0]!, at[1]!, at[2]!);
  const [b, c] = [cross(at[2]!, at[0]!, p) / area, cross(at[0]!, at[1]!, p) / area];
  return [1 - b - c, b, c];
}

const depthAt = ({ at, depth }: Pick<FlatFacet, "at" | "depth">, p: THREE.Vector2): number => sharesAt(at, p).reduce((sum, share, k) => sum + share * depth[k]!, 0);

/** `outline` as triangles, corner numbers into it: a fan where it is convex. */
function triangled(outline: Outline): number[] {
  const n = outline.length;
  const sign = Math.sign(areaOf(outline));
  const convex = outline.every((p, i) => sign * cross(outline[(i + n - 1) % n]!, p, outline[(i + 1) % n]!) >= -1e-12);
  if (convex) return Array.from({ length: n - 2 }, (_, k) => [0, k + 1, k + 2]).flat();
  return THREE.ShapeUtils.triangulateShape(outline.map((p) => p.clone()), []).flat();
}

/** The one miter that lifts a point off every one of `normals` by at least the layer's height. */
function miterOver(normals: readonly THREE.Vector3[]): THREE.Vector3 {
  const distinct: THREE.Vector3[] = [];
  for (const n of normals) if (!distinct.some((other) => other.dot(n) > 0.9995)) distinct.push(n);
  const miter = new THREE.Vector3();
  for (const n of distinct) miter.add(n);
  miter.normalize();
  const least = Math.min(...distinct.map((n) => n.dot(miter)));
  return miter.multiplyScalar(Math.min(MITER_MOST, 1 / Math.max(least, 1 / MITER_MOST)));
}

/** `sheets`' triangles that face `toward`, wound or not, with the miter of every corner. */
function facetsOf(sheets: readonly SkinSheet[], toward: THREE.Vector3): Facet[] {
  return sheets.flatMap(({ corners, lid }) => {
    const around = new Map<string, THREE.Vector3[]>();
    const key = (p: THREE.Vector3): string => `${Math.round(p.x / WELD)},${Math.round(p.y / WELD)},${Math.round(p.z / WELD)}`;
    const found: { tri: THREE.Vector3[]; n: THREE.Vector3 }[] = [];
    for (let t = 0; t < corners.length; t += 9) {
      const tri = [0, 3, 6].map((c) => new THREE.Vector3(corners[t + c], corners[t + c + 1], corners[t + c + 2]));
      const n = tri[1]!.clone().sub(tri[0]!).cross(tri[2]!.clone().sub(tri[0]!));
      if (n.lengthSq() === 0) continue;
      n.normalize();
      if (n.dot(toward) < 0) n.negate();
      if (n.dot(toward) < EDGE_ON) continue;
      found.push({ tri, n });
      for (const p of tri) around.set(key(p), [...(around.get(key(p)) ?? []), n]);
    }
    const miters = new Map([...around].map(([at, normals]) => [at, miterOver(normals)]));
    return found.map(({ tri, n }) => ({ corners: tri, n, miters: tri.map((p) => miters.get(key(p))!), lid }));
  });
}

/** The eye an outline is laid on the skin from: level, square to the skin its points lie on. */
class OutlineEye {
  private readonly along: THREE.Vector3;
  private readonly toward: THREE.Vector3;

  constructor(points: readonly SkinPoint[], fallback: THREE.Vector3) {
    const toward = new THREE.Vector3();
    for (const { n } of points) toward.add(n);
    toward.y = 0;
    this.toward = toward.lengthSq() > 1e-6 ? toward.normalize() : fallback.clone();
    this.along = new THREE.Vector3(0, 1, 0).cross(this.toward);
  }

  flat(p: THREE.Vector3): THREE.Vector2 {
    return new THREE.Vector2(p.dot(this.along), p.y);
  }

  /** `facets` that meet `box` as this eye sees them. */
  flatFacets(facets: readonly Facet[], box: THREE.Box2): FlatFacet[] {
    const out: FlatFacet[] = [];
    for (const facet of facets) {
      const at = facet.corners.map((p) => this.flat(p));
      const own = new THREE.Box2().setFromPoints(at);
      const area = cross(at[0]!, at[1]!, at[2]!);
      if (Math.abs(area) < NO_AREA || !own.intersectsBox(box)) continue;
      const order = area > 0 ? [0, 1, 2] : [0, 2, 1];
      out.push({ facet, order, at: order.map((k) => at[k]!), depth: order.map((k) => facet.corners[k]!.dot(this.toward)), box: own });
    }
    return out;
  }

  /** How deep the span of the outline through `points` stands at a place, by its own triangles; -Infinity off them. */
  span(points: readonly THREE.Vector3[]): (p: THREE.Vector2) => number {
    const outline = points.map((p) => this.flat(p));
    const corners = THREE.ShapeUtils.triangulateShape(outline.map((p) => p.clone()), []);
    const triangles = corners.map((tri) => ({ at: tri.map((k) => outline[k]!), depth: tri.map((k) => points[k]!.dot(this.toward)) }));
    return (p) => {
      const under = triangles.find(({ at }) => Math.abs(cross(at[0]!, at[1]!, at[2]!)) > NO_AREA && sharesAt(at, p).every((share) => share >= -0.01));
      return under ? depthAt(under, p) : -Infinity;
    };
  }
}

/** The point of `flat`'s facet under `p`. */
function pointOn({ facet, order, at }: FlatFacet, p: THREE.Vector2): SkinPoint {
  const shares = sharesAt(at, p);
  const [place, miter] = [new THREE.Vector3(), new THREE.Vector3()];
  for (const [k, corner] of order.entries()) {
    place.addScaledVector(facet.corners[corner]!, shares[k]!);
    miter.addScaledVector(facet.miters[corner]!, shares[k]!);
  }
  const smooth = miter.clone().normalize();
  return { p: place, n: smooth.dot(facet.n) < CREASE ? facet.n : smooth, miter, lid: facet.lid };
}

/** The parts of `outline` over the facet `flat` that no other of `others` hides. */
function shownOver(outline: Outline, flat: FlatFacet, others: readonly FlatFacet[]): Outline[] {
  let pieces = [over(outline, flat.at)].filter((piece) => Math.abs(areaOf(piece)) > NO_AREA);
  if (pieces.length === 0) return pieces;
  const own = others.indexOf(flat);
  for (const [k, other] of others.entries()) {
    if (k === own || !other.box.intersectsBox(flat.box)) continue;
    pieces = pieces.flatMap((piece) => {
      const shared = over(piece, other.at);
      if (Math.abs(areaOf(shared)) <= NO_AREA) return [piece];
      const middle = middleOf(shared);
      const ahead = depthAt(other, middle) - depthAt(flat, middle);
      return ahead > BEFORE || (ahead > -BEFORE && k < own) ? less(piece, other.at) : [piece];
    });
  }
  return pieces;
}

/** Whether `flat` at `p` is seen through a slit: a facet within `SLIT` of there stands `GAP_DEEP` before it. */
function inSlit(flat: FlatFacet, p: THREE.Vector2, others: readonly FlatFacet[]): boolean {
  const near = new THREE.Box2(p.clone().subScalar(SLIT), p.clone().addScalar(SLIT));
  const square = [near.min, new THREE.Vector2(near.max.x, near.min.y), near.max, new THREE.Vector2(near.min.x, near.max.y)];
  const depth = depthAt(flat, p);
  return others.some((other) => {
    if (other === flat || !other.box.intersectsBox(near)) return false;
    const shared = over(square, other.at);
    return Math.abs(areaOf(shared)) > NO_AREA && depthAt(other, middleOf(shared)) - depth > GAP_DEEP;
  });
}

/** Whether the rim's `q` adds nothing between `p` and `r`: on their line, on one panel, the skin hardly turning, and still on their line a lens's height up (it cracked open where only the miter bends). */
function isStraight(p: SkinPoint, q: SkinPoint, r: SkinPoint): boolean {
  if (p.lid !== q.lid || q.lid !== r.lid || p.n.distanceTo(r.n) > RIM_TURN) return false;
  const offLine = (up: number): number => {
    const [a, b, c] = [p, q, r].map((s) => s.p.clone().addScaledVector(s.miter ?? s.n, up)) as [THREE.Vector3, THREE.Vector3, THREE.Vector3];
    const chord = c.sub(a);
    const length = chord.length();
    return length > 0 ? b.sub(a).cross(chord).length() / length : Infinity;
  };
  return offLine(0) < RIM_STRAIGHT && offLine(RIM_LIFT) < RIM_STRAIGHT / 2;
}

/**
 * The skin under one lamp as its drawn triangles. An outline laid on it is cut from those triangles themselves, so what is drawn over them stands the same height off them everywhere,
 * folds and all; where a shut line crosses the outline there is no skin, and the lamp ends at the panel's edge on both sides of it.
 */
export class LampDrape {
  private readonly facets: Facet[];
  private readonly toward: THREE.Vector3;
  private readonly lens: readonly SkinPoint[];

  /** `lens`: the outline of the lens (or of what lies on none) met on the skin, which it faces the way its points do. */
  constructor(sheets: readonly SkinSheet[], lens: readonly SkinPoint[]) {
    this.lens = lens;
    this.toward = new THREE.Vector3();
    for (const { n } of lens) this.toward.add(n);
    this.toward.normalize();
    this.facets = facetsOf(sheets, this.toward);
  }

  /** Whether the middle of `points` lies on this lens. */
  holds(points: readonly SkinPoint[]): boolean {
    const eye = new OutlineEye(this.lens, this.toward);
    const outline = this.lens.map(({ p }) => eye.flat(p));
    const middle = middleOf(points.map(({ p }) => eye.flat(p)));
    let inside = false;
    for (const [i, a] of outline.entries()) {
      const b = outline[(i + 1) % outline.length]!;
      if (a.y > middle.y !== b.y > middle.y && middle.x < a.x + ((middle.y - a.y) / (b.y - a.y)) * (b.x - a.x)) inside = !inside;
    }
    return inside;
  }

  private onto(points: readonly SkinPoint[]) {
    const eye = new OutlineEye(points, this.toward);
    const outline = points.map(({ p }) => eye.flat(p));
    const span = eye.span(points.map(({ p }) => p));
    const flats = eye.flatFacets(this.facets, new THREE.Box2().setFromPoints(outline));
    return { outline, flats, isOutside: (flat: FlatFacet, p: THREE.Vector2): boolean => depthAt(flat, p) > span(p) - GAP_DEEP && !inSlit(flat, p, flats) };
  }

  /** The skin inside the closed outline through `points`, cut from its triangles. */
  fill(points: readonly SkinPoint[]): Patch {
    const { outline, flats, isOutside } = this.onto(points);
    const patch: Patch = { points: [], index: [] };
    const seen = new Map<string, number>();
    for (const flat of flats) {
      for (const piece of shownOver(outline, flat, flats)) {
        if (!isOutside(flat, middleOf(piece))) continue;
        const corners = piece.map((p) => {
          const point = pointOn(flat, p);
          const key = [...[point.p.x, point.p.y, point.p.z].map((v) => Math.round(v / WELD)), ...[point.n.x, point.n.y, point.n.z].map((v) => Math.round(v * 100)), point.lid].join();
          if (!seen.has(key)) seen.set(key, patch.points.push(point) - 1);
          return seen.get(key)!;
        });
        const triangles = triangled(piece).map((k) => corners[k]!);
        for (let t = 0; t < triangles.length; t += 3) {
          const [a, b, c] = [triangles[t]!, triangles[t + 1]!, triangles[t + 2]!];
          if (a !== b && b !== c && c !== a) patch.index.push(a, b, c);
        }
      }
    }
    return patch;
  }

  /** The closed outline through `points` run along the skin: a point wherever it crosses a fold, none where the skin lies straight, and none over a shut line. */
  rim(points: readonly SkinPoint[]): SkinPoint[] {
    const { outline, flats, isOutside } = this.onto(points);
    const along: SkinPoint[] = [];
    const add = (point: SkinPoint): void => {
      const last = along[along.length - 1];
      if (last === undefined || last.lid !== point.lid || last.p.distanceTo(point.p) > 2 * WELD) along.push(point);
    };
    for (const [i, a] of outline.entries()) {
      const b = outline[(i + 1) % outline.length]!;
      const stops = crossingsOf(a, b, flats);
      for (let k = 0; k + 1 < stops.length; k++) {
        const middle = a.clone().lerp(b, (stops[k]! + stops[k + 1]!) / 2);
        const top = flats.filter(({ at }) => sharesAt(at, middle).every((share) => share >= -1e-9)).sort((p, q) => depthAt(q, middle) - depthAt(p, middle))[0];
        if (top === undefined || !isOutside(top, middle)) continue;
        add(pointOn(top, a.clone().lerp(b, stops[k]!)));
        add(pointOn(top, a.clone().lerp(b, stops[k + 1]!)));
      }
    }
    while (along.length > 1 && along[0]!.p.distanceTo(along[along.length - 1]!.p) <= 2 * WELD) along.pop();
    const kept: SkinPoint[] = [];
    for (const [i, point] of along.entries()) if (kept.length === 0 || !isStraight(kept[kept.length - 1]!, point, along[(i + 1) % along.length]!)) kept.push(point);
    return kept;
  }
}

/** Where along a-b (0 to 1, both ends in) the edges of `flats` cross it, in order. */
function crossingsOf(a: THREE.Vector2, b: THREE.Vector2, flats: readonly FlatFacet[]): number[] {
  const box = new THREE.Box2().setFromPoints([a, b]);
  const stops = [0, 1];
  for (const { at, box: own } of flats) {
    if (!own.intersectsBox(box)) continue;
    for (const [k, c] of at.entries()) {
      const d = at[(k + 1) % 3]!;
      const [dc, dd] = [cross(a, b, c), cross(a, b, d)];
      if (dc * dd > 0 || dc === dd) continue;
      const crossing = c.clone().lerp(d, dc / (dc - dd));
      const t = crossing.sub(a).dot(b.clone().sub(a)) / a.distanceToSquared(b);
      if (t > 0 && t < 1) stops.push(t);
    }
  }
  const length = a.distanceTo(b);
  return stops.sort((s, t) => s - t).filter((t, k, all) => k === 0 || (t - all[k - 1]!) * length > WELD || t === 1);
}
