import { describe, expect, it } from "vitest";
import { firstMismatch } from "../kernel/compare-arrays.test-util.ts";
import type { DriverLook } from "./driver-look.ts";
import { COP_LOOK, VIP_LOOK } from "./dummy-dress.ts";
import { figureIn, posedOf } from "./dummy-posed.test-util.ts";

const TEE: DriverLook = { woman: false, shirt: 0xc0392b, pants: 0x333840, hair: 0x3a2618, hat: null, mustache: false };
const WOMAN: DriverLook = { ...TEE, woman: true };

describe("given a figure of each build posed as the game draws it", () => {
  // mutation: sed -i 's/    (1 - w) \* (data\[ta + 1\]! + _pa.y) + w \* (data\[tb + 1\]! + _pb.y),/    (1 - w) * (data[ta + 1]! + _pa.y) + w * (data[tb + 1]! + _pb.y) + 0.001,/' src/game/present/dummy-rig.ts
  it("when the rest pose is skinned, then every drawn vertex equals the hung export's, vertex for vertex: the pose path the showcase export writes is the game's", () => {
    for (const [name, cop, look] of [["man", false, TEE], ["woman", false, WOMAN], ["portly man", false, VIP_LOOK], ["cop", true, COP_LOOK]] as const) {
      const rest = posedOf(figureIn("rest", cop, look));
      const [skinned, hung]: number[][] = [[], []];
      for (let v = 0; v < rest.drawn.length; v++) {
        if (rest.drawn[v] === 0) continue;
        for (let axis = 0; axis < 3; axis++) {
          skinned.push(rest.position[v * 3 + axis]!);
          hung.push(rest.hung[v * 3 + axis]!);
        }
      }
      expect(skinned.length, `${name}: drawn vertices`).toBeGreaterThan(3000);
      expect(firstMismatch(skinned, hung, 1e-6), `${name}: first vertex that differs`).toBeUndefined();
    }
  });
});
