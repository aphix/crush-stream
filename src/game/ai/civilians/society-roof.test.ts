import { beforeAll, describe, expect, it } from "vitest";
import { hypot2 } from "../../kernel/physics-core.js";
import { layOutLots } from "../../world/openworld/openworld-lots.ts";
import { buildOpenWorldMap } from "../../world/openworld/openworld-map.ts";
import type { OpenWorldMap } from "../../world/openworld/walk-graph.ts";
import { ACTIVITY } from "./civilian-activity.ts";
import { PLACE_NAMES } from "./civilian-cast.ts";
import { hourOfDay } from "./civilian-clock.ts";
import { OFFSET_SPEED } from "./civilian-crowd-constants.ts";
import { DECISION_HZ, RESIDENT_INT, RESIDENT_INT_STRIDE, TICKS_PER_GAME_DAY } from "./civilian-constants.ts";
import { placeNow } from "./civilian-leg.ts";
import { runTicks } from "./civilian-run.test-util.ts";
import type { CityState } from "./civilian-state.ts";
import { hasStoop, homeFrontages } from "../../world/openworld/openworld-facade-solids.ts";
import { Stoops } from "../../world/openworld/openworld-stoops.ts";
import { newCrowd } from "./civilian-crowd.test-util.ts";
import { ActivityReading, readActivity } from "./society-activity.ts";
import { createCityState } from "./society.ts";
import { heldClear } from "./society.test-util.ts";

/** Nobody is down from a roof and up again in fewer seconds than the lowest one's stairs take twice. */
const SOONEST_BACK_S = 12;

/** The fastest (m/s) anybody goes over a roof. */
const STROLL = 1.5;

/** The drawn crowd is looked at this often a second: a jump shows the better, the shorter the step she could have walked meanwhile. */
const LOOKS_HZ = 8;
/** Rounding: a drawn spot is a 32-bit number (m). */
const HAIR = 0.01;

/** What a day of the drawn crowd shows of its roofs: how often somebody is drawn up there, sitting or standing; who went between the street's level and a roof, or to another spot of it, with no moment out of sight; and who was gone from her spot for less than the stairs take. */
function watchDrawn(map: OpenWorldMap): { sitting: number; standing: number; low: string[]; jumps: string[]; blinks: string[] } {
  const crowd = newCrowd(map, RESIDENTS, PARAPET_SEED);
  const stooped = map.places.filter((place) => place.doorNode >= 0 && hasStoop(place));
  crowd.stoops = new Stoops(homeFrontages(stooped), stooped.map((place) => place.doorNode));
  const { poses, state } = crowd;
  const reading = new ActivityReading();
  const was = Array.from({ length: poses.count }, () => ({ pace: 0, shown: false, up: false, x: 0, z: 0 }));
  const lastUp = new Float64Array(poses.count).fill(-Infinity);
  const seen = { sitting: 0, standing: 0, low: [] as string[], jumps: [] as string[], blinks: [] as string[] };
  for (let look = 1; look < (TICKS_PER_GAME_DAY / DECISION_HZ) * LOOKS_HZ; look++) {
    const seconds = look / LOOKS_HZ;
    const isTick = look % (LOOKS_HZ / DECISION_HZ) === 0;
    crowd.step(seconds, [], true);
    for (let resident = 0; resident < poses.count; resident++) {
      const last = was[resident]!;
      const line = Math.min(roofLine(state, resident), roofLine(state, resident, RESIDENT_INT.fromPlace));
      const now = { pace: poses.speed[resident]!, shown: poses.shown[resident] === 1, up: poses.feetY[resident]! > line, x: poses.x[resident]!, z: poses.z[resident]! };
      was[resident] = now;
      if (!now.shown) continue;
      const who = `resident ${resident} at ${seconds} s`;
      if (last.shown && last.up !== now.up) seen.jumps.push(who);
      // She walks between the hatch and her spot: no farther than her drawn pace has her and the crowd steps aside for whoever she passes, and at no more than a walk.
      const pace = Math.max(last.pace, now.pace);
      if (last.shown && last.up && now.up && (pace > STROLL || hypot2(last.x - now.x, last.z - now.z) > (OFFSET_SPEED + pace) / LOOKS_HZ + HAIR)) seen.jumps.push(`${who}, over the roof`);
      readActivity(state, resident, seconds, reading);
      if (reading.placed && reading.feetY > line && !now.up) seen.low.push(who);
      if (!now.up) continue;
      if (isTick) seen[poses.activity[resident] === ACTIVITY.idle ? "standing" : "sitting"]++;
      if (!last.shown && seconds - lastUp[resident]! < SOONEST_BACK_S) seen.blinks.push(who);
      lastUp[resident] = seconds;
    }
  }
  return seen;
}

const RESIDENTS = 150;
/** A city where somebody also stands at a parapet that day: in half of them everybody up there sits. */
const PARAPET_SEED = 2;
/** Somebody whose feet are less than this far (m) under the roof of the house she is in is on it: its top floor lies deeper. */
const ROOF_SLACK = 1;

/** The height over which `resident`'s feet are on the roof of the place she is in; Infinity where nobody goes up. An artist at her easel or a guest over a shop is high up too, and on no roof. */
function roofLine(state: CityState, resident: number, whose: number = RESIDENT_INT.place): number {
  const spots = state.map.places[Math.max(0, state.ints[resident * RESIDENT_INT_STRIDE + whose]!)]!.roofSpots;
  return spots === undefined ? Infinity : spots[4]! - ROOF_SLACK;
}

/** How often (ticks) the city is looked at: four times a game hour. */
const LOOK_EVERY = 30;

type Sight = { resident: number; tick: number; hour: number; place: number; x: number; z: number; feetY: number; code: number };

/** Everybody seen on a roof over a game day of the city, a quarter hour apart. */
function watch(state: CityState): Sight[] {
  const seen: Sight[] = [];
  const reading = new ActivityReading();
  for (let tick = 0; tick < TICKS_PER_GAME_DAY; tick += LOOK_EVERY) {
    runTicks(state, LOOK_EVERY);
    const at = state.nextTick - 1;
    for (let resident = 0; resident < state.capacity; resident++) {
      readActivity(state, resident, at / DECISION_HZ, reading);
      if (reading.placed && reading.feetY > roofLine(state, resident)) seen.push({ resident, tick: at, hour: hourOfDay(at, state.startHour), place: placeNow(state, resident, at), x: reading.x, z: reading.z, feetY: reading.feetY, code: reading.code });
    }
  }
  return seen;
}

describe("given the city of 150 people over a game day", () => {
  const map = buildOpenWorldMap(layOutLots());
  let seen: Sight[] = [];
  /** The city's next two days, and three of nine other cities, all kept dry, as rain shuts the roofs: on one evening alone it may be that no two feel like it. */
  let later: Sight[][] = [];
  let drawn: ReturnType<typeof watchDrawn>;
  beforeAll(() => {
    const state = heldClear(createCityState(3, map, RESIDENTS));
    runTicks(state, TICKS_PER_GAME_DAY / 2);
    seen = watch(state);
    later = [watch(state), watch(state)];
    for (const seed of [1, 2, 4, 5, 6, 7, 8, 9, 10]) {
      const other = heldClear(createCityState(seed, map, RESIDENTS));
      runTicks(other, TICKS_PER_GAME_DAY / 2);
      later.push(watch(other), watch(other), watch(other));
    }
    drawn = watchDrawn(map);
  }, 60_000);

  // mutation: sed -i 's/^  out.feetY = spots\[at + 4\]!;/  out.feetY = 0;/' src/game/ai/civilians/society-activity.ts
  it("when its roofs are looked at, then some of its people are up there, some of them sitting and in the evening two together, each on the roof of the house they are in", () => {
    expect(new Set(seen.map((each) => each.resident)).size, "people seen on a roof").toBeGreaterThan(5);
    expect(seen.some((each) => each.code === ACTIVITY.sit), "somebody sits up there").toBe(true);
    const hasPair = (day: Sight[]): boolean => day.some((each, at) => each.hour >= 18 && each.hour < 23 && day.some((other, second) => second > at && other.tick === each.tick && other.place === each.place));
    expect([seen, ...later].filter(hasPair).length, "evenings of thirty, in ten cities, with two together").toBeGreaterThanOrEqual(25);
    for (const each of seen) expect(each.feetY, `${map.places[each.place]!.name}: on its roof`).toBe(map.places[each.place]!.roofSpots![4]!);
  });

  // mutation: sed -i 's/^  if (purpose === PURPOSE.midnightShow) return .*$//' src/game/ai/civilians/society-roof.ts
  it("when the pirate radio is on the air after midnight, then Dee is up at her mast and not in bed, in her chair the whole three hours but for the stairs and the way over the roof", () => {
    const radio = map.places.findIndex((place) => place.name === PLACE_NAMES.deeHome);
    const onAir = seen.filter((each) => each.place === radio && each.hour < 3);
    expect(onAir.length, "of twelve looks in her first three hours, those that find her").toBeGreaterThanOrEqual(10);
    const inChair: readonly number[] = [ACTIVITY.none, ACTIVITY.sitDown, ACTIVITY.sit, ACTIVITY.standUp];
    expect(onAir.every((each) => inChair.includes(each.code)), "in her chair").toBe(true);
    expect(onAir.filter((each) => each.code !== ACTIVITY.sit && each.code !== ACTIVITY.none).length, "looks that catch her sitting down or getting up").toBeLessThanOrEqual(1);
    expect(onAir.filter((each) => each.code === ACTIVITY.none).length, "looks of two nights that catch her on her way over the roof, one climb a night").toBeLessThanOrEqual(2);
  });

  // mutation: sed -i 's/ \&\& feetY\[resident\] === 0 \&\& (onSpur/ \&\& (onSpur/' src/game/ai/civilians/crowd-placing.ts
  it("when the crowd is drawn over a day, then whoever is up on a roof is drawn up there, sitting or standing, and not down in the house under it", () => {
    expect(drawn.low.slice(0, 4), "drawn down in the house").toEqual([]);
    expect(drawn.sitting, "ticks somebody is drawn in a chair on a roof").toBeGreaterThan(100);
    expect(drawn.standing, "ticks somebody is drawn at a parapet").toBeGreaterThan(20);
  });

  // mutation: sed -i 's/^  if (leftSpot <= LEFT_ROOF) return roofStairTicks(state, place) + ROOF_WALK_TICKS;/  if (leftSpot <= LEFT_ROOF) return 0;/' src/game/ai/civilians/society-aisle.ts
  it("when somebody goes up to a roof or comes down from it, then nobody sees her jump: she is out of sight on the stairs in between", () => {
    expect(drawn.jumps.slice(0, 4)).toEqual([]);
  });

  // mutation: sed -i 's/ - (staysOn ? TICKS_PER_GAME_HOUR : 0);/;/' src/game/ai/civilians/society-roof.ts
  it("when somebody up there stays on for another round, then she does not vanish from her chair and come back", () => {
    expect(drawn.blinks.slice(0, 4)).toEqual([]);
  });

  // mutation: sed -i 's/bed > 1 ||/bed > 9 ||/; s/FIRST_CHAIR + bed;$/FIRST_CHAIR;/' src/game/ai/civilians/society-roof.ts
  it("when two are on one roof, then no two of them are on one spot of it", () => {
    const spots = seen.map((each) => `${each.tick} ${each.x} ${each.z}`);
    expect(new Set(spots).size).toBe(spots.length);
  });
});
