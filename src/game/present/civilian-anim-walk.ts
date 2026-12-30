import { RUN_STRIDES_PER_SECOND, STRIDE_RADIANS_PER_METRE } from "../ai/civilians/civilian-crowd-constants.ts";
import { ARM, armChannel, CHANNEL, LEG, legChannel, sideSign } from "./civilian-anim-channels.ts";
import type { ActivityPose } from "./civilian-anim.ts";
import { HEEL_BEHIND, readFootRise, solve, SOLVE_BEND, SOLVE_DOWN, SOLVE_FORWARD, SOLVE_LINE, SOLVE_OFFSET, solveLeg, TOE_AHEAD } from "./civilian-anim-limbs.ts";
import { addManners, packManners } from "./civilian-anim-manner.ts";
import { HIP_Y, type PoseSink } from "./civilian-anim-rig.ts";
import { POSE_ARM_OUT, POSE_FOOT_FOLLOW } from "./civilian-art-constants.ts";
import { FOOT_RISE, FOOT_TURN, seatQuery } from "./dummy-seat.ts";
import { ANKLE_Y } from "./ragdoll-body.ts";
import { WALK_SPEED } from "./walker-locomotion.ts";

const TURN = 2 * Math.PI;
const WALK_STRIDE = TURN / STRIDE_RADIANS_PER_METRE;
/** A slower walk takes shorter strides and fewer of them: the stride falls to this share of a walk's as the pace goes to nothing. */
const SLOW_STRIDE = 0.35;
/** The run is whole at this many times a walk's pace, a sprint at this many. */
const FULL_RUN = 2;
const FULL_SPRINT = 4;
/** A foot is down for no more of the ground (m) than in this stride: a faster runner's is longer by what she flies. */
const LONGEST_STRIDE = (FULL_RUN * WALK_SPEED) / RUN_STRIDES_PER_SECOND;
/** Under this pace (m/s) her feet settle under her: a stop ends standing. */
export const SETTLE_UNDER = 0.3;

/** `readStride`'s pace (m/s) in and length (m) out, and how level (0 to 1) the feet are held, as on steps: slots, not arguments, for the reason `solve` gives. */
export const strideQuery = new Float64Array(3);
export const STRIDE_PACE = 0;
export const STRIDE_LENGTH = 1;
export const STRIDE_LEVEL = 2;

/** How much longer or shorter (a share) each manner takes its strides, and so fewer or more of them. */
const MANNER_STRIDES = packManners({ old: { longer: -0.22 }, child: { longer: -0.15 }, heavy: { longer: -0.08 }, drunk: { longer: -0.12 }, low: { longer: -0.1 }, high: { longer: 0.05 }, brisk: { longer: -0.09 } }, ["longer"]);
const ownStride = new Float64Array(1);

/** `strideQuery[STRIDE_LENGTH]` = the metres a person of the `manner` read last covers in a whole stride at `strideQuery[STRIDE_PACE]`: her feet cover the same, or they would slide. */
export function readStride(): void {
  const pace = strideQuery[STRIDE_PACE]!;
  ownStride[0] = 1;
  addManners(MANNER_STRIDES, ownStride);
  const share = SLOW_STRIDE + (1 - SLOW_STRIDE) * Math.min(1, pace / WALK_SPEED);
  strideQuery[STRIDE_LENGTH] = Math.max(WALK_STRIDE * share, pace / RUN_STRIDES_PER_SECOND) * ownStride[0]!;
}

/** The stride's figures, each a walk's, a run's and, where it is another, a sprint's. Shares are of a whole stride, counted from the foot's landing. */
const FIGURES = {
  /** How long a foot is down, and when it passes under the hip: the leg lands less far ahead than it leaves behind. */
  stance: [0.6, 0.47],
  underHip: [0.18, 0.195],
  /** The turn of the foot over its toes (rad) as it lands (toes up) and as it leaves, and when the heel starts to come up. */
  landing: [-0.27, -0.1],
  pushOff: [1, 0.75],
  heelUp: [0.24, 0.2],
  /** How high (m) it is carried over the ground it swings across, and how much of the ground's speed it still has as it lifts and has again as it lands. */
  clearance: [0.03, 0.16, 0.3],
  liftSpeed: [0.2, 1],
  landSpeed: [0.5, 0.5],
  /** How far (m) the hips stand under straight legs, fall besides, and when after a landing they are lowest: in a walk with the legs spread, in a run over the bent one. */
  softKnees: [0.008, 0.012],
  hipFall: [0.03, 0.055],
  lowestAt: [0, 0.13],
  /** The hips go this far (m) over the foot she stands on, her chest leans back over the other and the feet land in toward the line she walks (rad). */
  sway: [0.022, 0.011],
  counterLean: [0.03, 0.05, 0.03],
  narrow: [0.025, 0.03],
  /** The body goes this far (m) aside of its feet and back, off the beat of the steps. */
  wander: [0, 0],
  /** The shoulders turn against the hips each step, and she leans into a run (rad). */
  twist: [0.1, 0.17, 0.27],
  lean: [0, 0.16, 0.48],
  /** The arms swing about a rest, the elbow bent this much at the back of the swing and more at its front, the forearm brought in a little across her (rad): further in, a runner's hand goes through her jacket. */
  armSwing: [0.36, 0.55, 1],
  armRest: [-0.02, 0.12, 0.1],
  elbow: [-0.2, -1.5],
  elbowFront: [0.42, 0.35, 0.8],
  forearmIn: [0.2, 0.18, 0.02],
} as const satisfies Readonly<Record<string, readonly [walk: number, run: number, sprint?: number]>>;
type Figure = keyof typeof FIGURES;
const FIGURE_NAMES = Object.keys(FIGURES) as Figure[];
// The cast holds: every figure's name is a key.
const AT = Object.fromEntries(FIGURE_NAMES.map((name, at) => [name, at])) as Readonly<Record<Figure, number>>;
const WALKS = Float64Array.from(FIGURE_NAMES, (name) => FIGURES[name][0]);
const RUNS = Float64Array.from(FIGURE_NAMES, (name) => FIGURES[name][1]);
const SPRINTS = Float64Array.from(FIGURE_NAMES, (name) => FIGURES[name][2] ?? FIGURES[name][1]);
/** What each manner adds to the figures. The old put their feet down flat and early and hardly swing their arms; the heavy go from side to side over feet set wide; drink sets them wider and the body off its beat; low spirits drag, high ones bounce. */
const MANNER_FIGURES = packManners<Figure>(
  {
    old: { stance: 0.07, underHip: 0.02, landing: 0.17, pushOff: -0.45, clearance: -0.012, softKnees: 0.032, hipFall: -0.012, narrow: -0.03, twist: -0.06, armSwing: -0.2 },
    child: { clearance: 0.02, hipFall: 0.012, twist: 0.05, armSwing: 0.14, elbowFront: 0.15 },
    heavy: { stance: 0.03, sway: 0.022, counterLean: 0.045, narrow: -0.05, armSwing: -0.06, twist: 0.02 },
    strong: { counterLean: 0.05, twist: 0.05, forearmIn: 0.05 },
    drunk: { stance: 0.05, landing: 0.1, clearance: 0.02, softKnees: 0.015, narrow: -0.075, wander: 0.075, armSwing: -0.1, elbow: -0.25 },
    low: { landing: 0.07, pushOff: -0.2, clearance: -0.012, hipFall: -0.008, twist: -0.04, armSwing: -0.17 },
    high: { pushOff: 0.12, hipFall: 0.012, twist: 0.03, armSwing: 0.13, elbowFront: 0.12 },
    ample: { sway: 0.01, counterLean: 0.01, twist: 0.04, armSwing: 0.13, elbowFront: 0.12, hipFall: 0.006 },
  },
  FIGURE_NAMES,
);
/** The figures of the stride being posed. */
const gait = new Float64Array(FIGURE_NAMES.length);
/** A wandering body's sway goes round this many times a stride, its lean this much behind and its nod slower still (no whole share of a stride, or it would be a step's); it leans this far (rad) a metre aside. */
const WANDER_TURNS = 0.31;
const WANDER_NOD_TURNS = 0.23;
const WANDER_LAG = 0.9;
const WANDER_LEAN = 1.7;
/** From the ankle to the hip of a straight leg (m). */
const HIP_OVER_ANKLE = HIP_Y - ANKLE_Y;

/** The sole is flat from this share of a stride after its landing. */
const FLAT_FROM = 0.08;
/** The foot has come down off its toes by this share of its swing, and has its toes up for the landing from the first of these to the second. */
const TOES_DOWN_BY = 0.6;
const TOES_UP_FROM = 0.4;
const TOES_UP_BY = 0.9;
/** The head turns back most of the way of the shoulders to hold its gaze, nods this far (rad) twice a stride, and is held nearer level over a lean by this share. */
const HEAD_COUNTER_TWIST = 0.7;
const HEAD_NOD = 0.02;
const FACE_LEVEL = 0.6;
/** The arms are this share of a stride behind the legs, and the elbows this much behind the arms. */
const ARM_LAG = 0.035;
const ELBOW_LAG = 0.05;

/** What `landsAhead` is asked and answers, in slots: a double that crosses a call is boxed. */
export const LANDS = new Float64Array(2);
export const LANDS_AT = { pace: 0, ahead: 1 } as const;

/** How far (m) ahead of her hips a grown-up's ankle is as the foot lands at the pace (m/s) in `LANDS`, whatever her manner. */
export function landsAhead(): void {
  const pace = LANDS[LANDS_AT.pace]!;
  const run = Math.max(0, Math.min(1, (pace / WALK_SPEED - 1) / (FULL_RUN - 1)));
  const stride = Math.max(WALK_STRIDE * (SLOW_STRIDE + (1 - SLOW_STRIDE) * Math.min(1, pace / WALK_SPEED)), pace / RUN_STRIDES_PER_SECOND);
  LANDS[LANDS_AT.ahead] = Math.min(LONGEST_STRIDE, stride) * (FIGURES.underHip[0] + (FIGURES.underHip[1] - FIGURES.underHip[0]) * run);
}

/** The step being posed: the share of the stride since the foot landed in; its ankle ahead of the hip (m), its turn over its toes (rad) and its lift over the ground (m) out; the stride's length (m), how much of it there is, down to none as she comes to a stand, and how much of that a shorter stride leaves the arms; the stride's phase (rad); the share of the stride that is not the longer flight of one past `LONGEST_STRIDE`. */
const step = new Float64Array(9);
const STEP_CYCLE = 0;
const STEP_AHEAD = 1;
const STEP_OVER = 2;
const STEP_LIFT = 3;
const STEP_STRIDE = 4;
const STEP_SHARE = 5;
const STEP_ARMS = 6;
const STEP_PHASE = 7;
const STEP_GROUND = 8;

/** The foot `step[STEP_CYCLE]` of a stride after its landing: held to the ground going back under her, rolled from heel to toe, then swung forward to the next landing. */
function readStep(): void {
  const cycle = step[STEP_CYCLE]!;
  const stride = step[STEP_STRIDE]!;
  const rolls = 1 - strideQuery[STRIDE_LEVEL]!;
  const grounded = step[STEP_GROUND]!;
  const stance = gait[AT.stance]! * grounded;
  const underHip = gait[AT.underHip]! * grounded;
  const heelUp = gait[AT.heelUp]! * grounded;
  const landing = gait[AT.landing]! * rolls;
  const pushOff = gait[AT.pushOff]! * rolls;
  if (cycle < stance) {
    const flat = Math.min(1, cycle / (FLAT_FROM * grounded));
    const rising = Math.max(0, (cycle - heelUp) / (stance - heelUp));
    const over = landing * (1 - flat * flat * (3 - 2 * flat)) + pushOff * rising * rising;
    step[STEP_OVER] = over;
    // Turned over its toe the ankle goes ahead over the foot; toes up, back over the heel.
    step[STEP_AHEAD] = stride * (underHip - cycle) + TOE_AHEAD * (1 - Math.cos(Math.max(0, over))) - HEEL_BEHIND * (1 - Math.cos(Math.min(0, over))) + ANKLE_Y * Math.sin(over);
    step[STEP_LIFT] = 0;
    return;
  }
  const swing = (cycle - stance) / (1 - stance);
  const square = swing * swing;
  const cube = square * swing;
  const ground = -(1 - gait[AT.stance]!) * stride * grounded;
  const back = stride * (underHip - stance) + TOE_AHEAD * (1 - Math.cos(pushOff)) + ANKLE_Y * Math.sin(pushOff);
  const front = stride * underHip - HEEL_BEHIND * (1 - Math.cos(landing)) + ANKLE_Y * Math.sin(landing);
  step[STEP_AHEAD] = (2 * cube - 3 * square + 1) * back + (cube - 2 * square + swing) * ground * gait[AT.liftSpeed]! + (3 * square - 2 * cube) * front + (cube - square) * ground * gait[AT.landSpeed]!;
  const down = Math.min(1, swing / TOES_DOWN_BY);
  const up = Math.max(0, Math.min(1, (swing - TOES_UP_FROM) / (TOES_UP_BY - TOES_UP_FROM)));
  step[STEP_OVER] = pushOff * (1 - down * down * (3 - 2 * down)) + landing * up * up * (3 - 2 * up);
  const carried = Math.sin(Math.PI * swing);
  step[STEP_LIFT] = gait[AT.clearance]! * carried * carried;
}

/** The leg on `side` reaches the ankle `readStep` found, its foot turned over as the step has it. */
function strideLeg(side: number, channels: Float64Array, sink: PoseSink, slot: number): void {
  const share = step[STEP_SHARE]!;
  const over = step[STEP_OVER]! * share;
  seatQuery[FOOT_TURN] = over;
  readFootRise(sink, slot);
  const leg = legChannel(side, 0);
  solve[SOLVE_FORWARD] = step[STEP_AHEAD]! * share;
  solve[SOLVE_DOWN] = (HIP_Y - channels[CHANNEL.pelvisDrop]! - seatQuery[FOOT_RISE]! - step[STEP_LIFT]! * share) / Math.cos(channels[leg + LEG.out]!);
  solveLeg();
  const swing = solve[SOLVE_LINE]! - solve[SOLVE_OFFSET]!;
  channels[leg + LEG.swing] = swing;
  channels[leg + LEG.knee] = solve[SOLVE_BEND]!;
  channels[leg + LEG.rolled] = over - POSE_FOOT_FOLLOW * (swing + solve[SOLVE_BEND]!);
}

/** The arm on `side`, swung against its own side's leg. */
function strideArm(side: number, channels: Float64Array): void {
  const stride = step[STEP_PHASE]!;
  const share = step[STEP_ARMS]!;
  const arm = armChannel(side, 0);
  const sign = sideSign(side);
  const swung = sign * Math.sin(stride - ARM_LAG * TURN);
  const front = 0.5 + 0.5 * sign * Math.sin(stride - (ARM_LAG + ELBOW_LAG) * TURN);
  channels[arm + ARM.swing] = share * (gait[AT.armRest]! - gait[AT.armSwing]! * swung);
  channels[arm + ARM.elbow] = share * (gait[AT.elbow]! - gait[AT.elbowFront]! * front * front);
  channels[arm + ARM.twist] = -sign * share * gait[AT.forearmIn]!;
  channels[arm + ARM.out] = sign * (POSE_ARM_OUT + gait[AT.counterLean]! * share);
}

/**
 * The stride at `pose.stride` in every limb's channels and the body's sway, counter-turn, bob and nod, on top of the standing channels: a walk that is a run at twice its pace and a sprint at four times. Each foot is put
 * where the ground carries it (heel first, flat, up on its toes) and the leg bends to reach it, so a foot that is down does not slide and the knee gives as the weight comes on it.
 */
export function fillWalk(pose: ActivityPose, channels: Float64Array, sink: PoseSink, slot: number): void {
  strideQuery[STRIDE_PACE] = pose.speed;
  readStride();
  const run = Math.max(0, Math.min(1, (pose.speed / WALK_SPEED - 1) / (FULL_RUN - 1)));
  const sprint = Math.max(0, Math.min(1, (pose.speed / WALK_SPEED - FULL_RUN) / (FULL_SPRINT - FULL_RUN)));
  for (let at = 0; at < gait.length; at++) gait[at] = WALKS[at]! + (RUNS[at]! - WALKS[at]!) * run + (SPRINTS[at]! - RUNS[at]!) * sprint;
  addManners(MANNER_FIGURES, gait);
  const settled = Math.min(1, pose.speed / SETTLE_UNDER);
  const share = settled * settled;
  const pace = share * Math.min(1, strideQuery[STRIDE_LENGTH]! / WALK_STRIDE);
  const sine = Math.sin(pose.stride);
  const cosine = Math.cos(pose.stride);
  const landed = pose.stride / TURN - 0.25;
  step[STEP_STRIDE] = strideQuery[STRIDE_LENGTH]!;
  step[STEP_GROUND] = Math.min(1, LONGEST_STRIDE / strideQuery[STRIDE_LENGTH]!);
  const fallen = Math.cos(TURN * (landed - gait[AT.lowestAt]! * step[STEP_GROUND]!));
  const wander = gait[AT.wander]! * share;
  const sway = gait[AT.sway]! * cosine * share + wander * Math.sin(WANDER_TURNS * pose.stride);
  step[STEP_SHARE] = share;
  step[STEP_ARMS] = pace;
  step[STEP_PHASE] = pose.stride;
  channels[CHANNEL.pelvisSide] = sway;
  channels[CHANNEL.pelvisDrop] = pace * (gait[AT.softKnees]! + gait[AT.hipFall]! * fallen * fallen);
  channels[CHANNEL.torsoRoll] = -gait[AT.counterLean]! * cosine * share + WANDER_LEAN * wander * Math.sin(WANDER_TURNS * pose.stride - WANDER_LAG);
  channels[CHANNEL.torsoTwist] = -gait[AT.twist]! * sine * pace;
  channels[CHANNEL.torsoPitch] = gait[AT.lean]! + WANDER_LEAN * wander * Math.sin(WANDER_NOD_TURNS * pose.stride);
  channels[CHANNEL.headYaw] = HEAD_COUNTER_TWIST * gait[AT.twist]! * sine * pace;
  channels[CHANNEL.headPitch] = HEAD_NOD * Math.cos(2 * pose.stride) - FACE_LEVEL * gait[AT.lean]!;
  for (let side = 0; side < 2; side++) {
    channels[legChannel(side, LEG.out)] = -sway / HIP_OVER_ANKLE - sideSign(side) * gait[AT.narrow]! * share;
    const cycle = landed + side * 0.5;
    step[STEP_CYCLE] = cycle - Math.floor(cycle);
    readStep();
    strideLeg(side, channels, sink, slot);
    strideArm(side, channels);
  }
}
