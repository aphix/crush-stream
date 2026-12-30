import { describe, expect, it } from "vitest";
import * as THREE from "three";
import { CELL as GROUND_CELL, Track, type TrackGround } from "../world/track.ts";
import { SURFACE_IDS, SURFACES } from "../world/catalog.ts";
import { MAT, MATERIALS } from "../kernel/material-ids.ts";
import { MATERIAL_ATTRIBUTE, tagMaterial } from "../vehicle/material-class.ts";
import { OFF_MENU, TRACKS } from "../world/tracks/index.ts";
import { applyMacro, applyMottle, cellMaterial, FLAT_TOL, Mesher, RoadIndex } from "./track-mesh.ts";
import { sections } from "../world/track-sections.ts";
import { parseTrack } from "../world/track-schema.ts";
import { buildGroundLayers, TerrainBatch } from "./track-ground.ts";
import { must } from "../kernel/must.test-util.ts";
import { firstMismatch } from "../kernel/compare-arrays.test-util.ts";

import { hypot2 } from "../kernel/physics-core.js";
/** A course's terrain as `TrackArt` draws it: the near mesh (chunk after chunk, then the far skirt), the chunks, the road index, and the ground the mesh was cut from with its terrain's surface index. */
type Terrain = { near: Mesher; chunks: { coarse: Mesher; box: Float32Array; fineAt: Int32Array; coarseAt: Int32Array }; roads: RoadIndex; ground: TrackGround; terrainSurface: number };

const COURSE_JSON = [...TRACKS, ...OFF_MENU];
const tracks = new Map<string, Track>();
const terrains = new Map<string, Terrain>();

const freshTrack = (course: string): Track => new Track(COURSE_JSON.find((raw) => parseTrack(raw).id === course)!);

/** A course's Track, built once for the file: its ground bakes once and every row on the course reads it. */
function trackOf(course: string): Track {
  let track = tracks.get(course);
  if (!track) {
    track = freshTrack(course);
    tracks.set(course, track);
  }
  return track;
}

/** The terrain of `track` as `TrackArt` draws it. */
function buildTerrain(track: Track): Terrain {
  const paths = track.paths();
  const roads = new RoadIndex(paths);
  const terrain = buildGroundLayers(track, track.ground(), roads, paths, paths.map((p) => sections(p, 0)))[0]!;
  expect(terrain.kind).toBe("terrain");
  must(terrain.chunks, "the terrain is cut into chunks");
  return { near: terrain.m, chunks: terrain.chunks, roads, ground: track.ground(), terrainSurface: SURFACE_IDS.indexOf(track.json.environment.terrain) };
}

function terrainOf(course: string): Terrain {
  let t = terrains.get(course);
  if (!t) {
    t = buildTerrain(trackOf(course));
    terrains.set(course, t);
  }
  return t;
}

/** Sample offsets inside each 2 m grid cell: 1 mm past each grid line, and the middle. */
const OFFSETS = [0.001, 1, 1.999];
const CELL = 2;

/** Drawn heights on the sample grid, row by row (NaN where nothing is drawn). */
type Sampled = { y: Float32Array; nx: number; nz: number };

/** The chunks' ground sampled at `OFFSETS` in every 2 m cell: chunk c draws from its far mesh when `far(c)`, else from its near one. */
function sampleGround(t: Terrain, far: (chunk: number) => boolean): Sampled {
  const { box } = t.chunks;
  const chunks = box.length / 4;
  const x0 = box[0]!;
  const z0 = box[1]!;
  const nx = Math.round((box[(chunks - 1) * 4 + 2]! - x0) / CELL) * OFFSETS.length;
  const nz = Math.round((box[(chunks - 1) * 4 + 3]! - z0) / CELL) * OFFSETS.length;
  const y = new Float32Array(nx * nz).fill(NaN);
  const at = (s: number) => Math.floor(s / OFFSETS.length) * CELL + OFFSETS[s % OFFSETS.length]!;
  /** First sample at or past `v` m from the grid's origin. */
  const from = (v: number) => {
    let s = Math.max(0, Math.floor(v / CELL)) * OFFSETS.length;
    while (at(s) < v) s++;
    return s;
  };
  for (let c = 0; c < chunks; c++) {
    const { pos, idx } = far(c) ? t.chunks.coarse : t.near;
    const ranges = far(c) ? t.chunks.coarseAt : t.chunks.fineAt;
    for (let i = ranges[c * 2 + 1]!; i < ranges[c * 2 + 3]!; i += 3) {
      const a = idx[i]! * 3;
      const b = idx[i + 1]! * 3;
      const d = idx[i + 2]! * 3;
      const ax = pos[a]! - x0;
      const az = pos[a + 2]! - z0;
      const bx = pos[b]! - x0;
      const bz = pos[b + 2]! - z0;
      const dx = pos[d]! - x0;
      const dz = pos[d + 2]! - z0;
      const area = (bx - ax) * (dz - az) - (dx - ax) * (bz - az);
      for (let sz = from(Math.min(az, bz, dz)); sz < nz && at(sz) <= Math.max(az, bz, dz); sz++) {
        for (let sx = from(Math.min(ax, bx, dx)); sx < nx && at(sx) <= Math.max(ax, bx, dx); sx++) {
          const px = at(sx);
          const pz = at(sz);
          const wb = ((px - ax) * (dz - az) - (dx - ax) * (pz - az)) / area;
          const wd = ((bx - ax) * (pz - az) - (px - ax) * (bz - az)) / area;
          const wa = 1 - wb - wd;
          if (wa < -1e-9 || wb < -1e-9 || wd < -1e-9) continue;
          y[sz * nx + sx] = wa * pos[a + 1]! + wb * pos[b + 1]! + wd * pos[d + 1]!;
        }
      }
    }
  }
  return { y, nx, nz };
}

/** World (x, z) of the corner of the 2 m cell holding sample `s` of a `sampleGround` grid whose first chunk starts at (x0, z0), and the corners of the 1 m cell holding it. */
function sampleCellCorners(g: Sampled, s: number, x0: number, z0: number): [number, number][] {
  const [cornerX, cornerZ] = [x0 + Math.floor((s % g.nx) / OFFSETS.length) * CELL, z0 + Math.floor(Math.floor(s / g.nx) / OFFSETS.length) * CELL];
  const [px, pz] = [cornerX + OFFSETS[(s % g.nx) % OFFSETS.length]!, cornerZ + OFFSETS[Math.floor(s / g.nx) % OFFSETS.length]!];
  const [unitX, unitZ] = [Math.floor(px), Math.floor(pz)];
  return [[cornerX, cornerZ], [unitX, unitZ], [unitX + 1, unitZ], [unitX, unitZ + 1], [unitX + 1, unitZ + 1]];
}

/** The largest height step (m) across a 2 m grid line, between the samples 1 mm either side of it. */
function largestStep(g: Sampled): number {
  let worst = 0;
  const last = OFFSETS.length - 1;
  for (let sz = 0; sz < g.nz; sz++) {
    for (let sx = last; sx + 1 < g.nx; sx += OFFSETS.length) {
      const step = Math.abs(g.y[sz * g.nx + sx]! - g.y[sz * g.nx + sx + 1]!);
      if (step > worst) worst = step;
    }
  }
  for (let sz = last; sz + 1 < g.nz; sz += OFFSETS.length) {
    for (let sx = 0; sx < g.nx; sx++) {
      const step = Math.abs(g.y[sz * g.nx + sx]! - g.y[(sz + 1) * g.nx + sx]!);
      if (step > worst) worst = step;
    }
  }
  return worst;
}

/** The near and far meshes may differ in what they cover only in a cell under a ribbon: its corner lies this far (m) inside a road's or runoff's edge. */
const ROAD_INSET = 0.5;

const courseCases = [
  { it: "the hilliest course", course: "dam-spine", fewerFarTrianglesPct: 20 },
  { it: "the second hilliest course", course: "four-count", fewerFarTrianglesPct: 30 },
  { it: "a course of cliff shelves", course: "razor-shelf", fewerFarTrianglesPct: 30 },
  { it: "a course with paved yards painted on its ground", course: "breaker-yard", fewerFarTrianglesPct: 20 },
  { it: "the National Mall, flat lawns and streets over concrete", course: "national-mall", fewerFarTrianglesPct: 18 },
] as const;

describe("given a course's terrain drawn in chunks, each with a near mesh and a coarser far mesh", () => {
  for (const testCase of courseCases) {
    describe(`given ${testCase.it} (${testCase.course})`, () => {
      const t = terrainOf(testCase.course);
      const { box } = t.chunks;
      const chunks = box.length / 4;
      // Chunks run row by row; the last column may be narrower.
      const columns = Math.ceil((box[(chunks - 1) * 4 + 2]! - box[0]!) / (box[2]! - box[0]!) - 1e-6);
      const near = sampleGround(t, () => false);

      it("when neighbouring chunks are drawn one near and one far (both ways round), then no crack opens: the ground's height agrees within 1 cm across every 2 m grid line", () => {
        expect(largestStep(near), `near everywhere: a ${largestStep(near)} m step`).toBeLessThan(0.01);
        for (const parity of [0, 1]) {
          const step = largestStep(sampleGround(t, (c) => (Math.floor(c / columns) + (c % columns)) % 2 === parity));
          expect(step, `checkerboard ${parity}: a ${step} m step`).toBeLessThan(0.01);
        }
      });

      it(`when every chunk is drawn far, then the ground covers what the near ground does but under a road, stays within 0.2 m of it, and has at least ${testCase.fewerFarTrianglesPct} % fewer triangles`, () => {
        const far = sampleGround(t, () => true);
        let uncoveredAwayFromRoads = 0;
        let addedAwayFromRoads = 0;
        let worst = 0;
        let compared = 0;
        for (let s = 0; s < near.y.length; s++) {
          const a = near.y[s]!;
          const b = far.y[s]!;
          if (Number.isNaN(a) !== Number.isNaN(b)) {
            if (sampleCellCorners(far, s, box[0]!, box[1]!).some(([x, z]) => t.roads.coveredBy(x, z, ROAD_INSET) >= 0)) continue;
            if (Number.isNaN(b)) uncoveredAwayFromRoads++;
            else addedAwayFromRoads++;
            continue;
          }
          if (Number.isNaN(a)) continue;
          compared++;
          worst = Math.max(worst, Math.abs(a - b));
        }
        expect(compared, "ground was sampled").toBeGreaterThan(0);
        expect(uncoveredAwayFromRoads, "far ground left a hole away from a road").toBe(0);
        expect(addedAwayFromRoads, "far ground covers a hole the near ground leaves away from a road").toBe(0);
        expect(worst, `${worst} m from the near ground`).toBeLessThanOrEqual(0.2 + 1e-4);
        const nearTriangles = t.chunks.fineAt[chunks * 2 + 1]! / 3;
        const farTriangles = t.chunks.coarseAt[chunks * 2 + 1]! / 3;
        expect(farTriangles, `${farTriangles} far triangles against ${nearTriangles} near`).toBeLessThanOrEqual(nearTriangles * (1 - testCase.fewerFarTrianglesPct / 100));
      });
    });
  }
});

describe("given the National Mall's terrain, its lawns painted over a flat concrete ground", () => {
  const t = terrainOf("national-mall");
  const triangles = {
    near: t.chunks.fineAt[(t.chunks.box.length / 4) * 2 + 1]! / 3,
    far: t.chunks.coarseAt[(t.chunks.box.length / 4) * 2 + 1]! / 3,
  };
  const budgets = [
    { it: "when the chunks are built, then flat and gently sloping lawn and road verge are merged into large quads and a colour's straight edge into strips: the near mesh stays under 76 000 triangles", mesh: "near", limit: 76_000 },
    { it: "when the chunks are built, then the far mesh stays under 62 000 triangles", mesh: "far", limit: 62_000 },
  ] as const;

  for (const testCase of budgets) {
    it(testCase.it, () => {
      expect(triangles[testCase.mesh], `${triangles[testCase.mesh]} ${testCase.mesh} triangles`).toBeLessThan(testCase.limit);
    });
  }
});

/** What stops a terrain being watertight: its triangles' count, those not facing up, and the seams the rasteriser can open into a line of sky. */
type Seams = { triangles: number; notFacingUp: number; tJunctions: number; splitHeights: number };

/** Triangle indices [from, to) of `mesh`. */
type Drawn = { mesh: Mesher; from: number; to: number };

const lattice = (x: number, z: number) => `${Math.round(x * 1000)},${Math.round(z * 1000)}`;

/**
 * The seams of the triangles `drawn` together: `tJunctions` counts the lattice points where a vertex lies inside another
 * triangle's edge instead of ending it (the two sides then rasterise the line apart); `splitHeights` the lattice points drawn at
 * more than one height (a step between neighbours, open to the sky from a low camera).
 */
function seamsOf(drawn: readonly Drawn[], cell: number): Seams {
  const heightAt = new Map<string, number>();
  let splitHeights = 0;
  for (const { mesh, from, to } of drawn) {
    for (let k = from; k < to; k++) {
      const v = mesh.idx[k]! * 3;
      const key = lattice(mesh.pos[v]!, mesh.pos[v + 2]!);
      const known = heightAt.get(key);
      if (known === undefined) heightAt.set(key, mesh.pos[v + 1]!);
      else if (Math.abs(known - mesh.pos[v + 1]!) > 1e-4) splitHeights++;
    }
  }
  const edges = new Set<string>();
  let triangles = 0;
  let tJunctions = 0;
  let notFacingUp = 0;
  for (const { mesh, from, to } of drawn) {
    const { pos, idx } = mesh;
    for (let k = from; k < to; k += 3) {
      triangles++;
      const [a, b, c] = [idx[k]! * 3, idx[k + 1]! * 3, idx[k + 2]! * 3];
      if ((pos[b]! - pos[a]!) * (pos[c + 2]! - pos[a + 2]!) - (pos[b + 2]! - pos[a + 2]!) * (pos[c]! - pos[a]!) >= -1e-9) notFacingUp++;
      for (const [p, q] of [[a, b], [b, c], [c, a]] as const) {
        const dx = pos[q]! - pos[p]!;
        const dz = pos[q + 2]! - pos[p + 2]!;
        const cells = Math.round(Math.max(Math.abs(dx), Math.abs(dz)) / cell);
        if (cells < 2 || (Math.abs(dx) > 1e-6 && Math.abs(dz) > 1e-6)) continue;
        const edge = `${lattice(pos[p]!, pos[p + 2]!)}|${lattice(pos[q]!, pos[q + 2]!)}`;
        if (edges.has(edge)) continue;
        edges.add(edge);
        for (let s = 1; s < cells; s++) if (heightAt.has(lattice(pos[p]! + (dx * s) / cells, pos[p + 2]! + (dz * s) / cells))) tJunctions++;
      }
    }
  }
  return { triangles, notFacingUp, tJunctions, splitHeights };
}

/** The borders between a fine cell and a coarse one that `drawn` draws on the fine side, and of those the ones a triangle edge runs across the middle of (a crack) and the ones whose middle is drawn at two heights. */
type Borders = { drawn: number; spanned: number; splitHeights: number };

/** Largest gap (m) between two heights drawn at one border middle. */
const BORDER_HEIGHT_TOLERANCE = 1e-4;

/**
 * Walks every border between a fine cell and a coarse one of the course's baked cells. Where the fine side draws the border's middle node, the coarse side's edge must end
 * there too: no triangle edge along the border's line may run from one side of the middle to the other, and every vertex at the middle has one height.
 */
function bordersOf(t: Terrain, drawn: readonly Drawn[]): Borders {
  const { ground } = t;
  const { cols, rows, fine, fromU, fromV } = ground.terrainCells;
  const edgesAlong = new Map<string, [number, number][]>();
  const heightsAt = new Map<string, number[]>();
  for (const { mesh, from, to } of drawn) {
    const { pos, idx } = mesh;
    for (let k = from; k < to; k += 3) {
      const corners = [idx[k]! * 3, idx[k + 1]! * 3, idx[k + 2]! * 3];
      for (const v of corners) {
        const key = lattice(pos[v]!, pos[v + 2]!);
        heightsAt.set(key, [...(heightsAt.get(key) ?? []), pos[v + 1]!]);
      }
      for (const [p, q] of [[corners[0]!, corners[1]!], [corners[1]!, corners[2]!], [corners[2]!, corners[0]!]] as const) {
        const [dx, dz] = [pos[q]! - pos[p]!, pos[q + 2]! - pos[p + 2]!];
        if (Math.abs(dx) > 1e-6 && Math.abs(dz) > 1e-6) continue;
        const along = Math.abs(dx) > 1e-6 ? `h${Math.round(pos[p + 2]! * 1000)}` : `v${Math.round(pos[p]! * 1000)}`;
        const span: [number, number] = Math.abs(dx) > 1e-6 ? [Math.min(pos[p]!, pos[q]!), Math.max(pos[p]!, pos[q]!)] : [Math.min(pos[p + 2]!, pos[q + 2]!), Math.max(pos[p + 2]!, pos[q + 2]!)];
        edgesAlong.set(along, [...(edgesAlong.get(along) ?? []), span]);
      }
    }
  }
  const isFine = (ci: number, cj: number) => ci >= 0 && cj >= 0 && ci < cols && cj < rows && fine[cj * cols + ci] === 1;
  const result: Borders = { drawn: 0, spanned: 0, splitHeights: 0 };
  for (let cj = 0; cj < rows; cj++) {
    for (let ci = 0; ci < cols; ci++) {
      if (!isFine(ci, cj)) continue;
      const [x, z] = [ground.minX + fromU + 2 * ci, ground.minZ + fromV + 2 * cj];
      for (const [di, dj] of [[1, 0], [-1, 0], [0, 1], [0, -1]] as const) {
        if (isFine(ci + di, cj + dj) || ci + di < 0 || cj + dj < 0 || ci + di >= cols || cj + dj >= rows) continue;
        // The middle of the shared edge, and the line it lies on.
        const [mx, mz] = [x + 1 + di, z + 1 + dj];
        const heights = heightsAt.get(lattice(mx, mz));
        if (!heights) continue;
        result.drawn++;
        const [line, at] = di !== 0 ? [`v${Math.round(mx * 1000)}`, mz] : [`h${Math.round(mz * 1000)}`, mx];
        if ((edgesAlong.get(line) ?? []).some(([a, b]) => a < at - 1e-6 && b > at + 1e-6)) result.spanned++;
        if (Math.max(...heights) - Math.min(...heights) > BORDER_HEIGHT_TOLERANCE) result.splitHeights++;
      }
    }
  }
  return result;
}

describe("given every course's terrain, drawn near, far, or a checkerboard of both", () => {
  for (const raw of COURSE_JSON) {
    const course = parseTrack(raw).id;
    describe(`given ${course}`, () => {
      const t = terrainOf(course);
      const { box, fineAt, coarseAt } = t.chunks;
      const chunks = box.length / 4;
      const columns = Math.ceil((box[(chunks - 1) * 4 + 2]! - box[0]!) / (box[2]! - box[0]!) - 1e-6);
      const near = (c: number): Drawn => ({ mesh: t.near, from: fineAt[c * 2 + 1]!, to: fineAt[c * 2 + 3]! });
      const far = (c: number): Drawn => ({ mesh: t.chunks.coarse, from: coarseAt[c * 2 + 1]!, to: coarseAt[c * 2 + 3]! });
      const chunkNumbers = Array.from({ length: chunks }, (_, c) => c);
      const cases = [
        { name: "every chunk near", drawn: chunkNumbers.map(near) },
        { name: "every chunk far", drawn: chunkNumbers.map(far) },
        ...[0, 1].map((parity) => ({ name: `a checkerboard of near and far chunks (${parity})`, drawn: chunkNumbers.map((c) => ((Math.floor(c / columns) + (c % columns)) % 2 === parity ? far(c) : near(c))) })),
      ];
      for (const testCase of cases) {
        it(`when ${testCase.name} are drawn, then no vertex lies inside another triangle's edge, no lattice point is drawn at two heights, and every triangle faces up`, () => {
          const { triangles, ...seams } = seamsOf(testCase.drawn, GROUND_CELL);
          expect(triangles, "something is drawn").toBeGreaterThan(0);
          expect(seams.notFacingUp, `${triangles} triangles: notFacingUp`).toBe(0);
          expect(seams.tJunctions, `${triangles} triangles: tJunctions`).toBe(0);
          expect(seams.splitHeights, `${triangles} triangles: splitHeights`).toBe(0);
        });
        it(`when ${testCase.name} are drawn, then every border between a fine cell and a coarse one has its middle drawn as a vertex on both sides, at one height`, () => {
          const { drawn, spanned, splitHeights } = bordersOf(t, testCase.drawn);
          expect(spanned, `${drawn} borders drawn: spanned`).toBe(0);
          expect(splitHeights, `${drawn} borders drawn: splitHeights`).toBe(0);
          if (MIXED_COURSES.includes(course) && testCase.name === "every chunk near") expect(drawn, `${drawn} borders drawn`).toBeGreaterThanOrEqual(MIN_POINTS);
        });
      }
    });
  }
});

/** Where inside a drawn triangle the ground is read (barycentric weights of its three corners). */
const INTERIOR_POINTS = [[1 / 3, 1 / 3, 1 / 3], [0.6, 0.3, 0.1], [0.1, 0.2, 0.7]] as const;
/** Every this-many-th triangle of the near mesh is read, so a course costs a fraction of a second. */
const SAMPLE_EVERY = 5;
/** How far (m) a drawn corner may lie from its node's height and still be drawn at it: the arithmetic of a float32 and a double. */
const ON_NODE = 1e-6;

/** What a drawn single-cell triangle is: a 2 m cell's (coarse), a unit cell of a fine cell (fine), one on a fine cell's edge with a coarse cell, whose middle node lies on the coarse edge (transition), or one with a node on the road's crease (seam). */
const CELL_KINDS = ["coarse", "fine", "transition", "seam"] as const;

/** The ground read at interior points of drawn triangles: how many points, and the largest |ground - drawn| (m). */
type Reading = { compared: number; worst: number };

const noReading = (): Reading => ({ compared: 0, worst: 0 });

/**
 * The ground read at interior points of the near mesh's single-cell triangles (legs of one or two nodes) on the baked grid, where the point's unit cell is not
 * the road's crease (the ground reads that as the crease). Merged quads and the skirt are not single cells. A triangle whose corners are drawn at the baked
 * nodes' heights (`TerrainCells.drawn`) is `onNodes`, by what its cell is; one beside a coarser block has a corner eased along that block's edge (`vertexY`), `eased`.
 */
function groundAgainstDrawnCells(t: Terrain): { onNodes: Record<(typeof CELL_KINDS)[number], Reading>; eased: Reading } {
  const { pos, idx } = t.near;
  const { ground } = t;
  const { drawn } = ground.terrainCells;
  const creaseLat = ground.lat[0]!;
  const onCrease = (node: number) => !Number.isNaN(creaseLat[node]!);
  const onNodes = { coarse: noReading(), fine: noReading(), transition: noReading(), seam: noReading() };
  const eased = noReading();
  for (let k = 0; k < idx.length; k += 3 * SAMPLE_EVERY) {
    const [a, b, c] = [idx[k]! * 3, idx[k + 1]! * 3, idx[k + 2]! * 3];
    const area2 = Math.abs((pos[b]! - pos[a]!) * (pos[c + 2]! - pos[a + 2]!) - (pos[b + 2]! - pos[a + 2]!) * (pos[c]! - pos[a]!));
    const cellX = Math.min(pos[a]!, pos[b]!, pos[c]!);
    const cellZ = Math.min(pos[a + 2]!, pos[b + 2]!, pos[c + 2]!);
    const side = Math.round(Math.max(pos[a]!, pos[b]!, pos[c]!) - cellX);
    const deep = Math.max(pos[a + 2]!, pos[b + 2]!, pos[c + 2]!) - cellZ;
    if ((side !== 1 && side !== 2) || Math.abs(area2 - side * side) > 1e-6 || Math.abs(Math.max(pos[a]!, pos[b]!, pos[c]!) - cellX - side) > 1e-6 || Math.abs(deep - side) > 1e-6) continue;
    const gridX = cellX - ground.minX;
    const gridZ = cellZ - ground.minZ;
    if (gridX < 0 || gridZ < 0 || gridX + side >= ground.nx || gridZ + side >= ground.nz) continue;
    const first = gridZ * ground.nx + gridX;
    const corners = [first, first + side, first + side * ground.nx, first + side * ground.nx + side];
    const nodeOf = (v: number) => (Math.round(pos[v + 2]!) - ground.minZ) * ground.nx + Math.round(pos[v]!) - ground.minX;
    const touchesCrease = Array.from({ length: (side + 1) ** 2 }, (_, n) => first + Math.floor(n / (side + 1)) * ground.nx + (n % (side + 1))).some(onCrease);
    const kind = touchesCrease ? "seam" : side === 2 ? "coarse" : corners.some((n) => drawn[n] !== ground.heights[n]) ? "transition" : "fine";
    const drawnOnNodes = [a, b, c].every((v) => Math.abs(pos[v + 1]! - drawn[nodeOf(v)]!) <= ON_NODE);
    const reading = drawnOnNodes ? onNodes[kind] : eased;
    for (const [wa, wb, wc] of INTERIOR_POINTS) {
      const x = wa * pos[a]! + wb * pos[b]! + wc * pos[c]!;
      const z = wa * pos[a + 2]! + wb * pos[b + 2]! + wc * pos[c + 2]!;
      const unit = (Math.floor(z) - ground.minZ) * ground.nx + Math.floor(x) - ground.minX;
      if ([unit, unit + 1, unit + ground.nx, unit + ground.nx + 1].every(onCrease)) continue;
      const height = wa * pos[a + 1]! + wb * pos[b + 1]! + wc * pos[c + 1]!;
      reading.compared++;
      reading.worst = Math.max(reading.worst, Math.abs(ground.heightAt(x, z, -Infinity) - height));
    }
  }
  return { onNodes, eased };
}

/** How far (m) the ground may lie from a drawn triangle on the nodes' heights: the arithmetic of the two readings, not a modelling gap. */
const GROUND_DRAWN_TOLERANCE = 1e-6;
/** Courses with hills, crests or a banked road: every kind of cell must be read on them, at least `MIN_POINTS` points each (the others are flat, or a few big quads). */
const MIXED_COURSES = ["rally", "stunt", "four-count", "dam-spine", "razor-shelf", "havana"];
const MIN_POINTS = 40;

describe("given every course's terrain, its single-cell triangles drawn in 2 m cells and, where the shape needs them, 1 m cells", () => {
  for (const raw of COURSE_JSON) {
    const course = parseTrack(raw).id;
    it(`when the ground is read inside them on ${course}, then it is the height of the drawn triangle there in every kind of cell, to ${FLAT_TOL} m where a corner is eased to a coarser block's edge`, () => {
      const { onNodes, eased } = groundAgainstDrawnCells(terrainOf(course));
      for (const kind of CELL_KINDS) {
        const { compared, worst } = onNodes[kind];
        if (MIXED_COURSES.includes(course)) expect(compared, `${compared} ${kind} points read`).toBeGreaterThanOrEqual(MIN_POINTS);
        expect(worst, `${worst} m from the drawn triangle over ${compared} ${kind} points`).toBeLessThanOrEqual(GROUND_DRAWN_TOLERANCE);
      }
      expect(eased.worst, `${eased.worst} m from the eased triangle over ${eased.compared} points`).toBeLessThanOrEqual(FLAT_TOL + GROUND_DRAWN_TOLERANCE);
    });
  }
});

describe("given the four-count course's terrain chunks seen from a moving camera", () => {
  const t = terrainOf("four-count");
  const batch = new TerrainBatch(t.near, t.chunks, new THREE.MeshBasicMaterial());
  const camera = new THREE.PerspectiveCamera();
  const view = (x: number, z: number) => {
    camera.position.set(x, 3, z);
    camera.updateMatrixWorld(true);
    batch.view(camera);
  };
  /** Flat distance from (x, z) to drawn chunk k's nearest point. */
  const gap = (k: number, x: number, z: number) => {
    const b = batch.box;
    return hypot2(Math.max(b[k * 4]! - x, x - b[k * 4 + 2]!, 0), Math.max(b[k * 4 + 1]! - z, z - b[k * 4 + 3]!, 0));
  };

  it("when the camera stands on the course, then every chunk whose nearest point lies within 240 m draws near, and every other far", () => {
    const x = (batch.box[0]! + batch.box[batch.box.length - 2]!) / 2;
    const z = (batch.box[1]! + batch.box[batch.box.length - 1]!) / 2;
    view(x, z);
    let nearCount = 0;
    for (let k = 0; k < batch.far.length; k++) {
      expect(batch.far[k], `chunk ${k} at ${gap(k, x, z)} m`).toBe(gap(k, x, z) > 240 ? 1 : 0);
      nearCount += 1 - batch.far[k]!;
    }
    expect(nearCount > 0 && nearCount < batch.far.length, `${nearCount} of ${batch.far.length} near`).toBeTruthy();
  });

  it("when a far chunk's nearest point comes back to 230 m, then it stays far, and at 220 m it draws near again", () => {
    const z = (batch.box[1]! + batch.box[3]!) / 2;
    const edge = batch.box[2]!;
    view(edge + 300, z);
    expect(batch.far[0]).toBe(1);
    view(edge + 230, z);
    expect(batch.far[0]).toBe(1);
    view(edge + 220, z);
    expect(batch.far[0]).toBe(0);
  });

  it("when the camera looks east from the middle of the course, then every chunk wholly behind it is left out, and the chunks straight ahead are drawn", () => {
    const x = (batch.box[0]! + batch.box[batch.box.length - 2]!) / 2;
    const z = (batch.box[1]! + batch.box[batch.box.length - 1]!) / 2;
    camera.position.set(x, 3, z);
    camera.lookAt(x + 100, 3, z);
    camera.updateMatrixWorld(true);
    batch.view(camera);
    let behind = 0;
    let ahead = 0;
    for (let k = 0; k < batch.far.length; k++) {
      const b = batch.box;
      if (b[k * 4 + 2]! < x) {
        behind++;
        expect(batch.getVisibleAt(k), `chunk ${k} behind the camera`).toBe(false);
      } else if (b[k * 4]! > x && b[k * 4 + 1]! <= z && b[k * 4 + 3]! >= z) {
        ahead++;
        expect(batch.getVisibleAt(k), `chunk ${k} straight ahead`).toBe(true);
      }
    }
    expect(behind > 0 && ahead > 0, `${behind} chunks behind, ${ahead} straight ahead`).toBeTruthy();
  });
});

describe("given Razor Shelf, whose inside cut is a dirt road across dirt terrain", () => {
  it("when its ground layers are built, then every vertex of the dirt road strip is darker than the darkest terrain mottle (0.9 of the surface colour), and the paved road keeps its own colour", () => {
    const track = trackOf("razor-shelf");
    expect(track.json.environment.terrain, "the staging: dirt terrain").toBe("dirt");
    const paths = track.paths();
    const layers = buildGroundLayers(track, track.ground(), new RoadIndex(paths), paths, paths.map((p) => sections(p, 0)));
    const brightest = (kind: string, surface: keyof typeof SURFACES): number => {
      const layer = layers.find((l) => l.kind === kind && l.surface === surface && l.level !== "deck");
      must(layer, `a ${kind} layer of ${surface}`);
      const base = new THREE.Color(SURFACES[surface].color);
      let most = 0;
      for (let i = 0; i < layer.m.col.length; i += 3) most = Math.max(most, layer.m.col[i]! / base.r, layer.m.col[i + 1]! / base.g, layer.m.col[i + 2]! / base.b);
      return most;
    };
    // The terrain draws each patch at 0.9 to 1.1 of its colour: a road at its full colour matched every patch beside it and 720 m read as open desert.
    const dirt = brightest("road", "dirt");
    expect(dirt, `the dirt road is drawn at up to ${dirt.toFixed(3)} of the dirt colour`).toBeLessThan(0.9);
    const paved = brightest("road", "asphalt");
    expect(Math.abs(paved - 1), `asphalt drawn at ${paved.toFixed(3)} of its colour`).toBeLessThan(1e-6);
  });
});

describe("given ribbons of a course's roads and run-off", () => {
  const layersOf = (course: string) => {
    const track = trackOf(course);
    const paths = track.paths();
    return buildGroundLayers(track, track.ground(), new RoadIndex(paths), paths, paths.map((p) => sections(p, 0)));
  };

  // mutation: sed -i 's/m: new Mesher(SURFACES\[SURFACE_IDS\[sid\]!\].ribbon) };/m: new Mesher() };/' src/game/present/track-ground.ts
  it("when the rally's grass run-off is built, then each of its vertices names grass, so it is as dull in the rain as the grass beside it", () => {
    const verge = layersOf("rally").find((layer) => layer.kind === "runoff" && layer.surface === "grass");
    must(verge?.m.cls, "a grass run-off whose vertices name their surface");
    expect(verge.m.cls.length, "vertices").toBeGreaterThan(0);
    expect(verge.m.cls.filter((id) => id !== MAT.ROAD_GRASS), "vertices that name another").toHaveLength(0);
  });

  // mutation: sed -i 's/^const asphaltOf = (track: Track): number => track.json.environment.asphalt ?? /const asphaltOf = (track: Track): number => track \&\& /' src/game/present/track-ground.ts
  it("when a course names its asphalt's colour, then its road is drawn in it, and a course that names none keeps the catalog's", () => {
    const redOf = (course: string): number => layersOf(course).find((layer) => layer.kind === "road" && layer.surface === "asphalt" && layer.level !== "deck")!.m.col[0]!;
    const named = trackOf("openworld").json.environment.asphalt;
    must(named !== undefined, "the open world names one");
    expect(redOf("openworld"), "the open world's").toBeCloseTo(new THREE.Color(named).r, 6);
    expect(redOf("rally"), "the rally's").toBeCloseTo(new THREE.Color(SURFACES.asphalt.color).r, 6);
  });
});

describe("given a terrain material patched with the mottle shader", () => {
  const compile = (surface: keyof typeof SURFACES) => {
    const material = tagMaterial(new THREE.MeshStandardMaterial(), SURFACES[surface].ribbon);
    applyMottle(material);
    const shader = { uniforms: {}, vertexShader: "#include <common>\n#include <begin_vertex>", fragmentShader: "#include <common>\n#include <color_fragment>" } as THREE.WebGLProgramParametersWithUniforms;
    material.onBeforeCompile(shader, {} as THREE.WebGLRenderer);
    return { vertex: shader.vertexShader, fragment: shader.fragmentShader, key: material.customProgramCacheKey() };
  };

  it("when the ground is natural (dirt), then its colour takes the wide-scale tint and the pit shade from the world position", () => {
    const { vertex, fragment } = compile("dirt");
    expect(vertex, "the world position reaches the fragment shader").toContain("vMottlePos = transformed;");
    expect(fragment, "a pit floor is darker").toContain("pitShade(vMottlePos.y)");
    expect(fragment, "a plain varies by the hundred metres").toContain("macroTint(vMottlePos.xz)");
  });

  it("when the ground is paved (concrete), then it takes the pit shade but no tint, and links a program of its own", () => {
    const paved = compile("concrete");
    expect(paved.fragment).toContain("pitShade(vMottlePos.y)");
    expect(paved.fragment, "a plaza stays one colour").not.toContain("macroTint(vMottlePos.xz)");
    expect(paved.key).not.toBe(compile("dirt").key);
  });

  it("when a road or run-off strip of the same natural surface is patched, then it takes the same wide-scale tint as the ground beside it, and a paved strip takes none", () => {
    const strip = (surface: keyof typeof SURFACES) => {
      const material = tagMaterial(new THREE.MeshStandardMaterial(), SURFACES[surface].ribbon);
      applyMacro(material);
      const shader = { uniforms: {}, vertexShader: "#include <common>\n#include <begin_vertex>", fragmentShader: "#include <common>\n#include <color_fragment>" } as THREE.WebGLProgramParametersWithUniforms;
      material.onBeforeCompile(shader, {} as THREE.WebGLRenderer);
      return shader.fragmentShader;
    };
    expect(strip("dirt"), "a dirt strip varies with the dirt plain").toContain("macroTint(vMacroPos.xz)");
    expect(strip("asphalt"), "asphalt stays one colour").not.toContain("macroTint");
  });
});

describe("given the National Mall, whose lawns are painted on a concrete terrain drawn in one material", () => {
  const t = terrainOf("national-mall");
  const surfaceAt = (m: Mesher, v: number): number => SURFACE_IDS.findIndex((id) => {
    const c = new THREE.Color(SURFACES[id].color);
    return Math.abs(m.col[v * 3]! - c.r) + Math.abs(m.col[v * 3 + 1]! - c.g) + Math.abs(m.col[v * 3 + 2]! - c.b) < 1e-4;
  });

  const meshes = [
    { name: "near", mesher: t.near },
    { name: "far", mesher: t.chunks.coarse },
  ] as const;
  for (const { name, mesher } of meshes) {
    it(`when its ${name} mesh is built, then a triangle coloured grass at every corner takes the grass patch's id, one coloured concrete at every corner the concrete terrain's, and one on a lawn's edge the lawn's, so the lawn takes no concrete's shine or detail`, () => {
      expect(mesher.cls?.length, "an id per vertex").toBe(mesher.pos.length / 3);
      const grass = SURFACE_IDS.indexOf("grass");
      const concrete = SURFACE_IDS.indexOf("concrete");
      const surfaceOf = Array.from({ length: mesher.pos.length / 3 }, (_, v) => surfaceAt(mesher, v));
      let lawn = 0;
      let paved = 0;
      let edge = 0;
      let wrong = 0;
      for (let k = 0; k < mesher.idx.length; k += 3) {
        const corners = [mesher.idx[k]!, mesher.idx[k + 1]!, mesher.idx[k + 2]!];
        const surfaces = corners.map((v) => surfaceOf[v]!);
        if (surfaces.some((surface) => surface !== grass && surface !== concrete)) continue;
        const want = cellMaterial(surfaces.includes(grass) ? grass : concrete, t.terrainSurface);
        if (corners.some((v) => mesher.cls![v] !== want)) wrong++;
        if (!surfaces.includes(concrete)) lawn++;
        else if (!surfaces.includes(grass)) paved++;
        else edge++;
      }
      expect(wrong, "triangles of grass and concrete with another id").toBe(0);
      expect(lawn, "lawn triangles").toBeGreaterThan(0);
      expect(paved, "concrete triangles").toBeGreaterThan(0);
      expect(edge, "lawn-edge triangles").toBeGreaterThan(0);
      expect(cellMaterial(SURFACE_IDS.indexOf("grass"), t.terrainSurface), "a lawn on the concrete terrain is a patch").toBe(MAT.PATCH_GRASS);
      expect(cellMaterial(SURFACE_IDS.indexOf("concrete"), t.terrainSurface), "the bare terrain is the terrain's own").toBe(MAT.TERRAIN_CONCRETE);
      expect(MATERIALS[cellMaterial(SURFACE_IDS.indexOf("grass"), t.terrainSurface)]![1], "the lawn shades as soil").toBe(MAT.SOIL);
      expect(MATERIALS[cellMaterial(SURFACE_IDS.indexOf("concrete"), t.terrainSurface)]![1], "the paved ground shades as concrete").toBe(MAT.CONCRETE);
    });
  }
});

describe("given the open world, whose park paths and lawns are painted on one terrain mesh", () => {
  it("when its near and far meshes are built, then every triangle's three corners carry one material id, and the triangles at the park path's vertex (20, 0) are shaded as the path's cobble", () => {
    const t = terrainOf("openworld");
    const cobble = cellMaterial(SURFACE_IDS.indexOf("cobble"), t.terrainSurface);
    for (const [name, m] of [["near", t.near], ["far", t.chunks.coarse]] as const) {
      let mixed = 0;
      let onPath = 0;
      let notCobble = 0;
      for (let k = 0; k < m.idx.length; k += 3) {
        const corners = [m.idx[k]!, m.idx[k + 1]!, m.idx[k + 2]!];
        if (m.cls![corners[0]!] !== m.cls![corners[1]!] || m.cls![corners[1]!] !== m.cls![corners[2]!]) mixed++;
        if (!corners.some((v) => Math.abs(m.pos[v * 3]! - 20) < 1e-3 && Math.abs(m.pos[v * 3 + 2]!) < 1e-3)) continue;
        onPath++;
        if (m.cls![corners[0]!] !== cobble) notCobble++;
      }
      expect(mixed, `${name}: triangles whose corners differ in id`).toBe(0);
      if (name === "near") expect(onPath, "near: triangles at (20, 0)").toBeGreaterThan(0);
      expect(notCobble, `${name}: triangles at (20, 0) not shaded as cobble`).toBe(0);
    }
  });
});

describe("given the cobble surface, drawn as a ribbon and as terrain cells", () => {
  it("when its materials are read, then the ribbon is shaded as soil (the detail texture) and a terrain cell is shaded as stone", () => {
    expect(SURFACES.cobble.ribbon).toBe(MAT.ROAD_COBBLE);
    expect(MATERIALS[SURFACES.cobble.ribbon]![1]).toBe(MAT.SOIL);
    expect(MATERIALS[cellMaterial(SURFACE_IDS.indexOf("cobble"), SURFACE_IDS.indexOf("cobble"))]![1]).toBe(MAT.STONE);
  });
});

describe("given a classed mesher cut into draw cells", () => {
  const triangle = (m: Mesher, id?: number) => {
    m.v(0, 0, 0, 0xffffff);
    m.v(1, 0, 0, 0xffffff);
    m.v(0, 0, 1, 0xffffff, 0, 0, 1, id);
    m.idx.push(0, 1, 2);
  };

  it("when it is cut, then every cell keeps each vertex's id, the mesher's default filling the ones that named none", () => {
    const m = new Mesher(MAT.TRACK_WALL);
    triangle(m, MAT.WALL_TOP_PAINT);
    const [g] = m.cellGeometries();
    const ids = g!.getAttribute(MATERIAL_ATTRIBUTE)!.array;
    expect(ids[0]).toBe(MAT.TRACK_WALL);
    expect(ids[1]).toBe(MAT.TRACK_WALL);
    expect(ids[2]).toBe(MAT.WALL_TOP_PAINT);
  });

  it("when an unclassed mesher is cut, then its cells carry no id attribute", () => {
    const m = new Mesher();
    triangle(m);
    expect(m.cellGeometries()[0]!.getAttribute(MATERIAL_ATTRIBUTE)).toBe(undefined);
  });
});

describe("given a course's terrain built once for the file and read by every row above", () => {
  for (const course of ["four-count", "national-mall"]) {
    it(`when ${course}'s terrain is built again from a fresh Track, then both have the same meshes, chunks and ground, and every reading the rows above take of them is the same, bit for bit`, () => {
      const shared = terrainOf(course);
      const fresh = buildTerrain(freshTrack(course));
      const same = (a: ArrayLike<number> | null, b: ArrayLike<number> | null, what: string): void => expect(firstMismatch(a ?? [], b ?? []), what).toBeUndefined();
      for (const [name, a, b] of [["near", fresh.near, shared.near], ["far", fresh.chunks.coarse, shared.chunks.coarse]] as const) {
        for (const field of ["pos", "nrm", "col", "uv", "idx", "cls"] as const) same(a[field], b[field], `${name} mesh ${field}`);
      }
      for (const field of ["box", "fineAt", "coarseAt"] as const) same(fresh.chunks[field], shared.chunks[field], `chunk ${field}`);
      expect(fresh.terrainSurface, "terrain surface").toBe(shared.terrainSurface);
      const [x0, z0, x1, z1] = [shared.chunks.box[0]!, shared.chunks.box[1]!, shared.chunks.box[shared.chunks.box.length - 2]!, shared.chunks.box[shared.chunks.box.length - 1]!];
      const heights = (t: Terrain): number[] => Array.from({ length: 4000 }, (_, i) => t.ground.heightAt(x0 + ((x1 - x0) * ((i * 7919) % 1000)) / 1000, z0 + ((z1 - z0) * ((i * 104729) % 997)) / 997));
      same(heights(fresh), heights(shared), "ground heights");
      same(sampleGround(fresh, () => false).y, sampleGround(shared, () => false).y, "the near ground sampled on the grid");
      const everyChunkNear = (t: Terrain): Drawn[] => Array.from({ length: t.chunks.box.length / 4 }, (_, c) => ({ mesh: t.near, from: t.chunks.fineAt[c * 2 + 1]!, to: t.chunks.fineAt[c * 2 + 3]! }));
      const seams = (t: Terrain): number[] => Object.values(seamsOf(everyChunkNear(t), GROUND_CELL));
      const borders = (t: Terrain): number[] => Object.values(bordersOf(t, everyChunkNear(t)));
      same(seams(fresh), seams(shared), "seams of every chunk drawn near");
      same(borders(fresh), borders(shared), "borders of every chunk drawn near");
      const readings = (t: Terrain): number[] => {
        const { onNodes, eased } = groundAgainstDrawnCells(t);
        return [...CELL_KINDS.flatMap((kind) => [onNodes[kind].compared, onNodes[kind].worst]), eased.compared, eased.worst];
      };
      same(readings(fresh), readings(shared), "the ground read inside the drawn triangles");
    });
  }
});
