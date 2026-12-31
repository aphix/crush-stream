import { expect } from "vitest";
import { DECISION_HZ, NEWS, PURPOSE, RESIDENT_INT, SPECIES, TICKS_PER_GAME_HOUR } from "../ai/civilians/civilian-constants.ts";
import { newCrowd } from "../ai/civilians/civilian-crowd.test-util.ts";
import { holderOf } from "../ai/civilians/civilian-roles.ts";
import { tickOfHour } from "../ai/civilians/civilian-run.test-util.ts";
import { playerOwner } from "../ai/civilians/dog-table.ts";
import { radioHome, radioRole } from "../ai/civilians/feed-signs.ts";
import { RUMOR } from "../ai/civilians/rumor-table.ts";
import { putNews } from "../ai/civilians/society-rumors.ts";
import { intAt, stageResident } from "../ai/civilians/society.test-util.ts";
import { layOutLots } from "../world/openworld/openworld-lots.ts";
import { buildOpenWorldMap } from "../world/openworld/openworld-map.ts";

const map = buildOpenWorldMap(layOutLots());
/** The story came on so many ticks before the clock stands. */
const TOLD_FOR = 10;

/** A crowd of `people` whose clock stands in the first hour of the show, the host at her mast telling of what the first player did; who she is, where the mast is, and the second her story came on. */
export function onTheAir(people = 60) {
  const crowd = newCrowd(map, people, 5);
  const { state } = crowd;
  const tick = tickOfHour(state, 1, 0) + TOLD_FOR;
  const home = radioHome(state);
  const host = holderOf(state, radioRole(state));
  expect(intAt(state, host, RESIDENT_INT.species), "control: somebody does the show").toBe(SPECIES.person);
  stageResident(state, host, { place: home, home, tick: tick - TOLD_FOR, age: 38, purpose: PURPOSE.midnightShow, nextDecision: tick + TICKS_PER_GAME_HOUR });
  putNews(state, NEWS.stoleCar, playerOwner(0), 3, tick - 100, host);
  state.rumors.set(0, RUMOR.aired, tick - TOLD_FOR);
  Object.defineProperty(crowd, "crowdSeconds", { value: tick / DECISION_HZ, writable: true });
  const { x, z } = map.places[home]!;
  return { crowd, map, home, host, tick, x, z, toldAt: (tick - TOLD_FOR) / DECISION_HZ };
}
