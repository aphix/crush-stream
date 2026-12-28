import { describe, expect, it } from "vitest";
import { must } from "../../kernel/must.test-util.ts";
import { hypot2 } from "../../kernel/physics-core.js";
import { wrapPi } from "../../kernel/scalar.ts";
import { OpenWorldTraffic } from "./openworld-traffic.ts";
import { spotBlocked, STANDING } from "./traffic-ports.ts";
import { Clock, cornerGap, FakeField, KinematicCar, ProximitySight, stepField } from "./traffic-world.test-util.ts";

const FAR = 3000;
/** The spaces of the rows: so many, all over the city, each with an empty one 6 m behind it and another 6 m ahead on the same lane. */
const SPACES = 8;
const APART_M = 6;
/** The lane is this far (m) to the left of the spaces. */
const LANE_M = 2.75;
/** Wide of a car right behind its space a car still comes 0.36 m into it by the drivers' measure, wider and longer than any body: on the real engine nobody is touched. Straight in it is 0.7 to 0.9 m. */
const INTO_M = -0.4;
/** It stands along the kerb when it is turned less than this (rad). */
const ALONG_KERB = 0.06;
/** The longest way to one of them, all its lights red, takes 280 s. */
const MOST_SECONDS = 400;
/** A car this near (m) to the middle of its space is in it, its tail clear of the space behind. */
const IN_SPACE_M = 1.2;

type Car = "an ordinary car" | "a patrol car on call" | "the ambulance";
const CARS: Record<Car, { urgent?: boolean; ambulance?: boolean }> = { "an ordinary car": {}, "a patrol car on call": { urgent: true }, "the ambulance": { ambulance: true } };

/** Who stands in the space behind: from when `there` says so of the metres the car still is from its own space (Infinity: it has not set off yet), known to the traffic (`isKnown`) as a kerb car or a mover is. */
type Behind = { there: (away: number) => boolean; isKnown?: boolean };

function city(field: FakeField): OpenWorldTraffic {
  return new OpenWorldTraffic([], field.ports, new ProximitySight(field.ports), { movers: 8, kerb: 0, patrol: 3, ambulance: 1, service: 0 }, null);
}

function spaces(): number[] {
  const { parkingSpots: spots } = city(quietField());
  const found: number[] = [];
  for (let space = 1; space + 1 < spots.count; space++) {
    const isRow = [space - 1, space + 1].every((next) => spots.heading[next] === spots.heading[space] && Math.abs(hypot2(spots.x[next]! - spots.x[space]!, spots.z[next]! - spots.z[space]!) - APART_M) < 0.1);
    if (isRow && spots.stays[space - 1] === 0 && spots.stays[space] === 0) found.push(space);
  }
  const every = Math.floor(found.length / SPACES);
  return found.filter((_, at) => at % every === 0).slice(0, SPACES);
}

function quietField(): FakeField {
  const field = new FakeField();
  field.cars[0]!.stand(FAR, FAR, 0);
  return field;
}

/** `car` sent to `space` from the other side of the city: how near (m) it comes to the one behind while that one is there, how it stands once parked (rad off the space's line), and how long (s) it took from 14 m off. */
function comes(space: number, car: Car, { there, isKnown = true }: Behind): { clear: number; turned: number; took: number } {
  const field = quietField();
  const other = new KinematicCar();
  field.cars.push(other);
  field.seats.add(1);
  const traffic = city(field);
  field.seats.delete(1);
  const { parkingSpots: spots } = traffic;
  const { standing, taken } = traffic["context"];
  const behind = space - 1;
  const stand = (isThere: boolean): void => {
    if (isThere) other.stand(spots.x[behind]!, spots.z[behind]!, spots.yaw[behind]!);
    else other.stand(FAR, FAR + 100, 0);
    if (!isKnown) return;
    taken[behind] = isThere ? 1 : 0;
    standing[behind] = isThere ? STANDING.kerb : STANDING.none;
  };
  let isThere = there(Infinity);
  stand(isThere);
  const trip = traffic.spawnDrivenCar(-1, traffic.nearestSpot(-spots.x[space]!, -spots.z[space]!), space, CARS[car]);
  must(trip, `space ${space}: it sets off`);
  trip.onCall = car !== "an ordinary car";
  const body = field.cars[trip.index]!;
  const clock = new Clock();
  let clear = Infinity;
  let from = Infinity;
  while (!trip.arrived && clock.seconds < MOST_SECONDS) {
    stepField(field, traffic, clock);
    const me = body.snapshot(trip.index);
    const away = hypot2(me.x - spots.x[space]!, me.z - spots.z[space]!);
    if (away < 14) from = Math.min(from, clock.seconds);
    if (there(away) !== isThere) {
      isThere = !isThere;
      stand(isThere);
    }
    if (isThere) clear = Math.min(clear, cornerGap(me, other.snapshot(1)), cornerGap(other.snapshot(1), me));
  }
  expect(trip.arrived, `space ${space}: it has parked there`).toBe(true);
  return { clear, turned: Math.abs(wrapPi(body.yaw - spots.yaw[space]!)), took: clock.seconds - from };
}

describe("given a car on its way to a space, the one behind that empty as it set off", () => {
  for (const car of ["an ordinary car", "a patrol car on call", "the ambulance"] as const)
    for (const near of [60, 14]) {
      // mutation: sed -i '/^    if (this.driver.remaining(id, this.routes\[slot\]!) > PARK_LOOK) this.planner.layPullIn(/d' src/game/ai/openworld-traffic/mover-fleet.ts
      it(`when it is ${car} and another car is stood in the one behind as it is ${near} m off, then it swings in wide of that one and stands along the kerb (it drove 0.9 m into it, or gave up and went elsewhere)`, () => {
        let hasCome = false;
        for (const space of spaces()) {
          hasCome = false;
          const { clear, turned } = comes(space, car, { there: (away) => (hasCome ||= away < near) });
          expect(clear, `space ${space}: metres to the one behind`).toBeGreaterThan(INTO_M);
          expect(turned, `space ${space}: rad off its space's line`).toBeLessThan(ALONG_KERB);
        }
        expect(hasCome, "control: the other one came").toBe(true);
      });
    }

  // mutation: sed -i 's/carBehind(this.context, this.spot\[slot\]!, id)/false/' src/game/ai/openworld-traffic/mover-fleet.ts
  it("when a player has left his car in the one behind meanwhile, which is in nobody's books, then it swings in wide of that too", () => {
    let hasCome = false;
    for (const space of spaces()) {
      hasCome = false;
      const { clear, turned } = comes(space, "an ordinary car", { there: (away) => (hasCome ||= away < 40), isKnown: false });
      expect(clear, `space ${space}: metres to his car`).toBeGreaterThan(INTO_M);
      expect(turned, `space ${space}: rad off its space's line`).toBeLessThan(ALONG_KERB);
    }
    expect(hasCome, "control: his car came").toBe(true);
  });

  // mutation: sed -i '/^    if (ahead >= 0 /d' src/game/ai/openworld-traffic/traffic-ports.ts
  it("when it is too near to swing any wider, then no car is stood in the one behind until it is in its own; with it far off, or in its space, one is", () => {
    for (const space of spaces()) {
      const field = quietField();
      const traffic = city(field);
      const { parkingSpots: spots } = traffic;
      const context = traffic["context"];
      const trip = traffic.spawnDrivenCar(-1, traffic.nearestSpot(-spots.x[space]!, -spots.z[space]!), space, {});
      must(trip, `space ${space}: it sets off`);
      const clock = new Clock();
      const seen = { far: 0, near: 0, open: 0 };
      while (!trip.arrived && clock.seconds < MOST_SECONDS) {
        stepField(field, traffic, clock);
        const { x, z } = field.cars[trip.index]!.group.position;
        const away = hypot2(x - spots.x[space]!, z - spots.z[space]!);
        if (away > 25 && !spotBlocked(context, space - 1)) seen.far++;
        // Up to its last bookkeeping pass, a quarter of a second on, it lays its way for whoever is there.
        if (away < 11 && away > IN_SPACE_M) {
          seen.near++;
          if (!spotBlocked(context, space - 1)) seen.open++;
        }
      }
      expect(seen.far, `space ${space}: control: steps it was open with the car far off`).toBeGreaterThan(100);
      expect(seen.near, `space ${space}: control: steps the car was near`).toBeGreaterThan(30);
      expect(seen.open, `space ${space}: steps a car could be stood there with this one coming`).toBe(0);
      expect(spotBlocked(context, space - 1), `space ${space}: once it is parked`).toBe(false);
    }
  });
});

describe("given a space somebody is on his way to, and a car of the city along there", () => {
  // mutation: sed -i 's/ \&\& !inSpace(spots, ahead, x, z, KERB_LINE)) return true;/) return true;/' src/game/ai/openworld-traffic/traffic-ports.ts
  it("when that one is parked at the kerb, then a car can be stood in the space behind; when it comes down the lane 10 m before the space, none can, and 25 m before it one can", () => {
    for (const space of spaces()) {
      const field = quietField();
      const traffic = city(field);
      const { parkingSpots: spots } = traffic;
      const context = traffic["context"];
      context.taken[space] = 1;
      const car = field.cars[context.first]!;
      car.stored = false;
      const [alongX, alongZ] = [Math.sin(spots.yaw[space]!), Math.cos(spots.yaw[space]!)];
      const isBlockedWith = (along: number, left: number): boolean => {
        car.stand(spots.x[space]! + alongX * along + alongZ * left, spots.z[space]! + alongZ * along - alongX * left, spots.yaw[space]!);
        return spotBlocked(context, space - 1);
      };
      expect(isBlockedWith(APART_M, 0), `space ${space}: parked at the kerb`).toBe(false);
      expect(isBlockedWith(-10, LANE_M), `space ${space}: in the lane 10 m before it`).toBe(true);
      expect(isBlockedWith(-25, LANE_M), `space ${space}: in the lane 25 m before it`).toBe(false);
    }
  });
});

describe("given a car on its way to a space, another standing in the one behind that as it set off", () => {
  // mutation: sed -i 's/if (isWide === route.isWide) return;/if (!isWide || route.isWide) return;/' src/game/ai/openworld-traffic/trip-route.ts
  it("when that one is gone by the time it comes, then it swings straight in, a second and more sooner than wide of it, and stands along the kerb", () => {
    for (const space of spaces()) {
      let isGone = false;
      const straight = comes(space, "an ordinary car", { there: (away) => !(isGone ||= away < 40) });
      const wide = comes(space, "an ordinary car", { there: () => true });
      expect(straight.took, `space ${space}: seconds it took, ${wide.took.toFixed(1)} with the other there`).toBeLessThan(wide.took - 1);
      expect(straight.turned, `space ${space}: rad off its space's line`).toBeLessThan(ALONG_KERB);
      expect(wide.clear, `space ${space}: control: metres to the one that stayed`).toBeGreaterThan(INTO_M);
    }
  });
});
