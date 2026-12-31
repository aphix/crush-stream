import { describe, expect, it } from "vitest";
import { PREFAB } from "../constants.ts";
import { keepOffScreens, screensOf } from "./street-screens.ts";

/** The shelter faces +z: its glass runs along x at its back, z -0.5, and closes both ends at x 2 and -2. */
const screens = screensOf([{ prefab: PREFAB.busShelter, x: 0, z: 0, yaw: -Math.PI / 2 }]);

/** Where somebody whose own walk is at `own` ends up when her neighbors have her at `pushed`. */
function kept(own: readonly [number, number], pushed: readonly [number, number]): [number, number] {
  const xs = Float32Array.of(pushed[0]);
  const zs = Float32Array.of(pushed[1]);
  keepOffScreens(screens, xs, zs, 0, Float32Array.of(own[0]), Float32Array.of(own[1]));
  return [xs[0]!, zs[0]!];
}

describe("given the bus shelter's glass and somebody whose neighbors push her", () => {
  // mutation: sed -i 's/^    const side = own < 0 ? -1 : 1;/    const side = 1;/' src/game/world/openworld/street-screens.ts
  it("when they push her against it or through it, from behind it or from inside, then she stays a hand off it on the side she walks on", () => {
    for (const x of [-1.5, 0, 1.5]) {
      for (const pushed of [-0.6, -0.5, -0.4]) {
        expect(kept([x, -1], [x, pushed])[1], `behind it at ${x}, pushed to ${pushed}`).toBeLessThan(-0.65);
        expect(kept([x, 0], [x, pushed])[1], `inside at ${x}, pushed to ${pushed}`).toBeGreaterThan(-0.35);
      }
    }
  });

  // mutation: sed -i 's/ - Math.max(0, beside) - side/ - side/' src/game/world/openworld/street-screens.ts
  it("when they push her where there is no glass (past its end, before its open front, well behind it), then she is where they have her", () => {
    for (const [own, pushed] of [[[2.8, -1], [2.8, -0.3]], [[0, 1.2], [0.3, 0.9]], [[0, -1.6], [0, -1.1]]] as const) {
      const [x, z] = kept(own, pushed);
      expect(x, `x of ${pushed}`).toBeCloseTo(pushed[0], 6);
      expect(z, `z of ${pushed}`).toBeCloseTo(pushed[1], 6);
    }
    const [, corner] = kept([2.25, -1], [2.25, -0.45]);
    expect(corner, "just past the corner: moved").toBeLessThan(-0.5);
    expect(corner, "just past the corner: less than before the glass").toBeGreaterThan(-0.63);
  });

  it("when they push her at the end pane's post just as her walk goes round it, then she stays a hand off the post, or as near as she walks herself", () => {
    // The pane ends at z 0.53.
    expect(kept([2.04, 0.9], [2.04, 0.55])[1], "walks well clear of it").toBeCloseTo(0.73, 5);
    expect(kept([2.04, 0.65], [2.04, 0.55])[1], "walks close by it").toBeCloseTo(0.65, 5);
    expect(kept([2.04, 0.9], [2.04, 1.1])[1], "pushed away from it").toBeCloseTo(1.1, 5);
  });

  it("when she walks along behind the shelter and they push her on past its corner, then she is not brought back into the glass", () => {
    const [x, z] = kept([1.83, -1.1], [2.3, -0.61]);
    expect(x, "past the corner: x").toBeCloseTo(2.3, 5);
    expect(z, "past the corner: z").toBeCloseTo(-0.61, 5);
    const [cornerX, cornerZ] = kept([1.83, -1.1], [2.04, -0.61]);
    expect(cornerX, "at the corner: x").toBeCloseTo(2.04, 5);
    expect(cornerZ, "at the corner: a hand off the glass").toBeLessThan(-0.69);
  });
});
