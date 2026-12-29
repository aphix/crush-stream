import { describe, expect, it } from "vitest";
import { must } from "../../kernel/must.test-util.ts";
import { hypot2 } from "../../kernel/physics-core.js";
import { BODY_GAP } from "../../ai/civilians/civilian-crowd-constants.ts";
import { ACROSS, AISLE_WALK, WALK, walkAisle } from "../../ai/civilians/society-aisle.ts";
import { buildVenueIndex, isSeatedVenue } from "../../ai/civilians/society-venues.ts";
import { interiorSolids, planInterior } from "./interior-plan.ts";
import { layOutLots } from "./openworld-lots.ts";
import { buildOpenWorldMap } from "./openworld-map.ts";
import { AISLE_STRIDE, CLERK_SPOTS, COUNTER_STRIDE, SEAT_STRIDE, STAND_COLUMNS, STAND_SPOTS, type Place } from "./walk-graph.ts";

const map = buildOpenWorldMap(layOutLots());
const venues = buildVenueIndex(map);
/** A standing body's half-width (two bodies keep 0.6 m apart). */
const BODY_HALF = 0.3;
/** A sitter keeps a body's width from a spot: the least seat-to-spot gap on the map is 0.602 m, a bar's first lane beside its first stool. */
const SITTER_CLEAR = BODY_GAP;
/** What blocks a body: anything between these heights over the ground floor (m). */
const BODY_LOW = 0.1;
const BODY_HIGH = 1.7;
const EPSILON = 1e-4;

/** Every way a spot of `place` is too close to a solid or a seat, or (a buying lane or a clerk's) off the serving counter's length. */
function faults(place: Place): string[] {
  const plan = planInterior(place);
  const floor = plan.floors[plan.room]!;
  const solids = interiorSolids(place).filter((solid) => solid.y1 > floor + BODY_LOW && solid.y0 < floor + BODY_HIGH);
  const counter = place.counter!;
  const serving = solids.find((solid) => Math.abs(solid.y1 - counter[3]!) < EPSILON && hypot2(Math.max(solid.x0 - counter[0]!, 0, counter[0]! - solid.x1), Math.max(solid.z0 - counter[1]!, 0, counter[1]! - solid.z1)) < 1);
  const lengthAlongX = serving !== undefined && serving.x1 - serving.x0 > serving.z1 - serving.z0;
  const seats = place.seats ?? new Float32Array(0);
  const found: string[] = serving === undefined ? [`${place.name}: no serving counter beside its customer spot`] : [];
  const spots = place.standSpots!;
  for (let at = 0; at < spots.length; at += 2) {
    const [x, z] = [spots[at]!, spots[at + 1]!];
    const spot = at / 2;
    // The first of the staff stand at the room's posts, not behind its counter.
    const posted = spot - STAND_COLUMNS - STAND_SPOTS;
    const kind = spot < STAND_COLUMNS ? "lane" : posted < (place.posts?.length ?? 0) / COUNTER_STRIDE ? "stand" : "clerk";
    for (const solid of solids) {
      const gap = hypot2(Math.max(solid.x0 - x, 0, x - solid.x1), Math.max(solid.z0 - z, 0, z - solid.z1));
      if (gap < BODY_HALF - EPSILON) found.push(`${place.name} ${kind} ${spot} is ${gap.toFixed(2)} m from a solid`);
    }
    for (let seat = 0; seat < seats.length; seat += SEAT_STRIDE) {
      if (seats[seat + 3]! > counter[3]!) continue;
      const gap = hypot2(seats[seat]! - x, seats[seat + 1]! - z);
      if (gap < SITTER_CLEAR - EPSILON) found.push(`${place.name} ${kind} ${spot} is ${gap.toFixed(2)} m from a seat`);
    }
    if (kind !== "stand" && serving !== undefined) {
      const along = lengthAlongX ? x : z;
      if (along < (lengthAlongX ? serving.x0 : serving.z0) - EPSILON || along > (lengthAlongX ? serving.x1 : serving.z1) + EPSILON) found.push(`${place.name} ${kind} ${spot} is past the counter's end`);
    }
  }
  return found;
}

describe("given every shop, coffee shop, bar and office of the neighbourhood with a serving counter", () => {
  const served = map.places.filter((place) => place.counter !== undefined);

  it("when its buying lanes, standing spots and clerks' spots are read, then each is a body's half-width clear of every wall and piece of furniture, off every seat, and the lanes and clerks face the counter", () => {
    expect([...new Set(served.map((place) => place.interior))].sort().join(" "), "control: the kinds with a counter").toBe("bar barber cards church club coffee garage laundry market office parlor pizza school station store");
    for (const place of served) expect(place.standSpots!.length, `spots of ${place.name}`).toBe(2 * (STAND_COLUMNS + STAND_SPOTS + CLERK_SPOTS));
    expect(served.flatMap(faults)).toEqual([]);
  });
});

/** Whether the straight leg from (ax, az) to (bx, bz) crosses the box (slab test). */
function legCrosses(solid: { x0: number; x1: number; z0: number; z1: number }, ax: number, az: number, bx: number, bz: number): boolean {
  let near = 0;
  let far = 1;
  for (const [from, along, low, high] of [[ax, bx - ax, solid.x0, solid.x1], [az, bz - az, solid.z0, solid.z1]] as const) {
    if (Math.abs(along) < 1e-9) {
      if (from < low || from > high) return false;
      continue;
    }
    near = Math.max(near, Math.min((low - from) / along, (high - from) / along));
    far = Math.min(far, Math.max((low - from) / along, (high - from) / along));
  }
  return near <= far;
}

/** Whether the walk from the door to (x, z) crosses a solid: the tree down to the nearest node (as `walkAisle` picks it), then a straight last leg. The solid a seat stands in is not one it crosses, and the stair into a room of its own is `interior-night.test.ts`'s. */
function walkCrosses({ aisle, stair }: Place, solids: readonly { x0: number; x1: number; z0: number; z1: number }[], x: number, z: number): boolean {
  must(aisle, "an aisle");
  const from = stair === undefined ? 0 : 1;
  let node = 0;
  for (let other = 1; other * AISLE_STRIDE < aisle.length; other++) {
    if (hypot2(aisle[other * AISLE_STRIDE]! - x, aisle[other * AISLE_STRIDE + 1]! - z) < hypot2(aisle[node * AISLE_STRIDE]! - x, aisle[node * AISLE_STRIDE + 1]! - z)) node = other;
  }
  const legs: number[][] = [[aisle[node * AISLE_STRIDE]!, aisle[node * AISLE_STRIDE + 1]!, x, z]];
  for (let up = node; aisle[up * AISLE_STRIDE + 2]! >= from; up = aisle[up * AISLE_STRIDE + 2]!) {
    const parent = aisle[up * AISLE_STRIDE + 2]!;
    legs.push([aisle[up * AISLE_STRIDE]!, aisle[up * AISLE_STRIDE + 1]!, aisle[parent * AISLE_STRIDE]!, aisle[parent * AISLE_STRIDE + 1]!]);
  }
  const walked = solids.filter((solid) => !(x >= solid.x0 && x <= solid.x1 && z >= solid.z0 && z <= solid.z1));
  return legs.some((leg) => walked.some((solid) => legCrosses(solid, leg[0]!, leg[1]!, leg[2]!, leg[3]!)));
}

describe("given the aisle of every shop, coffee shop, bar and office of the neighbourhood with a serving counter", () => {
  // mutation: sed -i 's/^  if (across <= ACROSS \&\& .*{$/  if (across < 0) {/' src/game/ai/civilians/society-aisle.ts
  it("when a buying lane and a standing spot or seat 1.7 m or less from it are walked between, then she goes straight across, and nothing stands in the way", () => {
    const found: string[] = [];
    let pairs = 0;
    // Nobody buys at a school's counter, the teacher's desk: a pupil walks from the door to her seat (`roomEnds`), never from a lane.
    for (const place of map.places.filter((entry) => entry.counter !== undefined && entry.interior !== "school")) {
      const plan = planInterior(place);
      const floor = plan.floors[plan.room]!;
      const solids = interiorSolids(place).filter((solid) => solid.y1 > floor + BODY_LOW && solid.y0 < floor + BODY_HIGH);
      const spots = place.standSpots!;
      const seats = place.seats ?? new Float32Array(0);
      const ends: [x: number, z: number][] = [];
      for (let spot = 0; spot < STAND_COLUMNS + STAND_SPOTS; spot++) ends.push([spots[spot * 2]!, spots[spot * 2 + 1]!]);
      for (let seat = 0; seat < seats.length; seat += SEAT_STRIDE) if (seats[seat + 3]! <= place.counter![3]!) ends.push([seats[seat]!, seats[seat + 1]!]);
      for (let lane = 0; lane < STAND_COLUMNS; lane++) {
        const [fromX, fromZ] = ends[lane]!;
        for (const [toX, toZ] of ends) {
          const straight = hypot2(toX - fromX, toZ - fromZ);
          if (straight === 0 || straight > ACROSS) continue;
          pairs++;
          AISLE_WALK[WALK.fromX] = fromX;
          AISLE_WALK[WALK.fromZ] = fromZ;
          AISLE_WALK[WALK.toX] = toX;
          AISLE_WALK[WALK.toZ] = toZ;
          AISLE_WALK[WALK.share] = 0.5;
          walkAisle(place.aisle!);
          if (AISLE_WALK[WALK.length]! > straight + EPSILON) found.push(`${place.name}: ${AISLE_WALK[WALK.length]!.toFixed(1)} m for ${straight.toFixed(1)}`);
          if (solids.some((solid) => !(toX >= solid.x0 && toX <= solid.x1 && toZ >= solid.z0 && toZ <= solid.z1) && legCrosses(solid, fromX, fromZ, toX, toZ))) found.push(`${place.name}: something stands between ${fromX.toFixed(2)}, ${fromZ.toFixed(2)} and ${toX.toFixed(2)}, ${toZ.toFixed(2)}`);
        }
      }
    }
    expect(pairs, "pairs of spots that near").toBeGreaterThan(100);
    expect(found.length, found.slice(0, 5).join("; ")).toBe(0);
  });

  it("when each lane, standing spot, clerk's spot and seat is walked to from the door, then no leg of the walk crosses a wall or a piece of furniture, the clerks' behind the counter included", () => {
    const found: string[] = [];
    for (const place of map.places.filter((entry) => entry.counter !== undefined)) {
      const plan = planInterior(place);
      const floor = plan.floors[plan.room]!;
      const solids = interiorSolids(place).filter((solid) => solid.y1 > floor + BODY_LOW && solid.y0 < floor + BODY_HIGH);
      const spots = place.standSpots!;
      for (let at = 0; at < spots.length; at += 2) {
        const spot = at / 2;
        const kind = spot < STAND_COLUMNS ? "lane" : spot < STAND_COLUMNS + STAND_SPOTS ? "stand" : "clerk";
        if (walkCrosses(place, solids, spots[at]!, spots[at + 1]!)) found.push(`${place.name} ${kind} ${spot}: a leg of the walk from the door crosses a solid`);
      }
      const seats = place.seats ?? new Float32Array(0);
      for (let seat = 0; seat < seats.length; seat += SEAT_STRIDE) {
        // Customers sit where the game seats them (`isSeatedVenue`); an office is not a seated venue, its seats are never walked to.
        if (seats[seat + 3]! > place.counter![3]! || !isSeatedVenue(venues.venueOf[map.places.indexOf(place)]!)) continue;
        if (walkCrosses(place, solids, seats[seat]!, seats[seat + 1]!)) found.push(`${place.name} seat ${seat / SEAT_STRIDE}: a leg of the walk from the door crosses a solid`);
      }
    }
    expect(found).toEqual([]);
  });
});
