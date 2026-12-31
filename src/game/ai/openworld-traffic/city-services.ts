import { hypot2 } from "../../kernel/physics-core.js";
import { BETWEEN_ROUNDS_SECONDS, busRuns, readSweeper, readTruck, SERVICE_GIVE_UP_SECONDS, TruckClock, type CityTransit, type ServiceCity } from "../civilians/city-transit.ts";
import { readIceCream } from "../civilians/ice-cream.ts";
import { DECISION_HZ } from "../civilians/civilian-constants.ts";
import { SERVICE } from "../civilians/litter-table.ts";
import { serviceKerbs } from "../../world/openworld/openworld-transit.ts";
import { KERB_KEEP, SERVICE_COLOURS, SWEEP_SPEED } from "./traffic-constants.ts";
import type { ServiceRound } from "./service-timetable.ts";
import type { TrafficDriver } from "./traffic-driver.ts";
import { isWreck, type DrivenCar, type MoverFleet } from "./mover-fleet.ts";
import { heldByHuman, spotBlocked, spotUnseen, type TrafficContext } from "./traffic-ports.ts";

/** The street sweeper's driver and the ice cream truck's, by name: who can take `service`'s out now (-1: nobody), that `driver` has it as car `carIndex` from now on, and that it is in again. */
type ServiceCrew = { readonly driver: (service: number) => number; readonly takeOut: (service: number, carIndex: number, driver: number) => void; readonly comeIn: (carIndex: number) => void };

/** What the traffic asks and tells of the city's services: when they run, which car is one now, and that one came to grief at (x, z). */
export type ServiceDesk = {
  readonly city: ServiceCity;
  readonly car: (service: number, carIndex: number) => void;
  readonly out: (service: number, x: number, z: number, isDrivenOff: boolean) => void;
  /** Absent: nobody drives the street sweeper or the ice cream truck, and neither runs. */
  readonly crew?: ServiceCrew;
};

/** A service's car is brought out this long (s) before it is due, so it can appear where nobody looks. */
const LEAD_SECONDS = 45;
/** A car this late (s) at a stop is set down there if nobody sees either; one this late is given up. */
/** The street sweeper and the ice cream truck are out this long (s) before their rounds: where a player sees the first stop, they drive there from farther off. */
const CREWED_LEAD_SECONDS = 120;
const CATCH_UP_SECONDS = 6;
const GIVE_UP_SECONDS = SERVICE_GIVE_UP_SECONDS;
/** A stop is worth making for from this long (s) before the car is to leave it. */
const RESUME_SECONDS = 40;
/** The crowd clock was moved by hand when it jumps this far (s) in a step. */
const SKIP_SECONDS = 5;
/** So long (s) after its driver was taken out a car may still be driven off by whoever did it: he has yet to get in. */
const TAKEN_SECONDS = 5;
/** Until the brain has heard of an outage (s): the event's lead and a little. */
const TELL_SECONDS = 10;

/** Where a service's car is on its timetable: the round, its start (crowd s) and the stop it stands at or makes for. */
class Duty {
  readonly service: number;
  handle: DrivenCar | null = null;
  /** It serves no more: it is put away once nobody sees it, or towed as a wreck. */
  done = false;
  round = 0;
  start = 0;
  stop = 0;
  downUntil = -Infinity;
  /** The resident who has the street sweeper or the ice cream truck, -1 for nobody. */
  driver = -1;
  /** The crowd second its driver was taken out of its car (Infinity: he was not). */
  lostAt = Infinity;
  /** The crowd second its car was first looked for in vain (Infinity: it is out, or not due). */
  missingSince = Infinity;
  /** Where its car was last seen on the road (m): a car towed or taken is elsewhere by the time it is missed. */
  x = 0;
  z = 0;

  constructor(service: number) {
    this.service = service;
  }
}

/** Who gives a car up first: the bus last, since people wait for it. */
const YIELDS = [SERVICE.truck, SERVICE.sweeper, SERVICE.iceCream, SERVICE.bus] as const;
/** Whether `service`'s car has somebody of the city at its wheel, by name. */
const isCrewed = (service: number): boolean => service === SERVICE.sweeper || service === SERVICE.iceCream;

const leadOf = ({ service }: Duty): number => (isCrewed(service) ? CREWED_LEAD_SECONDS : LEAD_SECONDS);

/** The bus, the rubbish truck, by night the street sweeper and on a fair afternoon the ice cream truck as cars of the pool: each goes from stop to stop by its timetable (`CityTransit`), driven as all traffic is. A wreck, a car taken by a player and one hopelessly late put the service out. */
export class CityServices {
  private readonly context: TrafficContext;
  private readonly fleet: MoverFleet;
  private readonly desk: ServiceDesk;
  private readonly transit: CityTransit;
  private readonly duties = [new Duty(SERVICE.bus), new Duty(SERVICE.truck), new Duty(SERVICE.sweeper), new Duty(SERVICE.iceCream)];
  private readonly driver: TrafficDriver;
  private readonly truck = new TruckClock();
  /** The stops' spaces and the ones kept clear ahead of them, which nobody else's car may stand in. */
  private readonly held: Int32Array;
  private last = -Infinity;
  /** When a car was last on its way in, or came free. */
  private yieldedAt = -Infinity;

  constructor(context: TrafficContext, fleet: MoverFleet, desk: ServiceDesk, transit: CityTransit, driver: TrafficDriver) {
    this.context = context;
    this.fleet = fleet;
    this.desk = desk;
    this.transit = transit;
    this.driver = driver;
    this.held = Int32Array.from([...transit.bus.spots, ...transit.rounds.flatMap(({ spots }) => spots), ...serviceKerbs().ahead]);
  }

  /** One sim step at crowd second `seconds`, before the kerb looks for spaces. `yields`: the garage has a car to fetch and none for its truck, and one service is out until it has. */
  step(seconds: number, yields = false): void {
    const { taken } = this.context;
    for (let index = 0; index < this.held.length; index++) taken[this.held[index]!] = 1;
    // At the start, and when the clock was moved by hand, each car stands where it is to be, seen or not.
    const fresh = Math.abs(seconds - this.last) > SKIP_SECONDS;
    this.last = seconds;
    const gives = yields ? this.yielding() : -1;
    for (let service = 0; service < this.duties.length; service++) {
      const duty = this.duties[service]!;
      if (fresh && duty.handle !== null) this.putAway(duty, true);
      if (service === gives) this.fail(duty, seconds);
      this.tend(duty, seconds, fresh);
    }
  }

  /** The service that gives its car up for the garage's truck: the first of `YIELDS` that is out; -1 while one is on its way in anyway. */
  private yielding(): number {
    for (let service = 0; service < this.duties.length; service++) if (this.duties[service]!.handle !== null && this.duties[service]!.done) this.yieldedAt = this.last;
    // The garage looks for a car only now and then: the one that came free is not taken yet.
    if (this.last - this.yieldedAt < TELL_SECONDS) return -1;
    for (let index = 0; index < YIELDS.length; index++) {
      if (this.duties[YIELDS[index]!]!.handle === null) continue;
      this.yieldedAt = this.last;
      return YIELDS[index]!;
    }
    return -1;
  }

  /** Whether car `id` is out as a service's: its driver stays at the wheel while it stands at a stop. */
  hasDriver(id: number): boolean {
    for (let service = 0; service < this.duties.length; service++) {
      const { handle } = this.duties[service]!;
      if (handle !== null && handle.index === id && !handle.lost) return true;
    }
    return false;
  }

  /** Which of the services somebody of the city drives by name (`SERVICE.sweeper`, `SERVICE.iceCream`) car `id` is on its round as, -1 for neither. */
  crewedAs(id: number): number {
    for (let service = 0; service < this.duties.length; service++) {
      const { handle, done } = this.duties[service]!;
      if (isCrewed(service) && handle !== null && handle.index === id && !handle.lost && !done) return service;
    }
    return -1;
  }

  private tend(duty: Duty, seconds: number, fresh: boolean): void {
    const { handle } = duty;
    if (handle !== null && !handle.lost) {
      duty.x = handle.car.group.position.x;
      duty.z = handle.car.group.position.z;
    }
    if (handle !== null && (handle.lost || isWreck(handle.car))) {
      const isTaken = !isWreck(handle.car) && heldByHuman(this.context, handle.index);
      if (!duty.done && handle.lost && !isTaken && !isWreck(handle.car)) {
        duty.lostAt = Math.min(duty.lostAt, seconds);
        if (seconds - duty.lostAt < TAKEN_SECONDS) return;
      }
      if (!duty.done) this.fail(duty, seconds, isTaken);
      if (handle.lost) this.letGo(duty, handle);
      return;
    }
    if (seconds < duty.downUntil || !this.isDue(duty, seconds)) {
      if (handle !== null) this.retire(duty, handle, seconds);
      duty.done = true;
      return;
    }
    if (handle === null) {
      this.bringOut(duty, seconds, fresh);
      // A phone's one car may still be the other service's, on its way out of somebody's sight.
      const waits = this.transit.shared && this.duties[1 - duty.service]!.handle !== null;
      duty.missingSince = duty.handle === null && !waits ? Math.min(duty.missingSince, seconds) : Infinity;
      if (seconds - duty.missingSince > Math.max(GIVE_UP_SECONDS, leadOf(duty))) this.fail(duty, seconds);
      return;
    }
    if (duty.done) {
      // Still in somebody's sight when its next duty begins: it goes on from where it is.
      duty.done = !this.aim(duty, seconds + RESUME_SECONDS) || !this.fleet.redirect(handle, this.spot(duty));
      return;
    }
    const late = seconds - this.leavesAt(duty);
    if (late < 0) return;
    if (handle.arrived) this.goOn(duty, handle, seconds);
    else if (late > GIVE_UP_SECONDS) this.fail(duty, seconds);
    else if (late > CATCH_UP_SECONDS && this.unseen(handle, seconds) && spotUnseen(this.context, this.spot(duty))) {
      this.fleet.despawn(handle);
      this.letGo(duty, handle);
      this.standUp(duty);
    }
  }

  private isDue(duty: Duty, seconds: number): boolean {
    const { city } = this.desk;
    if (duty.service === SERVICE.bus) return busRuns(city, this.transit, seconds) || busRuns(city, this.transit, seconds + LEAD_SECONDS);
    if ((isCrewed(duty.service) && this.desk.crew === undefined) || (seconds + LEAD_SECONDS) * DECISION_HZ < city.litter.ints[duty.service]!) return false;
    return this.truckRound(duty, seconds) >= 0;
  }

  /** The round `duty`'s car (no bus) is on at crowd second `seconds`, into `this.truck`; false for none. */
  private reads({ service }: Duty, seconds: number): boolean {
    if (service === SERVICE.iceCream) return readIceCream(this.desk.city, seconds, this.truck);
    const { startHour, startWeekday } = this.desk.city;
    return service === SERVICE.sweeper ? readSweeper(this.transit, startHour, startWeekday, seconds, this.truck) : readTruck(this.transit, startHour, startWeekday, seconds, this.truck);
  }

  /** The crowd second `this.truck` is read at: `seconds` while the truck is on a round, else ahead of it, in the round it is to begin (a truck out between two of a day's rounds goes on to the next); -1 when none is to come. */
  private truckRound(duty: Duty, seconds: number): number {
    if (this.reads(duty, seconds)) return seconds;
    const ahead = seconds + (duty.handle === null || duty.done ? leadOf(duty) : BETWEEN_ROUNDS_SECONDS);
    return this.reads(duty, ahead) ? ahead : -1;
  }

  /** `duty` at the first stop its car is yet to leave at crowd second `seconds`; false when the truck has no round then. */
  private aim(duty: Duty, seconds: number): boolean {
    duty.stop = 0;
    if (duty.service === SERVICE.bus) {
      const { phase, seconds: round } = this.transit.bus;
      duty.start = phase + Math.floor((seconds - phase) / round) * round;
    } else {
      const at = this.truckRound(duty, seconds);
      if (at < 0) return false;
      duty.round = this.truck.round;
      duty.start = at - this.truck.since;
    }
    while (this.leavesAt(duty) < seconds && this.advance(duty));
    return true;
  }

  /** On to the next stop of the timetable; false at the end of a truck's round. */
  private advance(duty: Duty): boolean {
    const { bus } = this.transit;
    if (duty.service === SERVICE.bus) {
      duty.stop = (duty.stop + 1) % bus.spots.length;
      if (duty.stop === 0) duty.start += bus.seconds;
      return true;
    }
    if (duty.stop + 1 >= this.table(duty).spots.length) return false;
    duty.stop++;
    return true;
  }

  /** The car leaves its stop for the next one, or, a round done, for the first of the round to come; with none to come it is done. */
  private goOn(duty: Duty, handle: DrivenCar, seconds: number): void {
    if (!this.advance(duty)) {
      if (this.truckRound(duty, seconds) < 0 || this.truck.round === duty.round) return;
      this.aim(duty, seconds);
    }
    if (!this.fleet.redirect(handle, this.spot(duty))) this.fail(duty, seconds);
  }

  /** Stands the car at the first stop to come that nobody sees (`fresh`: the very first, seen or not), to wait for its time there. */
  private bringOut(duty: Duty, seconds: number, fresh: boolean): void {
    if (isCrewed(duty.service) && (duty.driver = this.desk.crew!.driver(duty.service)) < 0) return;
    this.aim(duty, seconds);
    if (isCrewed(duty.service) && !fresh) {
      this.comeOut(duty);
      return;
    }
    do {
      const spot = this.spot(duty);
      if (fresh ? !spotBlocked(this.context, spot) : spotUnseen(this.context, spot)) {
        this.standUp(duty);
        return;
      }
    } while (this.advance(duty) && this.leavesAt(duty) < seconds + this.transit.bus.seconds);
  }

  /** The street sweeper leaves out no street somebody looks at, and the ice cream truck no stop: each comes to the stop it is due at from the nearest of all the services' that nobody sees. */
  private comeOut(duty: Duty): void {
    const { spots } = this.context;
    const due = this.spot(duty);
    let near = -1;
    let least = Infinity;
    for (let index = 0; index < this.held.length; index++) {
      const spot = this.held[index]!;
      const gap = hypot2(spots.x[spot]! - spots.x[due]!, spots.z[spot]! - spots.z[due]!);
      if (gap >= least || !spotUnseen(this.context, spot)) continue;
      near = spot;
      least = gap;
    }
    if (near < 0) return;
    this.standUp(duty, near);
    if (duty.handle !== null) this.fleet.redirect(duty.handle, due);
  }

  private standUp(duty: Duty, spot = this.spot(duty)): void {
    duty.handle = this.fleet.stand(spot, SERVICE_COLOURS[duty.service]!);
    duty.done = false;
    if (duty.handle === null) return;
    this.desk.car(duty.service, duty.handle.index);
    if (!isCrewed(duty.service)) return;
    this.driver.hauls[duty.handle.index] = SWEEP_SPEED;
    this.desk.crew!.takeOut(duty.service, duty.handle.index, duty.driver);
  }

  /** Off duty: put away at once where nobody sees it, else it drives to the stop farthest off, again from there while it is still in sight; the street sweeper and the ice cream truck to their depot. */
  private retire(duty: Duty, handle: DrivenCar, seconds: number): void {
    if (this.unseen(handle, seconds)) {
      this.putAway(duty);
      return;
    }
    if (duty.done && !handle.arrived) return;
    if (isCrewed(duty.service)) {
      this.fleet.redirect(handle, serviceKerbs().depot);
      return;
    }
    const { spots } = this.context;
    let far = this.held[0]!;
    for (let index = 1; index < this.held.length; index++) {
      const spot = this.held[index]!;
      if (hypot2(spots.x[spot]! - duty.x, spots.z[spot]! - duty.z) > hypot2(spots.x[far]! - duty.x, spots.z[far]! - duty.z)) far = spot;
    }
    this.fleet.redirect(handle, far);
  }

  /** The service is out (`isDrivenOff`: a player has its car): whoever counts on it hears, and the brain says when it runs again. */
  private fail(duty: Duty, seconds: number, isDrivenOff = false): void {
    duty.done = true;
    duty.missingSince = Infinity;
    duty.downUntil = seconds + TELL_SECONDS;
    this.desk.out(duty.service, duty.x, duty.z, isDrivenOff);
  }

  private putAway(duty: Duty, atOnce = false): void {
    const handle = duty.handle!;
    if (isCrewed(duty.service)) this.desk.crew!.comeIn(handle.index);
    this.fleet.despawn(handle, atOnce);
    this.letGo(duty, handle);
  }

  private letGo(duty: Duty, handle: DrivenCar): void {
    this.driver.hauls[handle.index] = 0;
    duty.handle = null;
    duty.lostAt = Infinity;
  }

  /** The timetable of the round `duty` is on. */
  private table({ service, round }: Duty): ServiceRound {
    if (service === SERVICE.bus) return this.transit.bus;
    const { rounds, sweeps, iceCream } = this.transit;
    return (service === SERVICE.truck ? rounds : service === SERVICE.sweeper ? sweeps : iceCream)[round]!;
  }

  private spot(duty: Duty): number {
    return this.table(duty).spots[duty.stop]!;
  }

  private leavesAt(duty: Duty): number {
    return duty.start + this.table(duty).leaves[duty.stop]!;
  }

  private unseen(handle: DrivenCar, seconds: number): boolean {
    const { sight, sightBase } = this.context;
    const { x, z } = handle.car.group.position;
    return !sight.near(x, z, KERB_KEEP) && sight.unseenFor(sightBase + handle.index - this.fleet.first, seconds) >= sight.hideGrace;
  }
}
