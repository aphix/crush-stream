import { describe, expect, it } from "vitest";
import { blankPoint, Track } from "../world/track.ts";
import { square as squareFile } from "../world/track.test-util.ts";
import { meetsSoon, type Mover, QUIET_SECONDS, RespawnSpots, type Surroundings } from "./respawn-spot.ts";
import { onRoad } from "./session-drive.test-util.ts";

const square = new Track(squareFile());
const ME = 0;
const AT_S = 90;

/** Car `id` at `s` m along the square and `lateral` m left of its middle, driving on at `mps` (below 0: the other way). */
function driving(id: number, s: number, lateral: number, mps: number): Mover {
  const p = square.pointAt(s, blankPoint());
  return { id, x: p.x + p.tz * lateral, z: p.z - p.tx * lateral, vx: p.tx * mps, vz: p.tz * mps };
}

function spotAmong(cars: Mover[], solidAt: Surroundings["solidAt"] = () => false) {
  const spots = new RespawnSpots();
  const isFree = spots.find(square.path, AT_S, ME, { cars, solidAt });
  return { isFree, quiet: spots.best.quiet, ...onRoad(square, spots.best.x, spots.best.z) };
}

describe("given a car to be put back 90 m along the square's lap, on a straight", () => {
  it("when nobody is near, then it goes in the middle of the road, right there", () => {
    const spot = spotAmong([driving(1, 300, 0, 30)]);
    expect(spot.isFree).toBe(true);
    expect(Math.abs(spot.lateral), "metres off the middle").toBeLessThan(0.1);
    expect(spot.s).toBeCloseTo(AT_S, 0);
  });

  // mutation: sed -i 's/ || Math.abs(this.lateral\[n\]! - lateral) > PASSING_WIDTH) continue;/) continue;/' src/game/match/respawn-spot.ts
  it("when a car comes from behind along the left of the road, then it goes to the right of it", () => {
    const spot = spotAmong([driving(1, AT_S - 45, 2, 30)]);
    expect(spot.isFree).toBe(true);
    expect(spot.lateral, "metres left of the middle").toBeLessThan(-2);
  });

  // mutation: sed -i 's/      let gap = (s - this.arc\[n\]!) \* Math.sign(along);/      let gap = s - this.arc[n]!;/' src/game/match/respawn-spot.ts
  it("when a car comes at it the wrong way, then the spot it drives at is not taken", () => {
    const before = spotAmong([driving(1, AT_S + 45, 0, -30)]);
    expect(Math.abs(before.lateral), "metres off its lane").toBeGreaterThan(2.9);
  });

  // mutation: sed -i 's/if (lane > 0 \&\& about.solidAt(x, at.y, z)) continue;//' src/game/match/respawn-spot.ts
  it("when a post stands at one side of the road, then it goes to the other", () => {
    const left = spotAmong([driving(1, AT_S - 45, 0, 30)]);
    const right = spotAmong([driving(1, AT_S - 45, 0, 30)], (x, _y, z) => onRoad(square, x, z).lateral * left.lateral > 0);
    expect(right.isFree).toBe(true);
    expect(right.lateral * left.lateral, "the two sides").toBeLessThan(0);
  });

  // mutation: sed -i 's/if (hypot2(dx, dz) < CLEARANCE) return 0;/if (hypot2(dx, dz) < 0) return 0;/' src/game/match/respawn-spot.ts
  it("when a wreck lies across the road there, then it goes back to where the road is free behind it", () => {
    const spot = spotAmong([driving(1, AT_S, -3, 0), driving(2, AT_S, 0, 0), driving(3, AT_S, 3, 0)]);
    expect(spot.isFree).toBe(true);
    expect(spot.s, "metres along").toBeLessThan(AT_S - 5);
  });

  it("when cars fill the road from edge to edge behind it, then no spot is free, and it says how soon the best one is driven through", () => {
    const spot = spotAmong([-4.5, 0, 4.5].map((lateral, at) => driving(at + 1, AT_S - 60, lateral, 30)));
    expect(spot.isFree).toBe(false);
    expect(spot.quiet > 0 && spot.quiet < QUIET_SECONDS, `${spot.quiet.toFixed(2)} s`).toBe(true);
  });
});

describe("given a car that stands and one that drives at it from 15 m off at 20 m/s", () => {
  const stands: Mover = { id: 0, x: 0, z: 0, vx: 0, vz: 0 };
  const comes: Mover = { id: 1, x: 0, z: -15, vx: 0, vz: 20 };

  // mutation: sed -i 's/Math.max(0, Math.min(seconds, -(dx \* vx + dz \* vz) \/ closing))/0/' src/game/match/respawn-spot.ts
  it("when it is asked whether they meet, then within half a second they do, in the next tenth not, and not once it drives away", () => {
    expect(meetsSoon(stands, [stands, comes], 5.5, 0.5)).toBe(true);
    expect(meetsSoon(stands, [stands, comes], 5.5, 0.1)).toBe(false);
    expect(meetsSoon(stands, [stands, { ...comes, vz: -20 }], 5.5, 0.5)).toBe(false);
  });
});
