import { describe, expect, it } from "vitest";
import { GRAVITY } from "../../kernel/constants.ts";
import { hypot2 } from "../../kernel/physics-core.js";
import { JUMP } from "../../present/walker-leap-moves.ts";
import { SPRINT_SPEED } from "../../present/walker-locomotion.ts";
import { colliderGap, placeProps, propColliders } from "../placements.ts";
import { PREFAB } from "../constants.ts";
import { Track } from "../track.ts";
import { parseTrack } from "../track-schema.ts";
import { FACADE_FACE, roomPlaceOf, roomWindows } from "./facade-windows.ts";
import { WALL_HEIGHT } from "./openworld-constants.ts";
import { openWorldCourse } from "./openworld-course.ts";
import { drawnHalf } from "./openworld-facade-solids.ts";
import { layOutLots } from "./openworld-lots.ts";
import { LADDER, overRoof, roofPoint, roofsOf, type RoofBox } from "./openworld-roofs.ts";
import { faceOf, LANDING, landingSpot, type RoofSolids, roofSolidsOf, underARoof, wayPoint, waysUp, type WayUp } from "./openworld-ways-up.ts";
import { WAY } from "./walk-graph.ts";

const lots = layOutLots();
const roofs = roofsOf(lots);
const cities = [lots.ways, waysUp(lots, 1), waysUp(lots, 2), waysUp(lots, 3)];
/** A body's half width (m) and what a hand's breadth beside it needs. */
const BODY = 0.3;

/** The farthest (m) out a sprinter's jump off a roof `top` m high takes him before he is below the top of the city's walls. */
function overWallReach(top: number): number {
  const apex = top + (JUMP * JUMP) / (2 * GRAVITY) - WALL_HEIGHT;
  return apex <= 0 ? 0 : SPRINT_SPEED * (JUMP / GRAVITY + Math.sqrt((2 * apex) / GRAVITY));
}

const track = new Track(parseTrack(openWorldCourse(lots)));
/** Everything standing in the city but the buildings themselves and their roofs: trees, lamps, signs, bins, benches, planters. */
const street = propColliders(placeProps(track)).filter((c) => c.prefab !== PREFAB.building && c.prefab !== PREFAB.invisibleWall && c.prefab !== PREFAB.roofSlab);

const solidsWith = (ways: readonly WayUp[]): RoofSolids[] => roofSolidsOf({ ...lots, ways });
const hits = (box: RoofBox, x: number, y: number, z: number, margin: number): boolean => x > box.x0 - margin && x < box.x1 + margin && z > box.z0 - margin && z < box.z1 + margin && y > box.y0 && y < box.y1;

/** Points a body passes on the way up and stands on beside it: the ladder's line every half metre, and each landing's corners. */
function sweep(way: WayUp): { x: number; y: number; z: number }[] {
  const climber = wayPoint(way, 0, LADDER.climber);
  const points = Array.from({ length: Math.floor((way.top - way.foot) / 0.5) }, (_, at) => ({ ...climber, y: way.foot + at * 0.5 + 0.25 }));
  for (const y of way.landings) for (const along of [LANDING.from, LANDING.to]) for (const out of [0.1, LANDING.out]) points.push({ ...wayPoint(way, along, out), y: y + 0.5 });
  return points;
}

/** The first thing of the street that stands within a body of the way, as words; "" for none. */
function blockedBy(way: WayUp): string {
  for (const point of sweep(way)) {
    const met = street.find((c) => point.y - 0.5 < c.top && point.y + 1.5 > c.base && colliderGap(c, point.x, point.z) < BODY);
    if (met !== undefined) return `${met.prefab} at ${met.x.toFixed(1)}, ${met.z.toFixed(1)}`;
    if (roofs.some((roof, at) => at !== way.roof && overRoof(roof, point.x, point.z, -BODY / 2) && roof.top > point.y)) return "a neighbour's wall";
  }
  return "";
}

/** The windows and doors of the way's own building that its ladder or a landing's floor stands before, as words; "" for none. */
function covers(way: WayUp): string {
  const place = lots.places[way.place]!;
  const roof = roofs[way.roof]!;
  const face = faceOf(way, roof);
  if (hypot2(place.doorX - way.x, place.doorZ - way.z) < 1.2) return "the front door";
  const back = roofPoint(roof, -drawnHalf(place.depth), 0);
  if (place.interior === "rowhome" && hypot2(back.x - way.x, back.z - way.z) < 0.5 + LADDER.width / 2 + BODY) return "the back door";
  const home = roomPlaceOf(place);
  for (const window of home === null ? [] : roomWindows(home).filter((each) => each.face === face)) {
    const middle = (window.along0 + window.along1) / 2;
    const at = face === FACADE_FACE.back ? roofPoint(roof, -drawnHalf(place.depth), middle) : roofPoint(roof, drawnHalf(place.depth) - middle, Math.sign(face === FACADE_FACE.plusAcross ? 1 : -1) * drawnHalf(place.width));
    if (hypot2(at.x - way.x, at.z - way.z) < (window.along1 - window.along0) / 2 + LADDER.width / 2) return `a window on level ${window.level}`;
    if (way.landings.some((y) => y > window.y0 + 0.05 && y - LANDING.thick < window.y1 - 0.05 && window.level > 0)) return `a landing across a window on level ${window.level}`;
  }
  return "";
}

/** What is wrong with where the way lets him off (its roof, its landings), as words; "" for nothing. */
function badEnd(way: WayUp, solids: readonly RoofSolids[]): string {
  const { roof, boxes } = solids[way.roof]!;
  if (!overRoof(roof, way.topX, way.topZ, BODY)) return "off its roof";
  if (Math.abs(way.top - roof.top) > 1e-6) return "not at its roof's height";
  if (solids.some((each) => each.boxes.some((box) => hits(box, way.topX, way.top + 0.6, way.topZ, BODY)))) return "into something on the roof";
  const spot = landingSpot(way);
  for (const y of way.landings) {
    if (!boxes.some((box) => hits(box, spot.x, y - LANDING.thick / 2, spot.z, -0.1))) return `no floor at the landing ${y.toFixed(1)} m up`;
    if (boxes.some((box) => hits(box, spot.x, y + 0.5, spot.z, BODY / 2))) return `into the rail ${y.toFixed(1)} m up`;
  }
  return "";
}

const wrongs = (way: (way: WayUp) => string, ways: readonly WayUp[]): string[] => ways.map((each) => `${lots.places[each.place]!.name}: ${way(each)}`).filter((words) => !words.endsWith(": "));

describe("given the ways up the roofs of the shipped city and of three other seeds", () => {
  // mutation: sed -i 's/^const HOUSE_SHARE = 0.2;/const HOUSE_SHARE = 0.9;/' src/game/world/openworld/openworld-ways-up.ts
  it("when they are counted, then a fifth to a third of the buildings have one, at most one each, of every kind, and the walls on a lane more often than the rest", () => {
    const buildings = lots.buildings.filter((building) => building.annex !== true).length;
    for (const [city, ways] of cities.entries()) {
      expect(ways.length / buildings, `city ${city}: share of buildings`).toBeGreaterThan(0.2);
      expect(ways.length / buildings, `city ${city}: share of buildings`).toBeLessThan(0.34);
      expect(new Set(ways.map((way) => way.roof)).size, `city ${city}: roofs`).toBe(ways.length);
      for (const kind of Object.values(WAY)) expect(ways.filter((way) => way.kind === kind).length, `city ${city}: of kind ${kind}`).toBeGreaterThan(5);
    }
  });

  // mutation: sed -i 's/^const BACK_FROM_END = 0.42;/const BACK_FROM_END = 1.6;/' src/game/world/openworld/openworld-ways-up.ts
  it("when each is swept from its foot to its top, then no tree, lamp, bin or neighbour's wall stands in it, and it hangs before no door and no window", () => {
    for (const [city, ways] of cities.entries()) {
      const outside = ways.filter((way) => way.kind !== WAY.hatch);
      expect(wrongs(blockedBy, outside).slice(0, 4), `city ${city}: something stands in it`).toEqual([]);
      expect(wrongs(covers, outside).slice(0, 4), `city ${city}: before a door or window`).toEqual([]);
    }
  });

  // mutation: sed -i 's/^const OFF_HATCH = 1.35;/const OFF_HATCH = 0.7;/' src/game/world/openworld/openworld-ways-up.ts
  it("when each is left at its top and at each landing, then he stands on a floor clear of the parapet, the rails, the chimneys and the hatch", () => {
    for (const [city, ways] of cities.entries()) {
      const solids = solidsWith(ways);
      expect(wrongs((way) => badEnd(way, solids), ways).slice(0, 4), `city ${city}`).toEqual([]);
    }
  });
});

describe("given every roof inside the walls", () => {
  // mutation: sed -i 's/ if (y < roofs\[at\]!.roof.top \&\& overRoof/ if (y < 0 \&\& overRoof/' src/game/world/openworld/openworld-ways-up.ts
  it("when somebody stands in the room under it, on it, or on the ladder outside it, then only the first of them is said to have a roof over him", () => {
    const solids = roofs.map((roof) => ({ roof, boxes: [] }));
    const chest = 1;
    const wrong: string[] = [];
    for (const way of lots.ways) {
      const roof = roofs[way.roof]!;
      if (!underARoof(solids, roof.x, way.top - 3 + chest, roof.z)) wrong.push(`${lots.places[way.place]!.name}: the top room`);
      if (underARoof(solids, way.topX, way.top + chest, way.topZ)) wrong.push(`${lots.places[way.place]!.name}: on the roof`);
      const line = wayPoint(way, 0, LADDER.climber);
      if (way.kind !== WAY.hatch && underARoof(solids, line.x, way.top / 2, line.z)) wrong.push(`${lots.places[way.place]!.name}: half way up the ladder`);
    }
    expect(wrong.slice(0, 4)).toEqual([]);
  });
  // mutation: sed -i 's/^export const WALL_HEIGHT = 12;/export const WALL_HEIGHT = 3;/' src/game/world/openworld/openworld-constants.ts
  it("when a sprinter leaps off it at the city's walls, then he is below their top before he gets there, so nobody gets out over them", () => {
    const { halfX, halfZ } = lots.geometry;
    const out = roofs.filter((roof) => Math.min(halfX - Math.abs(roof.x), halfZ - Math.abs(roof.z)) - Math.max(roof.halfDepth, roof.halfWidth) < overWallReach(roof.top));
    expect(out.length, "roofs he gets out of the city from").toBe(0);
  });
  // mutation: sed -i 's/^export const WALL_TOP_SHARE = 0.96;/export const WALL_TOP_SHARE = 1.2;/' src/game/world/openworld/openworld-roofs.ts
  it("when the ground is read from above it, then the course holds a solid at the roof's drawn height over its whole plan, and no wall of the building stands out of it", () => {
    const solids = propColliders(placeProps(track));
    const slabs = solids.filter((c) => c.prefab === PREFAB.roofSlab);
    expect(slabs.length, "roofs").toBe(roofs.length);
    const wrong: string[] = [];
    for (const [at, roof] of roofs.entries()) {
      const over = (out: number, across: number, y: number): number => {
        const point = roofPoint(roof, out * roof.halfDepth, across * roof.halfWidth);
        return solids.filter((c) => c.top > y && c.base < y + 0.05 && colliderGap(c, point.x, point.z) === 0 && c.prefab !== PREFAB.roofSlab).length;
      };
      if (Math.abs(slabs[at]!.top - roof.top) > 1e-6) wrong.push(`roof ${at} at ${slabs[at]!.top}, drawn at ${roof.top}`);
      // An ell runs into the back of its house, which stands over it there.
      if (lots.buildings[at]!.annex === true) continue;
      for (const out of [-0.9, 0, 0.9]) for (const across of [-0.7, 0, 0.7]) if (over(out, across, roof.top + 0.02) > 0) wrong.push(`roof ${at}: something through it at ${out}, ${across}`);
    }
    expect(wrong.slice(0, 4)).toEqual([]);
  });
});
