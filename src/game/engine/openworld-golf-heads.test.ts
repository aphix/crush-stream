import { describe, expect, it } from "vitest";
import { CivilianCrowd } from "../ai/civilians/civilian-crowd.ts";
import { MINUTES_PER_GAME_DAY } from "../ai/civilians/civilian-constants.ts";
import { CivilianRemote } from "../ai/civilians/civilian-remote.ts";
import { struckAt } from "../ai/civilians/society-golf.ts";
import { FRAME_HZ } from "../kernel/constants.ts";
import { layOutLots } from "../world/openworld/openworld-lots.ts";
import { buildOpenWorldMap } from "../world/openworld/openworld-map.ts";
import { TEES } from "../world/openworld/roof-range.ts";
import { GolfHeads, type HeadPorts } from "./openworld-golf-heads.ts";
import { OpenWorldGolf } from "./openworld-golf.ts";

const map = buildOpenWorldMap(layOutLots());
const SEED = 5;
const SWINGS = 3000;
const VICTIM = 1;
/** Torso height (m) of somebody on the street, and a spot in the park under the range. */
const TORSO = 1.11;
const SPOT = { x: 5, z: 12 } as const;
/** Longer (s) than such a ball flies. */
const THERE = 6;

type Walk = { x: number; z: number; velocityX: number; velocityZ: number };

/** A city at crowd second `seconds` with one player in the park, who may be moved, and the golfers' balls over it; `hits`: whom one met in the head. */
function park(seconds: number, ports: Partial<HeadPorts> = {}, isHost = true) {
  const crowd = new CivilianCrowd(map, SEED, 60, CivilianRemote.open((error) => { throw error; }), isHost);
  crowd.step(seconds, [], isHost);
  const player: Walk = { ...SPOT, velocityX: 0, velocityZ: 0 };
  const hits: number[] = [];
  const heads = new GolfHeads(crowd, {
    actorPlace: (actor, out) => (Object.assign(out, player, { y: TORSO }), actor === VICTIM),
    isFair: () => true,
    isClear: () => true,
    struck: (victim) => void hits.push(victim),
    ...ports,
  });
  return { crowd, player, hits, heads, golf: new OpenWorldGolf(map, null, heads) };
}

/** Flies swing `swing`'s ball at the player's head, who moves as he does and at `turnAt` s turns to `then`. */
function shoot({ golf, heads, player, hits, crowd }: ReturnType<typeof park>, then: Partial<Walk> = {}, turnAt = Infinity): number[] {
  const swing = 0;
  const aim = new Float64Array(3);
  expect(heads.find(0, golf.tees[0]!, golf.tees[1]!, golf.tees[2]!, NaN, aim), "control: he is gone for").toBe(true);
  golf["headSwing"][0] = swing;
  golf["headAim"].set(aim, 0);
  golf.strike(crowd.state.seed, 0, swing, false);
  for (let step = 1; step < THERE * FRAME_HZ; step++) {
    if (step === Math.round(turnAt * FRAME_HZ)) Object.assign(player, then);
    player.x += player.velocityX / FRAME_HZ;
    player.z += player.velocityZ / FRAME_HZ;
    golf.advance(struckAt(0, swing) + (step + 0.5) / FRAME_HZ);
  }
  return hits;
}

/** How many of `SWINGS` swings go for the player's head, a day of his own for each. */
function shotsAt(ports: Partial<HeadPorts>, schoolDay = false): number {
  const { golf, heads, crowd } = park(1, ports);
  let shots = 0;
  for (let swing = 0; swing < SWINGS; swing++) {
    heads["aimedDay"].fill(-1);
    const tee = swing % TEES.length;
    golf.strike(crowd.state.seed, tee, swing, schoolDay);
    if (golf["headSwing"][tee] === swing) shots++;
  }
  return shots;
}

describe("given a player on foot in the park under the driving range", () => {
  it("when the golfers have a clear line to him, then about three swings in a hundred go for his head, and none when they have not or he is no fair game", () => {
    const share = (100 * shotsAt({})) / SWINGS;
    expect(share, "of a hundred").toBeGreaterThan(2);
    expect(share, "of a hundred").toBeLessThan(4);
    expect(shotsAt({ isClear: () => false }), "behind something").toBe(0);
    expect(shotsAt({ isFair: () => false }), "seated, held or just set down").toBe(0);
  });

  it("when he stands or walks straight on, then the ball meets his head once; when he stops or turns on its way, then it misses", () => {
    expect(shoot(park(1)).join(), "standing").toBe(`${VICTIM}`);
    const walks: Partial<Walk> = { velocityX: 1.4, velocityZ: 0.3 };
    const walking = park(1);
    Object.assign(walking.player, walks);
    expect(shoot(walking).join(), "walking on").toBe(`${VICTIM}`);
    const stopping = park(1);
    Object.assign(stopping.player, walks);
    expect(shoot(stopping, { velocityX: 0, velocityZ: 0 }, 0.5), "he stops").toEqual([]);
    expect(shoot(park(1), { velocityX: 1.4 }, 0.8), "he steps aside").toEqual([]);
  });

  it("when one has gone for him, then none does for the rest of the game day, and the next day one may", () => {
    const { golf, heads, crowd } = park(1);
    const goes = (): boolean => heads.find(0, golf.tees[0]!, golf.tees[1]!, golf.tees[2]!, NaN, new Float64Array(3));
    expect([goes(), goes()], "the same day").toEqual([true, false]);
    crowd.step(MINUTES_PER_GAME_DAY + 1, [], true);
    expect(goes(), "the next day").toBe(true);
  });

  it("when a guest hears of the ball after it has left the mat on his machine, then it flies there as it does at the host", () => {
    const host = park(struckAt(0, 0) + 0.01);
    const aim = new Float64Array(3);
    host.golf["headSwing"][0] = -1;
    expect(host.heads.find(0, host.golf.tees[0]!, host.golf.tees[1]!, host.golf.tees[2]!, NaN, aim)).toBe(true);
    host.golf["headSwing"][0] = 0;
    host.golf["headAim"].set(aim, 0);
    const guest = park(1, {}, false);
    const balls = [host, guest].map(({ golf, crowd }) => golf.strike(crowd.state.seed, 0, 0, false));
    guest.golf.advance(struckAt(0, 0) + 0.2);
    guest.golf["hearHeads"](host.crowd.eventLog());
    const places = [host, guest].map(({ golf }, at) => {
      golf.advance(struckAt(0, 0) + 1.505);
      const ball = balls[at]!;
      return [golf.x[ball], golf.y[ball], golf.z[ball]].join();
    });
    expect(places[1]).toBe(places[0]);
    for (const { golf } of [host, guest]) golf.advance(struckAt(0, 0) + THERE);
    expect([host.hits, guest.hits].map((hits) => hits.join()).join(" and "), "it meets him on both").toBe(`${VICTIM} and ${VICTIM}`);
  });
});
