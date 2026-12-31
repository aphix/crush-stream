import { describe, expect, it } from "vitest";
import { layOutLots } from "../../world/openworld/openworld-lots.ts";
import { buildOpenWorldMap } from "../../world/openworld/openworld-map.ts";
import { PLACE_KIND } from "../../world/openworld/walk-graph.ts";
import { WEATHER_CHOICES, type WeatherChoice } from "../../world/openworld/weather.ts";
import { DECISION_HZ, EVENT_KIND, EVENT_LEAD_TICKS, FLAG, NEED, NO_PLACE, PURPOSE, RESIDENT_INT, TICKS_PER_GAME_HOUR, TICKS_PER_GAME_MINUTE } from "./civilian-constants.ts";
import { queueEvents } from "./civilian-events.ts";
import { runTicks, tickOfHour } from "./civilian-run.test-util.ts";
import type { CityState } from "./civilian-state.ts";
import { isRadioDark, radioHome } from "./feed-signs.ts";
import { createCityState } from "./society.ts";
import { isDwelling } from "./society-reactions.ts";
import { newCast } from "./society-scenes.test-util.ts";
import { isOutdoorPurpose } from "./society-venues.ts";
import { decideAs, intAt, stageResident } from "./society.test-util.ts";

const map = buildOpenWorldMap(layOutLots());
const PEOPLE = 150;
/** A block with a bar and homes with stoops, in the middle of the west side. */
const BAR_BLOCK = 3;

function blockOf({ power }: CityState, place: number): number {
  return power.blockAt(map.places[place]!.doorX, map.places[place]!.doorZ);
}

/** The city at `hour` of its first whole day; `isDark`: every block's pole has just come down, or only that of the block it names. */
function cityAt(hour: number, isDark: boolean | number, sky: WeatherChoice = "clear", seed = 3): CityState {
  const state = createCityState(seed, map, PEOPLE);
  state.weather = WEATHER_CHOICES.indexOf(sky);
  runTicks(state, tickOfHour(state, 1, hour));
  for (let block = 0; block < state.power.blocks; block++) if (isDark === true || isDark === block) queueEvents(state, state.nextTick, [EVENT_KIND.poleDown, block, state.nextTick / DECISION_HZ]);
  runTicks(state, EVENT_LEAD_TICKS + 1);
  return state;
}

function count(state: CityState, isOne: (purpose: number, place: number, resident: number) => boolean): number {
  let found = 0;
  for (let resident = state.cast.length; resident < state.capacity; resident++) {
    if (intAt(state, resident, RESIDENT_INT.alive) === 0 || !isDwelling(state, resident, state.nextTick)) continue;
    if (isOne(intAt(state, resident, RESIDENT_INT.legPurpose), intAt(state, resident, RESIDENT_INT.place), resident)) found++;
  }
  return found;
}

/** The most people at one time in the next hour and a half on the stoops of block `BAR_BLOCK`, and the most on one of them. */
function mostOnStoops(state: CityState): { block: number; stoop: number } {
  const most = { block: 0, stoop: 0 };
  for (let minute = 0; minute < 90; minute++) {
    runTicks(state, TICKS_PER_GAME_MINUTE);
    const on = new Map<number, number>();
    const sitting = count(state, (purpose, place) => {
      const sits = purpose === PURPOSE.stoopSit && blockOf(state, place) === BAR_BLOCK;
      if (sits) on.set(place, (on.get(place) ?? 0) + 1);
      return sits;
    });
    most.block = Math.max(most.block, sitting);
    most.stoop = Math.max(most.stoop, ...on.values());
  }
  return most;
}

describe("given the block with a bar at eight in the evening", () => {
  it("when its power goes, then its stoops fill with those who live there and those its bar sent out, no more to a stoop than sit on it; in the rain nobody sits there", () => {
    // How many live there and are out differs from city to city (2 to 12 of twenty, 7 in the middle), so twenty are counted together: five a city.
    let lit = 0;
    let dark = 0;
    for (let seed = 1; seed <= 20; seed++) {
      lit += mostOnStoops(cityAt(20, false, "clear", seed)).block;
      const { block, stoop } = mostOnStoops(cityAt(20, BAR_BLOCK, "clear", seed));
      dark += block;
      expect(stoop, `the most on one stoop of city ${seed}`).toBeLessThanOrEqual(2);
    }
    expect(dark, `on its stoops in the dark, ${lit} with light`).toBeGreaterThanOrEqual(Math.max(20 * 5, 3 * lit));
    expect(mostOnStoops(cityAt(20, BAR_BLOCK, "rain")).block, "in the rain").toBe(0);
  });
});

describe("given the city at one in the afternoon, its shops and eateries busy", () => {
  it("when the power goes, then no customer is in one longer than three game minutes, but for one whose friend is still on the way there, and none sets out for one, while those at work stay", () => {
    const isServed = (purpose: number, place: number): boolean => {
      const kind = map.places[place]!.kind;
      return purpose !== NEED.work && !isOutdoorPurpose(purpose) && (kind === PLACE_KIND.shop || kind === PLACE_KIND.food);
    };
    const isStaff = (purpose: number, place: number): boolean => purpose === NEED.work && map.places[place]!.kind === PLACE_KIND.shop;
    const lit = cityAt(13, false);
    const dark = cityAt(13, true);
    const cut = dark.nextTick;
    const awaitsFriend = (resident: number): boolean => {
      const lead = intAt(dark, resident, RESIDENT_INT.groupLead);
      return lead !== NO_PLACE && lead !== resident && !isDwelling(dark, lead, dark.nextTick);
    };
    const lingers = (purpose: number, place: number, resident: number): boolean => isServed(purpose, place) && !awaitsFriend(resident) && dark.nextTick - Math.max(cut, intAt(dark, resident, RESIDENT_INT.arriveTick)) > 3 * TICKS_PER_GAME_MINUTE;
    const setOutLate = (purpose: number, place: number, resident: number): boolean => isServed(purpose, place) && !awaitsFriend(resident) && intAt(dark, resident, RESIDENT_INT.departTick) > cut;
    let served = 0;
    for (let minute = 0; minute < 40; minute++) {
      served += count(lit, isServed);
      expect(count(dark, lingers), `customers who linger in the dark, minute ${minute}`).toBe(0);
      expect(count(dark, setOutLate), `customers who set out for a dark shop, minute ${minute}`).toBe(0);
      expect(count(dark, isStaff), `staff in the dark, minute ${minute}`).toBeGreaterThan(0);
      runTicks(lit, TICKS_PER_GAME_MINUTE);
      runTicks(dark, TICKS_PER_GAME_MINUTE);
    }
    expect(served, "control: customers with the lights on").toBeGreaterThan(10);
  });
});

describe("given a thief at home, and a neighbor on a stoop of the same block", () => {
  /** In how many of 100 decisions the thief sets out to mug somebody. */
  function muggingsAt(hour: number, isDark: boolean): number {
    const { state, tick, resident, neighbour } = newCast(hour, map);
    const homes = map.places.flatMap((place, at) => (place.kind === PLACE_KIND.home && place.doorNode >= 0 && (place.stoopSeats ?? 0) > 0 && blockOf(state, at) === 0 ? [at] : []));
    if (isDark) state.power.poleStands(0, false);
    let muggings = 0;
    for (let decision = 0; decision < 100; decision++) {
      stageResident(state, neighbour, { place: homes[1]!, tick, dwell: 20, nextDecision: tick + TICKS_PER_GAME_HOUR, purpose: PURPOSE.stoopSit });
      stageResident(state, resident, { place: homes[0]!, tick, flags: FLAG.criminal });
      decideAs(state, resident, tick, decision);
      if (intAt(state, resident, RESIDENT_INT.legPurpose) === PURPOSE.mug) muggings++;
    }
    return muggings;
  }

  it("when it is ten in the evening, then they set out to mug somebody at least twice as often in the dark; at four in the morning only in the dark", () => {
    const [lit, dark] = [muggingsAt(22, false), muggingsAt(22, true)];
    expect(lit, "control: with the lights on, out of 100").toBeGreaterThan(0);
    expect(dark, `in the dark out of 100, ${lit} with light`).toBeGreaterThanOrEqual(2 * lit);
    expect(muggingsAt(4, false), "at four, lit").toBe(0);
    expect(muggingsAt(4, true), "at four, dark").toBeGreaterThan(0);
  });
});

describe("given the pirate radio's house", () => {
  it("when its block loses its power, then the radio is off the air; another block's makes no difference to it", () => {
    const { state, tick } = newCast(22, map);
    const block = blockOf(state, radioHome(state));
    expect(isRadioDark(state, tick), "control: with power").toBe(false);
    state.power.poleStands((block + 1) % state.power.blocks, false);
    expect(isRadioDark(state, tick), "the next block dark").toBe(false);
    state.power.poleStands(block, false);
    expect(isRadioDark(state, tick), "its own block dark").toBe(true);
  });
});
