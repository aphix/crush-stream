import { detTan } from "../kernel/det-tan-core.js";
import { detCos, detSin, hypot2, hypot3 } from "../kernel/physics-core.js";
import { SURFACE_IDS, SURFACES } from "./catalog.ts";
import { MAT, SCRATCH_CUT, type MaterialId } from "../kernel/material-ids.ts";
import { TERRAIN_SPAN } from "./terrain-cells.ts";
import { SURFACE } from "./constants.ts";
import { exitFace, F_DEPTH, F_NX, F_NZ, F_SIZE, F_TIME, IN_SIDE, IN_TOP, PR_BASE, PR_COS, PR_ENDS, PR_GU, PR_GW, PR_HARD, PR_HX, PR_HZ, PR_ID, PR_KNOCK_V, PR_MASS, PR_R, PR_SIN, PR_TOP, PR_VX, PR_VZ, PR_WALL, PR_X, PR_YAW, PR_Z, topAt } from "./prism.ts"
import { G, GQ, gqEnter, gqLeave } from "./ground-clock.ts";
import type { PostField } from "./posts.ts";
import { PLATFORM_TYRE } from "../kernel/rig-spec.ts";
import { nonFinite } from "../kernel/scalar.ts";

/**
 * The one store of solid surfaces (docs/UNIFIED_CONTACT.md, Stage 1): everything a body can stand on answers one question,
 * "at this point, where is the surface, which way does it face, how grippy is it, and whose is it".
 *
 * A `Surface` is the base class every surface extends. It holds no query: a subclass supplies plain data, patches in typed
 * arrays, and a scene activates it (`setGround`). A patch is a bilinear node grid in its own frame (a plane is one cell; the
 * track's field, a ramp face, the corkscrew's floor and a car's roof plate are the same thing; a roof's frame is the car's; the
 * track's field off its road reads the triangles of the terrain's drawn cells instead: `GridSpec.lattice`)
 * or a bridge deck segment in the road's crease form. The static part is registered once per scene with its spatial index;
 * the dynamic part (`CarSurfaces`) is a fixed set of slots whose frame and world box are rewritten in place every slice.
 *
 * `pointContact` and `wheelContact` are the two queries: pure functions over the typed arrays, no `this`, no allocation.
 */

/** `pointContact` / `wheelContact` output slots. */
export const C_H = 0;
export const C_NX = 1;
export const C_NY = 2;
export const C_NZ = 3;
export const C_GRIP = 4;
export const C_SURF = 5;
export const C_OWNER = 6;
/** The patch that answered (for a wheel, the footprint index): the index into the answering surface's patches. */
export const C_ARG = 7;
/** A roof's follow factor (0..1) at the point, 1 for a patch without `aux`. */
export const C_AUX = 8;
/** `wheelContact` only: the world position of the footprint point that sets `rise`. */
export const C_PX = 9;
export const C_PY = 10;
export const C_PZ = 11;
/** `wheelContact` only: the greatest lift any of the tread (the footprint and both shoulders) needs: a tyre pressed to a wall is down on it. */
export const C_TOUCH = 12;
/**
 * How far (m) the point is inside what the answer faces along its normal: for a floor the signed gap `(C_H − y) · C_NY` (positive
 * in it, negative above it), for a side the distance back out through the face the point entered by (always positive: a side is
 * answered only to a point in the solid, and it carries `C_H` = −Infinity, no floor).
 */
export const C_DEPTH = 13;
export const HIT_SIZE = 14;
/** `Surface.flank`'s output row: the depth (m) a point is inside a car's side, and that face's outward unit normal. */
export const FL_DEPTH = 0;
export const FL_NX = 1;
export const FL_NY = 2;
export const FL_NZ = 3;
const FL_SIZE = 4;

/** Friction of a tyre across what it stands on and climbs. */
export const MU_TYRE = 0.9;
/**
 * The step a tyre mounts by grip alone, as a share of its radius: a step of height s puts the contact normal at the tyre's edge
 * asin(1 - s/r) over the horizontal, and the tyre climbs while that is steeper than the friction angle atan(1/mu): s <= r (1 - 1/sqrt(1 + mu^2)).
 */
export const MOUNT = 1 - 1 / Math.sqrt(1 + MU_TYRE ** 2);
/**
 * The step (m) a surface holds out as floor to a reader that names no tyre (`PQ_MOUNT` 0): `MOUNT` of the biggest drawn tyre's radius,
 * the biggest class's tyre radius (0.355 m) times its wheel scale (1.73).
 */
export const STEP_MAX = MOUNT * 0.355 * 1.73;

/** No surface under the point: `pointContact` answers this height. */
const NONE = -Infinity;

/** A patch's kind. */
export const GRID = 0;
const DECK = 1;
/** A prism: a plan shape times a height range with a flat or tilted top (`world/prism.ts`): props, walls, ramps, plates. */
export const PRISM = 2;

/** Patch parameters, `P_STRIDE` numbers each. A grid reads its frame, a deck its road segment. */
export const P_STRIDE = 28;
export const P_OX = 0;
export const P_OY = 1;
export const P_OZ = 2;
/** The frame's axes in world (local x, local y = up, local z: three numbers each). */
export const P_AX = 3;
export const P_BX = 6;
export const P_CX = 9;
/** Grid origin in the frame (u along x, v along z) and the cell size along each (m). */
export const P_U0 = 12;
export const P_V0 = 13;
export const P_STEP = 14;
export const P_STEPV = 23;
/** The surface counts as under a point only when it is at most this far (m) above it. */
const P_REACH = 15;
/** Lowered by this (m) times the point's `aux`, along the frame's up (a roof's crush). */
const P_DROP = 16;
/** Grip multiplier of the patch. */
const P_GRIP = 17;
/** > 0: the patch is the disc of this radius² around its origin in plan. */
export const P_RAD2 = 18;
/** The patch's world box (plan). Rewritten with a moving patch; an empty box (min > max) disables it. */
const P_MINX = 19;
const P_MAXX = 20;
const P_MINZ = 21;
const P_MAXZ = 22;
/** Bound on a grid's |node height| (frame y, m): how far a tilted frame's plan box grows. */
const P_HMAX = 24;
/** Deck: segment start (x, y, z), its plan vector (ex, ez), rise to the end, |e|², |e|, half width, run each side, tan(bank). */
const D_EX = 3;
const D_EZ = 5;
const D_DY = 6;
const D_LEN2 = 7;
const D_LEN = 8;
const D_HALF = 9;
const D_RUNL = 10;
const D_RUNR = 11;
const D_TAN = 12;

/** Patch integers, `Q_STRIDE` each. */
export const Q_STRIDE = 14;
export const Q_KIND = 0;
export const Q_NU = 1;
export const Q_NV = 2;
/** Surface index (`SURFACE_IDS`) of the patch; −1: per node (`surfs`). A deck's road surface. */
const Q_SURF = 3;
/** A deck's run-off surface; a grid's surface past its nodes (the hills of a track's field); −1: it answers nothing past its nodes. */
const Q_SURF2 = 4;
/** −1 the world's; else the slot (car index) that owns the patch. */
const Q_OWNER = 5;
/** 1: the patch answers over the whole plan, not only over its box. */
const Q_UNB = 6;
/** 1: a body that collides by shape (the ragdoll's world) meets this patch; 0: height queries only (a moving slab, a floor baked into a mesh). */
export const Q_SOLID = 7;
/** 1: the patch changed after its surface was sealed (its frame, drop, node data, owner or box): no cell reads it as plain (`Surface.plain`) from then on. */
const Q_DYN = 8;
/** 1: a prism that moves after the seal (`movePrism`): every query tests it, the cells list only what stays. */
const Q_MOVES = 9;
/** 1: the patch is in `Surface.dyn` (changed since the last step's end). */
const Q_STIR = 10;
/** A lattice grid (`GridSpec.lattice`): the first node of a row and of a column on its lattice of drawn cells. */
const Q_LATTICE_U = 11;
const Q_LATTICE_V = 12;
/** A prism's material (`MaterialId`): what its sides cut a body sliding on them by (`prismCut`). */
const Q_MAT = 13;

/** A patch's slots grow by this many at a time. */
const GROW = 8;
/** Static patches past this many get a cell index; fewer are all tested every query. */
const INDEX_FROM = 8;
/** Cell (m) of the static index. */
const CELL = 8;
/** A patch wider than this many cells is tested by every query instead of listed per cell. */
const WIDE = 64;
/** The most cells the `always` index grids (past it the always patches are all scanned, as before the index). */
const A_CELLS_MAX = 65536;
const _ab = new Int32Array(4);
/** Half the plan (m) an unbounded patch's box spans. */
const WORLD = 1e9;

const EMPTY32 = new Float32Array(0);
const EMPTY64 = new Float64Array(0);
/** A patch's plan box scratch (`Surface.nodeBox`): min x, max x, min z, max z. */
const _box = new Float64Array(4);
const EMPTY8 = new Uint8Array(0);

/** Each surface's grip in the dry, by surface index (`C_SURF`). */
export const DRY_GRIPS = new Float64Array(SURFACE_IDS.length);
for (let i = 0; i < SURFACE_IDS.length; i++) DRY_GRIPS[i] = SURFACES[SURFACE_IDS[i]!].grip;
/** How hard each surface cuts the paint of a body sliding on it (`SCRATCH_CUT` of its ribbon material), by surface index (`C_SURF`). */
export const SURFACE_CUT = new Float64Array(SURFACE_IDS.length);
for (let i = 0; i < SURFACE_IDS.length; i++) SURFACE_CUT[i] = SCRATCH_CUT.get(SURFACES[SURFACE_IDS[i]!].ribbon) ?? 0;

/** How hard prism `k` of `s` cuts the paint of a body sliding on its sides (`SCRATCH_CUT` of its material). */
export function prismCut(s: Surface, k: number): number {
  return SCRATCH_CUT.get(s.q[k * Q_STRIDE + Q_MAT]!) ?? 0;
}

/** The surface index of asphalt. */
const ASPHALT = 0;
/** The surface index of concrete: a prism's, unless it names another. */
const CONCRETE = SURFACE_IDS.indexOf(SURFACE.concrete);

/** A prism's role: a prop, a piece of a course wall, a prop a hit knocks off its spot, or a rig's box (the slab, a press plate: its own contact meets the cars) (`PR_WALL`). */
export const PROP = 0;
export const WALL = 1;
export const KNOCK = 2;
export const RIG = 3;

/** A prism patch's data (`Surface.addPrism`); see `world/prism.ts` for the shape. */
type PrismSpec = {
  x: number;
  z: number;
  yaw: number;
  /** A box's half extents across (`hx`) and along (`hz`); a circle's radius is `hx`. */
  hx: number;
  hz: number;
  circle?: boolean;
  /** Heights (m, world) of the foot and of the top over the middle. */
  base: number;
  top: number;
  /** The top's rise per metre across and along (a ramp's face). */
  gu?: number;
  gw?: number;
  /** The share of a hit's crush energy the struck car takes (1 a rigid solid). */
  hardness?: number;
  /** A knockable prop's knock speed (m/s): a body closing slower meets it as a solid; omitted: any touch knocks it. */
  knockSpeed?: number;
  /** A knockable prop's mass (kg). */
  mass?: number;
  /** The box's end faces: bit 0 its −z end, bit 1 its +z end (a cleared bit is the joint to the next wall piece). */
  ends?: number;
  /** The collider's index: a wall piece's place in its wall, a prop's placement. */
  id: number;
  role?: number;
  /** Index (`SURFACE_IDS`) of its surface; concrete when omitted. */
  surface?: number;
  /** Its material (a prop's prefab's); a course wall's concrete when omitted. */
  material?: MaterialId;
  /** It moves after the seal (`Surface.movePrism`). */
  moves?: boolean;
};

/** What a grid's non-creased cells read instead of bilinear: the triangles of the drawn cell, `TERRAIN_SPAN` nodes a side with its corners on the nodes `fromU` and `fromV` plus multiples of it, split from its (+u, 0) corner to its (0, +v) one, or of the unit cell itself. `sides` holds each cell's choice, 2 or 1 (row-major, `nu - 1` wide). */
type Lattice = { fromU: number; fromV: number; sides: Uint8Array };

/** A grid patch's data. `heights` are the nodes' frame y (row-major, `nu` wide); the frame's origin is at world (ox, oy, oz). */
type GridSpec = {
  nu: number;
  nv: number;
  /** Node spacing along the frame's x (`step`) and z (`stepV`). */
  step: number;
  stepV: number;
  /** The first node's frame x and z. */
  u0: number;
  v0: number;
  heights: Float32Array;
  ox: number;
  oy: number;
  oz: number;
  /** The frame's x, y and z axes in world, three numbers each (a plan-aligned frame when omitted). */
  axes?: ArrayLike<number>;
  /** The surface counts as under a point at most this far (m) above it. */
  reach: number;
  /** Surface index of the whole patch, or −1 with per-node ids in `surfs`. */
  surface?: number;
  surfs?: Uint8Array;
  /** The road's crease (`centre`, lateral over half width, half width × tan(bank)): the height where all four corners have a lateral. */
  crease?: readonly [Float32Array, Float32Array, Float32Array];
  /** Past the grid: the surface index there and the gaussian hills (x, z, height, radius each) of the base terrain. */
  outside?: { surface: number; hills: Float64Array };
  /** Grip multiplier (1). */
  grip?: number;
  /** > 0: only the disc of this radius about the frame origin. */
  radius?: number;
  /** Lowered by this (m) times the point's `aux`: a roof's crush. */
  drop?: number;
  /** Per-node factor in [0, 1] of the drop (a roof's follow of its crush), laid out as `heights` (1 everywhere when omitted). */
  aux?: Float32Array;
  /** Bound on |height| for a patch whose heights are rewritten in place (read once from `heights` when omitted). */
  hmax?: number;
  /** Answers over the whole plan (the track's terrain: hills past its baked grid), not only over its grid's box. */
  unbounded?: boolean;
  /** Set for the grid of a drawn terrain, so the ground is the surface drawn. */
  lattice?: Lattice;
};

export class Surface {
  /** Patches the scene has, `count` of them (each `P_STRIDE` numbers in `p`, `Q_STRIDE` in `q`). */
  count = 0;
  /** How many of them are prisms: the only patches with a side a tyre meets. */
  prisms = 0;
  /** What its surfaces grip with now: the dry table, or a table of its own while it is iced over (`Ground.setFrost`). */
  grips = DRY_GRIPS;
  /** Per node of the one patch with a surface id a node: 1 under a roof, where it stays dry whatever `grips` says; empty: open sky all over. */
  roofed: Uint8Array = EMPTY8;
  p = new Float64Array(0);
  q = new Int32Array(0);
  /** Per patch: node heights, crease arrays, per-node surface ids, hills past the grid. */
  nodes: Float32Array[] = [];
  centre: Float32Array[] = [];
  lat: Float32Array[] = [];
  drop: Float32Array[] = [];
  surfs: Uint8Array[] = [];
  /** Per patch: per-node factors in [0, 1] (a roof's follow of its crush); empty: 1 everywhere. */
  auxs: Float32Array[] = [];
  hills: Float64Array[] = [];
  /** Per patch with hills: per hill the squared distance (m²) past which the hill's height is under `HILL_FAR` (`hillsTop`). */
  hillFar: Float64Array[] = [];
  /** Per patch whose heights never change (a grid added without `hmax`): the highest its surface stands in each cell (`cellTopsOf`); empty otherwise. */
  cellTops: Float64Array[] = [];
  /** Per patch whose heights never change: a lower bound on the y of the normal in each cell (`cellNyOf`), in 1/255s; empty otherwise. */
  cellNy: Uint8Array[] = [];
  /** Per patch whose heights never change: per cell how far its slope turns over its 3×3 neighbourhood (`cellBendOf`); empty otherwise. */
  cellBend: Float32Array[] = [];
  /** Per patch of a lattice (`GridSpec.lattice`): each cell's side in nodes of the triangle pair it reads when it is not on the road's crease (`Lattice.sides`); empty: bilinear all over. */
  latticeCells: Uint8Array[] = [];
  /** The cell index (built by `seal`, read by the query): per cell the patches listed, and the patches every query tests (`always[0 .. nAlways)`). */
  cellStart = new Int32Array(0);
  cellList = new Int32Array(0);
  always = new Int32Array(0);
  nAlways = 0;
  cx0 = 0;
  cz0 = 0;
  cnx = 0;
  cnz = 0;
  sealed = false;
  /**
   * The plain cells (built by `seal`, read by `find`): where a point's one candidate is a plain grid (`plain`), that patch, else −1
   * (`find` tests every candidate). `plainOne` is it for every point of a surface with no cell index, else `PLAIN_BY_CELL`: per index
   * cell `plainCells`, past the index `plainOutside`.
   */
  plainOne = -1;
  plainOutside = -1;
  /** `plainOne`'s patch is bounded or a disc: `find` tests its box and disc first (`plainChecked`). */
  plainChecks = false;
  plainCells = new Int32Array(0);
  /** Grid cells given a height and a normal bound (`cellTopsOf`, `cellNyOf`), for the tests that pin a bake's cost. */
  cellsBounded = 0;
  /** The `always` index (`indexAlways`), rebuilt on the next `offerAll` after a patch moved: cell (`ax0`, `az0`, `anx`, `anz`; `anx` 0: none) → `aList[aStart[c]..aStart[c+1])`; `aWide[0..aNWide)` scanned outside it. */
  alwaysStale = true;
  ax0 = 0;
  az0 = 0;
  anx = 0;
  anz = 0;
  aStart = new Int32Array(0);
  aList = new Int32Array(0);
  aFill = new Int32Array(0);
  aWide = new Int32Array(0);
  aNWide = 0;
  /** The plan raster `staticTop` reads (built on first use): per `RASTER` m square from (`rasterX0`, `rasterZ0`), `rasterNx` wide, the highest any patch but the moving ones stands over it. */
  raster = EMPTY64;
  rasterX0 = 0;
  rasterZ0 = 0;
  rasterNx = 0;
  rasterNz = 0;
  rasterBuilt = false;
  /** The raster was built with a broken post left out of it: built again once the posts stand. */
  rasterShort = false;
  /** Patches whose box or drop changed after the raster was built (a slab top riding its car): read one by one, never rastered. */
  readonly moving: number[] = [];
  /** The patches changed since the last step's end (`Q_STIR`, `calm`), `nDyn` of them valid, in the order they first changed (`stirNear` reads only these). */
  dyn = new Int32Array(0);
  nDyn = 0;
  /** Static triangle-mesh solids the scene has that are not height fields (the corkscrew's channel walls): world-space vertices and indices. */
  readonly meshes: { vertices: Float32Array; indices: Uint32Array }[] = [];
  /** The posts among the solids (`solidsOf`), null where a scene has none. */
  posts: PostField | null = null;
  /** `prismsNear`'s answer: the patch indices, `count` of them valid. Rewritten by every call. */
  nearList = new Int32Array(64);
  /** Footprint queries made (`prismsNear` by `propContact`), the prisms they returned and the ones a car's footprint touched: counts the bench reads the difference of, free of timer noise. */
  prismQueries = 0;
  prismsVisited = 0;
  prismTouches = 0;
  private nearStamp = new Int32Array(0);
  private nearGen = 0;

  /** A new patch of `kind`; returns its index. */
  private addPatch(kind: number): number {
    const i = this.count++;
    if ((i + 1) * P_STRIDE > this.p.length) {
      const cap = Math.max(i + GROW, i * 2);
      const p = new Float64Array(cap * P_STRIDE);
      p.set(this.p);
      this.p = p;
      const q = new Int32Array(cap * Q_STRIDE);
      q.set(this.q);
      this.q = q;
    }
    const o = i * P_STRIDE;
    const qo = i * Q_STRIDE;
    this.p.fill(0, o, o + P_STRIDE);
    this.q[qo + Q_KIND] = kind;
    this.q[qo + Q_SURF] = ASPHALT;
    this.q[qo + Q_SURF2] = -1;
    this.q[qo + Q_OWNER] = -1;
    this.q[qo + Q_SOLID] = 1;
    this.p[o + P_REACH] = Infinity;
    this.p[o + P_GRIP] = 1;
    this.nodes[i] = EMPTY32;
    this.centre[i] = EMPTY32;
    this.lat[i] = EMPTY32;
    this.drop[i] = EMPTY32;
    this.surfs[i] = EMPTY8;
    this.auxs[i] = EMPTY32;
    this.hills[i] = EMPTY64;
    this.hillFar[i] = EMPTY64;
    this.cellTops[i] = EMPTY64;
    this.cellNy[i] = EMPTY8;
    this.cellBend[i] = EMPTY32;
    this.latticeCells[i] = EMPTY8;
    this.sealed = false;
    this.rasterBuilt = false;
    return i;
  }

  /** Post `slot` is broken off its spot: its prisms take the knocked prop's role, which every query passes over; `standing`: they are solid again. */
  fellPost(slot: number, standing = false): void {
    const posts = this.posts!;
    const first = posts.firstPrism[slot]!;
    for (let k = first; k < first + posts.prisms[slot]!; k++) this.p[k * P_STRIDE + PR_WALL] = standing ? PROP : KNOCK;
  }

  /** Every post whole, upright and solid on its spot again. */
  standPosts(): void {
    if (this.posts === null) return;
    this.posts.stand();
    for (let slot = 0; slot < this.posts.count; slot++) this.fellPost(slot, true);
    if (this.rasterShort) this.rasterBuilt = false;
  }

  /**
   * Prism `i` of a prop that never moves is on its spot or not there (yet): what is not there takes the knocked prop's role, which every query passes over (`solidContact` tells it by its having no mass).
   * The height raster is built with it standing first, so one that comes later needs no new one.
   */
  standPrism(i: number, stands: boolean): void {
    if (!this.rasterBuilt) buildRaster(this);
    this.p[i * P_STRIDE + PR_WALL] = stands ? PROP : KNOCK;
  }

  /** Whether a body that collides by shape (the ragdoll's world) meets patch `i`; false: it answers height queries only. */
  setSolid(i: number, solid: boolean): void {
    this.q[i * Q_STRIDE + Q_SOLID] = solid ? 1 : 0;
  }

  /** Readies `always` for queries at plan (`x`, `z`) and up to `r` (m) about it, asked by body slot `skip`: every query tests a static surface's alike; the cars' tops list the roofs near the asker (`CarSurfaces`). */
  near(_skip: number, _x: number, _z: number, _r = 0): void {}

  /** Patch `i`'s side for a point that stands under its top by more than its reach, asked only by a point with `PQ_FLANK`: into `out` (`FL_*`); false where the point is not in its body. */
  flank(_i: number, _q: Float64Array, _out: Float64Array): boolean {
    return false;
  }

  /** A grid patch: bilinear, or on a `lattice` the triangles of the drawn cells; returns its index. */
  addGrid(g: GridSpec): number {
    const i = this.addPatch(GRID);
    const o = i * P_STRIDE;
    const qo = i * Q_STRIDE;
    this.q[qo + Q_NU] = g.nu;
    this.q[qo + Q_NV] = g.nv;
    this.q[qo + Q_SURF] = g.surface ?? ASPHALT;
    this.nodes[i] = g.heights;
    this.p[o + P_U0] = g.u0;
    this.p[o + P_V0] = g.v0;
    this.p[o + P_STEP] = g.step;
    this.p[o + P_STEPV] = g.stepV;
    this.p[o + P_REACH] = g.reach;
    this.p[o + P_GRIP] = g.grip ?? 1;
    this.p[o + P_DROP] = g.drop ?? 0;
    this.p[o + P_RAD2] = g.radius === undefined ? 0 : g.radius * g.radius;
    let hext = g.hmax ?? 0;
    if (g.hmax === undefined) for (let k = 0; k < g.heights.length; k++) hext = Math.max(hext, Math.abs(g.heights[k]!));
    this.p[o + P_HMAX] = hext;
    this.q[qo + Q_UNB] = g.unbounded ? 1 : 0;
    this.q[qo + Q_LATTICE_U] = g.lattice?.fromU ?? 0;
    this.q[qo + Q_LATTICE_V] = g.lattice?.fromV ?? 0;
    if (g.surfs) this.surfs[i] = g.surfs;
    if (g.aux) this.auxs[i] = g.aux;
    if (g.crease) {
      this.centre[i] = g.crease[0];
      this.lat[i] = g.crease[1];
      this.drop[i] = g.crease[2];
    }
    if (g.outside) {
      this.q[qo + Q_SURF2] = g.outside.surface;
      this.hills[i] = g.outside.hills;
      const hills = g.outside.hills;
      this.hillFar[i] = Float64Array.from({ length: hills.length / 4 }, (_, k) => (hills[k * 4 + 2]! > HILL_FAR ? hills[k * 4 + 3]! ** 2 * Math.log(hills[k * 4 + 2]! / HILL_FAR) : 0));
    }
    this.latticeCells[i] = g.lattice?.sides ?? EMPTY8;
    if (g.hmax === undefined) {
      this.cellTops[i] = cellTopsOf(g.nu, g.nv, g.heights, this.centre[i]!, this.lat[i]!, this.drop[i]!, g.lattice, this.latticeCells[i]!);
      this.cellNy[i] = cellNyOf(g.nu, g.nv, g.step, g.stepV, g.heights, this.centre[i]!, this.lat[i]!, this.drop[i]!, g.lattice, this.latticeCells[i]!);
      this.cellBend[i] = cellBendOf(g.nu, g.nv, g.step, g.stepV, g.heights, this.centre[i]!, this.lat[i]!, this.drop[i]!, g.lattice, this.latticeCells[i]!);
      this.cellsBounded += (g.nu - 1) * (g.nv - 1);
    }
    this.setFrame(i, g.ox, g.oy, g.oz, g.axes ?? YAW0);
    return i;
  }

  /** A flat patch at height `h` over the plan rectangle [x0, x1] × [z0, z1], or the disc of `radius` about its middle when > 0. */
  addPlane(h: number, x0: number, x1: number, z0: number, z1: number, reach: number, radius = 0, surface = ASPHALT): number {
    const ox = (x0 + x1) / 2;
    const oz = (z0 + z1) / 2;
    return this.addGrid({ nu: 2, nv: 2, step: x1 - x0, stepV: z1 - z0, u0: x0 - ox, v0: z0 - oz, heights: new Float32Array([h, h, h, h]), ox, oy: 0, oz, axes: YAW0, reach, radius: radius > 0 ? radius : undefined, surface });
  }

  /**
   * A rectangle `w` × `d` m, its corner at plan (ox, oz) and turned `yaw` about world y (u along (cos, −sin), v along (sin, cos)),
   * with the heights `h00` at (0, 0), `h10` at (w, 0), `h01` at (0, d) and `h11`: one cell, planar when h11 = h10 + h01 − h00.
   */
  addFace(ox: number, oz: number, yaw: number, w: number, d: number, h00: number, h10: number, h01: number, h11: number, reach: number): number {
    const i = this.addGrid({ nu: 2, nv: 2, step: w, stepV: d, u0: 0, v0: 0, heights: new Float32Array([h00, h10, h01, h11]), ox, oy: 0, oz, axes: YAW0, reach });
    this.setYaw(i, ox, oz, yaw);
    return i;
  }

  /** Face patch `i` (same data) turned `yaw` about its corner at (ox, oz). */
  setYaw(i: number, ox: number, oz: number, yaw: number): void {
    const c = detCos(yaw);
    const s = detSin(yaw);
    this.setFrame(i, ox, 0, oz, [c, 0, -s, 0, 1, 0, s, 0, c]);
  }

  /** A bridge deck segment (the road's crease form over one path segment); see `deckAt`. */
  addDeck(x0: number, y0: number, z0: number, x1: number, y1: number, z1: number, half: number, runL: number, runR: number, bank: number, surface: number, runSurface: number, reach: number): number {
    const i = this.addPatch(DECK);
    const o = i * P_STRIDE;
    const qo = i * Q_STRIDE;
    const P = this.p;
    const ex = x1 - x0;
    const ez = z1 - z0;
    const len2 = ex * ex + ez * ez || 1e-12;
    const len = Math.sqrt(len2);
    P[o + P_OX] = x0;
    P[o + P_OY] = y0;
    P[o + P_OZ] = z0;
    P[o + D_EX] = ex;
    P[o + D_EZ] = ez;
    P[o + D_DY] = y1 - y0;
    P[o + D_LEN2] = len2;
    P[o + D_LEN] = len;
    P[o + D_HALF] = half;
    P[o + D_RUNL] = runL;
    P[o + D_RUNR] = runR;
    P[o + D_TAN] = detTan(bank);
    P[o + P_REACH] = reach;
    this.q[qo + Q_SURF] = surface;
    this.q[qo + Q_SURF2] = runSurface;
    // The accepted region: f in [-0.02, 1.02] along the segment and |lat| within the road + run beyond it, boxed with a millimetre to spare.
    const r = half + Math.max(runL, runR) + 0.001;
    const mx = x0 + ex / 2;
    const mz = z0 + ez / 2;
    // A zero-length segment has no direction: it keeps a square of the padded reach.
    const moves = len > 1e-5;
    const bx = moves ? Math.abs(ex) * 0.52 + (Math.abs(ez) / len) * r : r;
    const bz = moves ? Math.abs(ez) * 0.52 + (Math.abs(ex) / len) * r : r;
    P[o + P_MINX] = mx - bx;
    P[o + P_MAXX] = mx + bx;
    P[o + P_MINZ] = mz - bz;
    P[o + P_MAXZ] = mz + bz;
    return i;
  }

  /**
   * A prism patch (`world/prism.ts`): a plan shape (a box of half extents `hx`, `hz`, or a circle of radius `hx`) turned by
   * `yaw`, from `base` up to a top `top` over its middle that rises `gu` per metre across and `gw` along. It is no floor
   * to a tyre that is not within its mount (`PQ_MOUNT`, else `STEP_MAX`) of its top, and a wall to everything else: a body in it is answered the face
   * it entered by (`pointContact`). A prop that is knocked off its spot (`knock`) answers nothing here: only a body's
   * footprint meets it (`prop-contact.ts`).
   */
  addPrism(spec: PrismSpec): number {
    const i = this.addPatch(PRISM);
    this.prisms++;
    const o = i * P_STRIDE;
    const P = this.p;
    const qo = i * Q_STRIDE;
    this.q[qo + Q_SURF] = spec.surface ?? CONCRETE;
    this.q[qo + Q_SURF2] = spec.surface ?? CONCRETE;
    this.q[qo + Q_SOLID] = 0;
    this.q[qo + Q_MAT] = spec.material ?? MAT.TRACK_WALL;
    P[o + P_REACH] = STEP_MAX;
    P[o + PR_R] = spec.circle ? spec.hx : 0;
    P[o + PR_GU] = spec.gu ?? 0;
    P[o + PR_GW] = spec.gw ?? 0;
    P[o + PR_HARD] = spec.hardness ?? 1;
    P[o + PR_ENDS] = spec.ends ?? 3;
    P[o + PR_ID] = spec.id;
    P[o + PR_MASS] = spec.mass ?? 0;
    P[o + PR_KNOCK_V] = spec.knockSpeed ?? 0;
    P[o + PR_WALL] = spec.role ?? PROP;
    P[o + PR_BASE] = spec.base;
    P[o + PR_TOP] = spec.top;
    this.q[i * Q_STRIDE + Q_MOVES] = spec.moves ? 1 : 0;
    this.shapePrism(i, spec.x, spec.z, spec.yaw, spec.hx, spec.hz);
    return i;
  }

  /** Prism `i`'s plan shape: its middle, the cosine and sine of its yaw and its half extents (a circle's `hz` is ignored), and the box over it. */
  private shapePrism(i: number, x: number, z: number, yaw: number, hx: number, hz: number): void {
    const c = detCos(yaw);
    const s = detSin(yaw);
    const o = i * P_STRIDE;
    const P = this.p;
    P[o + PR_YAW] = yaw;
    const round = P[o + PR_R]! > 0;
    P[o + PR_X] = x;
    P[o + PR_Z] = z;
    P[o + PR_COS] = c;
    P[o + PR_SIN] = s;
    P[o + PR_HX] = hx;
    P[o + PR_HZ] = round ? hx : hz;
    if (round) P[o + PR_R] = hx;
    const ex = round ? hx : Math.abs(c) * hx + Math.abs(s) * hz;
    const ez = round ? hx : Math.abs(s) * hx + Math.abs(c) * hz;
    P[o + P_MINX] = x - ex;
    P[o + P_MAXX] = x + ex;
    P[o + P_MINZ] = z - ez;
    P[o + P_MAXZ] = z + ez;
    this.moved(i);
  }

  /** A moving prism's pose and plan velocity (a press plate, the slab): rewritten in place each step, no allocation. Its spec said `moves`. A rewrite to the same pose is no change, so nothing is stirred. */
  movePrism(i: number, x: number, z: number, yaw: number, vx: number, vz: number): void {
    const o = i * P_STRIDE;
    const P = this.p;
    if (this.sealed && this.inPlay(i) && Object.is(P[o + PR_X], x) && Object.is(P[o + PR_Z], z) && Object.is(P[o + PR_YAW], yaw) && Object.is(P[o + PR_VX], vx) && Object.is(P[o + PR_VZ], vz)) return;
    P[o + PR_VX] = vx;
    P[o + PR_VZ] = vz;
    this.shapePrism(i, x, z, yaw, P[o + PR_HX]!, P[o + PR_HZ]!);
  }

  /** Prism `i`'s half extents again (a slab's dented width) and its heights. The same ones are no change: nothing is stirred. */
  resizePrism(i: number, hx: number, hz: number, base: number, top: number): void {
    const o = i * P_STRIDE;
    const P = this.p;
    // A circle keeps no `hz` of its own (it takes `hx`).
    const sameHz = P[o + PR_R]! > 0 || Object.is(P[o + PR_HZ], hz);
    if (this.sealed && this.inPlay(i) && Object.is(P[o + PR_HX], hx) && sameHz && Object.is(P[o + PR_BASE], base) && Object.is(P[o + PR_TOP], top)) return;
    P[o + PR_BASE] = base;
    P[o + PR_TOP] = top;
    this.shapePrism(i, P[o + PR_X]!, P[o + PR_Z]!, P[o + PR_YAW]!, hx, hz);
  }

  /**
   * The prism patches whose plan box meets the square of half side `r` about (`x`, `z`), each once, into `nearList`; their count.
   * The one list a body's footprint asks (`prop-contact.ts`), read through the same cells the point query is.
   */
  prismsNear(x: number, z: number, r: number): number {
    if (!this.sealed) this.seal();
    if (this.nearStamp.length < this.count) this.nearStamp = new Int32Array(this.count + GROW);
    this.nearGen++;
    let n = 0;
    for (let k = 0; k < this.nAlways; k++) n = this.takeNear(this.always[k]!, x, z, r, n);
    if (this.cellList.length === 0) return n;
    const i0 = Math.max(0, Math.floor((x - r) / CELL) - this.cx0);
    const i1 = Math.min(this.cnx - 1, Math.floor((x + r) / CELL) - this.cx0);
    const j0 = Math.max(0, Math.floor((z - r) / CELL) - this.cz0);
    const j1 = Math.min(this.cnz - 1, Math.floor((z + r) / CELL) - this.cz0);
    for (let cj = j0; cj <= j1; cj++) {
      for (let ci = i0; ci <= i1; ci++) {
        const c = cj * this.cnx + ci;
        for (let k = this.cellStart[c]!; k < this.cellStart[c + 1]!; k++) n = this.takeNear(this.cellList[k]!, x, z, r, n);
      }
    }
    return n;
  }

  private takeNear(i: number, x: number, z: number, r: number, n: number): number {
    if (this.q[i * Q_STRIDE + Q_KIND] !== PRISM || this.nearStamp[i] === this.nearGen) return n;
    this.nearStamp[i] = this.nearGen;
    const o = i * P_STRIDE;
    const P = this.p;
    if (x + r < P[o + P_MINX]! || x - r > P[o + P_MAXX]! || z + r < P[o + P_MINZ]! || z - r > P[o + P_MAXZ]!) return n;
    if (n === this.nearList.length) {
      const grown = new Int32Array(2 * n);
      grown.set(this.nearList);
      this.nearList = grown;
    }
    this.nearList[n] = i;
    return n + 1;
  }

  /** Set grid patch `i`'s frame (origin and the x, y, z axes) and its world box. A moving patch (a roof, a placed ramp) is rewritten in place. */
  setFrame(i: number, ox: number, oy: number, oz: number, axes: ArrayLike<number>): void {
    const o = i * P_STRIDE;
    const P = this.p;
    P[o + P_OX] = ox;
    P[o + P_OY] = oy;
    P[o + P_OZ] = oz;
    for (let k = 0; k < 9; k++) P[o + P_AX + k] = axes[k]!;
    this.box(i);
  }

  /** Patch `i`'s plan box over its own extent into `out` (min x, max x, min z, max z): a grid's corners from its frame, node extent (`P_HMAX`) and drop, even an unbounded one's. */
  nodeBox(i: number, out: Float64Array): void {
    const o = i * P_STRIDE;
    const qo = i * Q_STRIDE;
    const P = this.p;
    if (this.q[qo + Q_KIND] !== GRID) {
      out[0] = P[o + P_MINX]!;
      out[1] = P[o + P_MAXX]!;
      out[2] = P[o + P_MINZ]!;
      out[3] = P[o + P_MAXZ]!;
      return;
    }
    const ox = P[o + P_OX]!;
    const oz = P[o + P_OZ]!;
    const u0 = P[o + P_U0]!;
    const v0 = P[o + P_V0]!;
    const u1 = u0 + (this.q[qo + Q_NU]! - 1) * P[o + P_STEP]!;
    const v1 = v0 + (this.q[qo + Q_NV]! - 1) * P[o + P_STEPV]!;
    const hmax = Math.max(0, P[o + P_HMAX]!) + Math.abs(P[o + P_DROP]!);
    // The box over the patch's corners (the frame's x and z axes; the roof's height term grows it by the frame's tilt).
    let minX = Infinity;
    let maxX = -Infinity;
    let minZ = Infinity;
    let maxZ = -Infinity;
    for (let a = 0; a < 2; a++) {
      for (let b = 0; b < 2; b++) {
        const u = a === 0 ? u0 : u1;
        const v = b === 0 ? v0 : v1;
        minX = Math.min(minX, ox + P[o + P_AX]! * u + P[o + P_CX]! * v);
        maxX = Math.max(maxX, ox + P[o + P_AX]! * u + P[o + P_CX]! * v);
        minZ = Math.min(minZ, oz + P[o + P_AX + 2]! * u + P[o + P_CX + 2]! * v);
        maxZ = Math.max(maxZ, oz + P[o + P_AX + 2]! * u + P[o + P_CX + 2]! * v);
      }
    }
    const tx = Math.abs(P[o + P_BX]!) * hmax;
    const tz = Math.abs(P[o + P_BX + 2]!) * hmax;
    out[0] = minX - tx;
    out[1] = maxX + tx;
    out[2] = minZ - tz;
    out[3] = maxZ + tz;
  }

  /** Grid patch `i`'s world box (`nodeBox`; the whole plan for an unbounded one). */
  private box(i: number): void {
    const o = i * P_STRIDE;
    const P = this.p;
    const unb = this.q[i * Q_STRIDE + Q_UNB] === 1;
    this.nodeBox(i, _box);
    P[o + P_MINX] = unb ? -WORLD : _box[0]!;
    P[o + P_MAXX] = unb ? WORLD : _box[1]!;
    P[o + P_MINZ] = unb ? -WORLD : _box[2]!;
    P[o + P_MAXZ] = unb ? WORLD : _box[3]!;
    this.moved(i);
  }

  /** Patch `i` changed: after the seal no cell reads it as plain (`unplain`); after the raster was built it is read one by one from now on, the raster built again without it. */
  private moved(i: number): void {
    this.alwaysStale = true;
    this.unplain(i);
    if (!this.rasterBuilt || this.moving.includes(i)) return;
    this.moving.push(i);
    this.rasterBuilt = false;
  }

  /**
   * The `always` index (`alwaysStale`): the patches whose box is small (`WIDE` cells or less) listed per `CELL` over their boxes'
   * union (`aStart`/`aList`, in `always` order with the wide ones in every cell, so a query visits the candidates in the order the
   * full scan does); outside that union, and when the union is too big to grid, every query scans `aWide` (the wide ones; every
   * one when there is no grid). A disabled patch (empty box) is listed nowhere.
   */
  indexAlways(): void {
    const P = this.p;
    this.alwaysStale = false;
    let minX = Infinity;
    let maxX = -Infinity;
    let minZ = Infinity;
    let maxZ = -Infinity;
    let small = 0;
    for (let k = 0; k < this.nAlways; k++) {
      if (this.alwaysClass(k, 0, 0) !== 1) continue;
      const o = this.always[k]! * P_STRIDE;
      small++;
      minX = Math.min(minX, P[o + P_MINX]!);
      maxX = Math.max(maxX, P[o + P_MAXX]!);
      minZ = Math.min(minZ, P[o + P_MINZ]!);
      maxZ = Math.max(maxZ, P[o + P_MAXZ]!);
    }
    const ax0 = Math.floor(minX / CELL);
    const az0 = Math.floor(minZ / CELL);
    const anx = Math.floor(maxX / CELL) - ax0 + 1;
    const anz = Math.floor(maxZ / CELL) - az0 + 1;
    if (this.aWide.length < this.nAlways) this.aWide = new Int32Array(this.always.length);
    this.aNWide = 0;
    if (small === 0 || anx * anz > A_CELLS_MAX) {
      this.anx = 0;
      for (let k = 0; k < this.nAlways; k++) if (this.alwaysClass(k, 0, 0) !== -1) this.aWide[this.aNWide++] = this.always[k]!;
      return;
    }
    this.ax0 = ax0;
    this.az0 = az0;
    this.anx = anx;
    this.anz = anz;
    const cells = anx * anz;
    if (this.aStart.length < cells + 1) this.aStart = new Int32Array(Math.max(cells + 1, 2 * this.aStart.length));
    if (this.aFill.length < cells) this.aFill = new Int32Array(Math.max(cells, 2 * this.aFill.length));
    const start = this.aStart;
    start.fill(0, 0, cells + 1);
    let listed = 0;
    for (let k = 0; k < this.nAlways; k++) {
      const cls = this.alwaysClass(k, ax0, az0);
      if (cls === -1) continue;
      if (cls === 0) {
        this.aWide[this.aNWide++] = this.always[k]!;
        for (let c = 0; c < cells; c++) start[c + 1]!++;
        listed += cells;
      } else {
        for (let j = _ab[2]!; j <= _ab[3]!; j++) for (let i = _ab[0]!; i <= _ab[1]!; i++) start[j * anx + i + 1]!++;
        listed += (_ab[1]! - _ab[0]! + 1) * (_ab[3]! - _ab[2]! + 1);
      }
    }
    for (let c = 0; c < cells; c++) start[c + 1]! += start[c]!;
    if (this.aList.length < listed) this.aList = new Int32Array(Math.max(listed, 2 * this.aList.length));
    const fill = this.aFill;
    for (let c = 0; c < cells; c++) fill[c] = start[c]!;
    const list = this.aList;
    for (let k = 0; k < this.nAlways; k++) {
      const cls = this.alwaysClass(k, ax0, az0);
      if (cls === -1) continue;
      const i = this.always[k]!;
      if (cls === 0) for (let c = 0; c < cells; c++) list[fill[c]!++] = i;
      else for (let j = _ab[2]!; j <= _ab[3]!; j++) for (let x = _ab[0]!; x <= _ab[1]!; x++) list[fill[j * anx + x]!++] = i;
    }
  }

  /**
   * How the `always` index lists its `k`-th patch: −1 disabled (its box empty: min over max), 0 wide (over `WIDE` cells, or a
   * NaN box, which `offer`'s box test never rejects: a grid whose node heights hold NaN), 1 small, its cell range from
   * (`ax0`, `az0`) into `_ab`.
   */
  private alwaysClass(k: number, ax0: number, az0: number): number {
    const P = this.p;
    const o = this.always[k]! * P_STRIDE;
    const minX = P[o + P_MINX]!;
    const maxX = P[o + P_MAXX]!;
    const minZ = P[o + P_MINZ]!;
    const maxZ = P[o + P_MAXZ]!;
    if (minX > maxX || minZ > maxZ) return -1;
    if (!(maxX - minX <= WIDE * CELL) || !(maxZ - minZ <= WIDE * CELL)) return 0;
    _ab[0] = Math.floor(minX / CELL) - ax0;
    _ab[1] = Math.floor(maxX / CELL) - ax0;
    _ab[2] = Math.floor(minZ / CELL) - az0;
    _ab[3] = Math.floor(maxZ / CELL) - az0;
    return 1;
  }

  /** Narrow patch `i`'s box (after `setFrame`) to the square of half width `r` about plan (cx, cz): a roof's reach about its car. */
  clipBox(i: number, cx: number, cz: number, r: number): void {
    const o = i * P_STRIDE;
    const P = this.p;
    P[o + P_MINX] = Math.max(P[o + P_MINX]!, cx - r);
    P[o + P_MAXX] = Math.min(P[o + P_MAXX]!, cx + r);
    P[o + P_MINZ] = Math.max(P[o + P_MINZ]!, cz - r);
    P[o + P_MAXZ] = Math.min(P[o + P_MAXZ]!, cz + r);
    this.unplain(i);
  }

  /** Point grid patch `i` at other node data (a slot changing style): `nu` × `nv` nodes `heights` and per-node factors `aux` (both row-major), `hmax` bounding |height|. Keeps the frame. */
  setGridData(i: number, nu: number, nv: number, step: number, stepV: number, u0: number, v0: number, heights: Float32Array, aux: Float32Array, hmax: number): void {
    const o = i * P_STRIDE;
    const qo = i * Q_STRIDE;
    this.q[qo + Q_NU] = nu;
    this.q[qo + Q_NV] = nv;
    this.p[o + P_STEP] = step;
    this.p[o + P_STEPV] = stepV;
    this.p[o + P_U0] = u0;
    this.p[o + P_V0] = v0;
    this.p[o + P_HMAX] = hmax;
    this.nodes[i] = heights;
    this.auxs[i] = aux;
    this.cellTops[i] = EMPTY64;
    this.cellNy[i] = EMPTY8;
    this.cellBend[i] = EMPTY32;
    this.latticeCells[i] = EMPTY8;
    this.box(i);
  }

  /** Empty patch `i`'s box: it answers nothing until its frame is set again. Already empty after the seal is no change: nothing is stirred. */
  disable(i: number): void {
    if (this.sealed && !this.inPlay(i)) return;
    const o = i * P_STRIDE;
    this.p[o + P_MINX] = Infinity;
    this.p[o + P_MAXX] = -Infinity;
    this.p[o + P_MINZ] = Infinity;
    this.p[o + P_MAXZ] = -Infinity;
    this.moved(i);
  }

  /** Whether patch `i` answers (it is not `disable`d: its box is not empty). */
  inPlay(i: number): boolean {
    return this.p[i * P_STRIDE + P_MINX]! <= this.p[i * P_STRIDE + P_MAXX]!;
  }

  /** Patch `i` is `owner`'s (a car's slot): its own queries skip it. */
  own(i: number, owner: number): void {
    this.q[i * Q_STRIDE + Q_OWNER] = owner;
    this.unplain(i);
  }

  /** Build the spatial index over the patches' boxes (a scene's static surfaces: once, at registration). Few patches are all tested. */
  seal(): void {
    this.sealed = true;
    this.indexBoxes();
    this.alwaysStale = true;
    // The plain cells: the one candidate a plain grid.
    this.plainOutside = this.nAlways === 1 && this.plain(this.always[0]!) ? this.always[0]! : -1;
    // One patch bounded or a disc (the fleet's pad) and nothing else: its box and disc are tested before its grid (`plainChecked`).
    this.plainChecks = this.plainOutside === -1 && this.cellList.length === 0 && this.nAlways === 1 && this.plain(this.always[0]!, true);
    if (this.plainChecks) this.plainOutside = this.always[0]!;
    if (this.cellList.length === 0) {
      this.plainOne = this.plainOutside;
      return;
    }
    this.plainOne = PLAIN_BY_CELL;
    const cells = this.cellStart.length - 1;
    this.plainCells = new Int32Array(cells);
    for (let c = 0; c < cells; c++) {
      const start = this.cellStart[c]!;
      const listed = this.cellStart[c + 1]! - start;
      if (listed === 0) this.plainCells[c] = this.plainOutside;
      else if (listed === 1 && this.nAlways === 0 && this.plain(this.cellList[start]!)) this.plainCells[c] = this.cellList[start]!;
      else this.plainCells[c] = this.plainOutside >= 0 && !this.plainChecks && this.nAlways === 1 ? PLAIN_LISTED : -1;
    }
  }

  /**
   * Whether patch `i` is a grid `plainOffer` reads as `offer` does: level and unturned (its frame's x, y and z the world's, its
   * origin's height not −0, so the frame's zero terms change no bit of the height), unbounded (its box the whole plan, so its nodes
   * alone bound it), the world's, no disc, no per-node factors, unchanged since the seal. `bounded`: its box and disc may be any
   * (`plainChecked` tests them).
   */
  private plain(i: number, bounded = false): boolean {
    const qo = i * Q_STRIDE;
    const o = i * P_STRIDE;
    const P = this.p;
    const level = P[o + P_AX] === 1 && P[o + P_AX + 1] === 0 && P[o + P_AX + 2] === 0 && P[o + P_BX + 1] === 1 && P[o + P_CX] === 0 && P[o + P_CX + 1] === 0 && P[o + P_CX + 2] === 1;
    const open = bounded || (this.q[qo + Q_UNB] === 1 && P[o + P_RAD2] === 0);
    return level && open && !Object.is(P[o + P_OY], -0) && this.q[qo + Q_KIND] === GRID && this.q[qo + Q_DYN] === 0 && this.q[qo + Q_OWNER] === -1 && this.auxs[i]!.length === 0;
  }

  /** Patch `i` changed after the seal: it is listed in `dyn` until the step's end (`Q_STIR`), and no cell reads it as plain from then on (`Q_DYN`), every one that did tests its candidates. */
  private unplain(i: number): void {
    const qo = i * Q_STRIDE;
    if (!this.sealed) return;
    if (this.q[qo + Q_STIR] !== 1) {
      this.q[qo + Q_STIR] = 1;
      if (this.nDyn === this.dyn.length) {
        const grown = new Int32Array(this.nDyn + GROW);
        grown.set(this.dyn);
        this.dyn = grown;
      }
      this.dyn[this.nDyn++] = i;
    }
    if (this.q[qo + Q_DYN] === 1) return;
    this.q[qo + Q_DYN] = 1;
    if (this.plainOne === i) this.plainOne = -1;
    if (this.plainOutside === i) this.plainOutside = -1;
    for (let c = 0; c < this.plainCells.length; c++) if (this.plainCells[c] === i) this.plainCells[c] = -1;
  }

  /** A step's end: the patches changed so far are no longer news (`dyn` empties), the next change lists its patch again. */
  calm(): void {
    for (let k = 0; k < this.nDyn; k++) this.q[this.dyn[k]! * Q_STRIDE + Q_STIR] = 0;
    this.nDyn = 0;
  }

  private indexBoxes(): void {
    const P = this.p;
    if (this.count <= INDEX_FROM) {
      this.always = Int32Array.from({ length: this.count }, (_, i) => i);
      this.nAlways = this.count;
      this.cellStart = new Int32Array(0);
      this.cellList = new Int32Array(0);
      return;
    }
    const wide: number[] = [];
    const local: number[] = [];
    let minX = Infinity;
    let minZ = Infinity;
    let maxX = -Infinity;
    let maxZ = -Infinity;
    for (let i = 0; i < this.count; i++) {
      const o = i * P_STRIDE;
      if (P[o + P_MAXX]! - P[o + P_MINX]! > WIDE * CELL || P[o + P_MAXZ]! - P[o + P_MINZ]! > WIDE * CELL || this.q[i * Q_STRIDE + Q_MOVES] === 1) {
        wide.push(i);
        continue;
      }
      local.push(i);
      minX = Math.min(minX, P[o + P_MINX]!);
      maxX = Math.max(maxX, P[o + P_MAXX]!);
      minZ = Math.min(minZ, P[o + P_MINZ]!);
      maxZ = Math.max(maxZ, P[o + P_MAXZ]!);
    }
    this.always = Int32Array.from(wide);
    this.nAlways = wide.length;
    if (local.length === 0) return;
    this.cx0 = Math.floor(minX / CELL);
    this.cz0 = Math.floor(minZ / CELL);
    this.cnx = Math.floor(maxX / CELL) - this.cx0 + 1;
    this.cnz = Math.floor(maxZ / CELL) - this.cz0 + 1;
    const cells = this.cnx * this.cnz;
    // Count, then fill: cell c's patches are cellList[cellStart[c] .. cellStart[c + 1]).
    const start = new Int32Array(cells + 1);
    for (const i of local) this.eachCell(i, (c) => start[c + 1]!++);
    for (let c = 0; c < cells; c++) start[c + 1]! += start[c]!;
    const fill = start.slice(0, cells);
    const list = new Int32Array(start[cells]!);
    for (const i of local) this.eachCell(i, (c) => (list[fill[c]!++] = i));
    this.cellStart = start;
    this.cellList = list;
  }

  private eachCell(i: number, fn: (c: number) => void): void {
    const o = i * P_STRIDE;
    const P = this.p;
    const i0 = Math.floor(P[o + P_MINX]! / CELL) - this.cx0;
    const i1 = Math.floor(P[o + P_MAXX]! / CELL) - this.cx0;
    const j0 = Math.floor(P[o + P_MINZ]! / CELL) - this.cz0;
    const j1 = Math.floor(P[o + P_MAXZ]! / CELL) - this.cz0;
    for (let j = j0; j <= j1; j++) for (let k = i0; k <= i1; k++) fn(j * this.cnx + k);
  }
}

const YAW0 = [1, 0, 0, 0, 1, 0, 0, 0, 1] as const;

/**
 * The ground bake's switch: with it off every query takes the layered path the bake replaces (`find` over every candidate), the bench's A/B arm (`bake=0`) and the
 * baked-against-live proof's other side. Both paths answer the same to the bit (`ground-bake.test.ts`); it is on in the game.
 */
export const BAKE = { on: true };

/**
 * The static surface in force (a scene's ground) and the cars' tops while a step runs; `surf` is `offer`'s best candidate's surface; `topCap`
 * the height (m) over the asker a car's top may stand and still count: each top's own reach (`Infinity` here), 0 while a tyre's footprint asks (`wheelContact`).
 */
const live: { statics: Surface | null; solids: Surface | null; tops: Surface | null; surf: Surface | null; side: Surface | null; topCap: number; noSolids: boolean } = { statics: null, solids: null, tops: null, surf: null, side: null, topCap: Infinity, noSolids: false };

/** Make `s` the scene's static surface (`null`: none). Sealed on first use. */
export function activate(s: Surface | null): void {
  if (s !== null && !s.sealed) s.seal();
  live.statics = s;
}

/** Arm (or, with `null`, disarm) the dynamic tops: the other cars' roofs a body steps on while a world step runs. */
export function armTops(t: Surface | null): void {
  live.tops = t;
}

/**
 * Arm (or, with `null`, disarm) the scene's solids: the static prisms (props, walls, rigs) a body meets besides the static surface.
 * A scene arms them when it is built and disarms them when it goes; every point query reads them (`pointContact`), the ground's
 * own wrappers (`heightAt` and the rest) do not. Sealed on arming.
 */
export function armSolids(s: Surface | null): void {
  if (s !== null && !s.sealed) s.seal();
  live.solids = s;
}

/** A step's end: the armed static surface's and solids' changes so far are no longer news (`Surface.calm`). */
export function calmSolids(): void {
  live.solids?.calm();
  live.statics?.calm();
}

/** The scene's armed solids (`armSolids`), null when none: where the bench reads the prism counters. */
export function armedSolids(): Surface | null {
  return live.solids;
}

/**
 * `offer`'s scratch: the best candidate so far (`S_BEST`..`S_AUX`), the candidate being evaluated (`S_CG0`..`S_CAUX`, its height `S_H`:
 * NaN where it has none), one cell's partials (per cell unit, `S_PU`, `S_PV`, set by `bilSlopes` or `triangleSlopes`), `cellHeight`'s and `bil`'s cell fractions in
 * (`S_TU`, `S_TV`) and heights out (`S_CH`, `S_BIL`) and, for a best `plainOffer` found, the point in its grid (`S_PFU`, `S_PFV`; `S_PFU` −1 for
 * any other best), its node, factor and partials left to `plainRest`.
 */
const _s = new Float64Array(28);
const S_BEST = 0;
const S_PATCH = 1;
const S_G0 = 2;
const S_G1 = 3;
const S_NODE = 4;
const S_AUX = 5;
const S_CG0 = 6;
const S_CG1 = 7;
const S_CN = 8;
const S_CAUX = 9;
const S_PU = 10;
const S_PV = 11;
const S_H = 12;
const S_PFU = 13;
const S_PFV = 14;
const S_TU = 15;
const S_TV = 16;
const S_CH = 17;
/** The deepest side answer so far (a point in a prism): its depth, its plan normal and its patch; depth 0: none. */
const S_SDEPTH = 18;
const S_SNX = 19;
const S_SNZ = 20;
const S_SPATCH = 21;
/** The reach (m) the candidate prism's top counts from below: its patch's, or without limit for a point that came in through the top. */
const S_CREACH = 22;
/** The normal's y of the deepest side answer: 0 for a prism's face, a car's flank may lean. */
const S_SNY = 23;
/** `drawnCornerOf`'s drawn cell: its side in nodes, and how many nodes the cell lies past its first corner along u and along v. */
const S_SPAN = 24;
const S_PAST_U = 25;
const S_PAST_V = 26;
const S_BIL = 27;
/** `Surface.plainOne`: read `Surface.plainCells` per index cell. */
const PLAIN_BY_CELL = -2;
/** A `Surface.plainCells` entry: the index cell lists patches besides the one always-tested plain grid (`plainOutside`): `find` reads that grid plain, then offers the cell's patches in list order, as `offerAll` does. */
const PLAIN_LISTED = -3;

/** What a query works out: the height alone, or also the nearest node and the slopes (`report`'s surface, grip and normal). */
const NEED_HEIGHT = 0;
const NEED_ALL = 1;

/** Bilinear value of `f` in cell `c` at the cell fractions (`S_TU`, `S_TV`) into `S_BIL`: no double crosses the call, which would box it where it is not inlined. */
function bil(f: Float32Array, c: number, nu: number): void {
  const fu = _s[S_TU];
  const fv = _s[S_TV];
  const a = f[c]! + (f[c + 1]! - f[c]!) * fu;
  const b = f[c + nu]! + (f[c + nu + 1]! - f[c + nu]!) * fu;
  _s[S_BIL] = a + (b - a) * fv;
}

/** `bil`'s partials per cell unit at the cell fractions (`S_TU`, `S_TV`) into `S_PU`, `S_PV`. */
function bilSlopes(f: Float32Array, c: number, nu: number): void {
  const fu = _s[S_TU];
  const fv = _s[S_TV];
  const h00 = f[c]!;
  const h10 = f[c + 1]!;
  const h01 = f[c + nu]!;
  const h11 = f[c + nu + 1]!;
  _s[S_PU] = (1 - fv) * (h10 - h00) + fv * (h11 - h01);
  _s[S_PV] = h01 + (h11 - h01) * fu - (h00 + (h10 - h00) * fu);
}

/** Whether cell `c` of a grid `nu` nodes wide is on the road: its lateral `lat` set (not NaN) at all four corners. */
function creased(lat: Float32Array, c: number, nu: number): boolean {
  return lat.length > 0 && lat[c]! === lat[c]! && lat[c + 1]! === lat[c + 1]! && lat[c + nu]! === lat[c + nu]! && lat[c + nu + 1]! === lat[c + nu + 1]!;
}

/**
 * The node of the first corner of the drawn cell holding cell (`ci`, `cj`) of a lattice, `nu` nodes wide, into the return, its `side` (2: the drawn cell with its
 * corners on the nodes `fromU` / `fromV` plus multiples of `TERRAIN_SPAN`; 1: the cell itself) into `S_SPAN` and the cell's offset in it into `S_PAST_U`, `S_PAST_V`.
 */
function drawnCornerOf(ci: number, cj: number, nu: number, side: number, fromU: number, fromV: number): number {
  const pastU = side === 1 ? 0 : (ci - fromU) % TERRAIN_SPAN;
  const pastV = side === 1 ? 0 : (cj - fromV) % TERRAIN_SPAN;
  _s[S_SPAN] = side;
  _s[S_PAST_U] = pastU;
  _s[S_PAST_V] = pastV;
  return (cj - pastV) * nu + ci - pastU;
}

/** `drawnCornerOf` for lattice grid patch `i` of `s`, read from the patch's own slots. */
function drawnCornerIn(s: Surface, i: number, ci: number, cj: number, nu: number, side: number): number {
  const qo = i * Q_STRIDE;
  return drawnCornerOf(ci, cj, nu, side, s.q[qo + Q_LATTICE_U]!, s.q[qo + Q_LATTICE_V]!);
}

/** The height at the cell fractions (`S_TU`, `S_TV`) over the drawn cell whose first corner is node `a` (`drawnCornerOf`), `nu` nodes wide: the plane of the triangle the point lies in, into `S_CH`. */
function triangleHeight(f: Float32Array, a: number, nu: number): void {
  const side = _s[S_SPAN]!;
  const fu = (_s[S_PAST_U]! + _s[S_TU]!) / side;
  const fv = (_s[S_PAST_V]! + _s[S_TV]!) / side;
  const far = a + side * nu;
  const h00 = f[a]!;
  const h10 = f[a + side]!;
  const h01 = f[far]!;
  const h11 = f[far + side]!;
  _s[S_CH] = fu + fv <= 1 ? h00 + (h10 - h00) * fu + (h01 - h00) * fv : h11 + (h01 - h11) * (1 - fu) + (h10 - h11) * (1 - fv);
}

/** `triangleHeight`'s partials per node step into `S_PU`, `S_PV`: the slopes of the same triangle's plane. */
function triangleSlopes(f: Float32Array, a: number, nu: number): void {
  const side = _s[S_SPAN]!;
  const lower = (_s[S_PAST_U]! + _s[S_TU]! + _s[S_PAST_V]! + _s[S_TV]!) / side <= 1;
  const far = a + side * nu;
  const h00 = f[a]!;
  const h10 = f[a + side]!;
  const h01 = f[far]!;
  const h11 = f[far + side]!;
  _s[S_PU] = (lower ? h10 - h00 : h11 - h01) / side;
  _s[S_PV] = (lower ? h01 - h00 : h11 - h10) / side;
}

/**
 * Grid patch `i`'s height in its frame in cell (`ci`, `cj`) at the cell fractions (`S_TU`, `S_TV`), `nu` nodes wide, into `S_CH`. On the road
 * (`creased`) the crease: centre height less the (clamped) lateral share of the drop, so the bank's edge stays sharp. Elsewhere bilinear, or
 * on a lattice the triangle of the drawn cell (or of the unit cell, in a fine one) the point lies in. In and out through the scratch, so no boxed double crosses the call where V8
 * leaves it out of line.
 */
function cellHeight(s: Surface, i: number, ci: number, cj: number, nu: number): void {
  const c = cj * nu + ci;
  const lat = s.lat[i]!;
  if (!creased(lat, c, nu)) {
    const side = s.latticeCells[i]![cj * (nu - 1) + ci];
    if (side === 1 || side === 2) triangleHeight(s.nodes[i]!, drawnCornerIn(s, i, ci, cj, nu, side), nu);
    else {
      bil(s.nodes[i]!, c, nu);
      _s[S_CH] = _s[S_BIL];
    }
    return;
  }
  bil(lat, c, nu);
  const k = Math.max(-1, Math.min(1, _s[S_BIL]));
  bil(s.drop[i]!, c, nu);
  const drop = _s[S_BIL];
  bil(s.centre[i]!, c, nu);
  _s[S_CH] = _s[S_BIL] - k * drop;
}

/** `cellHeight`'s partials per cell unit into `S_PU`, `S_PV`, at the same cell and fractions. */
function cellSlopes(s: Surface, i: number, ci: number, cj: number, nu: number): void {
  const c = cj * nu + ci;
  const lat = s.lat[i]!;
  if (!creased(lat, c, nu)) {
    const side = s.latticeCells[i]![cj * (nu - 1) + ci];
    if (side === 1 || side === 2) triangleSlopes(s.nodes[i]!, drawnCornerIn(s, i, ci, cj, nu, side), nu);
    else bilSlopes(s.nodes[i]!, c, nu);
    return;
  }
  bil(lat, c, nu);
  const l = _s[S_BIL];
  const k = Math.max(-1, Math.min(1, l));
  bil(s.drop[i]!, c, nu);
  const drop = _s[S_BIL];
  bilSlopes(lat, c, nu);
  const lu = _s[S_PU];
  const lv = _s[S_PV];
  bilSlopes(s.centre[i]!, c, nu);
  const cu = _s[S_PU];
  const cv = _s[S_PV];
  bilSlopes(s.drop[i]!, c, nu);
  const inside = l > -1 && l < 1;
  _s[S_PU] = cu - k * _s[S_PU] - (inside ? lu * drop : 0);
  _s[S_PV] = cv - k * _s[S_PV] - (inside ? lv * drop : 0);
}

/** The base terrain past a grid: its gaussian hills' height at (x, z), the gradient into `_cg0`/`_cg1` (world plan). */
function hillsAt(h: Float64Array, q: Float64Array): void {
  const x = q[PQ_X]!;
  const z = q[PQ_Z]!;
  let sum = 0;
  let gx = 0;
  let gz = 0;
  for (let k = 0; k < h.length; k += 4) {
    const dx = x - h[k]!;
    const dz = z - h[k + 1]!;
    const r2 = h[k + 3]! * h[k + 3]!;
    const e = h[k + 2]! * Math.exp(-(dx * dx + dz * dz) / r2);
    sum += e;
    gx += (-2 * dx * e) / r2;
    gz += (-2 * dz * e) / r2;
  }
  _s[S_CG0] = gx;
  _s[S_CG1] = gz;
  _s[S_H] = sum;
}

/**
 * Grid patch `i` at (x, z), asked from height `y`: the surface's world height, NaN where it has none. Past `NEED_HEIGHT` sets
 * `_cn` (the nearest node, −1 past the grid), at `NEED_ALL` also `_cg0`/`_cg1` (the surface's partials along the frame's x and z;
 * in world plan past the grid). A patch with per-node factors (`auxs`) lowers by `P_DROP × factor` and leaves the factor in `_caux`
 * (`offer` presets it to 1).
 */
function gridAt(s: Surface, i: number, q: Float64Array, need: number): void {
  const x = q[PQ_X]!;
  const z = q[PQ_Z]!;
  const y = q[PQ_Y]!;
  const P = s.p;
  const o = i * P_STRIDE;
  const dx = x - P[o + P_OX]!;
  const dz = z - P[o + P_OZ]!;
  const rad2 = P[o + P_RAD2]!;
  if (rad2 > 0 && dx * dx + dz * dz > rad2) {
    _s[S_H] = NaN;
    return;
  }
  // The frame's coordinates of the point: its height counts only to a tilted frame (a roof); a plan-aligned one ignores it.
  const dy = y > -1e9 && y < 1e9 ? y - P[o + P_OY]! : 0;
  const lu = P[o + P_AX]! * dx + P[o + P_AX + 1]! * dy + P[o + P_AX + 2]! * dz;
  const lv = P[o + P_CX]! * dx + P[o + P_CX + 1]! * dy + P[o + P_CX + 2]! * dz;
  const step = P[o + P_STEP]!;
  const stepV = P[o + P_STEPV]!;
  const fu = (lu - P[o + P_U0]!) / step;
  const fv = (lv - P[o + P_V0]!) / stepV;
  const qo = i * Q_STRIDE;
  const nu = s.q[qo + Q_NU]!;
  const nv = s.q[qo + Q_NV]!;
  if (fu < 0 || fv < 0 || fu >= nu - 1 || fv >= nv - 1) {
    if (s.q[qo + Q_SURF2]! < 0) {
      _s[S_H] = NaN;
      return;
    }
    _s[S_CN] = -1;
    hillsAt(s.hills[i]!, q);
    _s[S_H] = P[o + P_OY]! + _s[S_H]!;
    return;
  }
  const ci = Math.floor(fu);
  const cj = Math.floor(fv);
  const c = (cj | 0) * nu + (ci | 0);
  const tu = fu - ci;
  const tv = fv - cj;
  const slopes = need === NEED_ALL;
  _s[S_TU] = tu;
  _s[S_TV] = tv;
  cellHeight(s, i, ci | 0, cj | 0, nu);
  let h = _s[S_CH];
  if (slopes) {
    cellSlopes(s, i, ci | 0, cj | 0, nu);
    _s[S_CG0] = _s[S_PU] / step;
    _s[S_CG1] = _s[S_PV] / stepV;
  }
  // Math.round of fv and fu (halves up): the cell's corner plus one where the fraction reaches a half.
  if (need !== NEED_HEIGHT) _s[S_CN] = (cj + (tv >= 0.5 ? 1 : 0)) * nu + ci + (tu >= 0.5 ? 1 : 0);
  const aux = s.auxs[i]!;
  if (aux.length > 0) {
    bil(aux, c, nu);
    _s[S_CAUX] = _s[S_BIL];
  }
  h -= P[o + P_DROP]! * _s[S_CAUX];
  // The surface point's world height: the frame's origin plus its local x, y and z along the axes' y components.
  _s[S_H] = P[o + P_OY]! + P[o + P_AX + 1]! * lu + P[o + P_BX + 1]! * h + P[o + P_CX + 1]! * lv;
}

/** How far (share of its length) a deck segment answers past either end, so consecutive segments meet without a seam. */
const DECK_OVERRUN = 0.02;

/** A bridge deck segment at (x, z): its height, NaN off it. Sets `_cg0`/`_cg1` (the height's world-plan partials) and `_cn` (0 the road, 1 its run). */
function deckAt(s: Surface, i: number, q: Float64Array): void {
  const x = q[PQ_X]!;
  const z = q[PQ_Z]!;
  const P = s.p;
  const o = i * P_STRIDE;
  const ex = P[o + D_EX]!;
  const ez = P[o + D_EZ]!;
  const len2 = P[o + D_LEN2]!;
  const len = P[o + D_LEN]!;
  const x0 = P[o + P_OX]!;
  const z0 = P[o + P_OZ]!;
  const f = ((x - x0) * ex + (z - z0) * ez) / len2;
  if (f < -DECK_OVERRUN || f > 1 + DECK_OVERRUN) {
    _s[S_H] = NaN;
    return;
  }
  const lat = ((x - x0) * ez - (z - z0) * ex) / len;
  const half = P[o + D_HALF]!;
  const run = lat > 0 ? P[o + D_RUNL]! : P[o + D_RUNR]!;
  if (Math.abs(lat) > half + run) {
    _s[S_H] = NaN;
    return;
  }
  const tan = P[o + D_TAN]!;
  const inside = Math.abs(lat) < half;
  _s[S_CG0] = (P[o + D_DY]! * ex) / len2 - (inside ? (tan * ez) / len : 0);
  _s[S_CG1] = (P[o + D_DY]! * ez) / len2 + (inside ? (tan * ex) / len : 0);
  _s[S_CN] = Math.abs(lat) <= half ? 0 : 1;
  _s[S_H] = P[o + P_OY]! + P[o + D_DY]! * f - Math.max(-half, Math.min(half, lat)) * tan;
}

/**
 * Whether `offer` leaves car top `o / P_STRIDE` of `s` (its owner `owner`, −1 for a patch of the world's) out for the asker `skip`: a car's own roof is
 * not under it, nor is the roof of a car whose origin is higher (two cars standing on each other lifted one another 1.5 m a frame). A list built for
 * one asker (`holdNearTops`, `holdTops`, `wheelContact`) leaves these out, so `offer` never sees them.
 */
function leftOut(s: Surface, o: number, owner: number, skip: number): boolean {
  return owner >= 0 && (owner === skip || (skip >= 0 && skip < s.count && s.p[o + P_OY]! > s.p[skip * P_STRIDE + P_OY]!));
}

/** Test patch `i` of `s` for the point, working out what `need` asks; a candidate that reaches and is the highest so far becomes the best. */
function offer(s: Surface, i: number, q: Float64Array, skip: number, need: number): void {
  const P = s.p;
  const o = i * P_STRIDE;
  const x = q[PQ_X]!;
  const z = q[PQ_Z]!;
  if (x < P[o + P_MINX]! || x > P[o + P_MAXX]! || z < P[o + P_MINZ]! || z > P[o + P_MAXZ]!) return;
  const qo = i * Q_STRIDE;
  const owner = s.q[qo + Q_OWNER]!;
  if (leftOut(s, o, owner, skip)) return;
  _s[S_CAUX] = 1;
  const kind = s.q[qo + Q_KIND];
  if (GQ.on) {
    const slot = s === live.tops ? G.offerTop : kind === PRISM ? G.offerPrism : kind === DECK ? G.offerDeck : G.offerGrid;
    GQ.calls[slot] = GQ.calls[slot]! + 1;
  }
  if (kind === DECK) deckAt(s, i, q);
  else if (kind === PRISM) prismAt(s, i, q);
  else gridAt(s, i, q, need);
  const h = _s[S_H]!;
  // NaN (no surface) fails the first test; an unlimited reach under an asker at -Infinity is NaN and passes the second. A car's top counts
  // for a tyre (`wheelContact`) only up to the hub's height (`live.topCap`): one above it is a wall.
  const y = q[PQ_Y]!;
  const reach = kind === PRISM ? _s[S_CREACH]! : P[o + P_REACH]!;
  if (h !== h || h < _s[S_BEST]) return;
  const cap = q[PQ_FLANK] === 1 ? q[PQ_TOP_CAP]! : live.topCap;
  if (h > y + (owner >= 0 && reach > cap ? cap : reach)) {
    if (q[PQ_FLANK] === 1 && owner >= 0) flankSide(s, i, q);
    return;
  }
  _s[S_BEST] = h;
  live.surf = s;
  _s[S_PATCH] = i;
  _s[S_G0] = _s[S_CG0];
  _s[S_G1] = _s[S_CG1];
  _s[S_NODE] = _s[S_CN];
  _s[S_AUX] = _s[S_CAUX];
  _s[S_PFU] = -1;
}

const _flank = new Float64Array(FL_SIZE);

/** A point in a car's side under its top (`Surface.flank`) is that car's face: the side answer if it is the deepest so far, as a prism's is. */
function flankSide(s: Surface, i: number, q: Float64Array): void {
  if (!s.flank(i, q, _flank) || _flank[FL_DEPTH]! <= _s[S_SDEPTH]!) return;
  _s[S_SDEPTH] = _flank[FL_DEPTH]!;
  _s[S_SNX] = _flank[FL_NX]!;
  _s[S_SNY] = _flank[FL_NY]!;
  _s[S_SNZ] = _flank[FL_NZ]!;
  _s[S_SPATCH] = i;
  live.side = s;
}

const _face = new Float64Array(F_SIZE);

/**
 * Prism patch `i` at the point: a floor candidate (`_s[S_H]`, the top's height and its slope) where the point is inside the
 * plan and over the base, for a tyre not deeper under the top than it mounts (`PQ_MOUNT`: its own; a reader that names none gets
 * `P_REACH`, `STEP_MAX`) unless it is rolling into the side it came in by (`F_TIME`), a body point (`PQ_BODY`: a cage vertex, a belly
 * row) no deeper under it than the face it is in is deep, or a point that came in through the top (`exitFace`: it landed; a tyre's
 * reach under the top is then its radius, not unbounded); else the face it entered by as the side answer if that is the deepest so far
 * (`S_SDEPTH`).
 * NaN: no candidate, outside the plan or under the base (a body passes beneath).
 */
function prismAt(s: Surface, i: number, q: Float64Array): void {
  _s[S_H] = NaN;
  _s[S_CN] = -1;
  const P = s.p;
  const o = i * P_STRIDE;
  if (P[o + PR_WALL] === KNOCK) return;
  const x = q[PQ_X]!;
  const z = q[PQ_Z]!;
  const y = q[PQ_Y]!;
  if (y < P[o + PR_BASE]!) return;
  const dx = x - P[o + PR_X]!;
  const dz = z - P[o + PR_Z]!;
  const c = P[o + PR_COS]!;
  const sn = P[o + PR_SIN]!;
  const u = dx * c - dz * sn;
  const w = dx * sn + dz * c;
  const radius = P[o + PR_R]!;
  if (radius > 0 ? u * u + w * w >= radius * radius : Math.abs(u) >= P[o + PR_HX]! || Math.abs(w) >= P[o + PR_HZ]!) return;
  const top = topAt(P, o, u, w);
  _s[S_H] = top;
  _s[S_CG0] = P[o + PR_GU]! * c + P[o + PR_GW]! * sn;
  _s[S_CG1] = -P[o + PR_GU]! * sn + P[o + PR_GW]! * c;
  const tyre = q[PQ_MOUNT]! > 0 && q[PQ_BODY] !== 1;
  const mounts = tyre ? q[PQ_MOUNT]! : P[o + P_REACH]!;
  const body = q[PQ_BODY] === 1;
  const under = top - y;
  _s[S_CREACH] = mounts;
  if (under <= (body || tyre ? 0 : mounts)) return;
  const entered = exitFace(P, o, x, y, z, q[PQ_VX]!, q[PQ_VY]!, q[PQ_VZ]!, _face);
  if (entered === IN_TOP) _s[S_CREACH] = tyre ? mounts / MOUNT : Infinity;
  else if (entered === IN_SIDE) {
    // A face whose top stands over the hub is a wall to a tyre rolling into it: it climbs only what meets its circle under the hub. Its
    // mount over the hub is what a tyre at rest in the face stands on. Mounting it at any speed, a monster sliding sideways into the slab
    // with its outer hubs raised by its roll read the slab's top as floor and drove up onto it.
    if (tyre && under <= mounts && _face[F_TIME] === Infinity) return;
    if (body && under <= mounts && under <= _face[F_DEPTH]!) return;
    _s[S_CREACH] = 0;
    if (_face[F_DEPTH]! > _s[S_SDEPTH]!) {
      _s[S_SDEPTH] = _face[F_DEPTH]!;
      _s[S_SNX] = _face[F_NX]!;
      _s[S_SNZ] = _face[F_NZ]!;
      _s[S_SNY] = 0;
      _s[S_SPATCH] = i;
      live.side = s;
    }
  }
}

/**
 * `offer` and `gridAt` for plain grid patch `i` of `s` (`Surface.plain`), the point's one candidate on `s` and the query's first (`find`
 * on the static surface right after the best is reset, so any height that reaches is the best): the same height to the bit, the point
 * in its grid kept for `plainRest`. With `plainChecks`, off the patch's box or disc no candidate, as `offer` and `gridAt` answer there;
 * false past the grid's nodes (its base terrain's hills), where `offer` answers.
 */
function plainOffer(s: Surface, i: number, q: Float64Array): boolean {
  const P = s.p;
  const o = i * P_STRIDE;
  const qo = i * Q_STRIDE;
  const x = q[PQ_X]!;
  const z = q[PQ_Z]!;
  if (s.plainChecks) {
    if (x < P[o + P_MINX]! || x > P[o + P_MAXX]! || z < P[o + P_MINZ]! || z > P[o + P_MAXZ]!) return true;
    const rad2 = P[o + P_RAD2]!;
    if (rad2 > 0) {
      const dx = x - P[o + P_OX]!;
      const dz = z - P[o + P_OZ]!;
      if (dx * dx + dz * dz > rad2) return true;
    }
  }
  const dx = x - P[o + P_OX]!;
  const dz = z - P[o + P_OZ]!;
  const fu = (dx - P[o + P_U0]!) / P[o + P_STEP]!;
  const fv = (dz - P[o + P_V0]!) / P[o + P_STEPV]!;
  const nu = s.q[qo + Q_NU]!;
  if (fu < 0 || fv < 0 || fu >= nu - 1 || fv >= s.q[qo + Q_NV]! - 1) return false;
  const ci = Math.floor(fu);
  const cj = Math.floor(fv);
  _s[S_TU] = fu - ci;
  _s[S_TV] = fv - cj;
  cellHeight(s, i, ci | 0, cj | 0, nu);
  const h = P[o + P_OY]! + (_s[S_CH] - P[o + P_DROP]!);
  if (h !== h || h > q[PQ_Y]! + P[o + P_REACH]!) return true;
  _s[S_BEST] = h;
  live.surf = s;
  _s[S_PATCH] = i;
  _s[S_PFU] = fu;
  _s[S_PFV] = fv;
  return true;
}

/**
 * A best candidate `plainOffer` found on `w`: its nearest node, factor and partials into the scratch as `offer` sets them at `NEED_ALL`.
 */
function plainRest(w: Surface): void {
  const i = _s[S_PATCH];
  const o = i * P_STRIDE;
  const nu = w.q[i * Q_STRIDE + Q_NU]!;
  const fu = _s[S_PFU];
  const fv = _s[S_PFV];
  const ci = Math.floor(fu);
  const cj = Math.floor(fv);
  const tu = fu - ci;
  const tv = fv - cj;
  _s[S_NODE] = (cj + (tv >= 0.5 ? 1 : 0)) * nu + ci + (tu >= 0.5 ? 1 : 0);
  _s[S_AUX] = 1;
  if (GQ.on) cellCensus(w, i, (cj | 0) * nu + (ci | 0), nu);
  _s[S_TU] = tu;
  _s[S_TV] = tv;
  cellSlopes(w, i, ci | 0, cj | 0, nu);
  _s[S_G0] = _s[S_PU] / w.p[o + P_STEP]!;
  _s[S_G1] = _s[S_PV] / w.p[o + P_STEPV]!;
}

/** What a plain query's cell is, counted while the section clock is on (`--ground`): the share of the queries a baked constant could answer (flat), and the ones on the road's crease. */
function cellCensus(w: Surface, i: number, c: number, nu: number): void {
  const nodes = w.nodes[i]!;
  const slot = creased(w.lat[i]!, c, nu) ? G.cellCreased : nodes[c] === nodes[c + 1] && nodes[c] === nodes[c + nu] && nodes[c] === nodes[c + nu + 1] ? G.cellFlat : G.cellSloped;
  GQ.calls[slot] = GQ.calls[slot]! + 1;
}

/** The plain grid that is the point's one candidate on `s` by index cell (`Surface.plainCells`, past the index `plainOutside`), else −1. */
function plainCell(s: Surface, q: Float64Array): number {
  const ci = Math.floor(q[PQ_X]! / CELL) - s.cx0;
  const cj = Math.floor(q[PQ_Z]! / CELL) - s.cz0;
  return ci < 0 || cj < 0 || ci >= s.cnx || cj >= s.cnz ? s.plainOutside : s.plainCells[cj * s.cnx + ci]!;
}

/** The highest surface at the point over `s`'s patches, into the best-candidate scratch (`need`: what to work out past its height). */
function find(s: Surface, q: Float64Array, skip: number, need: number): void {
  const i = s.plainOne === PLAIN_BY_CELL ? plainCell(s, q) : s.plainOne;
  if (i >= 0 || (i === PLAIN_LISTED && BAKE.on)) {
    const grid = i >= 0 ? i : s.plainOutside;
    if (grid >= 0 && plainOffer(s, grid, q)) {
      if (GQ.on) GQ.calls[G.findPlain] = GQ.calls[G.findPlain]! + 1;
      if (i === PLAIN_LISTED) offerCell(s, q, skip, need);
      return;
    }
  }
  if (GQ.on) GQ.calls[G.findAll] = GQ.calls[G.findAll]! + 1;
  offerAll(s, q, skip, need);
}

/** `offer` over `list[k0..k1)` in order; a patch whose box misses the point is passed over here, as `offer`'s first test would, without the call. */
function offerListed(s: Surface, list: Int32Array, k0: number, k1: number, q: Float64Array, skip: number, need: number): void {
  const P = s.p;
  const x = q[PQ_X]!;
  const z = q[PQ_Z]!;
  for (let k = k0; k < k1; k++) {
    const i = list[k]!;
    const o = i * P_STRIDE;
    if (x < P[o + P_MINX]! || x > P[o + P_MAXX]! || z < P[o + P_MINZ]! || z > P[o + P_MAXZ]!) continue;
    offer(s, i, q, skip, need);
  }
}

/** `find` over every candidate patch. */
function offerAll(s: Surface, q: Float64Array, skip: number, need: number): void {
  if (s.nAlways > 0) {
    if (s.alwaysStale) s.indexAlways();
    if (s.anx === 0) offerListed(s, s.aWide, 0, s.aNWide, q, skip, need);
    else {
      const ci = Math.floor(q[PQ_X]! / CELL) - s.ax0;
      const cj = Math.floor(q[PQ_Z]! / CELL) - s.az0;
      if (ci >= 0 && cj >= 0 && ci < s.anx && cj < s.anz) {
        const c = cj * s.anx + ci;
        offerListed(s, s.aList, s.aStart[c]!, s.aStart[c + 1]!, q, skip, need);
      } else offerListed(s, s.aWide, 0, s.aNWide, q, skip, need);
    }
  }
  offerCell(s, q, skip, need);
}

/** `offerAll`'s second half: the patches listed in the index cell of the point, in list order. */
function offerCell(s: Surface, q: Float64Array, skip: number, need: number): void {
  if (s.cellList.length === 0) return;
  const ci = Math.floor(q[PQ_X]! / CELL) - s.cx0;
  const cj = Math.floor(q[PQ_Z]! / CELL) - s.cz0;
  if (ci < 0 || cj < 0 || ci >= s.cnx || cj >= s.cnz) return;
  const c = cj * s.cnx + ci;
  offerListed(s, s.cellList, s.cellStart[c]!, s.cellStart[c + 1]!, q, skip, need);
}

/** `out`'s height and normal (`C_H`, `C_NX`..`C_NZ`) at the best candidate: height `-Infinity` and straight up where there is none. */
function normalOf(out: Float64Array): void {
  const w = live.surf;
  if (w === null) {
    out[C_H] = NONE;
    out[C_NX] = 0;
    out[C_NY] = 1;
    out[C_NZ] = 0;
    return;
  }
  if (_s[S_PFU] >= 0) plainRest(w);
  const P = w.p;
  const o = _s[S_PATCH] * P_STRIDE;
  out[C_H] = _s[S_BEST];
  if (w.q[_s[S_PATCH] * Q_STRIDE + Q_KIND] === DECK || _s[S_NODE] < 0) {
    // Partials in world plan.
    const len = hypot3(_s[S_G0], 1, _s[S_G1]);
    out[C_NX] = -_s[S_G0] / len;
    out[C_NY] = 1 / len;
    out[C_NZ] = -_s[S_G1] / len;
  } else {
    // Partials along the frame's x and z: the normal is (−gx, 1, −gz) in the frame, turned into world.
    const nx = -_s[S_G0] * P[o + P_AX]! + P[o + P_BX]! - _s[S_G1] * P[o + P_CX]!;
    const ny = -_s[S_G0] * P[o + P_AX + 1]! + P[o + P_BX + 1]! - _s[S_G1] * P[o + P_CX + 1]!;
    const nz = -_s[S_G0] * P[o + P_AX + 2]! + P[o + P_BX + 2]! - _s[S_G1] * P[o + P_CX + 2]!;
    const len = hypot3(nx, ny, nz);
    out[C_NX] = nx / len;
    out[C_NY] = ny / len;
    out[C_NZ] = nz / len;
  }
}

/**
 * `out` = [height, nx, ny, nz, grip, surface index, owner (−1 the world's, else a car's slot), patch, aux] of the best candidate
 * (aux: the patch's per-node factor there, 1 without one); height `-Infinity` and grip 0 where there is none.
 */
function report(out: Float64Array): void {
  out[C_DEPTH] = 0;
  normalOf(out);
  const w = live.surf;
  if (w === null) {
    out[C_GRIP] = 0;
    out[C_SURF] = ASPHALT;
    out[C_OWNER] = -1;
    out[C_ARG] = -1;
    out[C_AUX] = 1;
    return;
  }
  const qo = _s[S_PATCH] * Q_STRIDE;
  const surf = bestSurf(w, qo, w.q[qo + Q_KIND] === DECK);
  out[C_SURF] = surf;
  const isDry = w.roofed.length > 0 && w.q[qo + Q_SURF]! < 0 && _s[S_NODE]! >= 0 && w.roofed[_s[S_NODE]!] === 1;
  out[C_GRIP] = w.p[_s[S_PATCH] * P_STRIDE + P_GRIP]! * (isDry ? DRY_GRIPS : w.grips)[surf]!;
  out[C_OWNER] = w.q[qo + Q_OWNER]!;
  out[C_ARG] = _s[S_PATCH];
  out[C_AUX] = _s[S_AUX];
}

/** The surface index of the best candidate, a patch of `w` (`qo`: its `q` offset; `deck`: a deck segment). */
function bestSurf(w: Surface, qo: number, deck: boolean): number {
  const surf = w.q[qo + Q_SURF]!;
  if (deck) return _s[S_NODE] !== 0 ? w.q[qo + Q_SURF2]! : surf;
  if (surf < 0) return _s[S_NODE] >= 0 ? w.surfs[_s[S_PATCH]]![_s[S_NODE]]! : w.q[qo + Q_SURF2]!;
  return _s[S_NODE] < 0 ? w.q[qo + Q_SURF2]! : surf;
}

/** The asked point of a query, in the typed array a caller passes: world x, z and the asking height y (no boxed doubles cross the call). */
export const PQ_X = 0;
export const PQ_Z = 1;
export const PQ_Y = 2;
export const PQ_SIZE = 10;
/** The point's own velocity (m/s): the face it came in through is the one this opposes (`exitFace`); 0 for a point at rest or one that never asks a wall. */
export const PQ_VX = 3;
export const PQ_VZ = 4;
export const PQ_VY = 5;
/** 1 for a point of a body's own shape (a cage vertex, a belly row): a prism's side it is in answers the face, however shallow; 0 (a tyre) mounts a step within its `PQ_MOUNT` under the top. */
export const PQ_BODY = 6;
/** A tyre's own mount (m): `MOUNT` of its drawn radius, the step it climbs by grip. 0 (a body point, a reader that names no tyre): the prism's `P_REACH`. */
export const PQ_MOUNT = 7;
/** 1 for a point of a loose part: a car's side it is in answers its face (`Surface.flank`), as a prism's does; 0 for every other asker. */
export const PQ_FLANK = 8;
/** With `PQ_FLANK`: the most (m) a car's top may stand over the point and hold it (`Infinity`: the top's own reach); one deeper is in that car's side. */
export const PQ_TOP_CAP = 9;

/**
 * The surface at plan (x, z) of the query point `q` (`PQ_X`, `PQ_Z`, `PQ_Y`) under a body asking from height y (`Infinity`: the
 * top surface): the highest one of the scene's static surface, its solids and the armed car tops that is at most its patch's reach
 * above y, into `out` (see `report`). `skip` is the slot the body is itself (its own roof is not under it, nor is a roof of a car
 * higher than it), −1 none. A point inside a prism deeper than its top's reach is answered that prism's face it came in by
 * (`C_H` −Infinity, `C_NY` 0, `C_DEPTH` the way back out): a side is a wall, a top a floor, by the one rule.
 *
 * With `travel2` (the square of the distance, m, the point moves in the slice; −1: it needs no normal) a caller that only wants to know
 * whether the point touches is answered less: a point more than `gap` above a plain static cell that it cannot reach along the cell's
 * normal in its travel (`farOnPlain`) gets `C_H`, `C_OWNER` and `C_ARG` alone, and the call returns true. Every other point gets the whole answer.
 */
export function pointContact(q: Float64Array, skip: number, out: Float64Array, travel2 = NaN, gap = 0): boolean {
  if (GQ.on) return pointOn(POINT_ALL, q, skip, out, travel2, gap);
  seekAll(q, skip);
  return finish(q, out, travel2, gap);
}

/**
 * `pointContact` over the static surface and the solids alone, no car top: what a tyre's side meets (`readTyreSides`). A top answers no
 * side, and asking the tops would list the near ones (`CarSurfaces.near`) again for every tyre point.
 */
export function pointContactSolids(q: Float64Array, skip: number, out: Float64Array): void {
  seek(q, skip, null, NO_TOPS, 0);
  answer(q, out);
}

/** `pointContact` over the car tops `holdTops` readied last, not those near the point: a body asks the tops once for all its points. */
export function pointContactHeld(q: Float64Array, skip: number, out: Float64Array, travel2 = NaN, gap = 0): boolean {
  if (GQ.on) return pointOn(POINT_HELD, q, skip, out, travel2, gap);
  seek(q, skip, live.tops, held.list, held.count);
  return finish(q, out, travel2, gap);
}

/** The car tops `holdNearTops` readied: `near`'s list for its body, cut to those over its square (`list`: `topsTopNear`'s), and of those the ones `offer` asks for the body's slot (`ask`: `pointContactNear`'s). */
const nearTops = { list: new Int32Array(0), count: 0, ask: new Int32Array(0), askCount: 0 };

/**
 * Ready the car tops for body `skip` at plan (`x`, `z`): the list `near` gives a query there (`CarSurfaces.near`: the roofs within reach
 * of the car, for every point within reach of it), cut to the tops whose plan box meets the square of half side `r` about (`x`, `z`).
 * A top off a query's point (`offer`) or box (`patchTop`) is asked nothing, so for a point of that list whose box lies in the square,
 * `pointContactNear` and `topsTopNear` answer as `pointContact` and `topsTop` do. Returns how many tops are held.
 */
export function holdNearTops(skip: number, x: number, z: number, r: number): number {
  const t = live.tops;
  nearTops.count = 0;
  nearTops.askCount = 0;
  if (t === null) return 0;
  t.near(skip, x, z);
  if (nearTops.list.length < t.nAlways) {
    nearTops.list = new Int32Array(t.always.length);
    nearTops.ask = new Int32Array(t.always.length);
  }
  const P = t.p;
  for (let k = 0; k < t.nAlways; k++) {
    const i = t.always[k]!;
    const o = i * P_STRIDE;
    if (x + r < P[o + P_MINX]! || x - r > P[o + P_MAXX]! || z + r < P[o + P_MINZ]! || z - r > P[o + P_MAXZ]!) continue;
    nearTops.list[nearTops.count++] = i;
    if (!leftOut(t, o, t.q[i * Q_STRIDE + Q_OWNER]!, skip)) nearTops.ask[nearTops.askCount++] = i;
  }
  return nearTops.count;
}

/** `pointContact` over the tops `holdNearTops` readied. */
export function pointContactNear(q: Float64Array, skip: number, out: Float64Array, travel2 = NaN, gap = 0): boolean {
  if (GQ.on) return pointOn(POINT_NEAR, q, skip, out, travel2, gap);
  seek(q, skip, live.tops, nearTops.ask, nearTops.askCount);
  return finish(q, out, travel2, gap);
}

/** `topsTop` over the tops `holdNearTops` readied. */
export function topsTopNear(skip: number, xMin: number, xMax: number, zMin: number, zMax: number): number {
  PLAN_BOX[BOX_X0] = xMin;
  PLAN_BOX[BOX_X1] = xMax;
  PLAN_BOX[BOX_Z0] = zMin;
  PLAN_BOX[BOX_Z1] = zMax;
  topsTopNearBox(skip);
  return PLAN_BOX[BOX_TOP]!;
}

function topsTopNearBox(skip: number): void {
  const xMin = PLAN_BOX[BOX_X0]!;
  const xMax = PLAN_BOX[BOX_X1]!;
  const zMin = PLAN_BOX[BOX_Z0]!;
  const zMax = PLAN_BOX[BOX_Z1]!;
  if (GQ.on) GQ.calls[G.topsTopNear] = GQ.calls[G.topsTopNear]! + 1;
  const tops = live.tops;
  let top = -Infinity;
  if (tops !== null) for (let k = 0; k < nearTops.count; k++) top = Math.max(top, patchTop(tops, nearTops.list[k]!, xMin, xMax, zMin, zMax, skip));
  PLAN_BOX[BOX_TOP] = top;
}

/** What `topsTopLive` asks of the world's cars: whether one is a wreck (its masses run). */
interface WreckCar {
  readonly deform: { readonly massActive: boolean };
}

/**
 * `topsTop` (`near` false: the tops near body `skip`) or `topsTopNear` (`near` true: the tops `holdNearTops` readied) over the car tops of cars that are not wrecks (`cars[owner].deform.massActive`):
 * a wreck asking never takes a contact row from a wreck's top (`readPoints` drops that answer), so for the "is this point clear" test only the other tops can reach it.
 */
export function topsTopLive(skip: number, cars: readonly WreckCar[], near: boolean, xMin: number, xMax: number, zMin: number, zMax: number): number {
  if (GQ.on) GQ.calls[near ? G.topsTopNear : G.topsTop] = GQ.calls[near ? G.topsTopNear : G.topsTop]! + 1;
  const tops = live.tops;
  if (tops === null) return -Infinity;
  let top = -Infinity;
  if (near) {
    for (let k = 0; k < nearTops.count; k++) {
      const i = nearTops.list[k]!;
      const owner = tops.q[i * Q_STRIDE + Q_OWNER]!;
      if (owner >= 0 && cars[owner]!.deform.massActive) continue;
      top = Math.max(top, patchTop(tops, i, xMin, xMax, zMin, zMax, skip));
    }
    return top;
  }
  tops.near(skip, (xMin + xMax) / 2, (zMin + zMax) / 2);
  for (let k = 0; k < tops.nAlways; k++) {
    const i = tops.always[k]!;
    const owner = tops.q[i * Q_STRIDE + Q_OWNER]!;
    if (owner >= 0 && cars[owner]!.deform.massActive) continue;
    top = Math.max(top, patchTop(tops, i, xMin, xMax, zMin, zMax, skip));
  }
  return top;
}

/** `out` from what `seek` found for the point `q`. */
function answer(q: Float64Array, out: Float64Array): void {
  report(out);
  const depth = _s[S_SDEPTH]!;
  if (depth <= 0) {
    out[C_DEPTH] = out[C_H] === NONE ? 0 : (out[C_H]! - q[PQ_Y]!) * out[C_NY]!;
    return;
  }
  const side = live.side!;
  const qo = _s[S_SPATCH]! * Q_STRIDE;
  out[C_H] = NONE;
  out[C_NX] = _s[S_SNX]!;
  out[C_NY] = _s[S_SNY]!;
  out[C_NZ] = _s[S_SNZ]!;
  out[C_DEPTH] = depth;
  out[C_SURF] = side.q[qo + Q_SURF]!;
  out[C_GRIP] = side.p[_s[S_SPATCH]! * P_STRIDE + P_GRIP]! * DRY_GRIPS[out[C_SURF]!]!;
  // A prism's patch has no owner (-1); a car's flank names its car.
  out[C_OWNER] = side.q[qo + Q_OWNER]!;
  out[C_ARG] = _s[S_SPATCH]!;
  out[C_AUX] = 1;
}

/** Whether the last point query's answer `out` is a side of one of `s`'s own patches. `C_ARG` numbers the patch in the surface that answered, and the static ground, the armed solids and the car tops all answer one query. */
export function sideOf(s: Surface, out: Float64Array): boolean {
  return out[C_H] === NONE && live.side === s;
}

/** The plan velocity (m/s: x into `v[0]`, z into `v[1]`) of the patch that gave the last point query's answer `out`: a moving prism's (`movePrism`: a press plate, the slab), else 0. A car's top or flank moves with its car, which `C_OWNER` names. */
export function answerPlanVelocity(out: Float64Array, v: Float64Array): void {
  const side = out[C_H] === NONE;
  const s = side ? live.side : live.surf;
  const i = side ? _s[S_SPATCH]! : _s[S_PATCH]!;
  const prism = s !== null && s.q[i * Q_STRIDE + Q_KIND] === PRISM;
  v[0] = prism ? s.p[i * P_STRIDE + PR_VX]! : 0;
  v[1] = prism ? s.p[i * P_STRIDE + PR_VZ]! : 0;
}

/** The point queries' kinds, by the car tops each asks (`seekPoint`), and `GQ.verify`'s slot of the wheel's contact after them. */
const POINT_ALL = 0;
const POINT_HELD = 1;
const POINT_NEAR = 2;
const WHEEL_KIND = 3;
const POINT_SLOTS = [G.pointContact, G.pointContactHeld, G.pointContactNear] as const;

/** `seek` for a kind of point query. */
function seekPoint(kind: number, q: Float64Array, skip: number): void {
  if (kind === POINT_ALL) seekAll(q, skip);
  else if (kind === POINT_HELD) seek(q, skip, live.tops, held.list, held.count);
  else seek(q, skip, live.tops, nearTops.ask, nearTops.askCount);
}

/** What a point query does with what its `seek` found: the far answer (`farOnPlain`) where the caller allows it and the bake is on, else the whole one. Returns whether the answer is the far one. */
function finish(q: Float64Array, out: Float64Array, travel2: number, gap: number): boolean {
  if (BAKE.on && travel2 === travel2 && farOnPlain(q, out, travel2, gap)) return true;
  answer(q, out);
  return false;
}

/**
 * Whether the point `seek` found over a plain static cell (`plainOffer`: `S_PFU` set, no prism side, the cell's patch the best) lies more than `gap` above it and cannot
 * reach it along its normal in its travel: then a caller that only closes on a surface (`readPoints`' `nearing`: the point's velocity along the normal, times the slice,
 * against its height over the surface along that normal) learns nothing from the normal, and `out` gets only what its other readers take of a far point: `C_H`, `C_OWNER`,
 * `C_ARG`. The travel is the point's speed times the slice, which no velocity along a unit normal beats, and the normal's y is at least the cell's baked bound
 * (`cellNyOf`), so a travel under the height times that bound (with `NY_MARGIN` against the roundings) is under the height along the normal. A negative `travel2` asks no normal at all.
 */
function farOnPlain(q: Float64Array, out: Float64Array, travel2: number, gap: number): boolean {
  const w = live.surf;
  if (w === null || _s[S_PFU]! < 0 || _s[S_SDEPTH]! > 0) return false;
  const pen = _s[S_BEST]! - q[PQ_Y]!;
  if (!(pen < -gap)) return false;
  const patch = _s[S_PATCH]!;
  if (travel2 >= 0) {
    const bound = w.cellNy[patch]!;
    if (bound.length === 0) return false;
    const ny = bound[Math.floor(_s[S_PFV]!) * (w.q[patch * Q_STRIDE + Q_NU]! - 1) + Math.floor(_s[S_PFU]!)]! / NY_UNIT;
    if (!(travel2 * (1 + NY_MARGIN) < pen * pen * ny * ny)) return false;
  }
  out[C_H] = _s[S_BEST]!;
  out[C_OWNER] = -1;
  out[C_ARG] = patch;
  return true;
}

/** The reference answer of a checked point query (`GQ.check`): the layered path the bake replaces, bit for bit. */
const _live = new Float64Array(HIT_SIZE);

/**
 * A point query with the ground clock on (`--ground`): counted and timed and, with `GQ.check` (`--verify`), answered a second time by the layered path with the bake off and the two
 * compared: every entry the caller can read (all of them for a whole answer; `C_H`, `C_OWNER` and `C_ARG`, and the far answer's own proof, for a far one) must be the same bits.
 */
function pointOn(kind: number, q: Float64Array, skip: number, out: Float64Array, travel2: number, gap: number): boolean {
  const t = gqEnter(POINT_SLOTS[kind]!);
  if (GQ.check) {
    const baked = BAKE.on;
    BAKE.on = false;
    seekPoint(kind, q, skip);
    answer(q, _live);
    BAKE.on = baked;
  }
  seekPoint(kind, q, skip);
  const far = finish(q, out, travel2, gap);
  if (GQ.check) checkPoint(kind, q, out, far, travel2);
  gqLeave(POINT_SLOTS[kind]!, t);
  return far;
}

/** `pointOn`'s comparison of `out` with the reference `_live`, counted in `GQ.verify`. */
function checkPoint(kind: number, q: Float64Array, out: Float64Array, far: boolean, travel2: number): void {
  const v = GQ.verify;
  v.compared[kind] = v.compared[kind]! + 1;
  let bad = -1;
  if (far) {
    v.far++;
    for (const k of [C_H, C_OWNER, C_ARG]) if (!Object.is(out[k], _live[k])) bad = k;
    // The proof of the far answer on the reference's own normal: the travel (a speed times the slice) bounds the closing along it, and the height along it is more.
    if (travel2 >= 0 && !(Math.sqrt(travel2) < -(_live[C_H]! - q[PQ_Y]!) * _live[C_NY]!)) bad = C_NY;
  } else {
    for (let k = 0; k < HIT_SIZE; k++) if ((k <= C_AUX || k === C_DEPTH) && !Object.is(out[k], _live[k])) bad = k;
  }
  if (bad < 0) return;
  v.mismatches[kind] = v.mismatches[kind]! + 1;
  if (v.first === "") v.first = `point kind ${kind} entry ${bad} far ${far}: baked ${out[bad]} live ${_live[bad]} at ${q[PQ_X]}, ${q[PQ_Z]}, ${q[PQ_Y]}`;
}

/** What `stirNear` asks of a car: whether it moves (speed or spin at or above rest). */
type StirCar = { readonly moving: boolean };

/**
 * Whether anything that moves or changes has its box over the square of half side `r` about plan (`x`, `z`): a static's or a solid's patch rewritten
 * since the last step's end (a press plate, a ramp slid into place, a prism put out) or a car's top but the asker `skip`'s own. A body at rest there is
 * answered what it was the step before when this is false: the queries read nothing else. With `cars` (the world's, a top's owner being its slot) a
 * top whose car does not move (asleep, or resting under rest speed) is not a change either: neighbours settling together all fall asleep.
 */
export function stirNear(x: number, z: number, r: number, skip: number, cars: readonly StirCar[] | null = null): boolean {
  return stirIn(live.statics, x, z, r, -2, null) || stirIn(live.solids, x, z, r, -2, null) || stirIn(live.tops, x, z, r, skip, cars);
}

/** `stirNear` over `s`: every patch but `skip`'s own when `skip` is a slot (-1 or more), else only those changed since the last step's end (`Surface.dyn`). */
function stirIn(s: Surface | null, x: number, z: number, r: number, skip: number, cars: readonly StirCar[] | null): boolean {
  if (s === null) return false;
  const P = s.p;
  const all = skip >= -1;
  const n = all ? s.count : s.nDyn;
  for (let k = 0; k < n; k++) {
    const i = all ? k : s.dyn[k]!;
    const owner = s.q[i * Q_STRIDE + Q_OWNER]!;
    if (skip >= 0 && owner === skip) continue;
    const o = i * P_STRIDE;
    if (x + r < P[o + P_MINX]! || x - r > P[o + P_MAXX]! || z + r < P[o + P_MINZ]! || z - r > P[o + P_MAXZ]!) continue;
    if (cars === null || owner < 0 || cars[owner]!.moving) return true;
  }
  return false;
}

/** No car tops to ask. */
const NO_TOPS = new Int32Array(0);

/**
 * `pointContact` up to its report, over the static surface and patches `list[0..count)` of the car tops `tops` (`null`: none):
 * the best candidate into the scratch (`report` reads it); a footprint or edge sample needs its whole contact only when it is the highest yet.
 */
function seek(q: Float64Array, skip: number, tops: Surface | null, list: Int32Array, count: number): void {
  _s[S_BEST] = NONE;
  _s[S_SDEPTH] = 0;
  live.surf = null;
  live.side = null;
  if (GQ.on) {
    GQ.calls[G.seek] = GQ.calls[G.seek]! + 1;
    if (tops !== null && count > 0) GQ.calls[G.seekTops] = GQ.calls[G.seekTops]! + 1;
  }
  if (live.statics !== null) find(live.statics, q, skip, NEED_ALL);
  if (GQ.on && GQ.cells.inFree) sharedCells(live.statics);
  if (live.solids !== null && !live.noSolids) find(live.solids, q, skip, NEED_ALL);
  if (tops !== null) offerListed(tops, list, 0, count, q, skip, NEED_ALL);
}

/** The cell-sharing census (`--ground`, `GQ.cells`): the plain cell `find` left its best in (`S_PFU`/`S_PFV`) and whether an earlier seek of this car-slice already read it. */
function sharedCells(s: Surface | null): void {
  const c = GQ.cells;
  c.seeks++;
  if (s === null || _s[S_PFU]! < 0) return;
  const i = _s[S_PATCH]!;
  const nu = s.q[i * Q_STRIDE + Q_NU]!;
  const cell = Math.floor(_s[S_PFV]!) * nu + Math.floor(_s[S_PFU]!);
  const key = i * 4194304 + cell;
  const road = creased(s.lat[i]!, cell, nu);
  c.plain++;
  if (road) c.creased++;
  if (c.seen.get(key) === c.epoch) {
    c.shared++;
    if (road) c.creasedShared++;
    return;
  }
  c.seen.set(key, c.epoch);
  c.distinct++;
}

/** `seek` over every top near the asker `skip`. */
function seekAll(q: Float64Array, skip: number): void {
  const t = live.tops;
  if (t !== null) t.near(skip, q[PQ_X]!, q[PQ_Z]!);
  seek(q, skip, t, t?.always ?? NO_TOPS, t?.nAlways ?? 0);
}

/** The roofs `holdTops` readied that `offer` asks for the body's slot (`leftOut` ones cut), for `pointContactHeld`. */
const held = { list: NO_TOPS, count: 0 };

/**
 * Ready the car tops for a body at plan (`x`, `z`) whose points are all within `r` (m) of it, asked by slot `skip`: `pointContactHeld` then asks them only.
 * Returns how many tops are near (`CarSurfaces.near`), those `offer` leaves out for `skip` included.
 */
export function holdTops(skip: number, x: number, z: number, r: number): number {
  const t = live.tops;
  held.count = 0;
  if (t === null) return 0;
  t.near(skip, x, z, r);
  if (held.list.length < t.nAlways) held.list = new Int32Array(t.always.length);
  for (let k = 0; k < t.nAlways; k++) {
    const i = t.always[k]!;
    if (!leftOut(t, i * P_STRIDE, t.q[i * Q_STRIDE + Q_OWNER]!, skip)) held.list[held.count++] = i;
  }
  return t.nAlways;
}

/**
 * Whether a body whose points all lie within plan radius `r` (m) of (`x`, `z`) and at or above world height `y` meets nothing: no static, no
 * solid and no car top but `skip`'s own stands over that square at `y` or higher (`staticTop`, the raster; the tops: none near at all).
 */
export function clearOf(skip: number, x: number, z: number, r: number, y: number): boolean {
  if (GQ.on) GQ.calls[G.clearOf] = GQ.calls[G.clearOf]! + 1;
  const s = live.statics;
  const o = live.solids;
  return (s === null || staticTop(s, x - r, x + r, z - r, z + r) < y) && (o === null || staticTop(o, x - r, x + r, z - r, z + r) < y) && topsTop(skip, x - r, x + r, z - r, z + r) === -Infinity;
}

/** `staticTop` over the armed solids alone (-Infinity: none armed); `cellsOnly` as `staticTop`'s (a bound that never falls as the box grows). */
export function solidTop(xMin: number, xMax: number, zMin: number, zMax: number, cellsOnly = false): number {
  if (GQ.on) GQ.calls[G.solidTop] = GQ.calls[G.solidTop]! + 1;
  return live.solids === null ? -Infinity : staticTop(live.solids, xMin, xMax, zMin, zMax, cellsOnly);
}

/** `patchOf` the contact `seek` found would report. */
function seekPatch(): number {
  const w = live.surf;
  return w === null ? -1 * 1e6 + -1 : w.q[_s[S_PATCH] * Q_STRIDE + Q_OWNER]! * 1e6 + _s[S_PATCH];
}

/** `pointContact` over one surface alone: no other static and no car tops (a `Ground`'s own point queries). */
export function contactIn(s: Surface, q: Float64Array, out: Float64Array): void {
  const t = GQ.on ? gqEnter(G.contactIn) : -1;
  look(s, q, NEED_ALL);
  report(out);
  if (t >= 0) gqLeave(G.contactIn, t);
}

/** `contactIn`'s height alone (`C_H`), its normal, grip and owner never worked out. */
export function heightIn(s: Surface, q: Float64Array): number {
  const t = GQ.on ? gqEnter(G.heightIn) : -1;
  const h = look(s, q, NEED_HEIGHT);
  if (t >= 0) gqLeave(G.heightIn, t);
  return h;
}

/** `heightIn` written over `q[PQ_Y]`, not returned: a caller it is not inlined into boxes no double. */
export function heightInto(s: Surface, q: Float64Array): void {
  const t = GQ.on ? gqEnter(G.heightIn) : -1;
  q[PQ_Y] = look(s, q, NEED_HEIGHT);
  if (t >= 0) gqLeave(G.heightIn, t);
}

/** The best candidate over `s` alone into the scratch, working out what `need` asks past its height; returns that height. */
function look(s: Surface, q: Float64Array, need: number): number {
  _s[S_BEST] = NONE;
  _s[S_SDEPTH] = 0;
  live.surf = null;
  if (!s.sealed) s.seal();
  find(s, q, -1, need);
  return _s[S_BEST];
}

// The tyre's footprint (wheel frame: axle x, then the rolling plane's y and z; at wheel scale 1): the drawn tyre's five tread rings
// (`TYRE_PROFILE`, car-materials.ts: the crown, its two edges and both shoulders), each over its lower half in `STEPS` arcs a side. A
// tyre rolling off a face's edge rests on the edge with whichever ring and arc still reach it, up to its hub's height, so its hub comes
// down that arc as the drawn tyre does. The whole tyre turns with the body, so a rolled or pitched car's tread meets the ground where
// the drawn tyre does. Where no patch ends within the tyre's reach and the one under it turns too little there for an arc to rise over
// its ring bottom (`edgeIn`) the rings' bottoms, turned to face the surface, are the whole footprint (`BASE`).
const RINGS: readonly (readonly [number, number])[] = [
  [0, PLATFORM_TYRE.r],
  [0.082, 0.314],
  [-0.082, 0.314],
  [0.104, 0.298],
  [-0.104, 0.298],
];
const STEPS = 12;
const FOOT = RINGS.length * (2 * STEPS + 1);
/** The step (m) a tyre whose tread is the platform tyre's at `scale` mounts by grip: `MOUNT` of its drawn radius. */
export function treadMount(scale: number): number {
  return MOUNT * RINGS[0]![1] * scale;
}
/**
 * The footprint's first points, every ring's bottom, hold the tread's lowest point over one plane at any tilt: tilted φ across the axle
 * (up to π/2, a rolled car's tyre on its sidewall) the tread's lowest point is the bottom of the ring with the greatest
 * |x| sin φ + r cos φ, and an outer ring takes over from the one inside it at tan φ = Δr / Δ|x|: the crown leads to 4.2°, the edges
 * to 36.0°, the shoulders past that, so none of the five is spare. The crown's alone sank the drawn tyre's edge 2.2 cm on the stunt
 * course's 17° bank; without the shoulders a corkscrew roll at 27 m/s came down on its wheels instead of its roof.
 */
const BASE = RINGS.length;
const FX = new Float64Array(FOOT);
const FY = new Float64Array(FOOT);
const FZ = new Float64Array(FOOT);
/** Arcs per ring, and the footprint index of ring s's arc k at `s * ARCS + k + STEPS`. */
const ARCS = 2 * STEPS + 1;
const KOF = new Int16Array(FOOT);
/** Footprint point `at` as ring `ring`'s arc `k`; returns the next point's index. */
function arc(at: number, ring: number, k: number): number {
  const a = (k / STEPS) * (Math.PI / 2);
  FX[at] = RINGS[ring]![0];
  FY[at] = -RINGS[ring]![1] * detCos(a);
  FZ[at] = RINGS[ring]![1] * detSin(a);
  KOF[ring * ARCS + k + STEPS] = at;
  return at + 1;
}
{
  let at = 0;
  for (let s = 0; s < RINGS.length; s++) at = arc(at, s, 0);
  for (let k = -STEPS; k <= STEPS; k++) {
    for (let s = 0; s < RINGS.length; s++) if (k !== 0) at = arc(at, s, k);
  }
}
/** How far (m at wheel scale 1, plan) a footprint point reaches from its hub, with a margin for the body's tilt. */
const FOOT_REACH = 0.4;

/**
 * Whether patch `i` of `s` ends within the tyre's reach (`FOOT_REACH` at the `_foot` scale, m plan) of the query point `q` (`skip`: the
 * asking car's slot, as `offer`), or turns there enough for an arc to rise over its ring bottom (`cellBend`; a grid whose heights change always does).
 */
function endsNear(s: Surface, i: number, q: Float64Array, skip: number): boolean {
  const x = q[PQ_X]!;
  const z = q[PQ_Z]!;
  const y = q[PQ_Y]!;
  const r = FOOT_REACH * _foot[FOOT_SCALE]!;
  const P = s.p;
  const o = i * P_STRIDE;
  if (x < P[o + P_MINX]! - r || x > P[o + P_MAXX]! + r || z < P[o + P_MINZ]! - r || z > P[o + P_MAXZ]! + r) return false;
  const qo = i * Q_STRIDE;
  const owner = s.q[qo + Q_OWNER]!;
  // A car's top ends inside its grid (the plate is NaN past the body's plan).
  if (owner >= 0) return owner !== skip;
  if (s.q[qo + Q_KIND] === PRISM) return P[o + PR_WALL] !== KNOCK;
  const dx = x - P[o + P_OX]!;
  const dz = z - P[o + P_OZ]!;
  if (s.q[qo + Q_KIND] === DECK) {
    const len = P[o + D_LEN]!;
    const along = (dx * P[o + D_EX]! + dz * P[o + D_EZ]!) / len;
    const lat = (dx * P[o + D_EZ]! - dz * P[o + D_EX]!) / len;
    const side = P[o + D_HALF]! + (lat > 0 ? P[o + D_RUNL]! : P[o + D_RUNR]!);
    return along < r || along > len - r || Math.abs(Math.abs(lat) - side) < r;
  }
  const rad2 = P[o + P_RAD2]!;
  if (rad2 > 0) return Math.abs(Math.sqrt(dx * dx + dz * dz) - Math.sqrt(rad2)) < r;
  const dy = y > -1e9 && y < 1e9 ? y - P[o + P_OY]! : 0;
  const lu = P[o + P_AX]! * dx + P[o + P_AX + 1]! * dy + P[o + P_AX + 2]! * dz;
  const lv = P[o + P_CX]! * dx + P[o + P_CX + 1]! * dy + P[o + P_CX + 2]! * dz;
  const u0 = P[o + P_U0]!;
  const v0 = P[o + P_V0]!;
  const u1 = u0 + (s.q[qo + Q_NU]! - 1) * P[o + P_STEP]!;
  const v1 = v0 + (s.q[qo + Q_NV]! - 1) * P[o + P_STEPV]!;
  if (lu < u0 - r || lu > u1 + r || lv < v0 - r || lv > v1 + r) return false;
  if (lu < u0 + r || lu > u1 - r || lv < v0 + r || lv > v1 - r) return true;
  // Where the slope turns g under the tread, an arc of radius R rises over its ring bottom by up to g²·R/2: the whole footprint asks, as on a car's top.
  const bend = s.cellBend[i]!;
  if (bend.length === 0) return true;
  const step = P[o + P_STEP]!;
  const stepV = P[o + P_STEPV]!;
  const cu = s.q[qo + Q_NU]! - 1;
  const lim = (2 * TREAD_MISS) / (PLATFORM_TYRE.r * _foot[FOOT_SCALE]!);
  // Within one cell's step of the hub its cell's neighbourhood holds the whole reach; a wider tyre asks every cell under it.
  if (r <= step && r <= stepV) return !(bend[Math.floor((lv - v0) / stepV) * cu + Math.floor((lu - u0) / step)]! <= lim);
  const i0 = Math.floor((lu - r - u0) / step);
  const i1 = Math.min(cu - 1, Math.floor((lu + r - u0) / step));
  const j0 = Math.floor((lv - r - v0) / stepV);
  const j1 = Math.min(s.q[qo + Q_NV]! - 2, Math.floor((lv + r - v0) / stepV));
  for (let j = j0; j <= j1; j++) for (let k = j * cu + i0; k <= j * cu + i1; k++) if (!(bend[k]! <= lim)) return true;
  return false;
}

/** Whether any patch of `s` ends within the tyre's reach of the query point `q` (`endsNear`): every cell the reach spans, and the patches every query tests. */
function edgeIn(s: Surface, q: Float64Array, skip: number): boolean {
  for (let k = 0; k < s.nAlways; k++) if (endsNear(s, s.always[k]!, q, skip)) return true;
  if (s.cellList.length === 0) return false;
  const x = q[PQ_X]!;
  const z = q[PQ_Z]!;
  const r = FOOT_REACH * _foot[FOOT_SCALE]!;
  const i0 = Math.max(0, Math.floor((x - r) / CELL) - s.cx0);
  const i1 = Math.min(s.cnx - 1, Math.floor((x + r) / CELL) - s.cx0);
  const j0 = Math.max(0, Math.floor((z - r) / CELL) - s.cz0);
  const j1 = Math.min(s.cnz - 1, Math.floor((z + r) / CELL) - s.cz0);
  for (let cj = j0; cj <= j1; cj++) {
    for (let ci = i0; ci <= i1; ci++) {
      const c = cj * s.cnx + ci;
      for (let k = s.cellStart[c]!; k < s.cellStart[c + 1]!; k++) if (endsNear(s, s.cellList[k]!, q, skip)) return true;
    }
  }
  return false;
}

/** Whether grid `i` is the one patch of `s` listed anywhere within the tyre's reach of the query point `q`. */
function onlyPlain(s: Surface, i: number, q: Float64Array): boolean {
  if (s.plainOne !== PLAIN_BY_CELL) return s.plainOne === i;
  const x = q[PQ_X]!;
  const z = q[PQ_Z]!;
  const r = FOOT_REACH * _foot[FOOT_SCALE]!;
  const i1 = Math.floor((x + r) / CELL) - s.cx0;
  const j1 = Math.floor((z + r) / CELL) - s.cz0;
  for (let cj = Math.floor((z - r) / CELL) - s.cz0; cj <= j1; cj++) {
    for (let ci = Math.floor((x - r) / CELL) - s.cx0; ci <= i1; ci++) {
      const outside = ci < 0 || cj < 0 || ci >= s.cnx || cj >= s.cnz;
      if ((outside ? s.plainOutside : s.plainCells[cj * s.cnx + ci]!) !== i) return false;
    }
  }
  return true;
}

/** Whether grid `i` has no step in height over cell (`ci`, `cj`) and its neighbours: a terrain's triangles may step against the road's crease at its seam. */
function oneSheet(s: Surface, i: number, ci: number, cj: number): boolean {
  const lat = s.lat[i]!;
  if (lat.length === 0) return s.latticeCells[i]!.length === 0;
  const nu = s.q[i * Q_STRIDE + Q_NU]!;
  if (ci < 1 || cj < 1 || ci + 2 >= nu || cj + 2 >= s.q[i * Q_STRIDE + Q_NV]!) return false;
  for (let j = cj - 1; j <= cj + 2; j++) for (let c = j * nu + ci - 1; c <= j * nu + ci + 2; c++) if (lat[c] !== lat[c]) return false;
  return true;
}

/** The slope's turn (m/m) under which a ring's first arc, the nearest to its bottom, stays under it: the sine of half its angle, less a twentieth for the roundings. */
const ARC_LEAD = 0.95 * detSin(Math.PI / (4 * STEPS));
/** A tyre lying flatter than this on its side has no bottom to speak of. */
const LEAD_MIN = 0.1;

/**
 * Whether every arc of the footprint reads lower than its ring's bottom, over the ground the hub's query found (no edge within the tyre's reach: `edgeIn`): one grid with no step,
 * whose slope turns too little there. An arc at angle a stands r(1 - cos a) `lead` under its bottom over the hub's plane, and a slope turned by g gives back at most 2gr sin(a/2).
 */
function bottomsLead(q: Float64Array, lead: number): boolean {
  const s = live.surf;
  if (s === null || s !== live.statics || _s[S_PFU]! < 0 || !(lead > LEAD_MIN)) return false;
  if (live.solids !== null && live.solids.prisms < live.solids.count) return false;
  const i = _s[S_PATCH]!;
  const o = i * P_STRIDE;
  const r = FOOT_REACH * _foot[FOOT_SCALE]!;
  if (s.p[o + P_REACH] !== Infinity || r > s.p[o + P_STEP]! || r > s.p[o + P_STEPV]! || !onlyPlain(s, i, q)) return false;
  const ci = Math.floor(_s[S_PFU]!);
  const cj = Math.floor(_s[S_PFV]!);
  const turn = ARC_LEAD * lead;
  return oneSheet(s, i, ci, cj) && s.cellBend[i]![cj * (s.q[i * Q_STRIDE + Q_NU]! - 1) + ci]! <= turn * turn;
}

/** Slack (m) on a height bound: the bilinear reading rounds up to a few ulps past its highest node. */
const TOP_SLACK = 1e-9;

/** The height (m) under which a hill's tail past its cutoff stays: a hill farther than that from the box adds this much to the bound, not its height. */
const HILL_FAR = 1e-12;
/** Relative slack on a hill's bound, over the rounding of `Math.exp` between the box's nearest point and the one that sets the height. */
const HILL_SLACK = 1e-9;

/**
 * The highest the base terrain's gaussian hills (`hillsAt`: x, z, height, radius each) add over the plan box: each hill's height at the box's nearest point to its centre (the gaussian falls
 * with distance), a hill farther than its cutoff (`hillFar`, from `HILL_FAR`) adding only that. Never under what `hillsAt` reads anywhere in the box. With the bake off, every hill's whole
 * height (the bound before this one, which held every point of a car off the baked grid up at the tallest hill's height: the Mall's 2 m over a car kilometres from it).
 */
function hillsTop(hills: Float64Array, far: Float64Array, xMin: number, xMax: number, zMin: number, zMax: number): number {
  let top = TOP_SLACK;
  for (let k = 0; k < hills.length; k += 4) {
    const h = hills[k + 2]!;
    if (!(h > 0)) continue;
    const r = hills[k + 3]!;
    if (!BAKE.on || !(r * r > 0)) {
      top += h;
      continue;
    }
    const dx = Math.max(0, hills[k]! - xMax, xMin - hills[k]!);
    const dz = Math.max(0, hills[k + 1]! - zMax, zMin - hills[k + 1]!);
    const d2 = dx * dx + dz * dz;
    top += d2 >= far[k >> 2]! ? HILL_FAR : h * Math.exp(-d2 / (r * r)) * (1 + HILL_SLACK);
  }
  return top;
}

/**
 * Per cell of a grid (row-major, `nu - 1` wide) the highest its surface stands in its frame, -Infinity where it has none: its nodes'
 * bilinear (`gridAt`), on a `lattice` the corners of its drawn cell (a triangle's plane stays between them), or the crease where all four corners have a lateral: the centre less the clamped lateral share of the drop,
 * its highest of the four products of the lateral's and the drop's extremes over the cell.
 */
function cellTopsOf(nu: number, nv: number, nodes: Float32Array, centre: Float32Array, lat: Float32Array, drop: Float32Array, lattice: Lattice | undefined, cells: Uint8Array): Float64Array {
  const tops = new Float64Array((nu - 1) * (nv - 1));
  for (let cj = 0; cj < nv - 1; cj++) {
    for (let ci = 0; ci < nu - 1; ci++) {
      const c = cj * nu + ci;
      const d = c + nu;
      let top = -Infinity;
      if (creased(lat, c, nu)) {
        const l0 = Math.max(-1, Math.min(1, lat[c]!));
        const l1 = Math.max(-1, Math.min(1, lat[c + 1]!));
        const l2 = Math.max(-1, Math.min(1, lat[d]!));
        const l3 = Math.max(-1, Math.min(1, lat[d + 1]!));
        const latLow = Math.min(l0, l1, l2, l3);
        const latHigh = Math.max(l0, l1, l2, l3);
        const dropLow = Math.min(drop[c]!, drop[c + 1]!, drop[d]!, drop[d + 1]!);
        const dropHigh = Math.max(drop[c]!, drop[c + 1]!, drop[d]!, drop[d + 1]!);
        top = Math.max(centre[c]!, centre[c + 1]!, centre[d]!, centre[d + 1]!);
        top += Math.max(-latLow * dropLow, -latLow * dropHigh, -latHigh * dropLow, -latHigh * dropHigh);
      } else {
        const side = cells[cj * (nu - 1) + ci] === 2 ? TERRAIN_SPAN : 1;
        const first = side === 1 ? c : drawnCornerOf(ci, cj, nu, side, lattice!.fromU, lattice!.fromV);
        const far = first + side * nu;
        // In corner order, a NaN node skipped (not `Math.max`, which would take it).
        if (nodes[first]! > top) top = nodes[first]!;
        if (nodes[first + side]! > top) top = nodes[first + side]!;
        if (nodes[far]! > top) top = nodes[far]!;
        if (nodes[far + side]! > top) top = nodes[far + side]!;
      }
      tops[cj * (nu - 1) + ci] = top + TOP_SLACK;
    }
  }
  return tops;
}

/** The most (m) a tread's ring bottoms may read under its arcs where they stand for the whole footprint: a tread's millimetre. */
const TREAD_MISS = 1e-3;

/**
 * Per cell of a static grid (`cellTopsOf`'s layout) the square of how far (m/m) the slope turns over it and its eight neighbours: the spread of
 * every partial they read (`slopeSpans`), NaN with a NaN node. A surface whose slope turns by g within reach rises over the tangent at the hub
 * by at most g·x at plan distance x, an arc of radius R by x²/2R, so no arc point rises over the ring bottom by more than g²·R/2.
 */
function cellBendOf(nu: number, nv: number, step: number, stepV: number, nodes: Float32Array, centre: Float32Array, lat: Float32Array, drop: Float32Array, lattice: Lattice | undefined, cells: Uint8Array): Float32Array {
  const cu = nu - 1;
  const cv = nv - 1;
  const spans = slopeSpans(nu, nv, step, stepV, nodes, centre, lat, drop, lattice, cells);
  const bend = new Float32Array(cu * cv);
  for (let cj = 0; cj < cv; cj++) {
    for (let ci = 0; ci < cu; ci++) {
      let uLo = Infinity;
      let uHi = -Infinity;
      let vLo = Infinity;
      let vHi = -Infinity;
      for (let j = Math.max(0, cj - 1); j <= Math.min(cv - 1, cj + 1); j++) {
        for (let i = Math.max(0, ci - 1); i <= Math.min(cu - 1, ci + 1); i++) {
          const k = 4 * (j * cu + i);
          uLo = Math.min(uLo, spans[k]!);
          uHi = Math.max(uHi, spans[k + 1]!);
          vLo = Math.min(vLo, spans[k + 2]!);
          vHi = Math.max(vHi, spans[k + 3]!);
        }
      }
      bend[cj * cu + ci] = (uHi - uLo) * (uHi - uLo) + (vHi - vLo) * (vHi - vLo);
    }
  }
  return bend;
}

/**
 * Per cell (`cellTopsOf`'s layout) the least and greatest of each partial (m/m) `cellSlopes` reads anywhere in it: u low, u high, v low, v high. Off the
 * road a bilinear's and its drawn triangle pair's are both their corner differences; on the crease (centre - k·drop, k the clamped lateral, plus the
 * lateral's own slope times the drop where |lateral| < 1) the same terms' bounds over the corners, by intervals.
 */
function slopeSpans(nu: number, nv: number, step: number, stepV: number, nodes: Float32Array, centre: Float32Array, lat: Float32Array, drop: Float32Array, lattice: Lattice | undefined, cells: Uint8Array): Float64Array {
  const cu = nu - 1;
  const spans = new Float64Array(4 * cu * (nv - 1));
  for (let cj = 0; cj < nv - 1; cj++) {
    for (let ci = 0; ci < cu; ci++) {
      const c = cj * nu + ci;
      const k = 4 * (cj * cu + ci);
      if (!creased(lat, c, nu)) {
        const side = cells[cj * cu + ci] === 2 ? TERRAIN_SPAN : 1;
        const a = side === 1 ? c : drawnCornerOf(ci, cj, nu, side, lattice!.fromU, lattice!.fromV);
        const far = a + side * nu;
        spanInto(spans, k, nodes[a + side]! - nodes[a]!, nodes[far + side]! - nodes[far]!, side * step);
        spanInto(spans, k + 2, nodes[far]! - nodes[a]!, nodes[far + side]! - nodes[a + side]!, side * stepV);
        continue;
      }
      const d = c + nu;
      const lLo = Math.min(lat[c]!, lat[c + 1]!, lat[d]!, lat[d + 1]!);
      const lHi = Math.max(lat[c]!, lat[c + 1]!, lat[d]!, lat[d + 1]!);
      const kLo = Math.max(-1, Math.min(1, lLo));
      const kHi = Math.max(-1, Math.min(1, lHi));
      const dLo = Math.min(drop[c]!, drop[c + 1]!, drop[d]!, drop[d + 1]!);
      const dHi = Math.max(drop[c]!, drop[c + 1]!, drop[d]!, drop[d + 1]!);
      // The lateral's slope term is on where |lateral| < 1 somewhere in the cell, off where it is ≥ 1 somewhere.
      const on = lHi > -1 && lLo < 1;
      const off = lLo <= -1 || lHi >= 1;
      for (let axis = 0; axis < 2; axis++) {
        const e = axis === 0 ? 1 : nu;
        const f = axis === 0 ? nu : 1;
        const cA = centre[c + e]! - centre[c]!;
        const cB = centre[c + e + f]! - centre[c + f]!;
        const pA = drop[c + e]! - drop[c]!;
        const pB = drop[c + e + f]! - drop[c + f]!;
        const qA = lat[c + e]! - lat[c]!;
        const qB = lat[c + e + f]! - lat[c + f]!;
        const pLo = Math.min(pA, pB);
        const pHi = Math.max(pA, pB);
        const qLo = Math.min(qA, qB);
        const qHi = Math.max(qA, qB);
        const kpLo = Math.min(kLo * pLo, kLo * pHi, kHi * pLo, kHi * pHi);
        const kpHi = Math.max(kLo * pLo, kLo * pHi, kHi * pLo, kHi * pHi);
        const dqLo = on ? Math.min(dLo * qLo, dLo * qHi, dHi * qLo, dHi * qHi, off ? 0 : Infinity) : 0;
        const dqHi = on ? Math.max(dLo * qLo, dLo * qHi, dHi * qLo, dHi * qHi, off ? 0 : -Infinity) : 0;
        const unit = axis === 0 ? step : stepV;
        spans[k + 2 * axis] = (Math.min(cA, cB) - kpHi - dqHi) / unit;
        spans[k + 2 * axis + 1] = (Math.max(cA, cB) - kpLo - dqLo) / unit;
      }
    }
  }
  return spans;
}

/** The low and high (into `spans` at `k`, `k + 1`) of a partial that lies between corner differences `a` and `b` over `unit` m; NaN with a NaN node. */
function spanInto(spans: Float64Array, k: number, a: number, b: number, unit: number): void {
  spans[k] = Math.min(a, b) / unit;
  spans[k + 1] = Math.max(a, b) / unit;
}

/** The unit `cellNyOf` stores a cell's normal bound in (a byte: 255 is straight up), and the margin its bound keeps against the rounding of `normalOf`'s hypot and quotient. */
const NY_UNIT = 255;
const NY_MARGIN = 1e-6;

/**
 * Per cell of a static grid (`cellTopsOf`'s layout) a lower bound on the y of the normal `normalOf` answers anywhere in it, in 1/`NY_UNIT`s, 0 where it cannot tell
 * (a NaN node, or a cell steeper than 1/`NY_UNIT`). The normal is (-g0, 1, -g1) over its length, so its y is 1 / sqrt(1 + g0² + g1²), and each partial of the bilinear cell
 * (`bilSlopes`) is a mix of two corner differences, so it stays under the larger of them (a lattice's triangle's, over its drawn cell: `triangleSlopes`); on the road (`cellSlopes`) the centre's and the lateral's and the drop's partials
 * add, the clamped lateral share at most 1 and the drop at most its largest corner. The bound reads only the nodes, so it holds at every point of the cell.
 */
function cellNyOf(nu: number, nv: number, step: number, stepV: number, nodes: Float32Array, centre: Float32Array, lat: Float32Array, drop: Float32Array, lattice: Lattice | undefined, cells: Uint8Array): Uint8Array {
  const bound = new Uint8Array((nu - 1) * (nv - 1));
  for (let cj = 0; cj < nv - 1; cj++) {
    for (let ci = 0; ci < nu - 1; ci++) {
      const c = cj * nu + ci;
      let su: number;
      let sv: number;
      if (creased(lat, c, nu)) {
        const dm = Math.max(Math.abs(drop[c]!), Math.abs(drop[c + 1]!), Math.abs(drop[c + nu]!), Math.abs(drop[c + nu + 1]!));
        su = (partialU(centre, c, nu, 1) + partialU(drop, c, nu, 1) + partialU(lat, c, nu, 1) * dm) / step;
        sv = (partialV(centre, c, nu, 1) + partialV(drop, c, nu, 1) + partialV(lat, c, nu, 1) * dm) / stepV;
      } else {
        const side = cells[cj * (nu - 1) + ci] === 2 ? TERRAIN_SPAN : 1;
        const first = side === 1 ? c : drawnCornerOf(ci, cj, nu, side, lattice!.fromU, lattice!.fromV);
        su = partialU(nodes, first, nu, side) / (side * step);
        sv = partialV(nodes, first, nu, side) / (side * stepV);
      }
      const ny = (1 / Math.sqrt(1 + (su * su + sv * sv) * (1 + NY_MARGIN))) * (1 - NY_MARGIN);
      bound[cj * (nu - 1) + ci] = ny > 0 ? Math.floor(ny * NY_UNIT) : 0;
    }
  }
  return bound;
}

/** The larger of the two corner differences along the frame's x of the cell `side` nodes wide from node `c` (`bilSlopes`' PU is a mix of them), NaN with a NaN node. */
function partialU(f: Float32Array, c: number, nu: number, side: number): number {
  const far = c + side * nu;
  return Math.max(Math.abs(f[c + side]! - f[c]!), Math.abs(f[far + side]! - f[far]!));
}

/** The larger of the two corner differences along the frame's z of the cell `side` nodes wide from node `c` (`bilSlopes`' PV), NaN with a NaN node. */
function partialV(f: Float32Array, c: number, nu: number, side: number): number {
  const far = c + side * nu;
  return Math.max(Math.abs(f[far]! - f[c]!), Math.abs(f[far + side]! - f[c + side]!));
}

/**
 * The highest patch `i` of `s` stands anywhere over the plan box [xMin, xMax] × [zMin, zMax] (m, world y; -Infinity: nowhere there):
 * a level frame with fixed heights reads its cells under the box (`cellTops`), any other its whole extent (a crease or hills on one:
 * unbounded).
 */
function patchTop(s: Surface, i: number, xMin: number, xMax: number, zMin: number, zMax: number, skip: number): number {
  PLAN_BOX[0] = xMin;
  PLAN_BOX[1] = xMax;
  PLAN_BOX[2] = zMin;
  PLAN_BOX[3] = zMax;
  return patchTopBox(s, i, skip);
}

function patchTopBox(s: Surface, i: number, skip: number): number {
  const xMin = PLAN_BOX[0]!;
  const xMax = PLAN_BOX[1]!;
  const zMin = PLAN_BOX[2]!;
  const zMax = PLAN_BOX[3]!;
  const P = s.p;
  const o = i * P_STRIDE;
  if (xMax < P[o + P_MINX]! || xMin > P[o + P_MAXX]! || zMax < P[o + P_MINZ]! || zMin > P[o + P_MAXZ]!) return -Infinity;
  const qo = i * Q_STRIDE;
  if (skip >= 0 && s.q[qo + Q_OWNER] === skip) return -Infinity;
  if (s.q[qo + Q_KIND] === PRISM) return P[o + PR_WALL] === KNOCK ? -Infinity : P[o + PR_TOP]! + Math.abs(P[o + PR_GU]!) * P[o + PR_HX]! + Math.abs(P[o + PR_GW]!) * P[o + PR_HZ]! + TOP_SLACK;
  const originY = P[o + P_OY]!;
  if (s.q[qo + Q_KIND] === DECK) return originY + Math.abs(P[o + D_DY]!) * (1 + DECK_OVERRUN) + P[o + D_HALF]! * Math.abs(P[o + D_TAN]!) + TOP_SLACK;
  const step = P[o + P_STEP]!;
  const stepV = P[o + P_STEPV]!;
  const nu = s.q[qo + Q_NU]!;
  const nv = s.q[qo + Q_NV]!;
  const raised = Math.max(0, -P[o + P_DROP]!);
  const tops = s.cellTops[i]!;
  if (tops.length === 0 || P[o + P_BX + 1] !== 1) {
    if (s.lat[i]!.length > 0 || s.q[qo + Q_SURF2]! >= 0) return Infinity;
    const u0 = P[o + P_U0]!;
    const v0 = P[o + P_V0]!;
    const farU = Math.max(Math.abs(u0), Math.abs(u0 + (nu - 1) * step));
    const farV = Math.max(Math.abs(v0), Math.abs(v0 + (nv - 1) * stepV));
    const heightBound = Math.max(0, P[o + P_HMAX]!) + raised;
    return originY + Math.abs(P[o + P_AX + 1]!) * farU + Math.abs(P[o + P_BX + 1]!) * heightBound + Math.abs(P[o + P_CX + 1]!) * farV + TOP_SLACK;
  }
  // The box's corners in the level frame: each frame axis in plan reaches its least and greatest along the box's matching corners.
  const ax = P[o + P_AX]!;
  const az = P[o + P_AX + 2]!;
  const cx = P[o + P_CX]!;
  const cz = P[o + P_CX + 2]!;
  const dxMin = xMin - P[o + P_OX]!;
  const dxMax = xMax - P[o + P_OX]!;
  const dzMin = zMin - P[o + P_OZ]!;
  const dzMax = zMax - P[o + P_OZ]!;
  const u0 = P[o + P_U0]!;
  const v0 = P[o + P_V0]!;
  const fuMin = (ax * (ax >= 0 ? dxMin : dxMax) + az * (az >= 0 ? dzMin : dzMax) - u0) / step;
  const fuMax = (ax * (ax >= 0 ? dxMax : dxMin) + az * (az >= 0 ? dzMax : dzMin) - u0) / step;
  const fvMin = (cx * (cx >= 0 ? dxMin : dxMax) + cz * (cz >= 0 ? dzMin : dzMax) - v0) / stepV;
  const fvMax = (cx * (cx >= 0 ? dxMax : dxMin) + cz * (cz >= 0 ? dzMax : dzMin) - v0) / stepV;
  let top = -Infinity;
  if ((fuMin < 0 || fvMin < 0 || fuMax >= nu - 1 || fvMax >= nv - 1) && s.q[qo + Q_SURF2]! >= 0) top = hillsTop(s.hills[i]!, s.hillFar[i]!, xMin, xMax, zMin, zMax);
  const i0 = Math.max(0, Math.floor(fuMin));
  const i1 = Math.min(nu - 2, Math.floor(fuMax));
  const j0 = Math.max(0, Math.floor(fvMin));
  const j1 = Math.min(nv - 2, Math.floor(fvMax));
  for (let cj = j0; cj <= j1; cj++) {
    for (let c = cj * (nu - 1) + i0; c <= cj * (nu - 1) + i1; c++) if (tops[c]! > top) top = tops[c]!;
  }
  return originY + top + raised;
}

/** The highest any patch of `s` but those in `except` stands over the plan box (m, world y; -Infinity: nothing there), patch by patch. */
function topIn(s: Surface, xMin: number, xMax: number, zMin: number, zMax: number, except: readonly number[]): number {
  if (!s.sealed) s.seal();
  let top = -Infinity;
  for (let k = 0; k < s.nAlways; k++) if (!except.includes(s.always[k]!)) top = Math.max(top, patchTop(s, s.always[k]!, xMin, xMax, zMin, zMax, -1));
  if (s.cellList.length === 0) return top;
  const i0 = Math.max(0, Math.floor(xMin / CELL) - s.cx0);
  const i1 = Math.min(s.cnx - 1, Math.floor(xMax / CELL) - s.cx0);
  const j0 = Math.max(0, Math.floor(zMin / CELL) - s.cz0);
  const j1 = Math.min(s.cnz - 1, Math.floor(zMax / CELL) - s.cz0);
  for (let cj = j0; cj <= j1; cj++) {
    for (let ci = i0; ci <= i1; ci++) {
      const c = cj * s.cnx + ci;
      for (let k = s.cellStart[c]!; k < s.cellStart[c + 1]!; k++) if (!except.includes(s.cellList[k]!)) top = Math.max(top, patchTop(s, s.cellList[k]!, xMin, xMax, zMin, zMax, -1));
    }
  }
  return top;
}

/** Raster cell (m): a static surface's height bounds are kept per square of this side, aligned to whole metres. */
const RASTER = 1;
/** A patch wider than this (m) is no part of the raster's extent (a scene's endless plane): its bound still is of every cell's. */
const RASTER_SPAN = 4096;
/** The most cells a raster takes; a larger extent keeps none (every bound read patch by patch). */
const RASTER_MAX_CELLS = 1 << 22;
/** A raster cell reads the patches over its square shrunk by this much (m) on its far sides, so a cell-aligned grid's neighbour cells stay out. */
const RASTER_EDGE = 1e-9;
const NO_PATCHES: readonly number[] = [];

/** Build `s`'s raster (`Surface.raster`) over its patches' plan extent, the moving ones left out (`staticTop` tests them one by one). */
function buildRaster(s: Surface): void {
  if (!s.sealed) s.seal();
  s.rasterBuilt = true;
  s.rasterShort = s.posts !== null && s.posts.firstPrism.some((k) => s.p[k * P_STRIDE + PR_WALL] === KNOCK);
  s.raster = EMPTY64;
  s.rasterNx = 0;
  s.rasterNz = 0;
  let minX = Infinity;
  let maxX = -Infinity;
  let minZ = Infinity;
  let maxZ = -Infinity;
  for (let i = 0; i < s.count; i++) {
    if (s.moving.includes(i)) continue;
    s.nodeBox(i, _box);
    if (_box[1]! - _box[0]! > RASTER_SPAN || _box[3]! - _box[2]! > RASTER_SPAN) continue;
    minX = Math.min(minX, _box[0]!);
    maxX = Math.max(maxX, _box[1]!);
    minZ = Math.min(minZ, _box[2]!);
    maxZ = Math.max(maxZ, _box[3]!);
  }
  if (!(maxX >= minX && maxZ >= minZ)) return;
  const x0 = Math.floor(minX / RASTER) * RASTER;
  const z0 = Math.floor(minZ / RASTER) * RASTER;
  const nx = Math.floor((maxX - x0) / RASTER) + 1;
  const nz = Math.floor((maxZ - z0) / RASTER) + 1;
  if (nx * nz > RASTER_MAX_CELLS) return;
  const raster = new Float64Array(nx * nz);
  for (let cj = 0; cj < nz; cj++) {
    for (let ci = 0; ci < nx; ci++) {
      const x = x0 + ci * RASTER;
      const z = z0 + cj * RASTER;
      raster[cj * nx + ci] = topIn(s, x, x + RASTER - RASTER_EDGE, z, z + RASTER - RASTER_EDGE, s.moving);
    }
  }
  s.raster = raster;
  s.rasterX0 = x0;
  s.rasterZ0 = z0;
  s.rasterNx = nx;
  s.rasterNz = nz;
}

/** What the `*Box` reads take and give through `PLAN_BOX`: the plan box, then the answer. Called with the box as arguments, the small wrappers over them inline into a hot caller, where nothing is boxed; the bodies take no double arguments. */
const BOX_X0 = 0;
const BOX_X1 = 1;
const BOX_Z0 = 2;
const BOX_Z1 = 3;
const BOX_TOP = 4;
const PLAN_BOX = new Float64Array(5);

/**
 * The highest the static surface `s` stands over the plan box [xMin, xMax] × [zMin, zMax] (m, world y; -Infinity: nothing there): a body
 * above it meets nothing of `s`. Read off its raster, the patches that moved since tested one by one; past the raster, patch by patch,
 * or with `cellsOnly` no bound at all (Infinity): the raster's answer never falls as the box grows, the patch by patch one can.
 */
export function staticTop(s: Surface, xMin: number, xMax: number, zMin: number, zMax: number, cellsOnly = false): number {
  PLAN_BOX[BOX_X0] = xMin;
  PLAN_BOX[BOX_X1] = xMax;
  PLAN_BOX[BOX_Z0] = zMin;
  PLAN_BOX[BOX_Z1] = zMax;
  staticTopBox(s, cellsOnly);
  return PLAN_BOX[BOX_TOP]!;
}

function staticTopBox(s: Surface, cellsOnly: boolean): void {
  const xMin = PLAN_BOX[BOX_X0]!;
  const xMax = PLAN_BOX[BOX_X1]!;
  const zMin = PLAN_BOX[BOX_Z0]!;
  const zMax = PLAN_BOX[BOX_Z1]!;
  if (GQ.on) GQ.calls[G.staticTop] = GQ.calls[G.staticTop]! + 1;
  if (!s.rasterBuilt) buildRaster(s);
  const i0 = Math.floor((xMin - s.rasterX0) / RASTER);
  const i1 = Math.floor((xMax - s.rasterX0) / RASTER);
  const j0 = Math.floor((zMin - s.rasterZ0) / RASTER);
  const j1 = Math.floor((zMax - s.rasterZ0) / RASTER);
  if (i0 < 0 || j0 < 0 || i1 >= s.rasterNx || j1 >= s.rasterNz) {
    const outside = cellsOnly ? Infinity : topIn(s, xMin, xMax, zMin, zMax, NO_PATCHES);
    PLAN_BOX[BOX_TOP] = outside;
    return;
  }
  const raster = s.raster;
  const nx = s.rasterNx;
  let top = -Infinity;
  for (let cj = j0; cj <= j1; cj++) {
    for (let c = cj * nx + i0; c <= cj * nx + i1; c++) if (raster[c]! > top) top = raster[c]!;
  }
  const moving = s.moving;
  for (let k = 0; k < moving.length; k++) top = Math.max(top, patchTop(s, moving[k]!, xMin, xMax, zMin, zMax, -1));
  PLAN_BOX[BOX_TOP] = top;
}

/** The highest the car tops near body `skip` (`CarSurfaces.near`) stand over the plan box (m, world y; -Infinity: none there). */
export function topsTop(skip: number, xMin: number, xMax: number, zMin: number, zMax: number): number {
  if (GQ.on) GQ.calls[G.topsTop] = GQ.calls[G.topsTop]! + 1;
  const tops = live.tops;
  if (tops === null) return -Infinity;
  tops.near(skip, (xMin + xMax) / 2, (zMin + zMax) / 2);
  let top = -Infinity;
  for (let k = 0; k < tops.nAlways; k++) top = Math.max(top, patchTop(tops, tops.always[k]!, xMin, xMax, zMin, zMax, skip));
  return top;
}

const _w = new Float64Array(HIT_SIZE);
const _x = new Float64Array(HIT_SIZE);
const _pq = new Float64Array(PQ_SIZE);
/**
 * The footprint's pose `tread` reads: its turn in the rolling plane (cos, sin), the wheel's scale along its radius and across its tread,
 * and the highest the surfaces stand over the footprint (`Infinity`: unbounded) (no boxed doubles cross the call).
 */
const _foot = new Float64Array(6);
const FOOT_COS = 0;
const FOOT_SIN = 1;
const FOOT_SCALE = 2;
const FOOT_TOP = 3;
const FOOT_ACROSS = 4;
/** How far under the highest rise so far a point's bound may fall to be left unasked: 0 for the rings' bottoms alone, else the arcs' pass's margin (`ARC_RISE`). */
const FOOT_MARGIN = 5;
/**
 * The wheel's motion its tread's points ask with (`wheelContact`'s `motion`): the hub's plan velocity (x, z) and the body's spin (x, y, z);
 * vertical motion is none, as a tyre's side points' (a pitching tyre's falling tread read a face's top as come in through). A point moving
 * into a face whose top stands over the hub meets it as the side it came in by, not as a top it stands in: asked at rest, a wrecked
 * monster's tyres read the slab's top over their hubs as floor once inside its plan, and it rode up onto it. Zero: a wheel read at rest
 * (placing a car).
 */
const _motion = new Float64Array(5);
const MOTION_VX = 0;
const MOTION_VZ = 1;
const MOTION_WX = 2;
const MOTION_WY = 3;
const MOTION_WZ = 4;
/** Per footprint point of the last `wheelContact`: its rise, the patch that sets it (`patchOf`) and the point (world x, y, z). */
const _rise = new Float64Array(FOOT);
const _pid = new Float64Array(FOOT);
const _fx = new Float64Array(FOOT);
const _fy = new Float64Array(FOOT);
const _fz = new Float64Array(FOOT);
/** The span (m) `edgeCross` halves a segment down to: a tread or a belly within 0.1 mm of the edge. At a fixed 1/32 of the span a
 *  tyre leaving the wedge's side read 1.4 mm under its tread there, 0.6 mm more than the ground-fit judge's tread rings. */
const EDGE_TOL = 1e-4;
/** The longest segment (m) `edgeCross` and `ridgeCross` read: its two ends are neighbouring sample points of one body, at most a car's length apart (the longest is 4.8 m), so only a body thrown apart by a bad impulse reaches it. */
const CROSS_MAX_LEN = 100;
/** The most (m at wheel scale 1) an arc's step can move a ring's height: a ring this far under the highest point cannot set the rise. */
const ARC_RISE = (RINGS[0]![1] * (Math.PI / 2)) / STEPS;

/** The patch that sets `hit` (a `pointContact` result): owner · 1e6 + patch, one number per patch of the store (-1e6 - 1: none). */
export function patchOf(hit: Float64Array): number {
  return hit[C_OWNER]! * 1e6 + hit[C_ARG]!;
}

/** The `pointContact` of the point `edgeCross` found, with the point itself in `C_PX`, `C_PY`, `C_PZ`. */
export const EDGE_HIT = new Float64Array(HIT_SIZE);

/**
 * Where a body's surface between two of its sample points, A on patch `id` and B on another, crosses off `id`: the segment A→B
 * (world) is halved down to `EDGE_TOL`, keeping the half whose near end stands on `id`, so a tyre's tread or a belly meets a face's
 * edge where the edge is, not at the nearest sample. With `rad` > 0, A and B are on a tread ring of that radius about (`ox`, `oy`,
 * `oz`) and each point is taken on the ring, not on the chord between them (7.5° of a ring's chord is 0.6 mm inside it). Each point
 * asks from height `ask` (a tyre's hub) or, NaN, its own. Returns the greatest rise (surface height less the point's) found on `id`,
 * `-Infinity` if none; that point's contact is in `EDGE_HIT`.
 */
export function edgeCross(ax: number, ay: number, az: number, bx: number, by: number, bz: number, ox: number, oy: number, oz: number, rad: number, ask: number, skip: number, id: number): number {
  const t = GQ.on ? gqEnter(G.edgeCross) : -1;
  const best = edgeCrossRead(ax, ay, az, bx, by, bz, ox, oy, oz, rad, ask, skip, id);
  if (t >= 0) gqLeave(G.edgeCross, t);
  return best;
}

function edgeCrossRead(ax: number, ay: number, az: number, bx: number, by: number, bz: number, ox: number, oy: number, oz: number, rad: number, ask: number, skip: number, id: number): number {
  let best = NONE;
  let t0 = 0;
  let t1 = 1;
  const len = Math.sqrt((bx - ax) * (bx - ax) + (by - ay) * (by - ay) + (bz - az) * (bz - az));
  // A segment past any body's length is a body thrown apart; past about 1e12 m the halving stalls at a float's last bit and never ends (a NaN segment reads nothing and returns): fail at the source.
  if (len > CROSS_MAX_LEN) nonFinite("a body edge's length", len);
  while ((t1 - t0) * len > EDGE_TOL) {
    const t = (t0 + t1) / 2;
    let px = ax + (bx - ax) * t;
    let py = ay + (by - ay) * t;
    let pz = az + (bz - az) * t;
    if (rad > 0) {
      const k = rad / Math.sqrt((px - ox) * (px - ox) + (py - oy) * (py - oy) + (pz - oz) * (pz - oz));
      px = ox + (px - ox) * k;
      py = oy + (py - oy) * k;
      pz = oz + (pz - oz) * k;
    }
    _pq[PQ_X] = px;
    _pq[PQ_Z] = pz;
    _pq[PQ_Y] = Number.isNaN(ask) ? py : ask;
    seekAll(_pq, skip);
    if (seekPatch() !== id) {
      t1 = t;
      continue;
    }
    t0 = t;
    const r = _s[S_BEST] - py;
    if (!(r > best)) continue;
    best = r;
    report(_x);
    EDGE_HIT.set(_x);
    EDGE_HIT[C_PX] = px;
    EDGE_HIT[C_PY] = py;
    EDGE_HIT[C_PZ] = pz;
  }
  return best;
}

/** The step (m) `ridgeCross` reads a segment at, and the span it narrows its highest reading down to. */
const RIDGE_STEP = 0.05;
const RIDGE_TOL = 0.002;
const ridgeBest = new Float64Array(1);

/** `ridgeCross`'s reading at `t` along A + t·D: the rise on patch `id` (NONE off it), kept in `EDGE_HIT` when the highest yet. */
function ridgeAt(ax: number, ay: number, az: number, dx: number, dy: number, dz: number, t: number, skip: number, id: number): number {
  const px = ax + dx * t;
  const py = ay + dy * t;
  const pz = az + dz * t;
  _pq[PQ_X] = px;
  _pq[PQ_Z] = pz;
  _pq[PQ_Y] = py;
  seekAll(_pq, skip);
  if (seekPatch() !== id) return NONE;
  const r = _s[S_BEST] - py;
  if (r > ridgeBest[0]!) {
    ridgeBest[0] = r;
    report(_x);
    EDGE_HIT.set(_x);
    EDGE_HIT[C_PX] = px;
    EDGE_HIT[C_PY] = py;
    EDGE_HIT[C_PZ] = pz;
  }
  return r;
}

/**
 * Where a body's surface between two of its sample points A and B, both over patch `id`, meets that patch's highest point under it:
 * a car's top is one patch, and its roof's front edge is a ridge in it that a car lying across it rests on between its belly's rows.
 * The segment A→B (world) is read every `RIDGE_STEP` and the highest reading narrowed to `RIDGE_TOL`. Returns the greatest rise found
 * on `id` strictly between A and B, `-Infinity` if none; that point's contact is in `EDGE_HIT`.
 */
export function ridgeCross(ax: number, ay: number, az: number, bx: number, by: number, bz: number, skip: number, id: number): number {
  const t = GQ.on ? gqEnter(G.ridgeCross) : -1;
  const top = ridgeCrossRead(ax, ay, az, bx, by, bz, skip, id);
  if (t >= 0) gqLeave(G.ridgeCross, t);
  return top;
}

function ridgeCrossRead(ax: number, ay: number, az: number, bx: number, by: number, bz: number, skip: number, id: number): number {
  const dx = bx - ax;
  const dy = by - ay;
  const dz = bz - az;
  const len = Math.sqrt(dx * dx + dy * dy + dz * dz);
  // Past the bound it is millions of readings, or infinitely many (a NaN segment has none): fail at the source rather than hang the frame.
  if (len > CROSS_MAX_LEN) nonFinite("a body ridge's length", len);
  const m = Math.ceil(len / RIDGE_STEP);
  ridgeBest[0] = NONE;
  let at = -1;
  let top = NONE;
  for (let k = 1; k < m; k++) {
    const r = ridgeAt(ax, ay, az, dx, dy, dz, k / m, skip, id);
    if (!(r > top)) continue;
    top = r;
    at = k;
  }
  if (at < 0) return NONE;
  let t0 = (at - 1) / m;
  let t1 = (at + 1) / m;
  while ((t1 - t0) * len > RIDGE_TOL) {
    const ta = t0 + (t1 - t0) / 3;
    const tb = t1 - (t1 - t0) / 3;
    if (ridgeAt(ax, ay, az, dx, dy, dz, ta, skip, id) < ridgeAt(ax, ay, az, dx, dy, dz, tb, skip, id)) t0 = ta;
    else t1 = tb;
  }
  return ridgeBest[0]!;
}

/** `hit` (a `pointContact` with its point in `C_PX`..`C_PZ`) as the wheel's contact in `out`: rise `r`, footprint index `k`. */
function take(out: Float64Array, hit: Float64Array, r: number, k: number): void {
  out[C_H] = r;
  out[C_NX] = hit[C_NX]!;
  out[C_NY] = hit[C_NY]!;
  out[C_NZ] = hit[C_NZ]!;
  out[C_GRIP] = hit[C_GRIP]!;
  out[C_SURF] = hit[C_SURF]!;
  out[C_OWNER] = hit[C_OWNER]!;
  out[C_ARG] = k;
  out[C_AUX] = hit[C_AUX]!;
  out[C_PX] = hit[C_PX]!;
  out[C_PY] = hit[C_PY]!;
  out[C_PZ] = hit[C_PZ]!;
}

/** The car tops `wheelContact`'s footprint asks (`null`: none whose edge is within the tyre's reach) and their patches whose box is within reach of its hub. */
const treadReach: { tops: Surface | null; list: Int32Array; count: number } = { tops: null, list: new Int32Array(8), count: 0 };

/** Slack (cells) on `noneInReach`'s cell range: a point's own reading of its cell rounds apart from the range's. */
const CELL_PAD = 1e-6;

/** The farthest a footprint point lies from its hub along the axle (times the tread's `across`) and across it (times the wheel's `scale`): m, at the platform tyre's size. */
const RING_X = Math.max(...RINGS.map((ring) => Math.abs(ring[0])));
const RING_R = Math.max(...RINGS.map((ring) => ring[1]));

/**
 * Whether car top `i` of `s` answers none of the footprint's points (the tyre at `_foot`'s size about `hub`, turned by `axes`), all asked from the hub's height
 * (`live.topCap` 0 there): `offer` finds NaN (no node height or per-node factor on the cell, or off the grid) or a surface above the hub's
 * reach, so it leaves the best as it was. A roof grid alone (no crease, no hills, no disc, its frame's up axis up); read from the nodes as they
 * stand: each less its drop bounds the cells about it from below, and the first one within reach ends the scan. False when it cannot tell.
 */
function noneInReach(s: Surface, i: number, hub: Float64Array, axes: Float64Array): boolean {
  const qo = i * Q_STRIDE;
  const o = i * P_STRIDE;
  const P = s.p;
  const by = P[o + P_BX + 1]!;
  const step = P[o + P_STEP]!;
  const stepV = P[o + P_STEPV]!;
  if (s.q[qo + Q_KIND] !== GRID || s.lat[i]!.length > 0 || s.q[qo + Q_SURF2]! >= 0 || P[o + P_RAD2]! > 0 || !(by > 0 && step > 0 && stepV > 0)) return false;
  const nu = s.q[qo + Q_NU]!;
  const nv = s.q[qo + Q_NV]!;
  // The tread in the frame (`gridAt`'s lu, lv): the hub's place there, and as far to either side as the axle's reach and the rings' circle show along that axis.
  const y = hub[1]!;
  const dx = hub[0]! - P[o + P_OX]!;
  const dy = y - P[o + P_OY]!;
  const dz = hub[2]! - P[o + P_OZ]!;
  const axle = RING_X * _foot[FOOT_ACROSS]!;
  const ring = RING_R * _foot[FOOT_SCALE]!;
  const ax = P[o + P_AX]!;
  const ay = P[o + P_AX + 1]!;
  const az = P[o + P_AX + 2]!;
  const cx = P[o + P_CX]!;
  const cy = P[o + P_CX + 1]!;
  const cz = P[o + P_CX + 2]!;
  const u = ax * dx + ay * dy + az * dz;
  const v = cx * dx + cy * dy + cz * dz;
  const uHalf = axle * Math.abs(ax * axes[0]! + az * axes[2]!) + ring * hypot2(ax * axes[3]! + az * axes[5]!, ax * axes[6]! + az * axes[8]!);
  const vHalf = axle * Math.abs(cx * axes[0]! + cz * axes[2]!) + ring * hypot2(cx * axes[3]! + cz * axes[5]!, cx * axes[6]! + cz * axes[8]!);
  const uLo = u - uHalf;
  const uHi = u + uHalf;
  const vLo = v - vHalf;
  const vHi = v + vHalf;
  const i0 = Math.max(0, Math.floor((uLo - P[o + P_U0]!) / step - CELL_PAD));
  const i1 = Math.min(nu - 2, Math.floor((uHi - P[o + P_U0]!) / step + CELL_PAD));
  const j0 = Math.max(0, Math.floor((vLo - P[o + P_V0]!) / stepV - CELL_PAD));
  const j1 = Math.min(nv - 2, Math.floor((vHi - P[o + P_V0]!) / stepV + CELL_PAD));
  if (i1 < i0 || j1 < j0) return true;
  const nodes = s.nodes[i]!;
  const aux = s.auxs[i]!;
  const drop = P[o + P_DROP]!;
  const reach = P[o + P_REACH]!;
  const highest = y + (reach > live.topCap ? live.topCap : reach) + TOP_SLACK;
  const base = P[o + P_OY]! + Math.min(ay * uLo, ay * uHi) + Math.min(cy * vLo, cy * vHi);
  for (let cj = j0; cj <= j1 + 1; cj++) {
    // A NaN node (off the body's plan) answers none: it fails the test.
    for (let c = cj * nu + i0; c <= cj * nu + i1 + 1; c++) if (base + by * (nodes[c]! - (aux.length > 0 ? drop * aux[c]! : drop)) <= highest) return false;
  }
  return true;
}

/**
 * Footprint point `k` (wheel frame at wheel scale 1, turned and scaled by `_foot`) asked from the hub's height over the statics and
 * the tops within reach (`treadReach`): its rise, patch and point into the footprint's store, and into `out` as the wheel's contact when
 * it is the highest yet. Not asked where the highest the surfaces stand over the footprint (`FOOT_TOP`) is no higher over the point
 * than the rise so far: its rise cannot be greater (its store is left as it was; only the arcs' pass reads it).
 */
function tread(hub: Float64Array, axes: Float64Array, skip: number, k: number, out: Float64Array): void {
  const c = _foot[FOOT_COS]!;
  const s = _foot[FOOT_SIN]!;
  const scale = _foot[FOOT_SCALE]!;
  const lx = FX[k]! * _foot[FOOT_ACROSS]!;
  const ly = (FY[k]! * c + FZ[k]! * s) * scale;
  const lz = (FZ[k]! * c - FY[k]! * s) * scale;
  const px = hub[0]! + axes[0]! * lx + axes[3]! * ly + axes[6]! * lz;
  const py = hub[1]! + axes[1]! * lx + axes[4]! * ly + axes[7]! * lz;
  const pz = hub[2]! + axes[2]! * lx + axes[5]! * ly + axes[8]! * lz;
  if (_foot[FOOT_TOP]! - py <= out[C_H]! - _foot[FOOT_MARGIN]!) {
    // Left unasked: the arcs' pass reads it as no rise, and asks it only if it neighbours a ring's highest point (`askSkipped`).
    _rise[k] = NONE;
    _pid[k] = NaN;
    return;
  }
  _pq[PQ_X] = px;
  _pq[PQ_Z] = pz;
  _pq[PQ_Y] = hub[1]!;
  _pq[PQ_VX] = _motion[MOTION_VX]! + _motion[MOTION_WY]! * (pz - hub[2]!) - _motion[MOTION_WZ]! * (py - hub[1]!);
  _pq[PQ_VZ] = _motion[MOTION_VZ]! + _motion[MOTION_WX]! * (py - hub[1]!) - _motion[MOTION_WY]! * (px - hub[0]!);
  seek(_pq, skip, treadReach.tops, treadReach.list, treadReach.count);
  const r = _s[S_BEST] - py;
  _rise[k] = r;
  _pid[k] = seekPatch();
  _fx[k] = px;
  _fy[k] = py;
  _fz[k] = pz;
  if (!(r > out[C_H]!)) return;
  report(_w);
  _w[C_PX] = px;
  _w[C_PY] = py;
  _w[C_PZ] = pz;
  take(out, _w, r, k);
}

/**
 * Whether the solids hold no patch for any point within `reach` (m) of plan (`x`, `z`): none that every query tests, and every index cell the square spans empty
 * (a cell past the index lists none). `find` over them would then change nothing, so a wheel's footprint need not ask them.
 */
function solidsEmpty(s: Surface, x: number, z: number, reach: number): boolean {
  if (!s.sealed || s.nAlways > 0 || s.plainOne !== PLAIN_BY_CELL || s.plainOutside !== -1 || x !== x || z !== z || reach !== reach) return false;
  const i0 = Math.max(0, Math.floor((x - reach) / CELL) - s.cx0);
  const i1 = Math.min(s.cnx - 1, Math.floor((x + reach) / CELL) - s.cx0);
  const j0 = Math.max(0, Math.floor((z - reach) / CELL) - s.cz0);
  const j1 = Math.min(s.cnz - 1, Math.floor((z + reach) / CELL) - s.cz0);
  for (let cj = j0; cj <= j1; cj++) {
    for (let ci = i0; ci <= i1; ci++) {
      const c = cj * s.cnx + ci;
      if (s.cellStart[c + 1]! !== s.cellStart[c]!) return false;
    }
  }
  return true;
}

/** Footprint point `k` left unasked by its bound, asked now (its store only: it cannot set the rise, which is at or over the bound). */
function askSkipped(hub: Float64Array, axes: Float64Array, skip: number, k: number, out: Float64Array): void {
  const top = _foot[FOOT_TOP]!;
  _foot[FOOT_TOP] = Infinity;
  tread(hub, axes, skip, k, out);
  _foot[FOOT_TOP] = top;
  _pq[PQ_VX] = _motion[MOTION_VX]!;
  _pq[PQ_VZ] = _motion[MOTION_VZ]!;
}

/**
 * A wheel's contact with the surfaces: its tread's footprint swept over the store. `hub` is the hub's world position (x, y, z),
 * `axes` the body's rotation (world x, y, z axes, 9 numbers), `scale` the wheel's size along its radius and `across` across its tread
 * (the platform tyre's rings stretched to the drawn tyre's width: a monster's 0.63 m tread read 0.42 m wide on the radius' scale, its
 * drawn shoulders 2.1 cm in a 20° slope banked 10°).
 * `out` = [rise, nx, ny, nz, grip, surface, owner, footprint index, aux, footprint point x, y, z, touch]: `rise` the greatest height
 * any footprint point must lift to clear the surface under it (the tread gap is `-rise`; `-Infinity` with nothing under the wheel),
 * the rest as `pointContact`'s at the point that sets it (the hub itself with nothing under the wheel), so a wheel riding up a lip
 * rises continuously as its arc meets the edge. The surface point under the footprint point that sets it is (`C_PX`, `C_PY` + `rise`,
 * `C_PZ`): where the tyre rests, whichever side of the hub that is. `touch` is `rise` or, when a face too high to mount is pressed by
 * the tread, how far that is in it.
 */
export function wheelContact(hub: Float64Array, axes: Float64Array, scale: number, across: number, skip: number, out: Float64Array, motion: Float64Array | null = null): void {
  if (motion === null) _motion.fill(0);
  else _motion.set(motion);
  const t = GQ.on ? gqEnter(G.wheelContact) : -1;
  if (GQ.check) {
    const baked = BAKE.on;
    BAKE.on = false;
    wheelContactRead(hub, axes, scale, across, skip, _live);
    BAKE.on = baked;
  }
  wheelContactRead(hub, axes, scale, across, skip, out);
  if (GQ.check) {
    const v = GQ.verify;
    v.compared[WHEEL_KIND] = v.compared[WHEEL_KIND]! + 1;
    for (let k = 0; k <= C_TOUCH; k++) {
      if (Object.is(out[k], _live[k])) continue;
      v.mismatches[WHEEL_KIND] = v.mismatches[WHEEL_KIND]! + 1;
      if (v.first === "") v.first = `wheel entry ${k}: baked ${out[k]} live ${_live[k]} hub ${hub[0]}, ${hub[1]}, ${hub[2]}`;
      break;
    }
  }
  if (t >= 0) gqLeave(G.wheelContact, t);
}

function wheelContactRead(hub: Float64Array, axes: Float64Array, scale: number, across: number, skip: number, out: Float64Array): void {
  out[C_NX] = 0;
  out[C_NY] = 1;
  out[C_NZ] = 0;
  out[C_GRIP] = 0;
  out[C_SURF] = ASPHALT;
  out[C_OWNER] = -1;
  out[C_ARG] = -1;
  out[C_AUX] = 1;
  out[C_PX] = hub[0]!;
  out[C_PY] = hub[1]!;
  out[C_PZ] = hub[2]!;
  // Every footprint point asks from the hub's height, as a tread point of the drawn tyre does: a face lower than the hub is the ground
  // the tyre sits in, a taller one is a wall (a car's top too: `topCap`, not its 0.25 m skin over a hull point). The rings' arcs only
  // where a patch ends within the tyre's reach.
  live.topCap = 0;
  const r = FOOT_REACH * scale;
  const x = hub[0]!;
  const z = hub[2]!;
  const y = hub[1]!;
  _foot[FOOT_SCALE] = scale;
  _foot[FOOT_ACROSS] = across;
  const tops = live.tops;
  treadReach.count = 0;
  if (tops !== null) {
    tops.near(skip, x, z);
    if (treadReach.list.length < tops.nAlways) treadReach.list = new Int32Array(tops.always.length);
    // A top whose box ends farther than the tyre's reach from the hub holds none of the footprint's points (every one is within it); one
    // `offer` leaves out for the asker (`leftOut`) is never asked, nor one that answers none of them (`noneInReach`).
    const P = tops.p;
    for (let k = 0; k < tops.nAlways; k++) {
      const i = tops.always[k]!;
      const o = i * P_STRIDE;
      if (x < P[o + P_MINX]! - r || x > P[o + P_MAXX]! + r || z < P[o + P_MINZ]! - r || z > P[o + P_MAXZ]! + r) continue;
      if (leftOut(tops, o, tops.q[i * Q_STRIDE + Q_OWNER]!, skip) || noneInReach(tops, i, hub, axes)) continue;
      treadReach.list[treadReach.count++] = i;
    }
  }
  // No top that answers within the tyre's reach: the hub and its footprint never ask the tops.
  _pq[PQ_X] = x;
  _pq[PQ_Z] = z;
  _pq[PQ_Y] = y;
  _pq[PQ_VX] = _motion[MOTION_VX]!;
  _pq[PQ_VZ] = _motion[MOTION_VZ]!;
  _pq[PQ_MOUNT] = treadMount(scale);
  const roofed = tops !== null && edgeIn(tops, _pq, skip);
  treadReach.tops = roofed && treadReach.count > 0 ? tops : null;
  const edged = treadReach.tops !== null || (live.statics !== null && edgeIn(live.statics, _pq, skip)) || (live.solids !== null && edgeIn(live.solids, _pq, skip));
  // The footprint turns in the rolling plane to face the surface under the hub: each ring's bottom is then its point nearest that
  // surface, as the drawn tyre's is (a car pitched 10° on three wheels held a rear tyre's shoulder 5 mm off the floor at its body-down point).
  // The footprint's points are all within `reach` of the hub (the axes turn it without stretching): where the solids list nothing there, they are not asked. Off the bake every query is made.
  live.noSolids = BAKE.on && live.solids !== null && solidsEmpty(live.solids, x, z, 1.001 * hypot2(RING_X * across, RING_R * scale) + 1e-6);
  seek(_pq, skip, treadReach.tops, treadReach.list, treadReach.count);
  normalOf(_w);
  let c = 1;
  let s = 0;
  let lead = 0;
  if (_w[C_H]! !== NONE) {
    const ny = _w[C_NX]! * axes[3]! + _w[C_NY]! * axes[4]! + _w[C_NZ]! * axes[5]!;
    const nz = _w[C_NX]! * axes[6]! + _w[C_NY]! * axes[7]! + _w[C_NZ]! * axes[8]!;
    const len = hypot2(ny, nz);
    if (len > 1e-9) {
      c = ny / len;
      s = -nz / len;
      lead = len / _w[C_NY]!;
    }
  }
  // Beside a roof that answers none, the arcs are asked only where one might read higher than its ring's bottom.
  const n = edged || (roofed && !(BAKE.on && bottomsLead(_pq, lead))) ? FOOT : BASE;
  out[C_H] = NONE;
  _foot[FOOT_COS] = c;
  _foot[FOOT_SIN] = s;
  // With no car top asked (`treadReach.count` 0: no box within the tyre's reach, or none that answers it), the static surface's and the solids' highest over the
  // footprint bounds every point's surface (a top's own height is not in the bound). A point it puts under the highest rise so far, less
  // the margin the arcs' pass reads a rise by (`ARC_RISE`; none with the rings' bottoms alone), is left unasked. Off the bake (`--verify`'s
  // live reference) every point is asked.
  _foot[FOOT_MARGIN] = n === FOOT ? ARC_RISE * scale : 0;
  _foot[FOOT_TOP] =
    treadReach.tops !== null || (n === FOOT && !BAKE.on)
      ? Infinity
      : Math.max(live.statics === null ? NONE : staticTop(live.statics, x - r, x + r, z - r, z + r), solidTop(x - r, x + r, z - r, z + r));
  for (let k = 0; k < n; k++) tread(hub, axes, skip, k, out);
  live.noSolids = false;
  // Near an edge a ring's highest point is where it crosses onto the patch that holds it, between two arcs: the chord to the
  // neighbour on another patch is halved (`edgeCross`; a front tyre leaving the wedge's side read 1.6 cm lower at its nearest arc
  // than the drawn tyre's tread).
  if (n === FOOT) {
    _pq[PQ_VX] = _motion[MOTION_VX]!;
    _pq[PQ_VZ] = _motion[MOTION_VZ]!;
    const best = out[C_H]! - ARC_RISE * scale;
    for (let ring = 0; ring < RINGS.length; ring++) {
      let jb = 0;
      let rb = NONE;
      for (let j = -STEPS; j <= STEPS; j++) {
        const rj = _rise[KOF[ring * ARCS + j + STEPS]!]!;
        if (rj > rb) {
          rb = rj;
          jb = j;
        }
      }
      if (!(rb > best)) continue;
      const kb = KOF[ring * ARCS + jb + STEPS]!;
      // The ring's centre: the hub moved along the axle by the ring's offset, at the tread's width as `tread` puts its points.
      const lx = RINGS[ring]![0] * across;
      const rad = RINGS[ring]![1] * scale;
      for (let side = -1; side <= 1; side += 2) {
        const jn = jb + side;
        if (jn < -STEPS || jn > STEPS) continue;
        const kn = KOF[ring * ARCS + jn + STEPS]!;
        if (_pid[kn] !== _pid[kn]) askSkipped(hub, axes, skip, kn, out);
        if (_pid[kn] === _pid[kb]) continue;
        const r = edgeCross(_fx[kb]!, _fy[kb]!, _fz[kb]!, _fx[kn]!, _fy[kn]!, _fz[kn]!, x + axes[0]! * lx, y + axes[1]! * lx, z + axes[2]! * lx, rad, y, skip, _pid[kb]!);
        if (r > out[C_H]!) take(out, EDGE_HIT, r, kb);
      }
    }
  }
  live.topCap = Infinity;
  _pq[PQ_MOUNT] = 0;
  _pq[PQ_VX] = 0;
  _pq[PQ_VZ] = 0;
  out[C_TOUCH] = out[C_H]!;
}
