import { describe, expect, it } from "vitest";
import { FLAG, NEED, NO_PLACE, PURPOSE, RESIDENT_INT, SPECIES, TICKS_PER_GAME_DAY } from "./civilian-constants.ts";
import { answerDigest, stateDigest } from "./civilian-run.test-util.ts";
import type { CityState } from "./civilian-state.ts";
import { computeTick } from "./civilian-tick.ts";
import { weighLastDecision } from "./civilian-weighed.ts";
import { societyMap } from "./society-scenes.test-util.ts";
import { createCityState } from "./society.ts";
import { intAt } from "./society.test-util.ts";

const SEED = 5;
const PEOPLE = 60;
/** Everybody is asked this often (ticks): each decision of the day is asked about at least once while it lasts. */
const ASK_EVERY = 40;
/** Of the walks chosen by a need or a row, the least share whose replay puts the same walk first: other people's decisions of the same tick move the town a little. */
const AGREE_SHARE = 0.95;

/** A city's day, tick by tick: every answer's digest and the state it ends in. `ask`: everybody is asked what they weighed, over and over. */
function liveADay(ask: boolean): { answers: string; end: string; weighed: number } {
  const state = createCityState(SEED, societyMap, PEOPLE);
  const answers: string[] = [];
  let weighed = 0;
  while (state.nextTick < TICKS_PER_GAME_DAY) {
    answers.push(answerDigest(computeTick(state, state.nextTick)));
    if (!ask || state.nextTick % ASK_EVERY !== 0) continue;
    for (let resident = 0; resident < state.capacity; resident++) weighed += weighLastDecision(state, resident).length;
  }
  return { answers: answers.join(), end: stateDigest(state), weighed };
}

/** Whether `resident` walks where her own choice sent her: not a shift that was due, a visit that called her out, others she goes along with, a hand she is led by, a way home from a shut place, a dog that has to go out, a stray she feeds, or a named resident's story. */
function walksByChoice(state: CityState, resident: number): boolean {
  if (intAt(state, resident, RESIDENT_INT.species) !== SPECIES.person || (intAt(state, resident, RESIDENT_INT.flags) & FLAG.cast) !== 0 || intAt(state, resident, RESIDENT_INT.pathCount) === 0) return false;
  if (intAt(state, resident, RESIDENT_INT.groupLead) !== NO_PLACE || intAt(state, resident, RESIDENT_INT.guardian) !== NO_PLACE) return false;
  const purpose = intAt(state, resident, RESIDENT_INT.legPurpose);
  return purpose !== NEED.work && purpose !== NEED.rest && purpose !== PURPOSE.flee && purpose !== PURPOSE.walkDog && purpose !== PURPOSE.seekStray;
}

/** Of two days' walks by choice, how many there were and how many have their own purpose and place first when they are weighed again at once. */
function replayTwoDays(): { walks: number; agree: number } {
  const state = createCityState(SEED, societyMap, PEOPLE);
  const tally = { walks: 0, agree: 0 };
  while (state.nextTick < 2 * TICKS_PER_GAME_DAY) {
    const tick = state.nextTick;
    const { residents } = computeTick(state, tick);
    for (const resident of residents) {
      if (!walksByChoice(state, resident) || intAt(state, resident, RESIDENT_INT.departTick) < tick) continue;
      const best = weighLastDecision(state, resident)[0];
      tally.walks++;
      if (best?.purpose === intAt(state, resident, RESIDENT_INT.legPurpose) && best.place === intAt(state, resident, RESIDENT_INT.place)) tally.agree++;
    }
  }
  return tally;
}

describe("given a city that lives a day", () => {
  // mutation: sed -i 's/^    state.weighing = null;/    state.weighing = null; state.ints[resident * RESIDENT_INT_STRIDE + RESIDENT_INT.decisionCount]!++;/' src/game/ai/civilians/civilian-weighed.ts
  it("when everybody is asked over and over what they weighed, then every tick of the day and the rows it ends in are what they are when nobody is asked", () => {
    const left = liveADay(false);
    const asked = liveADay(true);
    expect(asked.weighed, "options weighed again").toBeGreaterThan(PEOPLE);
    expect(asked.answers === left.answers, "every tick's answer").toBe(true);
    expect(asked.end, "the rows at the day's end").toBe(left.end);
  });

  // mutation: sed -i 's/return weigh(state, resident, decisions - 1,/return weigh(state, resident, decisions,/' src/game/ai/civilians/civilian-weighed.ts
  it("when somebody who has just set out is asked what she weighed, then where she goes comes first", () => {
    const { walks, agree } = replayTwoDays();
    expect(walks, "walks by choice in the two days").toBeGreaterThan(PEOPLE);
    expect(agree / walks, `share of ${walks} walks that come first again`).toBeGreaterThan(AGREE_SHARE);
  });
});
