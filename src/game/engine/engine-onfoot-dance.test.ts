import * as THREE from "three";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { ACTIVITY } from "../ai/civilians/civilian-activity.ts";
import { hypot2 } from "../kernel/physics-core.js";
import { DOING } from "../net/body-codec.ts";
import { driverLook } from "../present/driver-look.ts";
import { PAD_BUTTON } from "../vehicle/gamepad.ts";
import { FRAME, holdPad, OnFootRig } from "./engine-onfoot.test-util.ts";

/** The music's beat (s), and the longest (s) he may take to break his dance off. */
const BEAT_S = 0.5;
const STOPS_IN_S = 0.6;
const CLUB_FLOOR = -4;

// One engine for the file: a second `CrashEngine` in the same process never resolves `ready`.
let rig: OnFootRig;
const interact = () => rig.engine["onFoot"].interact;
const city = () => rig.engine["openWorld"].city!;

/** He stands on The Pit's dance floor. */
function standInPit(): void {
  const pit = city().state.map.places.find((place) => place.interior === "club")!;
  rig.standAt(pit.x, pit.z, 0.4, CLUB_FLOOR + 0.5);
  rig.run(0.5);
  rig.engine["ragdolls"].stopWalker();
  rig.engine["ragdolls"].startWalker(new THREE.Vector3(pit.x, CLUB_FLOOR, pit.z), 0.4, { cop: false, look: driverLook(1, 0) });
  rig.run(1);
}

beforeAll(async () => {
  rig = await OnFootRig.boot("#scene=openworld&seed=beef");
  rig.run(0.5);
});
beforeEach(() => {
  rig.freshAtWheel();
  standInPit();
});
afterAll(() => rig.dispose());

describe("given the player on The Pit's dance floor", () => {
  it("when he presses the dance control, on the keyboard or the pad, then he dances where he stands, his feet on that floor, on the beat the city's people dance on", () => {
    for (const press of [() => rig.press("KeyB"), () => (holdPad(PAD_BUTTON.r3), rig.run(FRAME), holdPad(null))]) {
      standInPit();
      const { x, z } = rig.torso();
      press();
      rig.run(1.3);
      const figure = interact().figure()!;
      expect(figure.activity).toBe(ACTIVITY.dance);
      expect(interact().does(), "what the others are told").toBe(DOING.dance);
      expect(figure.feetY, "his feet (m)").toBeCloseTo(CLUB_FLOOR, 2);
      expect(hypot2(figure.x - x, figure.z - z), "from where he stood (m)").toBeLessThan(0.05);
      const off = Math.abs((city().crowdSeconds - figure.clock) % BEAT_S);
      expect(Math.min(off, BEAT_S - off), "off the beat (s)").toBeLessThan(2.5 * FRAME);
      rig.press("KeyB");
      rig.run(STOPS_IN_S);
      expect(interact().figure(), "pressed again, he stops").toBeNull();
    }
  });

  it("when he wants to walk, jumps or is knocked over as he dances, then the dance is over and his own body goes on", () => {
    for (const ends of ["KeyW", "Space", "blow"]) {
      standInPit();
      rig.press("KeyB");
      rig.run(1);
      expect(interact().does(), `control: he dances before ${ends}`).toBe(DOING.dance);
      const from = rig.torso().clone();
      if (ends === "KeyW") rig.engine["keys"].add("KeyW");
      else if (ends === "Space") rig.press("Space");
      else rig.walker().struck();
      rig.run(STOPS_IN_S);
      expect(interact().figure(), `after ${ends}`).toBeNull();
      expect(interact().does(), `what the others are told after ${ends}`).toBe(DOING.none);
      if (ends !== "KeyW") continue;
      rig.run(1);
      rig.engine["keys"].clear();
      expect(hypot2(rig.torso().x - from.x, rig.torso().z - from.z), "he walks (m)").toBeGreaterThan(0.8);
    }
  });

  it("when he presses it as he walks, then he walks on", () => {
    rig.engine["keys"].add("KeyW");
    rig.run(0.3);
    interact().dance();
    rig.run(0.2);
    rig.engine["keys"].clear();
    expect(interact().figure()).toBeNull();
  });
});
