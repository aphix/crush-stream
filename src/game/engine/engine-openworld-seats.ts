import * as THREE from "three";
import { hypot2 } from "../kernel/physics-core.js";
import type { DeformableCar } from "../vehicle/car.ts";
import { fillSeat, frontNeighbour, seatCount, seatDoorSide, SEAT_DRIVER, seatRows } from "../vehicle/car-seats.ts";
import { DRIVER_SIDE } from "../vehicle/constants.ts";
import { copDriver } from "../vehicle/ejection.ts";
import { ACT } from "../net/act-codec.ts";
import { MAX_ACTORS, SeatTable } from "../scenes/seat-table.ts";
import { exitDoorArg, gripTold, noticeOf, SEATS_NOTICE } from "../net/seats-codec.ts";
import { ENTER_MAX_SPEED, EXIT_MAX_SPEED } from "../present/onfoot-flow.ts";
import type { Pole } from "../present/ragdoll-ground.ts";
import { DoorSwings } from "./engine-openworld-door-swings.ts";
import type { ActorPlace } from "./engine-openworld-law.ts";
import { type CityWheel, DRIVEN_MAX_SPEED, GRIP_LOST_PER_S, Takeovers } from "./engine-openworld-takeover.ts";
import { doorAt, doorBlocked, doorSpot, exitSide } from "./onfoot-doors.ts";

/** What asking for a seat came to: done (the table says so now), sent (a guest waits for the host's answer) or refused (`OpenWorldSeats.refusal` says why). */
export const ASK = { done: 0, sent: 1, refused: 2 } as const;

/** What getting in at a door means: a free seat, the wheel of somebody who drives, or a seat beside him. */
export const ENTRY = { free: 0, pull: 1, ride: 2 } as const;
/** The door a player at a torso may get in at: the car, its x sign, the car's speed (m/s) and what getting in there means (`ENTRY`). */
export type DoorPick = { car: number; side: number; speed: number; entry: number };

/** The throttle (0 to 1) that counts as pressing it, and the least time (s) between two asks to take the wheel. */
const WHEEL_GAS = 0.3;
const WHEEL_ASK_GAP_S = 1;
/** A car this far (m) from a torso has no door in its reach: skips the door test. */
const NEAR_CAR_M = 4.5;
const NO_CAR = -1;
/** The two seats of the front row and of the rear one, as masks, and the rear seat on the driver's side. */
const FRONT_ROW = 0b11;
const REAR_SEAT = 2;

const _torso = new THREE.Vector3();
const _spot = new THREE.Vector3();
const _place: ActorPlace = { x: 0, y: 0, z: 0, heading: 0, velocityX: 0, velocityZ: 0 };
const _speed = new Float64Array(1);
const _eye = { x: 0, y: 0, z: 0 };
const _up = { x: 0, y: 1, z: 0 };

/** What the seats need of the engine. */
type SeatPorts = {
  cars(): readonly DeformableCar[];
  poles(): readonly Pole[];
  /** Where actor `actor` stands on foot, into `out`; false when he is not on foot. */
  place(actor: number, out: ActorPlace): boolean;
  /** The open world is on: the table holds anyone only then. */
  active(): boolean;
  /** Another player sits in the room as actor `actor` (a peer's car): the host seats him in his own car when he joins and frees his seat when he leaves. */
  peer(actor: number): boolean;
  /** This machine's player's actor. */
  self(): number;
  /** This machine is a guest: it asks the host instead of seating anyone. */
  guest(): boolean;
  /** Car `car` has nobody in it that a player may take (`OpenWorldDirector.canEnter`): host and solo only. */
  canTake(car: number): boolean;
  /** The seats of car `car` people of the city sit in, bit by bit (`CarPeople.takenMask`). */
  cityMask(car: number): number;
  /** A car nobody uses for a player on foot at (x, z), none that is `kept`; -1 for none (`OpenWorldDirector.spareCar`): host and solo only. */
  spare(x: number, z: number, kept: (car: number) => boolean): number;
  /** A player took car `car` for good: the traffic never drives it again. */
  taken(car: number): void;
  /** Whoever of the city's sits in a car. */
  city: CityWheel;
  /** The throttle this machine's player holds (0 to 1). */
  gas(): number;
  now(): number;
  /** A guest's way to the host: `NetPlay.sendAct`. */
  sendAct(kind: number, arg: number, eye: { x: number; y: number; z: number }, dir: { x: number; y: number; z: number }): void;
  /** The number of the act `sendAct` last sent, -1 for none: the host's answer names it. */
  lastAct(): number;
};

/**
 * Who sits where in the open world, and the one family of functions that carries out getting in and out for any player at the machine that runs the cars (`getIn`, `getOut`),
 * which the host's own player and a solo one call as a guest's act does. A guest asks the host and waits for the table it sends (`MSG.seats`); the table is the one truth.
 */
export class OpenWorldSeats {
  readonly table = new SeatTable();
  private readonly ports: SeatPorts;
  private readonly swings: DoorSwings;
  /** Per actor, the car he last sat at the wheel of: the one his reset puts him in. */
  private readonly lastDriven = new Int16Array(MAX_ACTORS).fill(NO_CAR);
  /** Per actor, 1 once the roster has seated him. */
  private readonly known = new Uint8Array(MAX_ACTORS);
  private wasActive = false;
  /** Per actor, 1 when the seat he has is one his reset gave him, not a get-in: a get-in he takes back late does not free it (`getOut`). */
  private readonly byReset = new Uint8Array(MAX_ACTORS);
  private noticeHeard: number = SEATS_NOTICE.none;
  /** A guest's act the host's answer is waited for, by its number (-1: none). */
  private askedAct = -1;
  private wheelAskedAt = -Infinity;
  private gasHeld = false;
  private readonly takeovers: Takeovers;
  /** Guest: how much of a wheel he had by the host's last word, and when it came. */
  private gripHeard = 0;
  private gripHeardAt = 0;

  constructor(ports: SeatPorts) {
    this.ports = ports;
    this.swings = new DoorSwings({ cars: () => ports.cars(), place: (actor, out) => ports.place(actor, out), seated: (actor) => this.table.carOf(actor) >= 0 });
    this.takeovers = new Takeovers({ cars: () => ports.cars(), table: this.table, place: (actor, out) => ports.place(actor, out), city: ports.city });
  }

  /** The seats of `car` somebody has, bit by bit: a player, or one of the city's people. */
  private taken(car: number): number {
    return this.table.takenMask(car) | this.ports.cityMask(car);
  }

  /** Seat of this machine's player (row x 2 + side), -1 when he sits in none. */
  mySeat(): number {
    return this.table.seatOf(this.ports.self());
  }

  /** Car this machine's player sits in, -1 when none. */
  myCar(): number {
    return this.table.carOf(this.ports.self());
  }

  /**
   * The door (x sign) player `actor` leaves his seat by: its own when it has room, else from a front seat the far front door when the seat beside him is empty and that door has room (he slides across); 0 when he sits in no car or no door has room.
   * `wanted`: the door a guest's machine chose and climbs out by (its x sign): that door or none, so the door the host swings is the one he comes out of.
   */
  exitSideOf(actor: number, wanted = 0): number {
    const index = this.table.carOf(actor);
    const body = this.ports.cars()[index];
    if (body === undefined) return 0;
    const seat = this.table.seatOf(actor);
    const beside = frontNeighbour(seat);
    const own = seatDoorSide(seat);
    const mayCross = beside >= 0 && (this.taken(index) & (1 << beside)) === 0 && !this.ports.city.driven(index);
    if (wanted === 0) return exitSide(this.ports.cars(), body, this.ports.poles(), own, mayCross);
    return (wanted === own || (wanted === -own && mayCross)) && !doorBlocked(this.ports.cars(), body, this.ports.poles(), wanted) ? wanted : 0;
  }

  /** The door this machine's player would leave his seat by (`exitSideOf`). */
  myExitSide(): number {
    return this.exitSideOf(this.ports.self());
  }

  /** At the machine that runs the cars: car `from` drives on as car `to`. Its players keep their seats, and its driver's quarrel with one goes on. */
  carBecomes(from: number, to: number): void {
    for (let actor = 0; actor < MAX_ACTORS; actor++) if (this.table.carOf(actor) === from) this.table.sit(actor, to, this.table.seatOf(actor));
    this.takeovers.follow(from, to);
  }

  /** Whether players sit in car `car` and none of them at its wheel. */
  isRidden(car: number): boolean {
    return this.table.driverOf(car) < 0 && this.table.takenMask(car) !== 0;
  }

  /** How much of a wheel (0 to 1) this machine's player has of somebody who holds on to it, 0 while he fights for none. A guest's falls between the host's words as the host's own does. */
  grip(): number {
    if (!this.ports.guest()) return this.takeovers.gripOf(this.ports.self());
    return this.mySeat() === SEAT_DRIVER ? 0 : Math.max(0, this.gripHeard - GRIP_LOST_PER_S * (this.ports.now() - this.gripHeardAt));
  }

  /** Whether this machine's player rides beside one of the city's drivers. */
  ridesAlong(): boolean {
    return this.mySeat() > SEAT_DRIVER && this.ports.city.driven(this.myCar());
  }

  /** Whether `torso`, at the door at x sign `side`, is nearer to the rear one there than to the front one; false for a car with one row. */
  private nearerRear(body: DeformableCar, side: number, torso: THREE.Vector3): boolean {
    if (seatRows(body.style) < 2) return false;
    doorSpot(body, _spot, side);
    const front = hypot2(_spot.x - torso.x, _spot.z - torso.z);
    doorSpot(body, _spot, side, REAR_SEAT + (side === DRIVER_SIDE ? 0 : 1));
    return hypot2(_spot.x - torso.x, _spot.z - torso.z) < front;
  }

  /** Whether one at `torso` is at the door of whoever drives `body`: he gets the driver, not a seat. */
  private pullsAt(body: DeformableCar, side: number, torso: THREE.Vector3): boolean {
    return side === DRIVER_SIDE && !this.nearerRear(body, side, torso);
  }

  /** The seat one at `torso` takes beside the city's driver of car `car` by the door at x sign `side`: of the row whose door he is at, one nobody holds; -1 for none. */
  private rideSeat(car: number, body: DeformableCar, side: number, torso: THREE.Vector3): number {
    const taken = this.taken(car) | (1 << SEAT_DRIVER);
    return fillSeat(seatRows(body.style), this.nearerRear(body, side, torso) ? taken | FRONT_ROW : taken, side);
  }

  /** Whether player `actor` may take a seat of `car`: the driver's seat when nobody holds it and the car is one to take, his own car or the one he last drove, any other seat when a player drives it, and one is free. One of the city's at the wheel can be pulled out of it. */
  mayEnter(actor: number, car: number): boolean {
    const cars = this.ports.cars();
    const body = cars[car];
    if (body === undefined || this.table.carOf(actor) >= 0) return false;
    if (this.ports.city.driven(car)) return true;
    const taken = this.taken(car);
    if (taken === (1 << seatCount(body.style)) - 1) return false;
    return this.table.driverOf(car) >= 0 || (taken === 0 && (car === actor || car === this.lastDriven[actor] || this.ports.canTake(car)));
  }

  /** The car and door this machine's player standing at `torso` may get in at, into `out`: the same door test that `getIn` uses, lighting the prompt. With doors of several cars in reach (a room's cars stand side by side, a door of each a metre from the next) it is the door nearest him. */
  pick(torso: THREE.Vector3, out: DoorPick): boolean {
    const cars = this.ports.cars();
    const actor = this.ports.self();
    let nearest = Infinity;
    for (let car = 0; car < cars.length; car++) {
      const body = cars[car]!;
      if (Math.abs(body.group.position.x - torso.x) > NEAR_CAR_M || Math.abs(body.group.position.z - torso.z) > NEAR_CAR_M || !this.mayEnter(actor, car)) continue;
      const side = doorAt(body, torso, _speed);
      if (side === 0) continue;
      const driven = this.ports.city.driven(car);
      // Traffic going by is no door to get in at.
      if (driven && _speed[0]! > DRIVEN_MAX_SPEED) continue;
      const pulls = driven && this.pullsAt(body, side, torso);
      if (driven && !pulls && this.rideSeat(car, body, side, torso) < 0) continue;
      doorSpot(body, _spot, side);
      // Squared: only compared.
      const gap = (_spot.x - torso.x) * (_spot.x - torso.x) + (_spot.z - torso.z) * (_spot.z - torso.z);
      if (gap >= nearest) continue;
      nearest = gap;
      out.car = car;
      out.side = side;
      out.speed = _speed[0]!;
      out.entry = pulls ? ENTRY.pull : driven ? ENTRY.ride : ENTRY.free;
    }
    return nearest < Infinity;
  }

  /**
   * Player `actor`, on foot, gets in car `car` at the door nearest his torso: seated by `fillSeat`, the door swinging open for him, the car his for good when it is the driver's seat of one that was not his own.
   * An actor already in that car is re-seated by the same rule (the throttle with the driver's seat empty slides him over). One the city drives is his once its driver is out of it (`Takeovers.pull`), or he rides along.
   * 0, or the `SEATS_NOTICE` that says why not.
   */
  getIn(actor: number, car: number): number {
    const body = this.ports.cars()[car];
    if (body === undefined || actor < 0 || actor >= MAX_ACTORS) return SEATS_NOTICE.noCar;
    if (this.table.carOf(actor) === car) return this.reseat(actor, car, body);
    if (!this.ports.place(actor, _place)) return SEATS_NOTICE.noCar;
    _torso.set(_place.x, _place.y, _place.z);
    if (!this.mayEnter(actor, car)) return SEATS_NOTICE.noCar;
    const side = doorAt(body, _torso, _speed);
    if (side === 0) return SEATS_NOTICE.noCar;
    const driven = this.ports.city.driven(car);
    if (_speed[0]! > (driven ? DRIVEN_MAX_SPEED : ENTER_MAX_SPEED)) return SEATS_NOTICE.tooFast;
    const pulls = driven && this.pullsAt(body, side, _torso);
    if (pulls) {
      const answer = this.takeovers.pull(actor, car);
      if (noticeOf(answer) === SEATS_NOTICE.holdsOn) this.swings.open(actor, car, side, false);
      if (answer !== SEATS_NOTICE.none) return answer;
    } else if (driven && this.takeovers.isShut(actor, car)) return SEATS_NOTICE.locked;
    const seat = pulls ? SEAT_DRIVER : driven ? this.rideSeat(car, body, side, _torso) : fillSeat(seatRows(body.style), this.taken(car), side);
    if (seat < 0 || !this.table.sit(actor, car, seat)) return SEATS_NOTICE.noCar;
    this.byReset[actor] = 0;
    const isGuest = driven && !pulls && this.takeovers.ridesWithCrew(actor, car);
    if (copDriver(body) && this.lastDriven[actor] !== car && !isGuest) this.ports.city.crime(actor, car, seat);
    if (seat === SEAT_DRIVER) this.drives(actor, car, body);
    else if (driven) this.takeovers.sitsIn(actor, car);
    this.swings.open(actor, car, side, false);
    return SEATS_NOTICE.none;
  }

  /** Player `actor`, in `car` already, moves over to the best seat free. One of the city's at its wheel gives it to the player beside him, or fights for it. */
  private reseat(actor: number, car: number, body: DeformableCar): number {
    const old = this.table.seatOf(actor);
    if (old !== SEAT_DRIVER && this.ports.city.driven(car)) {
      if (frontNeighbour(old) < 0) return SEATS_NOTICE.noCar;
      const answer = this.takeovers.pull(actor, car);
      if (answer !== SEATS_NOTICE.none) return answer;
    }
    const taken = this.taken(car) & ~(1 << old);
    const seat = fillSeat(seatRows(body.style), taken, seatDoorSide(old));
    if (seat !== old) this.table.sit(actor, car, seat);
    if (seat === SEAT_DRIVER) this.drives(actor, car, body);
    return SEATS_NOTICE.none;
  }

  /** Actor `actor` took the driver's seat of `car`: it is his for good when it was not his own, the one his reset puts him in, and driven again if its driver had been thrown out. */
  private drives(actor: number, car: number, body: DeformableCar): void {
    if (car !== actor) this.ports.taken(car);
    this.lastDriven[actor] = car;
    body.driverOut = null;
    this.takeovers.driven(car);
  }

  /** Player `actor` gets out of his seat by the door `exitSideOf` names (his own side's, or the far front door when his own has no room; `wanted`: the one door a guest named), which swings open for him. 0, or the `SEATS_NOTICE` that says why not.
   * One still on foot, whose climb in the law cut short, only gives up the seat: neither the car's speed nor a blocked door keeps him in it.
   * A guest's that names no door takes back a get-in (`cancelIn`): his reset, on a channel of its own, can have come first and seated him, and that seat he keeps. */
  getOut(actor: number, wanted = 0): number {
    const index = this.table.carOf(actor);
    const body = this.ports.cars()[index];
    if (body === undefined) return SEATS_NOTICE.noCar;
    if (wanted === 0 && actor !== this.ports.self() && this.byReset[actor] === 1) return SEATS_NOTICE.none;
    const onFoot = this.ports.place(actor, _place);
    if (!onFoot && body.velocity.length() > EXIT_MAX_SPEED) {
      if (!this.ports.city.driven(index)) return SEATS_NOTICE.tooFast;
      this.takeovers.letOut(index);
      return SEATS_NOTICE.stopping;
    }
    const side = this.exitSideOf(actor, wanted);
    if (!onFoot && side === 0) return SEATS_NOTICE.doorBlocked;
    this.table.leave(actor);
    if (side === 0) this.swings.release(actor);
    else this.swings.open(actor, index, side, true);
    return SEATS_NOTICE.none;
  }

  /** The driver of car `car` was thrown out: he is on foot, and the seat is free. Passengers stay. */
  driverEjected(car: number): void {
    const actor = this.table.driverOf(car);
    if (actor >= 0) this.table.leave(actor);
  }

  /** Actor `actor`'s reset (R): he sits at the wheel of the car he last drove if it is free, else of his own, else (`spare`, and he is on foot) of a car nobody uses, put by him; the car to put back, -1 for none (he is a passenger, or there is no such car). */
  respawned(actor: number, spare = false): number {
    // A guest still on foot has not climbed into the passenger's seat he is given: it is a get-in's he gave up on.
    if (actor !== this.ports.self() && this.table.seatOf(actor) > SEAT_DRIVER && this.ports.place(actor, _place)) this.table.leave(actor);
    const free = this.freeWheel(actor, this.lastDriven[actor]!);
    const car = free < 0 && spare ? this.takeSpare(actor) : free;
    if (car >= 0 && this.table.sit(actor, car, SEAT_DRIVER)) {
      this.lastDriven[actor] = car;
      this.byReset[actor] = 1;
    }
    return car;
  }

  /** Others drive every car of actor `actor`, who is on foot: he sits at the wheel of one nobody uses, his from now on; the car, -1 when there is none or he has a seat. */
  private takeSpare(actor: number): number {
    if (this.table.carOf(actor) >= 0 || !this.ports.place(actor, _place)) return NO_CAR;
    // The car a player in the room last drove is his to come back to.
    const car = this.ports.spare(_place.x, _place.z, (id) => this.lastDriven.includes(id));
    const body = this.ports.cars()[car];
    if (body === undefined || !this.table.sit(actor, car, SEAT_DRIVER)) return NO_CAR;
    this.drives(actor, car, body);
    body.stored = false;
    return car;
  }

  /** The car whose wheel a reset gives actor `actor`: the one he sits at, else `last`, the car he last drove, if nobody drives it, else his own if nobody drives that; -1 for none, and in a passenger's seat. */
  private freeWheel(actor: number, last: number): number {
    const seated = this.table.carOf(actor);
    if (seated >= 0) return this.table.seatOf(actor) === SEAT_DRIVER ? seated : NO_CAR;
    const cars = this.ports.cars();
    if (cars[last] !== undefined && this.table.driverOf(last) < 0) return last;
    return cars[actor] !== undefined && this.table.driverOf(actor) < 0 ? actor : NO_CAR;
  }

  /** This machine's player's trip ended without its climb (a reset, a climb that could not start): the door he swung is let go. */
  tripEnded(): void {
    this.swings.release(this.ports.self());
  }

  /** This machine's player's reset (R): the host and solo seat him at the wheel of his car again; a guest asks the host by his reset request, so nothing here. */
  respawnMine(spare = false): number {
    return this.ports.guest() ? NO_CAR : this.respawned(this.ports.self(), spare);
  }

  /** The car actor `actor` last sat at the wheel of, -1 for none (he is not in the room). Host and solo: a guest's machine does not keep it. */
  lastDrivenBy(actor: number): number {
    return this.lastDriven[actor]!;
  }

  /** Whether car `car` is the one some player last drove. */
  isKept(car: number): boolean {
    for (let actor = 0; actor < this.lastDriven.length; actor++) if (this.lastDriven[actor] === car) return true;
    return false;
  }

  /** Whether a player other than `actor` (default this machine's) is at the wheel of car `car`. */
  drivenByOther(car: number, actor = this.ports.self()): boolean {
    const driver = this.table.driverOf(car);
    return driver >= 0 && driver !== actor;
  }

  /** The car a guest's host will seat him in when he resets (`respawned`), read off his copy of the table; `last`: the car he last drove. -1 for none. */
  wheelFor(last: number): number {
    return this.freeWheel(this.ports.self(), last);
  }

  /** This machine's player picked another car for his own: he sits at its wheel, out of any other seat (left where he sits when another player has that wheel); the car he drives, -1 for none. Host and solo. */
  takeOwn(): number {
    const self = this.ports.self();
    if (this.table.sit(self, self, SEAT_DRIVER)) this.lastDriven[self] = self;
    return this.respawned(self);
  }

  /** This machine's player asks to get in car `car`: carried out here by the host and solo, sent to the host by a guest. */
  askIn(car: number): number {
    if (!this.ports.guest()) return this.refuse(this.getIn(this.ports.self(), car));
    if (!this.sendIn(car)) return this.refuse(SEATS_NOTICE.noCar);
    this.askedAct = this.ports.lastAct();
    return ASK.sent;
  }

  /** A guest's get-in for car `car` goes to the host; false when there is no such car. */
  private sendIn(car: number): boolean {
    const body = this.ports.cars()[car];
    if (body === undefined) return false;
    const onFoot = this.ports.place(this.ports.self(), _place);
    _eye.x = onFoot ? _place.x : body.group.position.x;
    _eye.y = onFoot ? _place.y : body.group.position.y;
    _eye.z = onFoot ? _place.z : body.group.position.z;
    this.ports.sendAct(ACT.getIn, car, _eye, _up);
    return true;
  }

  /** A guest takes back his last `askIn`: a get-out naming no door, which frees the seat the host gave him for it, if any, while he is still on foot (`getOut`). */
  cancelIn(): void {
    this.sendOut(0);
    this.askedAct = -1;
  }

  /** A guest on foot gives back a seat the table has him in and waits for the answer: free, or his when a reset gave it (`getOut`). */
  giveBack(): void {
    this.sendOut(0);
    this.askedAct = this.ports.lastAct();
  }

  /** A guest under arrest asks the host to let him climb out of the crashed police car: a get-out with no seat of his to give back. */
  askBreakOut(): void {
    this.sendOut(0);
  }

  /** A guest's get-out by the door at x sign `side` (0: none) goes to the host, which reads no eye off it. */
  private sendOut(side: number): void {
    this.ports.sendAct(ACT.getOut, exitDoorArg(side), _eye, _up);
  }

  /** This machine's player asks to get out of his seat: carried out here by the host and solo. A guest sends the host the door he will climb out by (`exitDoorArg`), and is refused here when his own machine finds no door with room, unless he is still on foot (`getOut`).
   * One whom the host has in no seat has nothing to wait for; the host is told all the same, since a reset of his may be on its way to seat him. */
  askOut(): number {
    if (!this.ports.guest()) return this.refuse(this.getOut(this.ports.self()));
    if (this.myCar() < 0) {
      this.sendOut(seatDoorSide(SEAT_DRIVER));
      return ASK.done;
    }
    const side = this.myExitSide();
    if (side === 0 && !this.ports.place(this.ports.self(), _place)) return this.refuse(SEATS_NOTICE.doorBlocked);
    this.sendOut(side);
    this.askedAct = this.ports.lastAct();
    return ASK.sent;
  }

  private refuse(notice: number): number {
    this.noticeHeard = noticeOf(notice);
    return notice === SEATS_NOTICE.none ? ASK.done : ASK.refused;
  }

  /** The answer (`SEATS_NOTICE`) to the last thing this player asked: 0 for none yet; read once. */
  takeNotice(): number {
    const notice = this.noticeHeard;
    this.noticeHeard = SEATS_NOTICE.none;
    return notice;
  }

  /** A guest's host answered his act numbered `act` with `answer`: taken when it is the one he waits for, an older ask's is not. Presses for a wheel follow each other faster than the answers come: each says how the fight stands. */
  heardAnswer(answer: number, act: number): void {
    const notice = noticeOf(answer);
    if (notice === SEATS_NOTICE.holdsOn || act === this.askedAct) {
      this.gripHeard = gripTold(answer);
      this.gripHeardAt = this.ports.now();
    }
    if (act !== this.askedAct) return;
    this.askedAct = -1;
    this.noticeHeard = notice;
  }

  /** Seats every peer in the room that the table has not met in his own car's driver seat, and frees the seat of every one it met that is gone. Host and solo. */
  private seatRoster(): void {
    for (let actor = 0; actor < MAX_ACTORS; actor++) {
      const present = actor === this.ports.self() || this.ports.peer(actor);
      if (present && this.known[actor] === 0) {
        this.known[actor] = 1;
        this.byReset[actor] = 0;
        this.table.sit(actor, actor, SEAT_DRIVER);
        this.lastDriven[actor] = actor;
      } else if (!present && this.known[actor] === 1) {
        this.known[actor] = 0;
        this.table.leave(actor);
        this.lastDriven[actor] = NO_CAR;
      }
    }
  }

  /** This guest has left the room and keeps car 0: nobody else sits anywhere, and he is at its wheel, or (`seated` false) on foot with the wheel free. */
  leaveRoom(seated: boolean): void {
    this.reset();
    const self = 0;
    this.known[self] = 1;
    this.lastDriven[self] = self;
    if (seated) this.table.sit(self, self, SEAT_DRIVER);
  }

  /** Everyone is gone (the open world was left or began again). */
  private reset(): void {
    this.swings.clear();
    this.takeovers.clear();
    this.gripHeard = 0;
    this.table.clear();
    this.known.fill(0);
    this.lastDriven.fill(NO_CAR);
  }

  /** Once a frame: the open world's start and end, the roster, the doors, the fights for a wheel, and a passenger's throttle asking for the wheel: held with the driver's seat empty, each press of it with one of the city's at the wheel. */
  frame(wallDt: number): void {
    const active = this.ports.active();
    if (active !== this.wasActive) {
      this.wasActive = active;
      if (!active || !this.ports.guest()) this.reset();
    }
    if (!active) return;
    if (!this.ports.guest()) {
      this.seatRoster();
      this.swings.frame(wallDt);
      this.takeovers.frame(wallDt);
    }
    const gas = this.ports.gas() >= WHEEL_GAS;
    const pressed = gas && !this.gasHeld;
    this.gasHeld = gas;
    const car = this.myCar();
    if (!gas || this.mySeat() <= SEAT_DRIVER || this.table.driverOf(car) >= 0) return;
    const now = this.ports.now();
    if (this.ports.city.driven(car) ? !pressed : now - this.wheelAskedAt < WHEEL_ASK_GAP_S) return;
    this.wheelAskedAt = now;
    // Not `askIn`: a get-out he still waits on keeps its number.
    if (this.ports.guest()) this.sendIn(car);
    else this.getIn(this.ports.self(), car);
  }
}
