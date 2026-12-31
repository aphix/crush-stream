import "../../kernel/little-inlining.test-util.ts";
import { beforeAll, describe, expect, it } from "vitest";
import { allocatedBytes, untilQuiet } from "../../kernel/alloc-sample.test-util.ts";
import { buildOpenWorldMap } from "../../world/openworld/openworld-map.ts";
import { layOutLots } from "../../world/openworld/openworld-lots.ts";
import { lateEvening, takeToHour, whoIsInRooms } from "./civilian-crowd-evening.test-util.ts";
import { newCrowd } from "./civilian-crowd.test-util.ts";
import type { CivilianCrowd } from "./civilian-crowd.ts";
import { ActivityReading, readActivityAtClock } from "./society-activity.ts";

const RESIDENTS = 300;
/** A decision tick is half a second: a read's frames all fall in one, so no frame advances the brain (that allocates, twice a second). */
const FRAME_SECONDS = 1 / 64;
const FRAMES_PER_TICK = 31;
const MEASURED_FRAMES = 300;
const WARM_SECONDS = 60;
/** Read one after the other: the evening out, everybody in bed, the way to work, children at play and dogs in the park. */
const HOURS = [23, 3, 8, 16] as const;
/** The frame's own boxed times and the profiler's cost are 5-15 KB of a read. One number boxed a frame for each walker, guest or sleeper is 100 KB and more. */
const BOUND_KB = 32;

describe("given 300 civilians of the city's map, where V8 inlines next to nothing", () => {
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
      for (let count = 0; count < MEASURED_FRAMES; count++) frame(at + (count % FRAMES_PER_TICK) * FRAME_SECONDS);
    }) / 1024, BOUND_KB);
  }

  it("when everyone in a room late in the evening is read every frame for 300 frames, then no number handed from call to call is boxed", () => {
    const inRooms = whoIsInRooms(crowd, at);
    expect(inRooms.length, "civilians in rooms").toBeGreaterThan(20);
    expect(readKb((seconds) => {
      reading.clock = seconds;
      for (let index = 0; index < inRooms.length; index++) readActivityAtClock(crowd.state, inRooms[index]!, reading);
    }), "KB over the run").toBeLessThanOrEqual(BOUND_KB);
  });

  for (const hour of HOURS) {
    it(`when the whole crowd is stepped every frame for 300 frames within a tick at ${hour}:00, then no number handed from call to call is boxed`, () => {
      if (hour !== HOURS[0]) at = takeToHour(crowd, at, hour, WARM_SECONDS / 2);
      expect(readKb((seconds) => crowd.step(seconds, [], true)), "KB over the run").toBeLessThanOrEqual(BOUND_KB);
    });
  }
});
