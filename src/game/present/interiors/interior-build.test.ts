import { describe, expect, it } from "vitest";
import { MAX_STOREYS, MIN_STOREYS, type InteriorPlan, type Wall } from "../../world/openworld/interior-kinds.ts";
import { planInterior } from "../../world/openworld/interior-plan.ts";
import { BAY } from "../../world/openworld/openworld-facade-solids.ts";
import { layOutLots } from "../../world/openworld/openworld-lots.ts";
import { PLACE_KIND } from "../../world/openworld/walk-graph.ts";
import { soupOf } from "../mesh-census.test-util.ts";
import { painted } from "../prefab-pieces.ts";
import { buildShell, detailSteps } from "./interior-build.ts";
import { buildDetail, roomFightArea } from "./interior-fights.test-util.ts";

const EPSILON = 1e-6;
/** A triangle's normal reads as vertical (a wall) when its y is under this, and as a floor or a sill's top when it is over the other. */
const WALL_NORMAL_Y = 0.1;
const FLAT_NORMAL_Y = 0.9;
/** How far into the room (m) the sill board must reach for the apron to read as a wall with a sill. */
const SILL_REACH_MIN = 0.05;
/** The storey counts houses are built with. */
const STOREY_COUNTS = Array.from({ length: MAX_STOREYS - MIN_STOREYS + 1 }, (_, at) => MIN_STOREYS + at);

const lots = layOutLots();
const home = lots.places.slice(0, lots.backdropStart).find((place) => place.kind === PLACE_KIND.home && place.interior === "rowhome")!;
/** The home at the origin, facing +x: the building's frame and the world's are one. */
const standing = { ...home, x: 0, z: 0, yaw: 0 };

type Triangle = { y: [number, number, number]; x: number; z: number; normalY: number };

/** The triangles of a non-indexed geometry: their heights, middle in plan and the y of their normal. */
function trianglesOf(geometry: { getAttribute(name: string): { getX(at: number): number; getY(at: number): number; getZ(at: number): number; count: number } }): Triangle[] {
  const position = geometry.getAttribute("position");
  const normal = geometry.getAttribute("normal");
  const out: Triangle[] = [];
  for (let at = 0; at + 2 < position.count; at += 3) {
    out.push({
      y: [position.getY(at), position.getY(at + 1), position.getY(at + 2)],
      x: (position.getX(at) + position.getX(at + 1) + position.getX(at + 2)) / 3,
      z: (position.getZ(at) + position.getZ(at + 1) + position.getZ(at + 2)) / 3,
      normalY: normal.getY(at),
    });
  }
  return out;
}

describe("given a room of each kind", () => {
  /** The most furnishings one step makes: a number of its own, so the source's cannot move it unseen. */
  const FURNISHINGS_A_STEP = 24;

  it("when its furnishing is made step by step, then every furnishing is made and no step makes more than 24", () => {
    for (const kind of ["rowhome", "coffee", "bar", "office", "store"] as const) {
      const plan = planInterior(lots.places.find((place) => place.interior === kind)!);
      const read = new Set<number>();
      // Where a furnishing stands is read when its pieces are made.
      const furnishings = plan.furnishings.map((piece, at) =>
        Object.defineProperty({ ...piece }, "across", {
          get: () => {
            read.add(at);
            return piece.across;
          },
        }),
      );
      const steps = detailSteps({ ...plan, furnishings });
      const made: number[] = [];
      for (let done = false; !done; ) {
        const before = read.size;
        done = steps.next().done === true;
        made.push(read.size - before);
      }
      expect(read.size, `${kind}: furnishings made`).toBe(plan.furnishings.length);
      expect(read.size, `${kind}, control: more than a step's`).toBeGreaterThan(FURNISHINGS_A_STEP);
      expect(Math.max(...made), `${kind}: the most in one step, of ${made.join(", ")}`).toBeLessThanOrEqual(FURNISHINGS_A_STEP);
    }
  });
});

describe("given the bay alcove of a rowhome's rooms", () => {
  it("when its pieces are read, then no wall of it stands higher than the sill, and a sill board lies flat at the sill's height on each of its three sides", () => {
    for (const storeys of STOREY_COUNTS) {
      const place = { ...standing, storeys };
      const plan = planInterior(place);
      const pieces = [...trianglesOf(painted(buildShell(plan).solid)), ...trianglesOf(painted(buildDetail(plan).solid))];
      for (const alcove of plan.alcoves) {
        const outside = pieces.filter((triangle) => triangle.x > plan.depth / 2 && triangle.y.every((y) => y >= alcove.floorY - EPSILON && y <= alcove.head + EPSILON));
        const walls = outside.filter((triangle) => Math.abs(triangle.normalY) < WALL_NORMAL_Y);
        expect(walls.length, `${storeys} storeys, level ${alcove.level}: wall triangles of the alcove`).toBeGreaterThan(0);
        expect(Math.max(...walls.flatMap((triangle) => triangle.y)), `${storeys} storeys, level ${alcove.level}: highest wall of the alcove (m)`).toBeLessThanOrEqual(alcove.sill + EPSILON);
        const boards = outside.filter((triangle) => Math.abs(triangle.normalY) > FLAT_NORMAL_Y && triangle.y.every((y) => Math.abs(y - alcove.sill) < EPSILON));
        expect(boards.length, `${storeys} storeys, level ${alcove.level}: triangles of the sill boards`).toBe(2 * (alcove.corners.length - 1));
      }
    }
  });

  it("when the sill board is measured against the glass's front pane, then it stands on the line of the pane and reaches back into the room from it", () => {
    const plan = planInterior(standing);
    const alcove = plan.alcoves.find((candidate) => candidate.level === 0)!;
    const frontCorners = [alcove.corners[1]!, alcove.corners[2]!];
    const frontX = plan.depth / 2 - frontCorners[0]![0];
    const [acrossLow, acrossHigh] = [Math.min(frontCorners[0]![1], frontCorners[1]![1]), Math.max(frontCorners[0]![1], frontCorners[1]![1])];
    const geometry = painted(buildShell(plan).solid);
    const position = geometry.getAttribute("position");
    const normal = geometry.getAttribute("normal");
    const onFront: number[] = [];
    for (let at = 0; at < position.count; at++) {
      const flat = Math.abs(normal.getY(at)) > FLAT_NORMAL_Y && Math.abs(position.getY(at) - alcove.sill) < EPSILON;
      if (flat && position.getX(at) > plan.depth / 2 && position.getZ(at) >= acrossLow - EPSILON && position.getZ(at) <= acrossHigh + EPSILON) onFront.push(position.getX(at));
    }
    expect(onFront.length, "vertices of the sill board along the front pane").toBeGreaterThan(0);
    expect(Math.max(...onFront), "the board's outer edge: the line of the front pane").toBeCloseTo(frontX, 6);
    expect(Math.min(...onFront), "the board's inner edge, back into the room (m)").toBeLessThanOrEqual(frontX - SILL_REACH_MIN);
  });

  it("when its floor and ceiling plates are read, then each reaches past the wall plane into the room on every storey: no slot at the bay's mouth", () => {
    for (const storeys of STOREY_COUNTS) {
      const plan = planInterior({ ...standing, storeys });
      let read = 0;
      for (const solid of [buildShell(plan).solid, buildDetail(plan).solid]) {
        const g = painted(solid);
        const p = g.getAttribute("position");
        const n = g.getAttribute("normal");
        for (const alcove of plan.alcoves) {
          for (const y of [alcove.floorY + 0.004, alcove.head - 0.004]) {
            const xs: number[] = [];
            for (let at = 0; at < p.count; at++) {
              if (Math.abs(n.getY(at)) > FLAT_NORMAL_Y && Math.abs(p.getY(at) - y) < EPSILON && Math.abs(p.getZ(at) - alcove.corners[0]![1]) < EPSILON) xs.push(p.getX(at));
            }
            if (xs.length === 0) continue;
            read++;
            expect(Math.min(...xs), `${storeys} storeys, level ${alcove.level}: the plate at y ${y} reaches into the room`).toBeLessThanOrEqual(plan.depth / 2 - 0.02 + EPSILON);
          }
        }
      }
      expect(read, `${storeys} storeys: plates read`).toBeGreaterThan(0);
    }
  });
});

describe("given the bay alcove of a rowhome's ground floor", () => {
  it("when its pieces are read, then a return of the wall closes the strip between the glass's end and the opening's edge, floor to head, on each side", () => {
    const plan = planInterior({ ...standing, storeys: 2 });
    const alcove = plan.alcoves.find((candidate) => candidate.level === 0)!;
    const wallPlaneX = plan.depth / 2;
    const built = buildShell(plan);
    const returns = [...built.solid, ...built.glass]
      .map((piece) => piece[0])
      .filter((geometry) => geometry.getAttribute("position").count === 4)
      .map((geometry) => {
        const position = geometry.getAttribute("position");
        const ys = [0, 1, 2, 3].map((at) => position.getY(at));
        const zs = [0, 1, 2, 3].map((at) => position.getZ(at));
        const flat = [0, 1, 2, 3].every((at) => Math.abs(position.getX(at) - wallPlaneX) < EPSILON);
        return { flat, y0: Math.min(...ys), y1: Math.max(...ys), z0: Math.min(...zs), z1: Math.max(...zs) };
      })
      .filter((quad) => quad.flat && Math.abs(quad.y0 - alcove.floorY) < EPSILON && Math.abs(quad.y1 - alcove.head) < EPSILON);
    expect(returns.length, "returns of the wall in the plane the glass meets").toBe(2);
    const mouthEdges = [BAY.across - BAY.width / 2, BAY.across + BAY.width / 2];
    const glassEnds = [alcove.corners[0]![1], alcove.corners[alcove.corners.length - 1]![1]];
    for (const quad of returns) {
      expect(mouthEdges.some((edge) => Math.abs(edge - quad.z0) < EPSILON || Math.abs(edge - quad.z1) < EPSILON), "one end on the opening's edge").toBe(true);
      expect(glassEnds.some((end) => Math.abs(end - quad.z0) < EPSILON || Math.abs(end - quad.z1) < EPSILON), "the other on the glass's end").toBe(true);
    }
  });
});

describe("given the shell of a shop", () => {
  it("when it is built, then its floor has a vertex at least every 1.05 m along its depth", () => {
    const shop = lots.places.find((place) => place.interior === "store")!;
    const shopStanding = { ...shop, x: 0, z: 0, yaw: 0 };
    const plan = planInterior(shopStanding);
    const p = painted(buildShell(plan).solid).getAttribute("position");
    const xs = new Set<number>();
    for (let at = 0; at < p.count; at++) if (Math.abs(p.getY(at) - (plan.floors[0]! + 0.004)) < 1e-3) xs.add(Math.round(p.getX(at) * 1000) / 1000);
    const sorted = [...xs].sort((a, b) => a - b);
    expect(sorted.length, "floor vertices").toBeGreaterThan(2);
    for (let at = 1; at < sorted.length; at++) expect(sorted[at]! - sorted[at - 1]!, `between x ${sorted[at - 1]} and ${sorted[at]}`).toBeLessThanOrEqual(1.05);
  });
});

/** The most area (m²) of same-facing coplanar faces of two paints a room may show to someone inside it. */
const FIGHT_AREA_MAX = 0.05;

describe("given the detail of each kind of room", () => {
  it("when its faces are read for coplanar overlaps of two paints that look into the room, then they add up to under 0.05 m² a kind: no gondola band, wainscot or skirting fights its upright or wall at an end", () => {
    for (const kind of ["rowhome", "coffee", "store", "office", "bar"] as const) {
      const place = lots.places.slice(0, lots.backdropStart).find((candidate) => candidate.interior === kind)!;
      const standingPlace = { ...place, storeys: 3, x: 0, z: 0, yaw: 0 };
      const plan = planInterior(standingPlace);
      expect(roomFightArea(plan), `${kind}: area of coplanar faces of two paints looking into the room (m²)`).toBeLessThanOrEqual(FIGHT_AREA_MAX);
    }
  });
});

/** The skirting stands this proud (m) of its wall and is this tall (m) at the foot of a level; a window's sill is higher than that. */
const SKIRTING_PROUD = 0.02;
const SKIRTING_BAND = 0.12;
/** How far (m) past a window's edges the skirting must run unbroken. */
const SKIRTING_PAST_WINDOW = 0.1;

/** The stretches (m along `wall`: across, or deep for a wall that runs deep) that faces looking along its thin axis, `SKIRTING_PROUD` off it at the foot of its level, cover; touching ends merged. */
function skirtingSpans(plan: InteriorPlan, wall: Wall): [number, number][] {
  const soup = soupOf(buildShell(plan).solid.map((piece) => piece[0]));
  const floor = plan.floors[wall.level]!;
  const across = wall.axis === "across";
  const out: [number, number][] = [];
  for (let t = 0; t < soup.length; t += 9) {
    const thin = [0, 3, 6].map((o) => (across ? plan.depth / 2 - soup[t + o]! : soup[t + o + 2]!));
    const along = [0, 3, 6].map((o) => (across ? soup[t + o + 2]! : plan.depth / 2 - soup[t + o]!));
    const heights = [1, 4, 7].map((o) => soup[t + o]!);
    const flat = thin.every((value) => Math.abs(value - thin[0]!) < EPSILON);
    const off = Math.abs(thin[0]! - wall.fixed) - wall.thick / 2;
    if (!flat || Math.abs(off - SKIRTING_PROUD) > EPSILON * 10 || heights.some((y) => y < floor - EPSILON || y > floor + SKIRTING_BAND + EPSILON)) continue;
    out.push([Math.min(...along), Math.max(...along)]);
  }
  out.sort((a, b) => a[0] - b[0]);
  const merged: [number, number][] = [];
  for (const span of out) {
    const last = merged[merged.length - 1];
    if (last !== undefined && span[0] <= last[1] + EPSILON) last[1] = Math.max(last[1], span[1]);
    else merged.push([span[0], span[1]]);
  }
  return merged;
}

describe("given the skirting along a wall with a window in it", () => {
  it("when it is read across the window, then it runs unbroken past both of the window's edges: no bare strip of wall where a box of the wall meets the next", () => {
    for (const kind of ["rowhome", "coffee", "store", "office", "bar"] as const) {
      const place = lots.places.slice(0, lots.backdropStart).find((candidate) => candidate.interior === kind)!;
      const standingPlace = { ...place, storeys: 3, x: 0, z: 0, yaw: 0 };
      const plan = planInterior(standingPlace);
      const wall = plan.walls.find((candidate) => candidate.shell && candidate.level === 0 && candidate.openings.some((opening) => opening.sill > SKIRTING_BAND))!;
      const window = wall.openings.find((opening) => opening.sill > SKIRTING_BAND)!;
      // Kept inside the wall, whose own ends the skirting stops a centimetre short of.
      const from = Math.max(wall.from + 0.01, window.centre - window.width / 2 - SKIRTING_PAST_WINDOW);
      const to = Math.min(wall.to - 0.01, window.centre + window.width / 2 + SKIRTING_PAST_WINDOW);
      const covering = skirtingSpans(plan, wall).filter((span) => span[0] <= from + EPSILON && span[1] >= to - EPSILON);
      expect(covering.length, `${kind}: one skirting stretch covers ${from.toFixed(2)} to ${to.toFixed(2)} m along the wall`).toBe(1);
    }
  });
});
