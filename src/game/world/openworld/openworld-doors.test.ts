import { describe, expect, it } from "vitest";
import { cityOf, DAY_SECONDS } from "../../ai/civilians/busy-city.test-util.ts";
import { RESIDENT_INT, RESIDENT_INT_STRIDE } from "../../ai/civilians/civilian-constants.ts";
import { detCos, detSin, hypot2 } from "../../kernel/physics-core.js";
import { Track } from "../track.ts";
import { FACADE_FACE, facadeWindows, isOpenStyle } from "./facade-windows.ts";
import { hasStairHall, PARTITION, SIDE_DOORWAY, sideDoorAcross, SIDE_STRIP, streetDoorways } from "./interior-kinds.ts";
import { interiorDoors, interiorSolids, planInterior } from "./interior-plan.ts";
import { openWorldCourse } from "./openworld-course.ts";
import { drawnHalf } from "./openworld-facade-solids.ts";
import { layOutLots } from "./openworld-lots.ts";
import { BED_STRIDE, type Place } from "./walk-graph.ts";
import { solidsIn, wayFrom } from "./walk-in.test-util.ts";

const lots = layOutLots();
const inside = lots.places.slice(0, lots.backdropStart);
const furnished = inside.filter((place) => place.interior !== undefined);
const leaves = furnished.flatMap((place) => interiorDoors(place).map((leaf) => ({ place, leaf })));
/** A floor is within this of a door's sill, a body this wide either side of its middle, and between these heights over the floor (m). */
const SILL = 0.12;
const BODY = 0.25;
const KNEE = 0.4;
const HEAD = 1.8;
/** How far in from a doorway one stands (m), and how near its middle a place's door point is. */
const IN = 0.6;
const AT_DOOR = 0.6;
/** How near (m) one comes to a bed to lie down in it. */
const BESIDE = 1.1;

describe("given every door drawn in the fronts and backs of the city's buildings", () => {
  // mutation: sed -i '/^  d.slab(0, SIDE_FLOOR_Y, \[\], true, whole);/d' src/game/world/openworld/interior-church-layouts.ts
  it("when one steps in, then there is a floor to stand on at the door's sill, and room for a body on it", () => {
    expect(leaves.length, "control: doors").toBeGreaterThan(150);
    const wrong: string[] = [];
    for (const { place, leaf } of leaves) {
      const solids = place.host === undefined ? interiorSolids(place) : [...interiorSolids(lots.places[place.host]!), ...interiorSolids(place)];
      const x = leaf.x + IN * leaf.openX;
      const z = leaf.z + IN * leaf.openZ;
      const isFloor = solids.some((solid) => x > solid.x0 && x < solid.x1 && z > solid.z0 && z < solid.z1 && Math.abs(solid.y1 - leaf.floorY) < SILL);
      const met = solids.some((solid) => solid.y1 > leaf.floorY + KNEE && solid.y0 < leaf.floorY + HEAD && x > solid.x0 - BODY && x < solid.x1 + BODY && z > solid.z0 - BODY && z < solid.z1 + BODY);
      if (!isFloor || met) wrong.push(`${place.name}: ${isFloor ? "something stands behind its door" : "no floor behind its door"}`);
    }
    expect(wrong.join("; ")).toBe("");
  });

  // mutation: sed -i 's/^export const SIDE_DOORWAY = doorway(1.9, 0.95, 2.1);/export const SIDE_DOORWAY = doorway(-0.4, 0.95, 2.1);/' src/game/world/openworld/interior-kinds.ts
  it("when the side doors are held against the picture of their front, then none is cut through a window or the shop's own doorway", () => {
    const hosts = inside.filter((place) => place.sideDoor === true);
    expect(hosts.length, "control: buildings with a side door").toBeGreaterThan(7);
    for (const { name, style, storeys, openSides = 0, width, depth, interior } of hosts) {
      const [from, to] = [sideDoorAcross(width) - SIDE_DOORWAY.width / 2, sideDoorAcross(width) + SIDE_DOORWAY.width / 2];
      const windows = isOpenStyle(style) ? facadeWindows({ style, storeys, openSides, foot: { halfWidth: drawnHalf(width), depth: 2 * drawnHalf(depth) } }) : [];
      const glass = windows.filter((window) => window.face === FACADE_FACE.street && window.y0 < SIDE_DOORWAY.top && window.along1 > from && window.along0 < to);
      expect(glass.length, `${name}: windows behind its side door`).toBe(0);
      const own = interior === "lofts" ? [] : streetDoorways(interior!, width);
      expect(own.filter((opening) => opening.centre + opening.width / 2 > from && opening.centre - opening.width / 2 < to).length, `${name}: doorways of the shop's in its side door`).toBe(0);
    }
  });
});

/** The places people go in at that have no doorway where they do. */
function withoutDoorway(places: readonly Place[]): Place[] {
  return places.filter((place) => {
    const building = place.host === undefined ? place : lots.places[place.host]!;
    // Out of doors: a park, a stop, a yard, a roof.
    if (building.storeys === 0 || building.interior === undefined) return building.storeys > 0 && place.onRowhomeRoof !== true;
    return !leaves.some(({ leaf }) => hypot2(leaf.x - place.doorX, leaf.z - place.doorZ) < AT_DOOR);
  });
}

describe("given 300 people in each of three cities", () => {
  // mutation: sed -i 's/ || (building.interior !== undefined \&\& hasStairHall(building.interior));/ || building.interior !== undefined;/' src/game/world/openworld/openworld-lots.ts
  it.each([1, 7, 23])("when a day goes by in city %i, then every place anybody goes in at or comes out of has a doorway there: nobody goes through a wall", (seed) => {
    const crowd = cityOf(300, seed);
    const { state } = crowd;
    const been = new Set<number>();
    for (let second = 0; second < DAY_SECONDS; second++) {
      crowd.step(second, [], true);
      crowd.takeStrikes();
      for (let row = 0; row < state.capacity * RESIDENT_INT_STRIDE; row += RESIDENT_INT_STRIDE) if (state.ints[row + RESIDENT_INT.alive] === 1) been.add(state.ints[row + RESIDENT_INT.place]!);
    }
    const places = [...been].flatMap((place) => state.map.places[place] ?? []);
    expect(places.length, "control: places people were at").toBeGreaterThan(80);
    expect(places.filter((place) => place.host !== undefined).length, "control: of them in another's building").toBeGreaterThan(20);
    expect(withoutDoorway(places).map((place) => place.name).join("; ")).toBe("");
  });
});

describe("given the buildings whose flats have a street door of their own", () => {
  const halls = furnished.filter((place) => hasStairHall(place.interior!));

  // mutation: sed -i 's/^const HALL_LANDING = { front: 3.08, door: 7.55, back: 8.4 } as const;/const HALL_LANDING = { front: 3.08, door: 3.6, back: 8.4 } as const;/' src/game/world/openworld/interior-layouts.ts
  // mutation: sed -i 's/this.kind === "lofts" ? \[LOFT_DOOR\] : \[\]/[LOFT_DOOR]/' src/game/world/openworld/interior-draft.ts
  it("when the player goes in at that door, then he gets up the stair to every floor and to the bed of every flat, and the hall's wall is shut to the shop from end to end", () => {
    const ground = new Track(openWorldCourse(lots)).ground();
    expect(halls.length, "control: buildings with a stair hall").toBe(5);
    for (const building of halls) {
      const plan = planInterior(building);
      const flats = inside.filter((place) => place.host !== undefined && lots.places[place.host] === building);
      const door = flats[0]!;
      const reached = wayFrom(building, ground, solidsIn(building, []), door.doorX, door.doorZ);
      for (const [level, floor] of plan.floors.entries()) expect(reached.some((at) => Math.abs(at.y - floor) < 0.1), `${building.name}: floor ${level}`).toBe(true);
      const beds = flats.flatMap(({ name, beds: rows }) => (rows === undefined ? [] : Array.from({ length: rows.length / BED_STRIDE }, (_, bed) => ({ name, x: rows[bed * BED_STRIDE]!, z: rows[bed * BED_STRIDE + 1]! }))));
      expect(beds.length, `${building.name}: control: beds of its flats`).toBeGreaterThan(1);
      for (const { name, x, z } of beds) expect(reached.some((at) => at.y > (building.interior === "lofts" ? -1 : 1) && hypot2(at.x - x, at.z - z) < BESIDE), `${name}: its bed`).toBe(true);
      // The lofts' hall has a doorway into the flat on the ground floor.
      if (building.interior === "lofts") continue;
      const inWall = reached.filter((at) => {
        const deep = building.depth / 2 - ((at.x - building.x) * detCos(building.yaw) - (at.z - building.z) * detSin(building.yaw));
        const across = (at.x - building.x) * detSin(building.yaw) + (at.z - building.z) * detCos(building.yaw);
        return at.y < 1 && deep > IN && deep < SIDE_STRIP.deep && Math.abs(across - SIDE_STRIP.across - PARTITION / 2) < BODY;
      });
      expect(inWall.length, `${building.name}: ways through the hall's wall`).toBe(0);
    }
  });
});
