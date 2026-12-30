import { CrewPose, readCrew, readTruck, TruckClock } from "../ai/civilians/city-transit.ts";
import { DECISION_HZ, EVENT_KIND, EVENT_TRIPLE } from "../ai/civilians/civilian-constants.ts";
import type { CivilianCrowd } from "../ai/civilians/civilian-crowd.ts";
import { nearestNode } from "../ai/civilians/crowd-places.ts";
import { SERVICE, SERVICE_COUNT } from "../ai/civilians/litter-table.ts";
import type { ServiceDesk } from "../ai/openworld-traffic/city-services.ts";
import type { CarPeople } from "./engine-openworld-car-people.ts";
import { hypot2 } from "../kernel/physics-core.js";
import type { OpenWorldMap } from "../world/openworld/walk-graph.ts";

/** The garage's tow truck is told of as the services' cars are, after them in `ServiceCars.carOf`. */
export const TOW_CAR = SERVICE_COUNT;
/** A log subject is a car's index plus one (0: the service has no car) times this, plus the service. */
const CARS_TOLD = SERVICE_COUNT + 1;
const NO_CAR = -1;
/** The truck is at its stop within this far (m) of it: its man is off it only then. */
const AT_STOP = 2.5;

/** Which car is the bus, which the rubbish truck, which the street sweeper and which the garage's tow truck, told through the crowd's log so a guest, who has no traffic, dresses the same cars (`EVENT_KIND.serviceCar`). */
export class ServiceCars {
  /** By `SERVICE`: the engine's index of its car, -1 while none was ever out, or while the other service has it. */
  readonly carOf = new Int32Array(CARS_TOLD).fill(NO_CAR);
  /** Whether this machine's traffic has just taken over from a host that left. */
  private isHeir = false;
  private readonly truck = new TruckClock();
  private readonly crew = new CrewPose();

  /** What the host's traffic asks and tells: a new car and an outage go into the log; `people` finds the street sweeper its driver. */
  desk(map: OpenWorldMap, crowd: CivilianCrowd, people: CarPeople): ServiceDesk {
    return {
      city: crowd.state,
      // Told each time one is stood up, the same car or not: the log forgets its oldest entries, and who joins has the log alone.
      car: (service, carIndex) => this.tell(crowd, service, carIndex),
      out: (service, x, z) => crowd.raiseEvent(EVENT_KIND.serviceOut, nearestNode(map, x, z) * SERVICE_COUNT + service),
      crew: {
        driver: () => people.towDriver(EVENT_KIND.sweepOut),
        takeOut: (carIndex, driver) => people.takeTowTruck(carIndex, driver, EVENT_KIND.sweepOut),
        comeIn: (carIndex) => people.leaveTowTruck(carIndex),
      },
    };
  }

  /** Host: car `carIndex` (-1: none) is `service`'s, or the tow truck (`TOW_CAR`). */
  tell(crowd: CivilianCrowd, service: number, carIndex: number): void {
    crowd.raiseEvent(EVENT_KIND.serviceCar, (carIndex + 1) * CARS_TOLD + service);
    this.hear(crowd.eventLog());
  }

  /** Host, before somebody who joins is sent the log: a full one has dropped the cars told long ago. */
  tellAgain(crowd: CivilianCrowd): void {
    for (let service = 0; service < CARS_TOLD; service++) if (this.carOf[service] !== NO_CAR) this.tell(crowd, service, this.carOf[service]!);
  }

  /** The host left, and this machine's traffic goes on with the city: the cars the log names were his. */
  takeOver(): void {
    this.isHeir = true;
  }

  /** The new host's word that no service has a car, before his traffic's first step: until then this machine may not write in the log. */
  disown(crowd: CivilianCrowd): void {
    if (!this.isHeir) return;
    this.isHeir = false;
    for (let service = 0; service < CARS_TOLD; service++) crowd.raiseEvent(EVENT_KIND.serviceCar, service);
  }

  /** Reads the log: each service has the car it was last given, but for one the other was given since. The whole of it each time: a full log drops its oldest entry for each new one, so its length tells nothing. */
  hear(log: Float64Array): void {
    for (let at = 0; at < log.length; at += EVENT_TRIPLE) {
      if (log[at] !== EVENT_KIND.serviceCar) continue;
      const service = log[at + 1]! % CARS_TOLD;
      const car = Math.floor(log[at + 1]! / CARS_TOLD) - 1;
      for (let other = 0; other < CARS_TOLD; other++) if (this.carOf[other] === car) this.carOf[other] = NO_CAR;
      this.carOf[service] = car;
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
    this.carOf.fill(NO_CAR);
    this.isHeir = false;
  }
}
