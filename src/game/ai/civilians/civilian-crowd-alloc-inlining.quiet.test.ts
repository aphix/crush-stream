import "../../kernel/little-inlining.test-util.ts";
import { beforeAll, describe, expect, it } from "vitest";
import { allocatedBytes, untilQuiet } from "../../kernel/alloc-sample.test-util.ts";
import { buildOpenWorldMap } from "../../world/openworld/openworld-map.ts";
import { layOutLots } from "../../world/openworld/openworld-lots.ts";
import { lateEvening, whoIsInRooms } from "./civilian-crowd-evening.test-util.ts";
import { newCrowd } from "./civilian-crowd.test-util.ts";
import type { CivilianCrowd } from "./civilian-crowd.ts";
import { ActivityReading, readActivityAtClock } from "./society-activity.ts";

const RESIDENTS = 300;
/** A decision tick is half a second: a read's frames all fall in one, so no frame advances the brain (that allocates, twice a second). */
const FRAME_SECONDS = 1 / 64;
const FRAMES_PER_TICK = 31;
const MEASURED_FRAMES = 300;
const WARM_SECONDS = 60;
/** The sampling profiler's own cost and the frame's one boxed time are 4-5 KB of a read, and one number boxed a frame is as much again: twice the bound of the crowd's other rows, for the one dog or cat at a turn. One boxed for each walker or guest reads far above it. */
const BOUND_KB = 16;

describe("given 300 civilians of the city's map late in the evening, where V8 inlines next to nothing", () => {
  const reading = new ActivityReading();
  let crowd: CivilianCrowd;
  let at = 0;

  beforeAll(() => {
    crowd = newCrowd(buildOpenWorldMap(layOutLots()), RESIDENTS);
    at = lateEvening(crowd, WARM_SECONDS);
  });

  /** KB that 300 frames of `frame`, all within the tick, allocate once the code is hot. */
  function readKb(frame: (seconds: number) => void): number {
    return untilQuiet(() => allocatedBytes(() => {
      for (let at300 = 0; at300 < MEASURED_FRAMES; at300++) frame(at + (at300 % FRAMES_PER_TICK) * FRAME_SECONDS);
    }) / 1024, BOUND_KB);
  }

  it("when everyone in a room is read every frame for 300 frames, then no number handed from call to call is boxed", () => {
    const inRooms = whoIsInRooms(crowd, at);
    expect(inRooms.length, "civilians in rooms").toBeGreaterThan(20);
    expect(readKb((seconds) => {
      reading.clock = seconds;
      for (let index = 0; index < inRooms.length; index++) readActivityAtClock(crowd.state, inRooms[index]!, reading);
    }), "KB over the run").toBeLessThanOrEqual(BOUND_KB);
  });

  it("when the whole crowd is stepped every frame for 300 frames within a tick, then no number handed from call to call is boxed", () => {
    expect(readKb((seconds) => crowd.step(seconds, [], true)), "KB over the run").toBeLessThanOrEqual(BOUND_KB);
    expect(crowd.poses.speed.filter((speed, resident) => crowd.poses.shown[resident] === 1 && speed !== 0).length, "civilians walking the streets").toBeGreaterThan(20);
  });
});
