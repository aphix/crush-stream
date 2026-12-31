import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import "../kernel/rapier-node.test-util.ts";
import { TICKS_PER_GAME_MINUTE } from "../ai/civilians/civilian-constants.ts";
import { tickAt } from "../ai/civilians/civilian-clock.ts";
import { PREFAB } from "../world/constants.ts";
import { PLACE_NAMES } from "../ai/civilians/civilian-cast.ts";
import { barrierProps, partySpeaker, partyStreet } from "../world/openworld/party-street.ts";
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

  it("when the party's tables stand and one of them is knocked over, then there is food before the other alone; with the party off there is none", () => {
    const world = rig.engine["openWorld"];
    const now = tickAt(world["seconds"]);
    const week = vi.spyOn(world["party"]!.calendar, "ofWeek").mockReturnValue(null);
    const tables = race().props.flatMap(({ prefab }, index) => (prefab === PREFAB.partyTable ? [index] : []));
    const rows = world.places.find((place) => place.handouts !== undefined)!.handouts!;
    const last = rows.length - 4;
    const food = (): string => [world.hasPartyFood(rows[0]!, rows[1]!), world.hasPartyFood(rows[last]!, rows[last + 1]!)].join();
    rig.run(2);
    expect(food(), "no party").toBe("false,false");
    week.mockReturnValue({ from: now, until: now + 200 * TICKS_PER_GAME_MINUTE });
    rig.run(2);
    expect(food(), "the tables stand").toBe("true,true");
    race().takeProp(tables[0]!);
    expect(food(), "the first is down").toBe("false,true");
    week.mockReturnValue(null);
    race().resetProps();
    rig.run(2);
    expect(food(), "taken away again").toBe("false,false");
    week.mockRestore();
  });

  it("when he is by the speaker, then he hears the block party's song while it is on and the speaker stands, and nothing of it else; from 40 m off he hears the radio of the car beside him first", () => {
    const world = rig.engine["openWorld"];
    const now = tickAt(world["seconds"]);
    const week = vi.spyOn(world["party"]!.calendar, "ofWeek").mockReturnValue(null);
    const radio = vi.spyOn(world["radios"], "hearBeside").mockReturnValue(null);
    const { x, z } = partySpeaker();
    const ray = world["ray"];
    const heard = (off: number): string | undefined => {
      Object.assign(ray, { eyeX: x - off, eyeY: 1.7, eyeZ: z });
      return world.worldSong(0, -1)?.name;
    };
    rig.run(2);
    expect(heard(2), "no party").toBeUndefined();
    week.mockReturnValue({ from: now, until: now + 200 * TICKS_PER_GAME_MINUTE });
    rig.run(2);
    expect(heard(2), "the party").toBe(PLACE_NAMES.party);
    rig.getOut();
    radio.mockReturnValue({ ...world.worldSong(0, -1)!, name: "a car's radio" });
    expect([heard(2), heard(40)].join(), "with a car's radio beside him, near and far").toBe(`${PLACE_NAMES.party},a car's radio`);
    radio.mockReturnValue(null);
    race().takeProp(race().props.findIndex(({ prefab }) => prefab === PREFAB.partySpeaker));
    expect(heard(2), "the speaker is down").toBeUndefined();
    week.mockReturnValue(null);
    race().resetProps();
    rig.run(2);
    radio.mockRestore();
    week.mockRestore();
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
