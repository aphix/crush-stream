import { callsPolice, COMPANY, companyOf, givesUp, goesForHim, type Nerve, pressGain, WARY, waryOf } from "../ai/civilians/driver-nerve.ts";
import { OUT_HOW } from "../ai/civilians/out-of-car.ts";
import { MANNER } from "../ai/openworld-traffic/traffic-constants.ts";
import { hypot2 } from "../kernel/physics-core.js";
import { holdsOnNotice, SEATS_NOTICE } from "../net/seats-codec.ts";
import { MAX_CARS } from "../scenes/fleet.ts";
import { MAX_ACTORS, type SeatTable } from "../scenes/seat-table.ts";
import type { DeformableCar } from "../vehicle/car.ts";
import { frontNeighbour, MAX_SEATS, SEAT_DRIVER } from "../vehicle/car-seats.ts";
import type { ActorPlace } from "./engine-openworld-law.ts";

/** What the crew of one of the city's vehicles at work says to a player who wants to ride along: `none` when its driver is nobody's crew and goes by his own nerve. */
export const CREW = { none: 0, takes: 1, refuses: 2 } as const;

/** What getting into a car the city drives asks of the city, on the machine that runs it; a guest's machine answers `driven` and `riders` only. */
export type CityWheel = {
  /** Whether one of the city's sits at the wheel of car `car`, and no player. */
  driven(car: number): boolean;
  /** The seats of car `car` the city's own passengers sit in (bit = seat). */
  riders(car: number): number;
  /** The nerve of the one at the wheel of `car`, into `out`. */
  nerve(car: number, out: Nerve): void;
  /** What the crew of `car` says to player `actor` (`CREW`). */
  crew(car: number, actor: number): number;
  /** Player `actor` has a gun in his hand, or did harm just now. */
  threat(actor: number): boolean;
  /** Whoever sits in `seat` of `car` comes out (`OpenWorldDirector.putOut`): the resident, -1 for none of the city's rows. */
  putOut(car: number, seat: number, how: number): number;
  /** How the one at the wheel drives (`MANNER`) for the next `seconds`. */
  behave(car: number, manner: number, seconds: number): void;
  /** Player `actor` staggers back along (dirX, dirZ). */
  shove(actor: number, dirX: number, dirZ: number): void;
  /** The law hears that player `actor` sat down in `seat` of car `car`, which was not his to take: at its wheel (somebody's car, or one of the law's own), or beside a cop. */
  crime(actor: number, car: number, seat: number): void;
  /** Whether a cop sees what happens at (x, z). */
  copSees(x: number, z: number): boolean;
  /** Resident `resident` goes for whoever stands at (x, z), if she is within `reach` m of him and on her feet. */
  goFor(resident: number, x: number, z: number, reach: number): void;
};

type TakeoverPorts = {
  cars(): readonly DeformableCar[];
  table: SeatTable;
  place(actor: number, out: ActorPlace): boolean;
  city: CityWheel;
};

/** Slower than this (m/s), a walk, a car's door can be opened from the street while somebody drives it. */
export const DRIVEN_MAX_SPEED = 1.5;
/** How much of the wheel (0 to 1) he has at the first pull, what the driver wins back a second, and when he has won though nobody let go (s). Tuned so that a few quick presses take it. */
const FIRST_GRIP = 0.35;
export const GRIP_LOST_PER_S = 0.25;
const FIGHT_SECONDS = 7;
/** Presses closer together (s) than this are one. */
const PRESS_GAP_S = 0.08;
/** He has let go of the door once he is this far (m) from the car's middle. */
const LET_GO_M = 4.2;
/** Seconds: a locked door stays locked, one who has made up his mind about a stranger keeps to it, one who drives off hurries. */
const LOCKED_S = 15;
const MINDED_S = 20;
const HURRIES_S = 6;
/** He sees somebody make for his door from this far (m), one with a gun from farther; not from behind his own seat by more than this (m). How often he looks (Hz), and how straight he must be walked up to (cosine). */
const NOTICE_M = 5;
const NOTICE_THREAT_M = 10;
const BLIND_BEHIND_M = 1.6;
const LOOKS_HZ = 5;
const STRAIGHT_AT = 0.9;
const COMING_SPEED = 0.5;
/** The nervous one is out of the car this long (s) after a stranger sat down, once it stands; one who tells him to get out waits this long for it, then walks away from it himself. */
const NERVOUS_S = 1.2;
const PATIENCE_S = 12;
/** A car this slow (m/s) stands. */
const STANDS_SPEED = 0.6;
/** One hauled out is up and may go for him after this long (s) if he is still within reach (m). */
const FISTS_S = 3;
const FISTS_REACH_M = 6;
/** How long (s) he stops for one who wants to get out. */
const LETS_OUT_S = 6;

const NONE = -1;
const ALL_RIDERS = (1 << MAX_SEATS) - 1;
const _nerve: Nerve = { aggression: 0, neuroticism: 0, thrill: 0, strength: 0 };
const _place: ActorPlace = { x: 0, y: 0, z: 0, heading: 0, velocityX: 0, velocityZ: 0 };

/**
 * Getting into a car one of the city's drives, at the machine that runs the cars: whether the driver gives it up, holds on to the wheel, locks the door or is gone before he is there, all by his character (`driver-nerve.ts`), the fight for the
 * wheel, the company he keeps with a player beside him, and what becomes of it once he is out.
 */
export class Takeovers {
  private readonly ports: TakeoverPorts;
  /** The seconds its frames have lasted, which everything here is timed by: the grip falls by the frames, so a press must count by them too, also where they run faster or slower than the wall's clock. */
  private clock = 0;
  /** Per player: the car he fights for (-1: none), how much of its wheel he has, what a press wins him, since when, and his last press. */
  private readonly fight = new Int8Array(MAX_ACTORS).fill(NONE);
  private readonly grip = new Float64Array(MAX_ACTORS);
  private readonly gain = new Float64Array(MAX_ACTORS);
  private readonly since = new Float64Array(MAX_ACTORS);
  private readonly pressed = new Float64Array(MAX_ACTORS);
  /** Per player: the resident he hauled out of a car, and when she goes for him (Infinity: she does not). */
  private readonly victim = new Int32Array(MAX_ACTORS).fill(NONE);
  private readonly fistsAt = new Float64Array(MAX_ACTORS).fill(Infinity);
  /** Per car: until when its doors are locked and its driver's mind is made up, whether players ride with the city's driver, and when he leaves it to them. */
  private readonly lockedUntil = new Float64Array(MAX_CARS);
  private readonly mindedUntil = new Float64Array(MAX_CARS);
  private readonly riding = new Uint8Array(MAX_CARS);
  private readonly leavesAt = new Float64Array(MAX_CARS).fill(Infinity);
  private looksIn = 0;

  constructor(ports: TakeoverPorts) {
    this.ports = ports;
  }

  /** How much of a wheel (0 to 1) player `actor` has, 0 while he fights for none. */
  gripOf(actor: number): number {
    return this.fight[actor]! === NONE ? 0 : this.grip[actor]!;
  }

  /** Whether the passengers' doors of `car` are locked to player `actor`. */
  isShut(actor: number, car: number): boolean {
    return this.isLocked(car) || this.ports.city.crew(car, actor) === CREW.refuses;
  }

  /** Whether player `actor` may ride with a crew at work in `car`: they mind only one who is a threat. */
  ridesWithCrew(actor: number, car: number): boolean {
    const { city } = this.ports;
    return city.crew(car, actor) === CREW.takes && !city.threat(actor);
  }

  private isLocked(car: number): boolean {
    return this.clock < this.lockedUntil[car]!;
  }

  /** Player `actor` pulls at the driver of `car`, from his door or from the seat beside him: `SEATS_NOTICE.none` once the driver is out of it, else how the fight stands (`holdsOn`), or that the door is locked. */
  pull(actor: number, car: number): number {
    if (this.fight[actor] === car) return this.press(actor, car);
    const seated = this.ports.table.carOf(actor) === car;
    if (!seated && this.isLocked(car)) return SEATS_NOTICE.locked;
    this.ports.city.nerve(car, _nerve);
    if (givesUp(_nerve, this.ports.city.threat(actor))) return this.win(actor, car, OUT_HOW.fled);
    const now = this.clock;
    this.fight[actor] = car;
    this.grip[actor] = FIRST_GRIP;
    this.gain[actor] = pressGain(_nerve);
    this.since[actor] = now;
    this.pressed[actor] = now;
    this.ports.city.behave(car, seated ? MANNER.fought : MANNER.stands, FIGHT_SECONDS);
    return holdsOnNotice(FIRST_GRIP);
  }

  private press(actor: number, car: number): number {
    const now = this.clock;
    if (now - this.pressed[actor]! >= PRESS_GAP_S) {
      this.pressed[actor] = now;
      this.grip[actor] = this.grip[actor]! + this.gain[actor]!;
    }
    return this.grip[actor]! >= 1 ? this.win(actor, car, OUT_HOW.pulled) : holdsOnNotice(this.grip[actor]!);
  }

  /** The driver is out of `car`, and whoever of the city's rode with him: it is the player's. The law hears of it when a cop sees it or the driver is one to call (it is after the car once she has); one with a temper goes for him (`settleScore`). */
  private win(actor: number, car: number, how: number): number {
    const { city } = this.ports;
    this.fight[actor] = NONE;
    city.nerve(car, _nerve);
    const riders = city.riders(car);
    for (let seat = 1; seat < MAX_SEATS; seat++) if ((riders & (1 << seat)) !== 0) city.putOut(car, seat, OUT_HOW.fled);
    this.victim[actor] = city.putOut(car, SEAT_DRIVER, how);
    this.fistsAt[actor] = how === OUT_HOW.pulled && goesForHim(_nerve) ? this.clock + FISTS_S : Infinity;
    const at = this.ports.cars()[car]!.group.position;
    if (callsPolice(_nerve) || city.copSees(at.x, at.z)) city.crime(actor, car, SEAT_DRIVER);
    this.leavesAt[car] = Infinity;
    return SEATS_NOTICE.none;
  }

  /** The driver kept his wheel: one at the door is shoved off it as the car leaves, one in the seat beside him is told to get out. */
  private lose(actor: number): void {
    const car = this.fight[actor]!;
    this.fight[actor] = NONE;
    if (this.ports.table.carOf(actor) === car) {
      this.sendsOut(car);
      return;
    }
    this.driveOff(car);
    const { position } = this.ports.cars()[car]!.group;
    if (!this.ports.place(actor, _place)) return;
    const awayX = _place.x - position.x;
    const awayZ = _place.z - position.z;
    const far = hypot2(awayX, awayZ);
    if (far > 0) this.ports.city.shove(actor, awayX / far, awayZ / far);
  }

  private driveOff(car: number): void {
    const now = this.clock;
    this.lockedUntil[car] = now + LOCKED_S;
    this.mindedUntil[car] = now + MINDED_S;
    this.ports.city.behave(car, MANNER.bolts, HURRIES_S);
  }

  private sendsOut(car: number): void {
    this.leavesAt[car] = this.clock + PATIENCE_S;
    this.ports.city.behave(car, MANNER.stands, 2 * PATIENCE_S);
  }

  /** Player `actor` has sat down in a passenger's seat of `car`, whose driver did not ask him to. */
  sitsIn(actor: number, car: number): void {
    const { city } = this.ports;
    this.riding[car] = 1;
    if (this.ridesWithCrew(actor, car)) return;
    city.nerve(car, _nerve);
    const company = companyOf(_nerve, city.threat(actor));
    if (company === COMPANY.sendsOut) this.sendsOut(car);
    else if (company === COMPANY.getsOut) {
      this.leavesAt[car] = this.clock + NERVOUS_S;
      city.behave(car, MANNER.stands, PATIENCE_S);
    }
  }

  /** A passenger of car `car` wants to get out while it drives: its driver stops for him. */
  letOut(car: number): void {
    this.ports.city.behave(car, MANNER.stands, LETS_OUT_S);
  }

  /** Car `from` drives on as car `to`: who rides in it, who fights for its wheel and what its driver has made up his mind to go with it. */
  follow(from: number, to: number): void {
    this.riding[to] = this.riding[from]!;
    this.leavesAt[to] = this.leavesAt[from]!;
    this.lockedUntil[to] = this.lockedUntil[from]!;
    this.mindedUntil[to] = this.mindedUntil[from]!;
    this.riding[from] = 0;
    this.leavesAt[from] = Infinity;
    this.lockedUntil[from] = 0;
    this.mindedUntil[from] = 0;
    let waits = this.leavesAt[to]! < Infinity;
    for (let actor = 0; actor < MAX_ACTORS; actor++) {
      if (this.fight[actor] !== from) continue;
      this.fight[actor] = to;
      waits = true;
    }
    if (waits) this.ports.city.behave(to, MANNER.stands, 2 * PATIENCE_S);
  }

  /** A player is at the wheel of `car`. */
  driven(car: number): void {
    this.riding[car] = 0;
    this.leavesAt[car] = Infinity;
  }

  /** Nobody fights for anything and nobody rides (the open world was left or began again). */
  clear(): void {
    this.fight.fill(NONE);
    this.victim.fill(NONE);
    this.fistsAt.fill(Infinity);
    this.lockedUntil.fill(0);
    this.mindedUntil.fill(0);
    this.riding.fill(0);
    this.leavesAt.fill(Infinity);
  }

  /** Once a frame at the authority. */
  frame(dt: number): void {
    this.clock += dt;
    const now = this.clock;
    for (let actor = 0; actor < MAX_ACTORS; actor++) {
      if (this.fight[actor]! !== NONE) this.tendFight(actor, now, dt);
      if (now >= this.fistsAt[actor]!) this.settleScore(actor);
    }
    for (let car = 0; car < MAX_CARS; car++) if (this.riding[car] === 1) this.tendRide(car, now);
    this.looksIn -= dt;
    if (this.looksIn > 0) return;
    this.looksIn = 1 / LOOKS_HZ;
    for (let actor = 0; actor < MAX_ACTORS; actor++) if (this.fight[actor]! === NONE && this.ports.place(actor, _place)) this.lookOut(actor, now);
  }

  private tendFight(actor: number, now: number, dt: number): void {
    const car = this.fight[actor]!;
    const body = this.ports.cars()[car];
    if (body === undefined || !this.ports.city.driven(car)) {
      this.fight[actor] = NONE;
      return;
    }
    const seated = this.ports.table.carOf(actor) === car;
    const { position } = body.group;
    if (!seated && (!this.ports.place(actor, _place) || hypot2(_place.x - position.x, _place.z - position.z) > LET_GO_M)) {
      this.fight[actor] = NONE;
      this.driveOff(car);
      return;
    }
    this.grip[actor] = this.grip[actor]! - GRIP_LOST_PER_S * dt;
    if (this.grip[actor]! <= 0 || now - this.since[actor]! > FIGHT_SECONDS) this.lose(actor);
  }

  /** The ride goes on while a player sits in it and the city's driver at its wheel; one who will not have him leaves the car to him once it stands. */
  private tendRide(car: number, now: number): void {
    const { city, table } = this.ports;
    if (table.takenMask(car) === 0 || !city.driven(car)) {
      this.riding[car] = 0;
      if (this.leavesAt[car]! < Infinity) city.behave(car, MANNER.usual, 0);
      this.leavesAt[car] = Infinity;
      return;
    }
    if (now < this.leavesAt[car]! || this.ports.cars()[car]!.velocity.length() > STANDS_SPEED) return;
    this.leavesAt[car] = Infinity;
    const player = table.holderOf(car, frontNeighbour(SEAT_DRIVER));
    const actor = player >= 0 ? player : this.anyIn(car);
    if (actor >= 0) this.win(actor, car, OUT_HOW.fled);
  }

  private anyIn(car: number): number {
    const mask = this.ports.table.takenMask(car) & ALL_RIDERS;
    for (let seat = 1; seat < MAX_SEATS; seat++) if ((mask & (1 << seat)) !== 0) return this.ports.table.holderOf(car, seat);
    return NONE;
  }

  /** She goes for him if he is still there. */
  private settleScore(actor: number): void {
    this.fistsAt[actor] = Infinity;
    if (this.ports.place(actor, _place)) this.ports.city.goFor(this.victim[actor]!, _place.x, _place.z, FISTS_REACH_M);
  }

  /** The drivers who see player `actor` (at `_place`) make for their doors make up their minds, once each: some lock them, some are off, whatever the light says. */
  private lookOut(actor: number, now: number): void {
    const { city } = this.ports;
    const threat = city.threat(actor);
    const reach = threat ? NOTICE_THREAT_M : NOTICE_M;
    const cars = this.ports.cars();
    for (let car = 0; car < cars.length; car++) {
      const body = cars[car]!;
      const { position } = body.group;
      if (now < this.mindedUntil[car]! || body.stored || hypot2(position.x - _place.x, position.z - _place.z) > reach || body.velocity.length() > DRIVEN_MAX_SPEED || !city.driven(car)) continue;
      if (this.riding[car] === 1 || !seesComing(body, threat) || this.ridesWithCrew(actor, car)) continue;
      this.mindedUntil[car] = now + MINDED_S;
      city.nerve(car, _nerve);
      const wary = waryOf(_nerve, threat);
      if (wary === WARY.leaves) this.driveOff(car);
      else if (wary === WARY.locks) this.lockedUntil[car] = now + LOCKED_S;
    }
  }
}

/** Whether the driver of `body` sees the player at `_place` make for him: not from behind, and only one who walks straight at the car or is a threat to anybody. */
function seesComing(body: DeformableCar, threat: boolean): boolean {
  const { position, quaternion } = body.group;
  const toX = position.x - _place.x;
  const toZ = position.z - _place.z;
  // The car's forward axis (+z), turned by its quaternion.
  const aheadX = 2 * (quaternion.x * quaternion.z + quaternion.w * quaternion.y);
  const aheadZ = 1 - 2 * (quaternion.x * quaternion.x + quaternion.y * quaternion.y);
  if (toX * aheadX + toZ * aheadZ > BLIND_BEHIND_M) return false;
  if (threat) return true;
  const speed = hypot2(_place.velocityX, _place.velocityZ);
  const far = hypot2(toX, toZ);
  return speed > COMING_SPEED && _place.velocityX * toX + _place.velocityZ * toZ > STRAIGHT_AT * speed * far;
}
