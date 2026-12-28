import { describe, expect, it } from "vitest";
import { hypot2 } from "../../kernel/physics-core.js";
import { layOutLots } from "../../world/openworld/openworld-lots.ts";
import { buildOpenWorldMap } from "../../world/openworld/openworld-map.ts";
import { PARK_NAME, PLACE_NAMES } from "../../world/openworld/openworld-programme.ts";
import { ACTIVITY } from "./civilian-activity.ts";
import { DECISION_HZ, FLAG, NO_PLACE, PURPOSE, RESIDENT_INT, RESIDENT_INT_STRIDE, TICKS_PER_GAME_DAY, TICKS_PER_GAME_HOUR } from "./civilian-constants.ts";
import { planLeg } from "./civilian-plan.ts";
import { tickOfHour } from "./civilian-run.test-util.ts";
import type { CityState } from "./civilian-state.ts";
import { computeTick } from "./civilian-tick.ts";
import { TRAIT } from "./civilian-traits.ts";
import { ActivityReading, readActivity } from "./society-activity.ts";
import { runGameDay } from "./society-day.ts";
import { EVENINGS } from "./society-evenings.ts";
import { endStreetStay, isHomeless, RENT } from "./society-street.ts";
import { intAt, placeIn, stageByTrait, stageResident } from "./society.test-util.ts";
import { createCityState } from "./society.ts";

const map = buildOpenWorldMap(layOutLots());
const FLAT = placeIn(map, "740 Tasker St #2");
const SHELTER = placeIn(map, PLACE_NAMES.shelter);
const SHOP = placeIn(map, PLACE_NAMES.bodega);
const DAYS = 60;

function purseOf(state: CityState, resident: number): number {
  return intAt(state, resident, RESIDENT_INT.purse);
}

describe("given somebody who lives on her own", () => {
  /** On how many of `DAYS` mornings, each begun with her as `stage` says, she has no home after; `purse`: what she has put by. */
  function homelessAfter(stage: { home: number; work: number }, purse: number): number {
    let count = 0;
    for (let day = 1; day <= DAYS; day++) {
      const state = createCityState(5, map, 60);
      const resident = state.cast.length;
      stageResident(state, resident, { place: stage.home, tick: day * TICKS_PER_GAME_DAY, age: 40, work: stage.work, flags: stage.work === NO_PLACE ? FLAG.jobless : 0 });
      Object.assign(state.ints, { [resident * RESIDENT_INT_STRIDE + RESIDENT_INT.purse]: purse, [resident * RESIDENT_INT_STRIDE + RESIDENT_INT.partner]: NO_PLACE, [resident * RESIDENT_INT_STRIDE + RESIDENT_INT.parent]: NO_PLACE, [resident * RESIDENT_INT_STRIDE + RESIDENT_INT.childCount]: 0 });
      // Nobody else hires that day.
      for (const place of state.index.workplaces) state.headcount[place] = state.index.jobCapacity[place]!;
      runGameDay(state, day * TICKS_PER_GAME_DAY);
      if (intAt(state, resident, RESIDENT_INT.alive) === 1 && isHomeless(state, resident)) count++;
    }
    return count;
  }

  // mutation: sed -i 's/^const LOSE_HOME_CHANCE = 0.14;/const LOSE_HOME_CHANCE = 0;/' src/game/ai/civilians/society-day.ts
  it("when she is out of work, then on some mornings she loses her home, the more when she owes, and never while she has work", () => {
    const lost = homelessAfter({ home: FLAT, work: NO_PLACE }, 0);
    expect(lost, "out of work").toBeGreaterThan(0);
    expect(lost, "out of work: not at once").toBeLessThan(DAYS / 2);
    expect(homelessAfter({ home: FLAT, work: NO_PLACE }, -6), "and in debt").toBeGreaterThan(lost);
    expect(homelessAfter({ home: FLAT, work: SHOP }, -6), "with work").toBeLessThanOrEqual(1);
  });

  // mutation: sed -i 's/const home = works || purse >= RENT ? /const home = purse > 99 ? /' src/game/ai/civilians/society-day.ts
  it("when she has none, then work or the rent put by gives her one again the next morning, and with neither she stays without", () => {
    expect(homelessAfter({ home: SHELTER, work: NO_PLACE }, 0), "with neither").toBeGreaterThan(DAYS - 5);
    expect(homelessAfter({ home: SHELTER, work: NO_PLACE }, RENT), "with the rent").toBe(0);
    expect(homelessAfter({ home: SHELTER, work: SHOP }, 0), "with work").toBeLessThanOrEqual(1);
  });
});

function metresToBench(x: number, z: number): number {
  let least = Infinity;
  for (let at = 0; at < map.benches.length; at += 2) least = Math.min(least, hypot2(map.benches[at]! - x, map.benches[at + 1]! - z));
  return least;
}

describe("given somebody with no home by a shop's door", () => {
  /** What she has got from an hour there with everybody else passing (`passing`) or at home, over ten afternoons. */
  function givenBy(passing: boolean): number {
    let got = 0;
    for (let day = 1; day <= 10; day++) {
      const state = createCityState(5, map, 60);
      const tick = tickOfHour(state, day, 15);
      const [asker, ...others] = stageByTrait(state, tick - 30, FLAT, TRAIT.generosity);
      if (passing) for (const other of others) stageResident(state, other, { place: SHOP, home: FLAT, tick: tick - 30 });
      stageResident(state, asker!, { place: SHOP, home: SHELTER, tick, dwell: 100, purpose: PURPOSE.askChange });
      state.ints[asker! * RESIDENT_INT_STRIDE + RESIDENT_INT.purse] = 0;
      endStreetStay(state, asker!, tick);
      got += purseOf(state, asker!);
    }
    return got;
  }

  // mutation: sed -i 's/^const GIVES = 0.7;/const GIVES = 0;/' src/game/ai/civilians/society-street.ts
  it("when people come to the door while she asks for change, then the kind ones give; when nobody does, she gets nothing", () => {
    expect(givenBy(true), "with people passing").toBeGreaterThan(5);
    expect(givenBy(false), "with nobody passing").toBe(0);
  });

  // mutation: sed -i 's/^    else if (purpose === PURPOSE.sleepRough) cueBench(state, resident, tick);/    else if (purpose === PURPOSE.sleepRough) void tick;/' src/game/ai/civilians/society-evenings.ts
  it("when she sets out for the park to sleep, then on the way she lies down on a bench, and is up again by the next noon", () => {
    const park = placeIn(map, PARK_NAME);
    let lay = 0;
    let farthest = 0;
    for (let day = 1; day <= 6; day++) {
      const state = createCityState(5, map, 60);
      const tick = tickOfHour(state, day, 23);
      const resident = state.cast.length;
      state.nextTick = tick + 1;
      stageResident(state, resident, { place: SHOP, home: SHELTER, tick, dwell: 1, nextDecision: tick + 1 });
      expect(planLeg(state, resident, tick, park, PURPOSE.sleepRough, 6 * TICKS_PER_GAME_HOUR), "a way there").toBe(true);
      EVENINGS.afterwards(state, resident, SHOP, tick);
      const out = new ActivityReading();
      let asleep = false;
      for (let at = tick + 1; at < tick + 13 * TICKS_PER_GAME_HOUR; at++) {
        computeTick(state, at);
        readActivity(state, resident, at / DECISION_HZ, out);
        asleep = out.code === ACTIVITY.asleep;
        if (!asleep) continue;
        lay++;
        farthest = Math.max(farthest, metresToBench(out.x, out.z));
      }
      expect(asleep, `day ${day}: still lying there at noon`).toBe(false);
    }
    expect(lay, "ticks asleep in six nights").toBeGreaterThan(6 * TICKS_PER_GAME_HOUR);
    expect(farthest, "from the nearest bench while asleep (m)").toBeLessThan(1);
  });

  // mutation: sed -i 's/looks: LOOKS.along, code: ACTIVITY.asleep, top: 0.12/looks: LOOKS.along, code: ACTIVITY.idle, top: 0/' src/game/ai/civilians/society-activity.ts
  it("when she sleeps there, then she lies beside the door, out of the way of whoever goes in", () => {
    const state = createCityState(5, map, 60);
    const tick = tickOfHour(state, 1, 23);
    const resident = state.cast.length;
    stageResident(state, resident, { place: SHOP, home: SHELTER, tick, dwell: 100, nextDecision: tick + 600, purpose: PURPOSE.sleepRough });
    const out = new ActivityReading();
    readActivity(state, resident, tick / DECISION_HZ, out);
    expect(out.code, "asleep").toBe(ACTIVITY.asleep);
    const { doorX, doorZ } = map.places[SHOP]!;
    expect(hypot2(out.x - doorX, out.z - doorZ), "from the door (m)").toBeGreaterThan(1.2);
  });
});
