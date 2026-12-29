import { describe, expect, it } from "vitest";
import { tickAt } from "../ai/civilians/civilian-clock.ts";
import { EVENT_KIND, EVENT_TRIPLE, PURPOSE } from "../ai/civilians/civilian-constants.ts";
import { FRAME_SECONDS } from "../ai/civilians/civilian-crowd.test-util.ts";
import { buildFixtureMap, placeNamed } from "../ai/civilians/civilian-graph.test-util.ts";
import { stageResident } from "../ai/civilians/society.test-util.ts";
import { IDLE_FOOT_ARREST } from "../ai/openworld-crime/crime-fixture.test-util.ts";
import { pooledCar } from "../contact/crash-scenarios.test-util.ts";
import { must } from "../kernel/must.test-util.ts";
import { OpenWorldDirector } from "./engine-openworld.ts";
import { idleOpenWorldPorts } from "./openworld-cull-ports.test-util.ts";

const map = buildFixtureMap();
const DOOR = placeNamed(map, "Rowhome A1-1");
/** How far (m) down the street from the two neighbours the player is. */
const AWAY = 30;
/** Seconds watched once a fight is due: a pair is looked for each second. */
const WATCHED_SECONDS = 3;

/** Whether two neighbours talking at a door come to blows in the log of the player's machine, `AWAY` m from them, on foot or `driving`, `chased` by the police or not, a `guest` in a room or not. */
function comeToBlows({ driving = false, chased = false, guest = false }): boolean {
  const { doorX, doorZ } = map.places[DOOR]!;
  const car = pooledCar(0);
  car.group.position.set(doorX + AWAY, 0, doorZ);
  let now = 100;
  const director = new OpenWorldDirector({
    ...idleOpenWorldPorts(),
    isClient: () => guest,
    now: () => now,
    cars: () => (driving ? [car] : []),
    driverOf: () => 0,
    actorPlace: (actor, out) => {
      out.x = doorX + AWAY;
      out.z = doorZ;
      return !driving && actor === 0;
    },
    law: { solids: () => null, playerBusted: () => {}, sirens: () => {}, lineOfSight: () => true, actorDoes: () => {}, fells: () => {}, footArrest: IDLE_FOOT_ARREST },
  });
  director.startOpenWorld(map);
  if (guest) director.hear(0, now, 1, new Float64Array(0));
  director.frame(FRAME_SECONDS);
  director.step(FRAME_SECONDS);
  const law = director["law"];
  const crowd = director.city;
  const fights = director["fights"];
  must(law, "the law");
  must(crowd, "the city");
  must(fights, "the fights");
  if (chased) law.chaseOf = law.footChaseOf = () => true;
  const resident = crowd.state.cast.length;
  const tick = tickAt(crowd.crowdSeconds);
  for (const person of [resident, resident + 1]) stageResident(crowd.state, person, { place: DOOR, tick, nextDecision: tick + 400, purpose: PURPOSE.stoopTalk });
  fights["quiet"] = 1;
  for (let frame = 0; frame < WATCHED_SECONDS / FRAME_SECONDS; frame++) {
    now += FRAME_SECONDS;
    director.step(FRAME_SECONDS);
    director.frame(FRAME_SECONDS);
  }
  expect(crowd.poses.shown[resident]! + crowd.poses.shown[resident + 1]!, "control: both are out at the door").toBe(2);
  const log = crowd.eventLog();
  for (let at = 0; at + 2 * EVENT_TRIPLE <= log.length; at += EVENT_TRIPLE) {
    if (log[at] === EVENT_KIND.fight && log[at + 1] === resident && log[at + EVENT_TRIPLE] === EVENT_KIND.alongside && log[at + EVENT_TRIPLE + 1] === resident + 1) return true;
  }
  return false;
}

describe("given two neighbours talking at a door 30 m from the player, and a fight due", () => {
  // mutation: sed -i '/^    this.fights?.step(this.crowd);/d' src/game/engine/engine-openworld.ts
  it("when he is on foot, then they come to blows; when he is a guest in a room, then his machine starts none", () => {
    expect(comeToBlows({}), "the host's log").toBe(true);
    expect(comeToBlows({ guest: true }), "the guest's log").toBe(false);
  });

  // mutation: sed -i '/^      if (law?.footChaseOf(this.bustScratch, actor) === true) return 0;/d' src/game/engine/engine-openworld.ts
  it("when the foot cops are after him, then they do not", () => {
    expect(comeToBlows({}), "control: not chased").toBe(true);
    expect(comeToBlows({ chased: true }), "chased").toBe(false);
  });

  // mutation: sed -i '/^      if (law?.chaseOf(index, this.bustScratch) === true) return 0;/d' src/game/engine/engine-openworld.ts
  it("when he is at the wheel, then they come to blows, but not while a patrol car chases him", () => {
    expect(comeToBlows({ driving: true }), "not chased").toBe(true);
    expect(comeToBlows({ driving: true, chased: true }), "chased").toBe(false);
  });
});
