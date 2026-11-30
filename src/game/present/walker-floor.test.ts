import { describe, expect, it } from "vitest";
import { type FloorBox, WalkFloor } from "./walker-floor.ts";

/** A room's raised floor (top 0.9 m) over x 0-4 and z 0-6, and its street wall standing on it. */
const ROOM: readonly FloorBox[] = [
  { x0: 0, x1: 4, z0: 0, z1: 6, y0: 0.6, y1: 0.9 },
  { x0: 0, x1: 4, z0: 0, z1: 0.2, y0: 0.9, y1: 3 },
];

describe("given the boxes a building streamed in", () => {
  it("when a foot's sole is a hand from a floor box's top, then it is indoors; off the box's plan, or under it at the street's level, it is not", () => {
    const floor = new WalkFloor();
    floor.boxes = ROOM;
    expect(floor.indoors(2, 0.94, 3), "on the room's floor").toBe(true);
    expect(floor.indoors(8, 0.94, 3), "off the box's plan").toBe(false);
    expect(floor.indoors(2, 0.04, 3), "at the street's level under the same plan").toBe(false);
  });

  it("when no building has streamed in, then no foot is indoors", () => {
    expect(new WalkFloor().indoors(2, 0.94, 3)).toBe(false);
  });
});
