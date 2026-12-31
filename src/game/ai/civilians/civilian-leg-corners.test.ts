import { describe, expect, it } from "vitest";
import { FRAME_HZ } from "../../kernel/constants.ts";
import { detAtan2, detCos, detSin, hypot2 } from "../../kernel/physics-core.js";
import { buildOpenWorldMap } from "../../world/openworld/openworld-map.ts";
import { layOutLots } from "../../world/openworld/openworld-lots.ts";
import { DECISION_HZ, LATERAL_FADE_DISTANCE, LATERAL_MAX, MAX_PATH_NODES, NEVER_TICK, RESIDENT_FLOAT, RESIDENT_FLOAT_STRIDE, RESIDENT_INT, TICKS_PER_GAME_HOUR } from "./civilian-constants.ts";
import { LegPose, legPose } from "./civilian-leg.ts";
import { computeTick } from "./civilian-tick.ts";
import { createCityState } from "./society.ts";
import { intAt } from "./society.test-util.ts";

const map = buildOpenWorldMap(layOutLots());
const FRAME_SECONDS = 1 / FRAME_HZ;
/** A walk step at 60 frames a second is a few centimetres; a corner of the offset that jumps is the offset itself (up to `LATERAL_MAX` m, 1.4x it at a right angle). This allows four steps of the fastest walker. */
const MOST_PER_FRAME = 0.1;
/** Nobody is led faster than this many times her own pace (1.8 for one who keeps her side round a corner after a short stretch), measured over `PACE_FRAMES`. */
const MOST_OF_HER_PACE = 1.3;
const PACE_FRAMES = 12;
/** She faces this near (rad) where she goes: her own rounding over a move of a few centimetres. */
const FACES_HER_WAY = 0.01;
/** Within this far (m) of a leg's end her side fades to the door, and a frame's walk on. */
const NEAR_AN_END = LATERAL_FADE_DISTANCE + MOST_PER_FRAME;
/** The legs set out in the city's first game hour. */
const TICKS = TICKS_PER_GAME_HOUR;

/** Of every leg set out in the first game hour that turns a corner, each walked at the widest lateral offset to one side: the biggest move between two frames and whose, and the fastest anybody goes, as a share of her pace, and who; how far (rad) anybody faces off where she goes along one stretch, who, and how far (rad) off the way itself anybody goes. */
function walkCorners(): { metres: number; who: string; corners: number; hurry: number; whoHurries: string; askew: number; whoIsAskew: string; aslant: number } {
  const state = createCityState(5, map, 150);
  const pose = new LegPose();
  let metres = 0;
  let who = "";
  let corners = 0;
  let hurry = 0;
  let whoHurries = "";
  let askew = 0;
  let whoIsAskew = "";
  let aslant = 0;
  /** How far (rad) apart two headings are, the second as a way (x, z) of any length. */
  const off = (yaw: number, x: number, z: number): number => Math.abs(detAtan2(detSin(yaw) * z - detCos(yaw) * x, detSin(yaw) * x + detCos(yaw) * z));
  for (let tick = 0; tick < TICKS; tick++) {
    computeTick(state, tick);
    for (let resident = 0; resident < state.capacity; resident++) {
      if (intAt(state, resident, RESIDENT_INT.departTick) !== tick || intAt(state, resident, RESIDENT_INT.pathCount) < 3 || intAt(state, resident, RESIDENT_INT.driveLeaveTick) !== NEVER_TICK || intAt(state, resident, RESIDENT_INT.alarmTick) !== NEVER_TICK) continue;
      state.floats[resident * RESIDENT_FLOAT_STRIDE + RESIDENT_FLOAT.lateral] = LATERAL_MAX;
      corners++;
      let lastX = NaN;
      let lastZ = NaN;
      let frame = 0;
      let pace = 0;
      let [sinceX, sinceZ] = [NaN, NaN];
      let on = -1;
      const length = state.pathDistance[resident * MAX_PATH_NODES + intAt(state, resident, RESIDENT_INT.pathCount) - 1]!;
      for (let seconds = tick / DECISION_HZ; legPose(state, resident, seconds, pose); seconds += FRAME_SECONDS) {
        const move = hypot2(pose.x - lastX, pose.z - lastZ);
        if (move > metres) [metres, who] = [move, `resident ${resident} at ${seconds.toFixed(2)} s`];
        if (on === pose.from && move > 0.005 && pose.speed > 0 && pose.walked > NEAR_AN_END && pose.walked < length - NEAR_AN_END) {
          const turned = off(pose.yaw, pose.x - lastX, pose.z - lastZ);
          if (turned > askew) [askew, whoIsAskew] = [turned, `resident ${resident} at ${seconds.toFixed(2)} s`];
          aslant = Math.max(aslant, off(detAtan2(pose.dirX, pose.dirZ), pose.x - lastX, pose.z - lastZ));
        }
        on = pose.from;
        [lastX, lastZ] = [pose.x, pose.z];
        if (frame++ % PACE_FRAMES !== 0) continue;
        // She stands at a crossing at one end of it: no pace to go by.
        const share = pace > 0 && pose.speed > 0 ? hypot2(pose.x - sinceX, pose.z - sinceZ) / (PACE_FRAMES * FRAME_SECONDS * pace) : 0;
        if (share > hurry) [hurry, whoHurries] = [share, `resident ${resident} at ${seconds.toFixed(2)} s`];
        [sinceX, sinceZ] = [pose.x, pose.z];
        pace = pose.speed;
      }
    }
  }
  return { metres, who, corners, hurry, whoHurries, askew, whoIsAskew, aslant };
}

describe("given everyone who sets out in the city's first game hour on a walk that turns corners, each walking as far to one side of the way as anyone does", () => {
  it("when each walk is drawn at 60 frames a second, then nobody moves more than a few walk steps between two frames: the side they keep carries through every corner", () => {
    const { metres, who, corners } = walkCorners();
    expect(corners, "control: walks with a corner").toBeGreaterThan(10);
    expect(metres, `biggest move between frames (${who})`).toBeLessThanOrEqual(MOST_PER_FRAME);
  });

  it("when a corner comes after a short stretch, then nobody hurries round the outside of it: all go at about their own pace", () => {
    const { hurry, whoHurries } = walkCorners();
    expect(hurry, `control: somebody walks (${whoHurries})`).toBeGreaterThan(0.9);
    expect(hurry, `the fastest, as a share of her pace (${whoHurries})`).toBeLessThanOrEqual(MOST_OF_HER_PACE);
  });

  it("when somebody draws in to the middle of the way along a stretch, then she faces where she goes, not where the way does", () => {
    const { askew, whoIsAskew, aslant } = walkCorners();
    expect(aslant, "control: somebody goes aslant of the way (rad)").toBeGreaterThan(0.1);
    expect(askew, `the most anybody faces off where she goes (rad; ${whoIsAskew})`).toBeLessThan(FACES_HER_WAY);
  });
});
