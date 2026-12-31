import { describe, expect, it } from "vitest";
import { ACTIVITY } from "../ai/civilians/civilian-activity.ts";
import { RESIDENT_INT, RESIDENT_INT_STRIDE } from "../ai/civilians/civilian-constants.ts";
import { FRAME_SECONDS, newCrowd, shownResident, stepUntilShown } from "../ai/civilians/civilian-crowd.test-util.ts";
import { buildFixtureMap } from "../ai/civilians/civilian-graph.test-util.ts";
import { OUT_HOW } from "../ai/civilians/out-of-car.ts";
import { hypot2 } from "../kernel/physics-core.js";
import { HELD } from "../world/openworld/held-items.ts";
import { ChairErrand } from "./chair-errand.ts";

const MAP = buildFixtureMap();

/** Somebody on his feet whose chair stands 9 m from him; its spot at the kerb is 6 m from the chair. */
function errandOf() {
  const crowd = newCrowd(MAP);
  let seconds = stepUntilShown(crowd);
  const owner = shownResident(crowd);
  const { poses } = crowd;
  const chair = { x: poses.x[owner]! + 9, z: poses.z[owner]!, stands: true };
  const seat = { x: chair.x - 4, z: chair.z + 4.5 };
  const errand = new ChairErrand(crowd, {
    isThere: () => chair.stands,
    take: () => void (chair.stands = false),
    setUp: () => void Object.assign(chair, seat, { stands: true }),
    drop: (x, z) => void Object.assign(chair, { x, z, stands: true }),
  });
  const him = (): { x: number; z: number } => ({ x: poses.x[owner]!, z: poses.z[owner]! });
  const start = (): boolean => errand.start(owner, chair.x, chair.z, seat.x, seat.z);
  /** Frame by frame until `until`; the farthest he was moved in one (m). */
  const run = (until: () => boolean, isRowOut = true): number => {
    let farthest = 0;
    for (let spent = 0; spent < 90 && !until(); spent += FRAME_SECONDS) {
      const was = him();
      seconds += FRAME_SECONDS;
      crowd.step(seconds, [], true);
      if (!isRowOut) poses.shown[owner] = 0;
      errand.step(FRAME_SECONDS);
      farthest = Math.max(farthest, hypot2(him().x - was.x, him().z - was.z));
    }
    expect(until(), "it came to that").toBe(true);
    return farthest;
  };
  return { crowd, poses, owner, chair, seat, errand, him, start, run };
}

const apart = (a: { x: number; z: number }, b: { x: number; z: number }): number => hypot2(a.x - b.x, a.z - b.z);

describe("given somebody who is home while his chair still stands in his parking space, with others looking on", () => {
  it("when he is on his feet nearby, then he walks to it, carries it to the kerb, sets it up there and is back where his row has him, never moved by more than a step", () => {
    const s = errandOf();
    expect(s.start()).toBe(true);
    const toChair = s.run(() => !s.chair.stands);
    expect(apart(s.him(), s.chair), "he stood at it as he took it (m)").toBeLessThan(0.7);
    expect(s.poses.held[s.owner], "in his hand").toBe(HELD.lawnChair);
    const toKerb = s.run(() => s.chair.stands);
    expect(apart(s.him(), s.seat), "he stood at its spot as he set it up (m)").toBeLessThan(0.7);
    expect(s.poses.held[s.owner], "his hand is free").not.toBe(HELD.lawnChair);
    const back = s.run(() => !s.errand.isOut);
    expect(Math.max(toChair, toKerb, back), "the farthest he was moved in a frame (m)").toBeLessThan(0.25);
  });

  it("when he is indoors at home, then he comes out of his door for it and goes back in there", () => {
    const s = errandOf();
    const { ints, map } = s.crowd.state;
    const home = ints[s.owner * RESIDENT_INT_STRIDE + RESIDENT_INT.home]!;
    const door = { x: map.places[home]!.doorX, z: map.places[home]!.doorZ };
    s.poses.shown[s.owner] = 0;
    ints[s.owner * RESIDENT_INT_STRIDE + RESIDENT_INT.place] = home;
    expect(s.start(), "still on his way there").toBe(false);
    ints[s.owner * RESIDENT_INT_STRIDE + RESIDENT_INT.arriveTick] = 0;
    expect(s.start()).toBe(true);
    s.run(() => s.poses.shown[s.owner] === 1, false);
    expect(apart(s.him(), door), "he starts at his door (m)").toBeLessThan(0.3);
    s.run(() => !s.errand.isOut, false);
    expect(apart(s.him(), door), "and ends there (m)").toBeLessThan(0.3);
    expect(apart(s.chair, s.seat), "the chair, from its spot (m)").toBeLessThan(0.01);
  });

  it("when he is out in the city, then he does not go for it", () => {
    const s = errandOf();
    s.chair.x += 60;
    expect(s.start()).toBe(false);
    expect(s.errand.isOut).toBe(false);
  });

  it("when somebody knocks it over or takes it before he is there, then he goes back without it", () => {
    const s = errandOf();
    s.start();
    s.run(() => s.poses.x[s.owner]! > s.chair.x - 6);
    s.chair.stands = false;
    expect(s.run(() => !s.errand.isOut), "the farthest he was moved in a frame (m)").toBeLessThan(0.25);
    expect(s.chair.stands).toBe(false);
  });

  it("when he is right at the chair or at its spot at the kerb, then he is named, so no body of his shoves it; on the way there and once he is done he is not", () => {
    const s = errandOf();
    s.start();
    expect(s.errand.atChair, "9 m from it").toBe(-1);
    s.run(() => s.errand.atChair === s.owner);
    expect(s.chair.stands, "before he takes it").toBe(true);
    expect(apart(s.him(), s.chair), "from it (m)").toBeGreaterThan(1);
    s.run(() => !s.chair.stands);
    s.run(() => s.errand.atChair === -1);
    expect(apart(s.him(), s.seat), "on his way with it, from its spot (m)").toBeGreaterThan(1.4);
    s.run(() => s.chair.stands);
    expect(s.errand.atChair, "as he sets it up").toBe(s.owner);
    s.run(() => !s.errand.isOut);
    expect(s.errand.atChair, "done").toBe(-1);
  });

  it("when he is hit on his way to the kerb with it, then he is put out there and the chair stands there", () => {
    const s = errandOf();
    s.start();
    s.run(() => !s.chair.stands);
    s.run(() => s.poses.activity[s.owner] === ACTIVITY.none);
    const at = s.him();
    s.crowd.befell!(s.owner, OUT_HOW.work);
    expect(s.errand.isOut).toBe(false);
    expect(s.errand.isShaken, "he does not set out again at once").toBe(true);
    expect(apart(s.chair, at), "the chair, from where he was (m)").toBeLessThan(0.1);
    expect(apart(s.him(), at), "he, from where he was (m)").toBeLessThan(0.1);
    const { crowdSeconds } = s.crowd;
    s.run(() => !s.errand.isShaken);
    expect(s.crowd.crowdSeconds - crowdSeconds, "s until he may").toBeGreaterThan(10);
  });
});
