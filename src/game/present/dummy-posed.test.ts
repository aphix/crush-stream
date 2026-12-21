import { describe, expect, it } from "vitest";
import { firstMismatch } from "../kernel/compare-arrays.test-util.ts";
import { OUTFIT, type DriverLook } from "./driver-look.ts";
import { COP_LOOK, VIP_LOOK } from "./dummy-dress.ts";
import { JOINT_NAMES, poseCensus, stoopSurface, surfaceContact } from "./dummy-posed-census.test-util.ts";
import { ACTIVITY, ACTIVITY_SECONDS } from "../ai/civilians/civilian-activity.ts";
import { STOOP_SEAT_HEIGHT } from "../world/openworld/interior-kinds.ts";
import { figureAs, figureIn, posedOf, stoopUnderSitter, type PoseName } from "./dummy-posed.test-util.ts";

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
  it("when the jacket's skirt is read against the skin under it, then its hem stays within 15 mm of where it stood at rest and no garment vertex stands more than 20 mm inside the skin", () => {
    for (const pose of STRIDE_AND_SEAT) {
      const reading = worst(false, SUIT, pose);
      expect(reading.lift, `suit, ${pose}: hem off the skin (mm)`).toBeLessThanOrEqual(15);
      expect(reading.sink, `suit, ${pose}: hem into the skin (mm)`).toBeLessThanOrEqual(15);
      expect(reading.sunk, `suit, ${pose}: garment inside the skin (mm)`).toBeLessThanOrEqual(20);
    }
  });

  it("when the duty belt's holster and pouches are read against the skin, then none stands more than 15 mm inside it in a stride or sat", () => {
    for (const pose of ["walk-a", "run-a", "sit"] as const) expect(worst(true, COP_LOOK, pose).sunk, `cop, ${pose}: garment inside the skin (mm)`).toBeLessThanOrEqual(15);
  });

  it("when the stout man's skirt is read against the skin, then its hem is within 50 mm of where it stood at rest and 45 mm into the skin at the most (a skirt that rides the torso alone is 66 mm off the skin in a stride)", () => {
    for (const pose of STRIDE_AND_SEAT) {
      const reading = worst(false, VIP_LOOK, pose);
      expect(reading.lift, `portly, ${pose}: hem off the skin (mm)`).toBeLessThanOrEqual(50);
      expect(reading.sink, `portly, ${pose}: hem into the skin (mm)`).toBeLessThanOrEqual(45);
    }
  });

  it("when a hip-hung garment's triangles outside every joint's blend are read, then none has an edge stretched: a skirt or belt kit cut hard between the torso and the thigh pulls its edges 1.4 to 6.7 times their length there", () => {
    for (const [name, cop, look] of [["suit", false, SUIT], ["cop", true, COP_LOOK], ["portly", false, VIP_LOOK]] as const) {
      const rest = posedOf(figureIn("rest", cop, look));
      for (const pose of STRIDE_AND_SEAT) {
        const figure = figureIn(pose, cop, look);
        expect(poseCensus(figure, rest, posedOf(figure)).joints.elsewhere.stretch, `${name}, ${pose}: the longest an edge outside every blend grew (times its rest length)`).toBeLessThanOrEqual(1.05);
      }
    }
  });
});

describe("given a man, a woman and a policeman sat on a stoop's third step", () => {
  /** A shoe's sole stands this far (mm) under its ankle on flat ground too, and the thigh's far end may settle this far into the tread's edge. */
  const SOLE_MM = 25;
  const SEAT_SETTLE_MM = 60;

  it("when each foot is read against the treads under it, then it stands on its tread, neither sunk nor floating beyond the sole, lap folded or leaning on the knees", () => {
    for (const [name, cop, look] of [["man", false, TEE], ["woman", false, WOMAN], ["cop", true, COP_LOOK]] as const) {
      for (const pose of ["stoop-lap", "stoop-lean"] as const) {
        const figure = figureIn(pose, cop, look);
        const contact = surfaceContact(figure, posedOf(figure), stoopSurface);
        expect(contact.footGapLowMm, `${name}, ${pose}: lowest foot point over its tread (mm)`).toBeGreaterThanOrEqual(-SOLE_MM);
        expect(contact.footGapHighMm, `${name}, ${pose}: highest foot point over its tread (mm)`).toBeLessThanOrEqual(SOLE_MM);
        expect(contact.sunkMm, `${name}, ${pose}: deepest drawn point inside the steps (mm)`).toBeLessThanOrEqual(SEAT_SETTLE_MM);
      }
    }
  });
});

describe("given a man sitting down on a stoop's third step and getting up from it", () => {
  const SOLE_MM = 25;
  const POP_MM = 30;
  /** Mid-sit the toe can straddle a riser, so the lowest foot point reads that far (mm) under the tread beneath it. */
  const RISER_STRADDLE_MM = 140;
  const onStoop = { surface: STOOP_SEAT_HEIGHT, stoops: stoopUnderSitter() };
  const feetAt = (activity: number, clock: number) => {
    const rest = posedOf(figureIn("rest", false, TEE));
    const figure = figureAs({ ...onStoop, activity, clock, left: 1 }, false, TEE);
    const posed = posedOf(figure);
    expect(firstMismatch(Array.from(posed.position), Array.from(rest.position), 1e-4), "posed differs from rest").toBeDefined();
    return surfaceContact(figure, posed, stoopSurface);
  };
  const sitDown = ACTIVITY_SECONDS.sitDown;
  const standUp = ACTIVITY_SECONDS.standUp;

  it("when his feet are read through both clips, then each stands on its tread within the sole and the foot does not pop where one activity hands over to the next", () => {
    const samples = [
      ...[0.3, 0.6, 0.9, sitDown].map((t) => feetAt(ACTIVITY.sitDown, t)),
      ...[0.1, 0.4, 0.7].map((t) => feetAt(ACTIVITY.standUp, t)),
    ];
    for (const [at, contact] of samples.entries()) {
      const midSit = at === 1;
      expect(contact.footGapLowMm, `sample ${at}: lowest foot over its tread (mm)`).toBeGreaterThanOrEqual(midSit ? -RISER_STRADDLE_MM : -SOLE_MM);
      expect(contact.footGapHighMm, `sample ${at}: highest foot over its tread (mm)`).toBeLessThanOrEqual(SOLE_MM);
    }
    const [seatedAfter, seatedBefore] = [feetAt(ACTIVITY.sitSteps, 0), feetAt(ACTIVITY.standUp, 0)];
    expect(Math.abs(seatedAfter.footGapLowMm - feetAt(ACTIVITY.sitDown, sitDown).footGapLowMm), "foot change sitDown -> sitSteps (mm)").toBeLessThanOrEqual(POP_MM);
    expect(Math.abs(seatedBefore.footGapLowMm - feetAt(ACTIVITY.sitSteps, 5).footGapLowMm), "foot change sitSteps -> standUp (mm)").toBeLessThanOrEqual(POP_MM);
    expect(standUp, "standUp clip is longer than the last sample").toBeGreaterThan(0.7);
  });
});

describe("given a man sitting on a seat 0.1 m up, with stoops about but not under him", () => {
  it("when his legs are read, then they are the legs he has with no stoops at all", () => {
    const legs = (stoops: ReturnType<typeof stoopUnderSitter> | null) => {
      const rest = posedOf(figureIn("rest", false, TEE));
      const figure = figureAs({ activity: ACTIVITY.sit, clock: 5, surface: 0.45, y: 0.1, x: 3, stoops }, false, TEE);
      const posed = posedOf(figure);
      expect(firstMismatch(Array.from(posed.position), Array.from(rest.position), 1e-4), "posed differs from rest").toBeDefined();
      return Array.from(posed.position);
    };
    expect(firstMismatch(legs(stoopUnderSitter()), legs(null), 1e-6), "first vertex that differs").toBeUndefined();
  });
});
