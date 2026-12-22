import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { setGround } from "./ground.ts";
import { makeWorld, type World } from "./race-world.test-util.ts";

describe("given a race that has just started, before its first step", () => {
  it("when the course's sight lines and the recorder's frames are looked for, then the load has made them all: the first step makes none", () => {
    const w = makeWorld();
    try {
      w.race.enter();
      w.race.command({ type: "start" });
      const paths = vi.spyOn(w.race["track"]!, "paths");
      expect(w.race.courseSight(), "the course's sight").not.toBe(null);
      expect(paths.mock.calls.length, "reads of the course's roads to make it").toBe(0);
      paths.mockRestore();
      const { recorder } = w.race;
      expect(recorder["keys"].length, "keyframes").toBeGreaterThan(0);
      expect(recorder["pre"].cars.length, "snapshot frames for the field").toBeGreaterThanOrEqual(w.live().length);
    } finally {
      w.race.exit();
      setGround(null);
    }
  });
});

describe("given a run of Survival just entered, before its first step", () => {
  it("when a room's guest enters it, then no keyframe is made for his recorder; when the one who runs the cars does, then they are", () => {
    const keysOf = (guest: boolean): number => {
      const w = makeWorld();
      w.guest = guest;
      try {
        w.race.enter(true);
        return w.race.recorder["keys"].length;
      } finally {
        w.race.exit();
        setGround(null);
      }
    };
    expect(keysOf(true), "a guest's keyframes").toBe(0);
    expect(keysOf(false), "control: the host's").toBeGreaterThan(0);
  });
});

/** A race start, a retry and the next race are scene resets like a sandbox one: the last run's debris, dummies and fx go first. */
describe("given an entered race, where starting, retrying or moving to the next race resets the scene like a sandbox reset (the last run's debris, dummies and fx go first)", () => {
  let w: World;
  beforeAll(() => {
    w = makeWorld();
    w.race.enter();
  });
  afterAll(() => {
    w.race.exit();
    setGround(null);
  });

  it("when start, retry and campaign are each commanded, then each asks the engine to clear the scene once", () => {
    for (const cmd of [{ type: "start" }, { type: "retry" }, { type: "campaign" }] as const) {
      const before = w.clears;
      w.race.command(cmd);
      expect(w.clears - before, `${cmd.type}: one clear`).toBe(1);
    }
  });

  it("when the grid is re-parked in setup by a field-size change, then it counts as no run and the scene is not cleared", () => {
    w.race.command({ type: "quit" });
    const before = w.clears;
    w.race.command({ type: "options", options: { aiCount: 3 } });
    expect(w.clears).toBe(before);
  });
});
