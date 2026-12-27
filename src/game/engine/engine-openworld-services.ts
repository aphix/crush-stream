import { CrewPose, readCrew, readTruck, TruckClock } from "../ai/civilians/city-transit.ts";
import { DECISION_HZ, EVENT_KIND, EVENT_TRIPLE } from "../ai/civilians/civilian-constants.ts";
import type { CivilianCrowd } from "../ai/civilians/civilian-crowd.ts";
import { nearestNode } from "../ai/civilians/crowd-places.ts";
import { SERVICE } from "../ai/civilians/litter-table.ts";
import type { ServiceDesk } from "../ai/openworld-traffic/city-services.ts";
import { hypot2 } from "../kernel/physics-core.js";
import type { OpenWorldMap } from "../world/openworld/walk-graph.ts";

/** A log subject is a car's index or a walk node's times this, plus the service. */
const SERVICES = Object.keys(SERVICE).length;
const NO_CAR = -1;
/** The truck is at its stop within this far (m) of it: its man is off it only then. */
const AT_STOP = 2.5;

/** Which car is the bus and which the rubbish truck, told through the crowd's log so a guest, who has no traffic, dresses the same cars (`EVENT_KIND.serviceCar`). */
export class ServiceCars {
  /** By `SERVICE`: the engine's index of its car, -1 while none was ever out, or while the other service has it. */
  readonly carOf = new Int32Array(SERVICES).fill(NO_CAR);
  /** How far into the log `hear` has read. */
  private read = 0;
  private readonly truck = new TruckClock();
  private readonly crew = new CrewPose();

  /** What the host's traffic asks and tells: a new car and an outage go into the log. */
  desk(map: OpenWorldMap, crowd: CivilianCrowd): ServiceDesk {
    return {
      city: crowd.state,
      car: (service, carIndex) => {
        if (this.carOf[service] === carIndex) return;
        crowd.raiseEvent(EVENT_KIND.serviceCar, carIndex * SERVICES + service);
        this.hear(crowd.eventLog());
      },
      out: (service, x, z) => crowd.raiseEvent(EVENT_KIND.serviceOut, nearestNode(map, x, z) * SERVICES + service),
    };
  }

  /** Reads what the log has gained: each service has the car it was last given, but for one the other was given since. */
  hear(log: Float64Array): void {
    for (; this.read + EVENT_TRIPLE <= log.length; this.read += EVENT_TRIPLE) {
      if (log[this.read] !== EVENT_KIND.serviceCar) continue;
      const service = log[this.read + 1]! % SERVICES;
      const car = Math.floor(log[this.read + 1]! / SERVICES);
      for (let other = 0; other < SERVICES; other++) if (this.carOf[other] === car) this.carOf[other] = NO_CAR;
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
    this.read = 0;
  }
}
