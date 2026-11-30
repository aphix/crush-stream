import { describe, expect, it } from "vitest";
import { FINE_HZ, QUIET_HZ } from "../kernel/constants.ts";
import { POOF_LOG } from "../present/engine-fx.ts";
import { BODY_HIT_FLOATS, BODY_HIT_LOG } from "../present/ragdoll-step.ts";
import { AudioEffects, type EffectSink } from "./engine-audio-effects.ts";
import { makeCar, makeWheels } from "./engine-audio-effects.test-util.ts";

// Its own file: frames that step and frames that do not teach the effects' code mixed numbers, which would disturb the allocation row's sampling in the main file.
describe("given the springs drawn at 240 Hz with the sim stepping its coarse slice", () => {
  // mutation: sed -i 's/_wheelDt\[0\] = this.moved\[0\]! >= 0 ? this.moved\[0\]! : simDt;/_wheelDt[0] = simDt;/' src/game/engine/engine-audio-effects.ts
  it("when a spring rolls through a banked lap's compression at race speed for 4 s, moving only on the frames a slice runs (every third), then nothing squeaks, rattles or knocks: the spring is read over the slices stepped, not 0 and then 3x", () => {
    const played: number[] = [];
    const sink: EffectSink = { effect: (e) => void played.push(e.kind), hit: () => {}, scrape: () => {} };
    const effects = new AudioEffects(sink);
    const cars = [makeCar(), makeCar()];
    const wheels = makeWheels();
    const sparks = { poofLog: new Float32Array(POOF_LOG * 4), poofs: 0 };
    const bodies = { bodyHitLog: new Float32Array(BODY_HIT_LOG * BODY_HIT_FLOATS), bodyHits: 0 };
    const wallDt = 1 / FINE_HZ;
    const slice = 1 / QUIET_HZ;
    const every = Math.round(FINE_HZ / QUIET_HZ);
    effects.frame(wallDt, 1, cars, wheels, sparks, bodies);
    cars[0]!.suspension.room = 0.5;
    cars[0]!.velocity.set(35, 0, 0);
    for (let f = 0; f < 4 * FINE_HZ; f++) {
      const stepped = f % every === every - 1;
      // A cornering spring at about 0.5 m/s: the banking's slow rise, moving only on the frames a slice runs.
      if (stepped) cars[0]!.suspension.offset[0] = -(0.1 * (1 - Math.cos((2 * Math.PI * (f + 1) * wallDt) / 1.25)));
      effects.moved[0] = stepped ? slice : 0;
      effects.frame(wallDt, 1, cars, wheels, sparks, bodies);
    }
    expect(played).toHaveLength(0);
  });
});
