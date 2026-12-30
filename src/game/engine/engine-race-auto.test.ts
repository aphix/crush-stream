import { afterAll, beforeAll, describe, expect, it } from "vitest";
import * as THREE from "three";
import "../kernel/rapier-node.test-util.ts";
import { AI_EVERY_SLICE } from "../ai/constants.ts";
import { TRACK_ID } from "../world/constants.ts";
import { setGround } from "../world/ground.ts";
import type { CrashEngine } from "./engine.ts";
import { bootEngine, runSeconds, stubBrowser } from "./engine-headless.test-util.ts";

const SPECTATE = { trackId: TRACK_ID.oval, laps: 3, aiCount: 7, police: false, aggression: 0.5, aiDifficulty: AI_EVERY_SLICE, spectate: true, noReset: false };
/** Past the lights: the field is racing. */
const UNDER_WAY_S = 6;
const IN_TROUBLE = [
  // mutation: sed -i 's/car.deform.wheelsOn < 4 ||/false ||/' src/game/engine/engine-race.ts
  { it: "when a car drives on at 10 m/s short of a wheel, then Auto reads it as in trouble", speed: 10, tilt: 0, isWheelOff: true, expected: true },
  // mutation: sed -i 's/ || 1 - 2 \* (x \* x + z \* z) < LIMP.up//' src/game/engine/engine-race.ts
  { it: "when a car rides a wall at 10 m/s, tilted by 45 degrees, then Auto reads it as in trouble", speed: 10, tilt: Math.PI / 4, isWheelOff: false, expected: true },
  { it: "when a car leans by 25 degrees as on a banked bend, then Auto does not", speed: 10, tilt: (25 * Math.PI) / 180, isWheelOff: false, expected: false },
  { it: "when a car lies on its side, then Auto does not", speed: 0, tilt: Math.PI / 2, isWheelOff: false, expected: false },
] as const;

describe("given a spectator race on Auto on the real engine", () => {
  let engine: CrashEngine;

  beforeAll(async () => {
    stubBrowser();
    engine = await bootEngine({ pacer: true });
    engine.toggleRace();
    engine.raceCommand({ type: "program", options: SPECTATE });
    engine.raceCommand({ type: "start" });
    runSeconds(engine, UNDER_WAY_S);
  });
  afterAll(() => {
    engine.dispose();
    setGround(null);
  });

  for (const testCase of IN_TROUBLE) {
    it(testCase.it, () => {
      const race = engine["race"];
      const id = race.racers.at(-1)!.id;
      const car = engine["live"]()[id]!;
      const hub = car.deform["at"].hubFL;
      const { popped } = hub;
      hub.popped = testCase.isWheelOff;
      car.velocity.set(testCase.speed, 0, 0);
      car.group.quaternion.setFromAxisAngle(new THREE.Vector3(0, 0, 1), testCase.tilt);
      race.autoStep(-1, true);
      hub.popped = popped;
      expect(race["autoCands"][id]!.limp, "drives on in trouble").toBe(testCase.expected);
    });
  }
});
