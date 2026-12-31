import { beforeAll, describe, expect, it } from "vitest";
import { detCos, detSin, hypot2 } from "../../kernel/physics-core.js";
import { layOutLots } from "../../world/openworld/openworld-lots.ts";
import { buildOpenWorldMap } from "../../world/openworld/openworld-map.ts";
import { WEATHER_CHOICES } from "../../world/openworld/weather.ts";
import { ACTIVITY } from "./civilian-activity.ts";
import { dayOf, tickAt } from "./civilian-clock.ts";
import { DECISION_HZ, HISTORY_FIELD, HISTORY_FIELDS, LOG_LINES, NEED, PURPOSE, RESIDENT_INT, RESIDENT_INT_STRIDE, TICKS_PER_GAME_DAY, TICKS_PER_GAME_HOUR } from "./civilian-constants.ts";
import { CivilianCrowd } from "./civilian-crowd.ts";
import { EVENT_CODE } from "./civilian-names.ts";
import { CivilianRemote } from "./civilian-remote.ts";
import { ageOf, type CityState } from "./civilian-state.ts";
import { computeTick } from "./civilian-tick.ts";
import { lampsTick, playTicks } from "./society-catch.ts";
import { rainsAt } from "./society-rain.ts";
import { createCityState } from "./society.ts";

const SEED = 5;
const map = buildOpenWorldMap(layOutLots());

const intAt = (state: CityState, resident: number, field: number): number => state.ints[resident * RESIDENT_INT_STRIDE + field]!;

const doing = (state: CityState, purpose: number): number[] => Array.from({ length: state.capacity }, (_, resident) => resident).filter((resident) => intAt(state, resident, RESIDENT_INT.alive) === 1 && intAt(state, resident, RESIDENT_INT.legPurpose) === purpose);

/** Whether `code` is in `resident`'s life log. */
function hasLogged(state: CityState, resident: number, code: number): boolean {
  return Array.from({ length: LOG_LINES }, (_, line) => intAt(state, resident, RESIDENT_INT.history + line * HISTORY_FIELDS + HISTORY_FIELD.code)).includes(code);
}

describe("given two children who begin a game an hour before the street lamps come on", () => {
  it("when they are the kind who keep the time, then it is over before the lamps; when they are not, it goes on past them", () => {
    const state = createCityState(SEED, map, 60);
    const begins = lampsTick(state, 0) - TICKS_PER_GAME_HOUR;
    for (const unit of [0, 0.5, 1]) {
      expect(playTicks(state, begins, unit, false), "in time").toBeLessThanOrEqual(TICKS_PER_GAME_HOUR);
      expect(playTicks(state, begins, unit, true), "too late").toBeGreaterThan(TICKS_PER_GAME_HOUR);
    }
  });
});

describe("given a grown-up who has just begun to tell a child of hers off at the court", () => {
  it("when rain begins two seconds into it, then she goes on to the end, and they set out for home together", () => {
    const state = createCityState(SEED, map, 300);
    let tick = 0;
    computeTick(state, tick);
    state.weather = WEATHER_CHOICES.indexOf("clear");
    while (doing(state, PURPOSE.tellOff).length === 0 && tick < 10 * TICKS_PER_GAME_DAY) computeTick(state, ++tick);
    const grownUp = doing(state, PURPOSE.tellOff)[0]!;
    const home = intAt(state, grownUp, RESIDENT_INT.home);
    const child = doing(state, PURPOSE.toldOff).find((other) => intAt(state, other, RESIDENT_INT.home) === home)!;
    const ends = intAt(state, grownUp, RESIDENT_INT.nextDecisionTick);
    for (const until = tick + 2 * DECISION_HZ; tick < until; ) computeTick(state, ++tick);
    state.weather = WEATHER_CHOICES.indexOf("rain");
    while (tick < ends - 1) computeTick(state, ++tick);
    expect(rainsAt(state, tick), "control: it rains").toBe(true);
    expect(intAt(state, grownUp, RESIDENT_INT.legPurpose), "what she is about to the last").toBe(PURPOSE.tellOff);
    expect(intAt(state, child, RESIDENT_INT.legPurpose), "what the child is about to the last").toBe(PURPOSE.toldOff);
    for (const until = tick + 3; tick < until; ) computeTick(state, ++tick);
    for (const person of [grownUp, child]) expect(intAt(state, person, RESIDENT_INT.place), "where they go").toBe(home);
    expect(Math.abs(intAt(state, grownUp, RESIDENT_INT.departTick) - intAt(state, child, RESIDENT_INT.departTick)), "ticks between their setting out").toBeLessThanOrEqual(1);
  }, 120_000);
});

describe("given a city's first evening on which somebody comes for a child who plays on after dark", () => {
  const seen = { grownUp: -1, children: [] as number[], scolds: 0, gap: Infinity, offFace: 1, longestStep: 0, afterLamps: 0, sentFrom: [] as number[] };
  let crowd: CivilianCrowd;
  let seconds = 0;
  beforeAll(() => {
    crowd = new CivilianCrowd(map, SEED, 300, CivilianRemote.open((err) => {
      throw err;
    }), true);
    const { state, poses } = crowd;
    const wasFor = new Map<number, number>();
    while (doing(state, PURPOSE.tellOff).length === 0) {
      for (let resident = 0; resident < state.capacity; resident++) wasFor.set(resident, intAt(state, resident, RESIDENT_INT.legPurpose));
      crowd.step((seconds += 1 / DECISION_HZ), [], true);
      for (const resident of doing(state, PURPOSE.fetchChild)) if (wasFor.get(resident) !== PURPOSE.fetchChild && wasFor.get(resident) !== PURPOSE.fight) seen.sentFrom.push(wasFor.get(resident)!);
      if (seconds > (10 * TICKS_PER_GAME_DAY) / DECISION_HZ) throw new Error("nobody was told off in ten days");
    }
    seen.grownUp = doing(state, PURPOSE.tellOff)[0]!;
    seen.children = doing(state, PURPOSE.toldOff);
    seen.afterLamps = tickAt(seconds) - lampsTick(state, tickAt(seconds));
    const child = intAt(state, seen.grownUp, RESIDENT_INT.companion);
    let last = { x: poses.x[seen.grownUp]!, z: poses.z[seen.grownUp]! };
    while (intAt(state, seen.grownUp, RESIDENT_INT.legPurpose) === PURPOSE.tellOff) {
      crowd.step((seconds += 0.1), [], true);
      const x = poses.x[seen.grownUp]!;
      const z = poses.z[seen.grownUp]!;
      seen.longestStep = Math.max(seen.longestStep, hypot2(x - last.x, z - last.z));
      last = { x, z };
      if (child < 0 || poses.activity[seen.grownUp] !== ACTIVITY.scold || poses.activity[child] !== ACTIVITY.hangHead) continue;
      seen.scolds += 0.1;
      const dx = poses.x[child]! - x;
      const dz = poses.z[child]! - z;
      seen.gap = hypot2(dx, dz);
      seen.offFace = (dx * detSin(poses.yaw[seen.grownUp]!) + dz * detCos(poses.yaw[seen.grownUp]!)) / seen.gap;
    }
  }, 120_000);

  it("when she has come, then it is after the lamps, and she walks up to a child of her own household and tells it off to its hanging head, close by and face to face", () => {
    const { state } = crowd;
    const day = dayOf(tickAt(seconds), state.startHour);
    expect(seen.afterLamps, "ticks after the lamps").toBeGreaterThan(0);
    expect(ageOf(state, seen.grownUp, day), "her age").toBeGreaterThanOrEqual(18);
    expect(seen.children.some((child) => intAt(state, child, RESIDENT_INT.home) === intAt(state, seen.grownUp, RESIDENT_INT.home)), "a child of hers is told off").toBe(true);
    expect(seen.scolds, "seconds she is drawn telling it off").toBeGreaterThan(5);
    expect(seen.gap, "how close she stands (m)").toBeLessThan(1.2);
    expect(seen.offFace, "how straight she looks at it, as a cosine").toBeGreaterThan(0.95);
    // She steps aside for whoever is leaving the court: half a meter at once is that, a snap to another spot was 2.4 m and more.
    expect(seen.longestStep, "the farthest she moved in a tenth of a second (m)").toBeLessThan(0.7);
  });

  it("when she sets out, then nobody leaves work for it", () => {
    expect(seen.sentFrom.length, "grown-ups who set out").toBeGreaterThan(0);
    expect(seen.sentFrom, "what they were at").not.toContain(NEED.work);
  });

  it("when it is over, then she and the child go home together, and both remember it", () => {
    const { state } = crowd;
    const home = intAt(state, seen.grownUp, RESIDENT_INT.home);
    const hers = seen.children.filter((child) => intAt(state, child, RESIDENT_INT.home) === home);
    expect(intAt(state, seen.grownUp, RESIDENT_INT.place), "where she goes").toBe(home);
    expect(hasLogged(state, seen.grownUp, EVENT_CODE.toldOffChild), "her life log").toBe(true);
    for (const child of hers) {
      expect(intAt(state, child, RESIDENT_INT.place), "where the child goes").toBe(home);
      expect(Math.abs(intAt(state, child, RESIDENT_INT.departTick) - intAt(state, seen.grownUp, RESIDENT_INT.departTick)), "ticks between their setting out").toBeLessThanOrEqual(1);
      expect(hasLogged(state, child, EVENT_CODE.gotToldOff), "the child's life log").toBe(true);
    }
  });
});
