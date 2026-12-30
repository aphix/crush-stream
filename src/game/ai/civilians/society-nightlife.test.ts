import { describe, expect, it } from "vitest";
import { ACTIVITY } from "./civilian-activity.ts";
import { drunkOf } from "./civilian-body.ts";
import { PLACE_NAMES } from "./civilian-cast.ts";
import { DECISION_HZ, NEWS, NO_PLACE, PURPOSE, RESIDENT_FLOAT, RESIDENT_FLOAT_STRIDE, RESIDENT_INT, RESIDENT_INT_STRIDE } from "./civilian-constants.ts";
import { computeTick } from "./civilian-tick.ts";
import { ActivityReading, readActivity } from "./society-activity.ts";
import { CUE, setCue } from "./society-cues.ts";
import { bondOf } from "./society-friends.ts";
import { putNews } from "./society-rumors.ts";
import { newCast, societyMap } from "./society-scenes.test-util.ts";
import { intAt, placeIn, stageResident } from "./society.test-util.ts";

const BAR = placeIn(societyMap, PLACE_NAMES.bar);
const HOME = placeIn(societyMap, "Rowhome A1-1");
const NEXT_DOOR = placeIn(societyMap, "Rowhome A1-2");
const LATE_EVENING = 21;

/** Two guests in a bar, the first about to buy a round, with somebody under age in there and a neighbour at home; everybody weighs the same. */
function barWithRound() {
  const cast = newCast(LATE_EVENING);
  const { state, tick, resident: payer, neighbour: guest, victim: child } = cast;
  const absent = child + 1;
  const stay = { tick, nextDecision: tick + 400, purpose: PURPOSE.drink };
  stageResident(state, payer, { ...stay, place: BAR, home: HOME });
  stageResident(state, guest, { ...stay, place: BAR, home: NEXT_DOOR });
  stageResident(state, child, { ...stay, place: BAR, home: NEXT_DOOR, age: 14 });
  stageResident(state, absent, { ...stay, place: NEXT_DOOR, purpose: 0 });
  for (const person of [payer, guest, child, absent]) state.floats[person * RESIDENT_FLOAT_STRIDE + RESIDENT_FLOAT.weight] = 0.5;
  setCue(state, payer, CUE.shots, tick);
  state.nextTick = tick;
  return { state, tick, payer, guest, child, absent };
}

describe("given a guest who buys the whole bar a round", () => {
  // mutation: sed -i 's/    drink(state, guest, 1, tick);/    drink(state, guest, 2, tick);/' src/game/ai/civilians/society-nightlife.ts
  it("when the round comes, then each guest and the payer have had exactly one drink, and neither a child nor somebody at home has", () => {
    const { state, tick, payer, guest, child, absent } = barWithRound();
    computeTick(state, tick);
    // One drink makes somebody of the usual weight a tenth drunk.
    for (const person of [payer, guest]) expect(drunkOf(state, person, tick), `guest ${person}`).toBeCloseTo(0.1, 5);
    for (const person of [child, absent]) expect(drunkOf(state, person, tick), `not served: ${person}`).toBe(0);
    computeTick(state, tick + 1);
    expect(drunkOf(state, guest, tick), "a tick later: no second drink").toBeLessThan(0.11);
  });

  it("when the round comes, then the guest raises a glass and likes the payer more", () => {
    const { state, tick, payer, guest } = barWithRound();
    computeTick(state, tick);
    const reading = new ActivityReading();
    readActivity(state, guest, tick / DECISION_HZ + 1, reading);
    expect(intAt(state, guest, RESIDENT_INT.act), "what the guest does").toBe(ACTIVITY.cheers);
    expect(bondOf(state, guest, payer), "how much the guest likes the payer").toBeGreaterThan(0);
    expect(bondOf(state, payer, guest), "how much the payer likes the guest").toBe(0);
  });
});

describe("given a woman and a man on their own in a bar, she out to meet somebody", () => {
  // mutation: sed -i 's/ || opinionOf(state, resident, other, tick) === "bad") continue;/) continue;/' src/game/ai/civilians/society-nightlife.ts
  it("when she has heard something bad of him, then she leaves him be; with something good or nothing heard they get talking or he turns her down", () => {
    const talked = (news: number | null): boolean => {
      const { state, tick, payer: woman, guest: man } = barWithRound();
      for (const [at, person] of [woman, man].entries()) {
        state.ints[person * RESIDENT_INT_STRIDE + RESIDENT_INT.gender] = at;
        state.ints[person * RESIDENT_INT_STRIDE + RESIDENT_INT.partner] = NO_PLACE;
      }
      if (news !== null) putNews(state, news, man, NO_PLACE, tick, woman);
      const before = intAt(state, woman, RESIDENT_INT.historyHead);
      setCue(state, woman, CUE.flirt, tick);
      computeTick(state, tick);
      return intAt(state, woman, RESIDENT_INT.historyHead) > before;
    };
    expect(talked(null), "nothing heard").toBe(true);
    expect(talked(NEWS.promoted), "something good").toBe(true);
    expect(talked(NEWS.shoplifted), "something bad").toBe(false);
  });
});
