import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { PAD_BUTTON } from "../vehicle/gamepad.ts";
import { AI_EVERY_SLICE } from "../ai/constants.ts";
import { TRACK_ID } from "../world/constants.ts";
import { FRAME, OnFootRig } from "./engine-onfoot.test-util.ts";

/** The race's rules: one lap of the oval (no traffic on it) against one rival, no police. */
const RULES = { trackId: TRACK_ID.oval, laps: 1, aiCount: 1, police: false, aggression: 0.5, aiDifficulty: AI_EVERY_SLICE, spectate: false, noReset: false };
const GREEN_WITHIN_S = 20;
/** He stays out at least this long (s): past the 8 s a car nobody drives may stand still before the rules count it dead. */
const OUT_AT_LEAST_S = 9;
/** The most his held car creeps on its brakes while he is out (m). */
const HELD_CREEP_M = 1.5;
const FALL_WITHIN_S = 1.5;
/** What driving off from the grid must gain on the course (m of progress) in 3 s. */
const DRIVES_OFF_M = 5;

describe("given the real engine in a race on the oval, the player at the wheel on the grid beside a rival", () => {
  // One engine for the file: a second `CrashEngine` in the same process never resolves `ready`.
  let rig: OnFootRig;
  const race = () => rig.engine["race"];
  const session = () => race()["session"]!;
  const row = () => session().cars[race()["rowOf"][race().self]!]!;

  beforeAll(async () => {
    rig = await OnFootRig.boot();
    rig.engine["looping"] = false;
    rig.engine.toggleRace();
    rig.engine.raceCommand({ type: "program", options: RULES });
    rig.engine.raceCommand({ type: "start" });
    for (let t = 0; t < GREEN_WITHIN_S && race().phase !== "racing"; t += FRAME) rig.run(FRAME);
    expect(race().phase, "the lights went green").toBe("racing");
    expect(rig.engine["seat"].mode, "the player has the wheel").toBe("drive");
  });
  afterAll(() => rig.dispose());

  it("when he gets out at green, walks off, is run down by a rival, stands out for 9 s and gets back in, then his car was held, his row stayed racing, and he drives again", () => {
    const self = race().self;
    const own = rig.cars()[self]!;
    const rivalAt = rig.cars().findIndex((_, i) => i !== self && race()["entrants"][i]?.kind === "ai");
    const rival = rig.cars()[rivalAt]!;
    const placements = own.placements;
    const start = own.group.position.clone();
    rig.getOut();
    expect(rig.away(), "his car is the one he left").toBe(self);
    rig.walkTo(rig.beside(own, 2, 3), 1.5, 15);
    rig.runDownBy(rival, own);
    for (let t = 0; t < FALL_WITHIN_S && rig.walker().state === "stand"; t += FRAME) rig.run(FRAME);
    expect(rig.walker().state, "the rival knocked him down").not.toBe("stand");
    // The rival retires where it stands, as a racer out of it brakes to a halt, so it does not lap round to him again.
    session().cars[race()["rowOf"][rivalAt]!]!.status = "dnf";
    rig.getUp();
    const outFor = rig.engine["elapsedWall"];
    while (rig.engine["elapsedWall"] - outFor < OUT_AT_LEAST_S) rig.run(0.5);
    expect(row().status, "his row is racing: the rules see a car that is held, not an empty seat").toBe("racing");
    expect(own.driverOut, "nobody was thrown out").toBe(null);
    expect(own.placements, "the rules did not put his car back on the road").toBe(placements);
    expect(own.group.position.distanceTo(start), `his car stood on its brakes: ${own.group.position.distanceTo(start).toFixed(2)} m`).toBeLessThan(HELD_CREEP_M);
    expect(race().hud().you?.driverOut, "the HUD does not show DRIVER OUT").toBe(false);
    rig.press("Escape");
    expect(race().menuOpen, "Escape on foot is the race's pause, which the walker does not swallow").toBe(true);
    rig.engine.raceCommand({ type: "resume" });
    expect(race().menuOpen, "and Resume puts him back on foot").toBe(false);
    expect(rig.phase(), "still on foot").toBe("onFoot");
    // A walker who brushes a car stays on his feet, so he walks round the rival halted beside his door rather than through it.
    rig.walkTo(rig.beside(own, 5, 8), 1, 45);
    rig.walkTo(rig.beside(own, 5, -3), 1, 20);
    rig.getIn();
    const progress = row().progress;
    rig.hold("KeyW", 3);
    expect(row().progress - progress, `he drove on: ${(row().progress - progress).toFixed(1)} m of the course`).toBeGreaterThan(DRIVES_OFF_M);
    expect(row().status, "and he is still racing").toBe("racing");
  });

  // mutation: sed -i 's/ \&\& !this.host.afoot(id) \&\& !this.spectating/ \&\& !this.spectating/' src/game/engine/engine-race-hud.ts
  it("when he gets out in the race, where R does nothing, then the HUD offers no reset and no hold until he is back at the wheel", () => {
    const offered = () => {
      const view = race().hud().view!;
      return [view.canReset, view.canHold];
    };
    // Nobody gets out of a car that still rolls, as the row above left it.
    const spot = rig.cars()[race().self]!.group.position;
    rig.place(race().self, spot.x, spot.z);
    rig.run(0.5);
    expect(offered(), "control: at the wheel").toEqual([true, true]);
    rig.getOut();
    rig.run(0.5);
    expect(offered(), "on foot").toEqual([false, false]);
    rig.getIn();
    expect(offered(), "at the wheel again").toEqual([true, true]);
  });

  // Last: it advances the race and gets out and in, which moves the rival's run-down in the row above.
  it("when he is out in the race and the pad's View is pressed, then the on-foot view cycles and the race runs on, B changes nothing, and Start or a finger on the touch strip's Pause pauses", () => {
    const spot = rig.cars()[race().self]!.group.position;
    rig.place(race().self, spot.x, spot.z);
    rig.run(0.5);
    rig.getOut();
    rig.run(0.5);
    const view = rig.engine["onFoot"].footView;
    rig.engine.touch.tapped |= 1 << PAD_BUTTON.back;
    rig.run(0.5);
    expect(rig.engine["onFoot"].footView, "View cycled it").not.toBe(view);
    expect(race().menuOpen, "and did not pause").toBe(false);
    const after = rig.engine["onFoot"].footView;
    rig.engine.touch.tapped |= 1 << PAD_BUTTON.east;
    rig.run(0.5);
    expect(rig.engine["onFoot"].footView, "after B").toBe(after);
    rig.engine.touch.tapped |= 1 << PAD_BUTTON.start;
    rig.run(0.5);
    expect(race().menuOpen, "Start paused the race").toBe(true);
    rig.engine.raceCommand({ type: "resume" });
    rig.run(0.5);
    rig.engine.touch.held = 1 << PAD_BUTTON.back;
    rig.run(0.5);
    rig.engine.touch.held = 0;
    expect(race().menuOpen, "the touch strip's Pause paused it").toBe(true);
    expect(rig.engine["onFoot"].footView, "and did not cycle the view").toBe(after);
    rig.engine.raceCommand({ type: "resume" });
    rig.getIn();
  });
});
