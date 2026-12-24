import * as THREE from "three";
import { mergeGeometries } from "three/addons/utils/BufferGeometryUtils.js";
import { detAtan2, detCos, detSin, hypot2 } from "../kernel/physics-core.js";
import { WELL_PANEL } from "./constants.ts";
import type { BodyStyle } from "./car-variants.ts";
import { floorY, rockerAt } from "./car-lines.ts";
import { ROCKER, bootCut, ensureOutwardNormals, lerp, loftFromRings, sampleSlice, TUB_EDGE, WELL_LINER_WIDTH, type BodySource, type Pt } from "./car-mesh.ts";
import { carFrame } from "./car-rig.ts";

/**
 * The wheel wells: the liner over each tyre (in both builds: the cage carries it), the hump that closes the liner where it stands up
 * through an open floor (a bed's wheel tubs in both builds, else the drawn body's only), and on the drawn body the arch's lip.
 */

/** The liner's middle across the car: over the tyre, or held inside the body side where the tyre stands outboard of it (the monster's). */
function linerX(wx: number, wz: number, style: BodyStyle): number {
  const hw = sampleSlice(wz, style.profile).hw;
  return Math.abs(wx) > hw ? Math.sign(wx) * (hw - WELL_LINER_WIDTH / 2) : wx;
}

/** A drawn liner's outer end stands this far (m) inside the body side round its opening, behind the lip's return, so no end shows past the skin. */
const LINER_TUCK = 0.01;
/** A liner's arc segments: the cage's housing as the sim cut it; the drawn one, dark and seen through the arch, in fewer chords. */
const LINER_SEGMENTS = { cage: 14, drawn: 10 } as const;

/**
 * Each wheel's liner: a half-tube over the tyre. Drawn, its outer end follows the `loft`'s side round the opening (`LINER_TUCK` in),
 * it is two-sided (the paint culls back faces: the bay sees its outside, the tyre its inside), and where the tyre stands outboard of
 * the body (the monster's) it closes its inboard end, so the arch opens onto a dark well up to its crown, not through the body: at the
 * liner's end, or at a floor's side wall where one stands over it (the bed's, which culls from the arch's side).
 */
export function makeWellLiners(style: BodyStyle, source: BodySource, loft?: THREE.BufferGeometry): THREE.BufferGeometry[] {
  const r = style.arch.radius;
  return carFrame(style).wheels.map(([wx, wy, wz]) => {
    const x = linerX(wx, wz, style);
    const wall = source === "drawn" && x !== wx ? style.arch.wellWall : undefined;
    const widen = wall === undefined ? 0 : Math.abs(x) - WELL_LINER_WIDTH / 2 - wall;
    // Drawn, each foot ends at the rocker over it where that stands above the hub, so no liner hangs below the body side.
    const foot = (sign: number) => {
      const c = source === "drawn" ? Math.min(1, (rockerAt(wz + sign * r, style) - wy) / r) : 0;
      return c > 0 ? detAtan2(c, Math.sqrt(1 - c * c)) : 0;
    };
    // θ 0 is the front foot on the right side, the rear foot on the left (turned about y).
    const [start, end] = wx > 0 ? [foot(1), foot(-1)] : [foot(-1), foot(1)];
    const geo = new THREE.CylinderGeometry(r, r, WELL_LINER_WIDTH + widen, LINER_SEGMENTS[source], 1, true, start, Math.PI - start - end);
    geo.rotateZ(Math.PI / 2);
    geo.rotateY(wx > 0 ? 0 : Math.PI);
    geo.translate(x - (Math.sign(wx) * widen) / 2, wy, wz);
    if (source === "cage") return withLinerUv(geo);
    if (!loft) throw new Error(`${style.id}: a drawn liner needs the drawn loft its ends fit inside`);
    tuckOuterEnd(geo, loft, Math.sign(wx), Math.abs(x), wy, wz, r);
    const inside = geo.clone();
    const index = inside.getIndex()!;
    for (let t = 0; t < index.count; t += 3) {
      const b = index.getX(t + 1);
      index.setX(t + 1, index.getX(t + 2));
      index.setX(t + 2, b);
    }
    const parts: THREE.BufferGeometry[] = [geo, inside];
    if (x !== wx) {
      // A half disc over the hub, facing out through the opening, its feet trimmed as the liner's (θ 0 is the rear foot on the right).
      const floor = wellFloor(style, source, wy, wz);
      const bedWall = sampleSlice(wz, style.profile).hw - BED_WALL_INSET + 2 * HUMP_SINK;
      const end = wall ?? (floor < Infinity ? bedWall : Math.abs(x) - WELL_LINER_WIDTH / 2);
      const [capStart, capEnd] = wx > 0 ? [foot(-1), foot(1)] : [foot(1), foot(-1)];
      const turn = (Math.sign(wx) * Math.PI) / 2;
      const cap = new THREE.CircleGeometry(r, LINER_SEGMENTS.drawn, capStart, Math.PI - capStart - capEnd).rotateY(turn);
      // An inboard wall stands behind the bed's side wall: over the bed floor the opening still meets a cap at that wall.
      if (wall !== undefined && floor < Infinity) parts.push(overFloor(r, floor - wy).rotateY(turn).translate(Math.sign(wx) * bedWall, wy, wz));
      parts.push(cap.translate(Math.sign(wx) * end, wy, wz));
    }
    const liner = mergeGeometries(parts, false);
    if (!liner) throw new Error("Failed to merge a wheel-well liner's sides");
    for (const g of parts) g.dispose();
    return withLinerUv(liner);
  });
}

/** The segment of a disc of radius `r` about the origin (in the x-y plane, as `CircleGeometry`) over the chord at y = `above`. */
function overFloor(r: number, above: number): THREE.BufferGeometry {
  const from = detAtan2(above, Math.sqrt(r * r - above * above));
  return new THREE.ShapeGeometry(new THREE.Shape().absarc(0, 0, r, from, Math.PI - from, false), 7);
}

function withLinerUv(geo: THREE.BufferGeometry): THREE.BufferGeometry {
  const uv = geo.getAttribute("uv") as THREE.BufferAttribute;
  for (let i = 0; i < uv.count; i++) uv.setXY(i, 0.12, i / uv.count);
  return geo;
}

/** A liner's end is held inside the body side this far (m) past its opening (nearer, the opening's edge still rolls in), sampled every `STEP`. */
const LINER_SKIN = { from: 0.05, to: 0.08, step: 0.005 } as const;

/**
 * Pulls the liner's outer-end vertices (|x| = `mid` + half its width, on side `side`) in to `LINER_TUCK` inside the loft's narrowest
 * side over that band past the opening there (outward from the hub), never in past the liner's middle.
 */
function tuckOuterEnd(geo: THREE.BufferGeometry, loft: THREE.BufferGeometry, side: number, mid: number, wy: number, wz: number, r: number): void {
  const pos = geo.getAttribute("position") as THREE.BufferAttribute;
  const outer = mid + WELL_LINER_WIDTH / 2;
  for (let v = 0; v < pos.count; v++) {
    if (pos.getX(v) * side < outer - 1e-6) continue;
    const [y, z] = [pos.getY(v), pos.getZ(v)];
    const [uy, uz] = [(y - wy) / r, (z - wz) / r];
    let skin = Infinity;
    for (let seek = LINER_SKIN.from; seek <= LINER_SKIN.to + 1e-9; seek += LINER_SKIN.step) {
      const x = loftSideX(loft, side, y + uy * seek, z + uz * seek);
      if (x > -Infinity) skin = Math.min(skin, x);
    }
    if (skin === Infinity) continue;
    pos.setX(v, side * Math.max(mid, Math.min(outer, skin - LINER_TUCK)));
  }
}

/** A hump clears the liner it closes by this much (m), and sinks this far into the floor and wall it stands on. */
const HUMP_CLEAR = 0.015;
const HUMP_SINK = 0.005;
/** The floor's side wall stands this far (m) in from the body side (`halfRing`'s floor edge). */
const BED_WALL_INSET = 0.06;
/** Its top's inner edge is rounded off over this much (m); rings along it, from floor to floor over the wheel. */
const HUMP_ROUND = 0.03;
/** A hump's rings along the car: a style's wheel tub (in the cage too) in the sim's eight; the drawn body's own hump in six. */
const HUMP_STEPS = { tub: 8, drawn: 6 } as const;

/** The open floor (m) the liner of the wheel at (`wy`, `wz`) stands up through (the style's tubs, and drawn the boot's hollow; not the bay), or Infinity. */
function wellFloor(style: BodyStyle, source: BodySource, wy: number, wz: number): number {
  const r = style.arch.radius;
  const cut = source === "drawn" ? bootCut(style) : null;
  const floors = cut ? [...style.tubs, [cut.rear, cut.front, cut.floor] as const] : style.tubs;
  let floor = Infinity;
  for (const [z0, z1, f] of floors) {
    const top = Math.max(f, floorY(wz, style));
    const reach = top > wy ? Math.sqrt(Math.max(0, r * r - (top - wy) ** 2)) : r;
    if (wy + r > top && wz + reach > z0 + TUB_EDGE && wz - reach < z1 - TUB_EDGE) floor = Math.min(floor, top);
  }
  return floor;
}

/**
 * Over each wheel whose liner stands up through an open floor (`wellFloor`), a hump from the floor's side wall inward, its top a half
 * ellipse along the car: a style's `wheelTub` in both builds, else on the drawn body one to just past the liner's inner edge, 1.5 cm over
 * the liner's arc. The floor between the humps stays flat (`halfRing`). Null when there is none.
 */
export function wellHumpGeometry(style: BodyStyle, source: BodySource): THREE.BufferGeometry | null {
  const tub = style.wheelTub;
  if (source === "cage" && !tub) return null;
  const r = style.arch.radius;
  const steps = tub ? HUMP_STEPS.tub : HUMP_STEPS.drawn;
  const humps: THREE.BufferGeometry[] = [];
  for (const [wx, wy, wz] of carFrame(style).wheels) {
    const floor = wellFloor(style, source, wy, wz);
    if (floor === Infinity) continue;
    const rise = tub ? tub.rise : wy + r + HUMP_CLEAR - floor;
    const half = tub ? tub.length / 2 : (floor > wy ? Math.sqrt(r * r - (floor - wy) ** 2) : r) + HUMP_CLEAR;
    const inner = tub
      ? sampleSlice(wz, style.profile).hw - BED_WALL_INSET - tub.width
      : Math.abs(linerX(wx, wz, style)) - WELL_LINER_WIDTH / 2 - HUMP_CLEAR - HUMP_ROUND;
    const side = Math.sign(wx);
    const rings: Pt[][] = [];
    const zs: number[] = [];
    for (let k = 0; k <= steps; k++) {
      const a = (k / steps - 0.5) * Math.PI;
      const z = wz + half * detSin(a);
      const wall = sampleSlice(z, style.profile).hw - BED_WALL_INSET + HUMP_SINK;
      const top = floor + Math.max(rise * detCos(a), 2 * HUMP_SINK);
      const round = Math.min(HUMP_ROUND, (top - floor) / 2);
      const bottom = floor - HUMP_SINK;
      rings.push(
        [
          [wall, bottom],
          [inner, bottom],
          [inner, top - round],
          [inner + round, top],
          [wall, top],
        ].map(([x, y]) => ({ x: side * x!, y: y! })),
      );
      zs.push(z);
    }
    if (inner >= rings[steps / 2]![0]!.x * side) continue;
    const hump = loftFromRings(rings, zs, 0, 1, false);
    ensureOutwardNormals(hump);
    humps.push(hump);
  }
  return merged(humps);
}

/** Rings round an arch's lip from the rear foot over the top to the front foot (each foot's leg adds one). */
const LIP_ARC_STEPS = 12;
/** The lip's toe sinks this far (m) into the skin it fairs into. */
const LIP_SINK = 0.004;
/** A squared lip's outline: the superellipse exponent its corners follow (2 = the round opening). */
const LIP_SQUARE = 4;
/** The lip rolls under the opening's edge over this radius (m), so its crown catches light over a shaded underside; its return runs this deep (m) past the skin into the well. */
const LIP_ROLL = 0.01;
const LIP_RETURN = 0.035;
/** A box flare's face steps out over its outer `STEP` (m). */
const LIP_STEP = 0.016;
/** The lip's crown stands this share of its width out from the opening's edge. */
const LIP_CROWN_SHARE = 0.1;

/**
 * The lip's section (m) as [out from the opening's edge, off the skin, primer tone]: its toe faired into the skin (a `stepped` face
 * rises over `LIP_STEP` to a flat crown, so its outer edge reads), its crown, rolled round the edge and returned into the well, toned
 * as the well (`WELL_PANEL`) from the roll's underside so the edge reads over a dark gap. `split`: the crown's inner edge has a second
 * point in the well's tone; blended from paint (0) to the well (3) across the roll, the tone passes bare steel (1), a pale strip down the opening's legs.
 */
function lipSection(flare: number, width: number, stepped: boolean, split: boolean): (readonly [number, number, number])[] {
  const crown = LIP_CROWN_SHARE * width;
  const section: (readonly [number, number, number])[] = stepped
    ? [
        [width, -LIP_SINK, 0],
        [width - LIP_STEP, flare, 0],
        [crown, flare, 0],
        ...(split ? [[crown, flare, WELL_PANEL] as const] : []),
        [crown - LIP_ROLL, flare - LIP_ROLL, WELL_PANEL],
      ]
    : [
        [width, -LIP_SINK, 0],
        [width * 0.45, flare * 0.6, 0],
        [crown, flare, 0],
        [crown - LIP_ROLL, flare - LIP_ROLL, 0],
        [crown - 0.7 * LIP_ROLL, flare - 1.7 * LIP_ROLL, WELL_PANEL],
      ];
  section.push([Math.min(section.at(-1)![0], -LIP_SINK), -LIP_RETURN, WELL_PANEL]);
  return section;
}

/**
 * The drawn loft's outermost side (m, |x|) on side `side` at height `y`, station `z`: off its own triangles between the two rings `z`
 * falls between (`loft`'s first ring × slices vertices, as `loftFromRings` lays them out). -Infinity where no triangle spans (y, z).
 * `sideOnly`: the triangles over the rocker alone, and under them the rocker's own x; without it a point just under the rocker reads the
 * floor pan, up to half a metre inboard.
 */
export function loftSideX(loft: THREE.BufferGeometry, side: number, y: number, z: number, sideOnly = false): number {
  const { ring: n, slices } = loft.userData.loft as { ring: number; slices: number };
  const pos = loft.getAttribute("position");
  let s = 0;
  while (s < slices - 2 && pos.getZ((s + 1) * n) < z) s++;
  let best = -Infinity;
  const tri = (a: number, b: number, c: number) => {
    const [ay, az, by, bz, cy, cz] = [pos.getY(a), pos.getZ(a), pos.getY(b), pos.getZ(b), pos.getY(c), pos.getZ(c)];
    const det = (by - ay) * (cz - az) - (bz - az) * (cy - ay);
    if (Math.abs(det) < 1e-12) return;
    const u = ((y - ay) * (cz - az) - (z - az) * (cy - ay)) / det;
    const v = ((by - ay) * (z - az) - (bz - az) * (y - ay)) / det;
    if (u < -1e-9 || v < -1e-9 || u + v > 1 + 1e-9) return;
    const x = pos.getX(a) + u * (pos.getX(b) - pos.getX(a)) + v * (pos.getX(c) - pos.getX(a));
    if (x * side > best) best = x * side;
  };
  // A ring's low points may stand at an arch's leg off its own station (`moveLegPoints`): the gaps either side are looked through too.
  for (let gap = Math.max(s - 1, 0); gap <= Math.min(s + 1, slices - 2); gap++) {
    for (let i = 0; i < n; i++) {
      if (sideOnly && Math.min(i, n - 2 - i) >= ROCKER) continue;
      const a = gap * n + i;
      const b = gap * n + ((i + 1) % n);
      tri(a, b, a + n);
      tri(b, b + n, a + n);
    }
  }
  if (!sideOnly || best !== -Infinity) return best;
  const rocker = side < 0 ? ROCKER : n - 1 - ROCKER;
  for (let gap = Math.max(s - 1, 0); gap <= Math.min(s + 1, slices - 2); gap++) {
    const [a, b] = [gap * n + rocker, (gap + 1) * n + rocker];
    const t = (z - pos.getZ(a)) / (pos.getZ(b) - pos.getZ(a));
    if (t >= 0 && t <= 1 && y <= lerp(pos.getY(a), pos.getY(b), t)) best = Math.max(best, side * lerp(pos.getX(a), pos.getX(b), t));
  }
  return best;
}

/** A squared lip's outline is walked in this many fine steps to place its stations. */
const LIP_WALK_STEPS = 360;
/** A squared lip's stations share out its outline's turn and its length in this proportion (turn's share): by angle alone its corners turned 34° a joint beside 0.4° on its flats; by turn alone its flats would be one chord each, off the skin they lie on. */
const LIP_TURN_SHARE = 0.75;

/** The angles (from the top, `start` to `end`) of a squared lip's stations: equal steps of `LIP_TURN_SHARE` of its outline's turn plus the rest of its length, so its corners take the stations its flats do not need. */
function squaredLipAngles(start: number, end: number, point: (angle: number) => readonly [number, number]): number[] {
  const walked = Array.from({ length: LIP_WALK_STEPS + 1 }, (_, k) => point(lerp(start, end, k / LIP_WALK_STEPS)));
  const turned = [0];
  const run = [0];
  for (let k = 1; k <= LIP_WALK_STEPS; k++) {
    const [az, ay] = [walked[k]![0] - walked[k - 1]![0], walked[k]![1] - walked[k - 1]![1]];
    const [bz, by] = k < LIP_WALK_STEPS ? [walked[k + 1]![0] - walked[k]![0], walked[k + 1]![1] - walked[k]![1]] : [az, ay];
    turned.push(turned[k - 1]! + Math.abs(detAtan2(az * by - ay * bz, az * bz + ay * by)));
    run.push(run[k - 1]! + hypot2(az, ay));
  }
  const share = (k: number) => (LIP_TURN_SHARE * turned[k]!) / turned[LIP_WALK_STEPS]! + ((1 - LIP_TURN_SHARE) * run[k]!) / run[LIP_WALK_STEPS]!;
  const angles = [start];
  let k = 0;
  for (let station = 1; station < LIP_ARC_STEPS; station++) {
    const want = station / LIP_ARC_STEPS;
    while (share(k + 1) < want) k++;
    angles.push(lerp(start, end, (k + (want - share(k)) / (share(k + 1) - share(k))) / LIP_WALK_STEPS));
  }
  return [...angles, end];
}

/** A lip's stations round the opening of the wheel at (`wy`, `wz`): [z, y] on its edge and the outward unit [uz, uy] there, rear foot to front foot (its crown `arch.rise` × radius over the hub). */
export function lipPath(style: BodyStyle, wy: number, wz: number, square: boolean): [number, number, number, number][] {
  const r = style.arch.radius;
  const rise = style.arch.rise ?? 1;
  const foot = (sign: number) => rockerAt(wz + sign * r, style);
  // The arc's end angle from the top: down to hub height, or up to where the rocker meets the opening over it.
  const reachDown = (sign: number) => {
    const c = Math.min(1, (foot(sign) - wy) / (r * rise));
    return foot(sign) < wy ? Math.PI / 2 : detAtan2(Math.sqrt(1 - c * c), c);
  };
  const path: [number, number, number, number][] = [];
  const [start, end] = [-reachDown(-1), reachDown(1)];
  if (foot(-1) < wy) path.push([wz - r, foot(-1), -1, 0]);
  const reachAt = (s: number, c: number) => (square ? r * (Math.abs(s) ** LIP_SQUARE + Math.abs(c) ** LIP_SQUARE) ** (-1 / LIP_SQUARE) : r);
  const edgeAt = (a: number) => [wz + reachAt(detSin(a), detCos(a)) * detSin(a), wy + reachAt(detSin(a), detCos(a)) * detCos(a) * rise] as const;
  const angles = square ? squaredLipAngles(start, end, edgeAt) : Array.from({ length: LIP_ARC_STEPS + 1 }, (_, k) => lerp(start, end, k / LIP_ARC_STEPS));
  for (const a of angles) path.push([...edgeAt(a), detSin(a), detCos(a)]);
  if (foot(1) < wy) path.push([wz + r, foot(1), 1, 0]);
  return path;
}

/** A lip station further than this (m) out past the round opening stands over painted skin (a square outline's corners). */
const LIP_OVER_SKIN = 0.005;
/** Where a lip's point lands on no side triangle (the opening's chord between two rings), its skin is sought this far (m) further out, in 5 mm steps. */
const LIP_SEEK = 0.03;

/**
 * Each wheel arch's lip (`arch.lip`, drawn only): a strip round the opening's edge, its crown `flare` proud of the skin, faired into it
 * `width` out and rolled under the edge into the well; round the opening's arc, then straight down its sides to the rocker. It sits on
 * the drawn `loft` (its first ring × slices vertices). Its index holds the four lips in wheel order, `userData.perWheel` the index count
 * of each (`panelRegions` peels each with its arch), `userData.tone` each vertex's primer (the body's `PRIMER_ATTRIBUTE`): its underside
 * is the well's only over the opening; where a square outline stands out over the skin past it, that underside is paint.
 */
export function archLipGeometry(style: BodyStyle, loft: THREE.BufferGeometry): THREE.BufferGeometry | null {
  const lip = style.arch.lip;
  if (!lip) return null;
  const inset = lip.inset ?? 0;
  if (inset >= lip.width) throw new Error(`${style.id}: an arch lip's ${inset} m inset leaves its toe off the skin (width ${lip.width})`);
  const section = lipSection(lip.flare, lip.width, lip.square === true || lip.band === true, lip.band === true).map(([out, off, t]) => [out - inset, off, t] as const);
  const m = section.length;
  const positions: number[] = [];
  const indices: number[] = [];
  const perWheel: number[] = [];
  const tone: number[] = [];
  // shortcut: every other style's lip feet still seat on the floor pan under the rocker (their torn arch shells are sim); drop the test with a REPLAY entry of theirs.
  const seatedOnSide = style.arch.feet === "points";
  for (const [wx, wy, wz] of carFrame(style).wheels) {
    const side = Math.sign(wx);
    const path = lipPath(style, wy, wz, lip.square === true);
    const first = positions.length / 3;
    for (const [at, [z, y, uz, uy]] of path.entries()) {
      const end = lip.flushEnds === true && (at === 0 || at === path.length - 1);
      // Under the hub the opening runs straight down its sides (the legs), over it round the arc.
      const overOpening = (y < wy ? Math.abs(z - wz) : hypot2(z - wz, (y - wy) / (style.arch.rise ?? 1))) <= style.arch.radius + LIP_OVER_SKIN;
      for (const [out, off, t] of section) {
        let skin = -Infinity;
        for (let seek = Math.max(out, 0); skin === -Infinity && seek <= Math.max(out, 0) + LIP_SEEK; seek += 0.005) skin = loftSideX(loft, side, y + uy * seek, z + uz * seek, seatedOnSide);
        if (skin === -Infinity) throw new Error(`${style.id}: no body side under the arch lip at y ${y}, z ${z}`);
        positions.push(side * (skin + (end ? Math.min(off, 0) : off)), y + uy * out, z + uz * out);
        tone.push(overOpening ? t : 0);
      }
    }
    const from = indices.length;
    for (let s = 0; s < path.length - 1; s++) {
      for (let k = 0; k < m - 1; k++) {
        // A split edge's two points are one place: no face between them.
        if (section[k]![0] === section[k + 1]![0] && section[k]![1] === section[k + 1]![1]) continue;
        const a = first + s * m + k;
        const b = a + 1;
        const c = a + m;
        const d = c + 1;
        if (side > 0) indices.push(a, c, b, b, c, d);
        else indices.push(a, b, c, b, d, c);
      }
    }
    perWheel.push(indices.length - from);
  }
  const geo = new THREE.BufferGeometry();
  geo.setAttribute("position", new THREE.Float32BufferAttribute(positions, 3));
  geo.setAttribute("uv", new THREE.Float32BufferAttribute(new Float32Array((positions.length / 3) * 2), 2));
  geo.setIndex(indices);
  geo.userData.perWheel = perWheel;
  geo.userData.tone = Float32Array.from(tone);
  geo.computeVertexNormals();
  return geo;
}

function merged(parts: THREE.BufferGeometry[]): THREE.BufferGeometry | null {
  if (parts.length === 0) return null;
  const geo = mergeGeometries(parts, false);
  for (const g of parts) g.dispose();
  if (!geo) throw new Error("Failed to merge the wheel-well humps");
  return geo;
}
