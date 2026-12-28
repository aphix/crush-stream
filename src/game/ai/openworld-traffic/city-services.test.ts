import { describe, expect, it } from "vitest";
import { hypot2 } from "../../kernel/physics-core.js";
import { layOutLots } from "../../world/openworld/openworld-lots.ts";
import { buildOpenWorldMap } from "../../world/openworld/openworld-map.ts";
import { serviceKerbs } from "../../world/openworld/openworld-transit.ts";
import { BETWEEN_ROUNDS_SECONDS, buildCityTransit, readTruck, TruckClock } from "../civilians/city-transit.ts";
import { DECISION_HZ } from "../civilians/civilian-constants.ts";
import { SERVICE } from "../civilians/litter-table.ts";
import type { OpenWorldTraffic } from "./openworld-traffic.ts";
import { AMBULANCE_CARS, KERB_CARS, MOVER_CARS, PATROL_CARS, SERVICE_CARS } from "./traffic-constants.ts";
import { Clock, FakeField, makeTraffic, runSeconds, type KinematicCar } from "./traffic-world.test-util.ts";

const map = buildOpenWorldMap(layOutLots());
const { spots } = serviceKerbs();
/** Monday, a quarter of an hour (of the game) before the truck sets out. */
const START_HOUR = 4.75;
/** The brain's part of an outage: the service runs again this long (s) after it. */
const REPAIR_SECONDS = 180;

type Outage = { service: number; seconds: number; x: number; z: number };

/** The traffic of a `device` with its services, a brain that only keeps their outages, and what it was told. */
class ServiceWorld {
  readonly field = new FakeField();
  readonly clock = new Clock();
  readonly carOf = [-1, -1];
  readonly outs: Outage[] = [];
  readonly transit;
  readonly traffic: OpenWorldTraffic;
  readonly city;

  constructor(device: "desktop" | "phone") {
    this.transit = buildCityTransit(map, device === "phone" ? 60 : 150);
    this.city = { transit: this.transit, startHour: START_HOUR, startWeekday: 0, litter: { ints: new Int32Array(2) } };
    const size = { movers: MOVER_CARS[device], kerb: KERB_CARS[device], patrol: PATROL_CARS[device], ambulance: AMBULANCE_CARS[device], service: SERVICE_CARS[device] };
    this.traffic = makeTraffic(this.field, size, null, map.places, {
      city: this.city,
      car: (service, car) => void (this.carOf[service] = car),
      out: (service, x, z) => {
        this.outs.push({ service, seconds: this.clock.seconds, x, z });
        this.city.litter.ints[service] = Math.ceil((this.clock.seconds + REPAIR_SECONDS) * DECISION_HZ);
      },
    });
    this.field.cars[0]!.stand(0, 0, 0);
  }

  run(seconds: number, each?: () => void): void {
    runSeconds(this.field, this.traffic, this.clock, seconds, each);
  }

  carFor(service: number): KinematicCar | undefined {
    return this.field.cars[this.carOf[service]!];
  }

  /** Whether the service's car stands in space `spot`. */
  standsIn(service: number, spot: number): boolean {
    const car = this.carFor(service);
    return car !== undefined && !car.stored && hypot2(car.velocity.x, car.velocity.z) < 0.3 && hypot2(car.group.position.x - spots.x[spot]!, car.group.position.z - spots.z[spot]!) < 1.5;
  }
}

/** The bus's stops in the order it comes to a stand in them over `seconds`, and how late (s) it left each: the time past due it was last seen standing there. */
function stopsServed(world: ServiceWorld, seconds: number): number[] {
  const served: number[] = [];
  world.run(seconds, () => {
    const at = world.transit.bus.spots.findIndex((spot) => world.standsIn(SERVICE.bus, spot));
    if (at >= 0 && at !== served[served.length - 1]) served.push(at);
  });
  return served;
}

describe("given the bus on a desktop's streets", () => {
  // mutation: sed -i 's/^      duty.stop = (duty.stop + 1) % bus.spots.length;/      duty.stop = (duty.stop + 2) % bus.spots.length;/' src/game/ai/openworld-traffic/city-services.ts
  it("when it runs for three rounds, then it comes to a stand at every stop in the timetable's order, round after round", () => {
    const world = new ServiceWorld("desktop");
    const stops = world.transit.bus.spots.length;
    const served = stopsServed(world, 3 * world.transit.bus.seconds);
    expect(served.length, "stops served").toBeGreaterThanOrEqual(3 * stops - 1);
    for (let at = 1; at < served.length; at++) expect(served[at], `after stop ${served[at - 1]}`).toBe((served[at - 1]! + 1) % stops);
    expect(world.outs.length, "outages").toBe(0);
  });

  // mutation: sed -i 's/^      if (!duty.done) this.fail(duty, seconds);/      void 0;/' src/game/ai/openworld-traffic/city-services.ts
  it("when it is wrecked, then the outage is told once, where it stands, no bus runs until it is repaired, and one serves its stops again after", () => {
    const world = new ServiceWorld("desktop");
    world.run(100);
    const bus = world.carFor(SERVICE.bus)!;
    const { x, z } = bus.group.position;
    bus.deform.drivetrainAlive = false;
    world.run(20);
    bus.deform.drivetrainAlive = true;
    const told = world.outs.filter(({ service }) => service === SERVICE.bus);
    expect(told.length, "outages told").toBe(1);
    expect(hypot2(told[0]!.x - x, told[0]!.z - z), "metres from the wreck").toBeLessThan(15);
    expect(stopsServed(world, REPAIR_SECONDS - 80).length, "stops served while it is out").toBe(0);
    expect(stopsServed(world, world.transit.bus.seconds + 80).length, "stops served in the round after").toBeGreaterThan(3);
  });

  // mutation: sed -i 's/^      if (handle !== null \&\& handle.index === id \&\& !handle.lost) return true;/      void id;/' src/game/ai/openworld-traffic/city-services.ts
  it("when it stands at a stop, then its driver is at the wheel: it is no empty car", () => {
    const world = new ServiceWorld("desktop");
    world.run(1);
    expect(world.standsIn(SERVICE.bus, world.transit.bus.spots[0]!), "it stands at its first stop").toBe(true);
    expect(world.traffic.isEmptyCar(world.carOf[SERVICE.bus]!)).toBe(false);
  });
});

describe("given the kerb spaces of the bus and of the rubbish truck", () => {
  // mutation: sed -i 's/ || others.has(spot) || others.has(next)) continue;/) continue;/' src/game/world/openworld/openworld-transit.ts
  it("when they are read, then the two share none and neither stops ahead of the other: each would wait for the other to leave", () => {
    const { bus, truck } = serviceKerbs();
    const near = truck.flat().filter((spot) => bus.some((stop) => Math.abs(stop - spot) <= 1));
    expect(near).toEqual([]);
  });
});

/** The truck's round under way, or -1. */
function truckRoundNow(world: ServiceWorld, clock: TruckClock): number {
  return readTruck(world.transit, START_HOUR, 0, world.clock.seconds, clock) ? clock.round : -1;
}

describe("given the rubbish truck on a Monday morning", () => {
  // mutation: sed -i 's/^      this.aim(duty, seconds);/      this.aim(duty, seconds + 160);/' src/game/ai/openworld-traffic/city-services.ts
  it("when its two rounds are over, then it has stood at every stop with a bin while its man was to be off it", () => {
    const world = new ServiceWorld("desktop");
    const clock = new TruckClock();
    const stood = new Set<string>();
    // The quarter of an hour before it sets out (a second a minute), and at most a light cycle to its start.
    world.run(15 + 2 * BETWEEN_ROUNDS_SECONDS + world.transit.rounds[0]!.seconds + world.transit.rounds[2]!.seconds, () => {
      const now = truckRoundNow(world, clock);
      if (now < 0) return;
      const { spots: stops, due, leaves } = world.transit.rounds[now]!;
      for (let stop = 0; stop < stops.length; stop++) if (clock.since >= due[stop]! && clock.since < leaves[stop]! && world.standsIn(SERVICE.truck, stops[stop]!)) stood.add(`${now}.${stop}`);
    });
    const wanted = [0, 2].flatMap((round) => world.transit.rounds[round]!.bins.flatMap((bins, stop) => (bins.length > 0 ? [`${round}.${stop}`] : [])));
    expect(wanted.length, "stops with a bin").toBeGreaterThan(6);
    expect(wanted.filter((stop) => !stood.has(stop)), "stops with a bin it missed").toEqual([]);
  });
});

describe("given the pool of cars of each device", () => {
  // mutation: sed -i 's/^    const service = Math.min(size.service, movers - patrol - ambulance);/    const service = 0;/' src/game/ai/openworld-traffic/openworld-traffic.ts
  it("when the services are on the streets, then they come out of the pool: it is as large as without them, and a phone's one car is the bus or the truck, never both", () => {
    for (const device of ["desktop", "phone"] as const) {
      const world = new ServiceWorld(device);
      let most = 0;
      let both = false;
      world.run(400, () => {
        most = Math.max(most, world.field.cars.filter((car, id) => id > 0 && !car.stored).length);
        const [bus, truck] = world.traffic.services!["duties"].map(({ handle }) => (handle === null || handle.lost ? -1 : handle.index));
        both ||= bus! >= 0 && bus === truck;
      });
      expect(world.field.cars.length - 1, `${device}: cars in the pool`).toBe(MOVER_CARS[device] + KERB_CARS[device]);
      expect(most, `${device}: cars out at once`).toBeLessThanOrEqual(MOVER_CARS[device] + KERB_CARS[device]);
      expect(world.carOf.some((car) => car >= 0), `${device}: a service ran`).toBe(true);
      expect(both, `${device}: one car for two services at once`).toBe(false);
    }
  });
});
