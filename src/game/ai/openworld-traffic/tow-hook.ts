import { detCos, detSin, hypot2 } from "../../kernel/physics-core.js";
import { MAX_CARS } from "../../scenes/fleet.ts";
import { laneOfSpot } from "../../world/openworld/openworld-parking.ts";
import type { DrivenCar, MoverFleet } from "./mover-fleet.ts";
import { DENTED_SPEED } from "./traffic-constants.ts";
import type { TrafficDriver } from "./traffic-driver.ts";
import { STANDING, type TrafficContext } from "./traffic-ports.ts";

/** A cable from a truck's arm to a car, as the engine keeps it. */
export type HookDesk = {
  /** A cable from the arm of car `truck` to car `car`, on its nose or its tail, as long as they stand apart; its slot, -1 for none. */
  tie(truck: number, car: number, byNose: boolean): number;
  /** How far apart (m) the ends of cable `slot` are; -1 once it is gone. */
  span(slot: number): number;
  /** The winch has wound cable `slot` in to `length` m. */
  wind(slot: number, length: number): void;
  /** The arm takes the car on cable `slot` up as far as it hangs near and straight behind the truck. */
  lift(slot: number): void;
  /** For `dt` s the arm of car `truck` keeps car `car`, on its cable by the nose or by the tail, upright and in line behind it. */
  steady(truck: number, car: number, byNose: boolean, dt: number): void;
  cut(slot: number): void;
};

/** The truck stops with the car behind it, so far off (m): near enough for the cable, far enough to stop before it; to one off the street the cable runs out farther, over the grass. */
const HOOK_NEAR = 6.5;
const HOOK_FAR = 30;
const HOOK_FAR_OFF = 60;
/** The space it makes for lies so far (m) past the car. */
const STOP_PAST = 12;
/** Parked, it may stand this much (m) short of the middle of its space. */
const PARKS_SHORT = 1;
/** The hook is let down for so long (s), then the winch winds so fast (m/s) until so much cable (m) is left. */
const HOOK_SECONDS = 2;
const WIND_SPEED = 1.2;
const WOUND_IN = 1.3;
/** The cable's length (m) while the car is not yet behind the truck, and the cosine of how far off its tail one may be to be. */
const ROUND_ON = 5;
/** So slow (m/s) it goes until then, or the car at its side swings its tail round. */
const CRAWL_SPEED = 1.5;
const IN_TOW = 0.8;
/** With so much cable (m) out or less the car's end is up at the arm, which holds it straight. */
const STEADY_FROM = 3;
/** The winch stalls once the cable is this much (m) too short; the car hangs on something when less than this (m) came in for so long (s): the truck itself slides toward it a little. So many tries it is given. */
const STALLS_M = 0.6;
const COMES_M = 1;
const HANGS_SECONDS = 6;
/** On the way the car is caught on something once the winch has given so much more cable (m). */
const CAUGHT_M = 2;
const TRIES = 3;
/** A tow truck gives up a way that takes longer (s). */
export const WAY_SECONDS = 600;

/** What a pass at the hook came to: nothing yet, the car hangs behind the truck, or the cable is gone or will not bring it. */
export const PULL = { waits: 0, holds: 1, slipped: 2 } as const;

/** Whether (x, z) is on a carriageway of `network`, between its curbs' parked cars. */
export function isInLane(network: TrafficContext["network"], x: number, z: number): boolean {
  for (let junction = 0; junction < network.junctionCount; junction++) {
    if (Math.min(Math.abs(x - network.junctionX[junction]!), Math.abs(z - network.junctionZ[junction]!)) < network.parkingOffset - 1) return true;
  }
  return false;
}

/** The hook, cable and winch of a tow truck, and where one has to stand to use them on a car. Whose truck it is, which car it goes for and where it takes it are its owner's to say. */
export class TowHook {
  /** The car it is meant for or has, -1 for none. */
  target = -1;
  /** Per car, where it stands to be fetched (m): its owner's to write. */
  readonly x = new Float64Array(MAX_CARS);
  readonly z = new Float64Array(MAX_CARS);
  private cable = -1;
  private byNose = true;
  private length = 0;
  /** The cable's length when the car last came nearer by `COMES_M`. */
  private lengthThen = 0;
  private tries = 0;
  private hangsFrom = Infinity;
  /** The cable was let go of because the car was caught on something on the way. */
  isCaught = false;
  private readonly leftUntil = new Float64Array(MAX_CARS);
  /** Per car: how often it was left; every other time it is come at from the other side. */
  private readonly leftTimes = new Uint8Array(MAX_CARS);
  private readonly context: TrafficContext;
  private readonly fleet: MoverFleet;
  private readonly driver: TrafficDriver;
  private readonly desk: HookDesk;

  constructor(context: TrafficContext, fleet: MoverFleet, driver: TrafficDriver, desk: HookDesk) {
    this.context = context;
    this.fleet = fleet;
    this.driver = driver;
    this.desk = desk;
  }

  /** A cable is on the car. */
  get isTied(): boolean {
    return this.cable >= 0;
  }

  /** The cable that was on the car is gone. */
  get isSlipped(): boolean {
    return this.desk.span(this.cable) < 0;
  }

  /** It is meant for car `id` now (-1: none), and has not tried yet. */
  aim(id: number): void {
    this.target = id;
    this.tries = 0;
  }

  /** Every sim step of `dt` s with truck `truck`; `isTowing`: it is on its way with the car. */
  step(truck: number, dt: number, isTowing: boolean): void {
    if (this.cable < 0) return;
    const span = this.desk.span(this.cable);
    if (span < 0) return;
    if (isTowing && span > this.length + CAUGHT_M) {
      this.isCaught = true;
      this.desk.cut(this.cable);
      return;
    }
    this.wind(truck, dt, isTowing);
    this.desk.lift(this.cable);
    if (this.length < STEADY_FROM) this.desk.steady(truck, this.target, this.byNose, dt);
  }

  /** The truck `handle` has stood before the car since `since`, and it is `seconds` now: the hook goes down, on, and the winch winds the car in (`PULL`). */
  pull(handle: DrivenCar, seconds: number, since: number): number {
    if (this.cable >= 0) {
      const span = this.desk.span(this.cable);
      if (span < 0) return PULL.slipped;
      if (this.length <= this.leastLength(handle.index) && span < this.length + 1) return PULL.holds;
      if (this.length < this.lengthThen && this.length <= Math.max(this.lengthThen - COMES_M, this.leastLength(handle.index))) {
        this.hangsFrom = seconds;
        this.lengthThen = this.length;
      } else if (seconds - this.hangsFrom > HANGS_SECONDS) return PULL.slipped;
      return PULL.waits;
    }
    const { velocity } = handle.car;
    if (hypot2(velocity.x, velocity.z) > 0.3 || seconds - since < HOOK_SECONDS) return PULL.waits;
    const { x, z } = handle.car.group.position;
    const car = this.context.ports.cars()[this.target]!;
    this.byNose = (x - car.group.position.x) * detSin(car.yaw) + (z - car.group.position.z) * detCos(car.yaw) > 0;
    this.fleet.hookUp(this.target);
    this.cable = this.desk.tie(handle.index, this.target, this.byNose);
    if (this.cable < 0) return PULL.slipped;
    this.isCaught = false;
    this.length = this.desk.span(this.cable);
    this.lengthThen = this.length;
    this.hangsFrom = seconds;
    return PULL.waits;
  }

  /** Truck `truck` drives off with the car behind it, at a crawl at first. */
  haul(truck: number): void {
    this.driver.hauls[truck] = CRAWL_SPEED;
    this.driver.load[truck] = this.target;
  }

  /** The cable comes off the car, if there is one, and truck `truck` (-1: none) hauls nothing. */
  unhook(truck: number): void {
    if (this.cable >= 0) this.desk.cut(this.cable);
    this.cable = -1;
    if (truck < 0) return;
    this.driver.hauls[truck] = 0;
    this.driver.load[truck] = -1;
  }

  /** A try has failed: the cable is off; whether that was the last one. */
  hasFailed(truck: number): boolean {
    this.unhook(truck);
    return ++this.tries >= TRIES;
  }

  /** The car stays where it is until `until`; `isInVain`: it could not be fetched, so it is come at from the other side the next time. */
  leave(until: number, isInVain: boolean): void {
    this.leftUntil[this.target] = until;
    if (isInVain) this.leftTimes[this.target]!++;
  }

  /** Whether car `id` is left alone at `seconds` still. */
  isLeft(id: number, seconds: number): boolean {
    return seconds < this.leftUntil[id]!;
  }

  /** Car `id` was fetched: its failed tries are forgotten. */
  forget(id: number): void {
    this.leftTimes[id] = 0;
  }

  /** Whether (x, z) is no farther from the car than the cable reaches. */
  isInReach(x: number, z: number): boolean {
    const { position } = this.context.ports.cars()[this.target]!.group;
    return hypot2(position.x - x, position.z - z) <= HOOK_FAR;
  }

  /** The space in which the truck stands with car `id`, the one it is after, behind it, nearest: a free one, or it would stop behind whoever stands there; with none free any. */
  spotPast(id: number): number {
    const free = this.spotOnASide(id, true);
    return free < 0 ? this.spotOnASide(id, false) : free;
  }

  /** The nearest such space, on every other try the nearest on the other side of the street, if there is one. */
  private spotOnASide(id: number, onlyFree: boolean): number {
    const nearest = this.spotBeside(id, Infinity, onlyFree);
    const other = nearest < 0 || this.leftTimes[id]! % 2 === 0 ? -1 : this.spotBeside(id, this.context.spots.yaw[nearest]!, onlyFree);
    return other < 0 ? nearest : other;
  }

  /** The nearest such space whose side of the street does not face `notYaw`, -1 for none. */
  private spotBeside(id: number, notYaw: number, onlyFree: boolean): number {
    const { spots } = this.context;
    let best = -1;
    let least = Infinity;
    for (let spot = 0; spot < spots.count; spot++) {
      const dx = spots.x[spot]! - this.x[id]!;
      const dz = spots.z[spot]! - this.z[id]!;
      const sin = detSin(spots.yaw[spot]!);
      const cos = detCos(spots.yaw[spot]!);
      const cost = Math.abs(dx * sin + dz * cos - STOP_PAST) + 2 * Math.abs(dx * cos - dz * sin);
      if (cost >= least || (onlyFree && !this.isFree(spot)) || spots.yaw[spot] === notYaw || laneOfSpot(spots, spot) < 0 || !this.isPastFrom(spot, 0) || !this.isPastFrom(spot, PARKS_SHORT)) continue;
      least = cost;
      best = spot;
    }
    return best;
  }

  private isFree(spot: number): boolean {
    const { spots, standing, taken } = this.context;
    return spots.stays[spot] === 0 && taken[spot] === 0 && standing[spot] === STANDING.none;
  }

  /** `isPast` for the truck parked `short` m short of the middle of space `spot`. */
  private isPastFrom(spot: number, short: number): boolean {
    const { x, z, yaw } = this.context.spots;
    return this.isPast(x[spot]! - short * detSin(yaw[spot]!), z[spot]! - short * detCos(yaw[spot]!), yaw[spot]!, true);
  }

  /** Whether the car it is after is behind the truck at (x, z) facing `yaw`, within the cable's reach; beside it will do for one off the street, or where the truck has parked (`arrived`). */
  isPast(x: number, z: number, yaw: number, arrived: boolean): boolean {
    const dx = this.x[this.target]! - x;
    const dz = this.z[this.target]! - z;
    const away = hypot2(dx, dz);
    const isOff = !isInLane(this.context.network, this.x[this.target]!, this.z[this.target]!);
    const isBeside = arrived || isOff;
    return away > HOOK_NEAR && away < (isOff && arrived ? HOOK_FAR_OFF : HOOK_FAR) && -(dx * detSin(yaw) + dz * detCos(yaw)) > (isBeside ? -0.2 : 0.75) * away;
  }

  private wind(truck: number, dt: number, isTowing: boolean): void {
    const least = this.leastLength(truck);
    if (isTowing) this.driver.hauls[truck] = this.length <= WOUND_IN ? DENTED_SPEED : CRAWL_SPEED;
    if (this.length <= least || this.desk.span(this.cable) - this.length > STALLS_M) return;
    this.length = Math.max(least, this.length - WIND_SPEED * dt);
    this.desk.wind(this.cable, this.length);
  }

  /** How far (m) in the cable comes now: all the way once the car is behind the truck. One pulled in from the side would be drawn against the truck's flank: it follows on a long cable until the truck has pulled it round. */
  private leastLength(index: number): number {
    const cars = this.context.ports.cars();
    const truck = cars[index]!;
    const { x, z } = cars[this.target]!.group.position;
    const dx = x - truck.group.position.x;
    const dz = z - truck.group.position.z;
    return -(dx * detSin(truck.yaw) + dz * detCos(truck.yaw)) > IN_TOW * hypot2(dx, dz) ? WOUND_IN : ROUND_ON;
  }
}
