import { describe, expect, it } from "vitest";
import { firstMismatch } from "../kernel/compare-arrays.test-util.ts";
import { OUTFIT, type DriverLook } from "./driver-look.ts";
import { COP_LOOK, VIP_LOOK } from "./dummy-dress.ts";
import { JOINT_NAMES, poseCensus } from "./dummy-posed-census.test-util.ts";
import { figureIn, posedOf, type PoseName } from "./dummy-posed.test-util.ts";

const TEE: DriverLook = { woman: false, shirt: 0xc0392b, pants: 0x333840, hair: 0x3a2618, hat: null, mustache: false };
const SUIT: DriverLook = { ...TEE, outfit: OUTFIT.SUIT };
const WOMAN: DriverLook = { ...TEE, woman: true };

/** The poses a player sees a person walking, running and sitting in: the strides' two extremes and a chair. */
const STRIDE_AND_SEAT: readonly PoseName[] = ["walk-a", "walk-b", "run-a", "run-b", "sit"];

/** The worst a garment of `look` does against the skin under it in `pose`: the deepest a garment vertex stands inside the skin it did not at rest, and the furthest a hem moved off and into it (mm). */
function worst(cop: boolean, look: DriverLook, pose: PoseName): { sunk: number; lift: number; sink: number } {
  const rest = posedOf(figureIn("rest", cop, look));
  const figure = figureIn(pose, cop, look);
  const census = poseCensus(figure, rest, posedOf(figure));
  return { sunk: Math.max(...JOINT_NAMES.map((joint) => census.joints[joint].sunkMm)), lift: census.hems.liftMm, sink: census.hems.sinkMm };
}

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

describe("given a man in a suit, a policeman and a stout man in a suit in the strides and sat", () => {
  // mutation: sed -i 's/, skinned: "hips" as const };/, skinned: undefined };/' src/game/present/dummy-uniform.ts
  it("when the jacket's skirt is read against the skin under it, then its hem stays within 15 mm of where it stood at rest and no garment vertex stands more than 15 mm inside the skin", () => {
    for (const pose of STRIDE_AND_SEAT) {
      const reading = worst(false, SUIT, pose);
      expect(reading.lift, `suit, ${pose}: hem off the skin (mm)`).toBeLessThanOrEqual(15);
      expect(reading.sink, `suit, ${pose}: hem into the skin (mm)`).toBeLessThanOrEqual(15);
      expect(reading.sunk, `suit, ${pose}: garment inside the skin (mm)`).toBeLessThanOrEqual(15);
    }
  });

  // mutation: sed -i 's/({ ...piece, skinned: "hips" as const }))/({ ...piece, skinned: undefined }))/' src/game/present/dummy-uniform.ts
  it("when the duty belt's holster and pouches are read against the skin, then none stands more than 15 mm inside it in a stride or sat", () => {
    for (const pose of ["walk-a", "run-a", "sit"] as const) expect(worst(true, COP_LOOK, pose).sunk, `cop, ${pose}: garment inside the skin (mm)`).toBeLessThanOrEqual(15);
  });

  // mutation: sed -i 's/    wear.bones\[v \* 3 + 2\] = hipShare(wear.position\[v \* 3 + 1\]! + settle, Math.abs(x));/    wear.bones[v * 3 + 2] = 0;/' src/game/present/dummy-skin.ts
  it("when the stout man's skirt is read against the skin, then its hem is within 50 mm of where it stood at rest and 45 mm into the skin at the most (a skirt that rides the torso alone is 66 mm off the skin in a stride)", () => {
    for (const pose of STRIDE_AND_SEAT) {
      const reading = worst(false, VIP_LOOK, pose);
      expect(reading.lift, `portly, ${pose}: hem off the skin (mm)`).toBeLessThanOrEqual(50);
      expect(reading.sink, `portly, ${pose}: hem into the skin (mm)`).toBeLessThanOrEqual(45);
    }
  });
});
