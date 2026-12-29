import { afterAll, beforeAll, describe, expect, it } from "vitest";
import "../kernel/rapier-node.test-util.ts";
import { FRAME_HZ } from "../kernel/constants.ts";
import { must } from "../kernel/must.test-util.ts";
import { detCos, detSin, hypot2 } from "../kernel/physics-core.js";
import { STANDING } from "../ai/openworld-traffic/traffic-ports.ts";
import { setGround } from "../world/ground.ts";
import type { CrashEngine } from "./engine.ts";
import { bootEngine, runSeconds, stubBrowser } from "./engine-headless.test-util.ts";

const SEED = 1;
const FRAME = 1 / FRAME_HZ;
const PULL_OUTS = 8;
/** Seconds a car has to be out of its space and past the one ahead: about five, and at some of the spaces a car in the lane goes first, with nothing standing ahead too. */
const OUT_S = 10;
const OUT_M = 8;
/** The spaces tried are this many apart, so they lie all over the city. */
const EVERY = 23;

let engine: CrashEngine;

beforeAll(async () => {
  stubBrowser();
  globalThis.location.hash = `#scene=openworld&seed=${SEED.toString(16)}`;
  engine = await bootEngine();
});
afterAll(() => {
  engine.dispose();
  setGround(null);
});

/** The city as it starts, half a second in: the same for every pull-out. */
function freshCity(): void {
  engine["pinnedSeed"] = SEED;
  engine.reset();
  engine["pinnedSeed"] = null;
  runSeconds(engine, 0.5);
}

function traffics() {
  const traffic = engine["openWorld"]["traffic"];
  must(traffic, "the city has traffic");
  return { traffic, spots: traffic.parkingSpots, standing: traffic["context"].standing };
}

describe("given a patrol car on call sent to a space of city 1 whose neighbour behind is empty as it sets off", () => {
  // mutation: sed -i '/^    if (this.driver.remaining(id, this.routes\[slot\]!) > PARK_LOOK) this.planner.layPullIn(/d' src/game/ai/openworld-traffic/mover-fleet.ts
  it("when the city stands a resident's sedan in that one meanwhile, then it swings in wide of it and parks: nobody is crushed, and the sedan has not moved (it was rammed at 3 m/s)", () => {
    // Where the city stands a car in its first two seconds, the next space free, and a free one a block back on that side of the street to set off from.
    freshCity();
    const { traffic: seen, spots, standing: stood } = traffics();
    const empty = Array.from(stood, (stands, spot) => stands === STANDING.none && seen.spotIsFree(spot));
    runSeconds(engine, 2);
    const wayOf = (spot: number, other: number): number => (spots.x[spot]! - spots.x[other]!) * detSin(spots.yaw[spot]!) + (spots.z[spot]! - spots.z[other]!) * detCos(spots.yaw[spot]!);
    const isBlockBack = (from: number, space: number): boolean =>
      empty[from]! && seen.spotIsFree(from) && spots.heading[from] === spots.heading[space] && wayOf(space, from) > 40 && hypot2(spots.x[space]! - spots.x[from]!, spots.z[space]! - spots.z[from]!) < wayOf(space, from) + 0.1 && wayOf(space, from) < 130;
    const starts = empty.map((_, space) => (empty[space - 1] && stood[space - 1] !== STANDING.none && empty[space] && seen.spotIsFree(space) && wayOf(space, space - 1) > 5 && wayOf(space, space - 1) < 7 ? empty.findIndex((_, from) => isBlockBack(from, space)) : -1));
    const space = starts.findIndex((from) => from >= 0);
    expect(space, "control: a space whose neighbour the city fills").toBeGreaterThan(0);
    freshCity();
    const { traffic, standing } = traffics();
    const trip = traffic.spawnDrivenCar(-1, starts[space]!, space, { urgent: true });
    must(trip, "it sets off");
    trip.onCall = true;
    expect(standing[space - 1], "control: nobody stands behind the space yet").toBe(STANDING.none);
    runSeconds(engine, 2);
    const sedan = engine["live"]().find(({ stored, group }) => !stored && hypot2(group.position.x - spots.x[space - 1]!, group.position.z - spots.z[space - 1]!) < 1);
    must(sedan, "control: the city has stood a car there");
    let crushed = false;
    let pushed = 0;
    for (let seconds = 0; seconds < 20 && !trip.arrived; seconds += FRAME) {
      engine.advance(FRAME, { frameDt: FRAME });
      crushed ||= [engine["live"]()[trip.index]!, sedan].some(({ deform }) => deform.massActive && deform.crushing);
      pushed = Math.max(pushed, hypot2(sedan.velocity.x, sedan.velocity.z));
    }
    expect(crushed, "a body is crushed").toBe(false);
    expect(trip.arrived, "it has parked").toBe(true);
    expect(pushed, "the sedan was pushed (m/s)").toBeLessThan(0.05);
  });
});

describe("given the player's own car left in the space right ahead of one that a car of the city is told to leave", () => {
  // mutation: sed -i 's/^      if (way !== WAY_OUT.free) exit.begin(.*$//' src/game/ai/openworld-traffic/mover-fleet.ts
  it("when it leaves, at eight spaces all over the city, then it is out within ten seconds, no body is crushed and his car has not moved (each time it rammed his)", () => {
    let tried = 0;
    for (let space = 3; tried < PULL_OUTS; space += EVERY) {
      freshCity();
      const traffic = engine["openWorld"]["traffic"];
      must(traffic, "the city has traffic");
      const { parkingSpots: spots } = traffic;
      expect(space, "control: spaces enough for eight pull-outs").toBeLessThan(spots.count - 1);
      const isPair = spots.heading[space] === spots.heading[space + 1] && Math.abs(hypot2(spots.x[space + 1]! - spots.x[space]!, spots.z[space + 1]! - spots.z[space]!) - 6) < 0.1;
      if (!isPair || !traffic.spotIsFree(space) || !traffic.spotIsFree(space + 1)) continue;
      const own = engine["live"]()[0]!;
      own.spawnFacing(spots.x[space + 1]!, spots.z[space + 1]!, spots.yaw[space + 1]!, 0);
      runSeconds(engine, 0.2);
      const trip = traffic.spawnDrivenCar(-1, space, traffic.nearestSpot(-spots.x[space]!, -spots.z[space]!));
      if (trip === null) continue;
      tried++;
      const car = engine["live"]()[trip.index]!;
      const left = { x: own.group.position.x, z: own.group.position.z };
      let crushed = false;
      let away = 0;
      for (let seconds = 0; seconds < OUT_S && away < OUT_M; seconds += FRAME) {
        engine.advance(FRAME, { frameDt: FRAME });
        away = hypot2(car.group.position.x - spots.x[space]!, car.group.position.z - spots.z[space]!);
        crushed ||= [car, own].some(({ deform }) => deform.massActive && deform.crushing);
      }
      expect(away, `space ${space}: metres from its space`).toBeGreaterThanOrEqual(OUT_M);
      expect(crushed, `space ${space}: a body is crushed`).toBe(false);
      expect(hypot2(own.group.position.x - left.x, own.group.position.z - left.z), `space ${space}: his car was pushed (m)`).toBeLessThan(0.01);
    }
  });
});
