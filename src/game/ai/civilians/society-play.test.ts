import { beforeAll, describe, expect, it } from "vitest";
import { hypot2 } from "../../kernel/physics-core.js";
import { layOutLots } from "../../world/openworld/openworld-lots.ts";
import { buildOpenWorldMap } from "../../world/openworld/openworld-map.ts";
import { WEATHER_CHOICES } from "../../world/openworld/weather.ts";
import { dayGradeAt, makeDayGrade } from "../../present/day-cycle.ts";
import { ACTIVITY } from "./civilian-activity.ts";
import { dayOf, hourOfDay, ticksIntoHour, tickAt } from "./civilian-clock.ts";
import { DECISION_HZ, FRIDAY, PURPOSE, RESIDENT_INT, RESIDENT_INT_STRIDE, TICKS_PER_GAME_DAY, TICKS_PER_GAME_HOUR } from "./civilian-constants.ts";
import { CivilianCrowd } from "./civilian-crowd.ts";
import { CivilianRemote } from "./civilian-remote.ts";
import { ageOf, type CityState } from "./civilian-state.ts";
import { weekdayOf } from "./civilian-story.ts";
import { computeTick } from "./civilian-tick.ts";
import { lampsTick } from "./society-catch.ts";
import { rainsAt } from "./society-rain.ts";
import { fleeHome } from "./society-reactions.ts";
import { createCityState } from "./society.ts";

const SEED = 5;
const map = buildOpenWorldMap(layOutLots());
const court = map.places.findIndex((place) => place.name === "Moore Park Court");

const intAt = (state: CityState, resident: number, field: number): number => state.ints[resident * RESIDENT_INT_STRIDE + field]!;

/** Everybody who plays catch at the court at `tick`. */
function playersAt(state: CityState, tick: number): number[] {
  const all = Array.from({ length: state.capacity }, (_, resident) => resident);
  return all.filter((resident) => intAt(state, resident, RESIDENT_INT.alive) === 1 && intAt(state, resident, RESIDENT_INT.legPurpose) === PURPOSE.playCatch && intAt(state, resident, RESIDENT_INT.place) === court && intAt(state, resident, RESIDENT_INT.arriveTick) <= tick);
}

describe("given a city of three hundred over ten days", () => {
  const seen = { days: new Set<number>(), schoolDays: new Set<number>(), ages: new Set<number>(), most: 0, games: new Set<string>(), lateGames: new Set<string>(), latest: 0, inLightRain: 0, apart: 0 };
  beforeAll(() => {
    const state = createCityState(SEED, map, 300);
    for (let tick = 0; tick < 10 * TICKS_PER_GAME_DAY; tick++) {
      computeTick(state, tick);
      const players = playersAt(state, tick);
      if (players.length === 0) continue;
      const day = dayOf(tick, state.startHour);
      seen.days.add(day);
      if (weekdayOf(state, day) <= FRIDAY) seen.schoolDays.add(day);
      for (const player of players) seen.ages.add(ageOf(state, player, day));
      seen.most = Math.max(seen.most, players.length);
      for (const player of players) {
        const other = intAt(state, player, RESIDENT_INT.companion);
        if (players.includes(other) && (intAt(state, player, RESIDENT_INT.seat) ^ 1) !== intAt(state, other, RESIDENT_INT.seat)) seen.apart++;
      }
      for (const player of players) {
        const game = `pair ${intAt(state, player, RESIDENT_INT.seat) >> 1} from ${intAt(state, player, RESIDENT_INT.arriveTick)}`;
        seen.games.add(game);
        if (tick > lampsTick(state, tick)) seen.lateGames.add(game);
      }
      seen.latest = Math.max(seen.latest, (tick - lampsTick(state, tick)) / TICKS_PER_GAME_HOUR);
      if (rainsAt(state, tick)) seen.inLightRain++;
    }
  }, 120_000);

  it("when their afternoons are watched, then children of ten to seventeen throw a ball about at the park's court on most days, after school too", () => {
    expect(seen.days.size, "days with a game").toBeGreaterThanOrEqual(6);
    expect(seen.schoolDays.size, "school days with a game").toBeGreaterThanOrEqual(3);
    expect(Math.min(...seen.ages), "the youngest").toBeGreaterThanOrEqual(10);
    expect(Math.max(...seen.ages), "the oldest").toBeLessThanOrEqual(17);
  });

  it("when the street lamps come on, then most games are over, some go on, and the last is over by half past ten", () => {
    expect(seen.lateGames.size, "games by lamplight").toBeGreaterThan(0);
    expect(seen.lateGames.size, `games by lamplight, of ${seen.games.size}`).toBeLessThan(seen.games.size / 2);
    expect(seen.latest, "game hours after the lamps").toBeLessThanOrEqual(4);
  });

  it("when games go on, then there are never more than three, and whoever plays together stands face to face", () => {
    expect(seen.most, "children who played at once").toBeLessThanOrEqual(6);
    expect(seen.apart, "ticks somebody's partner stood elsewhere").toBe(0);
  });

  it("when a light rain falls, then they play on in it", () => {
    expect(seen.inLightRain, "ticks they played in the rain").toBeGreaterThan(0);
  });
});

describe("given the time children are called home by the street lamps", () => {
  it("when the light of the day is read then, then the lamps are half lit: dark an hour before, bright an hour after", () => {
    const state = createCityState(SEED, map, 60);
    const hour = hourOfDay(0, state.startHour) + (lampsTick(state, 0) - ticksIntoHour(0, state.startHour)) / TICKS_PER_GAME_HOUR;
    const lampsAt = (at: number): number => dayGradeAt(at, makeDayGrade()).lamps;
    expect(lampsAt(hour), "half lit").toBeGreaterThan(0.35);
    expect(lampsAt(hour), "half lit").toBeLessThan(0.65);
    expect(lampsAt(hour - 1), "an hour before").toBeLessThan(0.05);
    expect(lampsAt(hour + 1), "an hour after").toBeGreaterThan(0.95);
  });
});

describe("given two in the middle of a game of catch, one of whom runs home from something", () => {
  it.each(["whoever asked", "whoever was asked"])("when it is %s, then the other is done with the game within six seconds and does not stand there waiting for a ball", (who) => {
    const state = createCityState(SEED, map, 150);
    let tick = 0;
    const isUnderWay = (player: number): boolean => tick > intAt(state, player, RESIDENT_INT.arriveTick) + 40 && intAt(state, player, RESIDENT_INT.nextDecisionTick) > tick + 60;
    computeTick(state, tick);
    while (!playersAt(state, tick).some(isUnderWay)) computeTick(state, ++tick);
    const player = playersAt(state, tick).find(isUnderWay)!;
    const lead = intAt(state, player, RESIDENT_INT.groupLead);
    const asked = lead === player ? intAt(state, player, RESIDENT_INT.companion) : player;
    const [runs, stays] = who === "whoever asked" ? [lead, asked] : [asked, lead];
    fleeHome(state, runs, tick);
    for (const until = tick + 6 * DECISION_HZ; tick < until; ) computeTick(state, ++tick);
    expect(intAt(state, runs, RESIDENT_INT.legPurpose), "the one who runs").toBe(PURPOSE.flee);
    expect(intAt(state, stays, RESIDENT_INT.legPurpose), "what the other is about").not.toBe(PURPOSE.playCatch);
  });
});

/** A city's crowd at the first game of catch after its opening, which has just begun, and the two who play it. */
function firstGame(): { crowd: CivilianCrowd; seconds: number; pair: [number, number] } {
  const crowd = new CivilianCrowd(map, SEED, 150, CivilianRemote.open((err) => {
    throw err;
  }), true);
  let seconds = 0;
  for (;;) {
    crowd.step((seconds += 1 / DECISION_HZ), [], true);
    const [first] = playersAt(crowd.state, tickAt(seconds));
    if (first !== undefined) return { crowd, seconds, pair: [first, intAt(crowd.state, first, RESIDENT_INT.companion)] };
    if (seconds > (3 * TICKS_PER_GAME_DAY) / DECISION_HZ) throw new Error("nobody played in three days");
  }
}

describe("given two children who begin a game of catch", () => {
  const FRAME = 1 / 20;

  it("when it is over and both set out for home, then neither is moved from where she stands: no step longer than a walk's", () => {
    const { crowd, pair, seconds: from } = firstGame();
    const { poses, state } = crowd;
    const plays = (player: number): boolean => intAt(state, player, RESIDENT_INT.legPurpose) === PURPOSE.playCatch;
    let seconds = from;
    while (pair.every(plays)) crowd.step((seconds += FRAME), [], true);
    const spots = pair.map((player) => ({ x: poses.x[player]!, z: poses.z[player]! }));
    expect(hypot2(spots[0]!.x - spots[1]!.x, spots[0]!.z - spots[1]!.z), "how far apart they set out (m)").toBeLessThan(1.5);
    let longest = 0;
    for (const until = seconds + 4; seconds < until; ) {
      crowd.step((seconds += FRAME), [], true);
      for (const [at, player] of pair.entries()) {
        longest = Math.max(longest, hypot2(poses.x[player]! - spots[at]!.x, poses.z[player]! - spots[at]!.z));
        spots[at] = { x: poses.x[player]!, z: poses.z[player]! };
      }
    }
    expect(longest, "the farthest either moved in a frame (m)").toBeLessThan(0.2);
  });

  it("when it is watched to its end, then they walk apart, the ball goes to and fro between them, never two of it and never lost, and they walk together again before they go home", () => {
    const { crowd, pair, seconds: from } = firstGame();
    const { poses, state } = crowd;
    const [one, two] = pair;
    const last = pair.map((player) => ({ x: poses.x[player]!, z: poses.z[player]! }));
    const throws = [0, 0];
    let firstThrow = -1;
    let farthest = 0;
    let balls = 0;
    let doubled = 0;
    let lost = 0;
    let longestStep = 0;
    let gap = 0;
    let was: number[] = pair.map((player) => poses.activity[player]!);
    for (let seconds = from; pair.every((player) => intAt(state, player, RESIDENT_INT.legPurpose) === PURPOSE.playCatch); ) {
      crowd.step((seconds += FRAME), [], true);
      if (!pair.every((player) => intAt(state, player, RESIDENT_INT.legPurpose) === PURPOSE.playCatch)) break;
      const shows = pair.filter((player) => poses.ball[player]! >= 0).length;
      if (firstThrow < 0 && pair.some((player) => poses.ball[player]! > 0)) firstThrow = hypot2(poses.x[one]! - poses.x[two]!, poses.z[one]! - poses.z[two]!);
      if (shows === 1) balls++;
      else if (shows > 1) doubled++;
      else if (balls > 0 && pair.every((player) => poses.activity[player] !== ACTIVITY.none)) lost++;
      gap = hypot2(poses.x[one]! - poses.x[two]!, poses.z[one]! - poses.z[two]!);
      farthest = Math.max(farthest, gap);
      for (const [at, player] of pair.entries()) {
        longestStep = Math.max(longestStep, hypot2(poses.x[player]! - last[at]!.x, poses.z[player]! - last[at]!.z));
        last[at] = { x: poses.x[player]!, z: poses.z[player]! };
        if (poses.activity[player] === ACTIVITY.throwBall && was[at] !== ACTIVITY.throwBall) throws[at]!++;
      }
      was = pair.map((player) => poses.activity[player]!);
    }
    expect(farthest, "how far apart they threw from (m)").toBeCloseTo(6, 1);
    expect(firstThrow, "how far apart they stood when the first ball flew (m)").toBeCloseTo(6, 1);
    expect(Math.min(...throws), `throws of each: ${throws.join(" and ")}`).toBeGreaterThan(5);
    expect(Math.abs(throws[0]! - throws[1]!), "they take turns").toBeLessThanOrEqual(1);
    expect(balls, "frames with the ball in sight").toBeGreaterThan(400);
    expect(doubled, "frames with two balls").toBe(0);
    expect(lost, "frames with none").toBe(0);
    expect(longestStep, "the farthest either moved in a frame (m)").toBeLessThan(0.15);
    expect(gap, "how far apart they are at the end (m)").toBeLessThan(1.5);
  });

  it("when a thunderstorm breaks, then they stop within ten seconds and leave the court", () => {
    const { crowd, pair, seconds: from } = firstGame();
    let seconds = from;
    while (seconds < from + 15) crowd.step((seconds += 1 / DECISION_HZ), [], true);
    expect(playersAt(crowd.state, tickAt(seconds)).filter((player) => pair.includes(player)), "still at it before the storm").toHaveLength(2);
    crowd.state.weather = WEATHER_CHOICES.indexOf("storm");
    const struck = seconds;
    while (seconds < struck + 11) crowd.step((seconds += 1 / DECISION_HZ), [], true);
    expect(playersAt(crowd.state, tickAt(seconds)).filter((player) => pair.includes(player)), "who plays on in the storm").toHaveLength(0);
    for (const player of pair) expect(intAt(crowd.state, player, RESIDENT_INT.place), "where each goes").not.toBe(court);
  });
});
