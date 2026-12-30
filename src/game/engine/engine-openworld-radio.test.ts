import { describe, expect, it } from "vitest";
import { DECISION_HZ, NEWS, PURPOSE, RESIDENT_INT, SPECIES, TICKS_PER_GAME_HOUR } from "../ai/civilians/civilian-constants.ts";
import { newCrowd } from "../ai/civilians/civilian-crowd.test-util.ts";
import { tickOfHour } from "../ai/civilians/civilian-run.test-util.ts";
import { holderOf } from "../ai/civilians/civilian-roles.ts";
import { playerOwner } from "../ai/civilians/dog-table.ts";
import { radioHome, radioRole } from "../ai/civilians/feed-signs.ts";
import { RUMOR } from "../ai/civilians/rumor-table.ts";
import { HEARD_METRES } from "../ai/civilians/society-radio.ts";
import { putNews } from "../ai/civilians/society-rumors.ts";
import { intAt, stageResident } from "../ai/civilians/society.test-util.ts";
import { layOutLots } from "../world/openworld/openworld-lots.ts";
import { buildOpenWorldMap } from "../world/openworld/openworld-map.ts";
import { RadioCaption } from "./engine-openworld-radio.ts";

const map = buildOpenWorldMap(layOutLots());
const SECOND = 1;

/** A crowd whose clock stands in the first hour of the show, the host at her mast telling of what the first player did; where the mast is. */
function onTheAir() {
  const crowd = newCrowd(map, 60, 5);
  const { state } = crowd;
  const tick = tickOfHour(state, 1, 0) + 10;
  const home = radioHome(state);
  const host = holderOf(state, radioRole(state));
  expect(intAt(state, host, RESIDENT_INT.species), "control: somebody does the show").toBe(SPECIES.person);
  stageResident(state, host, { place: home, home, tick: tick - 10, age: 38, purpose: PURPOSE.midnightShow, nextDecision: tick + TICKS_PER_GAME_HOUR });
  putNews(state, NEWS.stoleCar, playerOwner(0), 3, tick - 100, host);
  state.rumors.set(0, RUMOR.aired, tick - 10);
  Object.defineProperty(crowd, "crowdSeconds", { value: tick / DECISION_HZ });
  const { x, z } = map.places[home]!;
  return { crowd, x, z };
}

describe("given the pirate radio telling what the player did", () => {
  // mutation: sed -i 's/ || hypot2(mast.x - x, mast.z - z) > HEARD_METRES//' src/game/engine/engine-openworld-radio.ts
  it("when he comes within the reach of its mast, then he reads it, and before that and with nothing to hear it on he does not", () => {
    const { crowd, x, z } = onTheAir();
    const caption = new RadioCaption();
    caption.frame(crowd, x + HEARD_METRES + 1, z, true, SECOND);
    expect(caption.said, "out of reach").toBe(null);
    caption.frame(crowd, x, z, false, SECOND);
    expect(caption.said, "in a car with the music off").toBe(null);
    caption.frame(crowd, x + HEARD_METRES - 1, z, true, SECOND);
    expect(caption.said?.line).toMatch(/^Word is, a stranger stole a car near .+, and .+\.$/);
  });

  // mutation: sed -i 's/ || story.tick === this.heard) return;/) return;/' src/game/engine/engine-openworld-radio.ts
  // mutation: sed -i 's/^    if (this.left <= 0) this.said = null;//' src/game/engine/engine-openworld-radio.ts
  it("when he stays, then it goes after twelve seconds and the same story does not come again", () => {
    const { crowd, x, z } = onTheAir();
    const caption = new RadioCaption();
    const shown = Array.from({ length: 40 }, () => {
      caption.frame(crowd, x, z, true, SECOND);
      return caption.said !== null;
    });
    expect(shown.indexOf(false), "seconds it shows").toBe(12);
    expect(shown.lastIndexOf(true), "shown last").toBe(11);
  });
});
