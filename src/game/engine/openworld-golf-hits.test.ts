import { describe, expect, it } from "vitest";
import { ACTIVITY } from "../ai/civilians/civilian-activity.ts";
import { ADULT_AGE } from "../ai/civilians/civilian-ages.ts";
import { tickAt } from "../ai/civilians/civilian-clock.ts";
import { MINUTES_PER_GAME_DAY } from "../ai/civilians/civilian-constants.ts";
import { CivilianCrowd } from "../ai/civilians/civilian-crowd.ts";
import { LookRay } from "../ai/civilians/civilian-look.ts";
import { residentNameText } from "../ai/civilians/civilian-mood.ts";
import { CivilianRemote } from "../ai/civilians/civilian-remote.ts";
import { rumorLines } from "../ai/civilians/rumor-words.ts";
import { struckAt } from "../ai/civilians/society-golf.ts";
import { FRAME_HZ } from "../kernel/constants.ts";
import { hypot3 } from "../kernel/physics-core.js";
import { layOutLots } from "../world/openworld/openworld-lots.ts";
import { buildOpenWorldMap } from "../world/openworld/openworld-map.ts";
import { TEES } from "../world/openworld/roof-range.ts";
import { GolfHits } from "./openworld-golf-hits.ts";
import { type GolfTargets, OpenWorldGolf } from "./openworld-golf.ts";

const map = buildOpenWorldMap(layOutLots());
const SEED = 5;
const SWINGS = 1200;
const GOLFER = 7;
/** Somebody in the park and a car on the street under the range. */
const PERSON = [12, 1.2, 4] as const;
const CAR = [-30, 1.1, -36] as const;

type Shot = { swing: number; at: readonly [number, number, number]; nearest: number };

/** Every bad shot of `SWINGS` that goes for the person or the car, and how near (m) its ball comes. */
function badShots(): Shot[] {
  const shots: Shot[] = [];
  for (let swing = 0; swing < SWINGS; swing++) {
    let at: Shot["at"] | null = null;
    const aimAt = (point: Shot["at"], out: Float64Array): boolean => (out.set(point), (at = point), true);
    const targets: GolfTargets = { person: (_, out) => aimAt(PERSON, out), standingCar: (_, out) => aimAt(CAR, out), meet: () => Infinity, cracked: () => {} };
    const golf = new OpenWorldGolf(map, targets);
    const tee = swing % TEES.length;
    const ball = golf.strike(SEED, tee, swing, true);
    if (at === null) continue;
    let nearest = Infinity;
    for (let step = 1; step < 6 * FRAME_HZ; step++) {
      golf.advance(struckAt(tee, swing) + (step + 0.5) / FRAME_HZ);
      nearest = Math.min(nearest, hypot3(golf.x[ball]! - at[0], golf.y[ball]! - at[1], golf.z[ball]! - at[2]));
    }
    shots.push({ swing, at, nearest });
  }
  return shots;
}

/** How many swings of `SWINGS` crack a pane, and how far (m) from the house fronts beyond the park the cracks are. */
function crackedPanes(): { cracks: number; golf: OpenWorldGolf } {
  const golf = new OpenWorldGolf(map);
  let cracks = 0;
  for (let swing = 0; swing < SWINGS; swing++) {
    const before = Math.max(...golf.crackedAt);
    golf.strike(SEED, 0, swing, true);
    golf.advance(struckAt(0, swing) + 13);
    if (Math.max(...golf.crackedAt) > before) cracks++;
  }
  return { cracks, golf };
}

describe("given a golfer whose swing goes badly wrong", () => {
  // mutation: sed -i 's/    const pulled = (STEP \* STEP \* steps \* (steps + 1)) \/ 2;/    const pulled = (STEP * STEP * steps * steps) \/ 3;/' src/game/engine/openworld-golf.ts
  it("when the ball goes for somebody in the park or a standing car, then it bends back onto it, about one swing in thirteen", () => {
    const shots = badShots();
    expect(shots.length, "of 1200").toBeGreaterThan(60);
    expect(shots.length, "of 1200").toBeLessThan(130);
    expect(shots.filter(({ nearest }) => nearest > 0.35).slice(0, 5)).toEqual([]);
  });

  // mutation: sed -i 's/      if (this.window\[ball\]! >= 0) this.crack(ball);//' src/game/engine/openworld-golf.ts
  it("when it goes for a window, then a pane beyond the park is cracked, and it is whole again a game day later", () => {
    const { cracks, golf } = crackedPanes();
    expect(cracks, "of 1200 swings").toBeGreaterThan(80);
    const last = golf.crackedAt.indexOf(Math.max(...golf.crackedAt));
    expect(golf.crackAt[3 * last + 2], "the fronts beyond the park").toBeGreaterThan(40);
    golf.advance(golf.crackedAt[last]! + MINUTES_PER_GAME_DAY - 1);
    expect(golf.cracked, "a day less a minute later").toBe(1);
    golf.advance(golf.crackedAt[last]! + MINUTES_PER_GAME_DAY + 1);
    expect(golf.cracked, "a day later").toBe(0);
  });
});

/** The morning's city with resident 0 set in the middle of the park at age `age`, a ball on its way at his chest, and what became of him. */
function inTheWay(age: number): { hits: GolfHits; crowd: CivilianCrowd; ray: LookRay } {
  const crowd = new CivilianCrowd(map, SEED, 60, CivilianRemote.open((error) => { throw error; }), true);
  crowd.step(1, [], true);
  const { poses } = crowd;
  poses.shown.fill(0);
  poses.shown[0] = 1;
  poses.age[0] = age;
  poses.activity[0] = ACTIVITY.none;
  poses.feetY[0] = 0;
  poses.x[0] = PERSON[0];
  poses.z[0] = PERSON[2];
  const ray = Object.assign(new LookRay(), { eyeX: PERSON[0] - 1, eyeY: PERSON[1], eyeZ: PERSON[2], dirX: 1, dirY: 0, dirZ: 0 });
  return { hits: new GolfHits(crowd, { cars: () => [], pickCar: () => {}, shotSparks: () => {}, isClient: () => false }), crowd, ray };
}

describe("given somebody in the way of a golf ball in the park", () => {
  // mutation: sed -i 's/poses.age\[who\]! < ADULT_AGE ? 1 : 0;/false ? 1 : 0;/' src/game/engine/openworld-golf-hits.ts
  it("when it is a child, then the ball goes past, and nobody aims at one", () => {
    const { hits, ray } = inTheWay(ADULT_AGE - 1);
    expect(hits.meet(ray, 2, GOLFER)).toBe(Infinity);
    expect(hits.person(0, new Float64Array(3))).toBe(false);
  });

  // mutation: sed -i 's/      const isFelled = day !== this.felledDay;/      const isFelled = true;/' src/game/engine/openworld-golf-hits.ts
  it("when it is a grown-up, then the first of the day goes down and the next only feels it", () => {
    const { hits, crowd, ray } = inTheWay(40);
    expect(hits.person(0, new Float64Array(3)), "somebody to aim at").toBe(true);
    expect(hits.meet(ray, 2, GOLFER), "metres to his chest").toBeCloseTo(1, 1);
    expect(crowd.poses.shown[0], "he goes down").toBe(0);
    crowd.poses.shown[0] = 1;
    hits.meet(ray, 2, GOLFER);
    expect(crowd.poses.shown[0], "the next one stays on his feet").toBe(1);
  });

  // mutation: sed -i 's/^    this.tell(NEWS.golfPane, golfer, x, z);//' src/game/engine/openworld-golf-hits.ts
  it("when a ball cracks a pane by day, then those who saw it know whose it was and that he blames the wind", () => {
    const crowd = new CivilianCrowd(map, SEED, 60, CivilianRemote.open((error) => { throw error; }), true);
    let seconds = 0;
    while (seconds < 500) crowd.step((seconds += 0.5), [], true);
    const hits = new GolfHits(crowd, { cars: () => [], pickCar: () => {}, shotSparks: () => {}, isClient: () => false });
    const who = Array.from({ length: crowd.state.capacity }, (_, resident) => resident).find((resident) => crowd.poses.shown[resident] === 1 && resident !== GOLFER)!;
    hits.cracked(crowd.poses.x[who]!, crowd.poses.z[who]!, GOLFER);
    for (const until = seconds + 10; seconds < until; ) crowd.step((seconds += 0.5), [], true);
    const told = Array.from({ length: crowd.state.capacity }, (_, resident) => rumorLines(crowd.state, resident, tickAt(seconds))).flat();
    expect(told.filter((line) => line.includes(residentNameText(crowd.state, GOLFER)) && line.includes("blames the wind")).length, "people who can tell it").toBeGreaterThan(0);
  });
});
