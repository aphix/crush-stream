import { describe, expect, it } from "vitest";
import * as THREE from "three";
import { layOutLots } from "../../world/openworld/openworld-lots.ts";
import { planInterior } from "../../world/openworld/interior-plan.ts";
import { buildDetail } from "./interior-fights.test-util.ts";
import { bakeCorner, lightingOf, type RoomLight } from "./interior-light.ts";
import { screensOf } from "./room-screens.ts";

/** A room 10 m deep and 6 m wide, one level, floor at 0 and ceiling at 3. */
const room = (parts: Partial<RoomLight>): RoomLight => ({ ambient: 0.05, fixtures: new Float32Array(0), fixtureCount: 0, panes: new Float32Array(0), paneCount: 0, boxes: new Float32Array(0), boxFrom: Int32Array.of(0, 0), lastWall: Int32Array.of(-1), levels: Float32Array.of(0, 3), levelCount: 1, halfDepth: 5, halfWidth: 3, ...parts });
const LAMP = { fixtures: Float32Array.of(0, 2.65, 0, 10, 10, 10, 0), fixtureCount: 1 };
const WINDOW = { panes: Float32Array.of(5, 1.5, 0, -1, 0, 4, 0), paneCount: 1 };
/** Lamp light (the sum of r, g, b) and daylight at a corner. */
function baked(light: RoomLight, x: number, y: number, z: number, ny: number): { lamp: number; day: number } {
  const out = new Float32Array(4);
  bakeCorner(light, x, y, z, 0, ny, 0, false, out, 0);
  return { lamp: out[0]! + out[1]! + out[2]!, day: out[3]! };
}

describe("given a room 10 m deep and 6 m wide with one ceiling lamp at its middle and one window in its street wall", () => {
  it("when the floor is baked under the lamp and 4 m from it, then the lamp's light under it is more than twice the other", () => {
    expect(baked(room(LAMP), 0, 0, 0, 1).lamp).toBeGreaterThan(2 * baked(room(LAMP), 4, 0, 0, 1).lamp);
  });

  it("when a lampless room's floor is baked at a wall and at its middle, then the corner at the wall is under 0.7 of the middle's", () => {
    const dim = room({ ambient: 0.5 });
    expect(baked(dim, 5, 0, 0, 1).lamp).toBeLessThan(0.7 * baked(dim, 0, 0, 0, 1).lamp);
  });

  it("when the floor is baked 1 m from the window and 9 m from it, then the daylight near it is more than 3 times the far one", () => {
    expect(baked(room(WINDOW), 4, 0, 0, 1).day).toBeGreaterThan(3 * baked(room(WINDOW), -4, 0, 0, 1).day);
  });

  it("when a wall stands between a corner and the lamp, then that corner gets the ambient only", () => {
    const walled = room({ ...LAMP, boxes: Float32Array.of(-2.1, 0, -3, -1.9, 3, 3), boxFrom: Int32Array.of(0, 1) });
    expect(baked(walled, -4, 0, 0, 1).lamp).toBeCloseTo(baked(room({}), -4, 0, 0, 1).lamp, 6);
    expect(baked(room(LAMP), -4, 0, 0, 1).lamp, "control: with no wall the lamp reaches it").toBeGreaterThan(1.5 * baked(room({}), -4, 0, 0, 1).lamp);
  });
});

describe("given the reception desk of an office and of the police station", () => {
  it("when nobody lives there to watch it, then the computer on it glows all the same, and lights whoever stands behind it more than the lamps alone do", () => {
    for (const interior of ["office", "station"] as const) {
      const place = layOutLots().places.find((one) => one.interior === interior)!;
      const plan = planInterior(place);
      const { glow } = buildDetail(plan);
      const desk = plan.furnishings.find(({ kind, level }) => kind === "counter" && level === 0)!;
      const at = new THREE.Vector3(plan.depth / 2 - desk.deep, plan.floors[0]! + 1.4, desk.across);
      const glows = glow.filter(([geometry]) => {
        geometry.computeBoundingBox();
        return geometry.boundingBox!.distanceToPoint(at) < 0.1;
      });
      expect(glows, `${interior}: something alight on the desk`).toHaveLength(1);
      expect(screensOf(glows), "and no TV, which would be off").toHaveLength(0);
      const light = lightingOf(plan);
      const face = (lamps: RoomLight): number => {
        const out = new Float32Array(4);
        bakeCorner(lamps, at.x - 0.6, at.y, at.z, 1, 0, 0, false, out, 0);
        return out[2]!;
      };
      const isIt = (row: number): boolean => Math.hypot(light.fixtures[row * 7]! - at.x, light.fixtures[row * 7 + 1]! - at.y, light.fixtures[row * 7 + 2]! - at.z) < 0.1;
      const lamps = { ...light, fixtures: light.fixtures.map((value, slot) => (slot % 7 > 2 && slot % 7 < 6 && isIt(Math.floor(slot / 7)) ? 0 : value)) };
      expect(face(light), `${interior}: the light on a face behind the desk`).toBeGreaterThan(face(lamps) + 0.03);
    }
  });
});
