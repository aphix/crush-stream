import { describe, expect, it } from "vitest";
import { ACTIVITY } from "../ai/civilians/civilian-activity.ts";
import { PLACE_NAMES } from "../ai/civilians/civilian-cast.ts";
import { dayOf, hourOfDay } from "../ai/civilians/civilian-clock.ts";
import { FRIDAY, TICKS_PER_GAME_DAY, TICKS_PER_GAME_HOUR } from "../ai/civilians/civilian-constants.ts";
import { CivilianCrowd } from "../ai/civilians/civilian-crowd.ts";
import { LookRay, placeMet } from "../ai/civilians/civilian-look.ts";
import { CivilianRemote } from "../ai/civilians/civilian-remote.ts";
import { weekdayOf } from "../ai/civilians/civilian-story.ts";
import { struckAt, swingNumber } from "../ai/civilians/society-golf.ts";
import { FRAME_HZ } from "../kernel/constants.ts";
import { hypot2 } from "../kernel/physics-core.js";
import { layOutLots } from "../world/openworld/openworld-lots.ts";
import { buildOpenWorldMap } from "../world/openworld/openworld-map.ts";
import { PLAYERS_TEE, TEES } from "../world/openworld/roof-range.ts";
import { BALL, GOLF_BALLS, type GolfTargets, MAT_TAKEN, OpenWorldGolf } from "./openworld-golf.ts";

const map = buildOpenWorldMap(layOutLots());
const school = map.places.find((place) => place.name === PLACE_NAMES.school)!;
const SEED = 5;
/** Over every roof (m). */
const SKY = 60;
/** Longer (s) than any ball flies, and shorter than one lies. */
const DOWN_AFTER = 13;
/** A ball under this height (m) can hit somebody on the street, and one this near (m) to the school's door a child who comes out of it. */
const LOW = 2;
const AT_THE_DOOR = 9;

/** Where the ball of `swing` on mat `tee` is `after` seconds, looked at every `every` s. */
function flown(tee: number, swing: number, schoolDay: boolean, after: number, every: number): { golf: OpenWorldGolf; ball: number } {
  const golf = new OpenWorldGolf(map);
  const ball = golf.strike(SEED, tee, swing, schoolDay);
  for (let seconds = every; seconds < after; seconds += every) golf.advance(struckAt(tee, swing) + seconds);
  golf.advance(struckAt(tee, swing) + after);
  return { golf, ball };
}

/** Somebody and a car on the sidewalk by the school's door, as the only ones a bad shot can find. */
const BY_THE_DOOR: GolfTargets = { person: (_, out) => atDoor(out), standingCar: (_, out) => atDoor(out), meet: () => Infinity, cracked: () => {} };
const atDoor = (out: Float64Array): boolean => (out.set([school.doorX, 1.1, school.doorZ - 3]), true);

/** The swings out of `swings` whose ball flies or rolls low past the school's door, with `targets` to find. */
function pastTheDoor(schoolDay: boolean, swings = 300, targets: GolfTargets | null = null): number[] {
  return Array.from({ length: swings }, (_, swing) => swing).filter((swing) => {
    const tee = swing % TEES.length;
    const golf = new OpenWorldGolf(map, targets);
    const ball = golf.strike(SEED, tee, swing, schoolDay);
    for (let seconds = 0; seconds < DOWN_AFTER; seconds += 0.1) {
      golf.advance(struckAt(tee, swing) + seconds);
      if (golf.y[ball]! < LOW && hypot2(golf.x[ball]! - school.doorX, golf.z[ball]! - school.doorZ) < AT_THE_DOOR) return true;
    }
    return false;
  });
}

/** How high (m) the roof over (x, z) is; 0 under the open sky. */
function roofOver(x: number, z: number): number {
  const down = Object.assign(new LookRay(), { eyeX: x, eyeY: SKY, eyeZ: z, dirX: 0, dirY: -1, dirZ: 0 });
  const { index, along } = placeMet(map, down, SKY, { index: -1, along: Infinity });
  return index < 0 ? 0 : SKY - along;
}

describe("given golf balls on their way over the city", () => {
  it("when one machine draws sixty times a second and another four, then a ball is at the same place on both", () => {
    for (let swing = 0; swing < 20; swing++) {
      const often = flown(1, swing, false, 3, 1 / FRAME_HZ);
      const seldom = flown(1, swing, false, 3, 1 / 4);
      expect([seldom.golf.x[seldom.ball], seldom.golf.y[seldom.ball], seldom.golf.z[seldom.ball]].join(), `swing ${swing}`).toBe([often.golf.x[often.ball], often.golf.y[often.ball], often.golf.z[often.ball]].join());
    }
  });

  it("when they have come down, then each lies on the ground under the open sky or on a roof, and none inside a building", () => {
    const wrong: string[] = [];
    let onRoofs = 0;
    for (let swing = 0; swing < 600; swing++) {
      const { golf, ball } = flown(swing % TEES.length, swing, false, DOWN_AFTER, DOWN_AFTER);
      const roof = roofOver(golf.x[ball]!, golf.z[ball]!);
      if (golf.state[ball] !== BALL.lies) wrong.push(`${swing} is still on its way`);
      if (Math.abs(golf.y[ball]! - roof) > 0.1) wrong.push(`${swing} lies ${golf.y[ball]!.toFixed(1)} m up, the roof there is at ${roof.toFixed(1)}`);
      if (roof > LOW) onRoofs++;
    }
    expect(wrong.slice(0, 5)).toEqual([]);
    expect(onRoofs, "control: on roofs").toBeGreaterThan(2);
  });
});

describe("given the school over the park from the driving range", () => {
  it("when children are about, then no ball comes low past its door, and when they are not, some do", () => {
    expect(pastTheDoor(true), "on a school day").toEqual([]);
    expect(pastTheDoor(false).length, "control: with nobody there").toBeGreaterThan(3);
  });

  it("when the hours of a week are gone through, then children count as about on the way there and home, Monday to Friday, and not while they are in class", () => {
    const { state } = new CivilianCrowd(map, SEED, 60, CivilianRemote.open((error) => { throw error; }), true);
    const golf = new OpenWorldGolf(map);
    const hours: Record<string, Set<number>> = { week: new Set(), weekend: new Set() };
    for (let tick = 0; tick < 7 * TICKS_PER_GAME_DAY; tick += TICKS_PER_GAME_HOUR / 2) {
      if (golf["isSchoolRun"](state, tick)) hours[weekdayOf(state, dayOf(tick, state.startHour)) > FRIDAY ? "weekend" : "week"]!.add(hourOfDay(tick, state.startHour));
    }
    expect([...hours.week!].sort((a, b) => a - b), "Monday to Friday").toEqual([8, 9, 15]);
    expect(hours.weekend!.size, "at the weekend").toBe(0);
  });

  it("when somebody or a car is by its door while children are about, then no bad shot goes for them", () => {
    expect(pastTheDoor(true, 600, BY_THE_DOOR), "on a school day").toEqual([]);
    expect(pastTheDoor(false, 600, BY_THE_DOOR).length, "control: with no children there").toBeGreaterThan(15);
  });
});

describe("given a crowd whose golfers swing on the roofs", () => {
  it("when it is watched for a day, then every whole swing sends off one ball, and there are never more than there is room for", () => {
    const crowd = new CivilianCrowd(map, SEED, 150, CivilianRemote.open((error) => { throw error; }), true);
    const golf = new OpenWorldGolf(map);
    const { poses } = crowd;
    const wasSwinging = new Uint8Array(poses.count);
    let swings = 0;
    let struck = 0;
    const strike = golf.strike.bind(golf);
    golf.strike = (...drive) => (struck++, strike(...drive));
    for (let seconds = 0.5; seconds < 1440; seconds += 0.5) {
      crowd.step(seconds, [], true);
      golf.frame(crowd);
      for (let resident = 0; resident < poses.count; resident++) {
        const swinging = poses.shown[resident] === 1 && poses.activity[resident] === ACTIVITY.teeOff;
        if (swinging && wasSwinging[resident] === 0) swings++;
        wasSwinging[resident] = swinging ? 1 : 0;
      }
      expect(golf.shown).toBeLessThanOrEqual(GOLF_BALLS + TEES.length);
    }
    expect(swings, "swings of the day").toBeGreaterThan(20);
    expect(struck).toBe(swings);
  });

  it("when a player comes to a mat at any time of the day, then the one by the bag is always his, and the others are at times taken", () => {
    const crowd = new CivilianCrowd(map, SEED, 150, CivilianRemote.open((error) => { throw error; }), true);
    const golf = new OpenWorldGolf(map);
    const taken = Array.from(TEES, () => 0);
    let looks = 0;
    for (let seconds = 1; seconds < 1440; seconds += 2, looks++) {
      crowd.step(seconds, [], true);
      for (let tee = 0; tee < TEES.length; tee++) {
        const found = golf.teeNear(crowd, golf.tees[3 * tee]! + 0.3, golf.tees[3 * tee + 1]!, golf.tees[3 * tee + 2]! + 0.3);
        if (found === MAT_TAKEN) taken[tee]!++;
        else expect(found, `mat ${tee} at ${seconds} s`).toBe(tee);
      }
    }
    expect(taken[PLAYERS_TEE], "times his is taken").toBe(0);
    for (const tee of [0, 1]) expect(taken[tee], `times mat ${tee} is taken`).toBeGreaterThan(5);
    expect(taken[1], "of all looks").toBeLessThan(looks);
  });

  it("when the clock goes on by sixtieths of a second, as the host's does, then every ball struck is on its way a frame later", () => {
    const crowd = new CivilianCrowd(map, SEED, 150, CivilianRemote.open((error) => { throw error; }), true);
    const golf = new OpenWorldGolf(map);
    const fresh: number[] = [];
    let struck = 0;
    let flying = 0;
    const strike = golf.strike.bind(golf);
    golf.strike = (...drive) => (struck++, fresh.push(strike(...drive)), fresh.at(-1)!);
    let seconds = 0;
    for (let step = 1; step < 1440 * FRAME_HZ; step++) {
      seconds += 1 / FRAME_HZ;
      // The city need not be stepped as finely, except about the moment a ball is struck.
      const nearStrike = Array.from(TEES, (_, tee) => Math.abs(seconds - struckAt(tee, swingNumber(tee, seconds)))).some((away) => away < 3 / FRAME_HZ);
      if (!nearStrike && step % 30 !== 0) continue;
      const before = fresh.splice(0);
      crowd.step(seconds, [], true);
      golf.frame(crowd);
      flying += before.filter((ball) => golf.state[ball] === BALL.flies).length;
    }
    expect(struck, "balls of the day").toBeGreaterThan(20);
    expect(flying, "on their way a frame later").toBe(struck);
  });
});
