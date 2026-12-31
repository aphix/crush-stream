import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import "../kernel/rapier-node.test-util.ts";
import { TICKS_PER_GAME_MINUTE } from "../ai/civilians/civilian-constants.ts";
import { tickAt } from "../ai/civilians/civilian-clock.ts";
import { PREFAB } from "../world/constants.ts";
import { barrierProps, partyStreet } from "../world/openworld/party-street.ts";
import { OnFootRig } from "./engine-onfoot.test-util.ts";

let rig: OnFootRig;
beforeAll(async () => {
  rig = await OnFootRig.boot("#scene=openworld&seed=beef");
  rig.run(1);
}, 120_000);
afterAll(() => {
  vi.unstubAllGlobals();
});

describe("given the city on the real engine", () => {
  const race = () => rig.engine["race"];
  const barriers = (): number[] => race().props.flatMap(({ prefab }, index) => (prefab === PREFAB.streetBarrier ? [index] : []));
  const standing = (): number[] => barriers().filter((index) => !race().propKnocked(index));

  it("when no party is on, then every barrier is away, and City Works has none of them on its list", () => {
    expect(barriers(), "barriers in the course").toHaveLength(barrierProps().length);
    expect(standing(), "standing").toHaveLength(0);
    expect(barriers().every((index) => race().isTakenAway(index)), "away").toBe(true);
    const broken = new Int32Array(race().props.length);
    expect(Array.from(broken.subarray(0, race().broken(broken))).filter((index) => barriers().includes(index)), "to mend").toHaveLength(0);
  });

  it("when a party is on, then the barriers stand across its street and its lanes are closed; when it is off and the props are all put back as for a clip, then they are gone again at once", () => {
    const world = rig.engine["openWorld"];
    const calendar = world["party"]!.calendar;
    const now = tickAt(world["seconds"]);
    const party = { from: now + 5 * TICKS_PER_GAME_MINUTE, until: now + 200 * TICKS_PER_GAME_MINUTE };
    const week = vi.spyOn(calendar, "ofWeek").mockReturnValue(party);
    rig.run(3);
    expect(standing().join(), "standing").toBe(barriers().join());
    const { streets } = world["traffic"]!["driver"];
    expect(partyStreet().lanes.every((lane) => streets.isClosed(lane)), "its lanes").toBe(true);
    week.mockReturnValue(null);
    race().resetProps();
    expect(standing().length, "control: all back on their spots").toBe(barriers().length);
    rig.run(2);
    expect(standing(), "with no party on").toHaveLength(0);
    week.mockRestore();
  });
});
