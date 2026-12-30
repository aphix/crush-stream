import { beforeAll, describe, expect, it } from "vitest";
import { hypot2 } from "../../kernel/physics-core.js";
import { HELD } from "../../world/openworld/held-items.ts";
import { layOutLots } from "../../world/openworld/openworld-lots.ts";
import { buildOpenWorldMap } from "../../world/openworld/openworld-map.ts";
import { isTee, RANGE_HOST } from "../../world/openworld/roof-range.ts";
import { ROOF_SPOT_STRIDE } from "../../world/openworld/walk-graph.ts";
import { ACTIVITY, ACTIVITY_SECONDS } from "./civilian-activity.ts";
import { ADULT_AGE } from "./civilian-ages.ts";
import { dayOf } from "./civilian-clock.ts";
import { DECISION_HZ, NO_SEAT, PURPOSE, RESIDENT_INT } from "./civilian-constants.ts";
import { CivilianCrowd } from "./civilian-crowd.ts";
import { CivilianRemote } from "./civilian-remote.ts";
import { ageOf } from "./civilian-state.ts";
import { swingAt } from "./society-golf.ts";
import { claimSpot } from "./society-seats.ts";
import { intAt } from "./society.test-util.ts";
import { createCityState } from "./society.ts";

const map = buildOpenWorldMap(layOutLots());
const { roofSpots } = map.places.at(-1)!;
/** A game day in crowd seconds, and how often it is looked at. */
const DAY = 1440;
const EVERY = 0.5;

type Seen = { resident: number; seat: number; host: boolean; swings: boolean; club: boolean; off: number; age: number };

/** Everybody drawn on the range through the first day of seed 5. */
function dayOnTheRange(): Seen[] {
  const crowd = new CivilianCrowd(map, 5, 150, CivilianRemote.open((error) => { throw error; }), true);
  const { state, poses } = crowd;
  const seen: Seen[] = [];
  for (let seconds = EVERY; seconds < DAY; seconds += EVERY) {
    crowd.step(seconds, [], true);
    const tick = Math.floor(seconds * DECISION_HZ);
    for (let resident = 0; resident < state.capacity; resident++) {
      const purpose = intAt(state, resident, RESIDENT_INT.legPurpose);
      const seat = intAt(state, resident, RESIDENT_INT.seat);
      if ((purpose !== PURPOSE.golfGuest && purpose !== PURPOSE.roofGolf) || seat === NO_SEAT || poses.shown[resident] !== 1 || Math.abs(poses.feetY[resident]! - roofSpots![4]!) > 0.1) continue;
      const at = seat * ROOF_SPOT_STRIDE;
      seen.push({
        resident,
        seat,
        host: purpose === PURPOSE.roofGolf,
        swings: poses.activity[resident] === ACTIVITY.teeOff,
        club: poses.held[resident] === HELD.golfClub,
        off: hypot2(poses.x[resident]! - roofSpots![at]!, poses.z[resident]! - roofSpots![at + 1]!),
        age: ageOf(state, resident, dayOf(tick, state.startHour)),
      });
    }
  }
  return seen;
}

describe("given a day on the driving range over the park", () => {
  let seen: Seen[] = [];
  beforeAll(() => {
    seen = dayOnTheRange();
  });

  // mutation: sed -i 's/    const range = age >= ADULT_AGE ? rangeFor/    const range = age < ADULT_AGE ? rangeFor/' src/game/ai/civilians/civilian-plan.ts
  it("when people are up there, then guests came, all grown up, and whoever runs it is on the first mat", () => {
    const guests = seen.filter(({ host }) => !host);
    expect(new Set(guests.map(({ resident }) => resident)).size, "guests").toBeGreaterThan(2);
    expect(guests.filter(({ age }) => age < ADULT_AGE), "under age").toHaveLength(0);
    expect(seen.filter(({ host, seat }) => host && seat !== RANGE_HOST), "him elsewhere").toHaveLength(0);
  });

  // mutation: sed -i 's/if (purpose === PURPOSE.golfGuest) return spot === RANGE_HOST ? -1/if (purpose === PURPOSE.golfGuest) return spot === RANGE_HOST ? 9/' src/game/ai/civilians/society-seats.ts
  it("when five guests come while whoever runs it is away, then two get the free mats, the next two watch, his mat stays empty and there is no room for the fifth", () => {
    const state = createCityState(5, map, 150);
    const range = map.places.length - 1;
    const guests = Array.from({ length: state.capacity }, (_, resident) => resident).filter((resident) => intAt(state, resident, RESIDENT_INT.alive) === 1 && intAt(state, resident, RESIDENT_INT.seat) === NO_SEAT).slice(0, 5);
    const got = guests.map((resident) => (claimSpot(state, resident, range, PURPOSE.golfGuest) ? intAt(state, resident, RESIDENT_INT.seat) : NO_SEAT));
    expect(got.slice(0, 2).sort().join(), "mats").toBe("1,2");
    expect(got.slice(2, 4).sort().join(), "behind the nets").toBe("3,4");
    expect(got[4]).toBe(NO_SEAT);
  });

  // mutation: sed -i 's/  if (!isTee(spot)) return -1;//' src/game/ai/civilians/society-golf.ts
  it("when somebody swings, then she stands on her mat with a club in her hands, and who watches never swings", () => {
    const swinging = seen.filter(({ swings }) => swings);
    expect(new Set(swinging.map(({ resident }) => resident)).size, "people who swing").toBeGreaterThan(1);
    expect(swinging.filter(({ seat, club, off }) => !isTee(seat) || !club || off > 0.15), "swings elsewhere or with nothing").toHaveLength(0);
  });

  // mutation: sed -i 's/ && into <= stood && ACTIVITY_SECONDS.teeOff - into <= left ? into : -1;/ ? into : -1;/' src/game/ai/civilians/society-golf.ts
  it("when a golfer comes in the middle of a round or has to go, then she begins no swing she cannot see through", () => {
    /** The swings of somebody on the second mat from second `from` to `until`: how far in she was at the first and the last look at each. */
    const swings: { first: number; last: number }[] = [];
    const [from, until] = [101.3, 163.8];
    let before = -1;
    for (let clock = from; clock < until; clock += 0.05) {
      const into = swingAt(1, clock, clock - from, until - clock);
      if (into >= 0 && before < 0) swings.push({ first: into, last: into });
      else if (into >= 0) swings.at(-1)!.last = into;
      before = into;
    }
    expect(swings.length).toBeGreaterThan(2);
    for (const { first, last } of swings) {
      expect(first, "begun from the start").toBeLessThan(0.06);
      expect(last, "seen through").toBeGreaterThan(ACTIVITY_SECONDS.teeOff - 0.06);
    }
  });
});
