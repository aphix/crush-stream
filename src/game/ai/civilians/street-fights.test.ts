import { beforeAll, describe, expect, it, vi } from "vitest";
import { hypot2 } from "../../kernel/physics-core.js";
import { layOutLots } from "../../world/openworld/openworld-lots.ts";
import { buildOpenWorldMap } from "../../world/openworld/openworld-map.ts";
import { PLACE_NAMES } from "./civilian-cast.ts";
import { tickAt } from "./civilian-clock.ts";
import { DECISION_HZ, EVENT_LEAD_TICKS, FIGHT_TICKS, PURPOSE, RESIDENT_INT, RESIDENT_INT_STRIDE, TICKS_PER_GAME_HOUR } from "./civilian-constants.ts";
import { POPULATION, POPULATION_TIER } from "./civilian-crowd-constants.ts";
import type { CivilianCrowd } from "./civilian-crowd.ts";
import { newCrowd } from "./civilian-crowd.test-util.ts";
import { buildFixtureMap, placeNamed } from "./civilian-graph.test-util.ts";
import { EVENT_CODE } from "./civilian-names.ts";
import { tickOfHour } from "./civilian-run.test-util.ts";
import { stageResident } from "./society.test-util.ts";
import { StreetFights } from "./street-fights.ts";

const city = buildOpenWorldMap(layOutLots());
/** The player stands at the bodega's door, in a street of rowhomes. */
const bodega = city.places[placeNamed(city, PLACE_NAMES.bodega)]!;
const SEEDS = 12;
/** The hours neighbours stand talking at their doors, lived through a crowd second a step: one look for a pair each. */
const FROM_HOUR = 10;
const STREET_SECONDS = (10 * TICKS_PER_GAME_HOUR) / DECISION_HZ;
const LEAD_SECONDS = EVENT_LEAD_TICKS / DECISION_HZ;
const FIGHT_SECONDS = FIGHT_TICKS / DECISION_HZ;

/** `setBack`: how far (m) the one moved more is from where they were a second before the fight began. */
type Fight = { at: number; victim: number; other: number; apart: number; fromPlayer: number; partners: boolean; setBack: number };

function fightPartner(crowd: CivilianCrowd, resident: number): number {
  return crowd.state.ints[resident * RESIDENT_INT_STRIDE + RESIDENT_INT.fightPartner]!;
}

/** The fights the residents of the city of `seed` start by themselves in `STREET_SECONDS` from `FROM_HOUR`, `at` in seconds since then; `chased`: the police are after the player throughout. */
function fightsInTheStreet(seed: number, chased = false): Fight[] {
  const crowd = newCrowd(city, POPULATION[POPULATION_TIER.desktop], seed);
  crowd.step(1, [], true);
  const from = tickOfHour(crowd.state, 1, FROM_HOUR) / DECISION_HZ;
  crowd.skipThrough(from);
  const fights = new StreetFights(seed, (x, z) => {
    x[0] = bodega.doorX;
    z[0] = bodega.doorZ;
    return chased ? 0 : 1;
  });
  const raise = vi.spyOn(crowd, "raisePair");
  const seen: Fight[] = [];
  const { x, z } = crowd.poses;
  const stood = new Float64Array(4);
  for (let second = 1; second <= STREET_SECONDS + LEAD_SECONDS; second++) {
    crowd.step(from + second, [], true);
    const last = seen[seen.length - 1];
    if (last !== undefined && second === last.at + LEAD_SECONDS - 1) stood.set([x[last.victim]!, z[last.victim]!, x[last.other]!, z[last.other]!]);
    if (last !== undefined && second === last.at + LEAD_SECONDS) {
      last.partners = fightPartner(crowd, last.victim) === last.other && fightPartner(crowd, last.other) === last.victim;
      last.setBack = Math.max(hypot2(x[last.victim]! - stood[0]!, z[last.victim]! - stood[1]!), hypot2(x[last.other]! - stood[2]!, z[last.other]! - stood[3]!));
    }
    if (second > STREET_SECONDS) continue;
    fights.step(crowd);
    if (raise.mock.calls.length === seen.length) continue;
    const [, victim, other] = raise.mock.calls[seen.length]!;
    seen.push({ at: second, victim, other, apart: hypot2(x[victim]! - x[other]!, z[victim]! - z[other]!), fromPlayer: hypot2(x[victim]! - bodega.doorX, z[victim]! - bodega.doorZ), partners: false, setBack: Infinity });
  }
  return seen;
}

describe("given twelve cities from ten in the morning to eight in the evening, a player standing at the bodega's door", () => {
  let runs: Fight[][] = [];
  let all: Fight[] = [];

  beforeAll(() => {
    runs = Array.from({ length: SEEDS }, (_, seed) => fightsInTheStreet(seed + 1));
    all = runs.flat();
  });

  // mutation: sed -i 's/^const QUIET_SPAN_SECONDS = 240;/const QUIET_SPAN_SECONDS = 2400;/' src/game/ai/civilians/street-fights.ts
  it("when nobody pushes anybody, then residents come to blows by themselves, one fight in three to six minutes", () => {
    const minutes = (SEEDS * STREET_SECONDS) / 60 / all.length;
    expect(minutes, `minutes a fight (${all.length} fights)`).toBeGreaterThan(3);
    expect(minutes, `minutes a fight (${all.length} fights)`).toBeLessThan(6);
  });

  // mutation: sed -i 's/^const ONLOOKER_FARTHEST = 60;/const ONLOOKER_FARTHEST = 600;/' src/game/ai/civilians/street-fights.ts
  it("when a fight is picked, then its two stand within 2.5 m of each other, 15 to 60 m from the player", () => {
    expect(all.length, "fights").toBeGreaterThan(0);
    for (const fight of all) {
      expect(fight.apart, `metres between ${fight.victim} and ${fight.other}`).toBeLessThanOrEqual(2.5);
      expect(fight.fromPlayer, "metres from the player").toBeGreaterThanOrEqual(15);
      expect(fight.fromPlayer, "metres from the player").toBeLessThanOrEqual(60);
    }
  });

  // mutation: sed -i 's/^  return isDwelling(state, resident, tick) \&\& .*/  return true;/' src/game/ai/civilians/street-fights.ts
  it("when a fight begins, then the two fight each other where they stood: neither is drawn back up the street", () => {
    expect(all.length, "fights").toBeGreaterThan(0);
    for (const fight of all) {
      expect(fight.partners, `${fight.victim} and ${fight.other} fight each other`).toBe(true);
      expect(fight.setBack, "metres either is moved as it begins").toBeLessThan(2.5);
    }
  });

  // mutation: sed -i 's/player < this.playerCount;/player < 1;/' src/game/ai/civilians/street-fights.ts
  it("when the police are after the player all that time, then nobody starts one", () => {
    const seed = runs.findIndex((fights) => fights.length > 0) + 1;
    expect(seed, "control: a city with a fight when he is not chased").toBeGreaterThan(0);
    expect(fightsInTheStreet(seed, true)).toHaveLength(0);
  });
});

const block = buildFixtureMap();
const [FIRST_DOOR, SECOND_DOOR] = [placeNamed(block, "Rowhome A1-1"), placeNamed(block, "Rowhome A1-2")];

/** Decision ticks two neighbours stay at a door: longer than any row here lasts. */
const STAYS = 4000;
type Door = { place: number; age?: number; stays?: number; moodEvent?: number };

/** Stands two neighbours at each of `doors` from `tick`; the lower id of each pair. */
function standAt(crowd: CivilianCrowd, doors: readonly Door[], tick: number): number[] {
  return doors.map((door, at) => {
    const first = crowd.state.cast.length + 2 * at;
    stageResident(crowd.state, first, { place: door.place, tick, nextDecision: tick + (door.stays ?? STAYS), purpose: PURPOSE.stoopTalk, ...(door.moodEvent === undefined ? {} : { moodEvent: door.moodEvent }) });
    stageResident(crowd.state, first + 1, { place: door.place, tick, nextDecision: tick + STAYS, purpose: PURPOSE.stoopTalk, ...(door.age === undefined ? {} : { age: door.age }) });
    return first;
  });
}

/** The fights of a player standing `away` m east of `place`'s door (negative: west). */
function fightsSeenFrom(place: number, away: number): StreetFights {
  const { doorX, doorZ } = block.places[place]!;
  return new StreetFights(1, (x, z) => {
    x[0] = doorX + away;
    z[0] = doorZ;
    return 1;
  });
}

/** Two neighbours at each of `doors` and a player `away` m east of the first whose quiet spell is over; `raised`: who the next two seconds set on each other. */
function neighbours(doors: readonly Door[], away: number): { pairs: number[]; raised: number[] } {
  const crowd = newCrowd(block);
  crowd.step(1, [], true);
  const pairs = standAt(crowd, doors, tickAt(1));
  const fights = fightsSeenFrom(doors[0]!.place, away);
  fights["quiet"] = 1;
  const raise = vi.spyOn(crowd, "raisePair");
  for (const seconds of [2, 3]) {
    crowd.step(seconds, [], true);
    fights.step(crowd);
  }
  return { pairs, raised: raise.mock.calls.map(([, victim]) => victim) };
}

describe("given two neighbours talking at a door, the player down the street and a fight due", () => {
  const cases = [
    // mutation: sed -i 's/^    if (pair < 0) return;/    if (pair >= 0) return;/' src/game/ai/civilians/street-fights.ts
    { it: "when both are grown up, stay a while and he is 30 m off, then they come to blows", age: 30, stays: 400, away: 30, fights: true },
    // mutation: sed -i 's/ || ageOf(state, resident, dayOf(tick, state.startHour)) < JOB_AGE//' src/game/ai/civilians/street-fights.ts
    { it: "when one is ten years old, then they do not", age: 10, stays: 400, away: 30, fights: false },
    // mutation: sed -i 's/ \&\& ints\[base + RESIDENT_INT.nextDecisionTick\]! > tick + EVENT_LEAD_TICKS//' src/game/ai/civilians/street-fights.ts
    { it: "when one leaves before the fight could begin, then they do not", age: 30, stays: 12, away: 30, fights: false },
    // mutation: sed -i 's/^const ONLOOKER_NEAREST = 15;/const ONLOOKER_NEAREST = 0;/' src/game/ai/civilians/street-fights.ts
    { it: "when he stands 5 m from them, then they do not", age: 30, stays: 400, away: 5, fights: false },
    // mutation: sed -i 's/^const ONLOOKER_FARTHEST = 60;/const ONLOOKER_FARTHEST = 600;/' src/game/ai/civilians/street-fights.ts
    { it: "when he is 90 m off, then they do not", age: 30, stays: 400, away: 90, fights: false },
  ] as const;

  for (const testCase of cases) {
    it(testCase.it, () => {
      const { pairs, raised } = neighbours([{ place: FIRST_DOOR, age: testCase.age, stays: testCase.stays }], testCase.away);
      expect(raised.includes(pairs[0]!), "the neighbours were set on each other").toBe(testCase.fights);
    });
  }

  // mutation: sed -i 's/^      if (angry <= bestAngry) continue;/      if (best >= 0) continue;/' src/game/ai/civilians/street-fights.ts
  it("when two calm neighbours stand at one door and an angry one at the next, then the angry one's pair fights", () => {
    // The second door is 60 m west of the first: he stands between them.
    const { pairs, raised } = neighbours([{ place: FIRST_DOOR }, { place: SECOND_DOOR, moodEvent: EVENT_CODE.stoopWrecked }], -30);
    expect(raised, "fights picked").toHaveLength(1);
    expect(raised[0], "the lower of the angry pair").toBe(pairs[1]);
  });
});

describe("given two pairs of neighbours who are always out at their doors in the player's view, for half an hour", () => {
  // mutation: sed -i 's/^const QUIET_SECONDS = 60;/const QUIET_SECONDS = 0;/; s/^const QUIET_SPAN_SECONDS = 240;/const QUIET_SPAN_SECONDS = 20;/' src/game/ai/civilians/street-fights.ts
  it("when they come to blows again and again, then none does in the first minute and no fight begins before the last is over", () => {
    const doors = [{ place: FIRST_DOOR }, { place: SECOND_DOOR }];
    const crowd = newCrowd(block);
    const fights = fightsSeenFrom(FIRST_DOOR, -30);
    const raise = vi.spyOn(crowd, "raisePair");
    const over = LEAD_SECONDS + FIGHT_SECONDS + 1;
    const raisedAt: number[] = [];
    crowd.step(1, [], true);
    standAt(crowd, doors, tickAt(1));
    for (let second = 2; second <= 1800; second++) {
      // A fight sends its two and its witnesses off: all are stood back once it is over.
      if (raisedAt.length > 0 && second === raisedAt[raisedAt.length - 1]! + over) standAt(crowd, doors, tickAt(second));
      crowd.step(second, [], true);
      fights.step(crowd);
      if (raise.mock.calls.length > raisedAt.length) raisedAt.push(second);
    }
    expect(raisedAt.length, "fights in half an hour").toBeGreaterThan(4);
    expect(raisedAt[0], "the first (s)").toBeGreaterThanOrEqual(60);
    for (let at = 1; at < raisedAt.length; at++) expect(raisedAt[at]! - raisedAt[at - 1]!, "seconds since the last was picked").toBeGreaterThan(LEAD_SECONDS + FIGHT_SECONDS);
  });
});
