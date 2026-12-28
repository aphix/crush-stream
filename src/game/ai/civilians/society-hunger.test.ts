import { describe, expect, it } from "vitest";
import { layOutLots } from "../../world/openworld/openworld-lots.ts";
import { buildOpenWorldMap } from "../../world/openworld/openworld-map.ts";
import { PLACE_NAMES } from "../../world/openworld/openworld-programme.ts";
import { NEED, NEED_COUNT, NO_PLACE, PURPOSE, RESIDENT_INT, RESIDENT_INT_STRIDE, TICKS_PER_GAME_HOUR } from "./civilian-constants.ts";
import { workOutNeeds } from "./civilian-body.ts";
import { historyLines } from "./civilian-mood.ts";
import { chooseByUtility } from "./civilian-plan.ts";
import { tickOfHour } from "./civilian-run.test-util.ts";
import type { CityState } from "./civilian-state.ts";
import { TRAIT } from "./civilian-traits.ts";
import { ladderShare, rungOf } from "./needs.ts";
import { bondOf, clearFriends } from "./society-friends.ts";
import { closingKitchen, endHungryStay, wantsCell } from "./society-hunger.ts";
import { intAt, needsWith, placeIn, stageByTrait, stageResident } from "./society.test-util.ts";
import { createCityState } from "./society.ts";
import { mulberry32 } from "../../world/placements.ts";

const map = buildOpenWorldMap(layOutLots());
const SHELTER = placeIn(map, PLACE_NAMES.shelter);
const HOME = placeIn(map, "938 Morris St");
const SHOP = placeIn(map, PLACE_NAMES.bodega);
const BAR = placeIn(map, PLACE_NAMES.bar);
/** The bars stop cooking at nine in the evening. */
const LAST_ORDERS = 20;

function put(state: CityState, resident: number, fields: Readonly<Record<number, number>>): void {
  for (const [field, value] of Object.entries(fields)) state.ints[resident * RESIDENT_INT_STRIDE + Number(field)] = value;
}

const hungerOf = (state: CityState, resident: number, tick: number): number => {
  workOutNeeds(state, resident, tick);
  return state.scratchNeeds[NEED.food]!;
};

describe("given the needs of somebody with no home", () => {
  // mutation: sed -i 's/if (RUNGS\[below\]! < rung) share/if (RUNGS[below]! < 0) share/' src/game/ai/civilians/needs.ts
  it("when each is weighed, then food and sleep always count, and for more than to others, and company, work and errands only as far as what stands below them is met", () => {
    const share = (needs: Readonly<Record<number, number>>, need: number): number => ladderShare(Float32Array.from({ length: NEED_COUNT }, (_, at) => needs[at] ?? 0.2), rungOf(need));
    const starving = { [NEED.food]: 1 };
    expect([NEED.food, NEED.rest].map((need) => share(starving, need)).join(), "food and sleep while starving").toBe("1.7,1.7");
    expect([NEED.solitude, NEED.social, NEED.work, NEED.errand].map((need) => share(starving, need)).join(), "a quiet corner, company, work, errands while starving").toBe("0,0,0,0");
    expect(share({}, NEED.work), "work with everything below met").toBe(1);
    expect(share({ [NEED.food]: 0.7 }, NEED.social), "company when rather hungry").toBeGreaterThan(0.2);
    expect(share({ [NEED.food]: 0.7 }, NEED.social), "company when rather hungry").toBeLessThan(0.8);
  });
});

/** How often in 60 decisions at `hour` somebody living at `home` with `needs` goes for each purpose; `inBins`: the pieces in every bin. */
function choices(home: number, hour: number, needs: Readonly<Record<number, number>>, purse = 0, inBins = 0): Map<number, number> {
  const count = new Map<number, number>();
  for (let day = 1; day <= 60; day++) {
    const state = createCityState(5, map, 60);
    const tick = tickOfHour(state, 3, hour);
    const one = state.cast.length;
    stageResident(state, one, { place: SHOP, home, tick, needs: needsWith(needs) });
    put(state, one, { [RESIDENT_INT.purse]: purse });
    state.headcount[SHOP] = 2;
    state.litter.ints.fill(inBins, state.litter.binBase, state.litter.pieceBase);
    workOutNeeds(state, one, tick);
    chooseByUtility(state, one, SHOP, tick, hour, mulberry32(day));
    count.set(state.chosenPurpose, (count.get(state.chosenPurpose) ?? 0) + (state.chosenPlace === NO_PLACE ? 0 : 1));
  }
  return count;
}

describe("given somebody by the bodega's door", () => {
  const HUNGRY = { [NEED.food]: 0.95, [NEED.social]: 1 };

  // mutation: sed -i 's/ \* (homeless ? ladderShare(state.scratchNeeds, rungOf(need)) : 1);/;/' src/game/ai/civilians/civilian-plan.ts
  it("when she has no home and is starving, then she never goes for company at seven in the evening; fed, she does", () => {
    expect(choices(SHELTER, 19, HUNGRY).get(NEED.social) ?? 0, "of 60, starving with no home").toBe(0);
    expect(choices(SHELTER, 19, { [NEED.social]: 1 }).get(NEED.social) ?? 0, "of 60, fed with no home").toBeGreaterThan(5);
  });

  // mutation: sed -i 's/need: NEED.food, needLevel: 0.75, strength: 1.2/need: NEED.food, needLevel: 9, strength: 1.2/' src/game/ai/civilians/society-table.ts
  it("when she has no home, no money and is starving, then she steals food from the shop now and then; fed, or with a home, she does not", () => {
    expect(choices(SHELTER, 15, HUNGRY).get(PURPOSE.shoplift) ?? 0, "of 60, starving with no home").toBeGreaterThan(5);
    expect(choices(SHELTER, 15, { [NEED.food]: 0.3 }).get(PURPOSE.shoplift) ?? 0, "of 60, fed with no home").toBe(0);
    expect(choices(HOME, 15, HUNGRY).get(PURPOSE.shoplift) ?? 0, "of 60, starving with a home").toBe(0);
  });

  // mutation: sed -i 's/ || ints\[binBase + bin\]! < BIN_HAS_FOOD) continue;/) return NO_PLACE;/' src/game/ai/civilians/society-litter.ts
  it("when she has no home and is starving with something in the bins, then she eats out of one now and then, and not when they are empty", () => {
    expect(choices(SHELTER, 10, HUNGRY, 0, 6).get(PURPOSE.binFood) ?? 0, "of 60 with full bins").toBeGreaterThan(5);
    expect(choices(SHELTER, 10, HUNGRY).get(PURPOSE.binFood) ?? 0, "of 60 with empty ones").toBe(0);
  });

  // mutation: sed -i 's/isHourIn(hour, SOUP_HOURS\[0\], SOUP_HOURS\[1\])) state.chosenPlace = state.index.shelter;/false) state.chosenPlace = state.index.shelter;/' src/game/ai/civilians/civilian-plan.ts
  it("when it is six in the evening and she has no home and no money, then she goes for the soup at the shelter", () => {
    expect(choices(SHELTER, 18, { [NEED.food]: 0.95 }).get(NEED.food) ?? 0, "of 60 for a meal at six").toBeGreaterThan(20);
    expect(choices(SHELTER, 11, { [NEED.food]: 0.95 }).get(NEED.food) ?? 0, "of 60 for a meal at eleven, with nothing to pay it with").toBe(0);
  });
});

/** Somebody with no home by the bar's door in its kitchen's last hour, waiting since a quarter of an hour, and the only one at work there: the most or the least generous of the city. */
function atTheKitchen(generous: boolean) {
  const state = createCityState(5, map, 60);
  const tick = tickOfHour(state, 3, LAST_ORDERS) + TICKS_PER_GAME_HOUR / 2;
  const people = stageByTrait(state, tick - 3 * TICKS_PER_GAME_HOUR, HOME, TRAIT.generosity);
  const cook = generous ? people.at(-1)! : people[0]!;
  const guest = people[people.length >> 1]!;
  stageResident(state, cook, { place: BAR, home: HOME, work: BAR, tick, dwell: 4 * TICKS_PER_GAME_HOUR, nextDecision: tick + 4 * TICKS_PER_GAME_HOUR, purpose: NEED.work });
  stageResident(state, guest, { place: BAR, home: SHELTER, tick, dwell: 30, purpose: PURPOSE.leftovers, needs: needsWith({ [NEED.food]: 0.9 }) });
  // With four closer friends already, neither has room for a new acquaintance.
  for (const who of [cook, guest]) clearFriends(state, who);
  return { state, tick, cook, guest };
}

describe("given somebody with no home and three coins who comes to a door that is shut", () => {
  /** Her hunger and coins before and after the visit, with `stay` ticks of it. */
  function visit(purpose: number, stay: number): string {
    const state = createCityState(5, map, 60);
    const tick = tickOfHour(state, 3, 12);
    const one = state.cast.length;
    stageResident(state, one, { place: SHOP, home: SHELTER, tick, dwell: stay, purpose, needs: needsWith({ [NEED.food]: 0.9 }) });
    put(state, one, { [RESIDENT_INT.purse]: 3 });
    const before = hungerOf(state, one, tick);
    endHungryStay(state, one, tick);
    return `${hungerOf(state, one, tick) < before - 0.1 ? "fed" : "hungry"}, ${intAt(state, one, RESIDENT_INT.purse)} coins`;
  }

  // mutation: sed -i 's/ || intAt(state, resident, RESIDENT_INT.arriveTick) >= tick) return;/) return;/' src/game/ai/civilians/society-hunger.ts
  it("when she turns round on the spot, then a meal costs her nothing and stealing one fills nobody; let in, she pays for the one and eats of the other", () => {
    expect([visit(NEED.food, 0), visit(PURPOSE.shoplift, 0)].join(" | "), "turned away: to buy, to steal").toBe("hungry, 3 coins | hungry, 3 coins");
    expect(visit(NEED.food, 30), "let in to buy").toContain("1 coins");
    expect(visit(PURPOSE.shoplift, 30), "let in to steal").toBe("fed, 3 coins");
  });
});

describe("given somebody with no home who waits by a kitchen's door at its last hour", () => {
  // mutation: sed -i 's/^const KIND = 0.55;/const KIND = 9;/' src/game/ai/civilians/society-hunger.ts
  it("when the cook is a generous one, then she eats well, both remember it, and they know each other better after", () => {
    const { state, tick, cook, guest } = atTheKitchen(true);
    const before = hungerOf(state, guest, tick);
    endHungryStay(state, guest, tick);
    expect(hungerOf(state, guest, tick), `hunger after, ${before.toFixed(2)} before`).toBeLessThan(before - 0.6);
    expect(historyLines(state, guest)[0], "her newest line").toContain("was given something to eat by");
    expect(historyLines(state, cook)[0], "the cook's newest line").toContain("what the kitchen had left");
    expect(bondOf(state, guest, cook), "how well she knows the cook").toBeGreaterThan(0);
    expect(bondOf(state, cook, guest), "how well the cook knows her").toBeGreaterThan(0);
  });

  // mutation: sed -i 's/^    if (kind < most) continue;$//' src/game/ai/civilians/society-hunger.ts
  it("when the cook is a mean one, then she gets nothing, and nobody sends her there", () => {
    const { state, tick, guest } = atTheKitchen(false);
    const before = hungerOf(state, guest, tick);
    endHungryStay(state, guest, tick);
    expect(hungerOf(state, guest, tick), "hunger after").toBe(before);
    expect(closingKitchen(state, guest, BAR, tick), "a kitchen that gives").toBe(NO_PLACE);
  });

  // mutation: sed -i 's/^  return cooks(hour) \&\& !cooks((hour + 1) % HOURS_PER_GAME_DAY);/  return cooks(hour);/' src/game/ai/civilians/society-hunger.ts
  it("when it is asked for by the hour, then the kitchen gives in its last hour and not before", () => {
    const { state, tick, guest } = atTheKitchen(true);
    expect(closingKitchen(state, guest, BAR, tick), "in the last hour").toBe(BAR);
    expect(closingKitchen(state, guest, BAR, tick - 2 * TICKS_PER_GAME_HOUR), "two hours before").toBe(NO_PLACE);
  });
});

describe("given a hundred who are asked by the police to come along", () => {
  // mutation: sed -i 's/  return isHomeless(state, resident) \&\& intAt/  return intAt/' src/game/ai/civilians/society-hunger.ts
  it("when they have no home and know a cell from before, then most do not mind; nobody with a home or who was never in one says so", () => {
    const state = createCityState(5, map, 60);
    const one = state.cast.length;
    const willing = (home: number, holds: number): number => {
      stageResident(state, one, { place: SHOP, home, tick: 0 });
      put(state, one, { [RESIDENT_INT.holds]: holds });
      return Array.from({ length: 100 }, (_, at) => wantsCell(state, one, (at + 0.5) / 100)).filter(Boolean).length;
    };
    expect(willing(SHELTER, 2), "with no home, held before").toBe(70);
    expect([willing(SHELTER, 0), willing(HOME, 2)].join(), "never held; with a home").toBe("0,0");
  });
});
