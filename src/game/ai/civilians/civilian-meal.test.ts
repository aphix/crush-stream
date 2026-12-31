import { beforeAll, describe, expect, it } from "vitest";
import { once } from "../../kernel/scalar.ts";
import { HELD, heldItem } from "../../world/openworld/held-items.ts";
import { layOutLots } from "../../world/openworld/openworld-lots.ts";
import { buildOpenWorldMap } from "../../world/openworld/openworld-map.ts";
import { SEAT_STRIDE, TABLE, TABLE_STRIDE } from "../../world/openworld/walk-graph.ts";
import { ACTIVITY } from "./civilian-activity.ts";
import { PLACE_NAMES } from "./civilian-cast.ts";
import { DECISION_HZ, NEED, PURPOSE, RESIDENT_INT, RESIDENT_INT_STRIDE, TICKS_PER_GAME_MINUTE } from "./civilian-constants.ts";
import { writeHand } from "./civilian-held.ts";
import { tickOfHour } from "./civilian-run.test-util.ts";
import type { CityState } from "./civilian-state.ts";
import { createCrowdPoses, type CrowdPoses } from "./crowd-poses.ts";
import { ActivityReading, readActivity } from "./society-activity.ts";
import { createCityState } from "./society.ts";
import { placeIn, stageResident } from "./society.test-util.ts";

const map = once(() => buildOpenWorldMap(layOutLots()));
const FAMILY = 4;
const COFFEE_SHOP = "Daily Grind Coffee";

type Family = { state: CityState; tick: number; home: number; family: number[]; poses: CrowdPoses };

/** Four who live at the first rowhome, a bed each, at home since an hour. */
function familyAt(hour: number): Family {
  const state = createCityState(1, map(), 60);
  const tick = tickOfHour(state, 1, hour);
  const home = map().places.findIndex((place) => place.interior === "rowhome");
  const family = Array.from({ length: FAMILY }, (_, one) => state.cast.length + one);
  for (const [bed, one] of family.entries()) {
    stageResident(state, one, { place: home, tick, dwell: 120, nextDecision: tick + 1000, purpose: NEED.rest });
    state.ints[one * RESIDENT_INT_STRIDE + RESIDENT_INT.bed] = bed;
  }
  return { state, tick, home, family, poses: createCrowdPoses(state.capacity) };
}

describe("given a family of four at home", () => {
  let six: Family;
  beforeAll(() => {
    six = familyAt(18);
  });

  // mutation: sed -i 's/VENUE.home \&\& readMeal(state, resident, tick)) readAtTable/VENUE.other \&\& readMeal(state, resident, tick)) readAtTable/' src/game/ai/civilians/society-activity.ts
  it("when it is dinner time, then each sits on a chair of his own at the table with a plate before him, and there is less on it later in the meal; at six nobody is at table", () => {
    const { state, tick, home, family, poses } = six;
    const reading = new ActivityReading();
    const { seats, tables } = map().places[home]!;
    const left: number[][] = [];
    // The latest household sits down at 18:39, and the earliest has eaten up at 18:47.
    for (const minutes of [0, 41, 45]) {
      const now = tick + minutes * TICKS_PER_GAME_MINUTE;
      const chairs = new Set<string>();
      left.push([]);
      for (const one of family) {
        readActivity(state, one, now / DECISION_HZ, reading);
        writeHand(state, one, now, poses);
        if (minutes === 0) {
          expect(`${reading.code === ACTIVITY.sit}, ${poses.plate[one]}`, "at table at six").toBe("false, 0");
          continue;
        }
        expect(reading.code, "sits").toBe(ACTIVITY.sit);
        expect(reading.abed, "indoors only").toBe(true);
        const seat = Array.from({ length: seats!.length / SEAT_STRIDE }, (_, at) => at).find((at) => seats![at * SEAT_STRIDE] === reading.x && seats![at * SEAT_STRIDE + 1] === reading.z)!;
        expect(tables![seat * TABLE_STRIDE + TABLE.ahead], "a table before the chair").toBeGreaterThan(0);
        expect(reading.surfaceY - reading.floorY, "the chair over the floor (m)").toBeCloseTo(0.46, 2);
        expect(`${poses.held[one]}, ${poses.plate[one]}`, "a fork and a plate").toBe(`${HELD.fork}, 1`);
        chairs.add(`${reading.x} ${reading.z}`);
        left.at(-1)!.push(poses.left[one]!);
      }
      if (minutes > 0) expect(chairs.size, "chairs").toBe(FAMILY);
    }
    expect(left[1]![0], "what is left on a plate early in the meal").toBeGreaterThan(left[2]![0]!);
  });
});

describe("given the guests who came to eat, each at a place in his seat", () => {
  // mutation: sed -i 's/^  if (readMeal(state, resident, tick)) return atMeal(tick);/  if (readMeal(state, resident, tick)) return HELD.none;/' src/game/ai/civilians/civilian-held.ts
  it.each([
    { place: PLACE_NAMES.bar, purpose: PURPOSE.mealOut },
    { place: PLACE_NAMES.bar, purpose: NEED.food },
    { place: COFFEE_SHOP, purpose: NEED.food },
  ])("when they are at $place, then every one of them has food in the hand, a drink by it on the table, and has eaten it up before he goes", ({ place, purpose }) => {
    const state = createCityState(1, map(), 60);
    const tick = tickOfHour(state, 1, 19);
    const at = placeIn(map(), place);
    const seat = map().places[at]!.tables!.findIndex((ahead, field) => field % TABLE_STRIDE === TABLE.ahead && ahead > 0) / TABLE_STRIDE;
    const poses = createCrowdPoses(state.capacity);
    const guests = Array.from({ length: 40 }, (_, one) => state.cast.length + one);
    for (const one of guests) {
      stageResident(state, one, { place: at, home: 0, tick, dwell: 60, nextDecision: tick + 200, purpose });
      state.ints[one * RESIDENT_INT_STRIDE + RESIDENT_INT.seat] = seat;
      writeHand(state, one, tick, poses);
      expect(heldItem(poses.held[one]!).use, `guest ${one} eats`).toBe("eat");
      expect(heldItem(poses.beside[one]!).use, `guest ${one}'s drink`).toBe("sip");
      expect(poses.left[one]! > 0 && poses.left[one]! < 1, "some of it is gone").toBe(true);
      writeHand(state, one, tick + 199, poses);
      expect(poses.left[one], "what is left as he goes").toBe(0);
    }
  });
});
