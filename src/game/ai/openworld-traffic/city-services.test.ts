import { describe, expect, it } from "vitest";
import { detCos, detSin, hypot2 } from "../../kernel/physics-core.js";
import { layOutLots } from "../../world/openworld/openworld-lots.ts";
import { buildOpenWorldMap } from "../../world/openworld/openworld-map.ts";
import { serviceKerbs } from "../../world/openworld/openworld-transit.ts";
import { WEATHER_CHOICES, newWeather, weatherAt } from "../../world/openworld/weather.ts";
import { BETWEEN_ROUNDS_SECONDS, buildCityTransit, isBesideWay, readSweeper, readTruck, TruckClock } from "../civilians/city-transit.ts";
import { DECISION_HZ } from "../civilians/civilian-constants.ts";
import { readIceCream } from "../civilians/ice-cream.ts";
import { SERVICE, SERVICE_COUNT } from "../civilians/litter-table.ts";
import type { OpenWorldTraffic } from "./openworld-traffic.ts";
import { AMBULANCE_CARS, KERB_CARS, MOVER_CARS, PATROL_CARS, SERVICE_CARS } from "./traffic-constants.ts";
import { Clock, FakeField, makeTraffic, runSeconds, type KinematicCar } from "./traffic-world.test-util.ts";

const map = buildOpenWorldMap(layOutLots());
const { spots } = serviceKerbs();
/** Monday, a quarter of an hour (of the game) before the truck sets out. */
const START_HOUR = 4.75;
/** The brain's part of an outage: the service runs again this long (s) after it. */
const REPAIR_SECONDS = 180;
/** A quarter of an hour (of the game) before the street sweeper sets out, and the resident who drives it. */
const EVENING = 21.75;
const SWEEPER = 40;
/** It rains the whole time: the ice cream truck stays in. */
const RAIN = WEATHER_CHOICES.indexOf("rain");
const CLEAR = WEATHER_CHOICES.indexOf("clear");
const AUTO = WEATHER_CHOICES.indexOf("auto");

type Outage = { service: number; seconds: number; x: number; z: number; isDrivenOff: boolean };

/** The traffic of a `device` with its services, a brain that only keeps their outages, and what it was told. */
class ServiceWorld {
  readonly field = new FakeField();
  readonly clock = new Clock();
  readonly carOf = [-1, -1, -1, -1];
  readonly outs: Outage[] = [];
  /** Who can take the street sweeper out, and what its crew was told: who has which car, and that it is in. */
  sweeper = SWEEPER;
  readonly crewTold: string[] = [];
  readonly transit;
  readonly traffic: OpenWorldTraffic;
  readonly city;

  constructor(device: "desktop" | "phone", startHour = START_HOUR, { seed, weather, startWeekday } = { seed: 0, weather: RAIN, startWeekday: 0 }) {
    this.transit = buildCityTransit(map, device === "phone" ? 60 : 150);
    this.city = { transit: this.transit, seed, weather, startHour, startWeekday, litter: { ints: new Int32Array(SERVICE_COUNT) } };
    const size = { movers: MOVER_CARS[device], kerb: KERB_CARS[device], patrol: PATROL_CARS[device], ambulance: AMBULANCE_CARS[device], service: SERVICE_CARS[device] };
    this.traffic = makeTraffic(this.field, size, null, map.places, {
      city: this.city,
      car: (service, car) => void (this.carOf[service] = car),
      out: (service, x, z, isDrivenOff) => {
        this.outs.push({ service, seconds: this.clock.seconds, x, z, isDrivenOff });
        this.city.litter.ints[service] = Math.ceil((this.clock.seconds + REPAIR_SECONDS) * DECISION_HZ);
      },
      crew: {
        driver: () => this.sweeper,
        takeOut: (_service, car, driver) => void this.crewTold.push(`${driver} has ${car}`),
        comeIn: (car) => void this.crewTold.push(`${car} is in`),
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

describe("given the timetables of the bus and the rubbish truck", () => {
  // mutation: sed -i 's/^const AS_TRAFFIC: Pace = { speed: CRUISE_SPEED, corner: 1 };/const AS_TRAFFIC: Pace = { speed: SWEEP_SPEED, corner: 1 };/' src/game/ai/openworld-traffic/service-timetable.ts
  it("when the street sweeper has a timetable too, then theirs are what they were: the bus's 512 s from second 36, the truck's 428, 362, 404 and 567 s, two rounds a day at five from Monday to Saturday", () => {
    const { bus, rounds } = buildCityTransit(map, 150);
    expect([bus.seconds, bus.phase, ...rounds.map(({ seconds }) => seconds)].join()).toBe("512,36,428,362,404,567");
    const clock = new TruckClock();
    const mornings = Array.from({ length: 7 }, (_, day) => [6, 14, 23].map((hour) => (readTruck(buildCityTransit(map, 150), 0, 0, (day * 24 + hour) * 60 + 30, clock) ? clock.round : "-")).join(""));
    expect(mornings.join(" "), "the round at 6:30, 14:30 and 23:30 of each day").toBe("02- 13- 02- 13- 02- 13- ---");
  });
});

describe("given the street sweeper of a desktop's city at a quarter to ten on a Monday evening", () => {
  // mutation: sed -i 's/^    this.driver.hauls\[duty.handle.index\] = SWEEP_SPEED;/    this.driver.hauls[duty.handle.index] = 0;/' src/game/ai/openworld-traffic/city-services.ts
  it("when its round is over, then it has stood at each stop with its driver, went no faster than 25 km/h, was never late, and is in", () => {
    const world = new ServiceWorld("desktop", EVENING);
    const [round] = world.transit.sweeps;
    const stood = new Set<number>();
    let fastest = 0;
    world.run(15 + 64 + round!.seconds + 60, () => {
      const car = world.carFor(SERVICE.sweeper);
      if (car === undefined || car.stored) return;
      fastest = Math.max(fastest, hypot2(car.velocity.x, car.velocity.z));
      for (const [stop, spot] of round!.spots.entries()) if (world.standsIn(SERVICE.sweeper, spot)) stood.add(stop);
    });
    expect([...stood].join(), "stops it stood at").toBe("0,1,2");
    expect(fastest, "its fastest (m/s)").toBeLessThan(7.5);
    expect(fastest, "control: it drove (m/s)").toBeGreaterThan(5);
    expect(world.outs.filter(({ service }) => service === SERVICE.sweeper).length, "outages").toBe(0);
    const car = world.carOf[SERVICE.sweeper];
    expect(world.crewTold.join(", ")).toBe(`${SWEEPER} has ${car}, ${car} is in`);
  });

  // mutation: sed -i 's/ \&\& !fresh) {/ \&\& seconds < 0) {/' src/game/ai/openworld-traffic/city-services.ts
  it("when a player stands by its first stop, then it comes there from farther off and goes its whole round before his eyes, and is never late", () => {
    const world = new ServiceWorld("desktop", 19.5);
    const [round] = world.transit.sweeps;
    const first = round!.spots[0]!;
    // On the sidewalk beside it: a car's right is (-cos yaw, sin yaw).
    world.field.cars[0]!.stand(spots.x[first]! - 5 * detCos(spots.yaw[first]!), spots.z[first]! + 5 * detSin(spots.yaw[first]!), 0);
    const stood: number[] = [];
    let cameFrom = 0;
    world.run(150 + 64 + round!.seconds + 60, () => {
      const car = world.carFor(SERVICE.sweeper);
      if (car === undefined || car.stored) return;
      if (cameFrom === 0) cameFrom = hypot2(car.group.position.x - spots.x[first]!, car.group.position.z - spots.z[first]!);
      const stop = round!.spots.findIndex((spot) => world.standsIn(SERVICE.sweeper, spot));
      if (stop >= 0 && stood.at(-1) !== stop) stood.push(stop);
    });
    expect(cameFrom, "where it was stood up, from the stop he sees (m)").toBeGreaterThan(40);
    expect(stood.slice(stood.indexOf(0)).join(), "the stops it stood at from the first on").toBe("0,1,2");
    expect(world.outs.filter(({ service }) => service === SERVICE.sweeper).length, "outages").toBe(0);
  });

  // mutation: sed -i 's/ \&\& (duty.driver = this.desk.crew!.driver(duty.service)) < 0) return;/ \&\& (duty.driver = this.desk.crew!.driver(duty.service)) < -9) return;/' src/game/ai/openworld-traffic/city-services.ts
  it("when nobody can drive it, then no sweeper is out", () => {
    const world = new ServiceWorld("desktop", EVENING);
    world.sweeper = -1;
    world.run(150);
    expect(world.carOf[SERVICE.sweeper], "its car").toBe(-1);
    expect(world.carOf[SERVICE.bus], "control: the bus's").toBeGreaterThan(0);
  });

  // mutation: sed -i 's/city.litter.ints\[duty.service\]!/city.litter.ints[SERVICE.truck]!/' src/game/ai/openworld-traffic/city-services.ts
  it("when it is wrecked on its round, then the outage is told once, and no other is out until it is repaired", () => {
    const world = new ServiceWorld("desktop", EVENING);
    world.run(120);
    const car = world.carFor(SERVICE.sweeper)!;
    expect(car.stored, "control: it is out").toBe(false);
    car.deform.drivetrainAlive = false;
    world.run(20);
    car.deform.drivetrainAlive = true;
    const told = world.crewTold.length;
    world.run(REPAIR_SECONDS - 80);
    expect(world.outs.filter(({ service }) => service === SERVICE.sweeper).length, "outages told").toBe(1);
    expect(world.crewTold.length, "called out meanwhile").toBe(told);
  });

  // mutation: sed -i 's/ \&\& !(this.state\[slot\] === MOVER.parked \&\& this.kindOf(slot) === LEASE.service)//' src/game/ai/openworld-traffic/mover-fleet.ts
  it("when whoever drives it, or the bus, is taken out at a stop, then the car stays there with nobody in it, and the outage is told once", () => {
    for (const service of [SERVICE.sweeper, SERVICE.bus]) {
      const world = new ServiceWorld("desktop", EVENING);
      const stops = service === SERVICE.bus ? world.transit.bus.spots : world.transit.sweeps[0]!.spots;
      const isAtStop = (): boolean => stops.some((spot) => world.standsIn(service, spot));
      for (let second = 0; second < 90 && !isAtStop(); second++) world.run(1);
      expect(isAtStop(), "control: it stands at a stop").toBe(true);
      const id = world.carOf[service]!;
      const car = world.field.cars[id]!;
      const { x, z } = car.group.position;
      // He stays by it, so it is not put away.
      world.field.cars[0]!.stand(x + 8, z + 8, 0);
      expect(world.traffic.isEmptyCar(id), "control: somebody is in it").toBe(false);
      world.traffic.abandon(id);
      let farthest = 0;
      world.run(REPAIR_SECONDS - 40, () => void (farthest = Math.max(farthest, hypot2(car.group.position.x - x, car.group.position.z - z))));
      expect(farthest, `service ${service}: how far it went (m)`).toBeLessThan(0.5);
      expect(world.traffic.isEmptyCar(id), "nobody in it").toBe(true);
      expect(world.outs.filter((out) => out.service === service).length, "outages told").toBe(1);
    }
  });

  // mutation: sed -i 's/^const TAKEN_SECONDS = 5;/const TAKEN_SECONDS = 0;/' src/game/ai/openworld-traffic/city-services.ts
  // mutation: sed -i 's/duty.x, duty.z, isDrivenOff);/duty.x, duty.z, true);/' src/game/ai/openworld-traffic/city-services.ts
  it("when a player throws the ice cream truck's driver out, then the city hears that it was driven off if he sits in it two seconds later, and that it is just out if he goes away", () => {
    for (const getsIn of [true, false]) {
      const world = new ServiceWorld("desktop", 14.25, warmDay(14.25, 0));
      const { spots: stops } = world.transit.iceCream[0]!;
      const isAtStop = (): boolean => stops.some((spot) => world.standsIn(SERVICE.iceCream, spot));
      for (let second = 0; second < 200 && !isAtStop(); second++) world.run(1);
      expect(isAtStop(), "control: it stands at a stop").toBe(true);
      const id = world.carOf[SERVICE.iceCream]!;
      world.traffic.abandon(id);
      world.run(2);
      if (getsIn) world.field.seats.add(id);
      world.run(8);
      expect(world.outs.map(({ service, isDrivenOff }) => `${service} ${isDrivenOff}`).join(), `he gets in: ${getsIn}`).toBe(`${SERVICE.iceCream} ${getsIn}`);
    }
  });

  // mutation: sed -i '/^      if (fresh \&\& duty.handle !== null) this.putAway(duty, true);/d' src/game/ai/openworld-traffic/city-services.ts
  it("when the clock is moved on to the next noon by hand, then it is in at once, with a player beside it too", () => {
    const world = new ServiceWorld("desktop", EVENING);
    world.run(120);
    const car = world.carOf[SERVICE.sweeper]!;
    expect(world.traffic.services!.crewedAs(car), "control: it is out").toBe(SERVICE.sweeper);
    const { x, z } = world.carFor(SERVICE.sweeper)!.group.position;
    world.field.cars[0]!.stand(x + 8, z + 8, 0);
    world.clock.seconds += 14 * 60;
    world.run(1);
    expect(world.traffic.services!.crewedAs(car)).toBe(-1);
    expect(world.crewTold.at(-1)).toBe(`${world.carOf[SERVICE.sweeper]} is in`);
  });
});

/** A Monday afternoon (Tuesday: `startWeekday` 1) from `startHour` on that is warm enough for ice cream, the sky as `weather` has it. */
function warmDay(startHour: number, startWeekday: number, weather = CLEAR): { seed: number; weather: number; startWeekday: number } {
  const transit = buildCityTransit(map, 150);
  const clock = new TruckClock();
  for (let seed = 1; ; seed++) if (readIceCream({ transit, seed, weather, startHour, startWeekday, litter: { ints: new Int32Array(SERVICE_COUNT) } }, (16 - startHour) * 60 + 45, clock)) return { seed, weather, startWeekday };
}

describe("given the ice cream truck of a desktop's city on a warm, dry afternoon", () => {
  // mutation: sed -i 's/^    if (service === SERVICE.iceCream) return readIceCream(this.desk.city, seconds, this.truck);/    if (service === SERVICE.iceCream) return false;/' src/game/ai/openworld-traffic/city-services.ts
  // mutation: sed -i 's/^const ICE_CREAM_DWELL_SECONDS = 60;/const ICE_CREAM_DWELL_SECONDS = 20;/' src/game/ai/openworld-traffic/service-timetable.ts
  // mutation: sed -i 's/^const ROUND_OF_WEEKDAY = \[0, 1, 0, 1, 0, 1, 0\] as const;/const ROUND_OF_WEEKDAY = [1, 0, 1, 0, 1, 0, 1] as const;/' src/game/ai/civilians/ice-cream.ts
  it("when its round is over, on a Monday and on a Tuesday, then it has stood nearly a minute at least at its stop and longer by the school with its driver, went at 25 km/h at most, never met the rubbish truck there, and is in", () => {
    for (const startWeekday of [0, 1]) {
      const world = new ServiceWorld("desktop", 14.25, warmDay(14.25, startWeekday));
      const round = world.transit.iceCream[startWeekday]!;
      const stood = round.spots.map(() => 0);
      let fastest = 0;
      let last = 0;
      world.run(45 + 64 + round.seconds + 60, () => {
        const passed = world.clock.seconds - last;
        last = world.clock.seconds;
        const car = world.carFor(SERVICE.iceCream);
        if (car === undefined || car.stored) return;
        fastest = Math.max(fastest, hypot2(car.velocity.x, car.velocity.z));
        for (const [stop, spot] of round.spots.entries()) if (world.standsIn(SERVICE.iceCream, spot)) stood[stop] = stood[stop]! + passed;
      });
      expect(Math.min(...stood), `day ${startWeekday}: the shortest it stood at a stop (s): ${stood.map(Math.round).join()}`).toBeGreaterThan(55);
      expect(stood[0], `day ${startWeekday}: how long by the school (s)`).toBeGreaterThan(100);
      expect(fastest, "its fastest (m/s)").toBeLessThan(7.5);
      expect(world.outs, "outages of any service").toEqual([]);
      const car = world.carOf[SERVICE.iceCream];
      // After that the street sweeper may take the same car for its night.
      expect(world.crewTold.filter((told) => told.split(" ").includes(`${car}`)).slice(0, 2).join(", ")).toBe(`${SWEEPER} has ${car}, ${car} is in`);
    }
  });

  // mutation: sed -i 's/ || outing.weather === weather/;/; s/outing.day === day \&\& outing.weather === weather \&\& /outing.day === day \&\& /' src/game/ai/civilians/ice-cream.ts
  it("when the host has it rain while it is on its round, then it sells no more, and is in within half a minute where nobody looks, and nobody calls it an outage", () => {
    const world = new ServiceWorld("desktop", 14.75, warmDay(14.75, 0));
    world.run(180);
    const car = world.carOf[SERVICE.iceCream]!;
    expect(world.traffic.services!.crewedAs(car), "control: it is out").toBe(SERVICE.iceCream);
    world.city.weather = RAIN;
    world.run(1);
    expect(world.traffic.services!.crewedAs(car)).toBe(-1);
    world.run(29);
    expect(world.crewTold.at(-1)).toBe(`${car} is in`);
    expect(world.outs.length, "outages").toBe(0);
  });
});

describe("given two hundred days of a city's own weather", () => {
  // mutation: sed -i 's/ \&\& seconds < outing.until / /' src/game/ai/civilians/ice-cream.ts
  // mutation: sed -i 's/^const TOO_COLD = 0.5;/const TOO_COLD = 1;/' src/game/ai/civilians/ice-cream.ts
  // mutation: sed -i 's/^const EARLIEST = 15 - /const EARLIEST = 13 - /' src/game/ai/civilians/ice-cream.ts
  it("when the ice cream truck's days are read, then it is out on a third to a half of them, in the afternoon, sets out in the dry, is in before people go in from the rain, never out in the cold, and never due at a stop the rubbish truck stands at", () => {
    const transit = buildCityTransit(map, 150);
    const [ice, truck] = [new TruckClock(), new TruckClock()];
    const sky = newWeather();
    const stands = ({ spots: stops, due, leaves }: { spots: readonly number[]; due: Float64Array; leaves: Float64Array }, since: number): number => stops.find((_, stop) => since >= due[stop]! && since < leaves[stop]!) ?? -1;
    for (const seed of [5, 0x575c1d]) {
      const city = { transit, seed, weather: AUTO, startHour: 0, startWeekday: 0, litter: { ints: new Int32Array(SERVICE_COUNT) } };
      let days = 0;
      const wrong: string[] = [];
      for (let day = 2; day < 202; day++) {
        let wasOut = false;
        for (let minute = 0; minute < 24 * 60; minute += 5) {
          const seconds = day * 24 * 60 + minute;
          if (!readIceCream(city, seconds, ice)) continue;
          weatherAt(seed, seconds, "auto", sky);
          if (!wasOut && sky.rain > 0.05) wrong.push(`day ${day}: set out in rain ${sky.rain.toFixed(2)}`);
          wasOut = true;
          if (minute < 14 * 60 + 55 || minute > 21 * 60) wrong.push(`day ${day}: out at minute ${minute}`);
          if (sky.rain > 0.2 || sky.cold > 0.5) wrong.push(`day ${day}: out in rain ${sky.rain.toFixed(2)}, cold ${sky.cold.toFixed(2)}`);
          const at = stands(transit.iceCream[ice.round]!, ice.since);
          if (at >= 0 && readTruck(transit, 0, 0, seconds, truck) && transit.rounds[truck.round]!.spots.includes(at)) wrong.push(`day ${day}: both at space ${at}`);
        }
        if (wasOut) days++;
      }
      expect(wrong.slice(0, 3).join("; "), `seed ${seed}`).toBe("");
      expect(days >= 66 && days <= 100, `seed ${seed}: ${days} days of 200`).toBe(true);
    }
  });
});

describe("given a week's rounds of the street sweeper", () => {
  // mutation: sed -i 's/, \[0, 3, 6, 7\].map((stop) => truck\[3\]!\[stop\]!)\];/];/' src/game/world/openworld/openworld-transit.ts
  it("when they are laid over the city's streets, then every street between two crossings inside its edge has one go by, and each round is in before the truck sets out", () => {
    const weekly = buildCityTransit(map, 150);
    const clock = new TruckClock();
    const nights = Array.from({ length: 7 }, (_, day) => (readSweeper(weekly, 0, 0, (day * 24 + 23) * 60 + 30, clock) ? clock.round : -1));
    const sweeps = weekly.sweeps.filter((_, round) => nights.includes(round));
    expect(nights.includes(-1), "a night with none").toBe(false);
    const { network } = serviceKerbs();
    const { junctionX, junctionZ, junctionColumns: columns, junctionCount: count } = network;
    const missed: string[] = [];
    let inside = 0;
    for (let junction = 0; junction < count; junction++) {
      const column = junction % columns;
      const row = Math.floor(junction / columns);
      for (const next of [column + 1 < columns ? junction + 1 : -1, junction + columns < count ? junction + columns : -1]) {
        const isEdge = next === junction + 1 ? false : column === 0 || column === columns - 1;
        if (next < 0 || isEdge) continue;
        inside++;
        const x = (junctionX[junction]! + junctionX[next]!) / 2;
        const z = (junctionZ[junction]! + junctionZ[next]!) / 2;
        if (!sweeps.some(({ ways }) => ways.some((way) => isBesideWay(way, x, z)))) missed.push(`${column},${row}`);
      }
    }
    expect(inside, "streets asked").toBeGreaterThan(15);
    expect(missed.join(" "), "streets none goes by").toBe("");
    for (let second = 0; second < 7 * 24 * 60; second++) if (readTruck(weekly, 5, 0, second, clock)) expect(readSweeper(weekly, 5, 0, second, clock), `both out at second ${second}`).toBe(false);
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
