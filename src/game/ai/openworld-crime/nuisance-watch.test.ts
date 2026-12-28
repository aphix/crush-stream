import { describe, expect, it } from "vitest";
import { ACTIVITY } from "../civilians/civilian-activity.ts";
import { PLACE_NAMES } from "../civilians/civilian-cast.ts";
import { DECISION_HZ, PURPOSE, RESIDENT_INT, RESIDENT_INT_STRIDE } from "../civilians/civilian-constants.ts";
import { sendResidentTo } from "../civilians/civilian-plan.ts";
import { createCrowdPoses } from "../civilians/crowd-poses.ts";
import { ACT_FLAG, startAct } from "../civilians/society-cues.ts";
import { newCast, societyMap } from "../civilians/society-scenes.test-util.ts";
import { placeIn, stageResident } from "../civilians/society.test-util.ts";
import { NuisanceWatch } from "./nuisance-watch.ts";

const ACT_TICKS = 40;

/** Somebody singing (or at `act`) on her way home at (0, 0), and one cop `copMetres` off who sees her or not; the crowd seconds at which she is told to go home over the whole act. */
function toldOver(copSees: boolean, copMetres: number, complainedOf: boolean, act: number = ACTIVITY.sing): number[] {
  const { state, tick, resident } = newCast(23);
  stageResident(state, resident, { place: placeIn(societyMap, PLACE_NAMES.bar), home: placeIn(societyMap, "Rowhome A1-1"), tick });
  sendResidentTo(state, resident, tick, placeIn(societyMap, "Rowhome A1-1"), PURPOSE.homeward, 100);
  startAct(state, resident, act, tick, tick + ACT_TICKS);
  if (complainedOf) state.ints[resident * RESIDENT_INT_STRIDE + RESIDENT_INT.cue] = ACT_FLAG.complainedOf;
  const poses = createCrowdPoses(state.capacity);
  const cops = createCrowdPoses(1);
  poses.shown[resident] = 1;
  cops.shown[0] = 1;
  cops.x[0] = copMetres;
  const told: number[] = [];
  const watch = new NuisanceWatch({ state, poses, cops, copSees: () => copSees, sentHome: (_, seconds) => void told.push(seconds) });
  for (let step = 0; step < ACT_TICKS; step++) watch.step((tick + step) / DECISION_HZ);
  return told;
}

describe("given somebody singing in the street at night", () => {
  // mutation: sed -i 's/      this.toldTick\[resident\] = began;//' src/game/ai/openworld-crime/nuisance-watch.ts
  it("when a cop sees her, then he sends her home once, and lets her sing a little first", () => {
    const told = toldOver(true, 10, false);
    expect(told, "times she is told").toHaveLength(1);
    expect(told[0]! * DECISION_HZ - newCast(23).tick, "ticks into her song").toBeGreaterThanOrEqual(6);
  });

  // mutation: sed -i 's/=== ACTIVITY.phoneCall) continue;/=== ACTIVITY.phoneCall) void 0;/' src/game/ai/openworld-crime/nuisance-watch.ts
  it("when she is not singing but phoning for an ambulance, then no cop who sees her sends her home", () => {
    expect(toldOver(true, 10, false, ACTIVITY.phoneCall), "times she is told").toHaveLength(0);
  });

  it("when no cop sees her, then only a neighbour's call brings one, and only from near by", () => {
    expect(toldOver(false, 30, false), "nobody called").toHaveLength(0);
    expect(toldOver(false, 30, true), "a neighbour called").toHaveLength(1);
    expect(toldOver(false, 200, true), "the cop is far off").toHaveLength(0);
  });
});
