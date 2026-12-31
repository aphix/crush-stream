import { describe, expect, it } from "vitest";
import { hypot2 } from "../../kernel/physics-core.js";
import { gap } from "../collider-drawn.test-util.ts";
import { placeProps, propColliders } from "../placements.ts";
import { parseTrack } from "../track-schema.ts";
import { Track } from "../track.ts";
import { OPEN_AIR } from "./open-air.ts";
import { LAYOUT } from "./openworld-constants.ts";
import { openWorldCourse } from "./openworld-course.ts";
import { layOutLots } from "./openworld-lots.ts";
import { buildOpenWorldMap } from "./openworld-map.ts";
import { openWorldGeometry } from "./openworld-layout.ts";
import { buildParkingSpots, residentSpotAt } from "./openworld-parking.ts";
import { PLACE_NAMES } from "./openworld-programme.ts";
import { buildRoadNetwork, HEADING_DX, HEADING_DZ } from "./openworld-roads.ts";
import { AISLE_STRIDE, PLACE_KIND, SEAT_STRIDE, SECTOR, type Place } from "./walk-graph.ts";

/** Two people's middles are never nearer than this (m). */
const APART = 0.6;
/** Half a grown-up's width (m), without the arms. */
const BODY_HALF = 0.2;
/** Half the width (m) of the way a car or the trash truck takes down the middle of an alley. */
const ALLEY_LANE_HALF = 2.5;
/** Half a parked car's length and width (m). */
const CAR_HALF = { along: 2.4, across: 1 };

/** At Rita's lot: the owners of the three cars it holds, she and whoever learns it from her. */
const THREE_CARS_AND_CREW = 5;

type Spot = { x: number; z: number; top: number; like: number };

const lots = layOutLots();
const map = buildOpenWorldMap(lots);
const open = map.places.filter((place) => place.openAir !== undefined && place.doorNode >= 0);
const spotsOf = (place: Place): Spot[] => Array.from(place.openAir!, (like, spot) => ({ x: place.seats![spot * SEAT_STRIDE]!, z: place.seats![spot * SEAT_STRIDE + 1]!, top: place.seats![spot * SEAT_STRIDE + 3]!, like }));
/** What stands at a person's height: neither what is overhead, nor what is stepped over. */
const solids = propColliders(placeProps(new Track(parseTrack(openWorldCourse(lots))))).filter((solid) => solid.base < 1.6 && solid.top > 0.12);

/** The room (m) between (x, z) and the nearest solid, at a knee's and a chest's height. */
function roomAt(x: number, z: number, heights: readonly number[] = [0.4, 1.2]): number {
  let least = Infinity;
  for (const solid of solids) {
    if (Math.abs(solid.x - x) > solid.r + 2 || Math.abs(solid.z - z) > solid.r + 2) continue;
    for (const y of heights) least = Math.min(least, gap(solid, x, y, z));
  }
  return least;
}

describe("given the places of the city that lie in the open", () => {
  // mutation: sed -i 's/^  layOpenAir(lots);//' src/game/world/openworld/openworld-lots.ts
  it("when they are laid out, then the park, its court, the graveyard, the garden, the yard, every alley and the bus stop have spots for the most who are ever there, in pairs, and the park benches and steps to sit on", () => {
    const names = open.map((place) => place.name);
    for (const name of ["Moore Park", "Moore Park Court", "St. Brendan's Graveyard", "B3 Community Garden", "Kowalski's yard", "Moore Bus Stop", "A1 alley", "A2 alley", "A3 alley", "B1 alley", "B3 alley", "C1 alley", "C2 alley", "C3 alley"]) expect(names, name).toContain(name);
    for (const place of open) {
      const spots = spotsOf(place);
      const alley = place.name.endsWith("alley");
      expect(spots.length, `${place.name}: spots`).toBeGreaterThanOrEqual(alley ? 14 : place.name === PLACE_NAMES.repoLot ? THREE_CARS_AND_CREW : 8);
      if (alley) expect(spots.some((spot) => (spot.like & OPEN_AIR.steps) !== 0), `${place.name}: a step to sit on`).toBe(true);
      for (let spot = 0; spot < spots.length; spot++) if ((spots[spot]!.like & OPEN_AIR.pair) !== 0) expect(hypot2(spots[spot]!.x - spots[spot ^ 1]!.x, spots[spot]!.z - spots[spot ^ 1]!.z), `${place.name}: spot ${spot} and the other of its pair (m)`).toBeLessThan(1.3);
    }
    expect(spotsOf(open.find((place) => place.name === "Moore Park")!).filter((spot) => spot.top > 0).length, "seats in the park").toBeGreaterThan(20);
  });

  // mutation: sed -i 's/^const HALF_APART = 0.45;/const HALF_APART = 0.2;/' src/game/world/openworld/open-air.ts
  it("when every spot is held against the others, then no two are within a body's width of each other", () => {
    const all = open.flatMap((place) => spotsOf(place).map((spot, at) => ({ ...spot, name: `${place.name} ${at}` })));
    for (let a = 0; a < all.length; a++) for (let b = 0; b < a; b++) expect(hypot2(all[a]!.x - all[b]!.x, all[a]!.z - all[b]!.z), `${all[a]!.name} and ${all[b]!.name} (m)`).toBeGreaterThanOrEqual(APART);
  });

  // mutation: sed -i 's/^const STATUE_CLEAR = 1;/const STATUE_CLEAR = 0;/' src/game/world/openworld/open-air.ts
  it("when the city's solids are held against them, then nobody stands in one, whoever sits has nothing before her chest, and no way to a spot goes through one", () => {
    for (const place of open) {
      for (const [spot, { x, z, top }] of spotsOf(place).entries()) expect(top > 0 ? roomAt(x, z, [top + 0.6, top + 0.8]) : roomAt(x, z), `${place.name}: room about spot ${spot} (m)`).toBeGreaterThan(top > 0 ? 0 : BODY_HALF);
      const aisle = place.aisle!;
      for (let node = 1; node * AISLE_STRIDE < aisle.length; node++) {
        const [x, z, parent] = aisle.subarray(node * AISLE_STRIDE, node * AISLE_STRIDE + 3) as unknown as [number, number, number];
        const dx = aisle[parent * AISLE_STRIDE]! - x;
        const dz = aisle[parent * AISLE_STRIDE + 1]! - z;
        const steps = Math.ceil(hypot2(dx, dz) / 0.1);
        for (let step = 0; step <= steps; step++) expect(roomAt(x + (dx * step) / steps, z + (dz * step) / steps), `${place.name}: room on the way to point ${node} (m)`).toBeGreaterThan(0);
      }
    }
  });

  // mutation: sed -i 's/^const KERB_TO_PATH = 3;/const KERB_TO_PATH = -30;/' src/game/world/openworld/openworld-map.ts
  it("when the streets are held against them, then no spot is on a lane, in a parking space or in the middle of an alley, and a visitor's car stands within a few steps of the node she gets out at", () => {
    const geometry = openWorldGeometry(LAYOUT);
    const parking = buildParkingSpots(buildRoadNetwork(geometry));
    const { streetX, streetZ, carriageway } = geometry;
    for (const place of open) {
      for (const [spot, { x, z }] of spotsOf(place).entries()) {
        const name = `${place.name}: spot ${spot}`;
        const fromCurb = Math.min(...Array.from(streetX, (middle) => Math.abs(x - middle)), ...Array.from(streetZ, (middle) => Math.abs(z - middle))) - carriageway / 2;
        // The party's street is shut to cars for as long as anybody stands in it.
        if (place.name !== PLACE_NAMES.party) expect(fromCurb, `${name} from the curb (m)`).toBeGreaterThan(0.3);
        if (place.kind === PLACE_KIND.hide && place.name.endsWith("alley")) expect(Math.abs(z - place.doorZ), `${name} from the alley's middle (m)`).toBeGreaterThan(ALLEY_LANE_HALF);
        for (let space = 0; space < parking.count; space++) {
          const dx = x - parking.x[space]!;
          const dz = z - parking.z[space]!;
          const heading = parking.heading[space]!;
          const along = Math.abs(dx * HEADING_DX[heading]! + dz * HEADING_DZ[heading]!);
          const across = Math.abs(dx * HEADING_DZ[heading]! - dz * HEADING_DX[heading]!);
          expect(along < CAR_HALF.along && across < CAR_HALF.across + BODY_HALF, `${name} in parking space ${space}`).toBe(false);
        }
      }
      for (let owner = 0; owner < 4; owner++) {
        const space = residentSpotAt(parking, place.doorX, place.doorZ, owner);
        const node = place.kerbNodes![owner % place.kerbNodes!.length]!;
        expect(hypot2(map.graph.nodeX[node]! - parking.x[space]!, map.graph.nodeZ[node]! - parking.z[space]!), `${place.name}: from the car of visitor ${owner} to where her walk begins (m)`).toBeLessThan(25);
      }
    }
  });

  // mutation: sed -i 's/^  layOpenAir(lots);/  layOpenAir(lots); lots.places.forEach((place) => place.openAir?.fill(Math.floor(Math.random() * 8)));/' src/game/world/openworld/openworld-lots.ts
  it("when the city is laid out again, then every spot is the same: they are part of the layout, the same on every machine", () => {
    const again = layOutLots().places;
    for (const [at, place] of lots.places.entries()) {
      for (const field of ["seats", "aisle", "openAir"] as const) if (place.openAir !== undefined) expect(Buffer.from(place[field]!.buffer).equals(Buffer.from(again[at]![field]!.buffer)), `${place.name}: its ${field}`).toBe(true);
    }
  });

  // mutation: sed -i 's/side \* (GRAVE_PATH_HALF - PATH_EDGE)/side * (GRAVE_PATH_HALF + 2)/' src/game/world/openworld/graveyard.ts
  it("when the graveyard's are read, then they are along its path and none is on a grave's row", () => {
    const graveyard = open.find((place) => place.sector === SECTOR.burial)!;
    for (const { x } of spotsOf(graveyard)) expect(Math.abs(x - graveyard.doorX), "metres from the path's middle").toBeLessThan(1.2);
  });
});
