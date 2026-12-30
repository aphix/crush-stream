import { detCos, detSin, hypot2 } from "../../kernel/physics-core.js";
import { wrapPi } from "../../kernel/scalar.ts";
import { MAX_CARS } from "../../scenes/fleet.ts";
import type { DriveInput } from "../../vehicle/car-drive.ts";
import { GARAGE_DOOR, isOnDriveway } from "../../world/openworld/garage-bay.ts";
import { laneOfSpot } from "../../world/openworld/openworld-parking.ts";
import type { AiCar } from "../derby-ai.ts";
import { BAY_DEEP } from "./garage-door.ts";
import type { KerbCars } from "./kerb-cars.ts";
import { isWreck, type DrivenCar, type MoverFleet } from "./mover-fleet.ts";
import { BOOKKEEPING_SECONDS, DENTED_SPEED, TOW_TRUCK_COLOUR } from "./traffic-constants.ts";
import type { TrafficDriver } from "./traffic-driver.ts";
import { STANDING, type TrafficContext } from "./traffic-ports.ts";

/** What the tow truck needs of the engine: the garage's door, and a cable from its arm to a car. */
export type TowDesk = {
  /** How far the roller door is up, 0 to 1. */
  door(): number;
  /** A cable from the arm of car `truck` to car `car`, on its nose or its tail, as long as they stand apart; its slot, -1 for none. */
  tie(truck: number, car: number, byNose: boolean): number;
  /** How far apart (m) the ends of cable `slot` are; -1 once it is gone. */
  span(slot: number): number;
  /** The winch has wound cable `slot` in to `length` m. */
  wind(slot: number, length: number): void;
  /** For `dt` s the arm of car `truck` keeps car `car`, on its cable by the nose or by the tail, upright and in line behind it. */
  steady(truck: number, car: number, byNose: boolean, dt: number): void;
  cut(slot: number): void;
  /** Somebody of the police or the ambulance with nobody to see to has the car that stands at (x, z) in plain sight, and sends for the truck. */
  isReported(x: number, z: number): boolean;
  /** Who of the city can take the truck out now, -1 for nobody: it stays in, and what is due waits. */
  driver(): number;
  /** Resident `driver` takes the truck, car `index`, out. */
  takeOut(index: number, driver: number): void;
  /** The truck, car `index`, is back in the bay: whoever drove it has the rest of her day. */
  comeIn(index: number): void;
  /** No car is the truck now. */
  gone(): void;
};

/** A car that stands where it does not belong and that nobody has reported is fetched after two game hours; after one where it is in the way of traffic (s). */
const FETCH_AFTER = 120;
const FETCH_FROM_LANE_AFTER = 60;
/** One that has moved this far (m) has not stood. */
const SAME_PLACE_M = 3;
/** A car on a space (m off its middle at most) is parked, whoever left it there. */
const ON_SPACE_M = 1.2;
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
/** The winch stalls once the cable is this much (m) too short; the car hangs on something when it has for so long (s); after so many tries it is left for so long (s). */
const STALLS_M = 0.6;
const HANGS_SECONDS = 6;
const TRIES = 3;
const LEFT_FOR = 240;
/** With a car on the hook it gets nowhere, no light being this long (s): it lets the car go. */
const NOWHERE_SECONDS = 75;
/** A way that takes longer than this (s) is given up; the few metres into the bay after this long, for another go. */
const WAY_SECONDS = 600;
const IN_SECONDS = 90;
/** Its own driving off the streets: speed (m/s), the bend's radius out and in, how far it looks along its path, and how near another car or somebody may be before it (m). */
const BAY_SPEED = 3;
const BEND = 6.5;
const BEND_IN = 9;
/** What it tows cuts the corner: it swings so far (m) out before the bend in, and goes in so far (m) past the door's middle, or the car catches on the door's near side. */
const SWING_OUT = 1.6;
const PAST_MIDDLE = 0.4;
const AIM_AHEAD = 3;
const KEEPS_OFF = 7;
const HALF_WAY_WIDE = 1.3;
const HALF_CAR = 0.9;
/** Where up the lane before the door (m) it takes over from the traffic's driver, and where it waits for the door. */
const TAKES_OVER = 28;
const WAITS_AT = 9;
/** So near (m) the middle of the bay, in it or on the sidewalk at the glass, a player sees what is done to the car there; so near somebody indoors, that she is gone. */
export const BAY_ROOM = 14;
const POINTS = 24;

const TOW = { home: 0, leaves: 1, coming: 2, hooks: 3, homing: 4, enters: 5, resets: 6 } as const;

/**
 * The garage's tow truck: fetches the cars that stand where they do not belong, the ones in the way of traffic first, then the reported ones, then the oldest. It drives as all traffic does to a place ahead of the car, winds it in on a
 * cable from its arm, tows it into the garage, and behind the shut door the car is whole again and back in the pool. While there is nothing to fetch it is in the store.
 */
export class TowTruck {
  phase: number = TOW.home;
  /** The car it fetches, -1 for none. */
  target = -1;
  /** It has turned back on its way to that one: no way led round what shut the street, often that very car. */
  private hasTurnedBack = false;
  private handle: DrivenCar | null = null;
  private cable = -1;
  private byNose = true;
  private length = 0;
  /** The cable's length a pass ago. */
  private lengthThen = 0;
  private tries = 0;
  private since = 0;
  private hangsFrom = Infinity;
  /** Where it was when it last got on, and when. */
  private wasX = 0;
  private wasZ = 0;
  private wasAt = 0;
  private seconds = 0;
  private sinceStep = 0;
  /** Per car: since when it has stood where it does not belong (Infinity: it does not), and where. */
  private readonly from = new Float64Array(MAX_CARS).fill(Infinity);
  private readonly x = new Float64Array(MAX_CARS);
  private readonly z = new Float64Array(MAX_CARS);
  /** Per car: 1 once it is reported where it stands. */
  private readonly reported = new Uint8Array(MAX_CARS);
  private readonly leftUntil = new Float64Array(MAX_CARS);
  /** Per car: how often it was left; every other time it is come at from the other side. */
  private readonly leftTimes = new Uint8Array(MAX_CARS);
  /** Its path off the streets, and the point of it it makes for. */
  private readonly pathX = new Float64Array(POINTS);
  private readonly pathZ = new Float64Array(POINTS);
  private points = 0;
  private at = 0;
  private readonly out: DriveInput = { throttle: 0, steer: 0, brake: 1, ebrake: false, boost: false };
  private readonly driveway: readonly number[];
  private readonly laneZ: number;
  private readonly approach: number;
  private readonly context: TrafficContext;
  private readonly fleet: MoverFleet;
  private readonly kerb: KerbCars;
  private readonly driver: TrafficDriver;
  private readonly desk: TowDesk;
  private readonly steers = (self: AiCar, others: readonly AiCar[]): DriveInput => this.steer(self, others);

  constructor(context: TrafficContext, fleet: MoverFleet, kerb: KerbCars, driver: TrafficDriver, desk: TowDesk) {
    this.context = context;
    this.fleet = fleet;
    this.kerb = kerb;
    this.driver = driver;
    this.desk = desk;
    const { spots, network } = context;
    const before = Array.from({ length: spots.count }, (_, spot) => spot).filter((spot) => spots.yaw[spot]! > 0 && spots.z[spot]! < GARAGE_DOOR.z && spots.z[spot]! > GARAGE_DOOR.z - 8);
    this.driveway = before.filter((spot) => isOnDriveway(spots.x[spot]!, spots.z[spot]!, 3));
    this.laneZ = spots.z[this.driveway[0]!]! - (network.parkingOffset - network.laneOffset);
    this.approach = before.filter((spot) => spots.x[spot]! < GARAGE_DOOR.x - BEND - WAITS_AT / 2).at(-1)!;
  }

  /** A car is due and there is none for the truck. */
  isWaiting = false;

  /** The engine's index of the truck, -1 while it is in the store. */
  get carIndex(): number {
    return this.handle === null || this.handle.lost ? -1 : this.handle.index;
  }

  step(seconds: number, dt: number): void {
    this.seconds = seconds;
    for (let index = 0; index < this.driveway.length; index++) this.context.taken[this.driveway[index]!] = 1;
    if (this.cable >= 0) this.wind(dt);
    if (this.cable >= 0 && this.length < STEADY_FROM) this.desk.steady(this.carIndex, this.target, this.byNose, dt);
    this.sinceStep += dt;
    if (this.sinceStep < BOOKKEEPING_SECONDS) return;
    this.sinceStep = 0;
    this.watch();
    const { handle } = this;
    if (handle !== null && (handle.lost || isWreck(handle.car))) return this.breakDown();
    if (this.phase === TOW.home) return this.setOut();
    if (this.target >= 0 && !this.isStill(this.target)) this.letGo(0);
    this.work(handle!);
  }

  /** How long (s) car `id` has stood where it does not belong; 0 when it does not. */
  strayedFor(id: number): number {
    return Math.max(0, this.seconds - this.from[id]!);
  }

  private work(handle: DrivenCar): void {
    const { x, z } = handle.car.group.position;
    if (this.phase === TOW.leaves) {
      if (x > GARAGE_DOOR.x + BEND + 1) this.comeFor(this.next());
      else if (this.points === 0 && this.desk.door() === 1) this.layOut();
    } else if (this.phase === TOW.coming) {
      const isTurning = this.driver.back.isBusy(handle.index);
      if (isTurning) this.hasTurnedBack = true;
      // Not as it goes by on the other side: from there it is a long way round at a tow's pace. But one that has turned back before a car it cannot get round has it behind it now.
      const isItsWay = handle.arrived || this.hasTurnedBack || detCos(handle.car.yaw - this.context.spots.yaw[this.fleet.spotOf(handle.index)]!) > 0.7;
      if (isItsWay && !isTurning && this.isPast(x, z, handle.car.yaw, handle.arrived)) this.begin(TOW.hooks, true);
      else if (handle.arrived || this.seconds - this.since > WAY_SECONDS) this.letGo(LEFT_FOR);
    } else if (this.phase === TOW.hooks) this.hook(handle);
    else if (this.phase === TOW.homing) this.goHome(handle);
    else if (this.phase === TOW.enters) {
      if (this.points === 0 && this.desk.door() === 1) this.layIn(x);
      if (z > GARAGE_DOOR.z + BAY_DEEP - 1 && this.desk.door() === 0) this.begin(TOW.resets, true);
      else if (z < GARAGE_DOOR.z - 3 && this.seconds - this.since > IN_SECONDS) this.begin(TOW.homing, false);
    } else if (!this.isWatched()) this.reset(handle);
  }

  /** Whether a player is in the garage or at its front, whose other bay is glass. */
  private isWatched(): boolean {
    return this.context.sight.near(GARAGE_DOOR.x, GARAGE_DOOR.z + BAY_DEEP / 2, BAY_ROOM);
  }

  private begin(phase: number, byItself: boolean): void {
    this.phase = phase;
    this.since = this.seconds;
    this.points = 0;
    this.at = 0;
    this.handle!.driver = byItself ? this.steers : null;
  }

  /** Every car's time where it does not belong, a pass. */
  private watch(): void {
    const cars = this.context.ports.cars();
    for (let id = 0; id < cars.length; id++) {
      const { x, z } = cars[id]!.group.position;
      if (!this.isStray(id)) {
        this.from[id] = Infinity;
        this.reported[id] = 0;
        continue;
      }
      if (this.from[id] === Infinity || hypot2(x - this.x[id]!, z - this.z[id]!) > SAME_PLACE_M) {
        this.from[id] = this.seconds;
        this.x[id] = x;
        this.z[id] = z;
      }
      // Not the one the truck is after, on its hook maybe, nor a sound one the traffic has a driver for: he drives on, or back to a space, by himself.
      if (id !== this.target && this.reported[id] === 0 && (isWreck(cars[id]!) || this.fleet.spotOf(id) < 0) && this.desk.isReported(x, z)) this.reported[id] = 1;
    }
  }

  private isStray(id: number): boolean {
    const { ports, humans, spots } = this.context;
    const car = ports.cars()[id]!;
    if (car.stored || id === this.carIndex || ports.seated(id) || ports.ridden(id) || (ports.roped(id) && id !== this.target)) return false;
    if (humans[id] !== 1) return this.fleet.isAstray(id) || this.kerb.isAstray(id) || (this.fleet.spotOf(id) >= 0 && isWreck(car));
    if (ports.kept(id)) return false;
    if (isWreck(car)) return true;
    const { x, z } = car.group.position;
    for (let spot = 0; spot < spots.count; spot++) if (hypot2(spots.x[spot]! - x, spots.z[spot]! - z) < ON_SPACE_M) return false;
    return true;
  }

  /** Whether the car it is after is still one to fetch: on its own cable it is, wherever that has it. */
  private isStill(id: number): boolean {
    const { ports } = this.context;
    return !ports.cars()[id]!.stored && !ports.seated(id) && !ports.ridden(id) && (this.cable >= 0 || this.from[id]! < Infinity);
  }

  /** Whether (x, z) is on a carriageway, between its curbs' parked cars. */
  private isInLane(x: number, z: number): boolean {
    const { network } = this.context;
    for (let junction = 0; junction < network.junctionCount; junction++) {
      if (Math.min(Math.abs(x - network.junctionX[junction]!), Math.abs(z - network.junctionZ[junction]!)) < network.parkingOffset - 1) return true;
    }
    return false;
  }

  /** The car to fetch next: one in the way of traffic before any other, then a reported one, then the one that has stood longest; -1 for none that is due. */
  private next(): number {
    let best = -1;
    let bestRank = -1;
    for (let id = 0; id < this.context.ports.cars().length; id++) {
      const stood = this.seconds - this.from[id]!;
      const isReported = this.reported[id] === 1;
      if (!(stood > (isReported ? -1 : FETCH_FROM_LANE_AFTER)) || this.seconds < this.leftUntil[id]!) continue;
      const inLane = this.isInLane(this.x[id]!, this.z[id]!);
      if (!inLane && !isReported && stood <= FETCH_AFTER) continue;
      const rank = (inLane ? 2 : 0) + (isReported ? 1 : 0);
      if (rank < bestRank || (rank === bestRank && this.from[id]! >= this.from[best]!)) continue;
      best = id;
      bestRank = rank;
    }
    return best;
  }

  /** The truck stands in the bay, its nose to the door, once there is something to fetch and nobody is in there to see it come from nowhere. */
  private setOut(): void {
    this.isWaiting = false;
    if (this.next() < 0 || this.desk.door() > 0 || this.isWatched()) return;
    const driver = this.desk.driver();
    if (driver < 0) return;
    const handle = this.fleet.stand(this.driveway[0]!, TOW_TRUCK_COLOUR);
    this.isWaiting = handle === null;
    if (handle === null) return;
    this.handle = handle;
    handle.tows = true;
    this.desk.takeOut(handle.index, driver);
    this.leave(handle);
  }

  private leave(handle: DrivenCar): void {
    this.begin(TOW.leaves, true);
    // Its trip is planned from the space it was leased in: from in the bay there is no way.
    this.fleet.redirect(handle, this.approach);
    this.context.ports.place(handle.index, GARAGE_DOOR.x, GARAGE_DOOR.z + BAY_DEEP / 2 + 1, Math.PI, TOW_TRUCK_COLOUR);
  }

  /** On its way to car `id`, -1: home. */
  private comeFor(id: number): void {
    this.target = id;
    this.handle!.fetches = id;
    this.tries = 0;
    this.begin(id < 0 ? TOW.homing : TOW.coming, false);
    if (id < 0) {
      this.fleet.redirect(this.handle!, this.approach);
      return;
    }
    const { car, arrived } = this.handle!;
    this.hasTurnedBack = false;
    if (!this.isPast(car.group.position.x, car.group.position.z, car.yaw, arrived) && !this.fleet.redirect(this.handle!, this.spotPast(id))) this.letGo(LEFT_FOR);
  }

  /** The space in which the truck stands with car `id`, the one it is after, behind it, nearest: a free one, or it would stop behind whoever stands there; with none free any. */
  private spotPast(id: number): number {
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
  private isPast(x: number, z: number, yaw: number, arrived: boolean): boolean {
    const dx = this.x[this.target]! - x;
    const dz = this.z[this.target]! - z;
    const away = hypot2(dx, dz);
    const isOff = !this.isInLane(this.x[this.target]!, this.z[this.target]!);
    const isBeside = arrived || isOff;
    return away > HOOK_NEAR && away < (isOff && arrived ? HOOK_FAR_OFF : HOOK_FAR) && -(dx * detSin(yaw) + dz * detCos(yaw)) > (isBeside ? -0.2 : 0.75) * away;
  }

  private hook(handle: DrivenCar): void {
    if (this.cable >= 0) {
      const span = this.desk.span(this.cable);
      if (span < 0) return this.tryAgain();
      if (this.length <= this.leastLength() && span < this.length + 1) return this.tow(handle);
      if (this.length < this.lengthThen) this.hangsFrom = this.seconds;
      else if (this.seconds - this.hangsFrom > HANGS_SECONDS) this.tryAgain();
      this.lengthThen = this.length;
      return;
    }
    const { velocity } = handle.car;
    if (hypot2(velocity.x, velocity.z) > 0.3 || this.seconds - this.since < HOOK_SECONDS) return;
    const { x, z } = handle.car.group.position;
    const car = this.context.ports.cars()[this.target]!;
    this.byNose = (x - car.group.position.x) * detSin(car.yaw) + (z - car.group.position.z) * detCos(car.yaw) > 0;
    this.fleet.hookUp(this.target);
    this.cable = this.desk.tie(handle.index, this.target, this.byNose);
    if (this.cable < 0) return this.tryAgain();
    this.length = this.desk.span(this.cable);
    this.lengthThen = this.length;
    this.hangsFrom = this.seconds;
  }

  private wind(dt: number): void {
    const least = this.leastLength();
    if (this.phase === TOW.homing) this.driver.hauls[this.carIndex] = this.length <= WOUND_IN ? DENTED_SPEED : CRAWL_SPEED;
    if (this.length <= least || this.desk.span(this.cable) - this.length > STALLS_M) return;
    this.length = Math.max(least, this.length - WIND_SPEED * dt);
    this.desk.wind(this.cable, this.length);
  }

  /** How far (m) in the cable comes now: all the way once the car is behind the truck. One pulled in from the side would be drawn against the truck's flank: it follows on a long cable until the truck has pulled it round. */
  private leastLength(): number {
    const cars = this.context.ports.cars();
    const truck = cars[this.carIndex]!;
    const { x, z } = cars[this.target]!.group.position;
    const dx = x - truck.group.position.x;
    const dz = z - truck.group.position.z;
    return -(dx * detSin(truck.yaw) + dz * detCos(truck.yaw)) > IN_TOW * hypot2(dx, dz) ? WOUND_IN : ROUND_ON;
  }

  private tryAgain(): void {
    this.unhook();
    this.since = this.seconds;
    if (++this.tries >= TRIES) this.letGo(LEFT_FOR);
  }

  private tow(handle: DrivenCar): void {
    this.driver.hauls[handle.index] = CRAWL_SPEED;
    this.driver.load[handle.index] = this.target;
    this.begin(TOW.homing, false);
    this.fleet.redirect(handle, this.approach);
  }

  private goHome(handle: DrivenCar): void {
    if (this.target >= 0 && this.desk.span(this.cable) < 0) {
      this.unhook();
      this.begin(TOW.hooks, true);
      const { x, z } = this.context.ports.cars()[this.target]!.group.position;
      if (++this.tries >= TRIES || hypot2(x - handle.car.group.position.x, z - handle.car.group.position.z) > HOOK_FAR) this.letGo(LEFT_FOR);
      return;
    }
    const { x, z } = handle.car.group.position;
    if (hypot2(x - this.wasX, z - this.wasZ) > SAME_PLACE_M) {
      this.wasX = x;
      this.wasZ = z;
      this.wasAt = this.seconds;
    } else if (this.target >= 0 && this.seconds - Math.max(this.wasAt, this.since) > NOWHERE_SECONDS) return this.letGo(LEFT_FOR);
    const before = GARAGE_DOOR.x - x;
    if (before < TAKES_OVER && before > BEND && Math.abs(z - this.laneZ) < 1.5 && detSin(handle.car.yaw) > 0.9) this.begin(TOW.enters, true);
    else if (handle.arrived) this.fleet.redirect(handle, this.driveway[0]!);
    else if (this.target >= 0 && this.seconds - this.since > WAY_SECONDS) this.letGo(LEFT_FOR);
    // Nothing on the hook: whatever has come due since is fetched on the way.
    else if (this.target < 0 && this.next() >= 0) this.comeFor(this.next());
  }

  /** The car behind the shut door is whole again and back in the pool; the truck goes out for the next with another driver, or to the store. */
  private reset(handle: DrivenCar): void {
    const fetched = this.target;
    this.unhook();
    this.target = -1;
    if (fetched >= 0) {
      this.context.humans[fetched] = 0;
      this.from[fetched] = Infinity;
      this.reported[fetched] = 0;
      this.leftTimes[fetched] = 0;
      this.fleet.bringBack(fetched);
      this.kerb.bringBack(fetched);
    }
    this.desk.comeIn(handle.index);
    const driver = this.next() >= 0 ? this.desk.driver() : -1;
    if (driver >= 0) {
      this.desk.takeOut(handle.index, driver);
      return this.leave(handle);
    }
    this.fleet.despawn(handle, true);
    this.goneIn();
  }

  /** The car stays where it is, for `seconds` at least, and the truck turns to the next. */
  private letGo(seconds: number): void {
    this.leftUntil[this.target] = this.seconds + seconds;
    if (seconds > 0) this.leftTimes[this.target]!++;
    this.unhook();
    if (this.phase === TOW.enters || this.phase === TOW.resets) this.target = -1;
    else this.comeFor(this.next());
  }

  private unhook(): void {
    if (this.cable >= 0) this.desk.cut(this.cable);
    this.cable = -1;
    if (this.handle === null) return;
    this.driver.hauls[this.handle.index] = 0;
    this.driver.load[this.handle.index] = -1;
  }

  /** The truck itself is a wreck, or a player has it: it is a car like any other now. */
  private breakDown(): void {
    this.unhook();
    const { handle } = this;
    if (!handle!.lost) this.fleet.hookUp(handle!.index);
    this.goneIn();
  }

  private goneIn(): void {
    this.handle = null;
    this.target = -1;
    this.phase = TOW.home;
    this.desk.gone();
  }

  private point(x: number, z: number): void {
    this.pathX[this.points] = x;
    this.pathZ[this.points++] = z;
  }

  private layIn(x: number): void {
    const inX = GARAGE_DOOR.x + PAST_MIDDLE;
    const from = inX - BEND_IN;
    for (let ahead = x + AIM_AHEAD + 1; ahead < from && this.points < POINTS / 2; ahead += AIM_AHEAD) this.point(ahead, this.laneZ - SWING_OUT * Math.max(0, 1 - (from - ahead) / BEND_IN));
    for (let step = 1; step <= 6; step++) this.point(from + BEND_IN * detSin((step * Math.PI) / 12), this.laneZ - SWING_OUT + BEND_IN * (1 - detCos((step * Math.PI) / 12)));
    this.point(inX, GARAGE_DOOR.z);
    this.point(GARAGE_DOOR.x, GARAGE_DOOR.z + BAY_DEEP / 2);
    this.point(GARAGE_DOOR.x, GARAGE_DOOR.z + BAY_DEEP);
  }

  private layOut(): void {
    this.point(GARAGE_DOOR.x, GARAGE_DOOR.z);
    for (let step = 5; step >= 0; step--) this.point(GARAGE_DOOR.x + BEND * (1 - detSin((step * Math.PI) / 12)), this.laneZ + BEND * (1 - detCos((step * Math.PI) / 12)));
    for (let ahead = 1; ahead <= 3; ahead++) this.point(GARAGE_DOOR.x + BEND + ahead * AIM_AHEAD, this.laneZ);
  }

  /** The truck by itself: along its path, or on its brakes with none; up the lane to the door while that is not up. */
  private steer(self: AiCar, others: readonly AiCar[]): DriveInput {
    const { out } = this;
    out.throttle = 0;
    out.steer = 0;
    out.brake = 1;
    out.ebrake = this.phase === TOW.hooks;
    const waits = this.points === 0;
    if (waits && (this.phase !== TOW.enters || GARAGE_DOOR.x - self.x < WAITS_AT + BEND_IN)) return out;
    while (this.at < this.points - 1 && hypot2(this.pathX[this.at]! - self.x, this.pathZ[this.at]! - self.z) < AIM_AHEAD) this.at++;
    const dx = waits ? 2 * AIM_AHEAD : this.pathX[this.at]! - self.x;
    const dz = (waits ? this.laneZ : this.pathZ[this.at]!) - self.z;
    const isLast = !waits && this.at === this.points - 1 && this.phase === TOW.enters;
    if ((isLast && self.z > GARAGE_DOOR.z + BAY_DEEP - 0.4) || !this.isClear(self, others)) return out;
    const speed = hypot2(self.vx, self.vz);
    const ahead = dx * detSin(self.yaw) + dz * detCos(self.yaw);
    const aside = dx * detCos(self.yaw) - dz * detSin(self.yaw);
    out.steer = Math.max(-1, Math.min(1, 2.2 * wrapPi(Math.sign(aside) * (ahead > 0 ? Math.min(1, Math.abs(aside) / ahead) : 1))));
    out.brake = speed > BAY_SPEED + 0.6 ? 0.5 : 0;
    out.throttle = speed < BAY_SPEED ? Math.min(1, 0.15 + 0.6 * (BAY_SPEED - speed)) : 0;
    return out;
  }

  private isClear(self: AiCar, others: readonly AiCar[]): boolean {
    for (let index = 0; index < others.length; index++) {
      const other = others[index]!;
      if (other.id !== self.id && other.id !== this.target && this.isInWay(self, other.x, other.z, HALF_WAY_WIDE + HALF_CAR)) return false;
    }
    const { people, walkers } = this.driver;
    if (people !== null) for (let index = 0; index < people.count; index++) if (people.shown?.[index] !== 0 && this.isInWay(self, people.x[index]!, people.z[index]!, HALF_WAY_WIDE)) return false;
    if (walkers !== null) for (let index = 0; index < walkers.count; index++) if (this.isInWay(self, walkers.x[index]!, walkers.z[index]!, HALF_WAY_WIDE)) return false;
    return true;
  }

  /** Whether (x, z) is within `side` m of the next `KEEPS_OFF` m it drives, before its nose: along its path, not where its nose points, or in the bend it would stop for whoever stands beside it. */
  private isInWay(self: AiCar, x: number, z: number, side: number): boolean {
    if (Math.abs(x - self.x) > KEEPS_OFF + side || Math.abs(z - self.z) > KEEPS_OFF + side || (x - self.x) * detSin(self.yaw) + (z - self.z) * detCos(self.yaw) < 0) return false;
    let fromX = self.x;
    let fromZ = self.z;
    let left = KEEPS_OFF;
    for (let at = this.at; left > 0; at++) {
      const isLane = at >= this.points;
      if (isLane && this.points > 0) return false;
      const toX = isLane ? self.x + KEEPS_OFF : this.pathX[at]!;
      const toZ = isLane ? this.laneZ : this.pathZ[at]!;
      const length = hypot2(toX - fromX, toZ - fromZ);
      if (length > 0) {
        const along = Math.max(0, Math.min(Math.min(left, length), ((x - fromX) * (toX - fromX) + (z - fromZ) * (toZ - fromZ)) / length));
        if (hypot2(fromX + ((toX - fromX) * along) / length - x, fromZ + ((toZ - fromZ) * along) / length - z) < side) return true;
      }
      if (isLane) return false;
      left -= length;
      fromX = toX;
      fromZ = toZ;
    }
    return false;
  }
}
