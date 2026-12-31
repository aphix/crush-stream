import { beforeAll, describe, expect, it, vi } from "vitest";
import { hypot2 } from "../../kernel/physics-core.js";
import { LAYOUT } from "../../world/openworld/openworld-constants.ts";
import { openWorldGeometry } from "../../world/openworld/openworld-layout.ts";
import { layOutLots } from "../../world/openworld/openworld-lots.ts";
import { buildOpenWorldMap } from "../../world/openworld/openworld-map.ts";
import { PLACE_NAMES } from "./civilian-cast.ts";
import { hourOfDay, tickAt } from "./civilian-clock.ts";
import { DECISION_HZ, EVENT_KIND, EVENT_LEAD_TICKS, FIGHT_BACK_TICKS, FIGHT_TICKS, HOURS_PER_GAME_DAY, PURPOSE, RESIDENT_INT, RESIDENT_INT_STRIDE, TICKS_PER_GAME_DAY } from "./civilian-constants.ts";
import { streetEdge, waitAtKerb } from "./civilian-crowd-contact.test-util.ts";
import { NOT_A_CIVILIAN, POPULATION, POPULATION_TIER } from "./civilian-crowd-constants.ts";
import { CivilianCrowd } from "./civilian-crowd.ts";
import { newCrowd } from "./civilian-crowd.test-util.ts";
import { buildFixtureMap, placeNamed } from "./civilian-graph.test-util.ts";
import { EVENT_CODE } from "./civilian-names.ts";
import { CivilianRemote } from "./civilian-remote.ts";
import { stageResident } from "./society.test-util.ts";
import { StreetFights } from "./street-fights.ts";

const city = buildOpenWorldMap(layOutLots());
const { streetX, streetZ, carriageway } = openWorldGeometry(LAYOUT);
/** The player stands at the bodega's door, in a street of rowhomes. */
const bodega = city.places[placeNamed(city, PLACE_NAMES.bodega)]!;
const SEEDS = 48;
/** Lived through a crowd second a step: one look for a pair each. */
const DAY_SECONDS = TICKS_PER_GAME_DAY / DECISION_HZ;
/** From this hour to midnight people are out; in the night they are in bed, and it is skipped. */
const AWAKE_FROM_HOUR = 8;
const LEAD_SECONDS = EVENT_LEAD_TICKS / DECISION_HZ;
const FIGHT_SECONDS = FIGHT_TICKS / DECISION_HZ;
/** Seconds from a fight's start until both stand on their spots, at a door or a kerb. */
const SQUARED_UP_SECONDS = FIGHT_BACK_TICKS / DECISION_HZ;

/** `strayed`, how far (m) the one who moved more is, as the fight begins, from where she stood when it was picked; `fromCurb`, how far (m) the one nearer the road is from its curb once they have squared up (negative: in the road). */
type Fight = { at: number; hour: number; victim: number; other: number; apart: number; fromPlayer: number; partners: boolean; strayed: number; fromCurb: number };

function fromCurb(x: number, z: number): number {
  return Math.min(...streetX.map((middle) => Math.abs(x - middle)), ...streetZ.map((middle) => Math.abs(z - middle))) - carriageway / 2;
}

function fightPartner(crowd: CivilianCrowd, resident: number): number {
  return crowd.state.ints[resident * RESIDENT_INT_STRIDE + RESIDENT_INT.fightPartner]!;
}

/** The fights the residents of the city of `seed` start by themselves in the waking hours of its first day, its walk lights working, `at` in crowd seconds; `chased`: the police are after the player throughout. */
function fightsInTheStreet(seed: number, chased = false): Fight[] {
  const remote = CivilianRemote.open((err) => {
    throw err;
  });
  const crowd = new CivilianCrowd(city, seed, POPULATION[POPULATION_TIER.desktop], remote, true);
  const fights = new StreetFights(seed, (x, z) => {
    x[0] = bodega.doorX;
    z[0] = bodega.doorZ;
    return chased ? 0 : 1;
  });
  const raise = vi.spyOn(crowd, "raisePair");
  const seen: Fight[] = [];
  const { x, z } = crowd.poses;
  const stood = new Float64Array(4);
  crowd.step(0, [], true);
  crowd.skipThrough(DAY_SECONDS);
  // From a game day on, as old as a city is when it opens.
  const until = 2 * DAY_SECONDS;
  for (let second = DAY_SECONDS + 1; second <= until + LEAD_SECONDS + SQUARED_UP_SECONDS; second++) {
    const last = seen[seen.length - 1];
    const hour = hourOfDay(tickAt(second), crowd.state.startHour);
    if (hour < AWAKE_FROM_HOUR && second < until && (last === undefined || second > last.at + LEAD_SECONDS + SQUARED_UP_SECONDS)) {
      second = Math.min(until, second + Math.ceil(((AWAKE_FROM_HOUR - hour) * DAY_SECONDS) / HOURS_PER_GAME_DAY));
      crowd.skipThrough(second);
    }
    crowd.step(second, [], true);
    if (last !== undefined && second === last.at + LEAD_SECONDS) {
      last.partners = fightPartner(crowd, last.victim) === last.other && fightPartner(crowd, last.other) === last.victim;
      last.strayed = Math.max(hypot2(x[last.victim]! - stood[0]!, z[last.victim]! - stood[1]!), hypot2(x[last.other]! - stood[2]!, z[last.other]! - stood[3]!));
    }
    if (last !== undefined && second === last.at + LEAD_SECONDS + SQUARED_UP_SECONDS) last.fromCurb = Math.min(fromCurb(x[last.victim]!, z[last.victim]!), fromCurb(x[last.other]!, z[last.other]!));
    if (second > until) continue;
    fights.step(crowd);
    if (raise.mock.calls.length === seen.length) continue;
    const [, victim, other] = raise.mock.calls[seen.length]!;
    seen.push({ at: second, hour: hourOfDay(tickAt(second), crowd.state.startHour), victim, other, apart: hypot2(x[victim]! - x[other]!, z[victim]! - z[other]!), fromPlayer: hypot2(x[victim]! - bodega.doorX, z[victim]! - bodega.doorZ), partners: false, strayed: Infinity, fromCurb: -Infinity });
    stood.set([x[victim]!, z[victim]!, x[other]!, z[other]!]);
  }
  return seen;
}

describe("given a day in forty-eight cities of a desktop's population, a player standing at the bodega's door", () => {
  let runs: Fight[][] = [];
  let all: Fight[] = [];

  beforeAll(() => {
    runs = Array.from({ length: SEEDS }, (_, seed) => fightsInTheStreet(seed + 1));
    all = runs.flat();
  });

  it("when nobody pushes anybody, then residents come to blows by themselves, one fight in eight to twelve minutes of the hours people are up", () => {
    const count = all.filter((fight) => fight.hour >= AWAKE_FROM_HOUR).length;
    const minutes = (SEEDS * DAY_SECONDS * (1 - AWAKE_FROM_HOUR / HOURS_PER_GAME_DAY)) / 60 / count;
    // A count scatters by its own square root: a fight in ten minutes is some 77 here, and the figure's standard error about 1.1 minutes. No room beside the band for it: that once hid a drift for days.
    expect(minutes, `minutes a fight (${count} fights)`).toBeGreaterThan(8);
    expect(minutes, `minutes a fight (${count} fights)`).toBeLessThan(12);
  });

  // mutation: sed -i 's/^const ONLOOKER_FARTHEST = 70;/const ONLOOKER_FARTHEST = 700;/' src/game/ai/civilians/street-fights.ts
  it("when a fight is picked, then its two stand within 2.5 m of each other, 15 to 70 m from the player", () => {
    expect(all.length, "fights").toBeGreaterThan(0);
    for (const fight of all) {
      expect(fight.apart, `metres between ${fight.victim} and ${fight.other}`).toBeLessThanOrEqual(2.5);
      expect(fight.fromPlayer, "metres from the player").toBeGreaterThanOrEqual(15);
      expect(fight.fromPlayer, "metres from the player").toBeLessThanOrEqual(70);
    }
  });

  // mutation: sed -i 's/ \&\& pose.waiting \&\& .*/;/' src/game/ai/civilians/street-fights.ts
  it("when a fight begins, then the two fight each other and stand where they were picked: neither has walked off", () => {
    expect(all.length, "fights").toBeGreaterThan(0);
    for (const fight of all) {
      expect(fight.partners, `${fight.victim} and ${fight.other} fight each other`).toBe(true);
      expect(fight.strayed, "metres either has moved since").toBeLessThan(2);
    }
  });

  // mutation: sed -i 's/ \&\& pose.waiting \&\& .*/;/' src/game/ai/civilians/street-fights.ts
  it("when the two have squared up, then both are on the sidewalk, clear of the road", () => {
    expect(all.length, "fights").toBeGreaterThan(0);
    for (const fight of all) expect(fight.fromCurb, `metres from the curb of the nearer of ${fight.victim} and ${fight.other}`).toBeGreaterThan(0.5);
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
const CROSSING = streetEdge(block, 1, true);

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

/** The fights of a player standing `away` m east of (spotX, spotZ) (negative: west). */
function fightsSeenFrom(spotX: number, spotZ: number, away: number): StreetFights {
  return new StreetFights(1, (x, z) => {
    x[0] = spotX + away;
    z[0] = spotZ;
    return 1;
  });
}

/** Whom the next two seconds set on each other, from crowd second 1 on, once the quiet spell of `fights` is over: the first of each pair. */
function raisedBy(crowd: CivilianCrowd, fights: StreetFights): number[] {
  fights["quiet"] = 1;
  const raise = vi.spyOn(crowd, "raisePair");
  for (const seconds of [2, 3]) {
    crowd.step(seconds, [], true);
    fights.step(crowd);
  }
  return raise.mock.calls.map(([, victim]) => victim);
}

/** Two neighbours at each of `doors` and a player `away` m east of the first whose quiet spell is over; `raised`: who the next two seconds set on each other. */
function neighbours(doors: readonly Door[], away: number): { pairs: number[]; raised: number[] } {
  const crowd = newCrowd(block);
  crowd.step(1, [], true);
  const pairs = standAt(crowd, doors, tickAt(1));
  const { doorX, doorZ } = block.places[doors[0]!.place]!;
  return { pairs, raised: raisedBy(crowd, fightsSeenFrom(doorX, doorZ, away)) };
}

describe("given two neighbours talking at a door, the player down the street and a fight due", () => {
  const cases = [
    // mutation: sed -i 's/^    if (pair < 0) return;/    if (pair >= 0) return;/' src/game/ai/civilians/street-fights.ts
    { it: "when both are grown up, stay a while and he is 30 m off, then they come to blows", age: 30, stays: 400, away: 30, fights: true },
    // mutation: sed -i 's/ \&\& ageOf(state, resident, dayOf(tick, state.startHour)) >= JOB_AGE//' src/game/ai/civilians/society-reactions.ts
    { it: "when one is ten years old, then they do not", age: 10, stays: 400, away: 30, fights: false },
    // mutation: sed -i 's/ \&\& ints\[base + RESIDENT_INT.nextDecisionTick\]! > tick + EVENT_LEAD_TICKS//' src/game/ai/civilians/street-fights.ts
    { it: "when one leaves before the fight could begin, then they do not", age: 30, stays: 12, away: 30, fights: false },
    // mutation: sed -i 's/^const ONLOOKER_NEAREST = 15;/const ONLOOKER_NEAREST = 0;/' src/game/ai/civilians/street-fights.ts
    { it: "when he stands 5 m from them, then they do not", age: 30, stays: 400, away: 5, fights: false },
    // mutation: sed -i 's/^const ONLOOKER_FARTHEST = 70;/const ONLOOKER_FARTHEST = 700;/' src/game/ai/civilians/street-fights.ts
    { it: "when he is 90 m off, then they do not", age: 30, stays: 400, away: 90, fights: false },
  ] as const;

  for (const testCase of cases) {
    it(testCase.it, () => {
      const { pairs, raised } = neighbours([{ place: FIRST_DOOR, age: testCase.age, stays: testCase.stays }], testCase.away);
      expect(raised.includes(pairs[0]!), "the neighbours were set on each other").toBe(testCase.fights);
    });
  }

  // mutation: sed -i 's/ || isNamed(crowd.eventLog(), resident)//' src/game/ai/civilians/street-fights.ts
  it("when one of them was pushed a moment ago, then they do not: the push may yet be a fight with whoever pushed her", () => {
    const crowd = newCrowd(block);
    crowd.step(1, [], true);
    const [first] = standAt(crowd, [{ place: FIRST_DOOR }], tickAt(1));
    crowd.raisePair(EVENT_KIND.push, first!, NOT_A_CIVILIAN);
    const { doorX, doorZ } = block.places[FIRST_DOOR]!;
    expect(raisedBy(crowd, fightsSeenFrom(doorX, doorZ, 30)), "whom the next two seconds set on each other").toHaveLength(0);
  });

  // mutation: sed -i 's/^      if (temper <= worst) continue;/      if (best >= 0) continue;/' src/game/ai/civilians/street-fights.ts
  it("when two calm neighbours stand at one door and an angry one at the next, then the angry one's pair fights", () => {
    // The second door is 60 m west of the first: he stands between them.
    const { pairs, raised } = neighbours([{ place: FIRST_DOOR }, { place: SECOND_DOOR, moodEvent: EVENT_CODE.stoopWrecked }], -30);
    expect(raised, "fights picked").toHaveLength(1);
    expect(raised[0], "the lower of the angry pair").toBe(pairs[1]);
  });
});

describe("given two people waiting at one kerb for the light, the player 30 m off and a fight due", () => {
  const cases = [
    // mutation: sed -i 's/^  return legPose(.*/  return false;/' src/game/ai/civilians/street-fights.ts
    { it: "when both are grown up and the light holds them a minute more, then they come to blows", age: 30, until: 60, fights: true },
    // mutation: sed -i 's/ \&\& ageOf(state, resident, dayOf(tick, state.startHour)) >= JOB_AGE//' src/game/ai/civilians/society-reactions.ts
    { it: "when one of the two at the kerb is ten years old, then they do not", age: 10, until: 60, fights: false },
    // mutation: sed -i 's/Math.ceil((tick + EVENT_LEAD_TICKS) \/ DECISION_HZ)/Math.ceil(tick \/ DECISION_HZ)/' src/game/ai/civilians/street-fights.ts
    { it: "when the light lets one of them go before the fight could begin, then they do not", age: 30, until: 6, fights: false },
  ] as const;

  for (const testCase of cases) {
    it(testCase.it, () => {
      const crowd = newCrowd(block);
      crowd.step(1, [], true);
      const first = crowd.state.cast.length;
      for (const [resident, age, until] of [[first, 30, 60], [first + 1, testCase.age, testCase.until]] as const) {
        stageResident(crowd.state, resident, { place: FIRST_DOOR, tick: tickAt(1), age });
        waitAtKerb(crowd, resident, CROSSING, until);
      }
      const { nodeX, nodeZ } = block.graph;
      const raised = raisedBy(crowd, fightsSeenFrom(nodeX[CROSSING.from]!, nodeZ[CROSSING.from]!, 30));
      expect(raised.includes(first), "the two were set on each other").toBe(testCase.fights);
    });
  }
});

describe("given two grown-ups waiting at one kerb for a minute, the player 30 m off and a fight due", () => {
  it("when there was a crash beside them a moment ago, then nobody is set on anybody: by the time they came to blows it would have them hold back from the road", () => {
    const crowd = newCrowd(block);
    crowd.step(1, [], true);
    const first = crowd.state.cast.length;
    for (const resident of [first, first + 1]) {
      stageResident(crowd.state, resident, { place: FIRST_DOOR, tick: tickAt(1), age: 30 });
      waitAtKerb(crowd, resident, CROSSING, 60);
    }
    crowd.raiseEvent(EVENT_KIND.danger, CROSSING.from);
    const { nodeX, nodeZ } = block.graph;
    expect(raisedBy(crowd, fightsSeenFrom(nodeX[CROSSING.from]!, nodeZ[CROSSING.from]!, 30)), "whom the next two seconds set on each other").toHaveLength(0);
  });
});

describe("given two pairs of neighbours who are always out at their doors in the player's view, for half an hour", () => {
  it("when they come to blows again and again, then none does in the first three minutes and no fight begins before the last is over", () => {
    const doors = [{ place: FIRST_DOOR }, { place: SECOND_DOOR }];
    const crowd = newCrowd(block);
    const { doorX, doorZ } = block.places[FIRST_DOOR]!;
    const fights = fightsSeenFrom(doorX, doorZ, -30);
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
    expect(raisedAt[0], "the first (s)").toBeGreaterThanOrEqual(180);
    for (let at = 1; at < raisedAt.length; at++) expect(raisedAt[at]! - raisedAt[at - 1]!, "seconds since the last was picked").toBeGreaterThanOrEqual(180);
  });
});
