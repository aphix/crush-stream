import type * as THREE from "three";
import { describe, expect, it } from "vitest";
import { ACTIVITY } from "../ai/civilians/civilian-activity.ts";
import { firstMismatch } from "../kernel/compare-arrays.test-util.ts";
import { FRAME_HZ } from "../kernel/constants.ts";
import { HOVER } from "../present/walker-rocker.ts";
import { TORSO_ABOVE_FEET } from "./body-follow.ts";
import { OnFootRest } from "./engine-onfoot-rest.ts";

const FRAME = 1 / FRAME_HZ;

/** A walker on a floor `level` m up and whether it is drawn; `run` steps the figure over it. */
function stander(level = 0) {
  const at = { x: 3, z: -2 };
  const body = {
    shown: true,
    walker: { state: "stand" as "stand" | "down", facing: 0.7, floor: { level } },
    walkerTorso(out: THREE.Vector3): boolean {
      out.set(at.x, level + TORSO_ABOVE_FEET, at.z);
      return true;
    },
    showWalker(shown: boolean): void {
      body.shown = shown;
    },
  };
  const rest = new OnFootRest();
  /** `seconds` of frames, walking along +x at `speed` m/s; what he was drawn doing, in order. */
  const run = (seconds: number, isIdle: boolean, speed = 0): number[] => {
    const seen: number[] = [];
    for (let frame = 0; frame < Math.round(seconds / FRAME); frame++) {
      at.x += speed * FRAME;
      rest.frame(FRAME, isIdle, body);
      if (rest.drawn && seen.at(-1) !== rest.pose.activity) seen.push(rest.pose.activity);
    }
    return seen;
  };
  return { at, body, rest, run };
}

describe("given the player's walker standing with nothing asked of him", () => {
  // mutation: sed -i 's/^const EASY_AFTER_S = 7;/const EASY_AFTER_S = 700;/' src/game/engine/engine-onfoot-rest.ts
  it("when he has stood for a while, then a figure is drawn in his walker's place, on its spot and facing its way, and goes from one habit to the next", () => {
    const { body, rest, run } = stander();
    run(5, true);
    expect([rest.drawn, body.shown], "after five seconds he is his own body").toEqual([false, true]);
    const seen = run(60, true);
    expect([rest.drawn, body.shown], "then the figure is drawn and the walker is not").toEqual([true, false]);
    expect([rest.pose.x, rest.pose.z, rest.pose.yaw], "where the walker stands").toEqual([3, -2, 0.7]);
    expect(rest.pose.feetY, "as high over the ground as the walker's soles").toBeCloseTo(HOVER, 6);
    expect(firstMismatch(seen.slice(0, 3), [ACTIVITY.idle, ACTIVITY.handsInPockets, ACTIVITY.checkWatch]), "what he does with the time").toBeUndefined();
  });

  // mutation: sed -i 's/^    pose.feetY = ragdolls.walker.floor.level + HOVER;/    pose.feetY = HOVER;/' src/game/engine/engine-onfoot-rest.ts
  it("when he stands on a stoop or a car's bonnet, then the figure stands as high as he does, not in the street through it", () => {
    for (const level of [0.7, 0.9]) {
      const { rest, run } = stander(level);
      run(20, true);
      expect(rest.drawn, "control: he stands easy").toBe(true);
      expect(rest.pose.feetY, "the figure's feet (m)").toBeCloseTo(level + HOVER, 6);
    }
  });

  // mutation: sed -i 's/^const BACK_S = 0.3;/const BACK_S = 30;/' src/game/engine/engine-onfoot-rest.ts
  it("when he is asked to walk, then the figure goes with him, and half a second later he is back in his own body", () => {
    const { at, body, rest, run } = stander();
    run(20, true);
    expect(rest.drawn, "control: he stands easy").toBe(true);
    run(0.1, false, 1.4);
    expect(rest.drawn, "still easing out of it").toBe(true);
    expect(Math.abs(rest.pose.x - at.x), "the figure is where the walker is (m)").toBeLessThan(1e-6);
    run(0.4, false, 1.4);
    expect([rest.drawn, body.shown], "his own body").toEqual([false, true]);
  });

  // mutation: sed -i 's/ragdolls.walker.state !== "stand" || !ragdolls/!ragdolls/' src/game/engine/engine-onfoot-rest.ts
  it("when he is knocked down, then the walker is drawn in that same frame", () => {
    const { body, rest, run } = stander();
    run(20, true);
    expect(rest.drawn, "control: he stands easy").toBe(true);
    body.walker.state = "down";
    run(FRAME, false);
    expect([rest.drawn, body.shown]).toEqual([false, true]);
  });
});
