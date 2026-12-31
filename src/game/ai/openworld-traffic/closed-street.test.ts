import { describe, expect, it } from "vitest";
import { partyStreet } from "../../world/openworld/party-street.ts";
import { STANDING } from "./traffic-ports.ts";
import type { TripRoute } from "./trip-route.ts";
import { Clock, FakeField, makeTraffic, runSeconds } from "./traffic-world.test-util.ts";

/** A closing is told to the traffic this long before the barriers stand, and lasts three game hours more. */
const NOTICE_S = 90;
const SHUT_S = 180;
const CLOSINGS = 10;
/** `MOVER.driving`. */
const DRIVING = 2;

describe("given the city's ambient traffic, and the block party's street closed ten times over", () => {
  it("when each closing's notice is over, then until the street opens nobody drives in it, nobody parks there or sets out from there, and once it is open cars pass through it again", () => {
    const field = new FakeField();
    const traffic = makeTraffic(field, { movers: 14, kerb: 12 });
    const clock = new Clock();
    const { x, z0, z1, lanes } = partyStreet();
    // The player in the park beside it, so the pool drives about here.
    field.cars[0]!.stand(0, 0, 0);
    const drivers = (): number => {
      return field.cars.filter((car, id) => id > 0 && !car.stored && Math.abs(car.group.position.x - x) < 5.5 && car.group.position.z > z0 && car.group.position.z < z1 && Math.abs(car.speed) > 1).length;
    };
    const { movers } = traffic as unknown as { movers: { first: number; state: Uint8Array; routes: TripRoute[]; driver: { arc: Float64Array } } };
    /** The cars under way whose route leads into one of `lanes` past a light they have yet to come to. */
    const throughs = (lanes: readonly number[]): number[] =>
      movers.routes.flatMap((route, slot) => {
        if (movers.state[slot] !== DRIVING) return [];
        for (let signal = 0; signal < route.signalCount; signal++) if (route.stopArc(signal) > movers.driver.arc[movers.first + slot]! + 1 && lanes.includes(route.nextLane[signal]!)) return [slot];
        return [];
      });
    let planned = 0;
    let inside = 0;
    let openPasses = 0;
    let freed = 0;
    for (let closing = 0; closing < CLOSINGS; closing++) {
      runSeconds(field, traffic, clock, 120, () => (openPasses += drivers() > 0 ? 1 : 0));
      traffic.closeLanes(lanes);
      // Whoever had set out through it before finds out at its mouth.
      let unaware = throughs(lanes);
      runSeconds(field, traffic, clock, NOTICE_S);
      runSeconds(field, traffic, clock, SHUT_S, () => {
        inside += drivers() > 0 ? 1 : 0;
        const now = throughs(lanes);
        unaware = unaware.filter((slot) => now.includes(slot));
        planned = Math.max(planned, now.length - unaware.length);
      });
      const { context } = traffic as unknown as { context: { taken: Uint8Array; standing: Uint8Array } };
      const { laneStart, stays } = traffic.parkingSpots;
      const empty = lanes.flatMap((lane) => Array.from({ length: laneStart[lane + 1]! - laneStart[lane]! }, (_, at) => laneStart[lane]! + at)).filter((spot) => stays[spot] === 0 && context.standing[spot] === STANDING.none);
      for (const spot of empty) expect(traffic.spotIsFree(spot), `space ${spot} while it is shut`).toBe(false);
      traffic.closeLanes([]);
      freed += empty.filter((spot) => traffic.spotIsFree(spot)).length;
    }
    expect(openPasses, "steps with a car under way there while it is open").toBeGreaterThan(50);
    expect(planned, "ways laid through it while it is shut").toBe(0);
    expect(inside, "steps with a car under way there while it is shut").toBe(0);
    expect(freed, "spaces free again as it opens").toBeGreaterThan(0);
  });

  it("when he comes by the street again after it was shut and opened, then as many cars stand at its curb as before, and as many while it is shut", () => {
    const field = new FakeField();
    const traffic = makeTraffic(field, { movers: 0, kerb: 12 });
    const clock = new Clock();
    const street = partyStreet();
    const { laneStart, stays } = traffic.parkingSpots;
    const { context } = traffic as unknown as { context: { standing: Uint8Array } };
    const spaces = street.lanes.flatMap((lane) => Array.from({ length: laneStart[lane + 1]! - laneStart[lane]! }, (_, at) => laneStart[lane]! + at)).filter((spot) => stays[spot] === 1);
    const parked = (): number => spaces.filter((spot) => context.standing[spot] !== STANDING.none).length;
    /** He goes away until every car there is put away, and comes back: the cars that stand there then. */
    const comeBack = (): number => {
      field.cars[0]!.stand(-140, 100, 0);
      runSeconds(field, traffic, clock, 60);
      expect(parked(), "control: put away while he is gone").toBe(0);
      field.cars[0]!.stand(street.x + 18, 0, 0);
      runSeconds(field, traffic, clock, 30);
      return parked();
    };
    const before = comeBack();
    expect(before, "control: cars at its curb").toBeGreaterThan(0);
    traffic.closeLanes(street.lanes);
    expect(comeBack(), "while it is shut").toBe(before);
    traffic.closeLanes([]);
    expect(comeBack(), "after it").toBe(before);
    // He stays by while it closes and opens: the cars stand there all along.
    traffic.closeLanes(street.lanes);
    runSeconds(field, traffic, clock, 5);
    traffic.closeLanes([]);
    expect(comeBack(), "after one he stayed for").toBe(before);
  });

  it("when a car that goes about town is parked in the street as it closes, then it stays there as long as the street is shut and goes on its way afterwards; nobody is sent off from a space there", () => {
    const field = new FakeField();
    const traffic = makeTraffic(field, { movers: 3, kerb: 0 });
    const clock = new Clock();
    const street = partyStreet();
    field.cars[0]!.stand(street.x + 30, 0, 0);
    const { laneStart, stays } = traffic.parkingSpots;
    const [lane, back] = street.lanes as [number, number];
    const free = Array.from({ length: laneStart[lane + 1]! - laneStart[lane]! }, (_, at) => laneStart[lane]! + at).find((spot) => stays[spot] === 0)!;
    const outside = laneStart[lane - 1]! + 2;
    const car = traffic.spawnDrivenCar(-1, outside, free)!;
    for (let second = 0; second < 300 && !car.arrived; second++) runSeconds(field, traffic, clock, 1);
    expect(car.arrived, "control: it parked there").toBe(true);
    traffic.despawn(car);
    traffic.closeLanes(street.lanes);
    const { z } = field.cars[car.index]!.group.position;
    // Longer than any car waits between two trips.
    runSeconds(field, traffic, clock, 200);
    expect(Math.abs(field.cars[car.index]!.group.position.z - z), "moved (m)").toBeLessThan(1);
    expect(traffic.spawnDrivenCar(-1, laneStart[back]! + 2, outside), "a trip from there").toBe(null);
    traffic.closeLanes([]);
    let isGone = false;
    runSeconds(field, traffic, clock, 200, () => (isGone ||= Math.abs(field.cars[car.index]!.group.position.z - z) > 5));
    expect(isGone, "went on once it is open").toBe(true);
  });
});
