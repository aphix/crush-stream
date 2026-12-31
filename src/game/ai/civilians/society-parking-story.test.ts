import { describe, expect, it } from "vitest";
import { detCos, hypot2 } from "../../kernel/physics-core.js";
import { KERB_SEAT, kerbSeatOf } from "../../world/openworld/kerb-seat.ts";
import { layOutLots } from "../../world/openworld/openworld-lots.ts";
import { buildOpenWorldMap } from "../../world/openworld/openworld-map.ts";
import { PLACE_KIND } from "../../world/openworld/walk-graph.ts";
import { ACTIVITY } from "./civilian-activity.ts";
import { hourOfDay } from "./civilian-clock.ts";
import { DECISION_HZ, FLAG, GENDER, NO_PLACE, PURPOSE, RESIDENT_INT, RESIDENT_INT_STRIDE, SPECIES, TICKS_PER_GAME_HOUR } from "./civilian-constants.ts";
import { holderOf, roleOf, STAGE } from "./civilian-roles.ts";
import { runTicks } from "./civilian-run.test-util.ts";
import { ageOf, type CityState } from "./civilian-state.ts";
import { ActivityReading, readActivity } from "./society-activity.ts";
import { carStandsAt } from "./society-cars.ts";
import { intAt } from "./society.test-util.ts";
import { createCityState } from "./society.ts";

const map = buildOpenWorldMap(layOutLots());
const PEOPLE = 150;
const SEEDS = [1, 2, 3, 4, 5] as const;
/** While he is out for his coffee, and the hours in which he comes home and sits by his car. */
const OUT_HOUR = 10;
const BACK_HOURS = [11, 16] as const;

/** A city an hour old, and the number of the story. */
function guarded(seed: number, people = PEOPLE): { state: CityState; role: number } {
  const state = createCityState(seed, map, people);
  runTicks(state, TICKS_PER_GAME_HOUR + 1);
  return { state, role: state.stories.findIndex(({ member }) => member.key === "frank") };
}

/** A stay (s) in which there is time to walk to the chair, sit, and walk back. */
const LONG_ENOUGH_S = 20;
const stayOf = (state: CityState, holder: number): number => (intAt(state, holder, RESIDENT_INT.nextDecisionTick) - intAt(state, holder, RESIDENT_INT.arriveTick)) / DECISION_HZ;

/** Runs `state` until he guards his spot for a while; whose the story is then. */
function runToHisStay(state: CityState, role: number): number {
  for (let tick = 0; tick < 48 * TICKS_PER_GAME_HOUR; tick++) {
    const holder = holderOf(state, role);
    if (holder !== NO_PLACE && intAt(state, holder, RESIDENT_INT.legPurpose) === PURPOSE.guardSpot && state.nextTick > intAt(state, holder, RESIDENT_INT.arriveTick) && stayOf(state, holder) > LONG_ENOUGH_S) return holder;
    runTicks(state, 1);
  }
  throw new Error("he never guards his spot");
}

/** In how many of the days of two weeks his car is away in `OUT_HOUR`, and he is by his spot at some time of `BACK_HOURS`. */
function twoWeeks(seed: number, people = PEOPLE): { days: number; away: number; bySpot: number } {
  const { state, role } = guarded(seed, people);
  const seen = { days: 0, away: 0, bySpot: 0 };
  let isDone = false;
  for (let half = 0; half < 14 * 48; half++) {
    runTicks(state, TICKS_PER_GAME_HOUR / 2);
    const holder = holderOf(state, role);
    const hour = hourOfDay(state.nextTick - 1, state.startHour);
    if (holder === NO_PLACE) continue;
    if (hour === OUT_HOUR && half % 2 === 1) {
      seen.days++;
      isDone = false;
      if (carStandsAt(state, holder, state.nextTick - 1) !== intAt(state, holder, RESIDENT_INT.home)) seen.away++;
    } else if (!isDone && seen.days > 0 && hour >= BACK_HOURS[0] && hour < BACK_HOURS[1] && intAt(state, holder, RESIDENT_INT.legPurpose) === PURPOSE.guardSpot) {
      isDone = true;
      seen.bySpot++;
    }
  }
  return seen;
}

describe("given a city in which somebody guards his parking spot", () => {
  it.each(SEEDS)("when the story of seed %i is taken up, then it is a man's with a car and a house of his own at the street", (seed) => {
    const { state, role } = guarded(seed);
    const holder = holderOf(state, role);
    expect(holder).not.toBe(NO_PLACE);
    const home = map.places[intAt(state, holder, RESIDENT_INT.home)]!;
    expect(intAt(state, holder, RESIDENT_INT.gender)).toBe(GENDER.male);
    expect(intAt(state, holder, RESIDENT_INT.flags) & FLAG.hasCar, "his car").not.toBe(0);
    expect(home.kind).toBe(PLACE_KIND.home);
    expect(home.host, "a house, no room in one").toBeUndefined();
  });

  it("when two weeks of five cities go by, then on four mornings of five his car is away, and on most days he is by his spot again before four", () => {
    const weeks = SEEDS.map((seed) => twoWeeks(seed));
    const total = (of: "days" | "away" | "bySpot"): number => weeks.reduce((sum, week) => sum + week[of], 0);
    expect(total("days"), "days read").toBeGreaterThan(50);
    expect(total("away") / total("days"), "mornings his car is away").toBeGreaterThan(0.8);
    expect(total("bySpot") / total("days"), "days he is by his spot").toBeGreaterThan(0.5);
  });

  it("when his arm is in plaster as the city begins, then he drives off all the same, on most mornings of two weeks", () => {
    // Mike's own city, with its 300 people.
    const { days, away } = twoWeeks(0x678a87, 300);
    expect(away / days).toBeGreaterThan(0.6);
  });
});

describe("given somebody who learns from him how to guard the parking spot", () => {
  /** A city in which a neighbour learns it and is at `stage`, run for two days: at how many ticks each of the two sat on guard, and where the neighbour stood guard. */
  function lessons(stage: number): { holderSat: number; learnerSat: number; learnerAt: Set<number>; home: number } {
    const { state, role } = guarded(SEEDS[0]);
    const holder = holderOf(state, role);
    const home = intAt(state, holder, RESIDENT_INT.home);
    const learner = Array.from({ length: state.capacity }, (_, resident) => resident).find(
      (resident) => roleOf(state, resident) === NO_PLACE && intAt(state, resident, RESIDENT_INT.species) === SPECIES.person && ageOf(state, resident, 0) >= 40 && intAt(state, resident, RESIDENT_INT.work) === NO_PLACE && intAt(state, resident, RESIDENT_INT.home) !== home,
    )!;
    const base = learner * RESIDENT_INT_STRIDE;
    const seen = { holderSat: 0, learnerSat: 0, learnerAt: new Set<number>(), home };
    const reading = new ActivityReading();
    const sits = (resident: number): boolean => {
      if (intAt(state, resident, RESIDENT_INT.legPurpose) !== PURPOSE.guardSpot || state.nextTick <= intAt(state, resident, RESIDENT_INT.arriveTick)) return false;
      readActivity(state, resident, state.nextTick / DECISION_HZ, reading);
      return reading.code === ACTIVITY.sit;
    };
    for (let tick = 0; tick < 48 * TICKS_PER_GAME_HOUR; tick++) {
      state.ints[base + RESIDENT_INT.learns] = role + 1;
      state.ints[base + RESIDENT_INT.stage] = stage;
      state.ints[base + RESIDENT_INT.lessons] = 0;
      runTicks(state, 1);
      if (sits(holder)) seen.holderSat++;
      if (sits(learner)) seen.learnerSat++;
      if (intAt(state, learner, RESIDENT_INT.legPurpose) === PURPOSE.guardSpot) seen.learnerAt.add(intAt(state, learner, RESIDENT_INT.place));
    }
    return seen;
  }

  it("when they do it together, then he comes to the other's house, where the one chair is, and only its owner sits", () => {
    const seen = lessons(STAGE.learning);
    expect(seen.learnerAt.has(seen.home), "he learns it there").toBe(true);
    expect(seen.learnerAt.size, "and nowhere else").toBe(1);
    expect(seen.holderSat, "ticks its owner sat").toBeGreaterThan(0);
    expect(seen.learnerSat, "ticks the learner sat").toBe(0);
  });

  it("when he does it alone for the first time, then he sits on the chair at the other's house, and its owner stays away", () => {
    const seen = lessons(STAGE.alone);
    expect(seen.learnerAt.has(seen.home), "he guards there").toBe(true);
    expect(seen.learnerAt.size, "and nowhere else").toBe(1);
    expect(seen.learnerSat, "ticks the learner sat").toBeGreaterThan(0);
    expect(seen.holderSat, "ticks its owner sat").toBe(0);
  });
});

describe("given a man who has come to his door to guard his parking spot", () => {
  const FRAME_S = 1 / 30;
  const { state, role } = guarded(SEEDS[0]);
  const holder = runToHisStay(state, role);
  const from = intAt(state, holder, RESIDENT_INT.arriveTick) / DECISION_HZ;
  const until = intAt(state, holder, RESIDENT_INT.nextDecisionTick) / DECISION_HZ;
  const seat = kerbSeatOf(map, intAt(state, holder, RESIDENT_INT.home));
  const readAt = (seconds: number): ActivityReading => {
    const reading = new ActivityReading();
    readActivity(state, holder, seconds, reading);
    return reading;
  };

  it("when the middle of his stay is read, then he sits on his chair at the kerb and looks at the street", () => {
    const reading = readAt((from + until) / 2);
    expect(reading.code).toBe(ACTIVITY.sit);
    expect(hypot2(reading.x - seat[KERB_SEAT.x]!, reading.z - seat[KERB_SEAT.z]!), "from the middle of his chair (m)").toBeLessThan(0.35);
    expect(detCos(reading.yaw - seat[KERB_SEAT.yaw]!), "turned to the street").toBeGreaterThan(0.99);
  });

  it("when his whole stay is read frame by frame, then he never jumps: no frame takes him farther than a walk does", () => {
    let last = readAt(from + FRAME_S);
    let farthest = 0;
    for (let seconds = from + 2 * FRAME_S; seconds < until; seconds += FRAME_S) {
      const now = readAt(seconds);
      if (last.placed && now.placed) farthest = Math.max(farthest, hypot2(now.x - last.x, now.z - last.z));
      last = now;
    }
    expect(farthest, "control: he does walk (m)").toBeGreaterThan(0.01);
    expect(farthest, "the longest step of a frame (m)").toBeLessThan(0.12);
  });
});
