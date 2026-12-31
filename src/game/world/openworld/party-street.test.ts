import { describe, expect, it } from "vitest";
import { hypot2 } from "../../kernel/physics-core.js";
import { PREFABS } from "../catalog.ts";
import { PREFAB } from "../constants.ts";
import { LAYOUT } from "./openworld-constants.ts";
import { openWorldCourse } from "./openworld-course.ts";
import { layOutLots } from "./openworld-lots.ts";
import { barrierProps, partyStreets } from "./party-street.ts";
import { serviceKerbs } from "./openworld-transit.ts";
import { SEAT_STRIDE } from "./walk-graph.ts";

/** Half a parked car's length, and the narrowest a car is (m). */
const HALF_CAR = 2.4;
const CAR_WIDE = 1.6;
/** What a parked car takes of the road from its curb (m). */
const PARKED_WIDE = 2.2;
const { network, spots } = serviceKerbs();

describe("given the barriers of the two streets a party may close", () => {
  it("when a street's barriers stand, then no car fits between two of them or past them at either end, and none stands in a crossing or in a parked car", () => {
    const barriers = barrierProps();
    const half = PREFABS[PREFAB.streetBarrier].size[2] / 2;
    for (const { x, z0, z1, lanes } of partyStreets()) {
      for (const z of [z0, z1]) {
        const row = barriers.filter((barrier) => barrier.z === z && Math.abs(barrier.x - x) < LAYOUT.carriageway).map((barrier) => barrier.x).sort((a, b) => a - b);
        const edges = [x - LAYOUT.carriageway / 2, ...row.flatMap((at) => [at - half, at + half]), x + LAYOUT.carriageway / 2];
        for (let at = 0; at < edges.length; at += 2) expect(edges[at + 1]! - edges[at]!, `gap ${at / 2} (m)`).toBeLessThan(CAR_WIDE);
        for (const junction of lanes.map((lane) => Math.floor(lane / 4))) expect(Math.abs(z - network.junctionZ[junction]!), "from a junction (m)").toBeGreaterThan(network.stopBar);
        for (const lane of lanes) for (let spot = spots.laneStart[lane]!; spot < spots.laneStart[lane + 1]!; spot++) expect(Math.abs(spots.z[spot]! - z), "from a parked car's middle (m)").toBeGreaterThan(HALF_CAR + 0.5);
      }
    }
  });

  it("when the two places of the party are laid, then they are the last of all places, each is entered between two parked cars from the park's sidewalk, and every spot is in the road between the parked cars, a step from any other and short of the barriers", () => {
    const { places } = layOutLots();
    expect(places.slice(-2).map(({ name }) => name), "the last places").toEqual(["Block party on 9th St", "Block party on 8th St"]);
    for (const [street, place] of places.slice(-2).entries()) {
      const { x, z0, z1, lanes } = partyStreets()[street]!;
      const at = Array.from({ length: place.seats!.length / SEAT_STRIDE }, (_, spot) => ({ x: place.seats![spot * SEAT_STRIDE]!, z: place.seats![spot * SEAT_STRIDE + 1]! }));
      expect(at.length, "spots").toBe(40);
      for (const [spot, here] of at.entries()) {
        expect(Math.abs(here.x - x), `spot ${spot} from the middle line (m)`).toBeLessThan(LAYOUT.carriageway / 2 - PARKED_WIDE);
        expect(here.z > z0 + 1 && here.z < z1 - 1, `spot ${spot} short of the barriers`).toBe(true);
        for (const other of at.slice(spot + 1)) expect(hypot2(here.x - other.x, here.z - other.z), "between two spots (m)").toBeGreaterThan(0.9);
      }
      for (const lane of lanes) for (let spot = spots.laneStart[lane]!; spot < spots.laneStart[lane + 1]!; spot++) expect(Math.abs(spots.z[spot]! - place.doorZ), "from the way in to a parked car's middle (m)").toBeGreaterThan(HALF_CAR);
    }
  });

  it("when the city's course is laid, then its barriers are the last things in it, so every other thing keeps its number", () => {
    const props = openWorldCourse(layOutLots()).props!;
    const count = barrierProps().length;
    expect(props.slice(-count).every(({ prefab }) => prefab === PREFAB.streetBarrier), "the last").toBe(true);
    expect(props.slice(0, -count).some(({ prefab }) => prefab === PREFAB.streetBarrier), "one before them").toBe(false);
  });
});
