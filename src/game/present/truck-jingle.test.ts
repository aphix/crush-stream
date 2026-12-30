import { describe, expect, it } from "vitest";
import { allocatedBytes, untilQuiet } from "../kernel/alloc-sample.test-util.ts";
import { FRAME_HZ } from "../kernel/constants.ts";
import { runJob } from "./ambient-jobs.ts";
import { SHOT_RATE } from "./ambient-shots.ts";
import type { renderOffThread } from "./audio-render-remote.ts";
import { FakeContext, FakeNode } from "./hit-sound.test-util.ts";
import { JINGLE_SECONDS, renderJingle } from "./jingle-synth.ts";
import { TruckJingle } from "./truck-jingle.ts";

const FRAME = 1 / FRAME_HZ;
const FRAMES = 2000;
/** What a frame of a playing jingle may allocate (B): the boxed numbers it sends to the audio's parameters. */
const FRAME_BOUND_B = 160;

/** A truck driving by at `x` m from the listener, who is at the origin. */
const truckAt = (x: number, speed = 7) => ({ group: { position: { x, y: 2, z: 0 } }, velocity: { x: speed, z: 0 } });

function heard(record = true) {
  const ctx = new FakeContext(record);
  const renders: string[] = [];
  const render: typeof renderOffThread = (jobs, onResult) => {
    for (const job of jobs) {
      renders.push(job.kind);
      onResult(job, runJob(job));
    }
    return { cancel: () => {} };
  };
  const jingle = new TruckJingle(ctx, new FakeNode(record), new Float64Array(16), render);
  const run = (seconds: number, car: Parameters<TruckJingle["frame"]>[1]): void => {
    for (let t = 0; t < seconds; t += FRAME) {
      ctx.currentTime += FRAME;
      jingle.frame(FRAME, car, 1);
    }
  };
  /** The level the voice is at now, and whether it plays. */
  const level = (): number => ctx.sources.at(-1)?.sentTo?.gain.at(ctx.currentTime) ?? 0;
  const plays = (): boolean => ctx.sources.some((source) => source.startAt >= 0 && source.stopAt === Infinity);
  return { ctx, renders, run, level, plays, jingle };
}

describe("given the ice cream truck's tune", () => {
  // mutation: sed -i 's/^      out\[(from + i) % out.length\]! += now;/      if (from + i < out.length) out[from + i]! += now;/' src/game/present/jingle-synth.ts
  it("when it is played round and round, then it does not click where it begins again, and the last note rings on into the first bar", () => {
    const tune = renderJingle();
    expect(tune.length).toBe(Math.round(JINGLE_SECONDS * SHOT_RATE));
    // From one sample to the next it goes no farther at the seam than while the last note rings.
    const step = (at: number): number => Math.abs(tune[at % tune.length]! - tune[at - 1]!);
    let ringing = 0;
    for (let i = tune.length - 400; i < tune.length; i++) ringing = Math.max(ringing, step(i));
    expect(step(tune.length), "the step from its last sample to its first").toBeLessThanOrEqual(ringing);
  });
});

describe("given the ice cream truck's jingle in the street", () => {
  // mutation: sed -i 's/(1 - distance \/ HEARD_M);/1;/' src/game/present/truck-jingle.ts
  // mutation: sed -i 's/^const HEARD_M = 150;/const HEARD_M = 1500;/' src/game/present/truck-jingle.ts
  it("when the truck comes nearer, then its jingle is silent and costs no voice 160 m off, faint at 120 m and louder with every step nearer, from where the truck is", () => {
    const { run, level, plays, ctx } = heard();
    run(3, truckAt(160));
    expect(plays(), "160 m off").toBe(false);
    const levels = [120, 80, 40, 10].map((x) => (run(3, truckAt(x)), level()));
    expect(levels[0], "faint").toBeLessThan(0.08);
    for (let at = 1; at < levels.length; at++) expect(levels[at]!, `step ${at}`).toBeGreaterThan(1.8 * levels[at - 1]!);
    expect(ctx.sources[0]!.sentTo!.sentTo!.sentTo!.positionX.value, "where it sounds").toBe(10);
    expect(ctx.sources.length, "voices ever started").toBe(1);
  });

  // mutation: sed -i 's/^const STOP_S = 9;/const STOP_S = 900;/' src/game/present/truck-jingle.ts
  it("when it stands at a stop, then the jingle plays on a few seconds and is quiet, and begins again as it drives off", () => {
    const { run, plays } = heard();
    run(3, truckAt(20));
    run(6, truckAt(20, 0));
    expect(plays(), "just come").toBe(true);
    run(12, truckAt(20, 0));
    expect(plays(), "selling").toBe(false);
    run(0.5, truckAt(20));
    expect(plays(), "off again").toBe(true);
  });

  // mutation: sed -i 's/^      if (this.source !== null) this.follow(dt, 0);/      void dt;/' src/game/present/truck-jingle.ts
  // mutation: sed -i 's/^    if (car === null) {/    if (car === null \&\& this.tune !== null) {/; s/= car.group.position;/= car!.group.position;/; s/hypot2(car.velocity.x, car.velocity.z)/hypot2(car!.velocity.x, car!.velocity.z)/' src/game/present/truck-jingle.ts
  it("when there is no truck, then no tune is rendered and nothing plays; when it goes in, then its voice is gone within two seconds", () => {
    const { run, plays, renders } = heard();
    run(5, null);
    expect(renders.join(), "before any truck").toBe("");
    run(3, truckAt(20));
    expect(renders.join(), "once it is out").toBe("jingle");
    expect(plays(), "control: it plays").toBe(true);
    run(2, null);
    expect(plays()).toBe(false);
  });

  it("when it plays on, then a frame allocates nothing but the numbers it sends", () => {
    const { jingle, run } = heard(false);
    run(1, truckAt(20));
    const car = truckAt(20);
    const bytes = untilQuiet(() => allocatedBytes(() => {
      for (let frame = 0; frame < FRAMES; frame++) {
        car.group.position.x = 20 + (frame % 90);
        jingle.frame(FRAME, car, 1);
      }
    }) / FRAMES, FRAME_BOUND_B);
    expect(bytes, "bytes a frame").toBeLessThan(FRAME_BOUND_B);
  });
});
