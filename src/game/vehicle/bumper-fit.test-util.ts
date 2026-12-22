import * as THREE from "three";
import { detAcos, detAsin, detAtan2, detCos, detSin, hypot2 } from "../kernel/physics-core.js";
import { makeChassisGeometry } from "./car-chassis-mesh.ts";
import { lerp, makeBumperGeometry, makeHoodGeometry, makeTrunkGeometry } from "./car-mesh.ts";
import { drawnStyle, type BodyStyle } from "./car-variants.ts";
import { bootPivot } from "./hinge-spec.ts";

/** The drawn cover stands this far (m) off the skin at its vertices, and nowhere nearer than `CLEAR_LEAST` between them. */
const CLEAR = 0.006;
const CLEAR_LEAST = 0.004;
/** Where the skin itself reaches the bumper's stated face (the coupe's nose), the cover lies this close (m) over it, so the car keeps its stated length: past the 2 mm that z-fights. */
const FACE_CLEAR = 0.0025;
/** Its rim returns straight in to this far (m) under the skin, so it crosses the skin square and leaves no slot. */
const RIM_SINK = 0.006;
/** Under the body, where no skin stands behind the rim, the return runs this deep (m). */
const RIM_OPEN = 0.06;
/** The plan corner's radius (m): rays turn about its centre from the end face's axis to the side's. */
const CORNER = 0.2;
const QUARTER = Math.PI / 2;
/** The body side's half-width is read this far (m) back from the bumper's face, past its corner. */
const SIDE_BACK = 0.35;
/** The skin's clearance table: cells this long (m) round the plan path and up the height. */
const CELL_U = 0.0075;
const CELL_Y = 0.005;
/** Rings a side: this many over the straight face, this many on round the corner to the end; a bar in its own trim takes fewer than a painted cover, whose old seam bands paid for them. */
const FACE_RINGS = 2;
const END_RINGS = { body: 9, bar: 6 } as const;
/** Rings stand this many times closer round the corner than along the straight runs. */
const CORNER_DENSITY = 2.5;
/** The share of the run past the face over which the cover eases from the reference's stand-off to the skin's clearance. */
const EASE_FROM = 0.45;
/** Rows stay at least this far (m) apart under a seam that dips below them. */
const ROW_GAP = 0.004;
/** The cover relaxes over the skin as a sheet under tension: this many passes, each drawing a lift this share toward its neighbours' and this share back to what is asked: hard over the styled face, softly where the skin alone asks. */
const RELAX_PASSES = 500;
const RELAX = { along: 0.35, up: 0.35, face: 0.6, skin: 0.12 } as const;
/** The reference fascia's middle stands this much (m) higher than its span's end (`makeBumperGeometry`'s crown and its run-out). */
const CROWN = { rise: 0.02, run: 0.03 } as const;
/** A fascia row this near (m) its furthest reach is its face; the rows over it are its rounded shoulder, which a seam this far (m) over the fascia spreads into one straight rise. */
const FACE_DEPTH = 0.02;
const SEAM_RAISED = 0.05;
const FIT_SAMPLES = 6;
/** Where neither skin nor reference is met, a row stands at most this far (m) in from the row over it. */
const TUCK_LEAST = 0.06;
/** Past the end's own ease a row falls in from the row over it by its section's own fall and this much (m), so the lowest row runs in one line. */
const FALL_SLACK = 0.008;
/** The share of a ring's own lift, one line up its height, that its vertices on bare skin ask for in place of the skin's every turn: the section's ribs and lip run on round the corner. */
const RING_LIFT = 0.7;
/** The straight face's rings reach at least this share of the way to the corner. */
const FACE_SHARE = 0.6;
/** An arch cuts the skin away at the end: the skin this many cells inboard stands for it. */
const NEAR_CELLS = 10;
/** A cover's end wraps at least this far (m) on past the body's own end, so skin stands beside it. */
const WRAP_LEAST = 0.06;
/** The skin is tabled this far (m) past the cover's end, and read no further than `ZONE` (m) back from its face. */
const TABLE_MARGIN = 0.03;
const ZONE = 0.75;

type Bumper = BodyStyle["bumpers"]["front"];

/** The path a cover is laid along, seen from above: `u` (m) runs along the face, round the corner, back along the side. `out` is the distance from the car's middle toward this end. */
interface Plan {
  /** The corner's centre: |x| and out. */
  x: number;
  out: number;
}

/** The point `d` (m) out from the plan path at `u`: [|x|, out]. */
function planPoint(plan: Plan, u: number, d: number): [number, number] {
  if (u <= plan.x) return [u, plan.out + d];
  const angle = (u - plan.x) / CORNER;
  if (angle < QUARTER) return [plan.x + d * detSin(angle), plan.out + d * detCos(angle)];
  return [plan.x + d, plan.out - (angle - QUARTER) * CORNER];
}

/** `planPoint` undone: [u, d] of the point at (|x|, out). */
function planInverse(plan: Plan, x: number, out: number): [number, number] {
  const [dx, dOut] = [x - plan.x, out - plan.out];
  if (dx <= 0) return [x, dOut];
  if (dOut <= 0) return [plan.x + CORNER * QUARTER - dOut, dx];
  return [plan.x + CORNER * detAtan2(dx, dOut), hypot2(dx, dOut)];
}

/** The triangles (9 numbers each: |x| side, y, out) of `sources` that stand in this end's zone, the left half's mirrored onto the right, so one cover clears both. */
function zoneTriangles(sources: readonly { geo: THREE.BufferGeometry; y: number; z: number }[], s: number, from: number): Float64Array {
  const kept: number[] = [];
  const corner = new Float64Array(9);
  for (const { geo, y, z } of sources) {
    const pos = geo.getAttribute("position");
    const index = geo.getIndex()!;
    for (let t = 0; t < index.count; t += 3) {
      let near = false;
      for (let k = 0; k < 3; k++) {
        const v = index.getX(t + k);
        corner[k * 3] = pos.getX(v);
        corner[k * 3 + 1] = pos.getY(v) + y;
        corner[k * 3 + 2] = s * (pos.getZ(v) + z);
        near ||= corner[k * 3 + 2]! > from;
      }
      if (!near) continue;
      if (Math.max(corner[0]!, corner[3]!, corner[6]!) > 0) kept.push(...corner);
      if (Math.min(corner[0]!, corner[3]!, corner[6]!) < 0) kept.push(-corner[0]!, corner[1]!, corner[2]!, -corner[3]!, corner[4]!, corner[5]!, -corner[6]!, corner[7]!, corner[8]!);
    }
  }
  return Float64Array.from(kept);
}

/** How far out (m) from the path at (`u`, `y`) the outermost of `tris` stands; NaN where the ray meets none. */
function reachOf(tris: Float64Array, plan: Plan, u: number, y: number): number {
  const [ox, oo] = planPoint(plan, u, 0);
  const [px, po] = planPoint(plan, u, 1);
  const [dx, dOut] = [px - ox, po - oo];
  let best = NaN;
  // Every ray is level: a triangle is cut at height `y` into a segment, and the ray meets the segment in plan.
  for (let t = 0; t < tris.length; t += 9) {
    let cuts = 0;
    let [ax, aOut, bx, bOut] = [0, 0, 0, 0];
    for (let k = 0; k < 3 && cuts < 2; k++) {
      const [i, j] = [t + k * 3, t + ((k + 1) % 3) * 3];
      const [y0, y1] = [tris[i + 1]!, tris[j + 1]!];
      if (y0 > y === y1 > y) continue;
      const f = (y - y0) / (y1 - y0);
      const [cx, co] = [lerp(tris[i]!, tris[j]!, f) - ox, lerp(tris[i + 2]!, tris[j + 2]!, f) - oo];
      if (cuts++ === 0) [ax, aOut] = [cx, co];
      else [bx, bOut] = [cx, co];
    }
    if (cuts < 2) continue;
    // Across the ray, then along it.
    const [sa, sb] = [ax * dOut - aOut * dx, bx * dOut - bOut * dx];
    if (sa > 0 === sb > 0) continue;
    const f = sa / (sa - sb);
    const d = lerp(ax * dx + aOut * dOut, bx * dx + bOut * dOut, f);
    if (!(d <= best)) best = d;
  }
  return best;
}

/** A line of [u, y] points. */
type Line = readonly (readonly [number, number])[];

/** `line` read at `at` on axis `by` (0: u, 1: y), its other coordinate; held at its ends. `line` runs up or down that axis. */
function readLine(line: Line, by: 0 | 1, at: number): number {
  const other = by === 0 ? 1 : 0;
  const rising = line[line.length - 1]![by] >= line[0]![by];
  for (let i = 0; i + 1 < line.length; i++) {
    const [a, b] = [line[i]!, line[i + 1]!];
    if (rising ? at > b[by] : at < b[by]) continue;
    const span = b[by] - a[by];
    return span === 0 ? a[other] : lerp(a[other], b[other], Math.max(0, Math.min(1, (at - a[by]) / span)));
  }
  return line[line.length - 1]![other];
}

/** A cover's outline on its path: the top seam from the middle out to its rear corner, and its end from that corner down. */
interface Outline {
  top: Line;
  end: Line;
}

/** Where a point of the skin at `out` stands along the path. */
function uAtOut(plan: Plan, out: number): number {
  const behind = out - plan.out;
  return plan.x + CORNER * (behind <= 0 ? QUARTER - behind / CORNER : detAcos(Math.min(1, behind / CORNER)));
}

/** `spec`'s outline: its own seam where it names one, else its fascia's top height out to where its wrap ends. */
function outlineOf(spec: Bumper, plan: Plan, face: number, bodyEnd: number): Outline {
  if (!spec.top || !spec.edge) {
    const y = spec.seat.y + spec.fascia[0]![0] + 0.01;
    const u = uAtOut(plan, Math.min(face - spec.wrap.back, bodyEnd - WRAP_LEAST));
    return { top: [[0, y], [u, y]], end: [[u, y], [u, y - 1]] };
  }
  const inboard = spec.top.map(([x, y]) => [x <= plan.x ? x : plan.x + CORNER * detAsin(Math.min(1, (x - plan.x) / CORNER)), y] as const);
  const round = spec.edge.map(([z, y]) => [uAtOut(plan, Math.abs(z)), y] as const);
  // The seam's rear corner: the point furthest back and up at once.
  let corner = 0;
  for (let i = 1; i < round.length; i++) if (round[i]![0] + round[i]![1] > round[corner]![0] + round[corner]![1]) corner = i;
  return { top: [...inboard, ...round.slice(0, corner + 1)], end: round.slice(corner) };
}

/** The triangles of `tris` a level cut at `y` meets. */
function crossing(tris: Float64Array, y: number): Float64Array {
  const kept: number[] = [];
  for (let t = 0; t < tris.length; t += 9) {
    const [a, b, c] = [tris[t + 1]! > y, tris[t + 4]! > y, tris[t + 7]! > y];
    if (a !== b || b !== c) for (let k = 0; k < 9; k++) kept.push(tris[t + k]!);
  }
  return Float64Array.from(kept);
}

/** The skin's reach over the cover, tabled; `at` takes the outermost corner of the cell, so a crest between cells is never missed. */
class Skin {
  private readonly table: Float64Array;
  private readonly columns: number;
  private readonly rows: number;
  private readonly bottom: number;

  constructor(tris: Float64Array, plan: Plan, end: number, bottom: number, top: number) {
    this.bottom = bottom;
    this.columns = Math.ceil(end / CELL_U) + 3;
    this.rows = Math.ceil((top - bottom) / CELL_Y) + 3;
    this.table = new Float64Array(this.columns * this.rows);
    for (let r = 0; r < this.rows; r++) {
      const y = bottom + r * CELL_Y;
      const level = crossing(tris, y);
      for (let c = 0; c < this.columns; c++) this.table[c * this.rows + r] = reachOf(level, plan, c * CELL_U, y);
    }
  }

  /** The skin's reach (m) at (`u`, `y`); NaN where none stands. */
  at(u: number, y: number): number {
    const c = Math.max(0, Math.min(this.columns - 2, Math.floor(u / CELL_U)));
    const r = Math.max(0, Math.min(this.rows - 2, Math.floor((y - this.bottom) / CELL_Y)));
    let best = NaN;
    for (const cell of [c * this.rows + r, c * this.rows + r + 1, (c + 1) * this.rows + r, (c + 1) * this.rows + r + 1]) if (this.table[cell]! > best || Number.isNaN(best)) best = this.table[cell]!;
    return best;
  }

  /** `at`, or the nearest skin inboard at that height where an arch has cut it away. */
  near(u: number, y: number): number {
    let d = NaN;
    for (let back = 0; back <= NEAR_CELLS && Number.isNaN(d); back++) d = this.at(Math.max(0, u - back * CELL_U), y);
    return d;
  }
}

/** One side of a cover as a grid, ring by ring from the middle out, row by row from the top: each vertex's place on the path and its reach. */
interface Grid {
  rings: number;
  rows: number;
  u: Float64Array;
  y: Float64Array;
  d: Float64Array;
}

/** Where ring `share` (0 to 1) of the run from `from` to `to` stands on the path: rings gather round the corner. */
function ringAt(plan: Plan, from: number, to: number, share: number): number {
  const [turn, done] = [plan.x, plan.x + CORNER * QUARTER];
  const spans = [Math.max(0, Math.min(to, turn) - from), Math.max(0, Math.min(to, done) - Math.max(from, turn)), Math.max(0, to - Math.max(from, done))];
  const weights = [spans[0]!, spans[1]! * CORNER_DENSITY, spans[2]!];
  let left = share * (weights[0]! + weights[1]! + weights[2]!);
  let u = from;
  for (let k = 0; k < 3; k++) {
    if (left <= weights[k]!) return u + (weights[k] === 0 ? 0 : (spans[k]! * left) / weights[k]!);
    left -= weights[k]!;
    u += spans[k]!;
  }
  return to;
}

/** The first of `spec`'s fascia rows that is its face. */
function faceRow(spec: Bumper): number {
  const most = Math.max(...spec.fascia.map(([, out]) => out));
  return Math.max(2, spec.fascia.findIndex(([, out]) => out >= most - FACE_DEPTH));
}

/** How far (0 to 1) the seam at ring `ring` stands over the fascia's own top. */
const raisedAt = (grid: Grid, spec: Bumper, ring: number): number => THREE.MathUtils.smoothstep(grid.y[ring * grid.rows + 1]! - spec.seat.y - spec.fascia[1]![0], CROWN.rise, SEAM_RAISED);

/** Spreads the shoulder rows of every ring whose seam is raised evenly between the seam and the face; the end ring's then stand on the cover's own end (`end`) at their new heights. */
function spreadShoulder(grid: Grid, spec: Bumper, end: Line): void {
  const face = faceRow(spec);
  for (let ring = 0; ring < grid.rings; ring++) {
    const raised = raisedAt(grid, spec, ring);
    const [lip, foot] = [ring * grid.rows + 1, ring * grid.rows + face];
    for (let row = 2; row < face; row++) {
      const share = (row - 1) / (face - 1);
      grid.y[lip + row - 1] = lerp(grid.y[lip + row - 1]!, lerp(grid.y[lip]!, grid.y[foot]!, share), raised);
      const at = lip + row - 1;
      grid.u[at] = ring + 1 === grid.rings ? readLine(end, 1, grid.y[at]!) : lerp(grid.u[at]!, lerp(grid.u[lip]!, grid.u[foot]!, share), raised);
    }
  }
}

/** The skin's clearance and the reference's face at each vertex: what the cover must stand over, and what it is asked to be. */
interface Asked {
  floor: Float64Array;
  want: Float64Array;
  /** How hard (`RELAX`) the vertex is held to what is asked. */
  hold: Float64Array;
}

/** How far (m) over the skin's reach `skin` the cover must stand at `u`: `clear`, or `FACE_CLEAR` where that would carry the flat face past its stated reach. */
const clearAt = (plan: Plan, u: number, skin: number, clear: number): number => (u <= plan.x && skin + clear > CORNER ? Math.min(clear, Math.max(FACE_CLEAR, CORNER - skin)) : clear);

/** Moves the nearest free ring onto each corner of the seam, so no chord cuts across it. */
function snapToSeam({ rings, rows, u, y }: Grid, top: Line): void {
  const taken = new Set<number>([0, rings - 1]);
  for (const [knot, height] of top.slice(1, -1)) {
    let nearest = -1;
    for (let ring = 1; ring < rings - 1; ring++) if (!taken.has(ring) && (nearest < 0 || Math.abs(u[ring * rows + 1]! - knot) < Math.abs(u[nearest * rows + 1]! - knot))) nearest = ring;
    if (nearest < 0) return;
    taken.add(nearest);
    const by = knot - u[nearest * rows + 1]!;
    for (let at = nearest * rows; at < (nearest + 1) * rows; at++) u[at] = u[at]! + by;
    y[nearest * rows] = height;
    y[nearest * rows + 1] = height;
  }
}

/** The cover's vertices on its path: a row a fascia row, the first and last kept for the rim's returns. */
function placeGrid(spec: Bumper, plan: Plan, outline: Outline): Grid {
  const rows = spec.fascia.length;
  const past = END_RINGS[spec.trim === "body" ? "body" : "bar"];
  const rings = FACE_RINGS + past + 1;
  const grid: Grid = { rings, rows, u: new Float64Array(rings * rows), y: new Float64Array(rings * rows), d: new Float64Array(rings * rows) };
  const straight = Math.min(Math.max(spec.wrap.from, FACE_SHARE * plan.x), plan.x);
  for (let ring = 0; ring < rings; ring++) {
    for (let row = 0; row < rows; row++) {
      const height = spec.seat.y + spec.fascia[row]![0];
      // The lip runs to the seam's rear corner, which stands over the fascia's own top; a row under it to the end at its height.
      const to = row <= 1 ? outline.end[0]![0] : readLine(outline.end, 1, height);
      const u = ring <= FACE_RINGS ? (straight * ring) / FACE_RINGS : ringAt(plan, straight, to, (ring - FACE_RINGS) / past);
      const seam = readLine(outline.top, 0, u);
      const at = ring * rows + row;
      grid.u[at] = u;
      // The first two rows are the seam itself: its return and its lip.
      grid.y[at] = row <= 1 ? seam : Math.min(height, seam - (row - 1) * ROW_GAP);
    }
  }
  return grid;
}

/** How much of the reference's own stand-off ring `ring` keeps: all of it over the face, none at the end, which lies on the skin. */
const easeAt = (grid: Grid, ring: number): number => 1 - THREE.MathUtils.smoothstep(Math.max(0, ring - FACE_RINGS) / (grid.rings - 1 - FACE_RINGS), EASE_FROM, 1);

/** The fascia's section carried round the path as styled: each vertex's reach before any lift. */
function styledReach(grid: Grid, spec: Bumper): Float64Array {
  const most = Math.max(...spec.fascia.map(([, out]) => out));
  const shoulder = faceRow(spec);
  return grid.d.map((_, at) => {
    const [ring, row] = [Math.floor(at / grid.rows), at % grid.rows];
    const own = spec.fascia[row]![1];
    const raised = row < shoulder ? Math.max(own, spec.fascia[shoulder]![1]) : own;
    return CORNER + (lerp(own, raised, raisedAt(grid, spec, ring)) - most) * easeAt(grid, ring);
  });
}

/** Asks ring `ring`'s vertices on bare skin (`bare`) for the ring's one lift, a line up its height through what they need, and never under the skin's clearance. */
function shareLift(grid: Grid, { floor, want }: Asked, base: Float64Array, bare: Uint8Array, ring: number): void {
  const { rows, y } = grid;
  let [n, sy, sl, syy, syl] = [0, 0, 0, 0, 0];
  for (let at = ring * rows + 1; at < ring * rows + rows - 1; at++) {
    const lift = want[at]! - base[at]!;
    n++;
    sy += y[at]!;
    sl += lift;
    syy += y[at]! * y[at]!;
    syl += y[at]! * lift;
  }
  const spread = n * syy - sy * sy;
  const slope = spread > 1e-9 ? (n * syl - sy * sl) / spread : 0;
  for (let at = ring * rows + 2; at < ring * rows + rows - 1; at++) {
    if (bare[at] === 0) continue;
    const shared = lerp(want[at]!, base[at]! + (sl - slope * sy) / n + slope * y[at]!, RING_LIFT);
    want[at] = Number.isNaN(floor[at]!) ? shared : Math.max(floor[at]!, shared);
  }
}

function askedOf(grid: Grid, spec: Bumper, plan: Plan, skin: Skin, reference: Float64Array): Asked {
  const { rings, rows, u, y } = grid;
  const asked: Asked = { floor: new Float64Array(rings * rows).fill(NaN), want: new Float64Array(rings * rows), hold: new Float64Array(rings * rows).fill(RELAX.skin) };
  const [shoulder, side] = [faceRow(spec), spec.span + CROWN.run];
  const [base, bare] = [styledReach(grid, spec), new Uint8Array(rings * rows)];
  for (let ring = 0; ring < rings; ring++) {
    for (let row = 1; row + 1 < rows; row++) {
      const at = ring * rows + row;
      const under = skin.near(u[at]!, y[at]!);
      const floor = under + clearAt(plan, u[at]!, under, CLEAR);
      const crown = Math.max(0, 1 - planPoint(plan, u[at]!, CORNER)[0] / side) * CROWN.rise;
      const face = reachOf(reference, plan, u[at]!, spec.seat.y + spec.fascia[row]![0] + crown - 1e-4);
      asked.floor[at] = floor;
      if (Number.isNaN(face) || face <= floor) bare[at] = 1;
      else asked.hold[at] = lerp(RELAX.skin, RELAX.face, easeAt(grid, ring));
      if (!Number.isNaN(face)) asked.want[at] = Number.isNaN(floor) ? face : floor + Math.max(0, face - floor) * easeAt(grid, ring);
      else asked.want[at] = Number.isNaN(floor) ? (row > 1 ? -Infinity : asked.want[at - rows]!) : floor;
      // Never deep under the row over it, where the body's floor or the reference's own cut edge is met instead of a side.
      const fall = Math.max(0, spec.fascia[row - 1]![1] - spec.fascia[row]![1]) + FALL_SLACK;
      if (row > 1) asked.want[at] = Math.max(asked.want[at]!, asked.want[at - 1]! - lerp(TUCK_LEAST, fall, easeAt(grid, ring)));
    }
    straightenShoulder(asked, ring * rows, shoulder, raisedAt(grid, spec, ring));
    if (ring + 1 < rings) shareLift(grid, asked, base, bare, ring);
  }
  fillFoot(asked, (rings - 1) * rows, rows);
  return asked;
}

/** Asks a raised ring's shoulder (from vertex `from`) for one straight rise from the skin at its seam to its face. */
function straightenShoulder({ floor, want, hold }: Asked, from: number, face: number, raised: number): void {
  for (let row = 1; row < face; row++) hold[from + row] = lerp(hold[from + row]!, RELAX.skin, raised);
  const lip = lerp(want[from + 1]!, floor[from + 1]!, Number.isNaN(floor[from + 1]!) ? 0 : raised);
  want[from + 1] = Number.isNaN(lip) ? want[from + 1]! : lip;
  for (let row = 2; row < face; row++) {
    const rise = lerp(want[from + 1]!, want[from + face]!, (row - 1) / (face - 1));
    // Raised or not, no row falls behind the line from the lip to the face: a lip the skin holds out would stand over a groove.
    want[from + row] = Math.max(rise, lerp(want[from + row]!, Number.isNaN(floor[from + row]!) ? rise : Math.max(floor[from + row]!, rise), raised));
  }
}

/** The end ring's lower half (its first vertex `from`) asked for no notch: a row stands at least as far out as the rows under it, so the edge falls in one line. */
function fillFoot({ want }: Asked, from: number, rows: number): void {
  for (let row = rows - 2; row > rows / 2; row--) want[from + row - 1] = Math.max(want[from + row - 1]!, want[from + row]!);
}

/** The cover's reach: the fascia's section carried round the path and lifted by one field, a sheet under tension that rests on the skin where it must, so the section's ribs and ledges stay together as they lift. */
function relaxGrid(grid: Grid, spec: Bumper, { floor, want, hold }: Asked, plan: Plan, skin: Skin): void {
  const { rings, rows, d } = grid;
  const base = styledReach(grid, spec);
  d.set(want);
  for (let pass = 0; pass < RELAX_PASSES; pass++) {
    const lift = d.map((reach, at) => reach - base[at]!);
    for (let ring = 0; ring < rings; ring++) {
      for (let row = 1; row + 1 < rows; row++) {
        const at = ring * rows + row;
        const asked = want[at]! - base[at]!;
        // The end ring lies on the fender: it is asked for nothing but the skin.
        const next = ring + 1 === rings ? asked : lift[at]! + pullOf(lift, at, ring, row, grid) + hold[at]! * (asked - lift[at]!);
        // The flat face keeps to its stated reach; only the skin may push it past.
        d[at] = grid.u[at]! <= plan.x ? Math.min(base[at]! + next, CORNER) : base[at]! + next;
        if (floor[at]! > d[at]!) d[at] = floor[at]!;
      }
    }
    raiseOver(grid, plan, skin);
    levelFoot(grid, spec);
  }
}

/** The rows under the section's lowest crest fall in from it: one the skin holds further out brings the rows over it out with it, so the corner by the arch kinks nowhere. */
function levelFoot({ rings, rows, d }: Grid, { fascia }: Bumper): void {
  let crest = rows - 2;
  while (crest > 1 && fascia[crest - 1]![1] >= fascia[crest]![1]) crest--;
  for (let ring = 0; ring < rings; ring++) for (let at = ring * rows + rows - 2; at > ring * rows + crest; at--) d[at - 1] = Math.max(d[at - 1]!, d[at]!);
}

/** What its neighbours draw the lift at `at` by: those along the cover, and those up it but for the lip, which keeps to its own seam. */
function pullOf(lift: Float64Array, at: number, ring: number, row: number, { rows }: Grid): number {
  const along = (lift[Math.abs(ring - 1) * rows + row]! + lift[at + rows]!) / 2 - lift[at]!;
  if (row === 1) return RELAX.along * along;
  const over = lift[row === 2 ? at : at - 1]!;
  const under = lift[row + 2 === rows ? at : at + 1]!;
  return RELAX.along * along + RELAX.up * ((over + under) / 2 - lift[at]!);
}

/** The grid's outer triangles raised once where a chord across a turn of the skin comes nearer it than `CLEAR_LEAST`. */
function raiseOver(grid: Grid, plan: Plan, skin: Skin): void {
  const { rings, rows } = grid;
  for (let ring = 0; ring + 1 < rings; ring++) {
    for (let row = 1; row + 2 < rows; row++) {
      const [a, b, c, e] = [ring * rows + row, ring * rows + row + 1, (ring + 1) * rows + row, (ring + 1) * rows + row + 1];
      raiseTriangle([a, b, c], grid, plan, skin);
      raiseTriangle([c, b, e], grid, plan, skin);
    }
  }
}

/** A chord too near the skin raises its corner on the end ring, which lies on the fender, by this share of what it raises another. */
const END_GIVES = 0.2;

/** Raises the corners of `tri` for the sample of it that stands nearest the skin, where that is too near. */
function raiseTriangle(tri: readonly number[], { rings, rows, u, y, d }: Grid, plan: Plan, skin: Skin): void {
  const p = tri.map((at) => planPoint(plan, u[at]!, d[at]!));
  let worst = 1e-5;
  let [wa, wb, wc] = [0, 0, 0];
  for (let i = 0; i <= FIT_SAMPLES; i++) {
    for (let j = 0; i + j <= FIT_SAMPLES; j++) {
      const [a, b, c] = [i / FIT_SAMPLES, j / FIT_SAMPLES, (FIT_SAMPLES - i - j) / FIT_SAMPLES];
      const [su, reach] = planInverse(plan, a * p[0]![0] + b * p[1]![0] + c * p[2]![0], a * p[0]![1] + b * p[1]![1] + c * p[2]![1]);
      const under = skin.at(su, a * y[tri[0]!]! + b * y[tri[1]!]! + c * y[tri[2]!]!);
      const short = under + clearAt(plan, su, under, CLEAR_LEAST) - reach;
      if (!(short > worst)) continue;
      worst = short;
      [wa, wb, wc] = [a, b, c];
    }
  }
  const [ga, gb, gc] = tri.map((at, k) => [wa, wb, wc][k]! * (at >= (rings - 1) * rows ? END_GIVES : 1)) as [number, number, number];
  const square = wa * ga + wb * gb + wc * gc;
  if (square === 0) return;
  d[tri[0]!]! += (worst * ga) / square;
  d[tri[1]!]! += (worst * gb) / square;
  d[tri[2]!]! += (worst * gc) / square;
}

/** `spec`'s hand-set points (`foot`) in place of the fit's. */
function setFoot({ rings, rows, u, d }: Grid, { foot }: Bumper, plan: Plan): void {
  for (const [ring, row, x, z] of foot ?? []) {
    if (ring >= rings || row < 1 || row > rows - 2) throw new Error(`a bumper's foot names ring ${ring}, row ${row}: its cover has ${rings} rings and rows 1 to ${rows - 2}`);
    [u[ring * rows + row], d[ring * rows + row]] = planInverse(plan, x, z);
  }
}

/** The ledge runs this much (m) further in than the bumper's section: the cage's own stands that far over the cargo floor. */
const LEDGE_IN = 0.03;

/** The rim's returns: the first and last rows, and a ring past the end, straight in along the path's rays to under the skin; over the end face the top one runs in to `ledge` (NaN: none). */
function returnRim(grid: Grid, skin: Skin, plan: Plan, ledge: number): Grid {
  const { rings, rows, u, y, d } = grid;
  const inward = (at: number): number => {
    const under = skin.at(u[at]!, y[at]!);
    return Number.isNaN(under) ? d[at]! - RIM_OPEN : Math.max(under - RIM_SINK, d[at]! - RIM_OPEN);
  };
  for (let ring = 0; ring < rings; ring++) {
    const [first, last] = [ring * rows, ring * rows + rows - 1];
    // A return leaves from its lip's own height and place, so it stands square to the skin.
    for (const [rim, lip] of [[first, first + 1], [last, last - 1]] as const) [u[rim], y[rim], d[rim]] = [u[lip]!, y[lip]!, inward(lip)];
    if (u[first]! <= plan.x + (CORNER * QUARTER) / 2 && ledge < d[first]!) d[first] = ledge;
  }
  const out: Grid = { rings: rings + 1, rows, u: new Float64Array((rings + 1) * rows), y: new Float64Array((rings + 1) * rows), d: new Float64Array((rings + 1) * rows) };
  for (const name of ["u", "y", "d"] as const) out[name].set(grid[name]);
  for (let row = 0; row < rows; row++) {
    const [from, to] = [(rings - 1) * rows + row, rings * rows + row];
    out.u[to] = u[from]!;
    out.y[to] = y[from]!;
    out.d[to] = inward(from);
  }
  return out;
}

/** A cover's half as fitted: rings from the middle out, each `rows` points from the top, [|x|, y, out] (m, car frame). */
export interface FittedCover {
  rows: number;
  points: number[];
}

/** `style`'s `front` or rear cover fitted over its drawn skin and lid. Slow: `scripts/bake-bumper-covers.mjs` runs it and the game reads what it wrote. */
export function fitCover(front: boolean, style: BodyStyle): FittedCover {
  const s = front ? 1 : -1;
  const spec: Bumper = style.bumpers[front ? "front" : "rear"];
  const { seat, fascia } = spec;
  const face = seat.z + Math.max(...fascia.map(([, out]) => out));
  const drawn = drawnStyle(style);
  const [lidY, lidZ] = front ? drawn.hood.origin : bootPivot(drawn.boot);
  const lid = front ? makeHoodGeometry(drawn) : makeTrunkGeometry(drawn);
  const tris = zoneTriangles([{ geo: makeChassisGeometry(drawn), y: 0, z: 0 }, { geo: lid, y: lidY, z: lidZ }], s, face - ZONE);
  const reference = zoneTriangles([{ geo: makeBumperGeometry(front, style), y: seat.y, z: s * seat.z }], s, 0);
  // The widest and the furthest the skin stands anywhere over the cover's height: under the sill only the floor is met.
  const most = (plan: Plan, u: number): number => Math.max(...fascia.map(([y]) => reachOf(tris, plan, u, seat.y + y)).filter((d) => !Number.isNaN(d)));
  const plan: Plan = { x: most({ x: 0, out: face - SIDE_BACK }, CORNER * QUARTER + 1e-6) - CORNER, out: face - CORNER };
  const outline = outlineOf(spec, plan, face, plan.out + most(plan, plan.x / 2));
  const reachU = Math.max(...outline.top.map(([u]) => u), ...outline.end.map(([u]) => u));
  const [low, high] = [seat.y + Math.min(...fascia.map(([y]) => y)), Math.max(...outline.top.map(([, y]) => y))];
  const skin = new Skin(tris, plan, reachU + TABLE_MARGIN, low - 0.02, high + 0.02);
  const grid = placeGrid(spec, plan, outline);
  snapToSeam(grid, outline.top);
  spreadShoulder(grid, spec, outline.end);
  relaxGrid(grid, spec, askedOf(grid, spec, plan, skin, reference), plan, skin);
  setFoot(grid, spec, plan);
  // Where the contact cage's tail is open to the cargo floor (`cageTailCut`), the cage bumper's top is a ledge inside it: the drawn one has it too, or a load would rest on nothing drawn.
  const ledge = !front && style.cageTailCut === true ? CORNER + fascia[0]![1] - Math.max(...fascia.map(([, reach]) => reach)) - LEDGE_IN : NaN;
  const whole = returnRim(grid, skin, plan, ledge);
  const points: number[] = [];
  for (let at = 0; at < whole.d.length; at++) {
    const [x, out] = planPoint(plan, whole.u[at]!, whole.d[at]!);
    points.push(at < whole.rows ? 0 : x, whole.y[at]!, out);
  }
  return { rows: whole.rows, points };
}
