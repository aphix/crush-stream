import { detSin, hypot2 } from "../../kernel/physics-core.js";
import { LOT_SPOTS } from "../../world/openworld/repo-lot.ts";
import { MAX_CARS } from "../../scenes/fleet.ts";
import type { KerbCars } from "./kerb-cars.ts";
import { isWreck, type DrivenCar, type MoverFleet } from "./mover-fleet.ts";
import { type HookDesk, PULL, TowHook, WAY_SECONDS } from "./tow-hook.ts";
import { BOOKKEEPING_SECONDS, REPO_TRUCK_COLOUR } from "./traffic-constants.ts";
import type { TrafficDriver } from "./traffic-driver.ts";
import { CARLESS, heldByHuman, RESIDENT_CAPACITY, spotUnseen, type TrafficContext } from "./traffic-ports.ts";

/** What Rita Repo's truck needs of the engine besides the cable. */
export type RepoDesk = HookDesk & {
  /** Whether she is at work with her truck at crowd second `seconds`. */
  isDue(seconds: number): boolean;
  /** Who has her story and can take the truck out now, -1 for nobody. */
  driver(): number;
  takeOut(index: number, driver: number): void;
  comeIn(index: number): void;
  gone(): void;
  /** Whether she may tow a car of resident `owner`'s; one hangs on her hook; its owner is at her lot and has paid. */
  mayTow(owner: number): boolean;
  hooked(owner: number): void;
  hasPaid(owner: number): boolean;
  /** A player's car she may set out for now, -1 for none (`isFit`: nothing here speaks against it), and whether its player still watches. */
  playersCar(isFit: (car: number) => boolean): number;
  isWatched(car: number): boolean;
  /** Whether the police are after the player whose car `car` is: he may need it. */
  isChased(car: number): boolean;
  /** Whether (x, z) is in a space some resident keeps for himself: a player's car there is illegal however straight it stands. */
  isKept(x: number, z: number): boolean;
  /** Somebody is at the wheel of a player's car: to the traffic it is taken even while he is out of it. */
  isDriven(car: number): boolean;
  /** Whether an officer who would do something about it sees her at (x, z) with somebody's car behind her. */
  isStopped(x: number, z: number): boolean;
  /** He has: she pays. */
  fined(): void;
  /** The car of resident `owner` came off her hook on the way: it is the owner's again. */
  dropped(owner: number): void;
  /** Whether the city still has the car of resident `owner` at the lot. */
  isTowed(owner: number): boolean;
  /** A player's car hangs on her hook; stands at her lot, for as long as it does; is hers no more (`REPO_ENDS`). */
  hookedPlayers(car: number): void;
  keepsPlayers(car: number): void;
  gotBack(car: number, end: number): void;
};

/** How Rita lost a player's car: it came off the hook by itself, somebody took it off or got into it there, or somebody got into it at the lot. */
export const REPO_ENDS = { dropped: 0, offTheHook: 1, atLot: 2 } as const;

const LOT_ROOM = LOT_SPOTS.length - 1;
/** Parked this far (m) off its space's middle or this crooked (rad), a car is illegal to her: four of five are. */
const CROOKED_M = 0.1;
const CROOKED_RAD = 0.0175;
/** An officer stops her once she has driven off with a car for so long (s), and not for days (s) after a fine. */
const UNDER_WAY_S = 8;
const PAID_UP_FOR = 5 * 1440;
/** A player's car is let off up to this: he has tried. */
const PLAYERS_M = 0.5;
const PLAYERS_RAD = 0.1;
/** So near her lot (m) nobody is towed: it would be a tow of a few steps, and always the same neighbor's. */
const NEXT_DOOR_M = 40;
/** Whoever she towed is left in peace for so long (s). */
const SPARED_FOR = 7 * 1440;
/** A car she could not get is left alone for so long (s): past the end of her day. */
const LEFT_FOR = 720;
/** One car a day: a tow takes most of her six real minutes. */
const A_DAY = 1440;

/** Slower than this (m/s) a car stands. */
const STANDS_BELOW = 0.3;
/** A car this near (m) the middle of a space has it. */
const CLEAR_M = 3;
/** The owner of a car that is a player's. */
const A_PLAYER = RESIDENT_CAPACITY;
const BRAKES = { throttle: 0, steer: 0, brake: 1, ebrake: true, boost: false } as const;
const STANDS = () => BRAKES;

/** What she is about. */
export const REPO_LEG = { home: 0, coming: 1, hooks: 2, hauls: 3, retires: 4 } as const;

/** Rita Repo's own tow truck: by day it fetches a crookedly parked car to her lot, on the same hook as the garage's. */
export class RepoTruck {
  phase: number = REPO_LEG.home;
  /** Per car: whose it was when it came to the lot, -1 while it is not there. */
  readonly ownerAtLot = new Int32Array(MAX_CARS).fill(-1);
  private readonly atLotSince = new Float64Array(MAX_CARS);
  private readonly hook: TowHook;
  private handle: DrivenCar | null = null;
  private owner = -1;
  /** The car she comes for is a player's. */
  private isPlayers = false;
  private readonly sparedUntil = new Float64Array(RESIDENT_CAPACITY);
  private since = 0;
  private seconds = 0;
  private sinceStep = 0;
  private restsUntil = 0;
  private paidUpUntil = 0;
  private readonly context: TrafficContext;
  private readonly fleet: MoverFleet;
  private readonly kerb: KerbCars;
  private readonly desk: RepoDesk;

  constructor(context: TrafficContext, fleet: MoverFleet, kerb: KerbCars, driver: TrafficDriver, desk: RepoDesk) {
    this.context = context;
    this.fleet = fleet;
    this.kerb = kerb;
    this.desk = desk;
    this.hook = new TowHook(context, fleet, driver, desk);
  }

  get target(): number {
    return this.hook.target;
  }

  get carIndex(): number {
    return this.handle === null || this.handle.lost ? -1 : this.handle.index;
  }

  /** Whether car `id` is hers for now, on the hook or at the lot: the garage leaves it alone. */
  has(id: number): boolean {
    return this.ownerAtLot[id]! >= 0 || (id === this.target && this.hook.isTied);
  }

  step(seconds: number, dt: number): void {
    this.seconds = seconds;
    for (let index = 0; index < LOT_SPOTS.length; index++) this.context.taken[LOT_SPOTS[index]!] = 1;
    if (this.handle !== null) this.hook.step(this.handle.index, dt, this.phase === REPO_LEG.hauls);
    this.sinceStep += dt;
    if (this.sinceStep < BOOKKEEPING_SECONDS) return;
    this.sinceStep = 0;
    this.keepLot();
    const { handle } = this;
    if (handle === null) return this.setOut();
    if (handle.lost || isWreck(handle.car)) return this.breakDown(handle);
    if (this.phase === REPO_LEG.coming && !this.isStill(this.target)) this.lookOn(handle);
    else if (this.target >= 0 && !this.isStill(this.target)) this.letGo(handle);
    this.work(handle);
  }

  private work(handle: DrivenCar): void {
    const isLate = this.seconds - this.since > WAY_SECONDS;
    if (this.phase === REPO_LEG.coming) {
      const { position } = handle.car.group;
      if (this.hook.isPast(position.x, position.z, handle.car.yaw, handle.arrived) && (!this.isPlayers || this.desk.isWatched(this.target))) this.begin(REPO_LEG.hooks, true);
      else if (handle.arrived || isLate) {
        this.hook.leave(this.seconds + LEFT_FOR, true);
        this.lookOn(handle);
      }
    } else if (this.phase === REPO_LEG.hooks) this.pull(handle);
    else if (this.phase === REPO_LEG.hauls) {
      const { position } = handle.car.group;
      if (this.hook.isSlipped || isLate) this.letGo(handle);
      else if (this.seconds - this.since > UNDER_WAY_S && this.seconds >= this.paidUpUntil && this.desk.isStopped(position.x, position.z)) {
        this.paidUpUntil = this.seconds + PAID_UP_FOR;
        this.desk.fined();
        this.letGo(handle);
      }
      else if (handle.arrived) this.setDown(handle);
    } else if (this.fleet.isUnwatched(handle.index)) this.comeIn(handle);
  }

  private begin(phase: number, stands: boolean): void {
    this.phase = phase;
    this.since = this.seconds;
    this.handle!.driver = stands ? STANDS : null;
  }

  private setOut(): void {
    if (this.seconds < this.restsUntil || !this.desk.isDue(this.seconds) || this.freeSlot() < 0 || !spotUnseen(this.context, LOT_SPOTS[LOT_ROOM]!)) return;
    const his = this.desk.playersCar(this.isFit);
    const next = his >= 0 ? his : this.next();
    const driver = next < 0 ? -1 : this.desk.driver();
    if (driver < 0) return;
    const handle = this.fleet.stand(LOT_SPOTS[LOT_ROOM]!, REPO_TRUCK_COLOUR);
    if (handle === null) return;
    this.handle = handle;
    this.restsUntil = this.seconds + A_DAY / 2;
    handle.tows = true;
    this.desk.takeOut(handle.index, driver);
    this.comeFor(handle, next, his >= 0);
  }

  /** The clock was moved by hand, the city has lived through the time: she is in, what hung on her hook stands at her lot, and whoever has been for her car since has it. */
  clockJumped(): void {
    const { handle } = this;
    if (handle !== null) {
      const slot = this.freeSlot();
      if (this.hook.isTied && slot >= 0) {
        const { ports, spots } = this.context;
        const spot = LOT_SPOTS[slot]!;
        ports.place(this.target, spots.x[spot]!, spots.z[spot]!, spots.yaw[spot]!, null);
        this.setDown(handle);
      } else if (this.hook.isTied) this.letGo(handle);
      this.comeIn(handle);
    }
    for (let id = 0; id < MAX_CARS; id++) {
      const owner = this.ownerAtLot[id]!;
      if (owner >= 0 && owner !== A_PLAYER && !this.desk.isTowed(owner)) this.release(id);
    }
  }

  /** Its driver was quicker, or it is out of the cable's reach: on to the next while the morning lasts. */
  private lookOn(handle: DrivenCar): void {
    const next = this.desk.isDue(this.seconds) ? this.next() : -1;
    if (next >= 0) this.comeFor(handle, next);
    else {
      this.hook.aim(-1);
      this.retire(handle);
    }
  }

  private comeFor(handle: DrivenCar, id: number, isPlayers = false): void {
    this.isPlayers = isPlayers;
    const { x, z } = this.context.ports.cars()[id]!.group.position;
    this.hook.x[id] = x;
    this.hook.z[id] = z;
    this.hook.aim(id);
    handle.fetches = id;
    this.begin(REPO_LEG.coming, false);
    if (!this.fleet.redirect(handle, this.hook.spotPast(id))) this.letGo(handle);
  }

  private pull(handle: DrivenCar): void {
    const wasTied = this.hook.isTied;
    const pull = this.hook.pull(handle, this.seconds, this.since);
    if (!wasTied && this.hook.isTied) this.take(this.target);
    if (pull === PULL.slipped) {
      this.since = this.seconds;
      // Read before a failed try takes the cable off.
      const end = this.endNow();
      if (this.hook.hasFailed(handle.index)) this.letGo(handle, end);
    } else if (pull === PULL.holds) {
      this.hook.haul(handle.index);
      this.begin(REPO_LEG.hauls, false);
      this.fleet.redirect(handle, LOT_SPOTS[this.freeSlot() + 1]!);
    }
  }

  /** It is on the hook, for the first time: whoever has it is without a car from now on, and its space is free. */
  private take(id: number): void {
    if (this.owner >= 0) return;
    const { residentSpot, taken } = this.context;
    if (this.isPlayers) {
      this.owner = A_PLAYER;
      this.desk.hookedPlayers(id);
      return;
    }
    this.owner = this.kerb.residentOf(id);
    this.sparedUntil[this.owner] = this.seconds + SPARED_FOR;
    const spot = residentSpot[this.owner]!;
    if (spot >= 0) taken[spot] = 0;
    residentSpot[this.owner] = CARLESS;
    this.desk.hooked(this.owner);
  }

  private setDown(handle: DrivenCar): void {
    const car = this.target;
    this.hook.unhook(handle.index);
    this.hook.aim(-1);
    this.ownerAtLot[car] = this.owner;
    const slot = this.freeSlot(car);
    if (slot >= 0 && !this.isPlayers) this.kerb.moveTo(car, LOT_SPOTS[slot]!);
    this.atLotSince[car] = this.seconds;
    this.owner = -1;
    this.retire(handle);
  }

  /** What hung on the hook stays where it is: its owner has a car again, wherever the garage puts it. */
  private letGo(handle: DrivenCar, end = this.endNow()): void {
    if (this.owner === A_PLAYER) this.desk.gotBack(this.target, end);
    this.hook.leave(this.seconds + LEFT_FOR, true);
    this.hook.unhook(handle.index);
    this.hook.aim(-1);
    if (this.owner >= 0 && this.owner !== A_PLAYER) this.loseOne(this.owner);
    this.owner = -1;
    this.retire(handle);
  }

  /** How she loses a player's car if she does so now: he has taken it only if her cable is gone without her, or somebody sits in it. */
  private endNow(): number {
    return (this.hook.isTied && this.hook.isSlipped && !this.hook.isCaught) || this.desk.isDriven(this.target) ? REPO_ENDS.offTheHook : REPO_ENDS.dropped;
  }

  private retire(handle: DrivenCar): void {
    this.begin(REPO_LEG.retires, false);
    this.fleet.redirect(handle, LOT_SPOTS[LOT_ROOM]!);
  }

  private comeIn(handle: DrivenCar): void {
    this.desk.comeIn(handle.index);
    this.fleet.despawn(handle, true);
    this.goneIn();
  }

  private breakDown(handle: DrivenCar): void {
    if (this.owner === A_PLAYER) this.desk.gotBack(this.target, REPO_ENDS.dropped);
    this.hook.unhook(handle.index);
    if (this.owner >= 0 && this.owner !== A_PLAYER) this.loseOne(this.owner);
    if (!handle.lost) this.fleet.hookUp(handle.index);
    this.goneIn();
  }

  private goneIn(): void {
    this.handle = null;
    this.owner = -1;
    this.hook.aim(-1);
    this.phase = REPO_LEG.home;
    this.desk.gone();
  }

  private loseOne(owner: number): void {
    this.giveBack(owner);
    this.desk.dropped(owner);
  }

  private giveBack(owner: number): void {
    if (this.context.residentSpot[owner] === CARLESS) this.context.residentSpot[owner] = -1;
  }

  /** Nobody came for it: it is its owner's again wherever she wants it next. */
  private release(id: number): void {
    this.giveBack(this.ownerAtLot[id]!);
    this.ownerAtLot[id] = -1;
    this.kerb.bringBack(id);
  }

  /** Its owner has paid: the space it stands in is hers till she drives off. */
  private handOver(id: number): void {
    this.context.residentSpot[this.ownerAtLot[id]!] = this.kerb.spotOf(id);
    this.ownerAtLot[id] = -1;
  }

  private keepLot(): void {
    for (let id = 0; id < MAX_CARS; id++) {
      if (this.ownerAtLot[id]! < 0) continue;
      if (this.ownerAtLot[id] === A_PLAYER) this.keepPlayers(id);
      else if (heldByHuman(this.context, id)) this.ownerAtLot[id] = -1;
      else if (this.desk.hasPaid(this.ownerAtLot[id]!)) this.handOver(id);
      else if (this.seconds - this.atLotSince[id]! > A_DAY) this.release(id);
      else this.kerb.keep(id, 2 * BOOKKEEPING_SECONDS);
    }
  }

  /** A player's car stays till he sits in it, or another day has gone by and it is anybody's. */
  private keepPlayers(id: number): void {
    if (this.desk.isDriven(id)) {
      this.ownerAtLot[id] = -1;
      this.desk.gotBack(id, REPO_ENDS.atLot);
    } else if (this.seconds - this.atLotSince[id]! > A_DAY) this.ownerAtLot[id] = -1;
    else this.desk.keepsPlayers(id);
  }

  /** The rearmost of the lot's spaces with no car in it but `car`, -1 for none. */
  private freeSlot(car = this.target): number {
    const { ports, spots } = this.context;
    const cars = ports.cars();
    for (let slot = 0; slot < LOT_ROOM; slot++) {
      let isFree = true;
      for (let id = 0; id < cars.length && isFree; id++) {
        const { position } = cars[id]!.group;
        isFree = cars[id]!.stored || id === car || id === this.carIndex || hypot2(position.x - spots.x[LOT_SPOTS[slot]!]!, position.z - spots.z[LOT_SPOTS[slot]!]!) > CLEAR_M;
      }
      if (isFree) return slot;
    }
    return -1;
  }

  /** The crooked car nearest her, or while she is in nearest her lot, that is somebody's and stands empty; -1 for none. */
  private next(): number {
    const { spots, ports } = this.context;
    const lot = LOT_SPOTS[LOT_ROOM]!;
    const from = this.handle?.car.group.position;
    let best = -1;
    let least = Infinity;
    for (let id = this.kerb.first; id < this.kerb.first + this.kerb.size; id++) {
      if (!this.isCrooked(id) || this.hook.isLeft(id, this.seconds)) continue;
      const { x, z } = ports.cars()[id]!.group.position;
      const metres = hypot2(x - (from?.x ?? spots.x[lot]!), z - (from?.z ?? spots.z[lot]!));
      if (metres >= least || hypot2(x - spots.x[lot]!, z - spots.z[lot]!) < NEXT_DOOR_M || this.sparedUntil[this.kerb.residentOf(id)]! > this.seconds) continue;
      best = id;
      least = metres;
    }
    return best;
  }

  private isCrooked(id: number): boolean {
    const { spots, ports } = this.context;
    const spot = this.kerb.spotOf(id);
    const car = ports.cars()[id];
    if (spot < 0 || car === undefined || this.kerb.residentOf(id) < 0 || this.kerb.isHeld(id) || ports.roped(id) || heldByHuman(this.context, id) || isWreck(car)) return false;
    const { x, z } = car.group.position;
    const isCrooked = hypot2(x - spots.x[spot]!, z - spots.z[spot]!) > CROOKED_M || Math.abs(car.yaw - spots.yaw[spot]!) > CROOKED_RAD;
    return isCrooked && this.desk.mayTow(this.kerb.residentOf(id));
  }

  /** A player's car that stands badly enough: off every space or crooked in one, whole, empty, on nobody's cable, not at her door. */
  private readonly isFit = (id: number): boolean => {
    const { spots, ports } = this.context;
    const car = ports.cars()[id];
    if (car === undefined || car.stored || isWreck(car) || this.desk.isDriven(id) || ports.ridden(id) || ports.roped(id) || this.hook.isLeft(id, this.seconds) || hypot2(car.velocity.x, car.velocity.z) > STANDS_BELOW) return false;
    const { x, z } = car.group.position;
    const lot = LOT_SPOTS[LOT_ROOM]!;
    if (hypot2(x - spots.x[lot]!, z - spots.z[lot]!) < NEXT_DOOR_M) return false;
    if (this.desk.isKept(x, z)) return true;
    for (let spot = 0; spot < spots.count; spot++) if (hypot2(x - spots.x[spot]!, z - spots.z[spot]!) <= PLAYERS_M && Math.abs(detSin(car.yaw - spots.yaw[spot]!)) <= PLAYERS_RAD) return false;
    return true;
  };

  private isStill(id: number): boolean {
    const { ports } = this.context;
    const car = ports.cars()[id]!;
    if (this.isPlayers && this.desk.isChased(id)) return false;
    return !car.stored && !(this.isPlayers ? this.desk.isDriven(id) : ports.seated(id)) && !ports.ridden(id) && (this.hook.isTied || (this.isPlayers ? this.isFit(id) : this.isCrooked(id)));
  }
}
