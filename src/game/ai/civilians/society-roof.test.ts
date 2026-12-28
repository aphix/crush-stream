import { beforeAll, describe, expect, it } from "vitest";
import { layOutLots } from "../../world/openworld/openworld-lots.ts";
import { buildOpenWorldMap } from "../../world/openworld/openworld-map.ts";
import { ACTIVITY } from "./civilian-activity.ts";
import { PLACE_NAMES } from "./civilian-cast.ts";
import { hourOfDay } from "./civilian-clock.ts";
import { DECISION_HZ, RESIDENT_INT, RESIDENT_INT_STRIDE, TICKS_PER_GAME_DAY } from "./civilian-constants.ts";
import { runTicks } from "./civilian-run.test-util.ts";
import type { CityState } from "./civilian-state.ts";
import { ActivityReading, readActivity } from "./society-activity.ts";
import { createCityState } from "./society.ts";

const RESIDENTS = 150;
/** Under this height (m) nobody is on a roof: the lowest stands higher. */
const UP = 5;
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
      if (reading.placed && reading.feetY > UP) seen.push({ resident, tick: at, hour: hourOfDay(at, state.startHour), place: state.ints[resident * RESIDENT_INT_STRIDE + RESIDENT_INT.place]!, x: reading.x, z: reading.z, feetY: reading.feetY, code: reading.code });
    }
  }
  return seen;
}

describe("given the city of 150 people over a game day", () => {
  const map = buildOpenWorldMap(layOutLots());
  let seen: Sight[] = [];
  beforeAll(() => {
    const state = createCityState(5, map, RESIDENTS);
    runTicks(state, TICKS_PER_GAME_DAY / 2);
    seen = watch(state);
  }, 60_000);

  // mutation: sed -i 's/^  out.feetY = spots\[at + 4\]!;/  out.feetY = 0;/' src/game/ai/civilians/society-activity.ts
  it("when its roofs are looked at, then some of its people are up there, some of them sitting and in the evening two together, each on the roof of the house they are in", () => {
    expect(new Set(seen.map((each) => each.resident)).size, "people seen on a roof").toBeGreaterThan(5);
    expect(seen.some((each) => each.code === ACTIVITY.sit), "somebody sits up there").toBe(true);
    const pairs = seen.filter((each, at) => seen.some((other, second) => second > at && other.tick === each.tick && other.place === each.place));
    expect(pairs.some((each) => each.hour >= 18 && each.hour < 23), "two together of an evening").toBe(true);
    for (const each of seen) expect(each.feetY, `${map.places[each.place]!.name}: on its roof`).toBe(map.places[each.place]!.roofSpots![4]!);
  });

  // mutation: sed -i 's/ || isOnAir(state, resident, tick)) return false;/) return false;/' src/game/ai/civilians/society-awake.ts
  it("when the pirate radio is on the air after midnight, then Dee is up at her mast and not in bed", () => {
    const radio = map.places.findIndex((place) => place.name === PLACE_NAMES.deeHome);
    const onAir = seen.filter((each) => each.place === radio && each.hour < 3);
    expect(onAir.length, "looks at her roof in her first three hours that find somebody").toBeGreaterThan(0);
    expect(onAir.every((each) => each.code === ACTIVITY.sit), "sitting").toBe(true);
  });

  // mutation: sed -i 's/bed > 1 ||/bed > 9 ||/; s/FIRST_CHAIR + bed;$/FIRST_CHAIR;/' src/game/ai/civilians/society-roof.ts
  it("when two are on one roof, then no two of them are on one spot of it", () => {
    const spots = seen.map((each) => `${each.tick} ${each.x} ${each.z}`);
    expect(new Set(spots).size).toBe(spots.length);
  });
});
