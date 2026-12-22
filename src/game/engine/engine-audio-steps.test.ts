import { afterEach, describe, expect, it, vi } from "vitest";
import { STEP_BANKS, STEP_HEARD_M } from "../present/step-synth.ts";
import { SURFACE_IDS } from "../world/catalog.ts";
import { activeGround } from "../world/ground.ts";
import { FootstepFeed, type StepSink } from "./engine-audio-steps.ts";
import { allocatedBytes, untilQuiet } from "../kernel/alloc-sample.test-util.ts";

/** Frames driven for an allocation reading, and what one frame may allocate (B): a boxed double or so. */
const CALLS = 2000;
const FRAME_BOUND_B = 16;

type Heard = { bank: number; speed: number; x: number; y: number; z: number };

/** A walker as the feed reads one: heel points for the two feet and a touchdown count each, moved by `land`. */
class FakeWalker {
  active = true;
  readonly touchdowns = new Uint32Array(2);
  readonly plant = Float64Array.of(10, 0.04, 5, 10.3, 0.04, 5.2);
  onRoomFloor = false;
  readonly gait = { touchdowns: this.touchdowns, plant: this.plant };
  readonly loco = { speed: 1.4 };
  readonly floor = { indoors: () => this.onRoomFloor };

  land(foot: number): void {
    this.touchdowns[foot]!++;
  }
}

/** A feed over `walkers` with the eye at the origin, and what it played. */
function feedOf(walkers: FakeWalker[]): { frame: (eyeX?: number) => void; heard: Heard[]; feed: FootstepFeed } {
  const feed = new FootstepFeed(4);
  const heard: Heard[] = [];
  const sink: StepSink = { footstep: (bank, speed, x, y, z) => void heard.push({ bank, speed, x, y, z }) };
  const eye = new Float64Array(16);
  return {
    feed,
    heard,
    frame: (eyeX = 0) => {
      eye[12] = eyeX;
      feed.frame(walkers, sink, eye);
    },
  };
}

afterEach(() => vi.restoreAllMocks());

describe("given a walker whose gait touches its feet down", () => {
  it("when a foot's touchdown count moves, then one footstep is heard at that foot's heel at the walker's speed, and none is heard in the frames between", () => {
    const walker = new FakeWalker();
    const { frame, heard } = feedOf([walker]);
    frame();
    for (let at = 0; at < 120; at++) frame();
    expect(heard, "nothing before a touchdown").toHaveLength(0);
    walker.land(1);
    frame();
    for (let at = 0; at < 120; at++) frame();
    expect(heard, "one step for one touchdown").toHaveLength(1);
    expect([heard[0]!.x, heard[0]!.y, heard[0]!.z, heard[0]!.speed].join(" "), "at the second foot's heel, at his speed").toBe("10.3 0.04 5.2 1.4");
    walker.land(0);
    walker.loco.speed = 3.5;
    frame();
    expect([heard[1]!.x, heard[1]!.speed].join(" "), "the first foot's, at the speed then").toBe("10 3.5");
  });

  it("when the first frame sees a walker, a walker stands up, or audio was off meanwhile, then the touchdowns before it are not played", () => {
    const walker = new FakeWalker();
    walker.land(0);
    const { feed, frame, heard } = feedOf([walker]);
    frame();
    expect(heard, "first sight").toHaveLength(0);
    walker.active = false;
    frame();
    walker.land(0);
    walker.active = true;
    frame();
    expect(heard, "stood up with a count that moved").toHaveLength(0);
    feed.clear();
    walker.land(1);
    frame();
    expect(heard, "the first frame after audio was off").toHaveLength(0);
    walker.land(1);
    frame();
    expect(heard, "the next touchdown").toHaveLength(1);
  });

  it("when the foot lands beyond hearing of the eye, then no footstep is heard; when the eye is near, one is", () => {
    const walker = new FakeWalker();
    const { frame, heard } = feedOf([walker]);
    frame();
    walker.land(0);
    frame(10 + STEP_HEARD_M + 1);
    expect(heard, "far").toHaveLength(0);
    walker.land(0);
    frame(10);
    expect(heard, "near").toHaveLength(1);
  });
});

describe("given the surface under a landing foot", () => {
  it("when the ground under it is each of the ground's surfaces, then the step is on that surface's bank", () => {
    const walker = new FakeWalker();
    const { frame, heard } = feedOf([walker]);
    frame();
    const wanted = ["asphalt", "concrete", "stone", "dirt", "gravel", "dirt", "sand", "dirt"];
    for (let surface = 0; surface < SURFACE_IDS.length; surface++) {
      vi.spyOn(activeGround(), "surfaceIndex").mockReturnValue(surface);
      walker.land(0);
      frame();
      expect(STEP_BANKS[heard[surface]!.bank], SURFACE_IDS[surface]).toBe(wanted[surface]);
    }
  });

  it("when the foot is on a room's floor, then the step is on carpet whatever the ground under the building is", () => {
    const walker = new FakeWalker();
    walker.onRoomFloor = true;
    const { frame, heard } = feedOf([walker]);
    frame();
    walker.land(0);
    frame();
    expect(STEP_BANKS[heard[0]!.bank]).toBe("carpet");
  });
});

describe("given the feed over a walking crowd", () => {
  it("when a frame is read with feet touching down, then it allocates within the frame bound", () => {
    const walkers = [new FakeWalker(), new FakeWalker()];
    const feed = new FootstepFeed(4);
    let steps = 0;
    const counting: StepSink = { footstep: () => void steps++ };
    const eye = new Float64Array(16);
    let next = 0;
    const bytes = untilQuiet(() => {
      const from = next;
      next += CALLS;
      return allocatedBytes(() => {
        for (let call = from; call < next; call++) {
          if (call % 8 === 0) walkers[call % 2]!.land(call % 3 === 0 ? 0 : 1);
          feed.frame(walkers, counting, eye);
        }
      }) / CALLS;
    }, FRAME_BOUND_B);
    // The whole run counts: V8 inlines `frame` into it, and the profiler, which sees no frame of an inlined function, would read 0 whatever it allocates.
    expect(steps, "footsteps heard").toBeGreaterThan(0);
    expect(bytes, "bytes a frame").toBeLessThanOrEqual(FRAME_BOUND_B);
  });
});
