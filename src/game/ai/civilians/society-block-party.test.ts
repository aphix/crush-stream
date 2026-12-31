import { describe, expect, it } from "vitest";
import { buildOpenWorldMap } from "../../world/openworld/openworld-map.ts";
import { layOutLots } from "../../world/openworld/openworld-lots.ts";
import { WEATHER_CHOICES } from "../../world/openworld/weather.ts";
import { PLACE_NAMES } from "./civilian-cast.ts";
import { DECISION_HZ, DAYS_PER_WEEK, NO_PLACE, NO_SEAT, PURPOSE, RESIDENT_INT, RESIDENT_INT_STRIDE, TICKS_PER_GAME_DAY, TICKS_PER_GAME_HOUR, TICKS_PER_GAME_MINUTE } from "./civilian-constants.ts";
import { ageOf } from "./civilian-state.ts";
import { dayOf } from "./civilian-clock.ts";
import { heldOf } from "./civilian-held.ts";
import { HELD } from "../../world/openworld/held-items.ts";
import { COOK_SPOT, isByTheSpeaker } from "../../world/openworld/party-street.ts";
import { ACTIVITY } from "./civilian-activity.ts";
import { ActivityReading, readActivity } from "./society-activity.ts";
import { runTicks } from "./civilian-run.test-util.ts";
import type { CityState } from "./civilian-state.ts";
import { createCityState } from "./society.ts";

const map = buildOpenWorldMap(layOutLots());
const SEED = 0x575c1d;
/** In this city's first party a grandfather with his grandchild has a family meal an hour after its end. */
const MEAL_AFTER_SEED = 5;
const MINUTE = TICKS_PER_GAME_MINUTE;
const intAt = (state: CityState, resident: number, field: number): number => state.ints[resident * RESIDENT_INT_STRIDE + field]!;

/** A city of `people` and its first party that is still to come. */
function beforeParty(people: number, seed = SEED) {
  const state = createCityState(seed, map, people);
  let week = 0;
  let party = state.parties.ofWeek(0);
  while (party === null || party.from < 3 * TICKS_PER_GAME_HOUR) party = state.parties.ofWeek(++week * DAYS_PER_WEEK * TICKS_PER_GAME_DAY);
  const place = state.index.placeByName.get(PLACE_NAMES.party)!;
  /** Who is there now, on her spot or a baby in a grown-up's arms. */
  const guests = (): number[] =>
    Array.from({ length: state.capacity }, (_, resident) => resident).filter((resident) => intAt(state, resident, RESIDENT_INT.alive) === 1 && intAt(state, resident, RESIDENT_INT.place) === place && intAt(state, resident, RESIDENT_INT.arriveTick) <= state.nextTick && intAt(state, resident, RESIDENT_INT.nextDecisionTick) > state.nextTick);
  const goTo = (tick: number): void => void runTicks(state, tick - state.nextTick);
  return { state, party, place, guests, goTo };
}

describe("given a city of a hundred and fifty on the day of the block party", () => {
  it("when the afternoon goes by, then nobody stands in the street an hour before it, twenty or more are there two hours in, each on a spot of her own and nearly all talking, and none is left as it ends", () => {
    const { state, party, guests, goTo } = beforeParty(150);
    goTo(party.from - 60 * MINUTE);
    expect(guests(), "an hour before").toHaveLength(0);
    goTo(party.from + 110 * MINUTE);
    const there = guests();
    expect(there.length, "two hours in").toBeGreaterThanOrEqual(20);
    expect(there.every((resident) => intAt(state, resident, RESIDENT_INT.legPurpose) === PURPOSE.blockParty), "all as guests").toBe(true);
    const spots = there.map((resident) => intAt(state, resident, RESIDENT_INT.seat)).filter((spot) => spot !== NO_SEAT);
    expect(new Set(spots).size, "spots, each held once").toBe(spots.length);
    expect(spots.length, "with a spot").toBeGreaterThan(0.8 * there.length);
    expect(there.filter((resident) => intAt(state, resident, RESIDENT_INT.companion) !== NO_PLACE).length, "in talk").toBeGreaterThan(0.7 * there.length);
    goTo(party.until + MINUTE);
    expect(guests(), "as it ends").toHaveLength(0);
  });

  it("when the party goes on, then a grown-up is at the grill with the tongs from its first hour to its last, and each guest has something off the grill for half an hour and then something to drink", () => {
    const { state, party, guests, goTo } = beforeParty(150);
    let cooked = 0;
    let looks = 0;
    const had = new Map<number, number[]>();
    for (let tick = party.from + 60 * MINUTE; tick < party.until - 60 * MINUTE; tick += 5 * MINUTE) {
      goTo(tick);
      looks++;
      for (const resident of guests()) {
        const held = heldOf(state, resident, state.nextTick - 1);
        if (intAt(state, resident, RESIDENT_INT.seat) === COOK_SPOT) {
          cooked++;
          // Just come, she is still on her way over to it.
          if (tick > intAt(state, resident, RESIDENT_INT.arriveTick) + MINUTE * 15) expect(held, "in the cook's hand").toBe(HELD.tongs);
          expect(ageOf(state, resident, dayOf(tick, state.startHour)), "the cook's age").toBeGreaterThanOrEqual(18);
        } else if (intAt(state, resident, RESIDENT_INT.seat) !== NO_SEAT) had.set(resident, [...(had.get(resident) ?? []), held]);
      }
    }
    expect(cooked / looks, "share of the time somebody cooks").toBeGreaterThan(0.8);
    const eats = new Set([HELD.hotDog, HELD.burger]);
    const drinks = new Set([HELD.bottle, HELD.can, HELD.soda]);
    const rows = [...had.values()];
    expect(rows.filter((row) => row.some((held) => eats.has(held))).length, "seen eating").toBeGreaterThan(3);
    expect(rows.filter((row) => row.some((held) => drinks.has(held))).length, "seen drinking").toBeGreaterThan(10);
    expect(rows.every((row) => row.every((held, at) => !eats.has(held) || !row.slice(0, at).some((before) => drinks.has(before)))), "nobody eats after her drink").toBe(true);
  });

  // In the second city some of the dancers have nobody with them, and would take out a phone anywhere else.
  it.each([SEED, 2])("when the evening goes on in city %i, then the guests by the speaker dance with empty hands once they have eaten, and nobody else does", (seed) => {
    const { state, party, guests, goTo } = beforeParty(150, seed);
    const place = state.index.placeByName.get(PLACE_NAMES.party)!;
    const out = new ActivityReading();
    let danced = 0;
    for (let tick = party.from; tick < party.until; tick += 10 * MINUTE) {
      goTo(tick);
      const now = state.nextTick - 1;
      for (const resident of guests()) {
        readActivity(state, resident, now / DECISION_HZ, out);
        if (out.code !== ACTIVITY.dance) continue;
        danced++;
        expect(isByTheSpeaker(intAt(state, resident, RESIDENT_INT.seat)), "by the speaker").toBe(true);
        expect(heldOf(state, resident, now), "in the hand").toBe(HELD.none);
        expect(intAt(state, resident, RESIDENT_INT.place)).toBe(place);
      }
    }
    expect(danced, "seen dancing").toBeGreaterThan(20);
  });

  it("when some of the guests have an appointment later that evening, then they do not wait for it in the street once the party is over", () => {
    const { party, guests, goTo } = beforeParty(150, MEAL_AFTER_SEED);
    goTo(party.until - 30 * MINUTE);
    expect(guests().length, "control: people are there").toBeGreaterThan(10);
    for (const minutes of [1, 15]) {
      goTo(party.until + minutes * MINUTE);
      expect(guests(), `${minutes} minutes after its end`).toHaveLength(0);
    }
  });

  it("when rain is picked by hand in the middle of it, then all have gone in a quarter of an hour, and nobody new sets out", () => {
    const { state, party, place, guests, goTo } = beforeParty(150);
    goTo(party.from + 80 * MINUTE);
    expect(guests().length, "control: people are there").toBeGreaterThan(10);
    state.weather = WEATHER_CHOICES.indexOf("rain");
    goTo(party.from + 95 * MINUTE);
    expect(guests(), "in the rain").toHaveLength(0);
    goTo(party.from + 100 * MINUTE);
    const bound = Array.from({ length: state.capacity }, (_, resident) => resident).filter((resident) => intAt(state, resident, RESIDENT_INT.place) === place && intAt(state, resident, RESIDENT_INT.departTick) > party.from + 81 * MINUTE);
    expect(bound, "set out since").toHaveLength(0);
  });
});
