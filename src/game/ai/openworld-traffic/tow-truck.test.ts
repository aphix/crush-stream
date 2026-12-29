import { describe, expect, it } from "vitest";
import { detCos, detSin, hypot2 } from "../../kernel/physics-core.js";
import { GARAGE_DOOR } from "../../world/openworld/garage-bay.ts";
import { layOutLots } from "../../world/openworld/openworld-lots.ts";
import { buildOpenWorldMap } from "../../world/openworld/openworld-map.ts";
import { buildCityTransit } from "../civilians/city-transit.ts";
import { SERVICE_COUNT } from "../civilians/litter-table.ts";
import { GarageDoor } from "./garage-door.ts";
import { OpenWorldTraffic } from "./openworld-traffic.ts";
import type { TowDesk } from "./tow-truck.ts";
import { Clock, FakeField, type KinematicCar, ProximitySight, STEP_SECONDS, stepField } from "./traffic-world.test-util.ts";

const map = buildOpenWorldMap(layOutLots());
/** From the middle of the truck to that of a car on a cable of no length (m). */
const APART = 4.6;
/** A game hour is a minute: what a car in a lane may stand, and the longest way there and home. */
const IN_LANE_S = 60;
const TRIP_S = 420;
const LANE_SPOT = { x: -52, z: 37.15, yaw: 1.2 } as const;
const PARK_SPOT = { x: 24, z: 12, yaw: 0.6 } as const;

/** The city's traffic with its tow truck, on kinematic cars: what is on the cable stands behind the truck, as far off as the cable is long. */
class TowCity {
  readonly field = new FakeField();
  readonly clock = new Clock();
  readonly door = new GarageDoor();
  readonly traffic: OpenWorldTraffic;
  readonly tow: NonNullable<OpenWorldTraffic["tow"]>;
  /** How far up the door was each time the car on the cable was put away, and the farthest up it ever was. */
  readonly doorAtReset: number[] = [];
  highest = 0;
  /** Who can take the truck out. */
  driver = 1;
  private tied = -1;
  private length = 0;

  /** `services`: the bus and the trash truck keep their timetables, from ten in the morning, with the truck's one car between the three of them. */
  constructor(services = false) {
    const size = { movers: 9, kerb: 4, patrol: 2, ambulance: 0, service: 1 };
    const city = { transit: buildCityTransit(map, 150), startHour: 10, startWeekday: 5, litter: { ints: new Int32Array(SERVICE_COUNT) } };
    const desk = services ? { city, car: () => {}, out: () => {} } : null;
    this.traffic = new OpenWorldTraffic(map.places, this.field.ports, new ProximitySight(this.field.ports), size, null, desk, this.desk());
    this.tow = this.traffic.tow!;
    this.repairInStore();
  }

  private desk(): TowDesk {
    return {
      door: () => this.door.open,
      driver: () => this.driver,
      takeOut: () => {},
      comeIn: () => {},
      gone: () => {},
      steady: () => {},
      tie: (_truck, car) => {
        this.tied = car;
        this.length = this.span();
        return 0;
      },
      span: () => (this.tied < 0 ? -1 : this.span()),
      wind: (_slot, length) => {
        this.length = length;
      },
      cut: () => {
        this.tied = -1;
      },
    };
  }

  private repairInStore(): void {
    const { putAway } = this.field.ports;
    this.field.ports.putAway = (id) => {
      if (id === this.tow.target) this.doorAtReset.push(this.door.open);
      this.field.cars[id]!.deform.drivetrainAlive = true;
      putAway(id);
    };
  }

  private span(): number {
    const [truck, car] = [this.field.cars[this.tow.carIndex]!.group.position, this.field.cars[this.tied]!.group.position];
    return Math.max(0, hypot2(truck.x - car.x, truck.z - car.z) - APART);
  }

  private pull(): void {
    if (this.tied < 0 || this.tow.carIndex < 0) return;
    const truck = this.field.cars[this.tow.carIndex]!;
    const car = this.field.cars[this.tied]!;
    const dx = car.group.position.x - truck.group.position.x;
    const dz = car.group.position.z - truck.group.position.z;
    const scale = (APART + this.length) / Math.max(1, hypot2(dx, dz));
    if (scale < 1) car.stand(truck.group.position.x + dx * scale, truck.group.position.z + dz * scale, Math.atan2(-dx, -dz));
  }

  /** Until `done`, `seconds` at most: how long it took, Infinity when it did not come. */
  run(seconds: number, done: () => boolean = () => false): number {
    const from = this.clock.seconds;
    while (this.clock.seconds - from < seconds) {
      stepField(this.field, this.traffic, this.clock);
      this.pull();
      this.door.step(this.field.cars[this.tow.carIndex], this.field.cars, STEP_SECONDS);
      this.highest = Math.max(this.highest, this.door.open);
      if (done()) return this.clock.seconds - from;
    }
    return Infinity;
  }

  /** Car `id` is a wreck at `spot`, and the player stands beside it: nobody but the truck may take it. */
  wreck(id: number, spot: { x: number; z: number; yaw: number }): void {
    const car = this.field.cars[id]!;
    this.field.ports.place(id, spot.x, spot.z, spot.yaw, null);
    car.crashed = true;
    car.deform.drivetrainAlive = false;
    this.field.cars[0]!.stand(spot.x, spot.z + 7, 0);
  }

  isBack(id: number): boolean {
    const car = this.field.cars[id]!;
    return car.deform.drivetrainAlive && hypot2(car.group.position.x - this.field.cars[0]!.group.position.x, car.group.position.z - this.field.cars[0]!.group.position.z) > 12;
  }
}

/** The first car of the traffic, of the police and of the kerb in a city that has run for a moment. */
function cityWith(kind: "traffic" | "police" | "kerb"): { city: TowCity; id: number } {
  const city = new TowCity();
  city.run(3);
  if (kind !== "police") return { city, id: kind === "traffic" ? 1 : city.field.cars.findIndex((car, id) => id >= city.traffic["patrolEnd"] && !car.stored) };
  const { traffic } = city;
  return { city, id: traffic.spawnDrivenCar(-1, traffic.nearestSpot(60, 37), traffic.nearestSpot(-60, -37), { urgent: true })!.index };
}

describe("given the garage's tow truck and a wreck a player stands beside", () => {
  // mutation: sed -i 's/^const FETCH_FROM_LANE_AFTER = 60;/const FETCH_FROM_LANE_AFTER = 6000;/' src/game/ai/openworld-traffic/tow-truck.ts
  it("when a car of the traffic, of the police or of the kerb lies in a lane, then none is gone within a game hour, and each is then fetched, put away behind the shut door alone, and whole", () => {
    for (const kind of ["traffic", "police", "kerb"] as const) {
      const { city, id } = cityWith(kind);
      city.wreck(id, LANE_SPOT);
      expect(city.run(IN_LANE_S - 2, () => city.isBack(id)), `${kind}: gone too soon`).toBe(Infinity);
      const { x, z } = city.field.cars[id]!.group.position;
      expect(hypot2(x - LANE_SPOT.x, z - LANE_SPOT.z), `${kind}: control: it lies there still`).toBeLessThan(1);
      expect(city.run(TRIP_S, () => city.isBack(id)), `${kind}: seconds until it is back`).toBeLessThan(TRIP_S);
      expect(city.doorAtReset.join(), `${kind}: how far up the door was as it was put away`).toBe("0");
      expect(city.highest, `${kind}: the door went up for it`).toBe(1);
    }
  });

  // mutation: sed -i 's/^    if (driver < 0) return;/    void driver;/' src/game/ai/openworld-traffic/tow-truck.ts
  it("when nobody in the city can drive the truck, then it stays in and the wreck waits, and once somebody can it is fetched", () => {
    const { city, id } = cityWith("traffic");
    city.wreck(id, LANE_SPOT);
    city.driver = -1;
    expect(city.run(3 * IN_LANE_S, () => city.tow.carIndex >= 0), "the truck is out with nobody at the wheel").toBe(Infinity);
    city.driver = 1;
    expect(city.run(TRIP_S, () => city.isBack(id)), "seconds until it is back").toBeLessThan(TRIP_S);
  });

  // mutation: sed -i 's/^const FETCH_AFTER = 120;/const FETCH_AFTER = 60;/' src/game/ai/openworld-traffic/tow-truck.ts
  it("when it lies in the park, then it is fetched too, after two game hours", () => {
    const { city, id } = cityWith("traffic");
    city.wreck(id, PARK_SPOT);
    expect(city.run(2 * IN_LANE_S - 2, () => city.tow.carIndex >= 0), "the truck is out too soon").toBe(Infinity);
    expect(city.run(TRIP_S, () => city.isBack(id)), "seconds until it is back").toBeLessThan(TRIP_S);
  });

  // mutation: sed -i 's/^    if (ports.kept(id)) return false;/    if (false) return false;/' src/game/ai/openworld-traffic/tow-truck.ts
  it("when it is a player's own, then it stays, and once he has another it is fetched", () => {
    const { city, id } = cityWith("traffic");
    city.wreck(id, LANE_SPOT);
    city.traffic["context"].humans[id] = 1;
    city.field.kept.add(id);
    expect(city.run(3 * IN_LANE_S, () => city.tow.carIndex >= 0), "the truck came for his own car").toBe(Infinity);
    city.field.kept.delete(id);
    expect(city.run(IN_LANE_S + TRIP_S, () => city.isBack(id)), "seconds until the one he left is back").toBeLessThan(IN_LANE_S + TRIP_S);
  });

  // mutation: sed -i 's/^    this.services?.step(seconds, this.sharesCar \&\& this.tow?.isWaiting === true);/    this.services?.step(seconds);/' src/game/ai/openworld-traffic/openworld-traffic.ts
  it("when the bus has the one car a phone's city keeps for its services, then it gives that up and the wreck is fetched all the same", () => {
    const city = new TowCity(true);
    city.run(3);
    const bus = city.traffic.services!["duties"].find(({ handle }) => handle !== null);
    expect(bus, "control: a service is out").toBeDefined();
    city.wreck(1, LANE_SPOT);
    expect(city.run(IN_LANE_S + 2 * TRIP_S, () => city.isBack(1)), "seconds until it is back").toBeLessThan(IN_LANE_S + 2 * TRIP_S);
  });

  // mutation: sed -i 's/ || other.id === this.load\[id\]) continue;/) continue;/' src/game/ai/openworld-traffic/traffic-driver.ts
  it("when a tight bend brings the car on its hook before its nose, then the truck does not wait for that to drive on", () => {
    const { city, id } = cityWith("traffic");
    city.wreck(id, LANE_SPOT);
    const driver = city.traffic["movers"]["driver"];
    const truckIsOff = (): boolean => city.tow.carIndex >= 0 && driver.load[city.tow.carIndex] === id && city.field.cars[city.tow.carIndex]!.speed > 3;
    expect(city.run(IN_LANE_S + TRIP_S, truckIsOff), "control: it is on its way home").toBeLessThan(IN_LANE_S + TRIP_S);
    const { group, yaw } = city.field.cars[city.tow.carIndex]!;
    city.field.cars[id]!.stand(group.position.x + 7 * detSin(yaw), group.position.z + 7 * detCos(yaw), yaw);
    city.traffic.drive(city.field.cars);
    city.traffic.inputOf(city.tow.carIndex, STEP_SECONDS);
    expect(driver["lead"]?.id, "the car it waits for").toBeUndefined();
  });

  // mutation: sed -i 's/^      bestInLane = inLane;/      bestInLane = false;/' src/game/ai/openworld-traffic/tow-truck.ts
  it("when one in the park has lain longer than one in a lane, then the one in the lane is fetched first", () => {
    const { city, id } = cityWith("traffic");
    city.wreck(id, LANE_SPOT);
    city.wreck(id + 1, PARK_SPOT);
    city.tow["watch"]();
    city.tow["from"][id] = city.clock.seconds - 100;
    city.tow["from"][id + 1] = city.clock.seconds - 500;
    expect(city.tow["next"](), "the car it goes for").toBe(id);
  });
});

describe("given the tow truck on its way, and a street a car shuts", () => {
  /** Whether the truck turns off before the lane it is about to go into, which car `by` shuts, as it fetches car `target`. */
  function turnsOff(by: number, target: number): boolean {
    const { city } = cityWith("traffic");
    city.wreck(target, LANE_SPOT);
    const movers = city.traffic["movers"];
    const { streets } = movers["driver"];
    const slotOf = (): number => city.tow.carIndex - movers.first;
    const laneAhead = (): number => (city.tow["handle"]?.driver === null ? movers["driver"].laneAhead(city.tow.carIndex, movers["routes"][slotOf()]!) : -1);
    expect(city.run(IN_LANE_S + 60, () => laneAhead() >= 0), "control: it comes to the mouth of a street").toBeLessThan(IN_LANE_S + 60);
    streets.find(by, laneAhead(), 5, city.field.cars[by]!.snapshot(by), city.clock.seconds);
    return movers["seesShutStreet"](slotOf());
  }

  // mutation: sed -i 's/ || (this.handles\[slot\]!.tows \&\& streets.shutBy(lane) === this.handles\[slot\]!.fetches)) return false;/ || this.handles[slot]!.tows) return false;/' src/game/ai/openworld-traffic/mover-fleet.ts
  it("when it is another car that shuts it, then it goes round as any driver does, and when it is the one it fetches, then it goes on to it", () => {
    expect(turnsOff(3, 1), "another car's").toBe(true);
    expect(turnsOff(1, 1), "the one it fetches").toBe(false);
  });
});

describe("given the garage's roller door", () => {
  const truckAt = (x: number, z: number, yaw: number): KinematicCar[] => {
    const { cars, ports } = new FakeField();
    ports.ensureCars(3);
    for (const car of cars) car.stand(300, 300, 0);
    cars[1]!.stand(x, z, yaw);
    return cars;
  };
  const stepFor = (door: GarageDoor, cars: readonly KinematicCar[], seconds: number, truck = cars[1]): number => {
    for (let step = 0; step < seconds / STEP_SECONDS; step++) door.step(truck, cars, STEP_SECONDS);
    return door.open;
  };

  // mutation: sed -i 's/^    if (!goesUp \&\& this.open > 0 \&\& isDoorwayTaken(cars)) return;/    if (cars.length < 0) return;/' src/game/ai/openworld-traffic/garage-door.ts
  it("when the truck comes up the lane, stands in the doorway with a car behind it, and is in, then the door is up, stays up over the car, and is down", () => {
    const door = new GarageDoor();
    const cars = truckAt(GARAGE_DOOR.x - 20, GARAGE_DOOR.z - 8.3, Math.PI / 2);
    expect(stepFor(door, cars, 5), "the truck comes").toBe(1);
    cars[1]!.stand(GARAGE_DOOR.x, GARAGE_DOOR.z + 10, 0);
    cars[2]!.stand(GARAGE_DOOR.x, GARAGE_DOOR.z + 2, 0);
    expect(stepFor(door, cars, 5), "the car is in the doorway").toBe(1);
    cars[2]!.stand(GARAGE_DOOR.x, GARAGE_DOOR.z + 4.5, 0);
    expect(stepFor(door, cars, 5), "both are in").toBe(0);
  });

  // mutation: sed -i 's/^  return deep > -STREET_DEEP \&\& past > -COMES_FROM \&\& past < GONE_BY \&\& detSin(truck.yaw) > -0.5;/  return true;/' src/game/ai/openworld-traffic/garage-door.ts
  it("when there is no truck out, or it is in another street, then the door stays down", () => {
    const door = new GarageDoor();
    const cars = truckAt(GARAGE_DOOR.x + 60 * detSin(1), GARAGE_DOOR.z - 60 * detCos(1), 0);
    expect(stepFor(door, cars, 5), "in another street").toBe(0);
    for (let step = 0; step < 60; step++) door.step(undefined, cars, STEP_SECONDS);
    expect(door.open, "none is out").toBe(0);
  });
});
