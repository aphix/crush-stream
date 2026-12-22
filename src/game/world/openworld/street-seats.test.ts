import { describe, expect, it } from "vitest";
import { detCos, detSin, hypot2 } from "../../kernel/physics-core.js";
import { PREFABS } from "../catalog.ts";
import { PREFAB } from "../constants.ts";
import { type Placed, placeProps, propColliders } from "../placements.ts";
import { fabricCourse } from "./openworld-fabric.test-util.ts";
import { SEAT, streetSeats } from "./street-seats.ts";

const { track } = fabricCourse();
const placed = placeProps(track);
const seats = streetSeats(placed);
const rows = Array.from({ length: seats.length / SEAT.FLOATS }, (_, row) => seats.subarray(row * SEAT.FLOATS, (row + 1) * SEAT.FLOATS));
/** The bench's seat board as it is drawn (m): its middle and half depth along the bench's front, its half length and its top. */
const BOARD = { middle: 0.02, halfDepth: 0.225, halfLength: 0.8, top: 0.48 } as const;
/** Half a sitter's width (m). */
const SITTER_HALF = 0.2;
/** Half a standing man's depth (m): the least room between the spot he walks to and any solid. */
const BODY_HALF = 0.11;

/** (x, z) in `prop`'s own frame: along its front, across it. */
function localTo(prop: Placed, x: number, z: number): { along: number; across: number } {
  const dx = x - prop.x;
  const dz = z - prop.z;
  return { along: dx * detCos(prop.yaw) - dz * detSin(prop.yaw), across: dx * detSin(prop.yaw) + dz * detCos(prop.yaw) };
}

describe("given the open world's street, its benches, café sets and the park's plaza placed", () => {
  it("when its seats are listed, then every bench has two, each with the hips over its board, facing the bench's front, at the board's height", () => {
    const benches = placed.flatMap((prop, index) => (prop.prefab === PREFAB.bench ? [{ prop, index }] : []));
    expect(benches.length, "benches placed").toBeGreaterThan(8);
    const wrong: string[] = [];
    for (const { prop, index } of benches) {
      const own = rows.filter((row) => row[SEAT.prop] === index);
      if (own.length !== 2) wrong.push(`bench ${index} has ${own.length} seats`);
      for (const row of own) {
        const hip = localTo(prop, row[SEAT.hipX]!, row[SEAT.hipZ]!);
        if (Math.abs(hip.along - BOARD.middle) > BOARD.halfDepth || Math.abs(hip.across) > BOARD.halfLength - SITTER_HALF) wrong.push(`bench ${index}: hips at ${hip.along.toFixed(2)}, ${hip.across.toFixed(2)}`);
        const front = detSin(row[SEAT.yaw]!) * detCos(prop.yaw) - detCos(row[SEAT.yaw]!) * detSin(prop.yaw);
        if (!(front > 0.999)) wrong.push(`bench ${index}: the sitter faces ${front.toFixed(2)} of the front`);
        if (Math.abs(row[SEAT.top]! - prop.y - BOARD.top) > 1e-6) wrong.push(`bench ${index}: seat top ${row[SEAT.top]}`);
      }
    }
    expect(wrong.slice(0, 3).join("; "), "bench seats out of place").toBe("");
  });

  it("when the spots he walks to are held against every solid, then half a body fits at each", () => {
    const colliders = propColliders(placed);
    expect(rows.length, "seats").toBeGreaterThan(40);
    const blocked: string[] = [];
    for (const row of rows) {
      const x = row[SEAT.walkX]!;
      const z = row[SEAT.walkZ]!;
      if (!Number.isFinite(x + z)) blocked.push(`a spot at ${x}, ${z}`);
      for (const piece of colliders) {
        if (hypot2(piece.x - x, piece.z - z) > piece.r + BODY_HALF || piece.base > 1.9) continue;
        const dx = x - piece.x;
        const dz = z - piece.z;
        const along = Math.abs(dx * detCos(piece.yaw) - dz * detSin(piece.yaw)) - piece.hx;
        const across = Math.abs(dx * detSin(piece.yaw) + dz * detCos(piece.yaw)) - piece.hz;
        const gap = piece.kind === "circle" ? hypot2(dx, dz) - piece.r : hypot2(Math.max(0, along), Math.max(0, across));
        if (!(gap >= BODY_HALF)) blocked.push(`${piece.prefab} ${gap.toFixed(2)} m from the spot at ${x.toFixed(1)}, ${z.toFixed(1)}`);
      }
    }
    expect(blocked.slice(0, 3).join("; "), "spots with no room to stand").toBe("");
  });

  it("when a café set's seats are read, then each of its two chairs is reached from either end, from a spot half a body clear of the set as it is drawn", () => {
    const [deep] = PREFABS[PREFAB.cafeSet].size;
    const sets = placed.filter((prop) => prop.prefab === PREFAB.cafeSet);
    expect(sets.length, "café sets placed").toBeGreaterThan(0);
    const wrong: string[] = [];
    for (const set of sets) {
      const own = rows.filter((row) => hypot2(row[SEAT.hipX]! - set.x, row[SEAT.hipZ]! - set.z) < 1);
      const spots = own.map((row) => localTo(set, row[SEAT.walkX]!, row[SEAT.walkZ]!));
      if (own.length !== 4 || spots.filter((spot) => spot.along > 0).length !== 2) wrong.push(`${own.length} ways in to the set at ${set.x.toFixed(1)}, ${set.z.toFixed(1)}`);
      for (const spot of spots) if (Math.abs(spot.along) < deep / 2 + BODY_HALF) wrong.push(`a spot ${Math.abs(spot.along).toFixed(2)} m along the set, inside its ${(deep / 2).toFixed(2)} m`);
    }
    expect(wrong.slice(0, 3).join("; "), "café seats with no way in").toBe("");
  });

  it("when the plaza's ring is read, then it seats twenty-four, each facing its middle", () => {
    const plaza = placed.find((prop) => prop.prefab === PREFAB.plaza)!;
    const ring = rows.filter((row) => hypot2(row[SEAT.hipX]! - plaza.x, row[SEAT.hipZ]! - plaza.z) < 7);
    expect(ring.length, "seats on the ring").toBe(24);
    const inward = ring.map((row) => ((plaza.x - row[SEAT.hipX]!) * detSin(row[SEAT.yaw]!) + (plaza.z - row[SEAT.hipZ]!) * detCos(row[SEAT.yaw]!)) / hypot2(plaza.x - row[SEAT.hipX]!, plaza.z - row[SEAT.hipZ]!));
    expect(Math.min(...inward), "the least any of them faces it (cosine)").toBeGreaterThan(0.999);
  });
});
