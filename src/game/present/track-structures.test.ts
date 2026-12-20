import { describe, expect, it } from "vitest";
import { Misses } from "../kernel/misses.test-util.ts";
import { must } from "../kernel/must.test-util.ts";
import { parseTrack } from "../world/track-schema.ts";
import { sections, surfY, wallLateral, wallRuns, WALL_PROFILE } from "../world/track-sections.ts";
import { Track } from "../world/track.ts";
import { TRACKS } from "../world/tracks/index.ts";
import { edgeCensus, soupOf } from "./mesh-census.test-util.ts";
import { buildGroundLayers } from "./track-ground.ts";
import { Mesher, RoadIndex } from "./track-mesh.ts";
import { addDecks, addWalls, pillarPieces } from "./track-structures.ts";

/** The race course `id` of the menu. */
function courseOf(id: string): Track {
  const json = TRACKS.find((candidate) => parseTrack(candidate).id === id);
  must(json, `the race menu lists ${id}`);
  return new Track(json);
}

/** The most (m) a ribbon may lie over the slab's open top: its lift and a little. */
const RIBBON_OVER_SLAB_MAX = 0.02;
/** A bridge's free edge shorter than this (m) is a corner point, not an opening. */
const OPENING_MIN = 0.01;
/** A wall's foot stands at least this far (m) under the ground at both faces: the least any course's walls measure is 0.18. */
const WALL_BURIAL_MIN = 0.1;
/** Along a wall piece a foot is read every this many metres. */
const WALL_READ_STEP = 0.25;
/** A wall's foot is read this far (m) under its top's hint for the ground query: the ground at that height, not a bridge's. */
const FOOT_HINT_ABOVE = 0.3;

/** The height (m) of every triangle of `soup` (9 floats each) over the plan point (x, z). */
function heightsOver(soup: Float32Array, x: number, z: number): number[] {
  const heights: number[] = [];
  for (let at = 0; at < soup.length; at += 9) {
    const ax = soup[at]!;
    const az = soup[at + 2]!;
    const ab = [soup[at + 3]! - ax, soup[at + 4]! - soup[at + 1]!, soup[at + 5]! - az] as const;
    const ac = [soup[at + 6]! - ax, soup[at + 7]! - soup[at + 1]!, soup[at + 8]! - az] as const;
    const area = ab[0] * ac[2] - ab[2] * ac[0];
    if (Math.abs(area) < 1e-12) continue;
    const toB = ((x - ax) * ac[2] - (z - az) * ac[0]) / area;
    const toC = (ab[0] * (z - az) - ab[2] * (x - ax)) / area;
    if (toB < -1e-4 || toC < -1e-4 || toB + toC > 1 + 1e-4) continue;
    heights.push(soup[at + 1]! + toB * ab[1] + toC * ac[1]);
  }
  return heights;
}

/** Calls `read` with every foot of the walls of `course` that stand on the ground: along both faces of each piece, every `WALL_READ_STEP` m. */
function eachWallFoot(course: Track, read: (x: number, z: number, foot: number) => void): void {
  const ground = course.ground();
  const outward = Math.max(...WALL_PROFILE.map(([across]) => across));
  const lowest = Math.min(...WALL_PROFILE.map(([, up]) => up));
  for (const path of course.paths()) {
    for (const { side, ks } of wallRuns(path)) {
      for (let piece = 0; piece + 1 < ks.length; piece++) {
        const ka = ks[piece]!;
        const kb = ks[piece + 1]!;
        // A bridge's wall stands in the slab's lip, not on the ground.
        if (path.deck[ka] === 1 || path.deck[kb] === 1) continue;
        const la = wallLateral(path, ka, side);
        const lb = wallLateral(path, kb, side);
        const ya = surfY(ground, path, ka, la);
        const yb = surfY(ground, path, kb, lb);
        const ax = path.x[ka]! + path.tz[ka]! * la;
        const az = path.z[ka]! - path.tx[ka]! * la;
        const dx = path.x[kb]! + path.tz[kb]! * lb - ax;
        const dz = path.z[kb]! - path.tx[kb]! * lb - az;
        const length = Math.hypot(dx, dz);
        if (length < 1e-3) continue;
        const steps = Math.ceil(length / WALL_READ_STEP);
        for (let step = 0; step <= steps; step++) {
          const along = step / steps;
          const tx = path.tx[ka]! * (1 - along) + path.tx[kb]! * along;
          const tz = path.tz[ka]! * (1 - along) + path.tz[kb]! * along;
          const flat = Math.hypot(tx, tz) || 1;
          for (const across of [0, outward]) read(ax + dx * along + (tz / flat) * side * across, az + dz * along - (tx / flat) * side * across, ya + (yb - ya) * along + lowest);
        }
      }
    }
  }
}

describe("given dam-spine's bridge pillars, where the dam's face falls away under the deck", () => {
  const dam = courseOf("dam-spine");
  const ground = dam.ground();
  const paths = dam.paths();
  const index = new RoadIndex(paths);

  it("when each pillar's base ring is read against the ground under every one of its corners, then none stands above it", () => {
    let columns = 0;
    let highest = -Infinity;
    for (const path of paths) {
      if (!path.deck.includes(1)) continue;
      for (const [geometry] of pillarPieces(path, sections(path, 0), ground, index)) {
        if (geometry.type !== "CylinderGeometry") continue;
        columns++;
        const position = geometry.getAttribute("position");
        let base = Infinity;
        for (let corner = 0; corner < position.count; corner++) base = Math.min(base, position.getY(corner));
        for (let corner = 0; corner < position.count; corner++) {
          if (position.getY(corner) - base > 1e-6) continue;
          highest = Math.max(highest, base - ground.heightAt(position.getX(corner), position.getZ(corner), base + 1));
        }
      }
    }
    expect(columns, "round pillars built").toBeGreaterThan(40);
    expect(highest, "the highest a pillar's base stands over the ground under it (m)").toBeLessThanOrEqual(0);
  });
});

describe("given the stunt course's bridge, whose slab is open along the road", () => {
  const stunt = courseOf("stunt");
  const paths = stunt.paths();
  const slab = new Mesher();
  for (const path of paths) if (path.deck.includes(1)) addDecks(slab, path, sections(path, 0));
  const ribbons = soupOf(
    buildGroundLayers(stunt, stunt.ground(), new RoadIndex(paths), paths, paths.map((path) => sections(path, 0)))
      .filter((layer) => layer.kind === "road" || layer.kind === "runoff")
      .map((layer) => layer.m.geometry(false)),
  );

  it("when the slab's open edges are read, then a road or run-off ribbon lies within 2 cm over each of them: nothing looks into the slab", () => {
    const openings = edgeCensus(soupOf([slab.geometry(false)])).free.filter((gap) => Math.hypot(gap.to[0] - gap.from[0], gap.to[1] - gap.from[1], gap.to[2] - gap.from[2]) > OPENING_MIN);
    const bare = new Misses();
    for (const gap of openings) {
      for (const along of [0.25, 0.5, 0.75]) {
        const x = gap.from[0] + (gap.to[0] - gap.from[0]) * along;
        const y = gap.from[1] + (gap.to[1] - gap.from[1]) * along;
        const z = gap.from[2] + (gap.to[2] - gap.from[2]) * along;
        if (!heightsOver(ribbons, x, z).some((height) => height > y && height - y <= RIBBON_OVER_SLAB_MAX)) bare.note(`the open edge at (${x.toFixed(2)}, ${y.toFixed(3)}, ${z.toFixed(2)}) has no ribbon within 2 cm over it`);
      }
    }
    expect(openings.length, "open edges of the slab").toBeGreaterThan(40);
    expect(bare.count, bare.report("every open edge of the slab is under a ribbon")).toBe(0);
  });
});

describe("given each race course's walls, drawn from a foot sunk under the road", () => {
  for (const json of TRACKS) {
    const id = parseTrack(json).id;
    it(`when the ${id} walls' feet are read along both faces, then each stands at least ${WALL_BURIAL_MIN} m under the ground: no wall shows its open underside`, () => {
      const course = new Track(json);
      const ground = course.ground();
      const exposed = new Misses();
      let reads = 0;
      let leastBurial = Infinity;
      eachWallFoot(course, (x, z, foot) => {
        const burial = ground.heightAt(x, z, foot + FOOT_HINT_ABOVE) - foot;
        reads++;
        leastBurial = Math.min(leastBurial, burial);
        if (!(burial >= WALL_BURIAL_MIN)) exposed.note(`${id}: the foot at (${x.toFixed(2)}, ${foot.toFixed(2)}, ${z.toFixed(2)}) is ${burial.toFixed(3)} m under the ground`);
      });
      expect(reads, `${id}: feet read`).toBeGreaterThan(1000);
      expect(exposed.count, exposed.report(`every ${id} wall foot is under the ground (least burial ${leastBurial.toFixed(3)} m)`)).toBe(0);
    });
  }
});

describe("given a course whose walls run all round its loop", () => {
  for (const id of ["oval", "breaker-yard"]) {
    it(`when the ${id} walls are drawn, then no edge is shared by more than two triangles: a loop's wall has no buried end caps`, () => {
      const course = courseOf(id);
      const walls = new Mesher();
      for (const path of course.paths()) if (path.wallL.includes(1) || path.wallR.includes(1)) addWalls(walls, path, course.ground(), course.json.road.wallHeight);
      const census = edgeCensus(soupOf([walls.geometry(false)]));
      expect(census.tris, `${id} wall triangles`).toBeGreaterThan(1000);
      expect(census.nonManifold, `${id} wall edges of three or more triangles`).toBe(0);
    });
  }
});
