import { afterAll, beforeAll, describe, expect, it } from "vitest";
import "../kernel/rapier-node.test-util.ts";
import { FRAME_HZ } from "../kernel/constants.ts";
import { must } from "../kernel/must.test-util.ts";
import { hypot2 } from "../kernel/physics-core.js";
import { setGround } from "../world/ground.ts";
import { HEADING, HEADING_COUNT, HEADING_DX, HEADING_DZ, junctionIndex } from "../world/openworld/openworld-roads.ts";
import type { CrashEngine } from "./engine.ts";
import { bootEngine, runSeconds, stubBrowser } from "./engine-headless.test-util.ts";

const FRAME = 1 / FRAME_HZ;
/** Two cars whose middles come this near (m) at a crossing are at it together. */
const TOGETHER_M = 25;

let engine: CrashEngine;

beforeAll(async () => {
  stubBrowser();
  globalThis.location.hash = "#scene=openworld&seed=1";
  engine = await bootEngine();
  runSeconds(engine, 0.5);
});
afterAll(() => {
  engine.dispose();
  setGround(null);
});

/** The city of `seed` as it starts. */
function startCity(seed: number): void {
  engine["pinnedSeed"] = seed;
  engine.reset();
  engine["pinnedSeed"] = null;
}

/** `seconds` go by: how near (m) the cars `one` and `two` come, and when (s) the body of either is first crushed (Infinity: never). */
function meet(one: number, two: number, seconds: number): { near: number; crushed: number } {
  const seen = { near: Infinity, crushed: Infinity };
  for (let frame = 0; frame < seconds * FRAME_HZ; frame++) {
    engine.advance(FRAME, { frameDt: FRAME });
    const [a, b] = [engine["live"]()[one]!, engine["live"]()[two]!];
    seen.near = Math.min(seen.near, hypot2(a.group.position.x - b.group.position.x, a.group.position.z - b.group.position.z));
    if (seen.crushed === Infinity && [a, b].some(({ deform }) => deform.massActive && deform.crushing)) seen.crushed = frame * FRAME;
  }
  return seen;
}

describe("given two cars that no light holds, coming to one crossing from the side", () => {
  // mutation: sed -i 's/^    if (this.urgent\[slot\] === 1) order.ask(.*$//' src/game/ai/openworld-traffic/mover-fleet.ts
  it("when they are the two patrol cars of city 7, which set out as it starts and are at the crossing five seconds later, then neither is crushed (they hit each other at 6 m/s)", () => {
    startCity(7);
    runSeconds(engine, 0.3);
    const patrol = engine["live"]().flatMap((car, id) => (car.style.id === "police" && !car.stored ? [id] : []));
    const near: number[] = [];
    for (const [at, one] of patrol.entries())
      for (const two of patrol.slice(at + 1)) {
        startCity(7);
        const seen = meet(one, two, 7);
        near.push(seen.near);
        expect(seen.crushed, `cars ${one} and ${two}: crushed at (s)`).toBe(Infinity);
      }
    expect(Math.min(...near), "control: two of them are at a crossing together (m)").toBeLessThan(TOGETHER_M);
  });

  // mutation: sed -i 's/^    if (this.urgent\[slot\] === 1) order.ask(.*$//' src/game/ai/openworld-traffic/mover-fleet.ts
  it("when a patrol car on call and the ambulance come to it, the ambulance two seconds sooner, then neither is crushed (they hit each other)", () => {
    startCity(1);
    runSeconds(engine, 0.3);
    const traffic = engine["openWorld"]["traffic"];
    must(traffic, "the city has traffic");
    const { parkingSpots: spots } = traffic;
    const { network } = traffic["context"];
    const [column, row] = [1, 1];
    const free = (lane: number, from: number): number => {
      let spot = spots.laneStart[lane]! + from;
      while (!traffic.spotIsFree(spot)) spot++;
      return spot;
    };
    const send = (from: keyof typeof HEADING, to: keyof typeof HEADING, options: { urgent?: boolean; ambulance?: boolean }): number => {
      const start = junctionIndex(network, column - HEADING_DX[HEADING[from]]!, row - HEADING_DZ[HEADING[from]]!);
      const trip = traffic.spawnDrivenCar(-1, free(start * HEADING_COUNT + HEADING[from], 3), free(junctionIndex(network, column, row) * HEADING_COUNT + HEADING[to], 5), options);
      must(trip, `a car sets off from the ${from}`);
      trip.onCall = true;
      return trip.index;
    };
    const ambulance = send("west", "west", { ambulance: true });
    runSeconds(engine, 2);
    const seen = meet(send("south", "east", { urgent: true }), ambulance, 8);
    expect(seen.near, "control: they are at the crossing together (m)").toBeLessThan(TOGETHER_M);
    expect(seen.crushed, "crushed at (s)").toBe(Infinity);
  });
});
