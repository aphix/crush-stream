import { describe, expect, it } from "vitest";
import { HELD, heldItem, isTasted } from "../../world/openworld/held-items.ts";
import { PLACE_NAMES } from "./civilian-cast.ts";
import { NEED, NEVER_TICK, PURPOSE, RESIDENT_INT, RESIDENT_INT_STRIDE } from "./civilian-constants.ts";
import { heldOf } from "./civilian-held.ts";
import { LITTER } from "./litter-table.ts";
import { newCast } from "./society-scenes.test-util.ts";
import { COFFEE_SHOP, PIZZA, placeIn, stageResident } from "./society.test-util.ts";

const EVENING = 20;
const POURED: ReadonlySet<number> = new Set([HELD.glass, HELD.bottle, HELD.cocktail, HELD.tumbler, HELD.shot]);

type Stay = { place: string; purpose: number; age?: number };

/** Everybody of the neighbourhood in a seat of a place since a while, each asked what is in his hand now and a minute later. */
function handsAt({ place, purpose, age }: Stay): { now: number[]; later: number[] } {
  const { state, tick, resident } = newCast(EVENING);
  const at = placeIn(state.map, place);
  const people = Array.from({ length: state.capacity - resident }, (_, one) => resident + one);
  for (const one of people) {
    stageResident(state, one, { place: at, home: 0, tick, dwell: 100, nextDecision: tick + 400, purpose, age });
    state.ints[one * RESIDENT_INT_STRIDE + RESIDENT_INT.seat] = 0;
  }
  return { now: people.map((one) => heldOf(state, one, tick)), later: people.map((one) => heldOf(state, one, tick + 120)) };
}

describe("given the guests of a bar and of a coffee shop in their seats", () => {
  // mutation: sed -i 's/^  return drinkOf(state, resident, venue, tick);/  return HELD.cup;/' src/game/ai/civilians/civilian-held.ts
  it("when each at the bar is looked at, then everybody has a beer, a bottle, a cocktail, a whiskey or a shot, each of them is seen, and he has the same a minute later", () => {
    const { now, later } = handsAt({ place: PLACE_NAMES.bar, purpose: PURPOSE.drink });
    expect(now.length, "guests").toBeGreaterThan(40);
    expect(now.filter((held) => !POURED.has(held)), "hands with anything else in them").toHaveLength(0);
    expect(new Set(now).size, "kinds of drink").toBe(POURED.size);
    expect(now.filter((held, at) => held !== later[at]), "guests whose drink became another").toHaveLength(0);
  });

  // mutation: sed -i 's/^  if (venue === VENUE.coffee) return HELD.cup;/  if (venue === VENUE.coffee) return HELD.glass;/' src/game/ai/civilians/civilian-meal.ts
  it("when each at the coffee shop is looked at, then everybody has a coffee and nobody a drink from a bar", () => {
    const { now } = handsAt({ place: COFFEE_SHOP, purpose: PURPOSE.coffee });
    expect(now.length, "guests").toBeGreaterThan(40);
    expect(now.filter((held) => held !== HELD.cup), "hands with anything else in them").toHaveLength(0);
  });

  // mutation: sed -i 's/ < DRINKING_AGE) return HELD.soda;/ < 0) return HELD.soda;/' src/game/ai/civilians/civilian-meal.ts
  it("when the guests of the bar are nineteen, then they have sodas", () => {
    const { now } = handsAt({ place: PLACE_NAMES.bar, purpose: PURPOSE.nightOut, age: 19 });
    expect(now.length, "guests").toBeGreaterThan(40);
    expect(now.filter((held) => held !== HELD.soda), "hands with anything else in them").toHaveLength(0);
  });

  // mutation: sed -i 's/^  if (purpose === NEED.work || /  if (/' src/game/ai/civilians/civilian-held.ts
  it("when the staff of the bar are looked at, then none of them has a drink", () => {
    const { now } = handsAt({ place: PLACE_NAMES.bar, purpose: NEED.work });
    expect(now.length, "staff").toBeGreaterThan(40);
    expect(now.filter((held) => isTasted(held)), "drinks").toHaveLength(0);
  });
});

describe("given somebody who has bought a soda at the pizza place and walks home with it", () => {
  // mutation: sed -i 's/ ? carriedAlong(state, resident, tick) : / ? HELD.none : /' src/game/ai/civilians/civilian-held.ts
  it("when he is on his way, then it is in his hand until he is done with it", () => {
    const { state, tick, resident } = newCast(EVENING);
    stageResident(state, resident, { place: 0, home: 0, tick, nextDecision: tick + 400, purpose: NEED.rest });
    const base = resident * RESIDENT_INT_STRIDE;
    state.ints[base + RESIDENT_INT.fromPlace] = placeIn(state.map, PIZZA);
    state.ints[base + RESIDENT_INT.arriveTick] = tick + 200;
    state.ints[base + RESIDENT_INT.asideTick] = 0;
    state.ints[base + RESIDENT_INT.handWhat] = LITTER.soda + 1;
    state.ints[base + RESIDENT_INT.handTick] = tick + 100;
    expect(heldOf(state, resident, tick + 1), "as he comes out of the door").toBe(HELD.none);
    expect(heldOf(state, resident, tick + 50), "on his way").toBe(HELD.soda);
    expect(heldOf(state, resident, tick + 100), "once he is done with it").not.toBe(HELD.soda);
    state.ints[base + RESIDENT_INT.handTick] = NEVER_TICK;
    expect(heldOf(state, resident, tick + 50), "control: with nothing bought").not.toBe(HELD.soda);
  });
});

describe("given everything that is eaten or drunk", () => {
  // mutation: sed -i 's/throwSpeed: 9, litter: "soda" }/throwSpeed: 9, litter: null }/' src/game/world/openworld/held-items.ts
  it("when what is left of each is asked for, then it is a kind of litter, but for the glasses and the forks, which are the house's, and a cone, of which nothing is left", () => {
    const none = new Set<number>([HELD.glass, HELD.cocktail, HELD.tumbler, HELD.shot, HELD.fork, HELD.cone]);
    const tasted = Object.entries(HELD).filter(([, id]) => isTasted(id));
    expect(tasted.length, "things to eat or drink").toBeGreaterThan(none.size);
    for (const [name, id] of tasted) {
      const { litter } = heldItem(id);
      expect(litter === null, `${name} is no litter`).toBe(none.has(id));
      if (litter !== null) expect(LITTER[litter], `${name}'s litter`).toBeGreaterThanOrEqual(0);
    }
  });
});
