import { describe, expect, it } from "vitest";
import { layOutLots } from "../../world/openworld/openworld-lots.ts";
import { buildOpenWorldMap } from "../../world/openworld/openworld-map.ts";
import { newWeather, WEATHER_CHOICES, weatherAt, type WeatherChoice } from "../../world/openworld/weather.ts";
import { PLACE_NAMES } from "./civilian-cast.ts";
import { NEED, PURPOSE, RESIDENT_FLOAT, RESIDENT_FLOAT_STRIDE, RESIDENT_INT, RESIDENT_INT_STRIDE, TICKS_PER_GAME_HOUR, TICKS_PER_GAME_MINUTE } from "./civilian-constants.ts";
import { runTicks, stateDigest, tickOfHour } from "./civilian-run.test-util.ts";
import type { CityState } from "./civilian-state.ts";
import { computeTick } from "./civilian-tick.ts";
import { createCityState } from "./society.ts";
import { callIn, hasteAt, isRainedOff } from "./society-rain.ts";
import { isDwelling } from "./society-reactions.ts";
import { isOnRoof } from "./society-roof.ts";
import { decideAs, intAt, needsWith, placeIn, stageResident } from "./society.test-util.ts";
import { newCast, societyMap } from "./society-scenes.test-util.ts";

const SEED = 5;
const RESIDENTS = 60;
const HOME = placeIn(societyMap, "Rowhome A1-1");
const OUT: readonly number[] = [PURPOSE.stoopSit, PURPOSE.stoopTalk, PURPOSE.loiter, PURPOSE.askChange];

function hold(state: CityState, choice: WeatherChoice): CityState {
  state.weather = WEATHER_CHOICES.indexOf(choice);
  return state;
}

/** How many of the city sit or stand about outside now. */
function outside(state: CityState): number {
  let count = 0;
  for (let resident = 0; resident < state.capacity; resident++) {
    const base = resident * RESIDENT_INT_STRIDE;
    if (state.ints[base + RESIDENT_INT.alive] === 1 && state.ints[base + RESIDENT_INT.arriveTick]! < state.nextTick && OUT.includes(state.ints[base + RESIDENT_INT.legPurpose]!)) count++;
  }
  return count;
}

describe("given a neighborhood on an afternoon and evening", () => {
  /** The most people outside at once, and on how many ticks anybody was, from ten in the morning to eleven at night of the first whole day. */
  function dayOut(choice: WeatherChoice): { most: number; ticks: number } {
    const state = hold(createCityState(SEED, societyMap, RESIDENTS), choice);
    runTicks(state, tickOfHour(state, 1, 10));
    let most = 0;
    let ticks = 0;
    for (let tick = 0; tick < 13 * TICKS_PER_GAME_HOUR; tick++) {
      computeTick(state, state.nextTick);
      const out = outside(state);
      most = Math.max(most, out);
      if (out > 0) ticks++;
    }
    return { most, ticks };
  }

  // mutation: sed -i 's/ || isRainedOff(state, row.purpose, tick)) return false;/) return false;/' src/game/ai/civilians/society-table.ts
  it("when it is clear, then people sit and stand about outside; when it rains all day, then nobody does", () => {
    const clear = dayOut("clear");
    expect(clear.most, "the most at once on a clear day").toBeGreaterThan(0);
    expect(clear.ticks, "ticks with somebody out on a clear day").toBeGreaterThan(TICKS_PER_GAME_HOUR);
    expect(dayOut("rain"), "in the rain").toEqual({ most: 0, ticks: 0 });
  });
});

describe("given the houses of the city whose roofs people go up on", () => {
  // mutation: sed -i 's/^  if (rainsInHour(state, tick) || (hour/  if ((hour/' src/game/ai/civilians/society-roof.ts
  it("when it is clear from noon to eleven at night, then somebody is up on a roof; when it rains, then nobody goes up", () => {
    const map = buildOpenWorldMap(layOutLots());
    /** People up on a roof, summed over looks a quarter hour apart. */
    const up = (choice: WeatherChoice): number => {
      const state = hold(createCityState(3, map, 150), choice);
      runTicks(state, tickOfHour(state, 1, 12));
      let seen = 0;
      for (let look = 0; look < 4 * 11; look++) {
        runTicks(state, TICKS_PER_GAME_HOUR / 4);
        for (let resident = 0; resident < state.capacity; resident++) {
          const place = intAt(state, resident, RESIDENT_INT.place);
          if (intAt(state, resident, RESIDENT_INT.alive) === 1 && place >= 0 && isDwelling(state, resident, state.nextTick) && isOnRoof(state, resident, place, state.nextTick)) seen++;
        }
      }
      return seen;
    };
    expect(up("clear"), "clear").toBeGreaterThan(5);
    expect(up("rain"), "in the rain").toBe(0);
  });
});

describe("given the city's park, court, garden and alleys on a day", () => {
  // mutation: sed -i 's/ || (entry.openAir !== undefined \&\& .*VENUE.park));/);/' src/game/ai/civilians/society-rain.ts
  // mutation: sed -i 's/ = rainsAt(state, tick) ? NO_PLACE : nearestOpen(/ = nearestOpen(/' src/game/ai/civilians/civilian-plan.ts
  it("when it is clear, then people are there for company and for some quiet; when it rains all day, then nobody is", () => {
    const map = buildOpenWorldMap(layOutLots());
    /** People on foot there of their own free will, summed over looks a quarter hour apart: for company, for quiet. */
    const there = (choice: WeatherChoice): { company: number; quiet: number } => {
      const state = hold(createCityState(3, map, 150), choice);
      runTicks(state, tickOfHour(state, 1, 10));
      const seen = { company: 0, quiet: 0 };
      for (let look = 0; look < 4 * 12; look++) {
        runTicks(state, TICKS_PER_GAME_HOUR / 4);
        for (let resident = 0; resident < state.capacity; resident++) {
          const place = map.places[intAt(state, resident, RESIDENT_INT.place)];
          if (intAt(state, resident, RESIDENT_INT.alive) === 0 || place?.openAir === undefined || !isDwelling(state, resident, state.nextTick)) continue;
          if (intAt(state, resident, RESIDENT_INT.legPurpose) === NEED.social) seen.company++;
          if (intAt(state, resident, RESIDENT_INT.legPurpose) === NEED.solitude) seen.quiet++;
        }
      }
      return seen;
    };
    const clear = there("clear");
    expect(clear.company, "for company on a clear day").toBeGreaterThan(10);
    expect(clear.quiet, "for quiet on a clear day").toBeGreaterThan(10);
    const wet = there("rain");
    expect(wet.company, "for company in the rain").toBe(0);
    expect(wet.quiet, "for quiet in the rain").toBe(0);
  });
});

describe("given somebody sitting out on her stoop for the evening", () => {
  // mutation: sed -i '/^  callIn(state, tick);/d' src/game/ai/civilians/civilian-tick.ts
  it("when it starts to rain, then she is in within six game minutes; while it is clear she sits on", () => {
    for (const [choice, sitsOn] of [["clear", true], ["rain", false]] as const) {
      const { state, resident } = newCast(18);
      hold(state, choice);
      // The scenes' cast is staged for a tick of a later day; here the city itself is stepped, from its own.
      const tick = state.nextTick;
      stageResident(state, resident, { place: HOME, tick, dwell: 20, nextDecision: tick + 200, purpose: PURPOSE.stoopSit });
      runTicks(state, 12);
      expect(intAt(state, resident, RESIDENT_INT.legPurpose) === PURPOSE.stoopSit, `still out under ${choice}`).toBe(sitsOn);
    }
  });
});

describe("given a guest and one of the staff on a rooftop deck, both there for hours", () => {
  // mutation: sed -i 's/(purpose !== NEED.work \&\& isUnroofed/(isUnroofed/' src/game/ai/civilians/society-rain.ts
  it("when it rains, then the guest thinks again within a game minute's few seconds and the one at work stays her shift", () => {
    const map = buildOpenWorldMap(layOutLots());
    const { state, tick, resident, neighbour } = newCast(18, map);
    hold(state, "rain");
    const deck = placeIn(map, PLACE_NAMES.okaforDeck);
    const until = tick + 400;
    stageResident(state, resident, { place: deck, tick, nextDecision: until, purpose: NEED.social });
    stageResident(state, neighbour, { place: deck, tick, nextDecision: until, purpose: NEED.work });
    const minute = (Math.floor(tick / TICKS_PER_GAME_MINUTE) + 1) * TICKS_PER_GAME_MINUTE;
    callIn(state, minute);
    expect(intAt(state, resident, RESIDENT_INT.nextDecisionTick), "the guest").toBeLessThan(minute + 10);
    expect(intAt(state, neighbour, RESIDENT_INT.nextDecisionTick), "at work").toBe(until);
  });
});

describe("given somebody hungry at home who sets out alone for a meal", () => {
  // mutation: sed -i 's/^  const haste = customer \&\& company === null ? hasteAt(state, tick) : 1;/  const haste = 1;/' src/game/ai/civilians/civilian-plan.ts
  it("when it rains, then she walks three tenths faster than her own pace; when it is clear, no faster than it; over ice, slower", () => {
    const paces = (["clear", "rain", "ice"] as const).map((choice) => {
      const { state, tick, resident } = newCast(13);
      hold(state, choice);
      // Some of her decisions are to eat at home: the first that takes her out.
      for (let count = 0; count < 40 && intAt(state, resident, RESIDENT_INT.pathCount) === 0; count++) {
        stageResident(state, resident, { place: HOME, tick, needs: needsWith({ [NEED.food]: 0.95 }) });
        decideAs(state, resident, tick, count);
      }
      expect(intAt(state, resident, RESIDENT_INT.pathCount), `set out under ${choice}`).toBeGreaterThan(0);
      const floats = resident * RESIDENT_FLOAT_STRIDE;
      return state.floats[floats + RESIDENT_FLOAT.speed]! / state.floats[floats + RESIDENT_FLOAT.pace]!;
    });
    expect(paces[0]!, "when clear").toBeLessThanOrEqual(1 + 1e-6);
    expect(paces[1]!, "in the rain").toBeCloseTo(1.3, 5);
    expect(paces[2]!, "over ice").toBeCloseTo(0.85, 5);
  });
});

describe("given a cold night on which the rain has stopped and its water has frozen", () => {
  // mutation: sed -i '/^  if (ice > ICY_FROM) return OUTDOORS.ice;/d' src/game/ai/civilians/society-rain.ts
  it("when somebody would sit out on her stoop, then she does not, and whoever walks goes slower; when it has dried she may", () => {
    const now = newWeather();
    let icy = -1;
    let seed = 0;
    while (seed < 400 && icy < 0) {
      seed++;
      for (let minute = 2160; minute < 7200 && icy < 0; minute++) {
        const { rain, ice } = weatherAt(seed, minute, "auto", now);
        if (rain === 0 && ice > 0.35) icy = minute;
      }
    }
    expect(icy, "such a minute was found").toBeGreaterThan(0);
    const state: CityState = { ...createCityState(SEED, societyMap, RESIDENTS), seed, startHour: 0 };
    const tick = icy * TICKS_PER_GAME_MINUTE;
    expect(isRainedOff(state, PURPOSE.stoopSit, tick), "the stoop on ice").toBe(true);
    expect(hasteAt(state, tick), "her pace on ice").toBeLessThan(1);
    const dry = tick + 90 * TICKS_PER_GAME_MINUTE;
    expect(isRainedOff(state, PURPOSE.stoopSit, dry), "the stoop an hour and a half later").toBe(false);
    expect(hasteAt(state, dry), "her pace then").toBe(1);
  });
});

describe("given two cities of one seed, one held in rain and one clear, stepped by turns on one machine", () => {
  // mutation: sed -i 's/asked.tick === tick \&\& asked.weather === weather/asked.tick === tick/' src/game/ai/civilians/society-rain.ts
  it("when each is held against the same city stepped alone, then both are the same to the bit: neither has the other's weather", () => {
    const make = (choice: WeatherChoice): CityState => hold(createCityState(SEED, societyMap, RESIDENTS), choice);
    const ticks = 14 * TICKS_PER_GAME_HOUR;
    const [rain, clear, rainAlone, clearAlone] = [make("rain"), make("clear"), make("rain"), make("clear")] as const;
    for (let tick = 0; tick < ticks; tick++) {
      computeTick(rain, tick);
      computeTick(clear, tick);
    }
    runTicks(rainAlone, ticks);
    runTicks(clearAlone, ticks);
    expect(stateDigest(rain), "the wet city").toBe(stateDigest(rainAlone));
    expect(stateDigest(clear), "the dry one").toBe(stateDigest(clearAlone));
    expect(stateDigest(rain), "rain makes another day of it").not.toBe(stateDigest(clear));
  });
});
