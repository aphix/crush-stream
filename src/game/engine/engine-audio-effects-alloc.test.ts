import { describe, expect, it } from "vitest";
import { allocatedBytes, untilQuiet } from "../kernel/alloc-sample.test-util.ts";
import { FRAME_HZ } from "../kernel/constants.ts";
import { POOF_LOG } from "../present/engine-fx.ts";
import { BODY_HIT_FLOATS, BODY_HIT_LOG } from "../present/ragdoll-step.ts";
import { AudioEffects, type EffectSink } from "./engine-audio-effects.ts";
import { makeCar, makeWheels } from "./engine-audio-effects.test-util.ts";

const FRAME = 1 / FRAME_HZ;

// Its own file: the reading depends on what the optimizer has seen at the sink's call sites, and the other rows give those sinks other shapes.
describe("given the feed running every frame", () => {
  it("when states change and every effect fires, then a frame allocates nothing", () => {
    const sink: EffectSink = { effect: () => {}, hit: () => {}, scrape: () => {} };
    const effects = new AudioEffects(sink);
    const cars = [makeCar()];
    const wheels = makeWheels();
    wheels.scrape[1] = 1;
    wheels.vx[1] = 4;
    const sparks = { poofLog: new Float32Array(POOF_LOG * 4), poofs: 0 };
    const bodies = { bodyHitLog: new Float32Array(BODY_HIT_LOG * BODY_HIT_FLOATS), bodyHits: 0 };
    const car = cars[0]!;
    car.partList[0]!.swing = { omega: 2, latched: false, load: 0 };
    car.partList[1]!.held = true;
    car.velocity.set(10, 0, 0);
    const run = (call: number): void => {
      sparks.poofLog.set([1, 1, 1, 20]);
      sparks.poofs = 1;
      bodies.bodyHitLog.set([1, 0, 1, 9, 0]);
      bodies.bodyHits = 1;
      car.deform.crushAmount = (call % 40) * 0.01;
      car.scratches.version = call;
      car.scratches.count = 1 + (call % 5);
      car.suspension.offset[call % 4] = (call % 2 === 0 ? -1 : 1) * 0.04;
      car.partList[0]!.swing!.load = call;
      car.partList[2]!.detached = call % 50 < 25;
      car.partList[2]!.shape.airborne = call % 2 === 0;
      effects.frame(FRAME, 1, cars, wheels, sparks, bodies);
    };
    let next = 0;
    const bytes = untilQuiet(() => {
      const from = next;
      next += 4000;
      return allocatedBytes(() => {
        for (let call = from; call < next; call++) run(call);
      }, { fn: "frame", file: "engine-audio-effects.ts" }) / 4000;
    }, 16);
    expect(bytes, "bytes a frame").toBeLessThanOrEqual(16);
  });
});
