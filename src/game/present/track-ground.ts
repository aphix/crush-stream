import * as THREE from "three";
import { SURFACE } from "../world/constants.ts";
import { clamp } from "../kernel/scalar.ts";
import { MAT, MATERIALS } from "../kernel/material-ids.ts";
import { SURFACE_IDS, SURFACES, type SurfaceId } from "../world/catalog.ts";
import { TILE } from "./prefabs.ts";
import { CELL as NODE, type Track, type TrackGround, type TrackPath } from "../world/track.ts";
import { paintGrid } from "../world/terrain.ts";
import { TERRAIN_SPAN } from "../world/terrain-cells.ts";
import { sampleStep, surfY } from "../world/track-sections.ts";
import type { GroundLevel } from "../scenes/ground-stack.ts";
import {
  BLACK, BLOCK, CHEQUER, FLAT_TOL, KERB_CURV, KERB_FILL, KERB_LIFT, KERB_WIDTH, MARK_LIFT, Mesher, PAVED,
  RED, ROAD_LIFT, ROAD_ON_TERRAIN_SHADE, RoadIndex, sampleAt, SKIRT_RADIUS, cellMaterial, surfaceHex, texClass, WHITE,
} from "./track-mesh.ts";
import { detCos, detSin } from "../kernel/physics-core.js";

/** How far (m) past the farthest scatter the terrain extends beyond the track's bounds. */
const SCATTER_PAD = 40;
/** The same past the last street drawn beyond a course: the row of houses across it stands on it. */
const BEYOND_PAD = 32;

/** Edge (m) of a drawn terrain cell; a fine cell (`TerrainCells`) is drawn as four of half this edge, one baked node. */
const CELL = TERRAIN_SPAN * NODE;

/** Track art on the ground: terrain with its far skirt, road / runoff ribbons, markings and kerbs. */

/** A deck span this far (m) over the terrain under it is clear of what it crosses; nearer the ground (its ramp ends) it is ground like any other. */
const BRIDGE_CLEAR = 2;
const bridges = new WeakMap<TrackPath, Uint8Array>();

/** Per sample of `p`: 1 where it is a bridge, a deck span at least `BRIDGE_CLEAR` over the terrain under it. */
function bridgeSamples(ground: TrackGround, p: TrackPath): Uint8Array {
  let b = bridges.get(p);
  if (!b) {
    b = new Uint8Array(p.count);
    for (let k = 0; k < p.count; k++) if (p.deck[k] && p.y[k]! - ground.heightAt(p.x[k]!, p.z[k]!, -Infinity) >= BRIDGE_CLEAR) b[k] = 1;
    bridges.set(p, b);
  }
  return b;
}

/**
 * Columns across a dished road's strip: a column's chord stands `dish / DISH_COLS²` over the parabola (7 mm at 1 m of dish), and
 * where two dished roads cross, a 2 m column across their ground's ridge sits at most 0.12 m under it.
 */
const DISH_COLS = 12;

/** Columns across `p`'s road strip: one on a flat road, `DISH_COLS` on a path dished anywhere (one count per path, so its quads join). */
function roadCols(p: TrackPath): number {
  return p.dish.some((d) => d > 0) ? DISH_COLS : 1;
}

/** Chunk side in blocks (128 m): the terrain draws chunk by chunk (`TerrainBatch`), so three culls the ones out of view. */
const CHUNK = 16;
/** A chunk draws its far mesh past this flat distance (m) from the camera to its nearest point, its near one again FAR_HOLD m inside it. */
const FAR_RING = 240;
const FAR_HOLD = 16;
/** Edge (m) of the far mesh's coarse cells: a block that does not fit one quad is drawn in cells this wide when it fits within FAR_TOL. */
const FAR_CELL = 4;
/** A far-mesh block's two triangles stay this close (m) to every cell height they cover: about a pixel at FAR_RING on a phone. */
const FAR_TOL = 0.2;

/** A merged rectangle is one plane: its vertices under a ribbon stay within this (m) of it, well under the lift of a road laid over it (`planeTol`), and a level block's within this of its first corner's height (`planeOf`). */
const MERGE_TOL = 0.002;
/** Most blocks a side of a merged rectangle: bounds a quad's size (32 m) so a camera on the ground never stands under a 100 m triangle. */
const MERGE_BLOCKS = 4;

/** The terrain cut into square chunks of CHUNK blocks: each one's xz box and where it starts in the near and far meshes. */
type TerrainChunks = {
  /** The far mesh: the near one with every block clear of roads that fits within FAR_TOL drawn as one quad. */
  coarse: Mesher;
  /** minX, minZ, maxX, maxZ per chunk. */
  box: Float32Array;
  /**
   * First vertex and first index of chunk c at [2c] and [2c + 1], and one more entry closing the last chunk: in the near
   * mesh (the terrain layer's own, its far skirt after the chunks) and in `coarse`.
   */
  fineAt: Int32Array;
  coarseAt: Int32Array;
};

/** The terrain's cell grid over the course and its margin: its corner, size in blocks and cells, and per cell the height, the drawn surface and the path covering it. */
type TerrainGrid = {
  x0: number;
  z0: number;
  bx: number;
  bz: number;
  per: number;
  nx: number;
  terrain: number;
  tile: number;
  h: Float32Array;
  col: Uint8Array;
  cov: Int16Array;
  /** Per cell, indexed like the vertices: 1 where the ground reads it as four unit cells (`TerrainCells.fine`), and how far (m) its two triangles pass its other nodes. */
  fine: Uint8Array;
  miss: Float32Array;
};

/** The world box (m) the terrain is drawn over: the course and `margin` round it, and `BEYOND_PAD` round the streets drawn past it (`beyond`). */
function terrainBox(track: Track, margin: number, beyond: readonly TrackPath[]): { x0: number; z0: number; x1: number; z1: number } {
  const { minX, minZ, maxX, maxZ } = track.bounds;
  const ends = beyond.flatMap((p) => [0, p.count - 1].map((k) => ({ x: p.x[k]!, z: p.z[k]! })));
  return {
    x0: Math.min(minX - margin, ...ends.map(({ x }) => x - BEYOND_PAD)),
    z0: Math.min(minZ - margin, ...ends.map(({ z }) => z - BEYOND_PAD)),
    x1: Math.max(maxX + margin, ...ends.map(({ x }) => x + BEYOND_PAD)),
    z1: Math.max(maxZ + margin, ...ends.map(({ z }) => z + BEYOND_PAD)),
  };
}

function sampleTerrain(track: Track, ground: TrackGround, index: RoadIndex, beyond: readonly TrackPath[]): TerrainGrid {
  const far = Math.max(60, ...track.json.scatter.map((s) => s.far));
  const margin = Math.max(80, far + SCATTER_PAD);
  const drawn = terrainBox(track, margin, beyond);
  const x0 = Math.floor(drawn.x0 / BLOCK) * BLOCK;
  const z0 = Math.floor(drawn.z0 / BLOCK) * BLOCK;
  const bx = Math.ceil((drawn.x1 - x0) / BLOCK);
  const bz = Math.ceil((drawn.z1 - z0) / BLOCK);
  const per = BLOCK / CELL;
  const nx = bx * per + 1;
  const nz = bz * per + 1;
  const terrain = SURFACE_IDS.indexOf(track.json.environment.terrain);
  const tile = TILE[texClass(terrain)];
  const cells = ground.terrainCells;
  const h = new Float32Array(nx * nz);
  const surf = new Uint8Array(nx * nz);
  const cov = new Int16Array(nx * nz);
  const fine = new Uint8Array(nx * nz);
  const miss = new Float32Array(nx * nz);
  // This grid's first vertex in the baked nodes and in the baked drawn cells (whole numbers: both start on even metres).
  const nodeU = (x0 - ground.minX) / NODE;
  const nodeV = (z0 - ground.minZ) / NODE;
  const cellU = (nodeU - cells.fromU) / TERRAIN_SPAN;
  const cellV = (nodeV - cells.fromV) / TERRAIN_SPAN;
  for (let j = 0; j < nz; j++) {
    for (let i = 0; i < nx; i++) {
      const x = x0 + i * CELL;
      const z = z0 + j * CELL;
      const c = j * nx + i;
      const gi = nodeU + i * TERRAIN_SPAN;
      const gj = nodeV + j * TERRAIN_SPAN;
      const baked = gi >= 0 && gj >= 0 && gi < ground.nx && gj < ground.nz;
      // The ground layer (−∞ hint): bridge decks are drawn as decks, the terrain stays under them. On the baked nodes, the heights the ground reads.
      h[c] = baked ? cells.drawn[gj * ground.nx + gi]! : ground.heightAt(x, z, -Infinity);
      surf[c] = ground.surfaceIndex(x, z, -Infinity);
      cov[c] = index.coveredBy(x, z, 0.5);
      const ci = i + cellU;
      const cj = j + cellV;
      if (ci >= 0 && cj >= 0 && ci < cells.cols && cj < cells.rows) {
        fine[c] = cells.fine[cj * cells.cols + ci]!;
        miss[c] = cells.miss[cj * cells.cols + ci]!;
      }
    }
  }
  if (beyond.length > 0) paintGrid(track.json.environment.beyond!.paint, surf, terrain, x0, z0, nx, CELL);
  const bare = (i: number, j: number) => i < 0 || j < 0 || i >= nx || j >= nz || surf[j * nx + i] === terrain;
  // Road / runoff patches shrink by one cell, so 2 m triangles never smear their colour past the
  // ribbons that cover them; uncovered patches (open shortcut ends) still show.
  const col = new Uint8Array(nx * nz);
  for (let j = 0; j < nz; j++) {
    for (let i = 0; i < nx; i++) {
      const c = j * nx + i;
      col[c] = bare(i - 1, j) || bare(i + 1, j) || bare(i, j - 1) || bare(i, j + 1) ? terrain : surf[c]!;
    }
  }
  return { x0, z0, bx, bz, per, nx, terrain, tile, h, col, cov, fine, miss };
}

/** A cell wholly under one path's ribbon is not drawn. */
function dropped(g: TerrainGrid, i: number, j: number): boolean {
  const c = j * g.nx + i;
  const a = g.cov[c]!;
  return a >= 0 && g.cov[c + 1] === a && g.cov[c + g.nx] === a && g.cov[c + g.nx + 1] === a;
}

/** Block kind: 0 hidden, 1 one quad (flat, one colour all over: bare terrain or a painted lawn, no fine cell), 2 split into cells. */
function blockKinds(g: TerrainGrid): Uint8Array {
  const { bx, bz, per, nx, terrain, h, col, cov, fine } = g;
  const kind = new Uint8Array(bx * bz);
  for (let bj = 0; bj < bz; bj++) {
    for (let bi = 0; bi < bx; bi++) {
      const i0 = bi * per;
      const j0 = bj * per;
      let drops = 0;
      let fines = 0;
      for (let v = 0; v < per; v++) {
        for (let u = 0; u < per; u++) {
          if (dropped(g, i0 + u, j0 + v)) drops++;
          fines += fine[(j0 + v) * nx + i0 + u]!;
        }
      }
      if (drops === per * per) continue;
      const h00 = h[j0 * nx + i0]!;
      const blockColour = col[j0 * nx + i0];
      const painted = blockColour !== terrain;
      const h10 = h[j0 * nx + i0 + per]!;
      const h01 = h[(j0 + per) * nx + i0]!;
      const h11 = h[(j0 + per) * nx + i0 + per]!;
      let simple = drops === 0 && fines === 0;
      for (let v = 0; v <= per && simple; v++) {
        for (let u = 0; u <= per && simple; u++) {
          const c = (j0 + v) * nx + i0 + u;
          const a = h00 + (h10 - h00) * (u / per);
          const e = h01 + (h11 - h01) * (u / per);
          simple = col[c] === blockColour && !(painted && cov[c]! >= 0) && Math.abs(h[c]! - (a + (e - a) * (v / per))) <= FLAT_TOL;
        }
      }
      kind[bj * bx + bi] = simple ? 1 : 2;
    }
  }
  return kind;
}

/** Whether block (bi, bj) is on the rim of its chunk: it keeps its kind in the near and far meshes alike, so a near and a far chunk meet in the same edge. */
function isChunkEdge(bi: number, bj: number): boolean {
  return bi % CHUNK === 0 || bj % CHUNK === 0 || bi % CHUNK === CHUNK - 1 || bj % CHUNK === CHUNK - 1;
}

/** How far (m) vertex (i, j) may lie from a merged rectangle's plane: FLAT_TOL on open ground, MERGE_TOL under a ribbon, where a road laid ROAD_LIFT over the ground must not be buried. */
function planeTol(g: TerrainGrid, i: number, j: number): number {
  return g.cov[j * g.nx + i]! < 0 ? FLAT_TOL : MERGE_TOL;
}

/**
 * The plane of block (bi, bj): its first corner's height and the rise per cell along i and along j, flat when every vertex is
 * within MERGE_TOL of the first corner's height, else the plane through the first, the i-side and the j-side corners. Null when
 * a vertex of the block lies further from it than `planeTol`.
 */
function planeOf(g: TerrainGrid, bi: number, bj: number): readonly [number, number, number] | null {
  const { per, nx, h } = g;
  const first = bj * per * nx + bi * per;
  let level = true;
  for (let v = 0; v <= per && level; v++) {
    for (let u = 0; u <= per; u++) if (Math.abs(h[first + v * nx + u]! - h[first]!) > MERGE_TOL) level = false;
  }
  const plane = level ? ([h[first]!, 0, 0] as const) : ([h[first]!, (h[first + per]! - h[first]!) / per, (h[first + per * nx]! - h[first]!) / per] as const);
  for (let v = 0; v <= per; v++) {
    for (let u = 0; u <= per; u++) {
      if (Math.abs(h[first + v * nx + u]! - (plane[0] + plane[1] * u + plane[2] * v)) > planeTol(g, bi * per + u, bj * per + v)) return null;
    }
  }
  return plane;
}

/** Rectangles of cells drawn as one quad: `width` / `depth` (cells) set at a rectangle's first cell, `covered` on the others (indexed like the grid's vertices). */
type MergedCells = { width: Uint8Array; depth: Uint8Array; covered: Uint8Array };

/** A mesh's quads as runs of (half-cell i, half-cell j, half-cells wide, half-cells deep), per chunk, and the half-cell points that are a corner of any of them (`wanted`, a row of `2 * nx - 1`). */
type TileLayer = { tiles: number[][]; wanted: Uint8Array };

/** What a block means to `mergeFlatCells`: not joinable, joinable off the chunk rims, or joinable on a chunk rim. */
const NOT_JOINABLE = 0;
const JOINABLE_INTERIOR = 1;
const JOINABLE_RIM = 2;

/**
 * Cells in one vertex colour merged greedily into rectangles: a flat lawn or road verge, or a gentle slope, is a few quads, and
 * only the cells on a colour's edge stay cells. Only blocks of kind 1 or 2 (`kinds`) that `planeOf` finds a plane for take part;
 * a rectangle lies on the plane of the block holding its first cell, every vertex within `planeTol` of it, and one stays inside
 * one chunk and on the rims or off them. The cells on a rim are told apart by `rimColours` (the near and far meshes'
 * colours in one number), so both meshes merge a rim alike and a near chunk and a far neighbour meet in the same corners.
 */
function mergeFlatCells(g: TerrainGrid, kinds: Uint8Array, colours: Uint8Array, rimColours: Uint16Array, fine: Uint8Array): MergedCells {
  const { bx, bz, per, nx, h } = g;
  const cellsX = bx * per;
  const cellsZ = bz * per;
  const width = new Uint8Array(nx * (cellsZ + 1));
  const depth = new Uint8Array(nx * (cellsZ + 1));
  const covered = new Uint8Array(nx * (cellsZ + 1));
  const joinable = new Uint8Array(bx * bz);
  /** Per block, its plane (`planeOf`) as three numbers: first corner's height, rise per cell along i, along j. */
  const planes = new Float64Array(bx * bz * 3);
  for (let bj = 0; bj < bz; bj++) {
    for (let bi = 0; bi < bx; bi++) {
      const b = bj * bx + bi;
      const plane = kinds[b] === 1 || kinds[b] === 2 ? planeOf(g, bi, bj) : null;
      if (!plane) continue;
      planes.set(plane, b * 3);
      joinable[b] = isChunkEdge(bi, bj) ? JOINABLE_RIM : JOINABLE_INTERIOR;
    }
  }
  /** The joinable kind of the cell at (i, j), NOT_JOINABLE when a rectangle already covers it. */
  const freeAt = (i: number, j: number) => (i < cellsX && j < cellsZ && covered[j * nx + i] === 0 && fine[j * nx + i] === 0 ? joinable[Math.floor(j / per) * bx + Math.floor(i / per)]! : NOT_JOINABLE);
  const colourAt = (i: number, j: number, region: number) => (region === JOINABLE_RIM ? rimColours : colours)[j * nx + i]!;
  /** Whether vertex (i, j) lies on the plane of block `b`. */
  const onPlane = (i: number, j: number, b: number) => {
    const y = planes[b * 3]! + planes[b * 3 + 1]! * (i - (b % bx) * per) + planes[b * 3 + 2]! * (j - Math.floor(b / bx) * per);
    return Math.abs(h[j * nx + i]! - y) <= planeTol(g, i, j);
  };
  const alike = (i: number, j: number, region: number, colour: number, b: number) => colourAt(i, j, region) === colour && onPlane(i, j, b);
  /** Per block, the rectangle (its first cell + 1) that last asked whether the block lies wholly on its plane, and the answer. */
  const askedBy = new Int32Array(bx * bz);
  const wholly = new Uint8Array(bx * bz);
  /**
   * Whether the cell at (i, j) can join the rectangle of block `b`'s plane started at cell `start`: free, and a block drawn as one
   * quad (kind 1) lies wholly on that plane, so a rectangle never takes only part of one and leaves the rest in cells.
   */
  const joins = (i: number, j: number, region: number, b: number, start: number) => {
    if (freeAt(i, j) !== region) return false;
    const cb = Math.floor(j / per) * bx + Math.floor(i / per);
    if (cb === b || kinds[cb] === 2) return true;
    if (askedBy[cb] !== start) {
      askedBy[cb] = start;
      wholly[cb] = 1;
      for (let v = 0; v <= per && wholly[cb]; v++) {
        for (let u = 0; u <= per; u++) if (!onPlane((cb % bx) * per + u, Math.floor(cb / bx) * per + v, b)) wholly[cb] = 0;
      }
    }
    return wholly[cb] === 1;
  };
  const mergeCells = MERGE_BLOCKS * per;
  const chunkCells = CHUNK * per;
  for (let j = 0; j < cellsZ; j++) {
    for (let i = 0; i < cellsX; i++) {
      const region = freeAt(i, j);
      if (region === NOT_JOINABLE) continue;
      const [tl, tr, bl, br] = [colourAt(i, j, region), colourAt(i + 1, j, region), colourAt(i, j + 1, region), colourAt(i + 1, j + 1, region)];
      const b = Math.floor(j / per) * bx + Math.floor(i / per);
      if (!alike(i, j, region, tl, b) || !alike(i + 1, j, region, tr, b) || !alike(i, j + 1, region, bl, b) || !alike(i + 1, j + 1, region, br, b)) continue;
      const start = j * cellsX + i + 1;
      const widthLimit = Math.min(mergeCells, chunkCells - (i % chunkCells));
      const depthLimit = Math.min(mergeCells, chunkCells - (j % chunkCells));
      let w = 1;
      let d = 1;
      if ((tl !== tr || tl !== bl) && dropped(g, i, j)) continue;
      if (tl === tr && bl === br) {
        // A row of cells under one colour along its top edge and one along its bottom edge (a colour's straight edge, or all one colour).
        while (w < widthLimit && joins(i + w, j, region, b, start) && alike(i + w + 1, j, region, tl, b) && alike(i + w + 1, j + 1, region, bl, b) && (tl === bl || !dropped(g, i + w, j))) w++;
        // Only a single colour all over grows deeper: a second row would need a vertex colour between the two.
        for (; tl === bl && d < depthLimit; d++) {
          let row = true;
          for (let u = 0; u < w && row; u++) row = joins(i + u, j + d, region, b, start) && alike(i + u, j + d + 1, region, tl, b);
          if (row) row = alike(i + w, j + d + 1, region, tl, b);
          if (!row) break;
        }
      } else if (tl === bl && tr === br) {
        while (d < depthLimit && joins(i, j + d, region, b, start) && alike(i, j + d + 1, region, tl, b) && alike(i + 1, j + d + 1, region, tr, b) && !dropped(g, i, j + d)) d++;
      }
      if (w * d === 1) continue;
      width[j * nx + i] = w;
      depth[j * nx + i] = d;
      for (let v = 0; v < d; v++) for (let u = 0; u < w; u++) if (u + v > 0) covered[(j + v) * nx + i + u] = 1;
    }
  }
  return { width, depth, covered };
}

/** The shader reads a triangle's material id from one corner (`flat`), so mixed corners are given the kept id (painted cell over terrain, hard over soil, else higher) through copies of their vertices. */
function oneClassATriangle(m: Mesher, from: number, terrainClass: number): void {
  const cls = m.cls!;
  const rank = (id: number): number => (id === terrainClass ? 0 : MATERIALS[id]![1] === MAT.SOIL ? 1 : 2) * 1000 + id;
  const copies = new Map<number, number>();
  for (let t = from; t < m.idx.length; t += 3) {
    const a = cls[m.idx[t]!]!;
    const b = cls[m.idx[t + 1]!]!;
    const c = cls[m.idx[t + 2]!]!;
    if (a === b && b === c) continue;
    const keep = rank(a) >= rank(b) ? (rank(a) >= rank(c) ? a : c) : rank(b) >= rank(c) ? b : c;
    for (let k = t; k < t + 3; k++) {
      const v = m.idx[k]!;
      if (cls[v] === keep) continue;
      const key = v * 1000 + keep;
      let copy = copies.get(key);
      if (copy === undefined) {
        copy = m.pos.length / 3;
        m.pos.push(m.pos[v * 3]!, m.pos[v * 3 + 1]!, m.pos[v * 3 + 2]!);
        m.nrm.push(m.nrm[v * 3]!, m.nrm[v * 3 + 1]!, m.nrm[v * 3 + 2]!);
        m.col.push(m.col[v * 3]!, m.col[v * 3 + 1]!, m.col[v * 3 + 2]!);
        m.uv.push(m.uv[v * 2]!, m.uv[v * 2 + 1]!);
        cls.push(keep);
        copies.set(key, copy);
      }
      m.idx[k] = copy;
    }
  }
}

const asphaltOf = (track: Track): number => track.json.environment.asphalt ?? SURFACES.asphalt.color;

function buildTerrain(track: Track, ground: TrackGround, index: RoadIndex, beyond: readonly TrackPath[]): { m: Mesher; chunks: TerrainChunks } {
  const m = new Mesher(0);
  const asphalt = asphaltOf(track);
  const g = sampleTerrain(track, ground, index, beyond);
  const { x0, z0, bx, bz, per, nx, terrain, tile, h, col } = g;
  const terrainClass = cellMaterial(terrain, terrain);
  const nz = bz * per + 1;
  const FAR_STEP = FAR_CELL / CELL;
  const kind = blockKinds(g);
  /** Cells between a block's vertices, by kind: 0 hidden, 1 one quad, 2 split into cells, 3 split into `FAR_CELL` m cells (far mesh only). */
  const STEP = [0, per, 1, FAR_STEP];
  /**
   * Height of the vertex at cell (u, v) of block (bi, bj) as `kinds` draws the blocks: on the edge it shares with a
   * coarser block, that block's edge height (linear between its vertices), so no crack opens.
   */
  const vertexY = (kinds: Uint8Array, bi: number, bj: number, u: number, v: number) => {
    const i = bi * per + u;
    const j = bj * per + v;
    const onU = (u === 0 || u === per) && v !== 0 && v !== per;
    const onV = (v === 0 || v === per) && u !== 0 && u !== per;
    const ni = onU ? bi + (u === 0 ? -1 : 1) : bi;
    const nj = onV ? bj + (v === 0 ? -1 : 1) : bj;
    const t = (onU || onV) && ni >= 0 && nj >= 0 && ni < bx && nj < bz ? STEP[kinds[nj * bx + ni]!]! : 0;
    const along = onU ? v : u;
    if (t <= 1 || along % t === 0) return h[j * nx + i]!;
    const a = along - (along % t);
    const ya = onU ? h[(j - along + a) * nx + i]! : h[j * nx + i - along + a]!;
    const yb = onU ? h[(j - along + a + t) * nx + i]! : h[j * nx + i - along + a + t]!;
    return ya + (yb - ya) * ((along - a) / t);
  };
  /** Whether block (bi, bj), drawn among `kinds` in quads `s` cells wide, stays within FAR_TOL of every cell height. */
  const fits = (kinds: Uint8Array, bi: number, bj: number, s: number) => {
    for (let v = 0; v <= per; v++) {
      for (let u = 0; u <= per; u++) {
        // The quad holding (u, v); its triangles meet on the diagonal from its (s, 0) corner to its (0, s) one (`Mesher.quad`).
        const qu = Math.min(u - (u % s), per - s);
        const qv = Math.min(v - (v % s), per - s);
        const fu = u - qu;
        const fv = v - qv;
        const y00 = vertexY(kinds, bi, bj, qu, qv);
        const y10 = vertexY(kinds, bi, bj, qu + s, qv);
        const y01 = vertexY(kinds, bi, bj, qu, qv + s);
        const y11 = vertexY(kinds, bi, bj, qu + s, qv + s);
        const y = fu + fv <= s ? y00 + ((y10 - y00) * fu + (y01 - y00) * fv) / s : y11 + ((y01 - y11) * (s - fu) + (y10 - y11) * (s - fv)) / s;
        if (Math.abs(h[(bj * per + v) * nx + bi * per + u]! - y) > FAR_TOL) return false;
      }
    }
    return true;
  };
  /** Whether no road is on or near block (bi, bj): one colour all over and no ribbon within a cell of it. */
  const clear = (bi: number, bj: number) => {
    const i0 = bi * per;
    const j0 = bj * per;
    for (let v = 0; v <= per; v++) {
      for (let u = 0; u <= per; u++) {
        if (col[(j0 + v) * nx + i0 + u] !== col[j0 * nx + i0]) return false;
        if (index.coveredBy(x0 + (i0 + u) * CELL, z0 + (j0 + v) * CELL, -CELL) >= 0) return false;
      }
    }
    return true;
  };
  // The far mesh: a split block clear of roads and of fine cells draws as one quad, or else in 4 m cells, when that stays within
  // FAR_TOL of every cell height. Blocks on a chunk's edge keep their kind, so both meshes draw a chunk's seam alike
  // and a near chunk never cracks against a far neighbour. A 4 m block's fit reads its one-quad neighbours' edges.
  const hasFine = (bi: number, bj: number) => {
    for (let v = 0; v < per; v++) for (let u = 0; u < per; u++) if (g.fine[(bj * per + v) * nx + bi * per + u]) return true;
    return false;
  };
  const farKind = kind.slice();
  for (let bj = 0; bj < bz; bj++) {
    for (let bi = 0; bi < bx; bi++) {
      if (isChunkEdge(bi, bj) || kind[bj * bx + bi] !== 2 || !clear(bi, bj) || hasFine(bi, bj)) continue;
      farKind[bj * bx + bi] = fits(farKind, bi, bj, per) ? 1 : 3;
    }
  }
  for (let b = 0; b < bx * bz; b++) {
    if (farKind[b] === 3 && !fits(farKind, b % bx, Math.floor(b / bx), FAR_STEP)) farKind[b] = 2;
  }
  /** The far mesh's vertex colours: under a ribbon the bare terrain's, since the ribbon covers it, so a block beside a road is one colour. */
  const farCol = col.map((c, k) => (g.cov[k]! >= 0 ? terrain : c));
  /** Whether a block beside block (bi, bj) is simplified in the far mesh, so (bi, bj)'s edge with it is eased onto that block's edge (`vertexY`). */
  const besideSimplified = (bi: number, bj: number) =>
    [[1, 0], [-1, 0], [0, 1], [0, -1]].some(([di, dj]) => {
      const ni = bi + di!;
      const nj = bj + dj!;
      return ni >= 0 && nj >= 0 && ni < bx && nj < bz && (farKind[nj * bx + ni] === 1 || farKind[nj * bx + ni] === 3);
    });
  /**
   * The cells the far mesh draws fine: those on a chunk's rim, where both meshes must draw the seam alike, and inside a chunk those whose miss the far
   * mesh's tolerance cannot hide (a merged rectangle lies FLAT_TOL off the cell's triangles already) or whose block edge is eased.
   */
  const farFine = Uint8Array.from(g.fine, (isFine, c) => {
    if (!isFine) return 0;
    const bi = Math.floor((c % nx) / per);
    const bj = Math.floor(Math.floor(c / nx) / per);
    return isChunkEdge(bi, bj) || g.miss[c]! > FAR_TOL - FLAT_TOL || besideSimplified(bi, bj) ? 1 : 0;
  });
  const n = new THREE.Vector3();
  const bakedY = ground.terrainCells.drawn;
  // The grid's first vertex in the baked nodes (whole numbers: both start on even metres), and a half-cell is one node.
  const nodeU = (x0 - ground.minX) / NODE;
  const nodeV = (z0 - ground.minZ) / NODE;
  const cellFine = (fine: Uint8Array, i: number, j: number) => i >= 0 && j >= 0 && i < nx - 1 && j < nz - 1 && fine[j * nx + i] === 1;
  /**
   * Height of the vertex at half-cell (i2, j2), not a cell's corner: a fine cell's centre as baked; the middle of an edge as baked where the
   * cells on both sides are fine, else on the other cell's edge (the mean of the edge's corners), as `bakeTerrainCells` has it.
   */
  const halfY = (kinds: Uint8Array, fine: Uint8Array, i2: number, j2: number) => {
    const i = i2 >> 1;
    const j = j2 >> 1;
    const baked = bakedY[(nodeV + j2) * ground.nx + nodeU + i2]!;
    if ((i2 & 1) === 1 && (j2 & 1) === 1) return baked;
    if ((i2 & 1) === 1) return cellFine(fine, i, j - 1) && cellFine(fine, i, j) ? baked : (pointY(kinds, i, j) + pointY(kinds, i + 1, j)) / 2;
    return cellFine(fine, i - 1, j) && cellFine(fine, i, j) ? baked : (pointY(kinds, i, j) + pointY(kinds, i, j + 1)) / 2;
  };
  /** Colour of the vertex at half-cell (i2, j2): its cell's corners' colour where they agree, else the bare terrain's (a ribbon covers the rest). */
  const colourAt = (colours: Uint8Array, i2: number, j2: number) => {
    const k = (j2 >> 1) * nx + (i2 >> 1);
    const a = colours[k]!;
    const b = colours[k + (i2 & 1)]!;
    const c = colours[k + (j2 & 1) * nx]!;
    const d = colours[k + (i2 & 1) + (j2 & 1) * nx]!;
    return a === b && a === c && a === d ? a : terrain;
  };
  const vert = (out: Mesher, colours: Uint8Array, kinds: Uint8Array, fine: Uint8Array, i2: number, j2: number) => {
    const x = x0 + i2 * NODE;
    const z = z0 + j2 * NODE;
    const corner = (i2 & 1) === 0 && (j2 & 1) === 0;
    const surface = colourAt(colours, i2, j2);
    const id = out.v(x, corner ? pointY(kinds, i2 >> 1, j2 >> 1) : halfY(kinds, fine, i2, j2), z, surfaceHex(surface, asphalt), x / tile, z / tile, 1, cellMaterial(surface, terrain));
    ground.normalAt(x, z, n, -Infinity);
    out.normal(id, n.x, n.y, n.z);
    return id;
  };
  const coarse = new Mesher(0);
  const rimColours = Uint16Array.from(col, (colour, k) => colour | (farCol[k]! << 8));
  const nearMerged = mergeFlatCells(g, kind, col, rimColours, g.fine);
  const farMerged = mergeFlatCells(g, farKind, farCol, rimColours, farFine);
  /** Height of lattice point (i, j) as `kinds` draws the blocks around it: the finest block decides, since its edge follows the coarser block beside it. */
  const pointY = (kinds: Uint8Array, i: number, j: number) => {
    let finest = -1;
    let finestStep = Infinity;
    for (let bj = Math.max(0, Math.ceil(j / per) - 1); bj <= Math.min(bz - 1, Math.floor(j / per)); bj++) {
      for (let bi = Math.max(0, Math.ceil(i / per) - 1); bi <= Math.min(bx - 1, Math.floor(i / per)); bi++) {
        const step = STEP[kinds[bj * bx + bi]!]!;
        if (step === 0 || step >= finestStep) continue;
        finest = bj * bx + bi;
        finestStep = step;
      }
    }
    if (finest < 0) return h[j * nx + i]!;
    const bi = finest % bx;
    const bj = Math.floor(finest / bx);
    return vertexY(kinds, bi, bj, i - bi * per, j - bj * per);
  };
  /** Whether the baked point at half-cell (i2, j2) is under a ribbon, as `index` says (`TerrainGrid.cov` at a cell's corners); read once. */
  let halfCov: Int16Array | null = null;
  const covAt = (i2: number, j2: number) => {
    if ((i2 & 1) === 0 && (j2 & 1) === 0) return g.cov[(j2 >> 1) * nx + (i2 >> 1)]!;
    halfCov ??= new Int16Array((2 * nx - 1) * (2 * nz - 1)).fill(-2);
    const k = j2 * (2 * nx - 1) + i2;
    if (halfCov[k] === -2) halfCov[k] = index.coveredBy(x0 + i2 * NODE, z0 + j2 * NODE, 0.5);
    return halfCov[k]!;
  };
  /** Whether the unit cell at half-cell (i2, j2) is wholly under one path's ribbon (`dropped`, for a fine cell's quarter). */
  const unitDropped = (i2: number, j2: number) => {
    const a = covAt(i2, j2);
    return a >= 0 && covAt(i2 + 1, j2) === a && covAt(i2, j2 + 1) === a && covAt(i2 + 1, j2 + 1) === a;
  };
  /**
   * The quads of blocks [bi0, bi1) x [bj0, bj1) as `kinds`, `merged` and `fine` have them, as runs of (half-cell i, half-cell j, half-cells wide,
   * half-cells deep): an untouched block in quads STEP wide, a block a merge touched in cells and merged rectangles, a fine cell in its four unit cells.
   */
  const chunkTiles = (kinds: Uint8Array, merged: MergedCells, fine: Uint8Array, bi0: number, bj0: number, bi1: number, bj1: number) => {
    const tiles: number[] = [];
    for (let bj = bj0; bj < bj1; bj++) {
      for (let bi = bi0; bi < bi1; bi++) {
        const blockStep = STEP[kinds[bj * bx + bi]!]!;
        if (blockStep === 0) continue;
        const i0 = bi * per;
        const j0 = bj * per;
        let touched = false;
        for (let v = 0; v < per && !touched; v++) {
          for (let u = 0; u < per; u++) touched ||= merged.width[(j0 + v) * nx + i0 + u]! > 0 || merged.covered[(j0 + v) * nx + i0 + u] === 1;
        }
        const step = touched ? 1 : blockStep;
        for (let v = 0; v < per; v += step) {
          for (let u = 0; u < per; u += step) {
            const c = (j0 + v) * nx + i0 + u;
            if (merged.covered[c]) continue;
            const i2 = 2 * (i0 + u);
            const j2 = 2 * (j0 + v);
            if (merged.width[c]! > 0) tiles.push(i2, j2, 2 * merged.width[c]!, 2 * merged.depth[c]!);
            else if (fine[c]) {
              for (let b = 0; b < 2; b++) for (let a = 0; a < 2; a++) if (!unitDropped(i2 + a, j2 + b)) tiles.push(i2 + a, j2 + b, 1, 1);
            } else if (!dropped(g, i0 + u, j0 + v)) tiles.push(i2, j2, 2 * step, 2 * step);
          }
        }
      }
    }
    return tiles;
  };
  /**
   * Triangles between two edge chains that run out from `apex` (vertex ids, nearest first), each point meeting the other chain
   * at the nearest rung. Wound as `Mesher.quad` winds a corner's triangle when `along` runs +z and `across` +x (or both turned half a circle).
   */
  const addStrip = (out: Mesher, apex: number, along: number[], across: number[]) => {
    out.idx.push(apex, along[0]!, across[0]!);
    let a = 1;
    let b = 1;
    while (a < along.length || b < across.length) {
      if (b === across.length || (a < along.length && a * across.length <= b * along.length)) {
        out.idx.push(along[a - 1]!, along[a]!, across[b - 1]!);
        a++;
      } else {
        out.idx.push(along[a - 1]!, across[b]!, across[b - 1]!);
        b++;
      }
    }
  };
  const cx = Math.ceil(bx / CHUNK);
  const cz = Math.ceil(bz / CHUNK);
  /** Blocks [bi0, bi1) x [bj0, bj1) of chunk c. */
  const chunkBlocks = (c: number) => {
    const bi0 = (c % cx) * CHUNK;
    const bj0 = Math.floor(c / cx) * CHUNK;
    return [bi0, bj0, Math.min(bx, bi0 + CHUNK), Math.min(bz, bj0 + CHUNK)] as const;
  };
  /** Every chunk's tiles as `kinds`, `merged` and `fine` have them, and `wanted`: 1 on each half-cell point that is a corner of any tile. */
  const layerTiles = (kinds: Uint8Array, merged: MergedCells, fine: Uint8Array) => {
    const wanted = new Uint8Array((2 * nx - 1) * (2 * bz * per + 1));
    const tiles = Array.from({ length: cx * cz }, (_, c) => chunkTiles(kinds, merged, fine, ...chunkBlocks(c)));
    for (const run of tiles) {
      for (let k = 0; k < run.length; k += 4) {
        const first = run[k + 1]! * (2 * nx - 1) + run[k]!;
        const last = first + run[k + 3]! * (2 * nx - 1) + run[k + 2]!;
        wanted[first] = wanted[first + run[k + 2]!] = wanted[last - run[k + 2]!] = wanted[last] = 1;
      }
    }
    return { tiles, wanted };
  };
  const ids = new Int32Array((2 * CHUNK * per + 1) ** 2);
  /**
   * Chunk c's tiles into `out`, with no T-junction: a tile's edge runs through every half-cell point that is a corner of a tile
   * beside it (a coarse cell's edge through a fine neighbour's edge middle), so both sides draw the same segments and a point has one height. A chunk's rim tiles are the same in the near and
   * far meshes (`mergeFlatCells`), so a near chunk and a far neighbour have the same corners along their seam.
   */
  const addChunk = (out: Mesher, colours: Uint8Array, kinds: Uint8Array, fine: Uint8Array, layer: TileLayer, c: number) => {
    const [bi0, bj0] = chunkBlocks(c);
    const tiles = layer.tiles[c]!;
    const i0 = 2 * bi0 * per;
    const j0 = 2 * bj0 * per;
    ids.fill(-1);
    const vertexAt = (i: number, j: number) => {
      const k = (j - j0) * (2 * CHUNK * per + 1) + i - i0;
      if (ids[k]! < 0) ids[k] = vert(out, colours, kinds, fine, i, j);
      return ids[k]!;
    };
    /** The vertex ids from (i, j) `cells` half-cells on towards (di, dj): every corner of a tile beside the edge on the way, then the end. */
    const chain = (i: number, j: number, di: number, dj: number, cells: number) => {
      const run: number[] = [];
      for (let s = 1; s <= cells; s++) if (s === cells || layer.wanted[(j + dj * s) * (2 * nx - 1) + i + di * s]) run.push(vertexAt(i + di * s, j + dj * s));
      return run;
    };
    for (let k = 0; k < tiles.length; k += 4) {
      const [i, j, w, d] = [tiles[k]!, tiles[k + 1]!, tiles[k + 2]!, tiles[k + 3]!];
      // Rows run +z (ahead), columns +x: +x is left of +z. The quad splits along its (+x, +z) diagonal, a corner's triangle each side of it.
      addStrip(out, vertexAt(i, j), chain(i, j, 0, 1, d), chain(i, j, 1, 0, w));
      addStrip(out, vertexAt(i + w, j + d), chain(i + w, j + d, 0, -1, d), chain(i + w, j + d, -1, 0, w));
    }
  };
  const nearLayer = layerTiles(kind, nearMerged, g.fine);
  const farLayer = layerTiles(farKind, farMerged, farFine);
  const box = new Float32Array(cx * cz * 4);
  const fineAt = new Int32Array(cx * cz * 2 + 2);
  const coarseAt = new Int32Array(cx * cz * 2 + 2);
  const mark = (c: number) => {
    fineAt[c * 2] = m.pos.length / 3;
    fineAt[c * 2 + 1] = m.idx.length;
    coarseAt[c * 2] = coarse.pos.length / 3;
    coarseAt[c * 2 + 1] = coarse.idx.length;
  };
  for (let c = 0; c < cx * cz; c++) {
    mark(c);
    const [bi0, bj0, bi1, bj1] = chunkBlocks(c);
    box.set([x0 + bi0 * BLOCK, z0 + bj0 * BLOCK, x0 + bi1 * BLOCK, z0 + bj1 * BLOCK], c * 4);
    addChunk(m, col, kind, g.fine, nearLayer, c);
    oneClassATriangle(m, fineAt[c * 2 + 1]!, terrainClass);
    addChunk(coarse, farCol, farKind, farFine, farLayer, c);
    oneClassATriangle(coarse, coarseAt[c * 2 + 1]!, terrainClass);
  }
  mark(cx * cz);
  addSkirt(m, ground, x0, z0, bx, bz, terrain, tile, asphalt);
  return { m, chunks: { coarse, box, fineAt, coarseAt } };
}

/** Far skirt: an annulus under the terrain grid's edge out to the horizon, just below the base terrain. */
function addSkirt(m: Mesher, ground: TrackGround, x0: number, z0: number, bx: number, bz: number, surface: number, tile: number, asphalt: number): void {
  const cx = x0 + (bx * BLOCK) / 2;
  const cz = z0 + (bz * BLOCK) / 2;
  const inner = (Math.min(bx, bz) * BLOCK) / 2;
  const rings = 10;
  const seg = 72;
  const first = m.pos.length / 3;
  for (let r = 0; r <= rings; r++) {
    const rad = inner * Math.pow(SKIRT_RADIUS / inner, r / rings);
    for (let s = 0; s < seg; s++) {
      const a = (s / seg) * Math.PI * 2;
      const x = cx + detSin(a) * rad;
      const z = cz + detCos(a) * rad;
      m.v(x, ground.base(x, z) - 0.25, z, surfaceHex(surface, asphalt), x / tile, z / tile, 1, cellMaterial(surface, surface));
    }
  }
  for (let r = 0; r < rings; r++) {
    for (let s = 0; s < seg; s++) {
      const a = first + r * seg + s;
      const b2 = first + r * seg + ((s + 1) % seg);
      // Outward is ahead; the next angle (+z turning to +x) lies to its left.
      m.quad(a, b2, a + seg, b2 + seg);
    }
  }
}

/** Ribbon meshers by kind, surface whether the section is on a bridge deck (a deck's top is its own base-level mesh), and whether it is in a tunnel. */
type Ribbons = Map<string, { kind: "road" | "runoff"; surface: number; deck: boolean; isIndoors: boolean; m: Mesher }>;

/** Road and runoff strips of `p` (smooth along the path, one mesher per kind + surface); a road strip on the terrain's own surface (`terrain`) is drawn at `ROAD_ON_TERRAIN_SHADE`. */
function addRibbons(out: Ribbons, p: TrackPath, secs: readonly number[], ground: TrackGround, lift: number, terrain: number, asphalt: number): void {
  const n = secs.length;
  const last = p.closed ? n : n - 1;
  const bridge = bridgeSamples(ground, p);
  // Strip 0: road [−half, half]; 1: left runoff; 2: right runoff.
  const span = (strip: number, k: number): [number, number] => {
    const h = p.half[k]!;
    return strip === 0 ? [-h, h] : strip === 1 ? [h, h + p.runL[k]!] : [-h - p.runR[k]!, -h];
  };
  const cols = roadCols(p);
  const ds = sampleStep(p);
  // Mud's ruts run along the road: v is arc length, a whole number of tiles round a loop so the start line has no seam.
  const along = p.closed ? p.length / Math.max(1, Math.round(p.length / TILE.mud)) : TILE.mud;
  for (let strip = 0; strip < 3; strip++) {
    const across = strip === 0 ? cols : 1;
    let prev = "";
    let pa: number[] = [];
    for (let i = 0; i < last; i++) {
      const k = secs[i]!;
      const k2 = secs[(i + 1) % n]!;
      const width = strip === 1 ? p.runL[k]! : strip === 2 ? p.runR[k]! : 1;
      if (width <= 0) {
        prev = "";
        continue;
      }
      const sid = strip === 0 ? p.surface[k]! : p.runSurface[k]!;
      const kind = strip === 0 ? "road" : "runoff";
      const deck = bridge[k] === 1;
      const isIndoors = p.tunnel[k] === 1;
      const key = `${kind}:${sid}:${deck ? "deck" : ""}:${isIndoors ? "indoors" : ""}`;
      let found = out.get(key);
      if (!found) {
        found = { kind, surface: sid, deck, isIndoors, m: new Mesher(SURFACES[SURFACE_IDS[sid]!].ribbon) };
        out.set(key, found);
      }
      const r = found;
      const tile = TILE[texClass(sid)];
      const mud = SURFACE_IDS[sid] === SURFACE.mud;
      const edge = (at: number, s: number): number[] => {
        const [l0, l1] = span(strip, at);
        const ids: number[] = [];
        for (let c = 0; c <= across; c++) {
          const lat = c === across ? l1 : l0 + (l1 - l0) * (c / across);
          const x = p.x[at]! + p.tz[at]! * lat;
          const z = p.z[at]! - p.tx[at]! * lat;
          const shade = strip === 0 && sid === terrain ? ROAD_ON_TERRAIN_SHADE : 1;
          ids.push(r.m.v(x, surfY(ground, p, at, lat) + lift, z, surfaceHex(sid, asphalt), mud ? lat / TILE.mud : x / tile, mud ? s / along : z / tile, shade));
        }
        return ids;
      };
      if (key !== prev) pa = edge(k, k * ds);
      const ca = edge(k2, i + 1 === n ? p.length : k2 * ds);
      for (let c = 0; c < across; c++) r.m.quad(pa[c]!, pa[c + 1]!, ca[c]!, ca[c + 1]!);
      pa = ca;
      prev = key;
    }
  }
}

/** One path's ribbon as built (its section samples), so markings lie exactly on it. */
class RibbonSurface {
  readonly p: TrackPath;
  private readonly secs: readonly number[];
  private readonly ground: TrackGround;
  private readonly n: number;
  private readonly ds: number;
  /** `roadCols` of the path: the road strip's columns. */
  private readonly cols: number;
  /** 1 per sample where this path is a bridge (`bridgeSamples`). */
  readonly bridge: Uint8Array;

  constructor(p: TrackPath, secs: readonly number[], ground: TrackGround) {
    this.p = p;
    this.secs = secs;
    this.ground = ground;
    this.n = p.count;
    this.ds = sampleStep(p);
    this.cols = roadCols(p);
    this.bridge = bridgeSamples(ground, p);
  }

  /** Lateral edges [e0, e1] at sample k of the ribbon strip (a road column, left or right runoff) holding lateral `lat`. */
  private strip(k: number, lat: number): [number, number] {
    const p = this.p;
    const h = p.half[k]!;
    if (Math.abs(lat) <= h) {
      if (this.cols === 1) return [-h, h];
      const w = (2 * h) / this.cols;
      const c = Math.min(this.cols - 1, Math.floor((lat + h) / w));
      return [-h + c * w, -h + (c + 1) * w];
    }
    return lat > 0 ? [h, h + p.runL[k]!] : [-h - p.runR[k]!, -h];
  }

  /**
   * Vertex on the ribbon at arc length s, lateral l + edge × the half width, lifted by `lift`. The
   * height comes from the very triangle the ribbon draws there (quad a→b at section k0, c→d at k1,
   * split along b–c), so a mark never sinks into a twisted quad on a crest or a bend.
   */
  vertex(m: Mesher, s: number, l: number, edge: number, lift: number, hex: number): number {
    const { p, secs, n, ground } = this;
    const w0 = s / this.ds;
    const w = p.closed ? ((w0 % n) + n) % n : clamp(w0, 0, n - 1);
    let lo = 0;
    let hi = secs.length - 1;
    while (hi > lo) {
      const mid = (lo + hi + 1) >> 1;
      if (secs[mid]! <= w) lo = mid;
      else hi = mid - 1;
    }
    const k0 = secs[lo]!;
    const k1 = lo + 1 < secs.length ? secs[lo + 1]! : p.closed ? n : k0;
    const f = k1 > k0 ? (w - k0) / (k1 - k0) : 0;
    const kb = k1 % n;
    const la = l + edge * p.half[k0]!;
    const lb = l + edge * p.half[kb]!;
    const [a0, a1] = this.strip(k0, la);
    const [b0, b1] = this.strip(kb, lb);
    const u = a1 > a0 ? clamp((la - a0) / (a1 - a0), 0, 1) : 0;
    const ya = surfY(ground, p, k0, a0);
    const yb = surfY(ground, p, k0, a1);
    const yc = surfY(ground, p, kb, b0);
    const yd = surfY(ground, p, kb, b1);
    const y = u + f <= 1 ? ya + (yb - ya) * u + (yc - ya) * f : yd + (yc - yd) * (1 - u) + (yb - yd) * (1 - f);
    return m.v(
      p.x[k0]! + p.tz[k0]! * la + (p.x[kb]! + p.tz[kb]! * lb - p.x[k0]! - p.tz[k0]! * la) * f,
      y + lift,
      p.z[k0]! - p.tx[k0]! * la + (p.z[kb]! - p.tx[kb]! * lb - p.z[k0]! + p.tx[k0]! * la) * f,
      hex,
    );
  }

  /**
   * Arc lengths strictly between s0 and s1 (unwrapped on a loop), ascending, where a mark at
   * laterals `ls` (from `edge` × half width) must break to stay on the ribbon: every section, and
   * where each lateral crosses a ribbon quad's b–c diagonal (u + f = 1).
   */
  cuts(s0: number, s1: number, ls: readonly number[], edge: number): number[] {
    const { p, secs, n, ds } = this;
    const out: number[] = [];
    const L = n * ds;
    const last = p.closed ? secs.length : secs.length - 1;
    for (const off of p.closed ? [-L, 0, L] : [0]) {
      for (let i = 0; i < last; i++) {
        const k0 = secs[i]!;
        const k1 = i + 1 < secs.length ? secs[i + 1]! : n;
        const sa = k0 * ds + off;
        const sb = k1 * ds + off;
        if (sb <= s0 || sa >= s1) continue;
        if (sa > s0 + 1e-6) out.push(sa);
        for (const l of ls) {
          const lat = l + edge * p.half[k0]!;
          const [e0, e1] = this.strip(k0, lat);
          const u = e1 > e0 ? clamp((lat - e0) / (e1 - e0), 0, 1) : 0;
          const s = sa + (1 - u) * (sb - sa);
          if (s > s0 + 1e-6 && s < s1 - 1e-6) out.push(s);
        }
      }
    }
    return out.sort((a, b) => a - b);
  }
}

/** Two cuts of a span closer than this (m) are one place: the quad between them would have no length. */
const SAME_CUT_M = 1e-4;

/**
 * Flat strip from arc length s0 to s1 on a ribbon; laterals l0 < l1 are measured from `edge` × the
 * half width (0 = centreline). Broken wherever the ribbon creases, so every piece lies on it; its
 * quads split the same way as the ribbon's (l1 at the start to l0 at the end).
 */
function addSpan(m: Mesher, rs: RibbonSurface, s0: number, s1: number, l0: number, l1: number, edge: number, lift: number, hex: number): void {
  let pa = -1;
  let pb = -1;
  let cutAt = -Infinity;
  for (const s of [s0, ...rs.cuts(s0, s1, [l0, l1], edge), s1]) {
    if (s - cutAt < SAME_CUT_M) continue;
    cutAt = s;
    const a = rs.vertex(m, s, l0, edge, lift, hex);
    const b = rs.vertex(m, s, l1, edge, lift, hex);
    if (pa >= 0) m.quad(pa, pb, a, b);
    pa = a;
    pb = b;
  }
}

/** Edge lines and centre dashes on paved stretches (a bridge's go to `deck`), a chequered line on the loop when `raceMarks`; none where another road crosses. */
function addMarkings(m: Mesher, deck: Mesher, tunnel: Mesher, pi: number, rs: RibbonSurface, secs: readonly number[], index: RoadIndex, raceMarks: boolean): void {
  const p = rs.p;
  const n = secs.length;
  const last = p.closed ? n : n - 1;
  const main = pi === 0 && raceMarks;
  const L = p.length;
  const ds = sampleStep(p);
  const clear = (k: number, lat: number) => !index.onOther(pi, p.x[k]! + p.tz[k]! * lat, p.z[k]! - p.tx[k]! * lat, p.y[k]!, 0.2);
  for (let i = 0; i < last; i++) {
    const k = secs[i]!;
    const k2 = secs[(i + 1) % n]!;
    if (!PAVED.includes(p.surface[k]!)) continue;
    // Clipped clear of the chequer on the loop (sections can sit a few metres either side of it).
    const sa = main ? Math.max(k * ds, CHEQUER / 2 + 0.3) : k * ds;
    const sb = main ? Math.min((k2 > k ? k2 : k2 + p.count) * ds, L - CHEQUER / 2 - 0.3) : k2 * ds;
    if (sb <= sa) continue;
    for (const side of [1, -1]) {
      if (clear(k, side * p.half[k]!) && clear(k2, side * p.half[k2]!)) {
        addSpan(rs.bridge[k] ? deck : p.tunnel[k] ? tunnel : m, rs, sa, sb, side > 0 ? -0.35 : 0.13, side > 0 ? -0.13 : 0.35, side, MARK_LIFT, WHITE);
      }
    }
  }
  for (let s = main ? 6 : 1.5; s + 3 <= L - (main ? 3 : 0); s += 9) {
    const k = sampleAt(p, s);
    const k2 = sampleAt(p, s + 3);
    if (!PAVED.includes(p.surface[k]!) || !clear(k, 0) || !clear(k2, 0)) continue;
    addSpan(rs.bridge[k] ? deck : p.tunnel[k] ? tunnel : m, rs, s, s + 3, -0.09, 0.09, 0, MARK_LIFT, WHITE);
  }
  if (!main) return;
  // Chequered start / finish band: ≈1 m squares across the road, two rows.
  const cols = Math.max(2, Math.round(p.half[0]! * 2));
  const rows = 2;
  for (let r = 0; r < rows; r++) {
    const s0 = -CHEQUER / 2 + (r * CHEQUER) / rows;
    const w = p.half[0]! * 2;
    for (let c = 0; c < cols; c++) {
      const l0 = -p.half[0]! + (c * w) / cols;
      addSpan(m, rs, s0, s0 + CHEQUER / rows, l0, l0 + w / cols, 0, MARK_LIFT, (r + c) % 2 ? BLACK : WHITE);
    }
  }
}

/** Red / white kerbs on the inside of the loop's tight turns (paved, not at crossings; a bridge's go to `deck`). */
function addKerbs(m: Mesher, deck: Mesher, rs: RibbonSurface, index: RoadIndex): void {
  const p = rs.p;
  for (let s = 0; s + 2 <= p.length; s += 2) {
    const k = sampleAt(p, s + 1);
    if (!PAVED.includes(p.surface[k]!)) continue;
    let c = 0;
    for (let d = -KERB_FILL; d <= KERB_FILL; d++) {
      const v = p.curv[(k + d + p.count) % p.count]!;
      if (Math.abs(v) > Math.abs(c)) c = v;
    }
    if (Math.abs(c) <= KERB_CURV) continue;
    const h = p.half[k]!;
    const lat = c > 0 ? h + KERB_WIDTH / 2 : -h - KERB_WIDTH / 2;
    if (index.onOther(0, p.x[k]! + p.tz[k]! * lat, p.z[k]! - p.tx[k]! * lat, p.y[k]!, 0.2)) continue;
    const hex = Math.floor(s / 2) % 2 ? RED : WHITE;
    addSpan(rs.bridge[k] ? deck : m, rs, s, s + 2, c > 0 ? -0.05 : -KERB_WIDTH, c > 0 ? KERB_WIDTH : 0.05, c > 0 ? 1 : -1, KERB_LIFT, hex);
  }
}


/**
 * One ground mesh of a course: what it is, the surface it shows, its level in the stack (`ground-stack.ts`) and its
 * geometry; the terrain's also comes in chunks with a far mesh (`TerrainBatch`). `isIndoors`: a tunnel's floor, where no rain or snow lies.
 */
type GroundLayer = { kind: "terrain" | "runoff" | "road" | "marking" | "kerb"; surface: SurfaceId | null; level: GroundLevel; m: Mesher; smooth: boolean; isIndoors: boolean; chunks: TerrainChunks | null };

/**
 * Every ground mesh of a course, bottom of the stack up: the terrain, the road and runoff ribbons (one per kind and
 * surface, all paths together), markings, kerbs. The ribbons all lift by `ROAD_LIFT`; their level orders them. What lies
 * on a bridge deck is split off into "deck" level meshes (depth-written, ordered by height), after the ground ones.
 * `beyond`: those of `paths` that are drawn past the course (`Track.beyond`), whose painted ground the terrain then shows too.
 */
export function buildGroundLayers(track: Track, ground: TrackGround, index: RoadIndex, paths: readonly TrackPath[], pathSecs: readonly (readonly number[])[], beyond: readonly TrackPath[] = []): GroundLayer[] {
  // A dished path's ribbon takes every sample: where two dishes cross, the ground creases between sections.
  const secs = paths.map((p, i) => (roadCols(p) > 1 ? Array.from({ length: p.count }, (_, k) => k) : pathSecs[i]!));
  const terrain = buildTerrain(track, ground, index, beyond);
  const out: GroundLayer[] = [{ kind: "terrain", surface: track.json.environment.terrain, level: "terrain", m: terrain.m, smooth: false, isIndoors: false, chunks: terrain.chunks }];
  const ribbons: Ribbons = new Map();
  const terrainSurface = SURFACE_IDS.indexOf(track.json.environment.terrain);
  for (const [i, p] of paths.entries()) addRibbons(ribbons, p, secs[i]!, ground, ROAD_LIFT, terrainSurface, asphaltOf(track));
  for (const r of ribbons.values()) {
    const surface = SURFACE_IDS[r.surface]!;
    out.push({ kind: r.kind, surface, level: r.deck ? "deck" : r.kind === "road" ? surface : "runoff", m: r.m, smooth: true, isIndoors: r.isIndoors, chunks: null });
  }
  const marks = new Mesher(MAT.ROAD_MARKING);
  const deckMarks = new Mesher(MAT.ROAD_MARKING);
  const tunnelMarks = new Mesher(MAT.ROAD_MARKING);
  const raceMarks = track.json.road.raceMarks;
  for (const [i, p] of paths.entries()) addMarkings(marks, deckMarks, tunnelMarks, i, new RibbonSurface(p, secs[i]!, ground), secs[i]!, index, raceMarks);
  out.push({ kind: "marking", surface: null, level: "marking", m: marks, smooth: true, isIndoors: false, chunks: null });
  if (!deckMarks.empty) out.push({ kind: "marking", surface: null, level: "deck", m: deckMarks, smooth: true, isIndoors: false, chunks: null });
  if (!tunnelMarks.empty) out.push({ kind: "marking", surface: null, level: "marking", m: tunnelMarks, smooth: true, isIndoors: true, chunks: null });
  const kerbs = new Mesher(MAT.KERB_PAINT);
  const deckKerbs = new Mesher(MAT.KERB_PAINT);
  if (raceMarks) addKerbs(kerbs, deckKerbs, new RibbonSurface(paths[0]!, secs[0]!, ground), index);
  if (!kerbs.empty) out.push({ kind: "kerb", surface: null, level: "kerb", m: kerbs, smooth: true, isIndoors: false, chunks: null });
  if (!deckKerbs.empty) out.push({ kind: "kerb", surface: null, level: "deck", m: deckKerbs, smooth: true, isIndoors: false, chunks: null });
  return out;
}

/**
 * The terrain in one draw call: its chunks in a batch. Each render, a chunk whose bounds leave the camera's view is
 * left out, and a chunk draws its near mesh while the camera is within FAR_RING m of it (flat distance to its nearest
 * point), its far mesh beyond, and its near one again only FAR_HOLD m inside the ring, so a camera on the ring never
 * flips it frame to frame. The batch re-sends its draw list only on a frame where a chunk changed (three culls nothing
 * itself). The far skirt is always drawn.
 */
export class TerrainBatch extends THREE.BatchedMesh {
  /** minX, minZ, maxX, maxZ per drawn chunk (the batch's instance with the same index; chunks with no triangles are left out). */
  readonly box: Float32Array;
  /** 1 while a drawn chunk draws its far mesh. */
  readonly far: Uint8Array;
  /** Near and far geometry ids per drawn chunk. */
  private readonly lods: Int32Array;
  /** Per drawn chunk, its near and far meshes' bounds together: what the view is tested against. */
  private readonly bounds: THREE.Box3[];
  private readonly frustum = new THREE.Frustum();
  private readonly viewProjection = new THREE.Matrix4();

  constructor(m: Mesher, t: TerrainChunks, material: THREE.Material) {
    const chunks = t.box.length / 4;
    super(chunks + 1, m.pos.length / 3 + t.coarse.pos.length / 3, m.idx.length + t.coarse.idx.length, material);
    this.sortObjects = false;
    this.perObjectFrustumCulled = false;
    let drawn = 0;
    for (let c = 0; c < chunks; c++) drawn += t.fineAt[c * 2 + 3]! > t.fineAt[c * 2 + 1]! ? 1 : 0;
    this.box = new Float32Array(drawn * 4);
    this.far = new Uint8Array(drawn);
    this.lods = new Int32Array(drawn * 2);
    this.bounds = new Array<THREE.Box3>(drawn);
    for (let c = 0, k = 0; c < chunks; c++) {
      const f = t.fineAt;
      const g = t.coarseAt;
      if (f[c * 2 + 3]! === f[c * 2 + 1]!) continue;
      const near = m.part(f[c * 2]!, f[c * 2 + 2]!, f[c * 2 + 1]!, f[c * 2 + 3]!);
      const far = t.coarse.part(g[c * 2]!, g[c * 2 + 2]!, g[c * 2 + 1]!, g[c * 2 + 3]!);
      near.computeBoundingBox();
      far.computeBoundingBox();
      this.bounds[k] = near.boundingBox!.clone().union(far.boundingBox!);
      this.lods[k * 2] = this.addGeometry(near);
      this.lods[k * 2 + 1] = this.addGeometry(far);
      this.addInstance(this.lods[k * 2]!);
      this.box.set(t.box.subarray(c * 4, c * 4 + 4), k * 4);
      k++;
    }
    this.addInstance(this.addGeometry(m.part(t.fineAt[chunks * 2]!, m.pos.length / 3, t.fineAt[chunks * 2 + 1]!, m.idx.length)));
  }

  override onBeforeRender(renderer: THREE.WebGLRenderer, scene: THREE.Scene, camera: THREE.Camera, geometry: THREE.BufferGeometry, material: THREE.Material, group: THREE.Group): void {
    this.view(camera);
    super.onBeforeRender(renderer, scene, camera, geometry, material, group);
  }

  /** Which chunks `camera` sees, and the near or far mesh for each (no allocation). */
  view(camera: THREE.Camera): void {
    this.frustum.setFromProjectionMatrix(this.viewProjection.multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse), camera.coordinateSystem, camera.reversedDepth);
    const e = camera.matrixWorld.elements;
    const x = e[12]!;
    const z = e[14]!;
    const box = this.box;
    for (let k = 0; k < this.far.length; k++) {
      this.setVisibleAt(k, this.frustum.intersectsBox(this.bounds[k]!));
      const dx = Math.max(box[k * 4]! - x, x - box[k * 4 + 2]!, 0);
      const dz = Math.max(box[k * 4 + 1]! - z, z - box[k * 4 + 3]!, 0);
      const ring = this.far[k] === 1 ? FAR_RING - FAR_HOLD : FAR_RING;
      const far = dx * dx + dz * dz > ring * ring ? 1 : 0;
      if (far === this.far[k]) continue;
      this.far[k] = far;
      this.setGeometryIdAt(k, this.lods[k * 2 + far]!);
    }
  }
}
