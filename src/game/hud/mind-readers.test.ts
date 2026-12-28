import { describe, expect, it } from "vitest";
import { FLAG, NEED, RESIDENT_INT, TICKS_PER_GAME_DAY } from "../ai/civilians/civilian-constants.ts";
import type { CityState } from "../ai/civilians/civilian-state.ts";
import { computeTick } from "../ai/civilians/civilian-tick.ts";
import { weighLastDecision } from "../ai/civilians/civilian-weighed.ts";
import { createCrowdPoses } from "../ai/civilians/crowd-poses.ts";
import { societyMap } from "../ai/civilians/society-scenes.test-util.ts";
import { createCityState } from "../ai/civilians/society.ts";
import { intAt } from "../ai/civilians/society.test-util.ts";
import { mindOf, subjectOf, type MindHud } from "./mind-readers.ts";

const SEED = 5;
const PEOPLE = 60;

/** Whether `resident`, not a named one, has just set out for `need`. */
function setsOut(state: CityState, resident: number, need: number, tick: number): boolean {
  const isNamed = (intAt(state, resident, RESIDENT_INT.flags) & FLAG.cast) !== 0;
  return !isNamed && intAt(state, resident, RESIDENT_INT.legPurpose) === need && intAt(state, resident, RESIDENT_INT.pathCount) > 0 && intAt(state, resident, RESIDENT_INT.departTick) >= tick;
}

/** The mind of everybody who sets out for `need` in a city's day, read as she sets out, and the name of the place she leaves. */
function mindsSettingOut(need: number): (MindHud & { from: string })[] {
  const state = createCityState(SEED, societyMap, PEOPLE);
  const poses = createCrowdPoses(state.capacity);
  const minds: (MindHud & { from: string })[] = [];
  while (state.nextTick < TICKS_PER_GAME_DAY) {
    const tick = state.nextTick;
    for (const resident of computeTick(state, tick).residents) {
      if (setsOut(state, resident, need, tick)) minds.push({ ...mindOf(subjectOf(state, poses, resident, tick), weighLastDecision(state, resident), null), from: societyMap.places[intAt(state, resident, RESIDENT_INT.fromPlace)]!.name });
    }
  }
  return minds;
}

describe("given the minds of people as they set out", () => {
  // mutation: sed -i 's/^  if (purpose === NEED.work) return .*$//' src/game/hud/mind-readers.ts
  it("when they go to work though something else scored best, then the panel says the shift was due", () => {
    const passedOver = mindsSettingOut(NEED.work).filter((mind) => mind.options[0]?.chosen !== true);
    expect(passedOver.length, "went to work over something better").toBeGreaterThan(0);
    expect(passedOver.filter((mind) => mind.verdict !== "The shift was due").length, "told another reason").toBe(0);
  });

  // mutation: sed -i 's/^  if (isSentHome .*$//' src/game/hud/mind-readers.ts
  it("when going home scored best, then nothing more is said; when staying on scored best, then the panel says the place had shut or was full", () => {
    const minds = mindsSettingOut(NEED.rest);
    const byChoice = minds.filter((mind) => mind.options[0]?.chosen === true);
    const sent = minds.filter((mind) => mind.options[0]?.chosen === false && mind.options[0].text.endsWith(`-> ${mind.from}`));
    expect(byChoice.length, "went by choice").toBeGreaterThan(0);
    expect(byChoice.filter((mind) => mind.verdict !== null).length, "by choice, with a verdict").toBe(0);
    expect(sent.length, "were sent home").toBeGreaterThan(0);
    expect(sent.filter((mind) => !mind.verdict!.endsWith("had shut or was full: home")).length, "sent home for another reason").toBe(0);
  });
});
