import { describe, expect, it } from "vitest";
import { ACTIVITY } from "../ai/civilians/civilian-activity.ts";
import { PLACE_NAMES } from "../ai/civilians/civilian-cast.ts";
import { CivilianCrowd } from "../ai/civilians/civilian-crowd.ts";
import { LookRay, placeMet } from "../ai/civilians/civilian-look.ts";
import { CivilianRemote } from "../ai/civilians/civilian-remote.ts";
import { struckAt } from "../ai/civilians/society-golf.ts";
import { FRAME_HZ } from "../kernel/constants.ts";
import { hypot2 } from "../kernel/physics-core.js";
import { layOutLots } from "../world/openworld/openworld-lots.ts";
import { buildOpenWorldMap } from "../world/openworld/openworld-map.ts";
import { TEES } from "../world/openworld/roof-range.ts";
import { BALL, GOLF_BALLS, OpenWorldGolf } from "./openworld-golf.ts";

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

/** The swings out of 300 whose ball flies or rolls low past the school's door. */
function pastTheDoor(schoolDay: boolean): number[] {
  return Array.from({ length: 300 }, (_, swing) => swing).filter((swing) => {
    const tee = swing % TEES.length;
    const golf = new OpenWorldGolf(map);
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
  // mutation: sed -i 's/      while (this.flown\[ball\]! < steps/      if (this.flown[ball]! < steps/' src/game/engine/openworld-golf.ts
  it("when one machine draws sixty times a second and another four, then a ball is at the same place on both", () => {
    for (let swing = 0; swing < 20; swing++) {
      const often = flown(1, swing, false, 3, 1 / FRAME_HZ);
      const seldom = flown(1, swing, false, 3, 1 / 4);
      expect([seldom.golf.x[seldom.ball], seldom.golf.y[seldom.ball], seldom.golf.z[seldom.ball]].join(), `swing ${swing}`).toBe([often.golf.x[often.ball], often.golf.y[often.ball], often.golf.z[often.ball]].join());
    }
  });

  // mutation: sed -i 's/    if (wall.index >= 0) {/    if (wall.index >= 9999) {/' src/game/engine/openworld-golf.ts
  // mutation: sed -i 's/ - this.y\[ball\]!) : 0;$/ - this.y[ball]!) * 0 : 0;/' src/game/engine/openworld-golf.ts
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
  // mutation: sed -i 's/^const CLEAR_OF_SCHOOL = 0.24;/const CLEAR_OF_SCHOOL = 0;/' src/game/engine/openworld-golf.ts
  it("when children are about, then no ball comes low past its door, and when they are not, some do", () => {
    expect(pastTheDoor(true), "on a school day").toEqual([]);
    expect(pastTheDoor(false).length, "control: with nobody there").toBeGreaterThan(3);
  });
});

describe("given a crowd whose golfers swing on the roofs", () => {
  // mutation: sed -i 's/      if (swing === this.lastSwing\[tee\]) continue;//' src/game/engine/openworld-golf.ts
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
});
