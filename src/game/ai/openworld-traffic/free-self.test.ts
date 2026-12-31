import { describe, expect, it } from "vitest";
import { hypot2 } from "../../kernel/physics-core.js";
import { hash01 } from "../../kernel/scalar.ts";
import { idleDrive } from "../../vehicle/car-drive.ts";
import { layOutLots } from "../../world/openworld/openworld-lots.ts";
import { buildOpenWorldMap } from "../../world/openworld/openworld-map.ts";
import { WEATHER_CHOICES } from "../../world/openworld/weather.ts";
import { buildCityTransit } from "../civilians/city-transit.ts";
import { DECISION_HZ } from "../civilians/civilian-constants.ts";
import { SERVICE, SERVICE_COUNT } from "../civilians/litter-table.ts";
import { CRIME_STEP_SECONDS } from "../openworld-crime/crime-constants.ts";
import { PatrolCars } from "../openworld-crime/patrol-cars.ts";
import { TrafficPatrolPorts } from "../openworld-crime/traffic-patrol-ports.ts";
import { Clock, FakeField, HOLD, KinematicCar, makeTraffic, stepField } from "./traffic-world.test-util.ts";
import { laneAt } from "./trip-route.ts";

const map = buildOpenWorldMap(layOutLots());
/** Where a player on foot stood and watched the bus and a police car stand in the crossing of Moore Street, and where the two stood: nine game hours, to the centimeter. */
const WATCHER = { x: -43, z: 24 };
const BUS_STOOD = { x: -58.79, z: 33.25, yaw: -2.818 };
const POLICE_STOOD = { x: -54.56, z: 36.95, yaw: 1.447 };
/** The lane the bus came down before it turned back: out of the crossing at (-65.1, 35.6), eastward. */
const BUS_LANE = 36;
/** So far (m) from where it stood a car is out of the crossing. */
const GONE_M = 15;

/** The city's streets with the bus, the rubbish truck and one foot cop's own police car on them, and somebody who watches from the corner. */
class PoliceStreet {
  readonly field = new FakeField();
  readonly clock = new Clock();
  readonly carOf = [-1, -1];
  readonly traffic;
  readonly ports;
  readonly patrol;
  private nextLawStep = 0;

  constructor() {
    const city = { transit: buildCityTransit(map, 150), seed: 0, weather: WEATHER_CHOICES.indexOf("rain"), startHour: 10, startWeekday: 5, litter: { ints: new Int32Array(SERVICE_COUNT) } };
    this.traffic = makeTraffic(this.field, { movers: 8, kerb: 0, patrol: 5, ambulance: 1, service: 2 }, null, map.places, {
      city,
      car: (service, car) => void (this.carOf[service] = car),
      out: (service) => void (city.litter.ints[service] = Math.ceil((this.clock.seconds + 180) * DECISION_HZ)),
    });
    this.field.cars[0]!.stand(WATCHER.x, WATCHER.z, 0);
    const hooks = { wantsCop: () => true, arrived: () => {}, busted: () => {}, delivered: () => {}, crashed: () => {}, hunt: () => ({ ...idleDrive(), brake: 1 }), yields: () => true };
    this.ports = new TrafficPatrolPorts(this.traffic, () => {});
    this.patrol = new PatrolCars(this.ports, hooks, null, 12, 5);
  }

  run(seconds: number): void {
    for (const until = this.clock.seconds + seconds; this.clock.seconds < until; ) {
      stepField(this.field, this.traffic, this.clock);
      if (this.clock.seconds < this.nextLawStep) continue;
      this.nextLawStep = this.clock.seconds + CRIME_STEP_SECONDS;
      this.patrol.keepHome(0, -140, -30, this.clock.seconds);
      this.patrol.step(this.clock.seconds, CRIME_STEP_SECONDS);
    }
  }

  /** The police car, called from its kerb to a hunt and left by it at `at`: its officer has gone, and the hunt is done with it. */
  leavePoliceCarAt(at: { x: number; z: number; yaw: number }): KinematicCar {
    const slot = this.patrol.enlist(at.x, at.z, this.clock.seconds);
    expect(slot, "control: a police car hunts").toBeGreaterThanOrEqual(0);
    const car = this.field.cars[this.patrol.carIndexOf(slot)]!;
    car.stand(at.x, at.z, at.yaw);
    this.run(1);
    this.patrol.dismiss(slot, this.clock.seconds);
    return car;
  }

  /** The bus on its trip, halfway round as it turns back in the road, at `at`. */
  leaveBusTurningAt(at: { x: number; z: number; yaw: number }): KinematicCar {
    const movers = this.traffic["movers"];
    const id = this.carOf[SERVICE.bus]!;
    while (movers.handles[id - movers.first]!.arrived) this.run(1);
    const back = movers["driver"].back;
    back["lane"][id] = BUS_LANE;
    back["beginTurn"](id, 1, this.clock.seconds);
    this.field.cars[id]!.stand(at.x, at.z, at.yaw);
    return this.field.cars[id]!;
  }
}

describe("given the bus and a police car that stand tail to tail in a crossing, neither crashed, and a player who watches them", () => {
  // mutation: sed -i 's/^    if (!this.findWay(slot, toSpot)) return false;/    if (toSpot >= 0) return false;/' src/game/ai/openworld-traffic/mover-fleet.ts
  it("when a minute has passed, then both have driven off from there (they stood for nine game hours), wherever a hand's breadth has them stand", () => {
    for (const shift of [0, 0.3, -0.3]) {
      const street = new PoliceStreet();
      street.run(60);
      const bus = street.leaveBusTurningAt({ ...BUS_STOOD, x: BUS_STOOD.x + shift });
      const police = street.leavePoliceCarAt({ ...POLICE_STOOD, z: POLICE_STOOD.z + shift });
      street.run(60);
      expect(hypot2(bus.group.position.x - BUS_STOOD.x, bus.group.position.z - BUS_STOOD.z), `${shift} m: metres the bus is from there`).toBeGreaterThan(GONE_M);
      expect(hypot2(police.group.position.x - POLICE_STOOD.x, police.group.position.z - POLICE_STOOD.z), `${shift} m: metres the police car is from there`).toBeGreaterThan(GONE_M);
      expect(`${bus.stored} ${police.stored}`, `${shift} m: put away`).toBe("false false");
    }
  });
});

describe("given a car of the traffic halfway round as it turns back in a crossing, a player's car behind it that never moves", () => {
  const TRIES = 60;

  // mutation: sed -i 's/^        this.side\[id\] = -this.side\[id\]!;/        void 0;/' src/game/ai/openworld-traffic/turn-back.ts
  it("when sixty such cars, each stood a little differently, have had a minute, then fifty and more have got out of there: one that gets on neither forward nor back tries the other side", () => {
    let free = 0;
    for (let attempt = 0; attempt < TRIES; attempt++) {
      const field = new FakeField();
      const traffic = makeTraffic(field, { movers: 1, kerb: 0 });
      const clock = new Clock();
      const car = field.cars[1]!;
      field.cars[0]!.stand(4000, 4000, 0);
      while (Math.abs(car.speed) < 8) stepField(field, traffic, clock, HOLD);
      const shift = (draw: number, most: number): number => (2 * hash01(attempt, draw) - 1) * most;
      car.stand(BUS_STOOD.x + shift(0, 0.6), BUS_STOOD.z + shift(1, 0.6), BUS_STOOD.yaw + shift(2, 0.25));
      field.cars[0]!.stand(POLICE_STOOD.x + shift(3, 0.75), POLICE_STOOD.z + shift(4, 0.75), POLICE_STOOD.yaw + shift(5, 0.3));
      const back = traffic["movers"]["driver"].back;
      back["lane"][1] = BUS_LANE;
      back["beginTurn"](1, 1, clock.seconds);
      for (const until = clock.seconds + 60; clock.seconds < until; ) stepField(field, traffic, clock, HOLD);
      if (hypot2(car.group.position.x - BUS_STOOD.x, car.group.position.z - BUS_STOOD.z) > GONE_M) free++;
    }
    expect(free, `of ${TRIES} got away`).toBeGreaterThanOrEqual(50);
  });
});

describe("given a car of the traffic turned across Moore Street between two parked cars, with less than a stretch of its turn to go either way", () => {
  /** Where the tow truck stood so for two game days, and the two cars parked at the curbs before and behind it. */
  const STOOD = { x: 45.2, z: 35.3, yaw: 0.29 } as const;
  const PARKED = [{ x: 48, z: 39.7, yaw: 1.51 }, { x: 42, z: 31.2, yaw: -1.59 }] as const;
  const ID = 2;
  const TRIES = 40;

  // mutation: sed -i 's/ else this.inch(self, heading, others, out);//' src/game/ai/openworld-traffic/turn-back.ts
  it("when forty such cars, each stood a little differently, have had a minute, then every one has got out of there", () => {
    let free = 0;
    for (let attempt = 0; attempt < TRIES; attempt++) {
      const field = new FakeField();
      field.cars.push(new KinematicCar());
      field.seats.add(1);
      const traffic = makeTraffic(field, { movers: 1, kerb: 0 });
      const clock = new Clock();
      const car = field.cars[ID]!;
      for (const parked of [0, 1]) field.cars[parked]!.stand(4000, 4000 + 20 * parked, 0);
      while (Math.abs(car.speed) < 8) stepField(field, traffic, clock, HOLD);
      const shift = (draw: number, most: number): number => (2 * hash01(attempt, draw) - 1) * most;
      car.stand(STOOD.x + shift(0, 0.1), STOOD.z + shift(1, 0.1), STOOD.yaw + shift(2, 0.05));
      for (const [parked, { x, z, yaw }] of PARKED.entries()) field.cars[parked]!.stand(x, z, yaw);
      const back = traffic["movers"]["driver"].back;
      back["lane"][ID] = laneAt(traffic.network, STOOD.x, 33.7, -Math.PI / 2, { along: 0, side: 0 });
      back["beginTurn"](ID, 1, clock.seconds);
      for (const until = clock.seconds + 60; clock.seconds < until; ) stepField(field, traffic, clock, HOLD);
      if (hypot2(car.group.position.x - STOOD.x, car.group.position.z - STOOD.z) > GONE_M) free++;
    }
    expect(free, `of ${TRIES} got away`).toBe(TRIES);
  });
});

describe("given a police car left in the road by its officer, a player near it", () => {
  // mutation: sed -i 's/ || !this.driver.back.straighten(snap, this.seconds)) return false;/ || snap.id >= 0) return false;/' src/game/ai/openworld-traffic/mover-fleet.ts
  it("when it stands along the lane or across it, then it is parked at a kerb again within a game hour and a half", () => {
    for (const turned of [0, 0.7, 1.4, -1.2]) {
      const street = new PoliceStreet();
      street.run(60);
      const police = street.leavePoliceCarAt({ x: -30, z: 37.1, yaw: Math.PI / 2 + turned });
      street.run(90);
      const { x, z, count } = street.traffic.parkingSpots;
      let nearest = Infinity;
      for (let spot = 0; spot < count; spot++) nearest = Math.min(nearest, hypot2(x[spot]! - police.group.position.x, z[spot]! - police.group.position.z));
      expect(police.stored, `turned ${turned}: put away`).toBe(false);
      expect(nearest, `turned ${turned}: metres from the nearest kerb space`).toBeLessThan(1);
      expect(Math.abs(police.speed), `turned ${turned}: metres a second`).toBeLessThan(0.1);
    }
  });
});

describe("given a car of the traffic parked at the kerb, nobody free to drive it about town", () => {
  // mutation: sed -i 's/^    if (this.tendPushedOut(slot, car, passDt)) return;/    void passDt;/' src/game/ai/openworld-traffic/mover-fleet.ts
  it("when it is pushed out into the road, along the lane or across it, then it has driven off from there within half a game hour and is back in its space once it has been round the block", () => {
    for (const turned of [0, 0.8, 1.5, -0.8]) {
      const field = new FakeField();
      const traffic = makeTraffic(field, { movers: 1, kerb: 0 });
      const clock = new Clock();
      traffic.setSpareTime(() => 0);
      field.cars[0]!.stand(4000, 4000, 0);
      while (clock.seconds < 5) stepField(field, traffic, clock, HOLD);
      const car = field.cars[1]!;
      const { x, z } = car.group.position;
      const toMiddle = traffic.network.parkingOffset + 0.5;
      car.stand(x + Math.cos(car.yaw) * toMiddle, z - Math.sin(car.yaw) * toMiddle, car.yaw + turned);
      field.cars[0]!.stand(x + 12, z + 12, 0);
      while (clock.seconds < 35) stepField(field, traffic, clock, HOLD);
      expect(hypot2(car.group.position.x - x, car.group.position.z - z), `turned ${turned}: metres from where it was pushed`).toBeGreaterThan(10);
      while (clock.seconds < 185) stepField(field, traffic, clock, HOLD);
      const spots = traffic.parkingSpots;
      const spot = traffic["movers"].spotOf(1);
      expect(hypot2(car.group.position.x - spots.x[spot]!, car.group.position.z - spots.z[spot]!), `turned ${turned}: metres from its space`).toBeLessThan(1.5);
      expect(car.stored, `turned ${turned}: put away`).toBe(false);
    }
  });
});

describe("given a car of the traffic on its trip that somebody has run into, its engine running", () => {
  const SITS_SECONDS = 15;

  // mutation: sed -i 's/^    else if (this.shaken\[id\]! < SHAKEN_SECONDS) {/    else {/' src/game/ai/openworld-traffic/traffic-driver.ts
  it("when its driver has sat a quarter of a minute, then he drives on, slower than others, and it is not put away before the player's eyes", () => {
    const field = new FakeField();
    const traffic = makeTraffic(field, { movers: 1, kerb: 0 });
    const clock = new Clock();
    field.cars[0]!.stand(4000, 4000, 0);
    const car = field.cars[1]!;
    while (Math.abs(car.speed) < 8) stepField(field, traffic, clock, HOLD);
    car.crashed = true;
    const { x, z } = car.group.position;
    field.cars[0]!.stand(x + 8, z + 8, 0);
    let fastestSitting = 0;
    let fastestAfter = 0;
    const hit = clock.seconds;
    while (clock.seconds < hit + 150) {
      stepField(field, traffic, clock, HOLD);
      if (clock.seconds > hit + 3 && clock.seconds < hit + SITS_SECONDS - 1) fastestSitting = Math.max(fastestSitting, Math.abs(car.speed));
      if (clock.seconds > hit + SITS_SECONDS) fastestAfter = Math.max(fastestAfter, Math.abs(car.speed));
    }
    expect(fastestSitting, "metres a second while he sits").toBeLessThan(0.1);
    expect(fastestAfter, "metres a second once he drives on").toBeGreaterThan(3);
    expect(fastestAfter, "metres a second at most").toBeLessThan(8);
    expect(car.stored, "put away").toBe(false);
  });
});
