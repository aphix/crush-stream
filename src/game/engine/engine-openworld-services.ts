import * as THREE from "three";
import { CrewPose, readCrew, readTruck, TruckClock } from "../ai/civilians/city-transit.ts";
import { DECISION_HZ, EVENT_KIND, EVENT_TRIPLE } from "../ai/civilians/civilian-constants.ts";
import type { CivilianCrowd } from "../ai/civilians/civilian-crowd.ts";
import { CREW_CALL } from "../ai/civilians/society-tow.ts";
import { nearestNode } from "../ai/civilians/crowd-places.ts";
import { outageOf } from "../ai/civilians/society-outage.ts";
import { SERVICE, SERVICE_COUNT } from "../ai/civilians/litter-table.ts";
import type { ServiceDesk } from "../ai/openworld-traffic/city-services.ts";
import { SERVICE_CARS } from "../ai/openworld-traffic/traffic-constants.ts";
import { MAX_CARS } from "../scenes/fleet.ts";
import type { CarPeople } from "./engine-openworld-car-people.ts";
import { detAtan2, hypot2 } from "../kernel/physics-core.js";
import { readIceCream } from "../ai/civilians/ice-cream.ts";
import { DRIVER_PLACE } from "../present/seated-drivers.ts";
import { HATCH, HATCH_STOOL } from "../present/service-shells.ts";
import { SEAT_DRIVER } from "../vehicle/car-seats.ts";
import type { DeformableCar } from "../vehicle/car.ts";
import type { OpenWorldMap } from "../world/openworld/walk-graph.ts";

/** The garage's tow truck is told of as the services' cars are, after them in `ServiceCars.carOf`. */
export const TOW_CAR = SERVICE_COUNT;
/** And Rita Repo's after it. */
export const REPO_CAR = SERVICE_COUNT + 1;
const CARS_TOLD = SERVICE_COUNT + 2;
/** A log subject is a car's index plus one (0: the service has no car) times `CODES`, plus the service; `PLAIN`: the car was put away, and wears no body from now on. */
const PLAIN = CARS_TOLD;
const CODES = CARS_TOLD + 1;
const NO_CAR = -1;
const _at = new THREE.Vector3();
const _side = new THREE.Vector3();
/** The truck is at its stop within this far (m) of it: its man is off it only then. */
const AT_STOP = 2.5;
/** The ice cream truck's driver takes this long (s) from the wheel to the hatch, and back before it pulls off. */
const CLIMBS_SECONDS = 1.2;
/** A customer stands this far (m) out from the truck's side at its hatch, and it serves this far (m) along it to either side of its middle. */
const STANDS_OUT = 0.68;
const BUYS_WITHIN = 0.45;

/** A counter in the street: where a customer stands, which way he faces, its top, how far it reaches either way along itself, and who is behind it. */
export type StreetCounter = { x: number; z: number; yaw: number; top: number; half: number; clerk: number };

/** Which car is the bus, which the rubbish truck, which the street sweeper, which the ice cream truck and which the garage's tow truck, told through the crowd's log so a guest, who has no traffic, dresses the same cars (`EVENT_KIND.serviceCar`). */
export class ServiceCars {
  /** By `SERVICE`: the engine's index of its car, -1 while none was ever out, or while the other service has it. */
  readonly carOf = new Int32Array(CARS_TOLD).fill(NO_CAR);
  /** By car, the service whose body it wears (`SERVICE`, `TOW_CAR`, `REPO_CAR`), -1 for none: from when it was last that service's until it is put away, whoever has it. */
  readonly wears = new Int8Array(MAX_CARS).fill(NO_CAR);
  /** The bodies as drawn, a set of all for each car the services have: by service, the car it is on. The second set and the third are worn only while cars wear the same body, one stolen or left, say, and one at work. */
  readonly bodies: readonly Int32Array[] = Array.from({ length: SERVICE_CARS.desktop }, () => new Int32Array(CARS_TOLD).fill(NO_CAR));
  /** Whether this machine's traffic has just taken over from a host that left. */
  private isHeir = false;
  private readonly truck = new TruckClock();
  private readonly crew = new CrewPose();

  /** What the host's traffic asks and tells: a new car and an outage go into the log; `people` finds the street sweeper and the ice cream truck their drivers. */
  desk(map: OpenWorldMap, crowd: CivilianCrowd, people: CarPeople): ServiceDesk {
    return {
      city: crowd.state,
      // Told each time one is stood up, the same car or not: the log forgets its oldest entries, and who joins has the log alone.
      car: (service, carIndex) => this.tell(crowd, service, carIndex),
      out: (service, x, z, isDrivenOff) => crowd.raiseEvent(EVENT_KIND.serviceOut, outageOf(service, nearestNode(map, x, z), crowd.state.index.nodeCount, isDrivenOff)),
      crew: {
        driver: (service) => people.towDriver(CREW_CALL[service]!),
        takeOut: (service, carIndex, driver) => people.takeTowTruck(carIndex, driver, CREW_CALL[service]!),
        comeIn: (carIndex) => people.leaveTowTruck(carIndex),
      },
    };
  }

  /** Host: car `carIndex` (-1: none) is `service`'s, or a tow truck (`TOW_CAR`, `REPO_CAR`). */
  tell(crowd: CivilianCrowd, service: number, carIndex: number): void {
    crowd.raiseEvent(EVENT_KIND.serviceCar, (carIndex + 1) * CODES + service);
    this.hear(crowd.eventLog());
  }

  /** Host, before somebody who joins is sent the log: a full one has dropped the cars told long ago. */
  tellAgain(crowd: CivilianCrowd): void {
    // First the cars that only wear a body still: the last one told is the service's.
    const now = Int32Array.from(this.carOf);
    for (let car = 0; car < MAX_CARS; car++) if (this.wears[car]! !== NO_CAR && now[this.wears[car]!] !== car) this.tell(crowd, this.wears[car]!, car);
    for (let service = 0; service < CARS_TOLD; service++) if (now[service] !== NO_CAR || this.carOf[service] !== NO_CAR) this.tell(crowd, service, now[service]!);
  }

  /** The host left, and this machine's traffic goes on with the city: the cars the log names were his. */
  takeOver(): void {
    this.isHeir = true;
  }

  /** The new host's word that no service has a car (what a car wears it keeps until it is put away: `strip`), before his traffic's first step: until then this machine may not write in the log. */
  disown(crowd: CivilianCrowd): void {
    if (!this.isHeir) return;
    this.isHeir = false;
    for (let service = 0; service < CARS_TOLD; service++) crowd.raiseEvent(EVENT_KIND.serviceCar, service);
  }

  /** Host, before each step of the traffic's: a car put away wears no body any more. */
  strip(crowd: CivilianCrowd, cars: readonly { readonly stored: boolean }[]): void {
    for (let car = 0; car < MAX_CARS; car++) if (this.wears[car] !== NO_CAR && cars[car]?.stored !== false) this.tell(crowd, PLAIN, car);
  }

  /** Reads the log: each service has the car it was last given, but for one the other was given since. The whole of it each time: a full log drops its oldest entry for each new one, so its length tells nothing. */
  hear(log: Float64Array): void {
    for (let at = 0; at < log.length; at += EVENT_TRIPLE) {
      if (log[at] !== EVENT_KIND.serviceCar) continue;
      const service = log[at + 1]! % CODES;
      const car = Math.floor(log[at + 1]! / CODES) - 1;
      if (car !== NO_CAR) this.wears[car] = service === PLAIN ? NO_CAR : service;
      if (service === PLAIN) continue;
      for (let other = 0; other < CARS_TOLD; other++) if (this.carOf[other] === car) this.carOf[other] = NO_CAR;
      this.carOf[service] = car;
    }
    for (let service = 0; service < CARS_TOLD; service++) this.dress(service);
  }

  /** `service`'s bodies: each stays on its car while that wears it, a free one goes to a car without. */
  private dress(service: number): void {
    for (let set = 0; set < this.bodies.length; set++) if (this.wears[this.bodies[set]![service]!] !== service) this.bodies[set]![service] = NO_CAR;
    for (let car = 0; car < MAX_CARS; car++) {
      if (this.wears[car] !== service) continue;
      let free = -1;
      let set = 0;
      for (; set < this.bodies.length && this.bodies[set]![service] !== car; set++) if (free < 0 && this.bodies[set]![service] === NO_CAR) free = set;
      if (set === this.bodies.length && free >= 0) this.bodies[free]![service] = car;
    }
  }

  /** Notes at which stop the bus stands now, for those who wait there (`CityState.busSeen`). */
  watchBus({ state, crowdSeconds }: CivilianCrowd, cars: readonly { readonly group: { readonly position: { readonly x: number; readonly z: number } } }[]): void {
    if (state.transit === null) return;
    const { stops } = state.transit;
    state.busSeen ??= new Float64Array(stops.length).fill(-Infinity);
    const car = cars[this.carOf[SERVICE.bus]!];
    if (car === undefined) return;
    const { x, z } = car.group.position;
    for (let stop = 0; stop < stops.length; stop++) if (hypot2(x - stops[stop]!.x, z - stops[stop]!.z) < AT_STOP) state.busSeen[stop] = crowdSeconds;
  }

  /** Where the ice cream truck's driver is (`DRIVER_PLACE`): at the hatch while it stands at a stop, but for the moments it takes to get there and back. */
  iceCreamDriver: number = DRIVER_PLACE.wheel;

  /** As `watchBus`, for the ice cream truck and those who queue at it (`CityState.iceSeen`). */
  watchIceCream({ state, crowdSeconds }: CivilianCrowd, cars: readonly { readonly group: { readonly position: { readonly x: number; readonly z: number } } }[]): void {
    this.iceCreamDriver = DRIVER_PLACE.wheel;
    if (state.transit === null || state.transit.iceCream.length === 0) return;
    const { iceCream } = state.transit;
    state.iceSeen ??= new Float64Array(iceCream.reduce((sum, round) => sum + round.stops.length, 0)).fill(-Infinity);
    const car = cars[this.carOf[SERVICE.iceCream]!];
    if (car === undefined) return;
    const { x, z } = car.group.position;
    const isOut = crowdSeconds * DECISION_HZ >= state.litter.ints[SERVICE.iceCream]! && readIceCream(state, crowdSeconds, this.truck);
    let index = 0;
    for (let round = 0; round < iceCream.length; round++) {
      const { stops, due, leaves } = iceCream[round]!;
      for (let stop = 0; stop < stops.length; stop++, index++) {
        if (hypot2(x - stops[stop]!.x, z - stops[stop]!.z) >= AT_STOP) continue;
        state.iceSeen[index] = crowdSeconds;
        if (!isOut || this.truck.round !== round) continue;
        const inside = Math.min(this.truck.since - due[stop]!, leaves[stop]! - this.truck.since);
        if (inside > 0) this.iceCreamDriver = inside < CLIMBS_SECONDS ? DRIVER_PLACE.between : DRIVER_PLACE.hatch;
      }
    }
  }

  private readonly counter: StreetCounter = { x: 0, z: 0, yaw: 0, top: 0, half: BUYS_WITHIN, clerk: NO_CAR };

  /** The ice cream truck's hatch while somebody sells at it (`people` knows who); null else. */
  hatch(cars: readonly DeformableCar[], people: CarPeople): StreetCounter | null {
    const car = cars[this.carOf[SERVICE.iceCream]!];
    if (car === undefined || this.iceCreamDriver !== DRIVER_PLACE.hatch) return null;
    const { counter } = this;
    counter.clerk = people.occupantAt(this.carOf[SERVICE.iceCream]!, SEAT_DRIVER);
    if (counter.clerk < 0) return null;
    _at.set(-HATCH.side - STANDS_OUT, HATCH.low, HATCH_STOOL.z).applyMatrix4(car.group.matrixWorld);
    _side.set(1, 0, 0).transformDirection(car.group.matrixWorld);
    counter.x = _at.x;
    counter.top = _at.y;
    counter.z = _at.z;
    counter.yaw = detAtan2(_side.x, _side.z);
    return counter;
  }

  /** The rubbish truck's man as `crowd`'s clock has him; null while he rides, and while his truck is not at the stop. */
  collector(crowd: CivilianCrowd, cars: readonly { readonly group: { readonly position: { readonly x: number; readonly z: number } } }[]): CrewPose | null {
    const { transit, litter, startHour, startWeekday } = crowd.state;
    const car = cars[this.carOf[SERVICE.truck]!];
    if (transit === null || car === undefined || crowd.crowdSeconds * DECISION_HZ < litter.ints[SERVICE.truck]!) return null;
    if (!readTruck(transit, startHour, startWeekday, crowd.crowdSeconds, this.truck) || !readCrew(transit, litter.bins, this.truck, this.crew)) return null;
    const stop = transit.rounds[this.truck.round]!.stops[this.crew.stop]!;
    return hypot2(car.group.position.x - stop.x, car.group.position.z - stop.z) < AT_STOP ? this.crew : null;
  }

  /** The crowd is made anew, and its log with it. */
  reset(): void {
    this.iceCreamDriver = DRIVER_PLACE.wheel;
    this.carOf.fill(NO_CAR);
    this.wears.fill(NO_CAR);
    for (const bodies of this.bodies) bodies.fill(NO_CAR);
    this.isHeir = false;
  }
}
