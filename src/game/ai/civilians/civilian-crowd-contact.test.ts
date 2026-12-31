import { describe, expect, it } from "vitest";
import { launch, pooledCar } from "../../contact/crash-scenarios.test-util.ts";
import { detAtan2, detCos, detSin, hypot2 } from "../../kernel/physics-core.js";
import { DOOR } from "../../world/openworld/openworld-facade-solids.ts";
import { Stoops } from "../../world/openworld/openworld-stoops.ts";
import { ACTIVITY, ACTIVITY_SECONDS } from "./civilian-activity.ts";
import { birthDayFor } from "./civilian-ages.ts";
import { DECISION_HZ, RESIDENT_FLOAT, RESIDENT_FLOAT_STRIDE, RESIDENT_INT, RESIDENT_INT_STRIDE, SPECIES } from "./civilian-constants.ts";
import { BODY_GAP, HARD_DISTANCE, MAX_OFFSET, PRAM_AHEAD, PUSH_LOCKOUT_SECONDS, WALKER_BEARING_STEPS, WALKER_PUSH_DISTANCE } from "./civilian-crowd-constants.ts";
import { PACE, people, type Push, pushesIn, sendAlong, streetEdge } from "./civilian-crowd-contact.test-util.ts";
import { FRAME_SECONDS, newCrowd, stepUntilShown } from "./civilian-crowd.test-util.ts";
import type { CivilianCrowd } from "./civilian-crowd.ts";
import { buildFixtureMap } from "./civilian-graph.test-util.ts";
import { LegPose, legPose } from "./civilian-leg.ts";
import { takeHand } from "./society-children.ts";

const map = buildFixtureMap();
const LONG_EDGE = 20;
const AFTER_PASSING_SECONDS = 3;
/** What the relaxation leaves of an overlap (m). */
const RESIDUAL = 0.005;
/** Float32 spots round to this (m). */
const FLOAT_ERROR = 1e-3;
/** Past a figure's reach (0.3 m) and inside a car's nudge gap (0.5 m). */
const NUDGE_OFFSET = 0.4;
const FAR_OFFSET = 3;
/** The car drives beside them a metre and a bit off and a frame behind them: its bearing is the left of the street's way to within this many steps of a turn (a few degrees). */
const CAR_BEARING_SLACK = 12;
const STRETCH_SECONDS = 600;
const STRETCH_STEP_SECONDS = 0.25;

const EDGE = streetEdge(map, LONG_EDGE);
const EDGE_DIR_X = EDGE.dirX;
const EDGE_DIR_Z = EDGE.dirZ;

const pushesOf = (crowd: CivilianCrowd): Push[] => pushesIn(crowd.eventLog());

/** The one push of `victim` in the log, which no civilian made. */
function onePushByNoCivilian(crowd: CivilianCrowd, victim: number): Push {
  const pushes = pushesOf(crowd).filter((push) => push.victim === victim);
  expect(pushes.length, "pushes of them").toBe(1);
  expect(pushes[0]!.pusher, "pushed by a civilian").toBe(-1);
  return pushes[0]!;
}

describe.each([true, false])("given two civilians walking at each other along one street, on the same line (host: %s)", (authority) => {
  const crowd = newCrowd(map);
  const [first, second] = people(crowd, 2) as [number, number];
  sendAlong(crowd, first, EDGE, EDGE.from, EDGE.to);
  sendAlong(crowd, second, EDGE, EDGE.to, EDGE.from);
  let minDrawnGap = Infinity;
  let minBrainGap = Infinity;
  let maxOffset = 0;
  let bumpFrames = 0;
  let bumpStartClock = -1;
  let bumpsPointAtEachOther = true;
  let staggered = false;
  for (let seconds = FRAME_SECONDS; seconds < EDGE.length / (2 * PACE) + AFTER_PASSING_SECONDS; seconds += FRAME_SECONDS) {
    crowd.step(seconds, [], authority);
    const { shown, x, z, activity, activityClock, partner } = crowd.poses;
    const { brainX, brainZ, drawX, drawZ } = crowd.separation;
    if (shown[first] === 0 || shown[second] === 0) continue;
    minDrawnGap = Math.min(minDrawnGap, hypot2(x[first]! - x[second]!, z[first]! - z[second]!));
    minBrainGap = Math.min(minBrainGap, hypot2(brainX[first]! - brainX[second]!, brainZ[first]! - brainZ[second]!));
    maxOffset = Math.max(maxOffset, hypot2(drawX[first]! - brainX[first]!, drawZ[first]! - brainZ[first]!), hypot2(drawX[second]! - brainX[second]!, drawZ[second]! - brainZ[second]!));
    staggered ||= activity[first] === ACTIVITY.bump || activity[second] === ACTIVITY.bump;
    if (activity[first] !== ACTIVITY.brush) continue;
    bumpFrames++;
    if (bumpStartClock < 0) bumpStartClock = activityClock[first]!;
    bumpsPointAtEachOther = bumpsPointAtEachOther && activity[second] === ACTIVITY.brush && partner[first] === second && partner[second] === first;
  }

  it("when they pass, then the brain has them through each other but no frame draws them closer than a body's width, within the bound of the brain's spots", () => {
    expect(minBrainGap, "closest the brain has them").toBeLessThan(HARD_DISTANCE);
    expect(minDrawnGap, "closest drawn").toBeGreaterThanOrEqual(BODY_GAP - RESIDUAL);
    expect(maxOffset, "furthest drawn from the brain's spot").toBeLessThanOrEqual(MAX_OFFSET + FLOAT_ERROR);
  });

  // mutation: sed -i 's/ ? ACTIVITY.bump : ACTIVITY.brush;/ ? ACTIVITY.bump : ACTIVITY.bump;/' src/game/ai/civilians/civilian-crowd.ts
  it("when they pass, then both turn a shoulder to each other for the clip's length from its first second, on a client as on the host, and neither staggers: they are drawn a body's width apart", () => {
    expect(bumpFrames, "frames of the clip").toBe(Math.ceil(ACTIVITY_SECONDS.brush / FRAME_SECONDS));
    expect(bumpStartClock, "the clip's clock on its first frame").toBe(0);
    expect(bumpsPointAtEachOther, "each has the other as its partner").toBe(true);
    expect(staggered, "one of them flung back").toBe(false);
  });

  it(authority ? "when the host's log is read, then it holds one push, between the two of them" : "when the client's log is read, then it holds nothing: only the host reports a push", () => {
    const pushes = pushesOf(crowd).filter((push) => push.victim === first || push.victim === second);
    if (!authority) {
      expect(pushes.length, "pushes the client logged").toBe(0);
      return;
    }
    expect(pushes.length, "pushes").toBe(1);
    expect(Math.min(pushes[0]!.victim, pushes[0]!.pusher), "lower of the two in it").toBe(Math.min(first, second));
    expect(Math.max(pushes[0]!.victim, pushes[0]!.pusher), "higher of the two in it").toBe(Math.max(first, second));
  });
});

describe("given a civilian walking along a street and a player on foot standing in their way", () => {
  function walkPast(walkerAt: number | null, authority: boolean, shoves = true) {
    const crowd = newCrowd(map);
    const [walker] = people(crowd, 1) as [number];
    sendAlong(crowd, walker, EDGE, EDGE.from, EDGE.to);
    const standX = map.graph.nodeX[EDGE.from]! + EDGE_DIR_X * (walkerAt ?? 0);
    const standZ = map.graph.nodeZ[EDGE.from]! + EDGE_DIR_Z * (walkerAt ?? 0);
    let minDrawnGap = Infinity;
    let minBrainGap = Infinity;
    let bumped = false;
    for (let seconds = FRAME_SECONDS; seconds < EDGE.length / PACE; seconds += FRAME_SECONDS) {
      crowd.walkers.clear();
      if (walkerAt !== null && shoves) crowd.walkers.add(standX, standZ, 0, 0);
      if (walkerAt !== null && !shoves) crowd.walkers.addBody(standX, standZ, 0, 0);
      crowd.step(seconds, [], authority);
      if (crowd.poses.shown[walker] === 0 || walkerAt === null) continue;
      bumped = bumped || crowd.poses.activity[walker] === ACTIVITY.brush;
      minDrawnGap = Math.min(minDrawnGap, hypot2(crowd.poses.x[walker]! - standX, crowd.poses.z[walker]! - standZ));
      minBrainGap = Math.min(minBrainGap, hypot2(crowd.separation.brainX[walker]! - standX, crowd.separation.brainZ[walker]! - standZ));
    }
    return { crowd, walker, minDrawnGap, minBrainGap, bumped };
  }
  const MIDDLE = Math.min(EDGE.length / 2, 10);

  it("when they walk into him, then they are drawn a body's width round him though the brain walks them through him, and the host logs a shove of them by a player, bearing the way they walked into him", () => {
    const { crowd, walker, minDrawnGap, minBrainGap } = walkPast(MIDDLE, true);
    expect(minBrainGap, "closest the brain has them").toBeLessThan(WALKER_PUSH_DISTANCE);
    expect(minDrawnGap, "closest drawn").toBeGreaterThanOrEqual(BODY_GAP - RESIDUAL);
    const expected = Math.round((detAtan2(EDGE_DIR_X, EDGE_DIR_Z) / (2 * Math.PI)) * WALKER_BEARING_STEPS) & (WALKER_BEARING_STEPS - 1);
    const off = Math.abs(onePushByNoCivilian(crowd, walker).bearing - expected);
    expect(Math.min(off, WALKER_BEARING_STEPS - off), "steps the bearing is off the street's way").toBeLessThanOrEqual(1);
  });

  it("when the crowd is a client's, then they are drawn round him all the same and nothing is logged", () => {
    const { crowd, minDrawnGap } = walkPast(MIDDLE, false);
    expect(minDrawnGap, "closest drawn").toBeGreaterThanOrEqual(BODY_GAP - RESIDUAL);
    expect(pushesOf(crowd).length, "pushes").toBe(0);
  });

  it("when the one in their way is a body that never shoves (a foot cop), then they are drawn round him and turn a shoulder to him, but nothing is logged", () => {
    const { crowd, walker, minDrawnGap, minBrainGap, bumped } = walkPast(MIDDLE, true, false);
    expect(minBrainGap, "closest the brain has them").toBeLessThan(WALKER_PUSH_DISTANCE);
    expect(minDrawnGap, "closest drawn").toBeGreaterThanOrEqual(BODY_GAP - RESIDUAL);
    expect(bumped, "played the clip").toBe(true);
    expect(pushesOf(crowd).filter((push) => push.victim === walker).length, "pushes of them").toBe(0);
  });

  it("when no one stands in their way, then nothing of theirs is logged", () => {
    const { crowd, walker } = walkPast(null, true);
    expect(pushesOf(crowd).filter((push) => push.victim === walker).length, "pushes of them").toBe(0);
  });
});

describe("given a civilian walking along a street and a car driving beside them at their pace", () => {
  function drivePast(sideways: number) {
    const crowd = newCrowd(map);
    const [walker] = people(crowd, 1) as [number];
    sendAlong(crowd, walker, EDGE, EDGE.from, EDGE.to);
    const car = pooledCar(0);
    const yaw = detAtan2(EDGE_DIR_X, EDGE_DIR_Z);
    const rightX = detCos(yaw);
    const rightZ = -detSin(yaw);
    const reachRight = car.cage.fields.planBox[1]! + sideways;
    const pose = new LegPose();
    launch(car, 0, 0, yaw, EDGE_DIR_X * PACE, EDGE_DIR_Z * PACE);
    let struck = 0;
    for (let seconds = FRAME_SECONDS; seconds < Math.min(EDGE.length / PACE, PUSH_LOCKOUT_SECONDS - 1); seconds += FRAME_SECONDS) {
      if (legPose(crowd.state, walker, seconds, pose)) car.group.position.set(pose.x - rightX * reachRight, car.group.position.y, pose.z - rightZ * reachRight);
      crowd.step(seconds, [car], true);
      struck += crowd.takeStrikes().length;
    }
    return { crowd, walker, struck };
  }

  it("when the car's side passes within a nudge of them, then it logs a push of them by no civilian and runs no one down", () => {
    const { crowd, walker, struck } = drivePast(NUDGE_OFFSET);
    expect(struck, "run down").toBe(0);
    const push = onePushByNoCivilian(crowd, walker);
    expect(push.byCar, "the push names a car").toBe(true);
    const toTheCar = Math.round((detAtan2(-detCos(detAtan2(EDGE_DIR_X, EDGE_DIR_Z)), detSin(detAtan2(EDGE_DIR_X, EDGE_DIR_Z))) / (2 * Math.PI)) * WALKER_BEARING_STEPS) & (WALKER_BEARING_STEPS - 1);
    const off = Math.abs(push.bearing - toTheCar);
    expect(Math.min(off, WALKER_BEARING_STEPS - off), "steps the bearing is off the way to the car (the walker's left)").toBeLessThanOrEqual(CAR_BEARING_SLACK);
  });

  it("when the car keeps its distance, then nothing is logged", () => {
    const { crowd, walker } = drivePast(FAR_OFFSET);
    expect(pushesOf(crowd).filter((push) => push.victim === walker).length, "pushes of them").toBe(0);
  });
});

describe.each([60])("given a host crowd of %i residents over ten minutes of its day", (residents) => {
  const crowd = newCrowd(map, residents);
  let seconds = stepUntilShown(crowd);
  const end = seconds + STRETCH_SECONDS;
  let overlappingFrames = 0;
  let framesBrainOverlaps = 0;
  let maxOffset = 0;
  for (; seconds < end; seconds += STRETCH_STEP_SECONDS) {
    crowd.step(seconds, [], true);
    const { shown, x, z } = crowd.poses;
    const { brainX, brainZ } = crowd.separation;
    const isPerson = (resident: number): boolean => crowd.state.ints[resident * RESIDENT_INT_STRIDE + RESIDENT_INT.species] === SPECIES.person;
    let drawnOverlap = false;
    let brainOverlap = false;
    for (let first = 0; first < crowd.poses.count; first++) {
      if (shown[first] === 0) continue;
      maxOffset = Math.max(maxOffset, hypot2(x[first]! - brainX[first]!, z[first]! - brainZ[first]!));
      for (let second = first + 1; second < crowd.poses.count; second++) {
        // Two animals are narrower than a body: how far apart they rest is `civilian-crowd-animals.test.ts`.
        if (shown[second] === 0 || !(isPerson(first) || isPerson(second))) continue;
        drawnOverlap = drawnOverlap || hypot2(x[first]! - x[second]!, z[first]! - z[second]!) < BODY_GAP - RESIDUAL;
        brainOverlap = brainOverlap || hypot2(brainX[first]! - brainX[second]!, brainZ[first]! - brainZ[second]!) < BODY_GAP;
      }
    }
    if (drawnOverlap) overlappingFrames++;
    if (brainOverlap) framesBrainOverlaps++;
  }
  if (process.env.SEPARATION_PRINT) console.log(`civilian separation at ${residents}: frames with a drawn overlap ${overlappingFrames}, frames the brain overlaps ${framesBrainOverlaps}, furthest drawn from the brain ${maxOffset.toFixed(3)} m`);

  it("when the stretch is over, then the brain has had civilians through each other and no frame drew two of them closer than a body's width", () => {
    expect(framesBrainOverlaps, "frames the brain overlaps").toBeGreaterThan(0);
    expect(overlappingFrames, "frames with a drawn overlap").toBe(0);
    expect(maxOffset, "furthest drawn from the brain's spot").toBeLessThanOrEqual(MAX_OFFSET + FLOAT_ERROR);
  });
});

/** How far a figure's body reaches past the car's side (m): the figure-strike module's own figure. */
const BODY_REACH = 0.3;
/** How far the drawn body stands inside that reach: the brain's spot is then `BODY_GAP / 2 - LEAN_IN` short of it, and the body is deeper in than the car moves in a frame, so its front is the face it meets. */
const LEAN_IN = 0.2;
const CAR_PACE = 4;
const CAR_RUN_UP = 6;
const DRIVE_SECONDS = 2.5;

/** A car heading along +z, its middle `lateralOf(left edge)` m to the +x side of `resident`'s brain spot and `CAR_RUN_UP` m behind it, closing at `CAR_PACE`: the residents it ran down. */
function driveAt(crowd: CivilianCrowd, resident: number, lateralOf: (planLeft: number) => number): number[] {
  const car = pooledCar(0);
  launch(car, 0, 0, 0, 0, CAR_PACE);
  const lateral = lateralOf(car.cage.fields.planBox[0]!);
  const pose = new LegPose();
  const struck: number[] = [];
  for (let seconds = FRAME_SECONDS; seconds < DRIVE_SECONDS; seconds += FRAME_SECONDS) {
    legPose(crowd.state, resident, seconds, pose);
    car.group.position.set(pose.x + lateral, car.group.position.y, pose.z - CAR_RUN_UP + CAR_PACE * seconds);
    crowd.step(seconds, [car], true);
    for (const strike of crowd.takeStrikes()) struck.push(strike.guard);
  }
  return struck;
}

describe("given two civilians on one spot, parted, and a car driving at the one drawn on its side", () => {
  /** The car's left edge stands `BODY_GAP / 2 + BODY_REACH - LEAN_IN` m past the brain spot: the body drawn `BODY_GAP / 2` m out is `LEAN_IN` inside its reach, the empty brain spot short of it. */
  const lateralOf = (planLeft: number): number => BODY_GAP / 2 + BODY_REACH - LEAN_IN - planLeft;

  function parted(twins: boolean) {
    const crowd = newCrowd(map);
    const [lower, upper] = people(crowd, 2) as [number, number];
    sendAlong(crowd, lower, EDGE, EDGE.from, EDGE.to);
    if (twins) sendAlong(crowd, upper, EDGE, EDGE.from, EDGE.to);
    return { crowd, lower, upper, struck: driveAt(crowd, lower, lateralOf) };
  }

  it("when the car arrives, then it runs down the body it passes, not the other, and not the empty spot between them", () => {
    const { crowd, lower, upper, struck } = parted(true);
    expect(struck.length, "run down").toBe(1);
    expect(struck[0], "who").toBe(lower);
    expect(crowd.poses.shown[lower], "the one run down is shown").toBe(0);
    expect(crowd.poses.shown[upper], "the other is shown").toBe(1);
  });

  it("when the same car drives at one civilian alone, then it runs no one down: the spot it was aimed at was empty", () => {
    const { struck } = parted(false);
    expect(struck.length, "run down").toBe(0);
  });
});

describe("given the law's overlay moving a civilian's drawn spot, and a car driving at where they are drawn", () => {
  const SHIFT = 5;

  function shifted(overlay: boolean) {
    const crowd = newCrowd(map);
    const [resident] = people(crowd, 1) as [number];
    sendAlong(crowd, resident, EDGE, EDGE.from, EDGE.to);
    if (overlay) crowd.overlay = (poses) => void (poses.x[resident] = poses.x[resident]! + SHIFT);
    return { resident, struck: driveAt(crowd, resident, () => SHIFT) };
  }

  it("when the overlay is up, then the car runs them down where they are drawn", () => {
    const { resident, struck } = shifted(true);
    expect(struck.length, "run down").toBe(1);
    expect(struck[0], "who").toBe(resident);
  });

  it("when there is no overlay, then the same car misses them", () => {
    expect(shifted(false).struck.length, "run down").toBe(0);
  });
});

describe("given a grown-up out with a child, and somebody who comes the other way", () => {
  type Outing = { crowd: CivilianCrowd; grownUp: number; child: number; passer: number };
  /** Too far off to touch them. */
  const ACROSS_THE_STREET = 6;
  /** A house halfway along the street whose front steps run out across the walk: the street's line is 1.5 m out from its face. */
  function frontSteps(): Stoops {
    const { nodeX, nodeZ } = map.graph;
    const along = EDGE.length / 2 - DOOR.across;
    const x = nodeX[EDGE.from]! + EDGE_DIR_X * along - 1.5 * EDGE_DIR_Z;
    const z = nodeZ[EDGE.from]! + EDGE_DIR_Z * along + 1.5 * EDGE_DIR_X;
    return new Stoops([{ x, z, yaw: detAtan2(-EDGE_DIR_Z, EDGE_DIR_X) + Math.PI / 2, depth: 10, style: "federal", storeys: 3, variant: 0 }]);
  }
  /** `grownUp` walks along the street, `side` m off its line, with `child`, `years` old, and `passer` comes at them `aside` m off it. */
  function outTogether(years: number, aside: number, side = 0): Outing {
    const crowd = newCrowd(map);
    const [grownUp, child, passer] = people(crowd, 3, true) as [number, number, number];
    sendAlong(crowd, grownUp, EDGE, EDGE.from, EDGE.to);
    sendAlong(crowd, child, EDGE, EDGE.from, EDGE.to);
    sendAlong(crowd, passer, EDGE, EDGE.to, EDGE.from);
    const { ints, floats } = crowd.state;
    ints[child * RESIDENT_INT_STRIDE + RESIDENT_INT.birthDay] = birthDayFor(years, 0);
    ints[child * RESIDENT_INT_STRIDE + RESIDENT_INT.place] = ints[grownUp * RESIDENT_INT_STRIDE + RESIDENT_INT.place]!;
    floats[grownUp * RESIDENT_FLOAT_STRIDE + RESIDENT_FLOAT.lateral] = side;
    takeHand(crowd.state, grownUp, child);
    floats[passer * RESIDENT_FLOAT_STRIDE + RESIDENT_FLOAT.lateral] = aside;
    return { crowd, grownUp, child, passer };
  }

  /** How far (m) `one` is drawn from where the brain has them. */
  const offOf = ({ poses, separation }: CivilianCrowd, one: number): number => hypot2(poses.x[one]! - separation.brainX[one]!, poses.z[one]! - separation.brainZ[one]!);
  /** The walk along the street: `look` at each frame at which `one` does `activity`; how many seconds those are. */
  function walkIt(crowd: CivilianCrowd, one: number, activity: number, look: () => void): number {
    let frames = 0;
    for (let seconds = 1; seconds < EDGE.length / PACE - 1; seconds += FRAME_SECONDS) {
      crowd.step(seconds, [], true);
      if (crowd.poses.activity[one] !== activity) continue;
      frames++;
      look();
    }
    return frames * FRAME_SECONDS;
  }
  /** The two walk by the hand: the farthest the child is moved off its way, and the most the two are nearer or farther than hand in hand (m). */
  function handInHand({ crowd, grownUp, child }: Outing): { moved: number; apart: number } {
    let moved = 0;
    let apart = 0;
    const seconds = walkIt(crowd, child, ACTIVITY.ledByHand, () => {
      const { x, z } = crowd.poses;
      const { brainX, brainZ } = crowd.separation;
      apart = Math.max(apart, Math.abs(hypot2(x[grownUp]! - x[child]!, z[grownUp]! - z[child]!) - hypot2(brainX[grownUp]! - brainX[child]!, brainZ[grownUp]! - brainZ[child]!)));
      moved = Math.max(moved, offOf(crowd, child));
    });
    expect(seconds, "seconds hand in hand").toBeGreaterThan(5);
    return { moved, apart };
  }
  /** The pram is pushed along: the farthest she is moved off her way, and the passer's nearest to the middle of the pram (m). */
  function behindPram({ crowd, grownUp, passer }: Outing): { moved: number; nearest: number } {
    let moved = 0;
    let nearest = Infinity;
    const seconds = walkIt(crowd, grownUp, ACTIVITY.pushPram, () => {
      const { x, z, yaw } = crowd.poses;
      moved = Math.max(moved, offOf(crowd, grownUp));
      nearest = Math.min(nearest, hypot2(x[grownUp]! + PRAM_AHEAD * detSin(yaw[grownUp]!) - x[passer]!, z[grownUp]! + PRAM_AHEAD * detCos(yaw[grownUp]!) - z[passer]!));
    });
    expect(seconds, "seconds behind the pram").toBeGreaterThan(5);
    return { moved, nearest };
  }

  it("when nobody else is near, then the two are drawn where they walk: neither pushes the other off its way", () => {
    expect(handInHand(outTogether(6, ACROSS_THE_STREET)).moved, "how far the child was moved (m)").toBeLessThan(0.05);
  });
  it("when he brushes past the child, then the two go round him together: neither is drawn a hand's breadth off the other's side", () => {
    // Laterals are to each one's own right hand: his, seen from theirs, has the other sign.
    const { moved, apart } = handInHand(outTogether(6, -0.75));
    expect(moved, "how far the child made way (m)").toBeGreaterThan(0.1);
    expect(apart, "how much nearer or farther than hand in hand (m)").toBeLessThan(0.05);
  });

  // mutation: sed -i '/^    this.moveTogether(separation.drawX/d' src/game/ai/civilians/civilian-crowd.ts
  it.each([["the grown-up", 0], ["the child", 0.4]])("when front steps are in the way of %s, who walks on the houses' side, then both are drawn out round them, side by side", (_who, side) => {
    const out = outTogether(6, ACROSS_THE_STREET, side);
    out.crowd.stoops = frontSteps();
    const { moved, apart } = handInHand(out);
    expect(moved, "how far out the child went (m)").toBeGreaterThan(0.3);
    expect(apart, "how much nearer or farther than hand in hand (m)").toBeLessThan(0.05);
  });

  // mutation: sed -i 's/! + lead\([XZ]\);/! + lead\1 + child\1;/' src/game/ai/civilians/civilian-crowd.ts
  it("when two on foot walk into them from one side, one at each, and so push both the same way, then neither is drawn farther off than one alone may be", () => {
    const { crowd, grownUp, child } = outTogether(6, ACROSS_THE_STREET);
    let farthest = 0;
    for (let seconds = 1; seconds < 5; seconds += FRAME_SECONDS) {
      crowd.step(seconds, [], true);
      const { brainX, brainZ, velocityX, velocityZ } = crowd.separation;
      farthest = Math.max(farthest, offOf(crowd, grownUp), offOf(crowd, child));
      const acrossX = brainX[child]! - brainX[grownUp]!;
      const acrossZ = brainZ[child]! - brainZ[grownUp]!;
      const beside = 0.05 / hypot2(acrossX, acrossZ);
      crowd.walkers.clear();
      for (const one of [grownUp, child]) crowd.walkers.addBody(brainX[one]! - acrossX * beside, brainZ[one]! - acrossZ * beside, velocityX[one]!, velocityZ[one]!);
    }
    expect(farthest, "control: they are pushed (m)").toBeGreaterThan(0.4);
    expect(farthest, "the farthest either is drawn off (m)").toBeLessThanOrEqual(MAX_OFFSET + FLOAT_ERROR);
  });

  // mutation: sed -i '/^      if (laneWalking\[resident\] === 1) this.stoops?.keepOut/d' src/game/ai/civilians/civilian-crowd.ts
  it("when a pram is pushed out round front steps, then somebody who comes the other way goes round it where it is drawn", () => {
    const out = outTogether(0, -0.8);
    out.crowd.stoops = frontSteps();
    const { moved, nearest } = behindPram(out);
    expect(moved, "control: how far out the steps put her (m)").toBeGreaterThan(0.5);
    expect(nearest, "his nearest to the middle of the pram (m)").toBeGreaterThan(0.45);
  });

  // mutation: sed -i '/^    this.addPrams();/d' src/game/ai/civilians/civilian-crowd.ts
  it("when the child is a baby in a pram, then he goes round the pram, not through it", () => {
    expect(behindPram(outTogether(0, 0.1)).nearest, "his nearest to the middle of the pram (m)").toBeGreaterThan(0.45);
  });
});

describe("given a civilian on a leg by car", () => {
  it("when the crowd is stepped, then they are shown walking until the car leaves with them in it, and then not shown: the car is another's to draw", () => {
    const crowd = newCrowd(map);
    const [resident] = people(crowd, 1) as [number];
    sendAlong(crowd, resident, EDGE, EDGE.from, EDGE.to);
    crowd.step(1, [], true);
    expect(crowd.poses.shown[resident], "shown on a walk").toBe(1);
    const row = resident * RESIDENT_INT_STRIDE;
    crowd.state.ints[row + RESIDENT_INT.driveFirst] = 0;
    crowd.state.ints[row + RESIDENT_INT.driveLast] = 1;
    crowd.state.ints[row + RESIDENT_INT.driveLeaveTick] = DECISION_HZ;
    crowd.state.ints[row + RESIDENT_INT.driveParkTick] = crowd.state.ints[row + RESIDENT_INT.arriveTick]! - 1;
    crowd.step(1 + FRAME_SECONDS, [], true);
    expect(crowd.poses.shown[resident], "shown in the car").toBe(0);
  });
});
