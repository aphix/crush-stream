import { describe, expect, it } from "vitest";
import { MOURNER_SPOTS, MOURNER_WAY, mournerWay, mournerWays } from "./graveyard.ts";

describe("given the places round a grave at a funeral", () => {
  // mutation: sed -i 's/ : Math.ceil(place \/ 2);/ : Math.floor(place \/ 2) + 0.5;/' src/game/world/openworld/graveyard.ts
  it("when they are all taken, then whoever stands in the second row looks between two of the first, not at a back", () => {
    const ways = mournerWays({ x: 0, z: 0, yaw: 0.4, depth: 24 });
    const GRAVE = 3;
    const spots = Array.from({ length: MOURNER_SPOTS }, (_, spot) => {
      const at = mournerWay(GRAVE, spot);
      const x = ways[at + MOURNER_WAY.x]!;
      const z = ways[at + MOURNER_WAY.z]!;
      const yaw = ways[at + MOURNER_WAY.stoneYaw]!;
      return { aside: x * Math.cos(yaw) - z * Math.sin(yaw), ahead: x * Math.sin(yaw) + z * Math.cos(yaw) };
    });
    const front = Math.max(...spots.map((spot) => spot.ahead));
    const [first, second] = [spots.filter((spot) => spot.ahead > front - 0.1), spots.filter((spot) => spot.ahead <= front - 0.1)];
    expect(Math.min(first.length, second.length), "people in the shorter row").toBeGreaterThan(1);
    for (const behind of second) expect(Math.min(...first.map((before) => Math.abs(before.aside - behind.aside))), "to the side of the nearest back (m)").toBeGreaterThan(0.25);
  });
});
