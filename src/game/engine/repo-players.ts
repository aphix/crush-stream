import { residentFirstName } from "../ai/civilians/civilian-mood.ts";
import { EVENT_KIND, EVENT_TRIPLE, PURPOSE, RESIDENT_INT, RESIDENT_INT_STRIDE } from "../ai/civilians/civilian-constants.ts";
import type { CityState } from "../ai/civilians/civilian-state.ts";
import { detCos, detSin, hypot2 } from "../kernel/physics-core.js";
import { MAX_CARS } from "../scenes/fleet.ts";
import { HELD, heldItem, isWeapon } from "../world/openworld/held-items.ts";

/** The players and their cars as Rita Repo has to know them, on the machine that runs the cars; `myCar` and `give` are this machine's own player. */
export type PlayersCars = {
  /** The car actor `actor` last drove, -1 for none (he is not in the room). */
  lastDrivenBy(actor: number): number;
  /** Where he stands and which way he looks; false while he sits in a car. */
  onFootAt(actor: number, out: PlayerSpot): boolean;
  holds(actor: number): number;
  /** Somebody sits at the wheel of car `car`. */
  isDriven(car: number): boolean;
  /** The car this machine's player has left standing, -1 while he sits in it. */
  myCar(): number;
  /** What is in his hand goes to whoever he owes it: what it was. */
  give(): number;
};

/** What she asks of the street: the police after him, and what stands between him and his car. */
export type StreetView = {
  isChased(actor: number, car: number): boolean;
  isWallBetween(x0: number, z0: number, x1: number, z1: number): boolean;
};

type PlayerSpot = { x: number; z: number; heading: number };
type Cars = readonly { readonly group: { readonly position: { readonly x: number; readonly z: number } } }[];

/** She tows a player's car only before his eyes: this near (m), ahead of him, no wall between. */
const IN_SIGHT_M = 60;
/** After that many game days again, and not in a player's first real seconds in a city. */
const EVERY_DAYS = 3;
const SETTLING_IN_S = 300;
const BETWEEN_HONKS_S = 0.7;
/** What he had in his hand this near (m) his car at her lot is what he brings her. */
const BRINGS_M = 10;

/** How he got his car back; `dropped`: it came off the hook by itself and stands somewhere in the street. */
export const GOT_BACK = { offTheHook: 0, tookIt: 1, paid: 2, nobodyThere: 3, dropped: 4 } as const;

/** On the machine that runs the cars: whose car Rita may tow, and how its driver gets it back. */
export class PlayersTows {
  private readonly players: PlayersCars;
  private readonly street: StreetView;
  private readonly cars: () => Cars;
  /** Per actor: for how long (s) he has been in this city with a car of his. */
  private readonly hereFor = new Float64Array(MAX_CARS);
  private uncounted = 0;
  private lastDay = -Infinity;
  private honksLeft = 0;
  private honkIn = 0;
  private readonly broughtBy = new Int32Array(MAX_CARS).fill(HELD.none);
  private readonly spot: PlayerSpot = { x: 0, z: 0, heading: 0 };

  constructor(players: PlayersCars, street: StreetView, cars: () => Cars) {
    this.players = players;
    this.street = street;
    this.cars = cars;
  }

  /** Once a step: whether Rita honks now; twice once his car is on her hook. */
  honks(dt: number): boolean {
    this.uncounted += dt;
    if (this.uncounted >= 1) this.count();
    if (this.honksLeft === 0) return false;
    this.honkIn -= dt;
    if (this.honkIn > 0) return false;
    this.honkIn = BETWEEN_HONKS_S;
    this.honksLeft--;
    return true;
  }

  private count(): void {
    for (let actor = 0; actor < MAX_CARS; actor++) this.hereFor[actor] = this.players.lastDrivenBy(actor) < 0 ? 0 : this.hereFor[actor]! + this.uncounted;
    this.uncounted = 0;
  }

  /** A player's car she may set out for on game day `day`, -1 for none. `isFit`: badly parked and nobody's business but hers; `isInKept`: in a space somebody keeps for himself, which does not wait its three days. */
  pick(day: number, isFit: (car: number) => boolean, isInKept: (car: number) => boolean): number {
    const isTime = day >= this.lastDay + EVERY_DAYS;
    for (let actor = 0; actor < MAX_CARS; actor++) {
      const car = this.players.lastDrivenBy(actor);
      if (car >= 0 && this.hereFor[actor]! >= SETTLING_IN_S && this.watches(actor, car) && !this.street.isChased(actor, car) && isFit(car) && (isTime || isInKept(car))) return car;
    }
    return -1;
  }

  /** Whether the player whose car `car` is still has it before his eyes, and no police after him. */
  isWatched(car: number): boolean {
    const actor = this.driverOf(car);
    return actor >= 0 && this.watches(actor, car) && !this.street.isChased(actor, car);
  }

  isChased(car: number): boolean {
    const actor = this.driverOf(car);
    return actor >= 0 && this.street.isChased(actor, car);
  }

  hooked(day: number): void {
    this.lastDay = day;
    this.honksLeft = 2;
    this.honkIn = 0;
  }

  /** While car `car` stands at her lot: what its driver has in his hand as he comes for it. */
  lookOut(car: number): void {
    const actor = this.driverOf(car);
    const { x, z } = this.cars()[car]!.group.position;
    if (actor >= 0 && this.players.onFootAt(actor, this.spot) && hypot2(this.spot.x - x, this.spot.z - z) < BRINGS_M) this.broughtBy[car] = this.players.holds(actor);
  }

  /** He sits in car `car` at the lot, `isThere`: she is, too. She takes whatever he has brought but a weapon. */
  gotBack(car: number, isThere: boolean): number {
    const held = this.broughtBy[car]!;
    this.broughtBy[car] = HELD.none;
    if (!isThere) return GOT_BACK.nobodyThere;
    return !isWeapon(held) ? GOT_BACK.paid : GOT_BACK.tookIt;
  }

  driverOf(car: number): number {
    for (let actor = 0; actor < MAX_CARS; actor++) if (this.players.lastDrivenBy(actor) === car) return actor;
    return -1;
  }

  private watches(actor: number, car: number): boolean {
    const { spot } = this;
    if (!this.players.onFootAt(actor, spot)) return false;
    const { x, z } = this.cars()[car]!.group.position;
    const dx = x - spot.x;
    const dz = z - spot.z;
    return hypot2(dx, dz) < IN_SIGHT_M && dx * detSin(spot.heading) + dz * detCos(spot.heading) > 0 && !this.street.isWallBetween(spot.x, spot.z, x, z);
  }
}

/** The subject of a `repoBack` event: `car` was got back `how`. */
export const backSubject = (car: number, how: number): number => how * MAX_CARS + car;

/** Whether `resident` is at Rita's lot as whoever runs it, at `tick`. */
export function isAtHerLot(state: CityState, resident: number, tick: number): boolean {
  const base = resident * RESIDENT_INT_STRIDE;
  return resident >= 0 && state.ints[base + RESIDENT_INT.legPurpose] === PURPOSE.repoLot && tick >= state.ints[base + RESIDENT_INT.arriveTick]!;
}

/** Back where his car stood this near (m), and the car no nearer than that far, he is told who has it; once each time he comes. */
const MISSES_M = 8;
const GONE_M = 15;
/** Told what is older than this (s) he would wonder what it was about. */
const LATE_SECONDS = 4;
const NEIGHBOR = { name: "A neighbor", line: "Your car? Rita Repo has it, at her lot on 9th Street. Bring her something." } as const;

/** On every machine: what Rita calls to this machine's player about his car, and what he hears where it stood. */
export class RepoWords {
  private readonly players: PlayersCars;
  private read = -Infinity;
  private car = -1;
  private stoodX = 0;
  private stoodZ = 0;
  private isTold = true;
  private line: { name: string; line: string } | null = null;

  constructor(players: PlayersCars) {
    this.players = players;
  }

  /** Once a frame. (x, z): where he is; `rita`: whoever drives her truck or minds her lot; `keeperAt`: who keeps the parking space there for himself, -1 for nobody. */
  frame(log: Float64Array, seconds: number, state: CityState, rita: number, cars: Cars, x: number, z: number, keeperAt: (x: number, z: number) => number): void {
    const newest = log.length === 0 ? -Infinity : log[log.length - 1]!;
    // Another city's clock.
    if (newest < this.read) {
      this.read = -Infinity;
      this.car = -1;
    }
    for (let at = log.length - EVENT_TRIPLE; at >= 0 && log[at + 2]! > this.read; at -= EVENT_TRIPLE) if (seconds - log[at + 2]! < LATE_SECONDS) this.hear(log[at]!, log[at + 1]!, state, rita, cars, keeperAt);
    this.read = newest;
    this.miss(cars, x, z);
  }

  /** What there is to tell him, once; null for nothing. */
  take(): { name: string; line: string } | null {
    const { line } = this;
    this.line = null;
    return line;
  }

  private hear(kind: number, subject: number, state: CityState, rita: number, cars: Cars, keeperAt: (x: number, z: number) => number): void {
    const name = rita < 0 ? "Rita" : residentFirstName(state, rita);
    if (kind === EVENT_KIND.repoCar && subject === this.players.myCar()) {
      const { x, z } = cars[subject]!.group.position;
      this.car = subject;
      this.stoodX = x;
      this.stoodZ = z;
      this.isTold = true;
      const keeper = keeperAt(x, z);
      const why = keeper < 0 ? "You call that parking?" : `That's ${residentFirstName(state, keeper)}'s spot!`;
      this.line = { name, line: `${why} It's mine till you pay. My lot, 9th Street!` };
    } else if (kind === EVENT_KIND.repoBack && subject % MAX_CARS === this.car) {
      this.car = -1;
      const how = Math.floor(subject / MAX_CARS);
      if (how === GOT_BACK.paid) {
        const given = this.players.give();
        this.line = { name, line: given === HELD.none ? "All right, we're even." : `${heldItem(given).name}, for me? All right, we're even.` };
      } else if (how === GOT_BACK.tookIt || how === GOT_BACK.offTheHook) this.line = { name, line: how === GOT_BACK.offTheHook ? "Hey! That's my tow!" : "Hey! You owe me for that!" };
    }
  }

  private miss(cars: Cars, x: number, z: number): void {
    if (this.car < 0) return;
    const { position } = cars[this.car]!.group;
    const metres = hypot2(x - this.stoodX, z - this.stoodZ);
    if (metres > 2 * MISSES_M) this.isTold = false;
    else if (!this.isTold && metres < MISSES_M && hypot2(position.x - this.stoodX, position.z - this.stoodZ) > GONE_M) {
      this.isTold = true;
      this.line = NEIGHBOR;
    }
  }
}
