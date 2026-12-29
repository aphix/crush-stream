import { hypot2 } from "../../kernel/physics-core.js";
import { BETWEEN_ROUNDS_SECONDS, busRuns, readTruck, TruckClock, type CityTransit, type ServiceCity } from "../civilians/city-transit.ts";
import { DECISION_HZ } from "../civilians/civilian-constants.ts";
import { SERVICE } from "../civilians/litter-table.ts";
import { serviceKerbs } from "../../world/openworld/openworld-transit.ts";
import { KERB_KEEP, SERVICE_COLOURS } from "./traffic-constants.ts";
import { isWreck, type DrivenCar, type MoverFleet } from "./mover-fleet.ts";
import { spotBlocked, spotUnseen, type TrafficContext } from "./traffic-ports.ts";

/** What the traffic asks and tells of the city's services: when they run, which car is one now, and that one came to grief at (x, z). */
export type ServiceDesk = {
  readonly city: ServiceCity;
  readonly car: (service: number, carIndex: number) => void;
  readonly out: (service: number, x: number, z: number) => void;
};

/** A service's car is brought out this long (s) before it is due, so it can appear where nobody looks. */
const LEAD_SECONDS = 45;
/** A car this late (s) at a stop is set down there if nobody sees either; one this late is given up. */
const CATCH_UP_SECONDS = 6;
const GIVE_UP_SECONDS = 60;
/** A stop is worth making for from this long (s) before the car is to leave it. */
const RESUME_SECONDS = 40;
/** The crowd clock was moved by hand when it jumps this far (s) in a step. */
const SKIP_SECONDS = 5;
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
  /** The crowd second its car was first looked for in vain (Infinity: it is out, or not due). */
  missingSince = Infinity;
  /** Where its car was last seen on the road (m): a car towed or taken is elsewhere by the time it is missed. */
  x = 0;
  z = 0;

  constructor(service: number) {
    this.service = service;
  }
}

/** The bus and the rubbish truck as cars: leased from the pool for good, each goes from stop to stop by its timetable (`CityTransit`), driven as all traffic is. A wreck, a car taken by a player and one hopelessly late put the service out. */
export class CityServices {
  private readonly context: TrafficContext;
  private readonly fleet: MoverFleet;
  private readonly desk: ServiceDesk;
  private readonly transit: CityTransit;
  private readonly duties = [new Duty(SERVICE.bus), new Duty(SERVICE.truck)];
  private readonly truck = new TruckClock();
  /** The stops' spaces and the ones kept clear ahead of them, which nobody else's car may stand in. */
  private readonly held: Int32Array;
  private last = -Infinity;

  constructor(context: TrafficContext, fleet: MoverFleet, desk: ServiceDesk, transit: CityTransit) {
    this.context = context;
    this.fleet = fleet;
    this.desk = desk;
    this.transit = transit;
    this.held = Int32Array.from([...transit.bus.spots, ...transit.rounds.flatMap(({ spots }) => spots), ...serviceKerbs().ahead]);
  }

  /** One sim step at crowd second `seconds`, before the kerb looks for spaces. `yields`: the garage's truck needs the one car there is (a phone's), and both services are out until it has it. */
  step(seconds: number, yields = false): void {
    const { taken } = this.context;
    for (let index = 0; index < this.held.length; index++) taken[this.held[index]!] = 1;
    // At the start, and when the clock was moved by hand, each car stands where it is to be, seen or not.
    const fresh = Math.abs(seconds - this.last) > SKIP_SECONDS;
    this.last = seconds;
    for (let service = 0; service < this.duties.length; service++) {
      const duty = this.duties[service]!;
      if (fresh && duty.handle !== null) this.putAway(duty, true);
      if (yields && duty.handle !== null && !duty.done) this.fail(duty, seconds);
      this.tend(duty, seconds, fresh);
    }
  }

  /** Whether car `id` is out as a service's: its driver stays at the wheel while it stands at a stop. */
  hasDriver(id: number): boolean {
    for (let service = 0; service < this.duties.length; service++) {
      const { handle } = this.duties[service]!;
      if (handle !== null && handle.index === id && !handle.lost) return true;
    }
    return false;
  }

  private tend(duty: Duty, seconds: number, fresh: boolean): void {
    const { handle } = duty;
    if (handle !== null && !handle.lost) {
      duty.x = handle.car.group.position.x;
      duty.z = handle.car.group.position.z;
    }
    if (handle !== null && (handle.lost || isWreck(handle.car))) {
      if (!duty.done) this.fail(duty, seconds);
      if (handle.lost) duty.handle = null;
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
      if (seconds - duty.missingSince > GIVE_UP_SECONDS) this.fail(duty, seconds);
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
      this.putAway(duty);
      this.standUp(duty);
    }
  }

  private isDue(duty: Duty, seconds: number): boolean {
    const { city } = this.desk;
    if (duty.service === SERVICE.bus) return busRuns(city, this.transit, seconds) || busRuns(city, this.transit, seconds + LEAD_SECONDS);
    if ((seconds + LEAD_SECONDS) * DECISION_HZ < city.litter.ints[SERVICE.truck]!) return false;
    return this.truckRound(duty, seconds) >= 0;
  }

  /** The crowd second `this.truck` is read at: `seconds` while the truck is on a round, else ahead of it, in the round it is to begin (a truck out between two of a day's rounds goes on to the next); -1 when none is to come. */
  private truckRound(duty: Duty, seconds: number): number {
    const { city } = this.desk;
    if (readTruck(this.transit, city.startHour, city.startWeekday, seconds, this.truck)) return seconds;
    const ahead = seconds + (duty.handle === null || duty.done ? LEAD_SECONDS : BETWEEN_ROUNDS_SECONDS);
    return readTruck(this.transit, city.startHour, city.startWeekday, ahead, this.truck) ? ahead : -1;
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
    const { bus, rounds } = this.transit;
    if (duty.service === SERVICE.bus) {
      duty.stop = (duty.stop + 1) % bus.spots.length;
      if (duty.stop === 0) duty.start += bus.seconds;
      return true;
    }
    if (duty.stop + 1 >= rounds[duty.round]!.spots.length) return false;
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
    this.aim(duty, seconds);
    do {
      const spot = this.spot(duty);
      if (fresh ? !spotBlocked(this.context, spot) : spotUnseen(this.context, spot)) {
        this.standUp(duty);
        return;
      }
    } while (this.advance(duty) && this.leavesAt(duty) < seconds + this.transit.bus.seconds);
  }

  private standUp(duty: Duty): void {
    duty.handle = this.fleet.stand(this.spot(duty), SERVICE_COLOURS[duty.service]!);
    duty.done = false;
    if (duty.handle !== null) this.desk.car(duty.service, duty.handle.index);
  }

  /** Off duty: put away at once where nobody sees it, else it drives to the stop farthest off, again from there while it is still in sight. */
  private retire(duty: Duty, handle: DrivenCar, seconds: number): void {
    if (this.unseen(handle, seconds)) {
      this.putAway(duty);
      return;
    }
    if (duty.done && !handle.arrived) return;
    const { spots } = this.context;
    let far = this.held[0]!;
    for (let index = 1; index < this.held.length; index++) {
      const spot = this.held[index]!;
      if (hypot2(spots.x[spot]! - duty.x, spots.z[spot]! - duty.z) > hypot2(spots.x[far]! - duty.x, spots.z[far]! - duty.z)) far = spot;
    }
    this.fleet.redirect(handle, far);
  }

  /** The service is out: whoever counts on it hears, and the brain says when it runs again. */
  private fail(duty: Duty, seconds: number): void {
    duty.done = true;
    duty.missingSince = Infinity;
    duty.downUntil = seconds + TELL_SECONDS;
    this.desk.out(duty.service, duty.x, duty.z);
  }

  private putAway(duty: Duty, atOnce = false): void {
    this.fleet.despawn(duty.handle!, atOnce);
    duty.handle = null;
  }

  private spot({ service, round, stop }: Duty): number {
    return (service === SERVICE.bus ? this.transit.bus : this.transit.rounds[round]!).spots[stop]!;
  }

  private leavesAt({ service, round, start, stop }: Duty): number {
    return start + (service === SERVICE.bus ? this.transit.bus : this.transit.rounds[round]!).leaves[stop]!;
  }

  private unseen(handle: DrivenCar, seconds: number): boolean {
    const { sight, sightBase } = this.context;
    const { x, z } = handle.car.group.position;
    return !sight.near(x, z, KERB_KEEP) && sight.unseenFor(sightBase + handle.index - this.fleet.first, seconds) >= sight.hideGrace;
  }
}
