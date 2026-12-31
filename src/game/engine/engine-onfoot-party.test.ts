import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { ACTIVITY } from "../ai/civilians/civilian-activity.ts";
import { tickAt } from "../ai/civilians/civilian-clock.ts";
import { SPECIES } from "../ai/civilians/civilian-constants.ts";
import { LOOK } from "../ai/civilians/civilian-crowd-constants.ts";
import { residentFirstName } from "../ai/civilians/civilian-mood.ts";
import { TORSO_ABOVE_FEET } from "./body-follow.ts";
import { OnFootRig } from "./engine-onfoot.test-util.ts";
import { partySpeaker } from "../world/openworld/party-street.ts";

let rig: OnFootRig;

/** He stands two metres from the party's speaker, his back to it. */
beforeAll(async () => {
  rig = await OnFootRig.boot("#scene=openworld&seed=beef");
  rig.getOut();
  const { x, z } = partySpeaker();
  rig.standAt(x - 2, z, -Math.PI / 2);
  rig.run(1);
}, 60_000);

afterAll(() => {
  vi.restoreAllMocks();
  rig.dispose();
});

describe("given the player on foot before the cook at the grill", () => {
  it("when he asks her for another party, then she says when it is and the city has it; asked again she just talks", () => {
    const world = rig.engine["openWorld"];
    const { state, poses } = world.city!;
    // One of the crowd is drawn a metre before him, cooking, for as long as he is there.
    const cook = Array.from(poses.shown).findIndex((_, resident) => poses.look[resident]! >>> LOOK.speciesShift === SPECIES.person);
    const step = world.city!.step.bind(world.city!);
    vi.spyOn(world.city!, "step").mockImplementation((...args) => {
      step(...args);
      poses.shown.fill(0);
      const at = rig.torso();
      Object.assign(poses.shown, { [cook]: 1 });
      Object.assign(poses.activity, { [cook]: ACTIVITY.grill });
      Object.assign(poses.x, { [cook]: at.x - 1.2 });
      Object.assign(poses.z, { [cook]: at.z });
      Object.assign(poses.feetY, { [cook]: at.y - TORSO_ABOVE_FEET });
    });
    let days = 0;
    while (state.parties.ifCalled(tickAt(world.city!.crowdSeconds)) === null && days < 7) world["skipToMinute"](world.city!, days++, 1439);
    rig.run(0.5);
    const name = residentFirstName(state, cook);
    expect(rig.engine["onFoot"].hud()!.act?.text, "the prompt").toBe(`Ask ${name} for another party`);
    const promised = state.parties.ifCalled(tickAt(world.city!.crowdSeconds))!;
    rig.press("KeyE");
    expect(rig.engine["onFoot"].hud()!.said?.line, "what she says").toMatch(/^Another one\? Sure! \w+day, [45] PM/);
    rig.run(1);
    expect(rig.engine["onFoot"].hud()!.act?.text, "the prompt a second later").toBe(`Talk to ${name}`);
    rig.run(7);
    expect(state.parties.calledTick, "called").toBeGreaterThan(0);
    expect(state.parties.ofWeek(promised.from)?.from, "on the calendar").toBe(promised.from);
    expect(rig.engine["onFoot"].hud()!.act?.text, "the prompt once the city knows").toBe(`Talk to ${name}`);
  });
});
