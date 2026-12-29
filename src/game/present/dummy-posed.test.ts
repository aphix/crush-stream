import * as THREE from "three";
import { describe, expect, it } from "vitest";
import { firstMismatch } from "../kernel/compare-arrays.test-util.ts";
import { FRAME_HZ } from "../kernel/constants.ts";
import { OUTFIT, type DriverLook } from "./driver-look.ts";
import { BODY_VERTICES } from "./dummy-bodies.ts";
import { BONES_ATTRIBUTE } from "./dummy-rig.ts";
import { COP_LOOK, VIP_LOOK } from "./dummy-dress.ts";
import { BONE_NAMES, footBreaks, footReadings, JOINT_NAMES, jointCrossingMm, poseCensus, stoopSurface, surfaceContact } from "./dummy-posed-census.test-util.ts";
import { ACTIVITY, ACTIVITY_SECONDS } from "../ai/civilians/civilian-activity.ts";
import { CAR_DOOR, carDoorOpenness } from "../ai/civilians/civilian-car-door.ts";
import { blankAtDoor, copAtDoor, PAIR_SECONDS, pairDoorOpenness, suspectAtDoor } from "../ai/openworld-crime/car-boarding.ts";
import { EVERYDAY_BODIES } from "../ai/openworld-traffic/traffic-constants.ts";
import { type BodyStyle, CAR_STYLES } from "../vehicle/car-variants.ts";
import { DRIVER_SIDE } from "../vehicle/constants.ts";
import { buildCar, drawnField } from "../vehicle/drawn-body.test-util.ts";
import { STOOP_SEAT_HEIGHT } from "../world/openworld/interior-kinds.ts";
import { CarShell, DriverDoor } from "./dummy-door.test-util.ts";
import { KINDS_ATTRIBUTE, ROLE, SUITED } from "./dummy-rig.ts";
import { TriangleGrid } from "./dummy-posed-geometry.test-util.ts";
import { figureAs, figureIn, posedOf, STOOP_SEAT_ROOT, stoopUnderSitter, type Figure, type PoseName } from "./dummy-posed.test-util.ts";
import { RUN_SPEED, WALK_SPEED } from "./walker-locomotion.ts";

const TEE: DriverLook = { woman: false, shirt: 0xc0392b, pants: 0x333840, hair: 0x3a2618, hat: null, mustache: false };
const SUIT: DriverLook = { ...TEE, outfit: OUTFIT.SUIT };
const WOMAN: DriverLook = { ...TEE, woman: true };

/** The heights (m over the ground) of the driver's seat top and of a driver's soles in a car of `style`. */
const seatIn = ({ seats, tubs }: Pick<BodyStyle, "seats" | "tubs">) => ({ surface: seats.front[1] - CAR_DOOR.hipOverSeat, floor: tubs[0]![2] + CAR_DOOR.soleOverFloor });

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

/** The longest any wear edge that crosses the centre line grew over its rest length in `pose`: found by where the edge lies (its ends on either side of x = 0 at rest), not by vertex number. */
function worstCentreEdge(cop: boolean, look: DriverLook, pose: PoseName): number {
  const rest = posedOf(figureIn("rest", cop, look));
  const posed = posedOf(figureIn(pose, cop, look));
  const length = (p: Float32Array, a: number, b: number): number => Math.hypot(p[a * 3]! - p[b * 3]!, p[a * 3 + 1]! - p[b * 3 + 1]!, p[a * 3 + 2]! - p[b * 3 + 2]!);
  let worst = 0;
  for (let t = 0; t < posed.index.length; t += 3) {
    for (let e = 0; e < 3; e++) {
      const [a, b] = [posed.index[t + e]!, posed.index[t + ((e + 1) % 3)]!];
      if (a < BODY_VERTICES || b < BODY_VERTICES || rest.position[a * 3]! * rest.position[b * 3]! >= 0 || length(rest.position, a, b) < 0.01) continue;
      worst = Math.max(worst, length(posed.position, a, b) / length(rest.position, a, b));
    }
  }
  return worst;
}

/** The sharpest fold (degrees) any edge of the wear at the back (rest z < 0) gains over rest in `pose`: the angle between its two triangles' normals, posed minus at rest. */
function worstBackFold(look: DriverLook, pose: PoseName): number {
  const rest = posedOf(figureIn("rest", false, look)).position;
  const posed = posedOf(figureIn(pose, false, look));
  const unitNormal = (p: Float32Array, t: number): number[] => {
    const [a, b, c] = [posed.index[t]!, posed.index[t + 1]!, posed.index[t + 2]!];
    const u = [0, 1, 2].map((k) => p[b * 3 + k]! - p[a * 3 + k]!) as [number, number, number];
    const v = [0, 1, 2].map((k) => p[c * 3 + k]! - p[a * 3 + k]!) as [number, number, number];
    const n = [u[1] * v[2] - u[2] * v[1], u[2] * v[0] - u[0] * v[2], u[0] * v[1] - u[1] * v[0]];
    const length = Math.hypot(n[0]!, n[1]!, n[2]!) || 1;
    return n.map((x) => x / length);
  };
  const sides = new Map<string, number[]>();
  for (let t = 0; t < posed.index.length; t += 3) {
    for (let e = 0; e < 3; e++) {
      const [a, b] = [posed.index[t + e]!, posed.index[t + ((e + 1) % 3)]!];
      if (a < BODY_VERTICES || b < BODY_VERTICES || rest[a * 3 + 2]! >= 0 || rest[b * 3 + 2]! >= 0) continue;
      const key = `${Math.min(a, b)}:${Math.max(a, b)}`;
      sides.set(key, [...(sides.get(key) ?? []), t]);
    }
  }
  let worst = 0;
  for (const pair of sides.values()) {
    if (pair.length !== 2) continue;
    const fold = (p: Float32Array): number => {
      const [m, n] = [unitNormal(p, pair[0]!), unitNormal(p, pair[1]!)];
      return Math.acos(Math.max(-1, Math.min(1, m[0]! * n[0]! + m[1]! * n[1]! + m[2]! * n[2]!)));
    };
    worst = Math.max(worst, fold(posed.position) - fold(rest));
  }
  return (worst * 180) / Math.PI;
}

describe("given a man in a suit, a policeman and a stout man in a suit in the strides and sat", () => {
  it("when the wear's edges across the centre line are read in the run, then none is more than 2.5 times its rest length: a jacket skirt closed over both legs is a web of cloth between them (4.7 times)", () => {
    for (const [name, look] of [["suit", SUIT], ["portly", VIP_LOOK]] as const) {
      for (const pose of ["walk-a", "run-a", "run-b"] as const) expect(worstCentreEdge(false, look, pose), `${name}, ${pose}: the longest an edge across the centre line grew (times its rest length)`).toBeLessThanOrEqual(2.5);
    }
  });
  it("when the back of each suit is read in the strides, sat and kneeling, then no edge folds more than 60 degrees beyond its rest angle: a skirt whose back centre follows the two legs separately is creased 87 to 139 degrees", () => {
    for (const [name, look] of [["suit", SUIT], ["portly", VIP_LOOK]] as const) {
      for (const pose of ["walk-a", "run-a", "sit", "kneel"] as const) expect(worstBackFold(look, pose), `${name}, ${pose}: the sharpest back fold gained (degrees)`).toBeLessThanOrEqual(60);
    }
  });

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
  const onStoop = { ...STOOP_SEAT_ROOT, stoops: stoopUnderSitter() };
  const feetAt = (activity: number, clock: number) => {
    const rest = posedOf(figureIn("rest", false, TEE));
    const figure = figureAs({ ...onStoop, activity, clock, left: 1 }, false, TEE);
    const posed = posedOf(figure);
    expect(firstMismatch(Array.from(posed.position), Array.from(rest.position), 1e-4), "posed differs from rest").toBeDefined();
    return surfaceContact(figure, posed, stoopSurface);
  };
  const sitDown = ACTIVITY_SECONDS.sitDown;
  const standUp = ACTIVITY_SECONDS.standUp;

  const FRAME_S = 1 / FRAME_HZ;
  const footsAt = (activity: number, clock: number) => {
    const figure = figureAs({ ...onStoop, activity, clock, left: 1 }, false, TEE);
    return footReadings(figure, posedOf(figure), stoopSurface);
  };

  it("when his feet are read through both clips, then a planted foot stands on its tread within the sole, a foot between treads is never below the lower one, and the foot does not pop where one activity hands over to the next", () => {
    const samples = [
      ...[0.3, 0.6, 0.9, sitDown].map((t) => [ACTIVITY.sitDown, t] as const),
      ...[0.1, 0.4, 0.7].map((t) => [ACTIVITY.standUp, t] as const),
    ];
    for (const [at, [activity, clock]] of samples.entries()) {
      const [feet, before] = [footsAt(activity, clock), footsAt(activity, clock - FRAME_S)];
      for (const side of [0, 1]) expect(footBreaks(feet[side]!, before[side]!.lowY, SOLE_MM, STOOP_SEAT_HEIGHT), `sample ${at}, foot ${side}`).toBeNull();
    }
    const [seatedAfter, seatedBefore] = [feetAt(ACTIVITY.sitSteps, 0), feetAt(ACTIVITY.standUp, 0)];
    expect(Math.abs(seatedAfter.footGapLowMm - feetAt(ACTIVITY.sitDown, sitDown).footGapLowMm), "foot change sitDown -> sitSteps (mm)").toBeLessThanOrEqual(POP_MM);
    expect(Math.abs(seatedBefore.footGapLowMm - feetAt(ACTIVITY.sitSteps, 5).footGapLowMm), "foot change sitSteps -> standUp (mm)").toBeLessThanOrEqual(POP_MM);
    expect(standUp, "standUp clip is longer than the last sample").toBeGreaterThan(0.7);
  });
});

describe("given every build and outfit sat on a stoop's third step", () => {
  /** The seat's lowest point may be this far (mm) inside the tread, and this far above it; the body may sink into the steps by no more than a shoe's sole. */
  const INSIDE_MM = 10;
  const ABOVE_MM = 15;
  const SOLE_AND_SKIN_MM = 30;
  const TRANSITION_SUNK_MM = 40;
  const onStoop = { ...STOOP_SEAT_ROOT, stoops: stoopUnderSitter() };
  const looks = [
    ["man", false, TEE],
    ["long sleeve", false, { ...TEE, outfit: OUTFIT.LONG_SLEEVE }],
    ["suit", false, SUIT],
    ["portly suit", false, VIP_LOOK],
    ["cop", true, COP_LOOK],
    ["woman", false, WOMAN],
    ["woman suit", false, { ...WOMAN, outfit: OUTFIT.SUIT }],
    ["woman long sleeve", false, { ...WOMAN, outfit: OUTFIT.LONG_SLEEVE }],
  ] as const;

  it("when each look is read sat in the lap, leaning, just sat down and about to stand, then its seat's lowest point rests on the tread and nothing drawn is sunk into the steps or the riser behind", () => {
    for (const [name, cop, look] of looks) {
      const figures = [
        ["lap", figureIn("stoop-lap", cop, look)],
        ["lean", figureIn("stoop-lean", cop, look)],
        ["sat down", figureAs({ ...onStoop, activity: ACTIVITY.sitDown, clock: ACTIVITY_SECONDS.sitDown, left: 1 }, cop, look)],
        ["standing up", figureAs({ ...onStoop, activity: ACTIVITY.standUp, clock: 0, left: 1 }, cop, look)],
      ] as const;
      for (const [pose, figure] of figures) {
        const contact = surfaceContact(figure, posedOf(figure), stoopSurface);
        expect(contact.seatGapMm, `${name}, ${pose}: seat's lowest point over the tread (mm)`).toBeGreaterThanOrEqual(-INSIDE_MM);
        expect(contact.seatGapMm, `${name}, ${pose}: seat's lowest point over the tread (mm)`).toBeLessThanOrEqual(ABOVE_MM);
        expect(contact.sunkMm, `${name}, ${pose}: deepest drawn point inside the steps (mm)`).toBeLessThanOrEqual(SOLE_AND_SKIN_MM);
      }
    }
  });

  it("when each look sits down and stands up, sampled every 0.1 s while its feet are planted, then nothing drawn is sunk more than a shoe's sole and a hand into the steps or the riser behind", () => {
    for (const [name, cop, look] of looks) {
      const samples = [
        ...[0.3, 0.4, 0.5, 0.6, 0.7, 0.8, 0.9, 1, ACTIVITY_SECONDS.sitDown].map((clock) => [`sitDown ${clock}`, ACTIVITY.sitDown, clock] as const),
        ...[0, 0.1, 0.2, 0.3, 0.4, 0.5, 0.6, 0.7, 0.8].map((clock) => [`standUp ${clock}`, ACTIVITY.standUp, clock] as const),
      ];
      for (const [pose, activity, clock] of samples) {
        const figure = figureAs({ ...onStoop, activity, clock, left: 1 }, cop, look);
        expect(surfaceContact(figure, posedOf(figure), stoopSurface).sunkMm, `${name}, ${pose}: deepest drawn point inside the steps (mm)`).toBeLessThanOrEqual(TRANSITION_SUNK_MM);
      }
    }
  });

  it("when a man, a portly man and a woman sit down and stand up, sampled every 1/60 s while their feet are planted, then no foot's lowest point moves more than 45 mm in one frame: a foot changes tread over several frames", () => {
    const FRAME_S = 1 / FRAME_HZ;
    const ONE_FRAME_MM = 45;
    const lowestFoot = (figure: Figure): number => {
      const bones = figure.mesh.geometry.getAttribute(BONES_ATTRIBUTE).array as Float32Array;
      const posed = posedOf(figure);
      let lowest = Infinity;
      for (let v = 0; v < posed.drawn.length; v++) {
        const bone = bones[v * 4 + 2]! < 0.5 ? bones[v * 4]! : bones[v * 4 + 1]!;
        if (posed.drawn[v] === 1 && bone >= 10) lowest = Math.min(lowest, posed.position[v * 3 + 1]!);
      }
      return lowest * 1000;
    };
    for (const [name, look] of [["man", TEE], ["portly", VIP_LOOK], ["woman", WOMAN]] as const) {
      for (const [clip, activity, from, to] of [["sitDown", ACTIVITY.sitDown, 0.25, ACTIVITY_SECONDS.sitDown], ["standUp", ACTIVITY.standUp, 0, 0.82]] as const) {
        let before = NaN;
        for (let frame = Math.round(from / FRAME_S); frame <= Math.round(to / FRAME_S); frame++) {
          const low = lowestFoot(figureAs({ ...onStoop, activity, clock: frame * FRAME_S, left: 1 }, false, look));
          if (!Number.isNaN(before)) expect(Math.abs(low - before), `${name}, ${clip} frame ${frame}: foot's lowest point moved (mm)`).toBeLessThanOrEqual(ONE_FRAME_MM);
          before = low;
        }
      }
    }
  });

  it("when a look sits on the stoop, then its hips stand where its own seat rests on the tread: the portly man's hips stand higher than the thin man's", () => {
    const hipAt = (cop: boolean, look: DriverLook): number => {
      const figure = figureIn("stoop-lap", cop, look);
      const hip = new THREE.Vector3();
      figure.mesh.partPoint(figure.slot, 0, new THREE.Vector3(0, 0.84, 0), hip);
      return hip.y;
    };
    expect(hipAt(false, VIP_LOOK) - hipAt(false, TEE), "portly hips over the man's (m)").toBeGreaterThan(0.02);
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

/** The lowest drawn shoe vertex (m) of `figure`. */
function lowestShoe(figure: Figure): number {
  const posed = posedOf(figure);
  const kinds = figure.mesh.geometry.getAttribute(KINDS_ATTRIBUTE);
  let low = Infinity;
  for (let v = 0; v < posed.drawn.length; v++) if (posed.drawn[v] === 1 && kinds.getX(v) === ROLE.SHOE) low = Math.min(low, posed.position[v * 3 + 1]!);
  return low;
}

describe("given a person walking and running through a stride", () => {
  const SLACK_MM = 3;
  const PHASES = 16;

  it("when the lowest shoe vertex is read over sixteen phases of the walk and the run, then no gait takes it more than 3 mm under where it stands at rest: the trailing toe rolls on the ground, it does not dig through it", () => {
    for (const [name, cop, look] of [["man", false, TEE], ["woman", false, WOMAN], ["suit", false, SUIT], ["portly", false, VIP_LOOK], ["cop", true, COP_LOOK]] as const) {
      const standing = lowestShoe(figureIn("rest", cop, look));
      for (const [gait, speed] of [["walk", WALK_SPEED], ["run", RUN_SPEED]] as const) {
        let low = Infinity;
        for (let k = 0; k < PHASES; k++) low = Math.min(low, lowestShoe(figureAs({ speed, stride: (k / PHASES) * 2 * Math.PI }, cop, look)));
        expect((standing - low) * 1000, `${name}, ${gait}: lowest shoe vertex under the standing one (mm)`).toBeLessThanOrEqual(SLACK_MM);
      }
    }
  });
});

describe("given a figure of each build with the upper arm raised at the shoulder", () => {
  /** The deepest the skin crosses itself (mm) at the shoulder in `pose`, read against the same look at rest. */
  const shoulderCrossingMm = (cop: boolean, look: DriverLook, pose: PoseName): number => {
    const rest = posedOf(figureIn("rest", cop, look));
    const figure = figureIn(pose, cop, look);
    const posed = posedOf(figure);
    expect(firstMismatch(Array.from(posed.position), Array.from(rest.position), 1e-3), `${pose}: posed differs from rest`).toBeDefined();
    return poseCensus(figure, rest, posed).joints.shoulder.deepestMm;
  };

  /** The deepest an armpit may cross the torso (mm). */
  const ARMPITS = [["man", false, TEE, 18], ["woman", false, WOMAN, 16], ["suit", false, SUIT, 18], ["portly man", false, VIP_LOOK, 32]] as const;

  it("when he punches, aims or pushes off a car, then the armpit crosses the torso by under 18 mm (the woman 16, the portly man 32)", () => {
    for (const [name, cop, look, mm] of ARMPITS) {
      for (const pose of ["punch-reach", "aim", "car-out-push"] as const) expect(shoulderCrossingMm(cop, look, pose), `${name}, ${pose}: deepest shoulder crossing (mm)`).toBeLessThan(mm);
    }
  });

  it("when he pushes a car's door open from the seat of each body residents drive, then at no frame from its first move until his hand has left it is the armpit deeper than that (38 mm on the man following it to its stop)", () => {
    /** Seconds into the clip: before it the door is shut and nobody moves. */
    const PUSH = { from: 0.2, to: 0.6 } as const;
    for (const [name, cop, look, mm] of ARMPITS) {
      const rest = posedOf(figureIn("rest", cop, look));
      let [deepest, where, widest] = [0, "", 0];
      for (const id of EVERYDAY_BODIES) {
        for (let frame = Math.round(PUSH.from * FRAME_HZ); frame <= Math.round(PUSH.to * FRAME_HZ); frame++) {
          const clock = frame / FRAME_HZ;
          const figure = figureAs({ activity: ACTIVITY.carOut, clock, left: ACTIVITY_SECONDS.carOut - clock, ...seatIn(CAR_STYLES[id]) }, cop, look);
          const deep = jointCrossingMm(figure, rest, posedOf(figure), "shoulder");
          if (deep > deepest) [deepest, where] = [deep, `${id} at ${clock.toFixed(2)} s`];
          widest = Math.max(widest, carDoorOpenness(ACTIVITY.carOut, clock));
        }
      }
      expect(widest, "control: the door swung while he was read (share of fully open)").toBeGreaterThan(0.5);
      expect(deepest, `${name}: deepest shoulder crossing, ${where} (mm)`).toBeLessThan(mm);
    }
  });

  it("when no arm is raised, then every drawn vertex is exactly where the hung rest puts it", () => {
    for (const [name, cop, look] of [["man", false, TEE], ["woman", false, WOMAN], ["portly man", false, VIP_LOOK]] as const) {
      const rest = posedOf(figureIn("rest", cop, look));
      const [skinned, hung]: number[][] = [[], []];
      for (let v = 0; v < rest.drawn.length; v++) {
        if (rest.drawn[v] === 0) continue;
        for (let axis = 0; axis < 3; axis++) {
          skinned.push(rest.position[v * 3 + axis]!);
          hung.push(rest.hung[v * 3 + axis]!);
        }
      }
      expect(firstMismatch(skinned, hung, 0), `${name}: first vertex that differs`).toBeUndefined();
    }
  });
});

describe("given a woman in a suit", () => {
  const WOMAN_SUIT: DriverLook = { ...WOMAN, outfit: OUTFIT.SUIT };
  /** The shirt V's top and point (m) and its half width at the top, the same V a man's suit has, and the widest the front is laid under the lapels. */
  const [V_TOP, V_POINT, V_HALF, V_MOST] = [1.455, 1.1, 0.085, 0.072];
  /** Its rows and the corners in each: the first of the suit's collar-white; the shirt's collar comes after. */
  const [V_ROWS, V_COLUMNS] = [7, 5];
  const halfAt = (y: number): number => Math.min(V_MOST, Math.max(0.0005, (V_HALF * (y - V_POINT)) / (V_TOP - V_POINT)));

  /** Her shirt V's vertices, top row first, standing and in `pose`. */
  function shirtV(look: DriverLook, pose: PoseName) {
    // The figures share one mesh: the rest is read before the pose is put on it, and the pose read at once.
    const rest = posedOf(figureIn("rest", false, look));
    const figure = figureIn(pose, false, look);
    const kinds = figure.mesh.geometry.getAttribute(KINDS_ATTRIBUTE);
    const posed = posedOf(figure);
    const wear: number[] = [];
    for (let v = BODY_VERTICES; v < rest.drawn.length; v++) if (rest.drawn[v] !== 0 && kinds.getX(v) === ROLE.COLLAR && (kinds.getY(v) & SUITED) !== 0) wear.push(v);
    return { rest, posed, front: wear.slice(0, V_ROWS * V_COLUMNS) };
  }

  /** How far (mm) her V stands over the skin under it, at its worst, in `pose`: the skin's own motion (her bust's lag) against the V's. */
  function marginMm(pose: PoseName): number {
    const { rest, posed, front } = shirtV(WOMAN_SUIT, pose);
    const triangles: number[] = [];
    for (let corner = 0; corner < (V_ROWS - 1) * V_COLUMNS; corner++) {
      if (corner % V_COLUMNS === V_COLUMNS - 1) continue;
      const [a, b, c, d] = [front[corner]!, front[corner + 1]!, front[corner + V_COLUMNS + 1]!, front[corner + V_COLUMNS]!];
      triangles.push(a, b, d, b, c, d);
    }
    const cloth = new TriangleGrid(posed.position, triangles, 0.04);
    let least = Infinity;
    for (let b = 0; b < BODY_VERTICES; b++) {
      const [x, y, z] = [rest.position[b * 3]!, rest.position[b * 3 + 1]!, rest.position[b * 3 + 2]!];
      if (rest.drawn[b] === 0 || z <= 0 || y <= V_POINT || y >= V_TOP || Math.abs(x) > halfAt(y)) continue;
      const [px, py, pz] = [posed.position[b * 3]!, posed.position[b * 3 + 1]!, posed.position[b * 3 + 2]!];
      const nearest = cloth.nearest(px, py, pz, 0.05, () => true);
      if (nearest >= 0) least = Math.min(least, -1000 * cloth.signedDistanceTo(nearest, px, py, pz));
    }
    return least;
  }

  // mutation: sed -i 's/^const V_POINT = 1.1;/const V_POINT = 1.2;/' src/game/present/dummy-lapel.ts
  it("when she stands, then her shirt V is geometry as a man's is: seven rows of five, the ends of each on the two straight edges from under the lapels to the point", () => {
    const { rest, front } = shirtV(WOMAN_SUIT, "rest");
    expect(front.length, "vertices of the V").toBe(V_ROWS * V_COLUMNS);
    for (let row = 0; row < V_ROWS; row++) {
      const ends = [front[row * V_COLUMNS]!, front[(row + 1) * V_COLUMNS - 1]!];
      const y = (rest.position[ends[0]! * 3 + 1]! + rest.position[ends[1]! * 3 + 1]!) / 2;
      // Its corners stand off her skin the skin's own way out, a little to the side of the ray they were laid by.
      for (const v of ends) expect(Math.abs(Math.abs(rest.position[v * 3]!) - halfAt(y)), `row at y ${y.toFixed(3)}: its end's distance from the straight edge (m)`).toBeLessThan(0.01);
    }
  });

  // mutation: sed -i 's/^const OVER = 0.002;/const OVER = -0.004;/' src/game/present/dummy-lapel.ts
  it("when the V is read against her skin standing, in a walk, a run's bust, sat, kneeling and with the phone, then none of her skin stands through it", () => {
    for (const pose of ["rest", "walk-a", "run-a", "sit", "kneel", "phone"] as const) expect(marginMm(pose), `${pose}: the V over her skin (mm)`).toBeGreaterThanOrEqual(1);
  });

  it("when her arms swing in the walk and the run, then the shoulder's blend does not stand through her V's edge either (5.5 mm walking and 12.9 mm running with the V stiff on her torso)", () => {
    for (const pose of ["walk-b", "run-b"] as const) expect(marginMm(pose), `${pose}: the V over her skin (mm)`).toBeGreaterThanOrEqual(1);
  });
});

describe("given a man and a woman looking over their shoulder at the limit of a head turn", () => {
  it("when the gaze is a quarter turn, then the head's skin crosses itself and the torso by under 25 mm on the woman and 18 on the man (48 and 24 with the head taking all of it)", () => {
    for (const [name, look, mm] of [["woman", WOMAN, 25], ["man", TEE, 18]] as const) {
      const rest = posedOf(figureIn("rest", false, look));
      const restCensus = poseCensus(figureIn("rest", false, look), rest, rest);
      const figure = figureAs({ gazed: true, gazeYaw: Math.PI / 2 }, false, look);
      const posed = posedOf(figure);
      const census = poseCensus(figure, { ...rest, index: posed.index }, posed);
      for (const pair of Object.keys(census.pairs).filter((key) => key.includes("head"))) expect(census.pairs[pair]!.deepestMm - (restCensus.pairs[pair]?.deepestMm ?? 0), `${name}: ${pair} (mm)`).toBeLessThan(mm);
    }
  });
});

describe("given a man and a woman of either handedness working a car door's inner handle from the seat", () => {
  const SEAT_TOP = 0.45;
  /** Clip, seconds, the pair of parts and its bound (mm), between what it measures and the same crossing square to the car's nose (in the row's text): a few over on the man, 14 on the woman getting out. */
  const REACHES = [
    ["man", TEE, "carOut", 0.3, "torso~upperArmR", 35],
    ["man", TEE, "carIn", 2.3, "torso~upperArmR", 35],
    ["woman", WOMAN, "carOut", 0.5, "torso~torso", 22],
    ["woman", WOMAN, "carIn", 2.2, "torso~torso", 22],
  ] as const;

  it("when the hand is on the handle, then the arm and chest fold into each other by under 35 mm on the man and 22 on the woman (square to the nose it was 60 and 59 on the man, 73 on the woman)", () => {
    for (const [name, look, clip, clock, pair, mm] of REACHES) {
      const restFigure = figureIn("rest", false, look);
      const rest = posedOf(restFigure);
      const restMm = poseCensus(restFigure, rest, rest).pairs[pair]?.deepestMm ?? 0;
      for (const variant of [0, 1]) {
        const figure = figureAs({ activity: ACTIVITY[clip], clock, surface: SEAT_TOP, variant }, false, look);
        const posed = posedOf(figure);
        const posedMm = poseCensus(figure, { ...rest, index: posed.index }, posed).pairs[pair]?.deepestMm ?? 0;
        expect(posedMm - restMm, `${name}, handedness ${variant}: ${pair} at ${clock} s of ${clip} (mm)`).toBeLessThan(mm);
      }
    }
  });
});

describe("given a man, a woman, a stout man and a policeman down on one knee", () => {
  it("when the kneeling leg is read, then its foot stays out of its own shin, and its ankle's skin is not folded shut (with the foot flat under the shin they crossed by 10 to 20 mm, with 17 to 33 folded triangles)", () => {
    for (const [name, cop, look, mm, folds] of [["man", false, TEE, 4, 5], ["woman", false, WOMAN, 7, 12], ["portly man", false, VIP_LOOK, 4, 5], ["cop", true, COP_LOOK, 4, 5]] as const) {
      const restFigure = figureIn("rest", cop, look);
      const rest = posedOf(restFigure);
      const restMm = poseCensus(restFigure, rest, rest).pairs["footL~shinL"]?.deepestMm ?? 0;
      const figure = figureIn("kneel", cop, look);
      const posed = posedOf(figure);
      const census = poseCensus(figure, { ...rest, index: posed.index }, posed);
      expect((census.pairs["footL~shinL"]?.deepestMm ?? 0) - restMm, `${name}: foot into shin (mm)`).toBeLessThan(mm);
      expect(census.joints.ankle.folded, `${name}: folded triangles at the ankles`).toBeLessThan(folds);
    }
  });

  it("when they go down and when they are down, then neither shoe is 3 mm under the floor (it went 35 to 77 mm under it on the foot's own box, and 49 while the hips sank faster than the feet were planted)", () => {
    for (const [name, cop, look] of [["man", false, TEE], ["woman", false, WOMAN], ["portly man", false, VIP_LOOK], ["cop", true, COP_LOOK]] as const) {
      for (const clock of [0.05, 0.1, 0.15, 0.2, 0.3, 0.4, 0.5, 0.6, 2]) {
        const low = lowestShoe(figureAs({ activity: ACTIVITY.kneel, clock }, cop, look));
        expect(low * 1000, `${name}: lowest shoe point at ${clock} s (mm)`).toBeGreaterThan(-3);
      }
    }
  });
});

/** How much deeper (mm) the skin of a pair of parts (bone names joined by `~`, sorted) crosses itself with `look` in the crowd pose `over` than at rest. */
function crossingsOf(cop: boolean, look: DriverLook, over: Parameters<typeof figureAs>[0]): (pair: string) => number {
  const rest = posedOf(figureIn("rest", cop, look));
  const atRest = poseCensus(figureIn("rest", cop, look), rest, rest).pairs;
  const figure = figureAs(over, cop, look);
  const posed = posedOf(figure);
  const pairs = poseCensus(figure, { ...rest, index: posed.index }, posed).pairs;
  return (pair) => (pairs[pair]?.deepestMm ?? 0) - (atRest[pair]?.deepestMm ?? 0);
}
const crossingMm = (cop: boolean, look: DriverLook, over: Parameters<typeof figureAs>[0], pair: string): number => crossingsOf(cop, look, over)(pair);

describe("given people of each build bending at the hip and the knee: down on one knee, hit, and in and out of a car", () => {
  const PARTNER_ON_PLUS_X = { hasPartner: true, bearing: 0.6 } as const;

  it("when they lean over a person on the ground, at both ends of the lean's sway, then the near thigh goes into the belly by a few mm over what it measures: 22 on the men, 19 on the woman, 37 on the portly man (it was 50, 31 and 45)", () => {
    for (const [name, cop, look, mm] of [["man", false, TEE, 25], ["suit", false, SUIT, 25], ["cop", true, COP_LOOK, 25], ["woman", false, WOMAN, 22], ["portly man", false, VIP_LOOK, 40]] as const) {
      for (const clock of [5, 7.5]) expect(crossingMm(cop, look, { activity: ACTIVITY.kneel, clock, ...PARTNER_ON_PLUS_X }, "thighR~torso"), `${name}: thighR~torso at ${clock} s (mm)`).toBeLessThan(mm);
    }
  });

  it("when they hold a cheek after the punch, then neither shoe is 3 mm under the ground (24 mm), and a stout man's knees are not folded into his thighs (23 mm)", () => {
    for (const [name, cop, look] of [["man", false, TEE], ["woman", false, WOMAN], ["portly man", false, VIP_LOOK], ["cop", true, COP_LOOK]] as const) {
      for (const clock of [0.2, 0.4, 0.6, 0.8]) expect(lowestShoe(figureAs({ activity: ACTIVITY.hit, clock, left: ACTIVITY_SECONDS.hit - clock, ...PARTNER_ON_PLUS_X }, cop, look)) * 1000, `${name}: lowest shoe point at ${clock} s (mm)`).toBeGreaterThan(-3);
    }
    for (const pair of ["shinL~thighL", "shinR~thighR"]) expect(crossingMm(false, VIP_LOOK, { activity: ACTIVITY.hit, clock: 0.4, ...PARTNER_ON_PLUS_X }, pair), `portly man: ${pair} (mm)`).toBeLessThan(5);
  });

  it.each(["sedan", "hatchback", "wagon", "pickup", "coupe", "police"] as const)("when they get in and out of a %s by the driver's door, then no part of a leg goes through that car's own sill or under its own floor (feet slid through at the ground: 250 mm deep on the sedan, 526 on the pickup)", (id) => {
    const { tubs, rocker } = CAR_STYLES[id];
    /** What a foot crosses, from the drawn bodies: the floor's mat up to `floorTo` m out from the seat, then the sill's flat top, 35 mm over the rocker, up to `sillTo`. */
    const CROSSED = { floorTo: 0.36, sillTo: 0.44, floor: tubs[0]![2] + 0.034, sill: rocker.y + 0.035 } as const;
    const seat = seatIn(CAR_STYLES[id]);
    const FIRST_LEG_BONE = 6;
    /** From the first foot up to the seat taken, and from the seat left to both feet down (s): the led clips join a resident's 0.83 and 0.15 s into them. Seated, a stout man's thighs are deep in the seat. */
    const STEPS = { carIn: [0.7, 2], carOut: [0.7, 2], carInLed: [0, 1.17], carOutLed: [0.55, ACTIVITY_SECONDS.carOutLed] } as const;
    // The pickup leaves the least room, so the woman is read there alone.
    for (const [name, look] of [["man", TEE], ["portly man", VIP_LOOK], ...(id === "pickup" ? [["woman", WOMAN] as const] : [])] as const) {
      for (const clip of ["carIn", "carOut", ...(id === "police" ? ["carInLed" as const, "carOutLed" as const] : [])] as const) {
        let [throughSill, underFloor] = [Infinity, Infinity];
        for (let clock: number = STEPS[clip][0]; clock <= STEPS[clip][1]; clock += 1 / 20) {
          const figure = figureAs({ activity: ACTIVITY[clip], clock, left: ACTIVITY_SECONDS[clip] - clock, ...seat }, false, look);
          const posed = posedOf(figure);
          const bones = figure.mesh.geometry.getAttribute(BONES_ATTRIBUTE);
          for (let v = 0; v < posed.drawn.length; v++) {
            if (posed.drawn[v] === 0 || (bones.getZ(v) < 0.5 ? bones.getX(v) : bones.getY(v)) < FIRST_LEG_BONE) continue;
            const y = posed.position[v * 3 + 1]!;
            const out = CAR_DOOR.outFromSeat - posed.position[v * 3 + 2]!;
            if (out < CROSSED.floorTo) underFloor = Math.min(underFloor, y - CROSSED.floor);
            else if (out <= CROSSED.sillTo) throughSill = Math.min(throughSill, y - CROSSED.sill);
          }
        }
        expect(throughSill * 1000, `${name}, ${clip}: the lowest of his legs over the sill (mm over its top)`).toBeGreaterThan(-10);
        expect(underFloor * 1000, `${name}, ${clip}: the lowest of his legs in the car (mm over its floor)`).toBeGreaterThan(-10);
      }
    }
  });

  it.each(["sedan", "pickup"] as const)("when they get in and out of a %s, then nobody goes through its open door or its window, hands and forearms on the handles aside (a hip and an arm went 151 mm through getting in, 137 getting out)", (id) => {
    /** 15 mm of the stout man's sleeve is the least a search of the clips' timings left: the sedan has 0.66 m between its open door and its door post, about his width. */
    const MOST_MM = 20;
    const door = new DriverDoor(CAR_STYLES[id]);
    const seat = seatIn(CAR_STYLES[id]);
    const FOREARM_BONES = [3, 5];
    const openSlice = door.sliceAt(1)!;
    expect(openSlice.front - openSlice.rear, "control: the door is read at 1 m up (its length there, m)").toBeGreaterThan(0.5);
    for (const [name, look] of [["man", TEE], ["woman", WOMAN], ["portly man", VIP_LOOK]] as const) {
      for (const clip of ["carIn", "carOut"] as const) {
        let [furthest, through, at] = [0, -1, 0];
        for (let clock = 0; clock <= ACTIVITY_SECONDS[clip]; clock += 1 / 20) {
          const openness = carDoorOpenness(ACTIVITY[clip], clock);
          if (openness === 0) continue;
          const figure = figureAs({ activity: ACTIVITY[clip], clock, left: ACTIVITY_SECONDS[clip] - clock, ...seat }, false, look);
          const { position, drawn } = posedOf(figure);
          const bones = figure.mesh.geometry.getAttribute(BONES_ATTRIBUTE);
          door.begin(openness);
          for (let v = 0; v < drawn.length; v++) {
            const bone = bones.getZ(v) < 0.5 ? bones.getX(v) : bones.getY(v);
            if (drawn[v] === 1 && !FOREARM_BONES.includes(bone)) door.add(bone, position[v * 3]!, position[v * 3 + 1]!, position[v * 3 + 2]!);
          }
          const { mm, part } = door.worst();
          if (mm > furthest) [furthest, through, at] = [mm, part, clock];
        }
        expect(furthest, `${name}, ${clip}: how far his ${BONE_NAMES[through] ?? "body"} is through the door at ${at.toFixed(2)} s (mm)`).toBeLessThan(MOST_MM);
      }
    }
  });

  it("when they step over the sill, then one leg does not pass through the other: the portly man's thighs meet no deeper than in his run (28 mm)", () => {
    for (const [name, look, thighsMm] of [["man", TEE, 5], ["portly man", VIP_LOOK, 30]] as const) {
      for (const [clip, clocks] of [["carIn", [1.2, 1.35, 1.5, 1.65, 1.8]], ["carOut", [0.95, 1.1, 1.25, 1.4, 1.55]]] as const) {
        for (const clock of clocks) {
          const crossing = crossingsOf(false, look, { activity: ACTIVITY[clip], clock, left: ACTIVITY_SECONDS[clip] - clock, surface: 0.365, floor: 0.34 });
          for (const [pair, mm] of [["thighL~thighR", thighsMm], ["shinL~shinR", 5], ["shinL~thighR", 5], ["shinR~thighL", 5]] as const) expect(crossing(pair), `${name}, ${clip} at ${clock} s: ${pair} (mm)`).toBeLessThan(mm);
        }
      }
    }
  });
});

describe("given a cop and his suspect getting into his patrol car and out of it by its driver's door", () => {
  const style = CAR_STYLES.police;
  const [seatX, , seatZ] = style.seats.front;
  const [HEAD_BONE, TORSO_BONE] = [1, 0];
  const FOREARM_BONES = [3, 5];
  const at = blankAtDoor();

  /** What one of the two does, in the door spot's frame (m): `x` to the hood's side of the spot, `z` toward the car. */
  type Doing = { activity: number; clock: number; left: number; x: number; z: number; yaw: number };
  const doing = (suspect: boolean, boarding: boolean, clock: number): Doing => {
    (suspect ? suspectAtDoor : copAtDoor)(boarding, clock, at);
    return { activity: at.activity, clock: at.clock, left: at.left, x: -DRIVER_SIDE * at.rear, z: -at.back, yaw: at.turn };
  };

  /** How far (mm) a person's body is in the car (his head aside: `civilian-anim.test.ts` reads it), past the door's opening in its side, and in its open door (his hands aside), whether some of him is in the doorway, and where his chest is. */
  function readPerson(pose: Doing, look: DriverLook, shell: CarShell, door: DriverDoor, openness: number) {
    const figure = figureAs({ ...pose, ...seatIn(style) }, false, look);
    const { position, drawn } = posedOf(figure);
    const bones = figure.mesh.geometry.getAttribute(BONES_ATTRIBUTE);
    const chest = new THREE.Vector3();
    let [inCar, inSide, inDoorway, chestPoints] = [0, 0, false, 0];
    door.begin(openness);
    for (let v = 0; v < drawn.length; v++) {
      if (drawn[v] === 0) continue;
      const bone = bones.getZ(v) < 0.5 ? bones.getX(v) : bones.getY(v);
      const [x, y, z] = [position[v * 3]!, position[v * 3 + 1]!, position[v * 3 + 2]!];
      const [carX, carZ] = [seatX + CAR_DOOR.outFromSeat - z, seatZ - CAR_DOOR.behindSeat + x];
      if (bone !== HEAD_BONE) {
        inCar = Math.max(inCar, shell.mmIn(carX, y, carZ));
        inSide = Math.max(inSide, shell.mmPastOpening(carX, y, carZ));
      }
      if (shell.isInDoorway(carX, y, carZ)) inDoorway = true;
      if (!FOREARM_BONES.includes(bone)) door.add(bone, x, y, z);
      if (bone !== TORSO_BONE) continue;
      chest.add(new THREE.Vector3(x, 0, z));
      chestPoints++;
    }
    return { inCar, inSide, inDoorway, inDoor: openness > 0 ? door.worst().mm : 0, chest: chest.divideScalar(chestPoints) };
  }

  it("when either way is read frame by frame, then neither goes through the car or its open door, only one is in the doorway at a time, and they pass half a metre apart (she went in beside him through the hood, 0.48 m deep)", () => {
    const [CAR_MM, DOOR_MM, APART_M] = [40, 20, 0.5];
    /** From the open door to the post there is 0.66 m, about the stout man's width: this much of him (mm) brushes through the post, and of the man (his arm hanging went 195, her cuffed hands behind her 277). */
    const BUILDS = [["man", TEE, 110], ["portly man", VIP_LOOK, 180]] as const;
    const shell = new CarShell(style, drawnField(buildCar("police", "sedan")));
    const door = new DriverDoor(style);
    const beside = readPerson({ activity: ACTIVITY.carIn, clock: 1.6, left: 1, x: 0.8, z: 0, yaw: 0 }, TEE, shell, door, 1);
    expect(beside.inCar, "control: a suspect 0.8 m to the hood's side of the door, where she got in (mm in the car)").toBeGreaterThan(300);
    for (const boarding of [true, false]) {
      for (const [name, look, postMm] of BUILDS) {
        const seconds = PAIR_SECONDS[boarding ? "boarding" : "alighting"];
        const where = `${name}s getting ${boarding ? "in" : "out"}`;
        for (let clock = 0; clock <= seconds; clock += 1 / 15) {
          const openness = pairDoorOpenness(boarding, clock);
          const [cop, she] = [false, true].map((suspect) => readPerson(doing(suspect, boarding, clock), look, shell, door, openness));
          const when = `${where}, ${clock.toFixed(2)} s`;
          expect(Math.max(cop!.inCar, she!.inCar), `${when}: deepest in the car, him ${cop!.inCar.toFixed(0)}, her ${she!.inCar.toFixed(0)} (mm)`).toBeLessThan(CAR_MM);
          expect(Math.max(cop!.inSide, she!.inSide), `${when}: furthest past the opening in the car's side, him ${cop!.inSide.toFixed(0)}, her ${she!.inSide.toFixed(0)} (mm)`).toBeLessThan(postMm);
          expect(Math.max(cop!.inDoor, she!.inDoor), `${when}: deepest in the open door, him ${cop!.inDoor.toFixed(0)}, her ${she!.inDoor.toFixed(0)} (mm)`).toBeLessThan(DOOR_MM);
          expect(cop!.inDoorway && she!.inDoorway, `${when}: both in the doorway`).toBe(false);
          expect(cop!.chest.distanceTo(she!.chest), `${when}: between their chests (m)`).toBeGreaterThan(APART_M);
        }
      }
    }
  });
});

describe("given a man, a woman, a stout man and a policeman hit in a fist fight and getting up from a seat", () => {
  const PARTNER_ON_PLUS_X = { hasPartner: true, bearing: 0.6 } as const;
  /** Each build's bounds (mm), a few over what it measures: head~torso and head~head at 0.1 s, upper arm into torso at 0.5 s. What is left: the portly man's head into itself, 15.9 mm. */
  const BUILDS = [
    ["man", false, TEE, 14, 18, 11],
    ["woman", false, WOMAN, 10, 10, 7],
    ["portly man", false, VIP_LOOK, 12, 19, 3],
    ["cop", true, COP_LOOK, 14, 18, 3],
  ] as const;

  it("when the punch lands and her head snaps round, then her head goes into her torso and into itself by a few mm over what each build measures (it was 29 and 14 on the man, 15 and 44 on the portly man)", () => {
    for (const [name, cop, look, torsoMm, headMm] of BUILDS) {
      const hit = { activity: ACTIVITY.hit, clock: 0.1, ...PARTNER_ON_PLUS_X };
      expect(crossingMm(cop, look, hit, "head~torso"), `${name}: head~torso at 0.1 s into the hit (mm)`).toBeLessThan(torsoMm);
      expect(crossingMm(cop, look, hit, "head~head"), `${name}: head~head at 0.1 s into the hit (mm)`).toBeLessThan(headMm);
    }
  });

  it("when she holds her cheek half a second into the hit, then her upper arm crosses her torso by a few mm over what each build measures (it was 38 on the man and the policeman)", () => {
    for (const [name, cop, look, , , armMm] of BUILDS) expect(crossingMm(cop, look, { activity: ACTIVITY.hit, clock: 0.5, ...PARTNER_ON_PLUS_X }, "torso~upperArmR"), `${name}: torso~upperArmR at 0.5 s (mm)`).toBeLessThan(armMm);
  });

  it("when a stout man rises from a seat, then his shins stay out of his belly through the first third of a second (50 mm at 0.2 s)", () => {
    for (const seconds of [0.2, 0.3]) for (const pair of ["shinL~torso", "shinR~torso"]) expect(crossingMm(false, VIP_LOOK, { activity: ACTIVITY.standUp, clock: seconds, hasPartner: true }, pair), `${pair} at ${seconds} s (mm)`).toBeLessThan(15);
  });
});
