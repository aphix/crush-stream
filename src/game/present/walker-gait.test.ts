import { detSin, hypot2 } from "../kernel/physics-core.js";
import { describe, expect, it } from "vitest";
import { FRAME_HZ } from "../kernel/constants.ts";
import { Gait, GAIT } from "./walker-gait.ts";
import { Locomotion, RUN_SPEED, SPRINT_SPEED, WALK_SPEED } from "./walker-locomotion.ts";

const FRAME = 1 / FRAME_HZ;
const DEGREES = 180 / Math.PI;
const flat = () => 0;
/** The torso's centre height standing (m): the gait seeds from it. */
const STANDING_TORSO = 1.11;

type Frame = { planted: number[]; pivot: number[]; feet: number[]; contact: number[]; hipY: number; targets: number[]; twist: number; anchorY: number };

/** A walker asked for `command` along +z for `warm` s, then watched for `seconds` more (`turnTo` rad: the heading asked for at the watch's start). */
function watch(command: number, seconds: number, turnTo = 0): Frame[] {
  const loco = new Locomotion();
  const gait = new Gait();
  loco.reset(0);
  gait.seed(0, STANDING_TORSO, 0, 0, flat);
  const frames: Frame[] = [];
  const warm = Math.round(3 * FRAME_HZ);
  for (let f = 0; f < warm + Math.round(seconds * FRAME_HZ); f++) {
    loco.update(FRAME, f < warm ? 0 : turnTo, command);
    gait.update(FRAME, loco, flat);
    if (f >= warm) frames.push({ planted: Array.from(gait["planted"]), pivot: Array.from(gait["pivot"]), feet: Array.from(gait["foot"]), contact: Array.from(gait["plant"]), hipY: gait["hipY"], targets: Array.from(gait.targets), twist: gait.twist, anchorY: gait.anchor[1]! });
  }
  return frames;
}

const range = (values: number[]) => Math.max(...values) - Math.min(...values);

/** The worst a planted foot's pivot (the heel, then the toe it rolls onto: the ankle rides over it) moved between two frames (m) over `frames`, and how many frames found a foot planted on the same pivot in both. */
function plantedSlide(frames: Frame[]): { worst: number; samples: number } {
  let worst = 0;
  let samples = 0;
  for (let i = 1; i < frames.length; i++) {
    for (let f = 0; f < 2; f++) {
      if (!frames[i]!.planted[f] || !frames[i - 1]!.planted[f] || frames[i]!.pivot[f] !== frames[i - 1]!.pivot[f]) continue;
      samples++;
      worst = Math.max(worst, hypot2(frames[i]!.contact[f * 3]! - frames[i - 1]!.contact[f * 3]!, frames[i]!.contact[f * 3 + 2]! - frames[i - 1]!.contact[f * 3 + 2]!));
    }
  }
  return { worst, samples };
}

const share = (frames: Frame[], test: (frame: Frame) => boolean) => frames.filter(test).length / frames.length;

const stanceCases: readonly { it: string; command: number; turnTo: number; expectedMinSamples: number }[] = [
  { it: "when he walks, then a planted foot does not move at all until it lifts", command: WALK_SPEED, turnTo: 0, expectedMinSamples: 100 },
  { it: "when he runs, then a planted foot does not move at all until it lifts", command: RUN_SPEED, turnTo: 0, expectedMinSamples: 80 },
  { it: "when he sprints, then a planted foot does not move at all until it lifts", command: SPRINT_SPEED, turnTo: 0, expectedMinSamples: 40 },
  { it: "when he sprints and cuts 90 degrees, then the planted feet stay put while he pivots round them", command: SPRINT_SPEED, turnTo: Math.PI / 2, expectedMinSamples: 25 },
  { it: "when he runs and turns about, then the planted feet stay put through the reversal", command: RUN_SPEED, turnTo: Math.PI, expectedMinSamples: 25 },
];

describe("given a gait over flat ground", () => {
  for (const testCase of stanceCases) {
    it(testCase.it, () => {
      const { worst, samples } = plantedSlide(watch(testCase.command, 3, testCase.turnTo));
      expect(samples, `${samples} planted frames seen (a gait that never plants proves nothing)`).toBeGreaterThanOrEqual(testCase.expectedMinSamples);
      expect(worst, `a planted foot moved ${worst} m in a frame`).toBeLessThan(1e-9);
    });
  }

  it("when he runs, then his feet do move: each swing carries a foot over a metre", () => {
    const frames = watch(RUN_SPEED, 3);
    for (let f = 0; f < 2; f++) expect(range(frames.map((frame) => frame.feet[f * 3 + 2]!)), `foot ${f} travelled with him`).toBeGreaterThan(3 * RUN_SPEED * 0.8);
  });

  it("when he walks at 0.8 m/s, then a step is at least 0.45 m long", () => {
    const loco = new Locomotion();
    const gait = new Gait();
    loco.reset(0);
    gait.seed(0, STANDING_TORSO, 0, 0, flat);
    for (let f = 0; f < 3 * FRAME_HZ; f++) {
      loco.update(FRAME, 0, 0.8);
      gait.update(FRAME, loco, flat);
    }
    expect(loco.speed / (2 * gait["cadence"]), "metres a step").toBeGreaterThanOrEqual(0.45);
  });

  it("when he walks at 0.8 m/s, then his cadence is 0.84 cycles a second, between the stand's 0.6 and the walk's 1.05", () => {
    const loco = new Locomotion();
    const gait = new Gait();
    loco.reset(0);
    gait.seed(0, STANDING_TORSO, 0, 0, flat);
    for (let f = 0; f < 3 * FRAME_HZ; f++) {
      loco.update(FRAME, 0, 0.8);
      gait.update(FRAME, loco, flat);
    }
    expect(gait["cadence"], "cycles a second").toBeCloseTo(0.84, 3);
  });

  it("when he stands for 3 s, then no foot touches down; when he walks for 4 s, then each touchdown ends a foot's swing, the feet take turns, and the touchdowns are about two a cycle", () => {
    const loco = new Locomotion();
    const gait = new Gait();
    loco.reset(0);
    gait.seed(0, STANDING_TORSO, 0, 0, flat);
    for (let f = 0; f < 3 * FRAME_HZ; f++) {
      loco.update(FRAME, 0, 0);
      gait.update(FRAME, loco, flat);
    }
    expect(Array.from(gait.touchdowns), "standing").toEqual([0, 0]);
    const order: number[] = [];
    const counted = [0, 0];
    const down = [1, 1];
    let swingsEnded = 0;
    for (let f = 0; f < 4 * FRAME_HZ; f++) {
      loco.update(FRAME, 0, WALK_SPEED);
      gait.update(FRAME, loco, flat);
      for (let foot = 0; foot < 2; foot++) {
        if (gait.planted[foot] === 1 && down[foot] === 0) swingsEnded++;
        if (gait.touchdowns[foot] !== counted[foot]) order.push(foot);
        counted[foot] = gait.touchdowns[foot]!;
        down[foot] = gait.planted[foot]!;
      }
    }
    expect(order.length, "touchdowns").toBe(swingsEnded);
    expect(order.length, "two feet at about a cycle a second for 4 s").toBeGreaterThanOrEqual(7);
    expect(order.length, "two feet at about a cycle a second for 4 s").toBeLessThanOrEqual(12);
    for (let at = 1; at < order.length; at++) expect(order[at], `touchdown ${at} is not the foot that landed before it`).not.toBe(order[at - 1]);
  });

  const flightCases: readonly { it: string; command: number; expectedMinFlight: number; expectedMaxFlight: number; expectedMinBoth: number; expectedMaxBoth: number }[] = [
    { it: "when he walks, then one foot is always down and both for a fifth of the time", command: WALK_SPEED, expectedMinFlight: 0, expectedMaxFlight: 0, expectedMinBoth: 0.15, expectedMaxBoth: 0.4 },
    { it: "when he runs, then there is a flight phase (5-25 % of the time) and never both feet down", command: RUN_SPEED, expectedMinFlight: 0.05, expectedMaxFlight: 0.3, expectedMinBoth: 0, expectedMaxBoth: 0.05 },
    { it: "when he sprints, then the flight is longer and the feet are never both down", command: SPRINT_SPEED, expectedMinFlight: 0.2, expectedMaxFlight: 0.6, expectedMinBoth: 0, expectedMaxBoth: 0.02 },
  ];
  for (const testCase of flightCases) {
    it(testCase.it, () => {
      const frames = watch(testCase.command, 4);
      const flight = share(frames, (frame) => frame.planted[0] === 0 && frame.planted[1] === 0);
      const both = share(frames, (frame) => frame.planted[0] === 1 && frame.planted[1] === 1);
      expect(flight >= testCase.expectedMinFlight && flight <= testCase.expectedMaxFlight, `flight ${flight.toFixed(2)} within ${testCase.expectedMinFlight}-${testCase.expectedMaxFlight}`).toBeTruthy();
      expect(both >= testCase.expectedMinBoth && both <= testCase.expectedMaxBoth, `both down ${both.toFixed(2)} within ${testCase.expectedMinBoth}-${testCase.expectedMaxBoth}`).toBeTruthy();
    });
  }
});

const settleCases: readonly { it: string; command: number; expectedMaxSettleSeconds: number }[] = [
  { it: "when he walks and stops, then he stands still within 1 s", command: WALK_SPEED, expectedMaxSettleSeconds: 1 },
  { it: "when he runs and stops, then he stands still within 1 s", command: RUN_SPEED, expectedMaxSettleSeconds: 1 },
  { it: "when he sprints and stops, then he stands still within 1.5 s", command: SPRINT_SPEED, expectedMaxSettleSeconds: 1.5 },
];

describe("given a gait that has walked and been asked to stop", () => {
  for (const testCase of settleCases) {
    it(testCase.it, () => {
      const loco = new Locomotion();
      const gait = new Gait();
      loco.reset(0);
      gait.seed(0, STANDING_TORSO, 0, 0, flat);
      for (let f = 0; f < 3 * FRAME_HZ; f++) {
        loco.update(FRAME, 0, testCase.command);
        gait.update(FRAME, loco, flat);
      }
      let settledAt = Infinity;
      let liftedAfter = 0;
      for (let f = 0; f < 5 * FRAME_HZ; f++) {
        loco.update(FRAME, 0, 0);
        gait.update(FRAME, loco, flat);
        if (gait.standing && settledAt === Infinity) settledAt = f * FRAME;
        if (settledAt < Infinity && !gait.standing) liftedAfter++;
      }
      expect(settledAt, `stood still after ${settledAt.toFixed(2)} s within ${testCase.expectedMaxSettleSeconds}`).toBeLessThanOrEqual(testCase.expectedMaxSettleSeconds);
      expect(liftedAfter, `${liftedAfter} frames of stepping after he stood still`).toBe(0);
    });
  }
});

/** Peak-to-peak (degrees) of target `index` over frames, one value per cycle's worth (the whole watch: several cycles of the same). */
const spread = (frames: Frame[], index: number) => range(frames.map((frame) => frame.targets[index]! * DEGREES));

const jointCases: readonly {
  it: string;
  command: number;
  expectedHipPPMin: number;
  expectedHipPPMax: number;
  expectedKneePeakMin: number;
  expectedKneePeakMax: number;
  expectedShoulderPPMin: number;
  expectedShoulderPPMax: number;
  expectedElbowPeakMin: number;
  expectedElbowPeakMax: number;
  expectedTwistPPMin: number;
  expectedTwistPPMax: number;
  expectedBobCmMin: number;
  expectedBobCmMax: number;
}[] = [
  { it: "when he walks, then his hips swing 30-45 degrees, knees flex 40-70, arms 20-60, elbows stay open, the pelvis turns 8-18 and bobs 2-10 cm", command: WALK_SPEED, expectedHipPPMin: 30, expectedHipPPMax: 45, expectedKneePeakMin: 40, expectedKneePeakMax: 70, expectedShoulderPPMin: 20, expectedShoulderPPMax: 60, expectedElbowPeakMin: 10, expectedElbowPeakMax: 50, expectedTwistPPMin: 8, expectedTwistPPMax: 18, expectedBobCmMin: 2, expectedBobCmMax: 10 },
  { it: "when he runs, then his hips swing 50-70 degrees, knees flex 70-110, arms 35-80, elbows are held bent 70-100, the pelvis turns 10-25 and bobs 4-14 cm", command: RUN_SPEED, expectedHipPPMin: 50, expectedHipPPMax: 70, expectedKneePeakMin: 70, expectedKneePeakMax: 110, expectedShoulderPPMin: 35, expectedShoulderPPMax: 80, expectedElbowPeakMin: 70, expectedElbowPeakMax: 100, expectedTwistPPMin: 10, expectedTwistPPMax: 25, expectedBobCmMin: 4, expectedBobCmMax: 14 },
  { it: "when he sprints, then his hips swing 50-70 degrees, knees flex 90-130, arms 50-100, elbows are held bent 70-110, the pelvis turns 15-35 and bobs 4-16 cm", command: SPRINT_SPEED, expectedHipPPMin: 50, expectedHipPPMax: 70, expectedKneePeakMin: 90, expectedKneePeakMax: 130, expectedShoulderPPMin: 50, expectedShoulderPPMax: 100, expectedElbowPeakMin: 70, expectedElbowPeakMax: 110, expectedTwistPPMin: 15, expectedTwistPPMax: 35, expectedBobCmMin: 4, expectedBobCmMax: 16 },
];

describe("given a gait standing still whose foot came down 0.3 m behind where it was planned", () => {
  it("when it is told, then that foot swings home through the air in one step and both stand still from then on", () => {
    const loco = new Locomotion();
    const gait = new Gait();
    loco.reset(0);
    gait.seed(0, STANDING_TORSO, 0, 0, flat);
    for (const f of [0, 1]) {
      const home = gait["plant"][f * 3 + 2]!;
      const before = gait["touchdowns"][0]! + gait["touchdowns"][1]!;
      gait.standsAt(f, gait["plant"][f * 3]!, home - 0.3);
      let inAir = 0;
      for (let frame = 0; frame < 2 * FRAME_HZ; frame++) {
        loco.update(FRAME, 0, 0);
        gait.update(FRAME, loco, flat);
        if (gait.planted[f] === 0) inAir++;
      }
      expect(inAir * FRAME, `foot ${f}'s time in the air (s)`).toBeGreaterThan(0.2);
      expect(gait["touchdowns"][0]! + gait["touchdowns"][1]! - before, `touchdowns after foot ${f}`).toBe(1);
      expect(gait["plant"][f * 3 + 2], `foot ${f} is home (m)`).toBeCloseTo(home, 2);
      expect(gait.standing, "he stands").toBe(true);
    }
  });
});

describe("given a gait at each speed", () => {
  for (const testCase of jointCases) {
    it(testCase.it, () => {
      const frames = watch(testCase.command, 4);
      const hip = spread(frames, GAIT.HIP_L);
      const knee = Math.max(...frames.map((frame) => frame.targets[GAIT.KNEE_L]! * DEGREES));
      const shoulder = spread(frames, GAIT.ARM_L);
      const elbow = Math.abs(Math.min(...frames.map((frame) => frame.targets[GAIT.ELBOW_L]! * DEGREES)));
      const twist = range(frames.map((frame) => frame.twist * DEGREES));
      const bob = range(frames.map((frame) => frame.anchorY)) * 100;
      const within = (value: number, low: number, high: number, name: string) => expect(value >= low && value <= high, `${name} ${value.toFixed(1)} within ${low}-${high}`).toBeTruthy();
      within(hip, testCase.expectedHipPPMin, testCase.expectedHipPPMax, "hip swing");
      within(knee, testCase.expectedKneePeakMin, testCase.expectedKneePeakMax, "knee flexion");
      within(shoulder, testCase.expectedShoulderPPMin, testCase.expectedShoulderPPMax, "shoulder swing");
      within(elbow, testCase.expectedElbowPeakMin, testCase.expectedElbowPeakMax, "elbow bend");
      within(twist, testCase.expectedTwistPPMin, testCase.expectedTwistPPMax, "pelvis turn");
      within(bob, testCase.expectedBobCmMin, testCase.expectedBobCmMax, "pelvis bob (cm)");
    });
  }

  it("when he runs, then each arm swings against the leg on its own side and with the other's", () => {
    const frames = watch(RUN_SPEED, 4);
    const mean = (index: number) => frames.reduce((sum, frame) => sum + frame.targets[index]!, 0) / frames.length;
    const centred = (frame: Frame, index: number) => frame.targets[index]! - mean(index);
    let against = 0;
    let withOther = 0;
    for (const frame of frames) {
      against += centred(frame, GAIT.ARM_L) * centred(frame, GAIT.HIP_L);
      withOther += centred(frame, GAIT.ARM_L) * centred(frame, GAIT.HIP_R);
    }
    expect(against < 0 && withOther > 0, `arm against own leg ${against.toFixed(2)}, with the other ${withOther.toFixed(2)}`).toBeTruthy();
  });

  it("when he runs, then the pelvis turns against the legs: the hips ahead lead it round", () => {
    const frames = watch(RUN_SPEED, 4);
    let product = 0;
    for (const frame of frames) product += frame.twist * (frame.targets[GAIT.HIP_R]! - frame.targets[GAIT.HIP_L]!);
    expect(product, `twist follows the hip difference (${product.toFixed(3)})`).toBeGreaterThan(0);
  });
});

const smoothCases: readonly { it: string; command: number; expectedMaxStepCm: number; expectedMaxKneeStepDegrees: number }[] = [
  { it: "when he walks, then the pelvis moves under 1.2 cm a frame and no knee jumps more than 22 degrees in one", command: WALK_SPEED, expectedMaxStepCm: 1.2, expectedMaxKneeStepDegrees: 22 },
  { it: "when he runs, then the pelvis moves under 1.5 cm a frame and no knee jumps more than 25 degrees in one", command: RUN_SPEED, expectedMaxStepCm: 1.5, expectedMaxKneeStepDegrees: 25 },
  { it: "when he sprints, then the pelvis moves under 2.8 cm a frame and no knee jumps more than 40 degrees in one", command: SPRINT_SPEED, expectedMaxStepCm: 2.8, expectedMaxKneeStepDegrees: 40 },
];

describe("given a steady gait", () => {
  for (const testCase of smoothCases) {
    it(testCase.it, () => {
      const frames = watch(testCase.command, 4);
      let step = 0;
      let kneeStep = 0;
      for (let i = 1; i < frames.length; i++) {
        step = Math.max(step, Math.abs(frames[i]!.anchorY - frames[i - 1]!.anchorY) * 100);
        for (const index of [GAIT.KNEE_L, GAIT.KNEE_R]) kneeStep = Math.max(kneeStep, Math.abs(frames[i]!.targets[index]! - frames[i - 1]!.targets[index]!) * DEGREES);
      }
      expect(step, `pelvis step ${step.toFixed(2)} cm within ${testCase.expectedMaxStepCm}`).toBeLessThanOrEqual(testCase.expectedMaxStepCm);
      expect(kneeStep, `knee step ${kneeStep.toFixed(1)} degrees within ${testCase.expectedMaxKneeStepDegrees}`).toBeLessThanOrEqual(testCase.expectedMaxKneeStepDegrees);
    });
  }
});

/** A hand's reach along the way he faces from the pelvis (m, negative: behind it): the upper arm swings back by `shoulder` rad (positive back) and the forearm closes `elbow` rad forward (negative). */
const handReach = (shoulder: number, elbow: number) => -0.28 * detSin(shoulder) + 0.38 * detSin(-elbow - shoulder);

const armCases: readonly { it: string; command: number; expectedMaxRearReach: number; expectedMinOpposite: number }[] = [
  { it: "when he runs, then the back hand ends more than 10 cm behind the pelvis and the hands are on opposite sides of it for over half the cycle", command: RUN_SPEED, expectedMaxRearReach: -0.1, expectedMinOpposite: 0.5 },
  { it: "when he sprints, then the back hand ends more than 10 cm behind the pelvis and the hands are on opposite sides of it for over half the cycle", command: SPRINT_SPEED, expectedMaxRearReach: -0.1, expectedMinOpposite: 0.5 },
];

describe("given the arms of a steady gait", () => {
  for (const testCase of armCases) {
    it(testCase.it, () => {
      const frames = watch(testCase.command, 4);
      const left = frames.map((frame) => handReach(frame.targets[GAIT.ARM_L]!, frame.targets[GAIT.ELBOW_L]!));
      const right = frames.map((frame) => handReach(frame.targets[GAIT.ARM_R]!, frame.targets[GAIT.ELBOW_R]!));
      const opposite = left.filter((reach, i) => Math.sign(reach - 0.05) !== Math.sign(right[i]! - 0.05)).length / left.length;
      expect(Math.min(...left, ...right), `rear hand ${Math.min(...left, ...right).toFixed(2)} m`).toBeLessThan(testCase.expectedMaxRearReach);
      expect(Math.max(...left, ...right), "the front hand comes forward too").toBeGreaterThan(0.2);
      expect(opposite, `opposite sides ${opposite.toFixed(2)} of the cycle`).toBeGreaterThan(testCase.expectedMinOpposite);
    });
  }
});

describe("given a gait at a run", () => {
  it("when a foot is under him at mid-stance, then its knee is under 45 degrees and the pelvis dips under 6 cm: he does not sit", () => {
    const frames = watch(RUN_SPEED, 4);
    const mid = frames.filter((frame) => frame.planted[0] === 1 && Math.abs(frame.targets[GAIT.HIP_L]!) < 0.15);
    expect(mid.length, `${mid.length} mid-stance frames seen`).toBeGreaterThan(10);
    expect(Math.max(...mid.map((frame) => frame.targets[GAIT.KNEE_L]! * DEGREES)), "mid-stance knee").toBeLessThan(45);
    expect(range(frames.map((frame) => frame.hipY)) * 100, `pelvis range ${(range(frames.map((frame) => frame.hipY)) * 100).toFixed(1)} cm`).toBeLessThan(6);
  });
});

describe("given a gait whose root speed jumps", () => {
  it("when the speed goes from 0 to 3 m/s in one frame, then the cadence moves by at most CADENCE_EASE * dt of the gap", () => {
    const loco = new Locomotion();
    const gait = new Gait();
    loco.reset(0);
    gait.seed(0, STANDING_TORSO, 0, 0, flat);
    for (let f = 0; f < 2 * FRAME_HZ; f++) gait.update(FRAME, loco, flat);
    const before = gait["cadence"];
    loco.speed = 3;
    gait.update(FRAME, loco, flat);
    const moved = Math.abs(gait["cadence"] - before);
    for (let f = 0; f < 4 * FRAME_HZ; f++) gait.update(FRAME, loco, flat);
    const gap = Math.abs(gait["cadence"] - before);
    expect(gap, "the cadence has a gap to close").toBeGreaterThan(0.1);
    expect(moved, `moved ${moved.toFixed(3)} of a ${gap.toFixed(3)} gap`).toBeGreaterThan(0);
    expect(moved, `moved ${moved.toFixed(3)} of a ${gap.toFixed(3)} gap`).toBeLessThanOrEqual(10 * FRAME * gap * 1.05);
  });
});

describe("given a gait standing still whose eyes are drawn to his side (a crowd gaze on a civilian's body)", () => {
  /** The neck's turn and nod targets (rad) after a second standing with the look (turn, nod). */
  function neck(turn: number, nod: number): [number, number] {
    const loco = new Locomotion();
    const gait = new Gait();
    loco.reset(0);
    gait.seed(0, STANDING_TORSO, 0, 0, flat);
    gait.lookTurn = turn;
    gait.lookNod = nod;
    for (let f = 0; f < FRAME_HZ; f++) {
      loco.update(FRAME, 0, 0);
      gait.update(FRAME, loco, flat);
    }
    return [gait.targets[GAIT.NECK_TURN]!, gait.targets[GAIT.NECK_NOD]!];
  }

  it("when he is asked to look 0.5 rad to his +x and 0.3 down, then his neck turns and nods that much over a standing gait's, and a look past its reach stops at the neck's 0.85 rad", () => {
    const [turn, nod] = neck(0, 0);
    const [lookedTurn, lookedNod] = neck(0.5, 0.3);
    expect(lookedTurn - turn, "turn").toBeCloseTo(0.5, 6);
    expect(lookedNod - nod, "nod").toBeCloseTo(0.3, 6);
    expect(neck(3, 0)[0] - turn, "turn past reach").toBeCloseTo(0.85, 6);
  });
});
