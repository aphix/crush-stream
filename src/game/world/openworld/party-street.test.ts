import { describe, expect, it } from "vitest";
import { hypot2 } from "../../kernel/physics-core.js";
import { PREFABS } from "../catalog.ts";
import { PREFAB } from "../constants.ts";
import { LAYOUT } from "./openworld-constants.ts";
import { openWorldCourse } from "./openworld-course.ts";
import { layOutLots } from "./openworld-lots.ts";
import { PLACE_NAMES } from "./openworld-programme.ts";
import { barrierProps, COOK_SPOT, partyStreet, partyThings } from "./party-street.ts";
import { serviceKerbs } from "./openworld-transit.ts";
import { AISLE_STRIDE, COUNTER_STRIDE, SEAT_STRIDE } from "./walk-graph.ts";

/** Half a parked car's length, and the narrowest a car is (m). */
const HALF_CAR = 2.4;
const CAR_WIDE = 1.6;
/** What a parked car takes of the road from its curb (m). */
const PARKED_WIDE = 2.2;
const { network, spots } = serviceKerbs();

describe("given the barriers of the block party's street", () => {
  it("when they stand, then no car fits between two of them or past them at either end, and none stands in a crossing or in a parked car", () => {
    const barriers = barrierProps();
    const half = PREFABS[PREFAB.streetBarrier].size[2] / 2;
    const { x, z0, z1, lanes } = partyStreet();
    for (const z of [z0, z1]) {
      const row = barriers.filter((barrier) => barrier.z === z && Math.abs(barrier.x - x) < LAYOUT.carriageway).map((barrier) => barrier.x).sort((a, b) => a - b);
      const edges = [x - LAYOUT.carriageway / 2, ...row.flatMap((at) => [at - half, at + half]), x + LAYOUT.carriageway / 2];
      for (let at = 0; at < edges.length; at += 2) expect(edges[at + 1]! - edges[at]!, `gap ${at / 2} (m)`).toBeLessThan(CAR_WIDE);
      for (const junction of lanes.map((lane) => Math.floor(lane / 4))) expect(Math.abs(z - network.junctionZ[junction]!), "from a junction (m)").toBeGreaterThan(network.stopBar);
      for (const lane of lanes) for (let spot = spots.laneStart[lane]!; spot < spots.laneStart[lane + 1]!; spot++) expect(Math.abs(spots.z[spot]! - z), "from a parked car's middle (m)").toBeGreaterThan(HALF_CAR + 0.5);
    }
  });

  it("when the party's place is laid, then it is the last of all places, it is entered between two parked cars from the park's sidewalk, and every spot is in the road between the parked cars, a step from any other and short of the barriers", () => {
    const { places } = layOutLots();
    const place = places.find(({ name }) => name === PLACE_NAMES.party)!;
    expect(place.name, "the last place").toBe("Block party on 9th St");
    const { x, z0, z1, lanes } = partyStreet();
    const at = Array.from({ length: place.seats!.length / SEAT_STRIDE }, (_, spot) => ({ x: place.seats![spot * SEAT_STRIDE]!, z: place.seats![spot * SEAT_STRIDE + 1]! }));
    expect(at.length, "spots, and the cook's").toBe(41);
    expect(COOK_SPOT, "the cook's, the last").toBe(40);
    for (const [spot, here] of at.entries()) {
      expect(Math.abs(here.x - x), `spot ${spot} from the middle line (m)`).toBeLessThan(LAYOUT.carriageway / 2 - PARKED_WIDE);
      expect(here.z > z0 + 1 && here.z < z1 - 1, `spot ${spot} short of the barriers`).toBe(true);
      for (const other of at.slice(spot + 1)) expect(hypot2(here.x - other.x, here.z - other.z), "between two spots (m)").toBeGreaterThan(0.9);
    }
    const parked = lanes.flatMap((lane) => Array.from(spots.z.subarray(spots.laneStart[lane]!, spots.laneStart[lane + 1]!)));
    const aisle = place.aisle!;
    let between = 0;
    for (let node = 1; node * AISLE_STRIDE < aisle.length; node++) {
      const [toX, toZ, parent] = [0, 1, 2].map((field) => aisle[node * AISLE_STRIDE + field]!) as [number, number, number];
      const [fromX, fromZ] = [aisle[parent * AISLE_STRIDE]!, aisle[parent * AISLE_STRIDE + 1]!];
      for (let share = 0; share <= 1; share += 0.05) {
        const [wayX, wayZ] = [fromX + (toX - fromX) * share, fromZ + (toZ - fromZ) * share];
        const out = Math.abs(wayX - x);
        if (out > LAYOUT.carriageway / 2 || out < LAYOUT.carriageway / 2 - PARKED_WIDE) continue;
        between++;
        for (const car of parked) expect(Math.abs(car - wayZ), "from the way in to a parked car's middle (m)").toBeGreaterThan(HALF_CAR);
      }
    }
    expect(between, "looks at the way between the cars").toBeGreaterThan(5);
  });

  it("when the grill and the tables stand, then the cook faces the grill within reach of its middle, whoever takes something faces a table across its edge, and nobody's spot is in one", () => {
    const place = layOutLots().places.find(({ name }) => name === PLACE_NAMES.party)!;
    const things = partyThings();
    const seat = (spot: number) => ({ x: place.seats![spot * SEAT_STRIDE]!, z: place.seats![spot * SEAT_STRIDE + 1]!, yaw: place.seats![spot * SEAT_STRIDE + 2]! });
    const cook = seat(COOK_SPOT);
    const grill = things.find(({ prefab }) => prefab === PREFAB.partyGrill)!;
    expect(cook.x + Math.sin(cook.yaw) * 0.65, "0.65 m before the cook, along x").toBeCloseTo(grill.x, 1);
    expect(cook.z + Math.cos(cook.yaw) * 0.65, "and along z").toBeCloseTo(grill.z, 1);
    const tables = things.filter(({ prefab }) => prefab === PREFAB.partyTable);
    const [deep, , long] = PREFABS[PREFAB.partyTable].size;
    for (let at = 0; at < place.handouts!.length; at += COUNTER_STRIDE) {
      const [x, z, yaw] = place.handouts!.subarray(at) as unknown as [number, number, number];
      expect(tables.some((table) => Math.abs(z - table.z) < long / 2 && Math.abs(x + Math.sin(yaw) * 0.82 - table.x) < 0.01 && Math.abs(x - table.x) > deep / 2 + 0.3), `taker ${at / COUNTER_STRIDE} at a table's edge`).toBe(true);
    }
    for (let spot = 0; spot < COOK_SPOT; spot++) for (const thing of things) {
      const [halfX, , halfZ] = PREFABS[thing.prefab].size.map((side) => side / 2) as [number, number, number];
      const { x, z } = seat(spot);
      expect(Math.abs(x - thing.x) > halfX + 0.25 || Math.abs(z - thing.z) > halfZ + 0.25, `spot ${spot} clear of the ${thing.prefab}`).toBe(true);
    }
  });

  it("when the city's course is laid, then what is brought for a party is listed last, so every other thing keeps its number", () => {
    const props = openWorldCourse(layOutLots()).props!;
    const count = barrierProps().length + partyThings().length;
    const isBrought = ({ prefab }: { prefab: keyof typeof PREFABS }): boolean => PREFABS[prefab].passing === true;
    expect(props.slice(-count).every(isBrought), "the last").toBe(true);
    expect(props.slice(0, -count).some(isBrought), "one before them").toBe(false);
  });
});
