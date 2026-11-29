import * as THREE from "three";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { STEP_BANKS } from "../present/step-synth.ts";
import { FRAME, OnFootRig } from "./engine-onfoot.test-util.ts";

/** The fleet's far cars wait this far out on the disc (m), out of the walker's way. */
const PARKED_AT = 30;
/** How near his torso (m) a step he made is heard from. */
const AT_HIS_FEET_M = 3;
/** He stands this long (s) with nothing heard, then walks this long and takes at least this many steps. */
const STANDS_S = 2;
const WALKS_S = 3;
const WALK_STEPS_MIN = 3;

describe("given the real engine in the fleet, its player on foot with audio on", () => {
  // One engine for the file: a second `CrashEngine` in the same process never resolves `ready`.
  let rig: OnFootRig;

  beforeAll(async () => {
    rig = await OnFootRig.boot();
    rig.engine["looping"] = false;
    rig.run(FRAME);
  });
  beforeEach(() => {
    rig.engine.pace.reset();
    rig.normalTime();
    rig.engine["onFoot"].reset();
    rig.engine["ragdolls"].reset();
    rig.place(0, 0, 0);
    for (let i = 1; i < rig.cars().length; i++) rig.place(i, PARKED_AT * (i % 2 === 0 ? 1 : -1), -PARKED_AT + 4 * i);
    rig.sit(0);
    rig.run(0.2);
  });
  afterAll(() => rig.dispose());

  it("when he stands and then walks, then the audio hears no step while he stands and a step at his feet on asphalt for each foot that lands while he walks", () => {
    const heard = vi.spyOn(rig.engine["audio"], "footstep");
    rig.getOut();
    rig.engine.audioOn = true;
    try {
      rig.run(STANDS_S);
      expect(heard, "steps heard standing").not.toHaveBeenCalled();
      const from = new THREE.Vector3();
      const to = new THREE.Vector3();
      rig.engine["ragdolls"].walkerTorso(from);
      rig.hold("KeyW", WALKS_S);
      expect(rig.engine["ragdolls"].walkerTorso(to), "he still stands up").toBe(true);
      expect(heard.mock.calls.length, "steps heard walking").toBeGreaterThanOrEqual(WALK_STEPS_MIN);
      const walked = Math.hypot(to.x - from.x, to.z - from.z);
      expect(walked, "he walked off").toBeGreaterThan(AT_HIS_FEET_M);
      for (const [bank, speed, x, , z] of heard.mock.calls) {
        expect(STEP_BANKS[bank], "the fleet's disc is asphalt").toBe("asphalt");
        expect(speed, "at his walking speed").toBeGreaterThan(0);
        expect(Math.hypot(x - from.x, z - from.z), "a step is on the way he walked").toBeLessThan(walked + 1);
      }
    } finally {
      rig.engine.audioOn = false;
      heard.mockRestore();
    }
  });

  it("when audio is off and he walks, then no step reaches the audio", () => {
    const heard = vi.spyOn(rig.engine["audio"], "footstep");
    rig.getOut();
    rig.hold("KeyW", WALKS_S);
    expect(heard).not.toHaveBeenCalled();
    heard.mockRestore();
  });
});
