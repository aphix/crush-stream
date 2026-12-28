import { setFlagsFromString } from "node:v8";
import { beforeAll, describe, expect, it } from "vitest";
import { allocatedBytes, untilQuiet } from "../../kernel/alloc-sample.test-util.ts";
import type { DeformableCar } from "../../vehicle/car.ts";
import { layOutLots } from "../../world/openworld/openworld-lots.ts";
import { buildOpenWorldMap } from "../../world/openworld/openworld-map.ts";
import { gameHourAtMinute, gameMinuteAt, secondsOfGameMinutes } from "./civilian-clock.ts";
import { MINUTES_PER_GAME_DAY, MINUTES_PER_GAME_HOUR, NEED, RESIDENT_INT, RESIDENT_INT_STRIDE } from "./civilian-constants.ts";
import type { CivilianCrowd } from "./civilian-crowd.ts";
import { newCrowd } from "./civilian-crowd.test-util.ts";

// Which small calls V8 inlines turns on when its background compiles land, so a loaded machine boxes the doubles an idle one does not: here it inlines none.
setFlagsFromString("--max-inlined-bytecode-size-cumulative=0");

const RESIDENTS = 300;
/** A read's frames all fall in one decision tick (half a second), so none advances the brain. */
const FRAME_SECONDS = 1 / 64;
const FRAMES_PER_TICK = 31;
const FRAMES = 300;
const CITY_EVENING_HOUR = 23;
const CITY_WARM_SECONDS = 200;
const WARM_STEP = 1 / 16;
/** A number boxed for each of the hundred people asked about a frame is 1600 B of it. */
const BOUND_B_PER_FRAME = 40;

describe("given 300 civilians late in the evening, some asleep and some walking home, on a machine where V8 inlines no call", () => {
  const noCars: DeformableCar[] = [];
  let crowd: CivilianCrowd;
  let at = 0;

  beforeAll(() => {
    crowd = newCrowd(buildOpenWorldMap(layOutLots()), RESIDENTS);
    crowd.step(FRAME_SECONDS, noCars, true);
    const now = gameHourAtMinute(gameMinuteAt(FRAME_SECONDS), crowd.state.startHour) * MINUTES_PER_GAME_HOUR;
    at = Math.floor(secondsOfGameMinutes((CITY_EVENING_HOUR * MINUTES_PER_GAME_HOUR - now + MINUTES_PER_GAME_DAY) % MINUTES_PER_GAME_DAY) * 2) / 2;
    crowd.skipThrough(at);
    for (let frame = 0; frame < CITY_WARM_SECONDS / WARM_STEP; frame++) crowd.step((at += WARM_STEP), noCars, true);
    at = Math.floor(at * 2) / 2;
  });

  for (const { asks, fn, file, asked } of [
    { asks: "who is asleep", fn: "isAsleep", file: "society-awake.ts", asked: (row: number) => crowd.state.ints[row * RESIDENT_INT_STRIDE + RESIDENT_INT.legPurpose] === NEED.rest },
    { asks: "who reels or does something silly on her way", fn: "readWalkingAct", file: "society-act-reader.ts", asked: (row: number) => crowd.poses.shown[row] === 1 && crowd.poses.speed[row] !== 0 },
  ]) {
    it(`when 300 frames within a tick ask ${asks}, then the asking boxes no number`, () => {
      const perFrame = untilQuiet(() => {
        at += 0.5;
        crowd.step(at, noCars, true);
        return (
          allocatedBytes(
            () => {
              for (let frame = 0; frame < FRAMES; frame++) crowd.step(at + (frame % FRAMES_PER_TICK) * FRAME_SECONDS, noCars, true);
            },
            { fn, file },
          ) / FRAMES
        );
      }, BOUND_B_PER_FRAME);
      const people = Array.from({ length: crowd.poses.count }, (_, row) => row).filter(asked);
      expect(people.length, "control: people it is asked of").toBeGreaterThan(20);
      expect(perFrame, "B a frame").toBeLessThanOrEqual(BOUND_B_PER_FRAME);
    });
  }
});
