import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { ACTIVITY } from "../ai/civilians/civilian-activity.ts";
import { tickAt } from "../ai/civilians/civilian-clock.ts";
import { TICKS_PER_GAME_HOUR } from "../ai/civilians/civilian-constants.ts";
import { DOING } from "../net/body-codec.ts";
import { partySpeaker } from "../world/openworld/party-street.ts";
import { FRAME, OnFootRig } from "./engine-onfoot.test-util.ts";

/** Getting out of the dance takes under this (s). */
const OUT_S = 1;

// One engine for the file: a second `CrashEngine` in the same process never resolves `ready`.
let rig: OnFootRig;
let until = Infinity;
const interact = () => rig.engine["onFoot"].interact;
const act = () => rig.engine["onFoot"].hud()!.act?.verb;

beforeAll(async () => {
  rig = await OnFootRig.boot("#scene=openworld&seed=beef");
}, 60_000);

/** He stands two metres from the party's speaker, his back to it, and the party goes on until crowd tick \`until\`. */
beforeEach(() => {
  const { city } = rig.engine["openWorld"];
  const now = tickAt(city!.crowdSeconds);
  until = now + TICKS_PER_GAME_HOUR;
  vi.spyOn(city!.state.parties, "ofWeek").mockImplementation(() => ({ from: now - TICKS_PER_GAME_HOUR, until }));
  rig.getOut();
  const { x, z } = partySpeaker();
  rig.standAt(x - 2, z, -Math.PI / 2);
  rig.run(1);
});

afterEach(() => {
  interact().release();
  vi.restoreAllMocks();
});

afterAll(() => rig.dispose());

describe("given the player on foot beside the block party's speaker", () => {
  it("when he presses the control with nothing else in reach, then he dances where he stands for all to see, and the next press ends it", () => {
    expect(act(), "the prompt").toBe("Dance");
    rig.press("KeyE");
    rig.run(3);
    expect(interact().figure()?.activity, "his pose").toBe(ACTIVITY.dance);
    expect([interact().does(), interact().at].join(), "what the others are told").toBe([DOING.dance, 0].join());
    rig.press("KeyE");
    rig.run(OUT_S);
    expect(interact().figure(), "after the second press").toBeNull();
  });

  it("when he walks off, then he is out of it in a moment", () => {
    rig.press("KeyE");
    rig.run(2);
    rig.engine["keys"].add("KeyW");
    rig.run(OUT_S);
    rig.engine["keys"].clear();
    expect(interact().figure()).toBeNull();
  });

  it("when the party is over, then the dance is too, and the prompt is gone", () => {
    rig.press("KeyE");
    rig.run(2);
    until = 0;
    rig.run(OUT_S + FRAME);
    expect(interact().figure(), "his pose").toBeNull();
    expect(act(), "the prompt").not.toBe("Dance");
  });
});
