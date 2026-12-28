import { describe, expect, it } from "vitest";
import { layOutLots } from "../../world/openworld/openworld-lots.ts";
import { buildOpenWorldMap } from "../../world/openworld/openworld-map.ts";
import { PLACE_KIND } from "../../world/openworld/walk-graph.ts";
import { workOutNeeds } from "./civilian-body.ts";
import { PLACE_NAMES } from "./civilian-cast.ts";
import { FLAG, HOURS_PER_GAME_DAY, NEED, NEED_COUNT, NO_PLACE, PURPOSE, RESIDENT_FLOAT, RESIDENT_FLOAT_STRIDE, RESIDENT_INT, SPECIES, TICKS_PER_GAME_DAY, TICKS_PER_GAME_HOUR } from "./civilian-constants.ts";
import { eatsMeanwhile } from "./civilian-plan.ts";
import { tickOfHour } from "./civilian-run.test-util.ts";
import { computeTick } from "./civilian-tick.ts";
import { weighNextDecision } from "./civilian-weighed.ts";
import { evolveNeeds } from "./needs.ts";
import { keepsLateHours, wakeTickOf } from "./society-awake.ts";
import { finishMeal } from "./society-meals.ts";
import { newCast, societyMap, type Cast } from "./society-scenes.test-util.ts";
import { createCityState } from "./society.ts";
import { decideAs, intAt, needsWith, placeIn, stageResident } from "./society.test-util.ts";

const NEED_NAMES = Object.keys(NEED);
const HOME = placeIn(societyMap, "Rowhome B2-1");
const SHOP = placeIn(societyMap, "Mifflin Mini Mart");
const BAR = placeIn(societyMap, PLACE_NAMES.bar);

/** One day of a city of 150 that has lived five, its people's needs read every ten game minutes. */
function dayOfNeeds() {
  const state = createCityState(7, buildOpenWorldMap(layOutLots()), 150);
  const from = tickOfHour(state, 5, 0);
  while (state.nextTick < from) computeTick(state, state.nextTick);
  const needs = new Float32Array(NEED_COUNT);
  const sums = new Float64Array(NEED_COUNT);
  const full = new Float64Array(HOURS_PER_GAME_DAY * NEED_COUNT);
  const readIn = new Float64Array(HOURS_PER_GAME_DAY);
  const isHungry = new Uint8Array(state.capacity);
  let read = 0;
  let spread = 0;
  let meals = 0;
  for (let into = 0; into < TICKS_PER_GAME_DAY; into++) {
    computeTick(state, from + into);
    if (into % (TICKS_PER_GAME_HOUR / 6) !== 0) continue;
    const hour = Math.floor(into / TICKS_PER_GAME_HOUR);
    for (let resident = 0; resident < state.capacity; resident++) {
      if (intAt(state, resident, RESIDENT_INT.alive) === 0 || intAt(state, resident, RESIDENT_INT.species) !== SPECIES.person) continue;
      workOutNeeds(state, resident, from + into, needs);
      read++;
      readIn[hour]!++;
      spread += Math.max(...needs) - Math.min(...needs);
      for (let need = 0; need < NEED_COUNT; need++) {
        sums[need]! += needs[need]!;
        if (needs[need]! >= 0.95) full[hour * NEED_COUNT + need]!++;
      }
      if (needs[NEED.food]! > 0.25) isHungry[resident] = 1;
      else if (needs[NEED.food]! < 0.1 && isHungry[resident] === 1) {
        isHungry[resident] = 0;
        meals++;
      }
    }
  }
  const people = read / (6 * HOURS_PER_GAME_DAY);
  const worst = NEED_NAMES.map((_, need) => Math.max(...Array.from(readIn, (count, hour) => full[hour * NEED_COUNT + need]! / count)));
  return { averages: Array.from(sums, (sum) => sum / read), worst, spread: spread / read, meals: meals / people };
}

describe("given a city of 150 on its sixth day", () => {
  // mutation: sed -i 's/^  return state.scratchNeeds\[NEED.food\]! >= HUNGRY \&\& /  return false \&\& /' src/game/ai/civilians/society-meals.ts
  it("when everybody's needs are read through the day, then none is over 0.6 on average or full for one in ten at any hour, people's own needs differ, and they eat two to three and a half times", () => {
    const { averages, worst, spread, meals } = dayOfNeeds();
    for (const [need, name] of NEED_NAMES.entries()) {
      expect(averages[need], `${name}: the day's average`).toBeLessThan(0.6);
      expect(averages[need], `control: ${name} rises before it is met`).toBeGreaterThan(0.1);
      expect(worst[need], `${name}: share of people with it full, in its worst hour`).toBeLessThan(0.1);
    }
    expect(spread, "somebody's most pressing need over her least").toBeGreaterThan(0.35);
    expect(meals, "times a day hunger is met").toBeGreaterThan(2);
    expect(meals, "times a day hunger is met").toBeLessThan(3.5);
  });
});

/** The scene's resident at `place` with a decision due and the others' needs calm: what she does and where. */
function decidesAt(hour: number, place: number, needs: Readonly<Record<number, number>>, stage: { work?: number; flags?: number } = {}): { cast: Cast; does: number; at: number } {
  const cast = newCast(hour);
  const { state, resident } = cast;
  // On a night she goes to bed in time.
  while (keepsLateHours(state, resident, cast.tick)) cast.tick += TICKS_PER_GAME_DAY;
  stageResident(state, resident, { place, home: HOME, tick: cast.tick, dwell: TICKS_PER_GAME_HOUR / 2, needs: needsWith(needs), ...stage });
  decideAs(state, resident, cast.tick, 0);
  return { cast, does: intAt(state, resident, RESIDENT_INT.legPurpose), at: intAt(state, resident, RESIDENT_INT.place) };
}

function hungerOf({ state, resident }: Cast, tick: number): number {
  workOutNeeds(state, resident, tick);
  return state.scratchNeeds[NEED.food]!;
}

describe("given somebody at home", () => {
  // mutation: sed -i 's/ (staysIn || canWait) / canWait /' src/game/ai/civilians/civilian-plan.ts
  it("when she is worn out and a little hungry at seven in the evening, then she eats there before she lies down and gets up fed; not hungry, she rests at once", () => {
    const { cast, does, at } = decidesAt(19, HOME, { [NEED.rest]: 1, [NEED.food]: 0.35 });
    expect([does, at].join("/"), "what she does, where").toBe([NEED.food, HOME].join("/"));
    expect(hungerOf(cast, intAt(cast.state, cast.resident, RESIDENT_INT.nextDecisionTick)), "her hunger as she gets up").toBeLessThan(0.05);
    expect(decidesAt(19, HOME, { [NEED.rest]: 1 }).does, "not hungry").toBe(NEED.rest);
  });

  // mutation: sed -i 's/ (staysIn || canWait) / staysIn /' src/game/ai/civilians/civilian-plan.ts
  it("when she wants company in the afternoon and is hungry, then she eats before she sets out; fed, she sets out at once", () => {
    const hungry = decidesAt(16, HOME, { [NEED.social]: 1, [NEED.food]: 0.65 });
    expect([hungry.does, hungry.at].join("/"), "hungry").toBe([NEED.food, HOME].join("/"));
    expect(decidesAt(16, HOME, { [NEED.social]: 1 }).at, "fed: where she is off to").not.toBe(HOME);
  });
});

describe("given somebody still out at one in the morning", () => {
  // mutation: sed -i 's/^    state.ints\[next\] = Math.min(state.ints\[next\]!, Math.max(state.ints\[base + RESIDENT_INT.arriveTick\]! + 1, wake));$//' src/game/ai/civilians/civilian-plan.ts
  it("when she goes home to bed, then she gets up at her own hour, however long the walk home was", () => {
    const walks = new Set<number>();
    for (const from of [PLACE_NAMES.bar, PLACE_NAMES.bodega, "Mifflin Mini Mart"]) {
      const { cast, at } = decidesAt(1, placeIn(societyMap, from), {});
      const { state, resident, tick } = cast;
      expect(at, `from ${from}: where she is off to`).toBe(HOME);
      expect(intAt(state, resident, RESIDENT_INT.nextDecisionTick), `from ${from}: the tick she gets up`).toBe(wakeTickOf(state, resident, tick));
      walks.add(intAt(state, resident, RESIDENT_INT.arriveTick) - tick);
    }
    expect(walks.size, "control: walks of different lengths").toBeGreaterThan(1);
  });
});

describe("given somebody at home who is to meet friends later", () => {
  // mutation: sed -i 's/ || ticks < dwellTicksOf(PLACE_KIND.food, 0) || !eatsFirst(state, resident)) return false;/ || !eatsFirst(state, resident)) return false;/' src/game/ai/civilians/civilian-plan.ts
  it("when she is hungry and has an hour, then she eats meanwhile; with ten minutes, or not hungry, she does not", () => {
    const eats = (hunger: number, minutes: number): boolean => {
      const { state, tick, resident } = newCast(18);
      stageResident(state, resident, { place: HOME, tick, needs: needsWith({ [NEED.food]: hunger }) });
      workOutNeeds(state, resident, tick);
      return eatsMeanwhile(state, resident, tick, (minutes * TICKS_PER_GAME_HOUR) / 60);
    };
    expect(eats(0.6, 60), "hungry, with an hour").toBe(true);
    expect(eats(0.6, 10), "hungry, with ten minutes").toBe(false);
    expect(eats(0.1, 60), "not hungry").toBe(false);
  });
});

describe("given somebody who goes home from a shop at eleven at night", () => {
  // mutation: sed -i '/destination === state.ints\[base + RESIDENT_INT.home\]) wakeToEat(state, resident);$/d' src/game/ai/civilians/civilian-plan.ts
  it("when she is hungry, then she eats as she comes in and goes to bed after it; when she is not, she goes straight to bed", () => {
    const { cast } = decidesAt(23, SHOP, { [NEED.rest]: 1, [NEED.food]: 0.8 });
    const { state, resident } = cast;
    const does: number[] = [];
    for (let count = 1; count <= 2; count++) {
      decideAs(state, resident, intAt(state, resident, RESIDENT_INT.nextDecisionTick), count);
      does.push(intAt(state, resident, RESIDENT_INT.legPurpose));
    }
    expect(does.join("/"), "at the door, then after that").toBe([NEED.food, NEED.rest].join("/"));
    const fed = decidesAt(23, SHOP, { [NEED.rest]: 1 }).cast;
    expect(intAt(fed.state, fed.resident, RESIDENT_INT.nextDecisionTick), "not hungry: the tick of her next decision, as she gets up").toBe(wakeTickOf(fed.state, fed.resident, fed.tick));
  });
});

describe("given somebody in a shop by day with nothing on her mind", () => {
  // mutation: sed -i 's/^  const isDone = place === NO_PLACE \&\& .*$/  const isDone = false;/' src/game/ai/civilians/civilian-plan.ts
  it("when her errand is done, then she goes home and does not hang about in it", () => {
    const { does, at } = decidesAt(12, SHOP, {});
    expect([does, at].join("/"), "what she does, where to").toBe([NEED.rest, HOME].join("/"));
  });
});

describe("given a stay of somebody whose needs are known", () => {
  const RATE = 0.1;
  /** The needs, all `before` and rising by `RATE` an hour, after a walk and a stay of so many hours that eases them as row `stay` says. */
  function needsAfter(before: number, walked: number, stayed: number, stay: number): Float32Array {
    const floats = new Float32Array(RESIDENT_FLOAT_STRIDE);
    floats.fill(before, RESIDENT_FLOAT.needs, RESIDENT_FLOAT.needs + NEED_COUNT);
    floats.fill(RATE, RESIDENT_FLOAT.rates, RESIDENT_FLOAT.rates + NEED_COUNT);
    const needs = new Float32Array(NEED_COUNT);
    evolveNeeds(floats, 0, 0, walked * TICKS_PER_GAME_HOUR, (walked + stayed) * TICKS_PER_GAME_HOUR, stay, needs);
    return needs;
  }

  // mutation: sed -i 's/  return since < untilLunch ? before + since : (since - untilLunch) % LUNCH_HUNGER;/  return Math.min(1, before + since);/' src/game/ai/civilians/needs.ts
  it("when she is at work until she is hungry, then she has her lunch there and is hungry by the end of the shift as after any meal", () => {
    expect(needsAfter(0.4, 0, 1, PLACE_KIND.work)[NEED.food], "an hour into it, before lunch").toBeCloseTo(0.5, 5);
    expect(needsAfter(0.4, 0, 3, PLACE_KIND.work)[NEED.food], "an hour after lunch").toBeCloseTo(0.1, 5);
  });

  // mutation: sed -i 's/const onArrival = Math.min(1, \(.*\));$/const onArrival = \1;/' src/game/ai/civilians/needs.ts
  it("when she comes starving to a meal from a walk of five hours, then the one meal is enough: what the walk added over full is no debt", () => {
    expect(needsAfter(1, 5, 0.5, PLACE_KIND.food)[NEED.food], "after half an hour at the table").toBeLessThan(0.01);
  });
});

describe("given two people who are the same but for where they stand in life", () => {
  /** Her needs three hours into a stay at home that began with all of them at 0.9. */
  function atHome(stage: { work?: number; age?: number; flags?: number }, housemates = 0): Float32Array {
    const { state, tick, resident } = newCast(12);
    stageResident(state, resident, { place: HOME, tick, dwell: 3 * TICKS_PER_GAME_HOUR, needs: Array.from({ length: NEED_COUNT }, () => 0.9), ...stage });
    state.occupants[HOME] = 1 + housemates;
    const needs = new Float32Array(NEED_COUNT);
    workOutNeeds(state, resident, tick, needs);
    return needs;
  }

  // mutation: sed -i '/^  if (intAt(state, resident, RESIDENT_INT.work) === NO_PLACE || .*out\[NEED.work\] = 0;$/d' src/game/ai/civilians/civilian-body.ts
  it("when one has a job and the other has none or is laid off, then only the one has work due", () => {
    expect(atHome({ work: SHOP })[NEED.work], "with a job").toBeCloseTo(0.9, 5);
    expect(atHome({ work: NO_PLACE })[NEED.work], "with none").toBe(0);
    expect(atHome({ work: SHOP, flags: FLAG.laidOff })[NEED.work], "laid off").toBe(0);
  });

  // mutation: sed -i 's/ < ALONE_AGE) out\[NEED.errand\] = 0;/ < 0) out[NEED.errand] = 0;/' src/game/ai/civilians/civilian-body.ts
  it("when one is grown up and the other a small child, then only the grown-up has errands due", () => {
    expect(atHome({ age: 30 })[NEED.errand], "grown up").toBeCloseTo(0.9, 5);
    expect(atHome({ age: 6 })[NEED.errand], "a child of six").toBe(0);
  });

  // mutation: sed -i 's/ \&\& state.occupants\[place\]! < 2 ? STAY.homeAlone : kind;/ ? STAY.homeAlone : kind;/' src/game/ai/civilians/civilian-body.ts
  it("when one lives with others and the other alone, then the one is less lonely after an afternoon at home and has had less quiet", () => {
    const [alone, together] = [atHome({}), atHome({}, 2)];
    expect(together[NEED.social]!, "lonely, with housemates").toBeLessThan(alone[NEED.social]! - 0.1);
    expect(together[NEED.solitude]!, "wanting quiet, with housemates").toBeGreaterThan(alone[NEED.solitude]! + 0.1);
  });
});

describe("given somebody hungry in a bar with a cook at work", () => {
  /** Her hunger as she gets up from what she came for at `hour`. */
  function hungerAfter(hour: number, purpose: number): number {
    const cast = newCast(hour);
    const { state, tick, resident } = cast;
    state.headcount[BAR] = 1;
    stageResident(state, resident, { place: BAR, home: HOME, tick, purpose, needs: needsWith({ [NEED.food]: 0.8 }) });
    finishMeal(state, resident, tick + TICKS_PER_GAME_HOUR);
    return hungerOf(cast, tick + TICKS_PER_GAME_HOUR);
  }

  // mutation: sed -i 's/  if (purpose === NEED.social || purpose === PURPOSE.drink) {/  if (purpose === -1) {/' src/game/ai/civilians/society-meals.ts
  it("when she came for a drink or for company while the kitchen cooks, then she has eaten too; after it closed she has not", () => {
    expect(hungerAfter(18, PURPOSE.drink), "a drink at six").toBeLessThan(0.05);
    expect(hungerAfter(18, NEED.social), "company at six").toBeLessThan(0.05);
    expect(hungerAfter(23, PURPOSE.drink), "a drink at eleven").toBeGreaterThan(0.7);
  });
});

describe("given a hungry guest at an artist's show", () => {
  // mutation: sed -i '/^  if (PARTIES.has(purpose)) return STAY.party;$/d' src/game/ai/civilians/civilian-body.ts
  it("when she has been there for an hour, then what was handed round has fed her and she has had company", () => {
    const cast = newCast(18);
    stageResident(cast.state, cast.resident, { place: SHOP, home: HOME, tick: cast.tick, purpose: PURPOSE.artShow, needs: needsWith({ [NEED.food]: 0.8, [NEED.social]: 0.8 }) });
    expect(hungerOf(cast, cast.tick + TICKS_PER_GAME_HOUR), "hunger").toBeLessThan(0.05);
    expect(cast.state.scratchNeeds[NEED.social], "lonely").toBeLessThan(0.3);
  });
});

describe("given a drinker on her way out of work", () => {
  // mutation: sed -i 's/ : 1 - starving;$/ : 1;/' src/game/ai/civilians/society-table.ts
  it("when she is starving, then the drink is worth less than half of what it is to her fed", () => {
    const worth = (hunger: number): number => {
      const { state, tick, resident } = newCast(18);
      stageResident(state, resident, { place: SHOP, home: HOME, work: SHOP, tick, dwell: 4 * TICKS_PER_GAME_HOUR, flags: FLAG.drinker, needs: needsWith({ [NEED.rest]: 0.5, [NEED.food]: hunger }) });
      return weighNextDecision(state, resident).find((option) => option.purpose === PURPOSE.drink)!.score;
    };
    expect(worth(0.1), "control: she thinks of it").toBeGreaterThan(0);
    expect(worth(0.95) / worth(0.1), "starving over fed").toBeLessThan(0.5);
  });
});
