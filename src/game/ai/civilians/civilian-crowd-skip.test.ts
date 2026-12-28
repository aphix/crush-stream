import { describe, expect, it } from "vitest";
import { buildFixtureMap } from "./civilian-graph.test-util.ts";
import { newCrowd } from "./civilian-crowd.test-util.ts";
import { stateDigest } from "./civilian-run.test-util.ts";
import { DECISION_HZ, EVENT_KIND, EVENT_TRIPLE, NEVER_TICK, RESIDENT_INT, RESIDENT_INT_STRIDE, TICKS_PER_GAME_HOUR } from "./civilian-constants.ts";
import type { CivilianCrowd } from "./civilian-crowd.ts";
import type { CityState } from "./civilian-state.ts";

const map = buildFixtureMap();
const CRIME_RESIDENTS = 120;
const STEPPED_HOURS = 3;
const SKIPPED_TO_HOUR = 6;
const SEEDS_SEARCHED = 60;

const secondsOfHour = (hour: number): number => (hour * TICKS_PER_GAME_HOUR) / DECISION_HZ;

/** A host crowd of city `seed` stepped a tick at a time through the first `hours` game hours: started, and ready to skip. */
function steppedCrowd(hours: number, seed = CRIME.seed): CivilianCrowd {
  const crowd = newCrowd(map, CRIME_RESIDENTS, seed);
  for (let tick = 0; tick <= hours * TICKS_PER_GAME_HOUR; tick++) crowd.step(tick / DECISION_HZ, [], true);
  return crowd;
}

/** The first city with a crime committed in the hours skipped when they are stepped instead, by someone who had committed none before: its seed, who and when. Only a host's crowd raises a crime that falls due. */
function cityWithCrime(): { seed: number; criminal: number; tick: number } {
  for (let seed = 1; seed <= SEEDS_SEARCHED; seed++) {
    const crowd = steppedCrowd(SKIPPED_TO_HOUR, seed);
    const log = crowd.eventLog();
    const criminals = new Set<number>();
    for (let at = 0; at + EVENT_TRIPLE <= log.length; at += EVENT_TRIPLE) {
      if (log[at] !== EVENT_KIND.crime) continue;
      const criminal = log[at + 1]!;
      const seconds = log[at + 2]!;
      if (!criminals.has(criminal) && seconds > secondsOfHour(STEPPED_HOURS) && crimeTickOf(crowd.state, criminal) === seconds * DECISION_HZ) return { seed, criminal, tick: seconds * DECISION_HZ };
      criminals.add(criminal);
    }
  }
  throw new Error(`no crime in the hours skipped in ${SEEDS_SEARCHED} cities`);
}

function crimeTickOf(state: CityState, resident: number): number {
  return state.ints[resident * RESIDENT_INT_STRIDE + RESIDENT_INT.crimeTick]!;
}

const CRIME = cityWithCrime();

describe("given a host crowd skipped through hours of its day", () => {
  it("when a crime falls due in the hours skipped, then it is raised in the log at its own time and the brain has committed it before any step", () => {
    const crowd = steppedCrowd(STEPPED_HOURS);
    const before = crowd.eventLog().length;
    expect(crimeTickOf(crowd.state, CRIME.criminal), "control: the crime is not committed yet").toBe(NEVER_TICK);
    expect(crowd.skipThrough(secondsOfHour(SKIPPED_TO_HOUR)), "the skip is taken").toBe(true);
    const log = crowd.eventLog();
    let raised = -1;
    for (let at = before; at + EVENT_TRIPLE <= log.length; at += EVENT_TRIPLE) if (log[at] === EVENT_KIND.crime && log[at + 1] === CRIME.criminal) raised = log[at + 2]!;
    expect(raised, "raised at the tick it came due").toBe(CRIME.tick / DECISION_HZ);
    expect(crimeTickOf(crowd.state, CRIME.criminal), "committed by the brain").toBe(CRIME.tick);
  });

  it("when it skips to a time, then the society has lived every tick before the one that time falls in, the crowd's clock stands there, and the next step takes the last tick", () => {
    const crowd = steppedCrowd(STEPPED_HOURS);
    const seconds = secondsOfHour(SKIPPED_TO_HOUR) + 0.25;
    crowd.skipThrough(seconds);
    expect(crowd.state.nextTick, "the society's next tick is the one the time falls in").toBe(SKIPPED_TO_HOUR * TICKS_PER_GAME_HOUR);
    expect(crowd.crowdSeconds, "the clock").toBe(seconds);
    crowd.step(seconds, [], true);
    expect(crowd.state.nextTick, "the step took that tick").toBe(SKIPPED_TO_HOUR * TICKS_PER_GAME_HOUR + 1);
  });

  it("when a client's crowd, or one that has not stepped, is asked to skip, then nothing happens", () => {
    const client = newCrowd(map, CRIME_RESIDENTS, CRIME.seed);
    for (let tick = 0; tick <= STEPPED_HOURS * TICKS_PER_GAME_HOUR; tick++) client.step(tick / DECISION_HZ, [], false);
    const digest = stateDigest(client.state);
    const seconds = client.crowdSeconds;
    expect(client.skipThrough(secondsOfHour(SKIPPED_TO_HOUR)), "a client's").toBe(false);
    expect(stateDigest(client.state), "the client's society").toBe(digest);
    expect(client.crowdSeconds, "the client's clock").toBe(seconds);
    const fresh = newCrowd(map, CRIME_RESIDENTS, CRIME.seed);
    expect(fresh.skipThrough(secondsOfHour(SKIPPED_TO_HOUR)), "a crowd that has not stepped").toBe(false);
    expect(fresh.state.nextTick, "its society").toBe(0);
  });
});
