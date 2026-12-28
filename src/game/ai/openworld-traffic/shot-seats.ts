import { MAX_CARS } from "../../scenes/fleet.ts";
import { MAX_SEATS, SEAT_DRIVER } from "../../vehicle/car-seats.ts";
import { BARRIER } from "../../vehicle/seat-body.ts";
import { WHEEL } from "./shot-wheel.ts";
import { NEXT_OUT_SECONDS } from "./traffic-constants.ts";

/** What one ray does to somebody in a seat, by gun, in the head and in the body: at 1 in all he slumps, under it he is grazed. `sheet`: the share of it left behind a door, a pillar or the roof (glass takes nothing). */
const WOUND = {
  Pistol: { head: 1, body: 0.55, sheet: 0.5 },
  Shotgun: { head: 0.4, body: 0.2, sheet: 0.3 },
  Rifle: { head: 1, body: 1, sheet: 0.8 },
} as const;

/** The wound (1 in all is a slump) a ray of the gun named `gun` gives behind `barrier`. */
export function woundOf(gun: string, head: boolean, barrier: number): number {
  const row = gun in WOUND ? WOUND[gun as keyof typeof WOUND] : WOUND.Pistol;
  return (head ? row.head : row.body) * (barrier === BARRIER.sheet ? row.sheet : 1);
}

/** How a shot leaves somebody in a seat. */
export const SHOT = { well: 0, ducked: 1, fleeing: 2, slumped: 3 } as const;
/** What a driver does when he is shot at: makes off at once; ducks and stops, and then makes off; or, on duty, ducks and then goes on with it. */
export const TEMPER = { bolts: 0, ducks: 1, stays: 2 } as const;

/** Grazed, he keeps his head down with the car stopped this long (s), then makes off; a driver who makes off drives scared this long. */
const DUCK_SECONDS = 4;
const FLEE_SECONDS = 25;
/** With somebody slumped beside him he drives this long (s) before he pulls up to help. */
const CARRY_SECONDS = 9;
/** A car under this speed (m/s) stands; under the other one people get out of it. */
const STANDS = 0.4;
const STEP_OUT_SPEED = 2.5;
/** Out of a car whose driver has slumped the first gets this long (s) after it. */
const FIRST_OUT_SECONDS = 1;
/** The slumped one is out on the ground once the car has stood this long (s), or this long after the shot if it only creeps by then. */
const FALLS_OUT_SECONDS = 4;
const CREEP_SECONDS = 20;
/** A slumped driver the crash threw out of the car is a casualty where he lies this long (s) after it. */
const LANDS_SECONDS = 2;
/** A foot stuck on the gas slides off it after this long (s). */
const STUCK_FOOT_SECONDS = 6;

/** What the shot-at need of the city; asked at the authority only. */
type ShotSeatPorts = {
  /** Somebody of the city's (no player) is in the seat. */
  inSeat(car: number, seat: number): boolean;
  /** A crash threw the driver out of the car. */
  thrownOut(car: number): boolean;
  /** The car's speed (m/s); -1 when it is not on the streets. */
  speedOf(car: number): number;
  /** Has car `car` driven as `WHEEL` says, running from (x, z); false when it is on no trip. */
  takeWheel(car: number, wheel: number, x: number, z: number): boolean;
  /** Puts whoever is in the seat out by its door. */
  putOut(car: number, seat: number, how: "fled" | "fell"): void;
  /** `seat` of `car` is in state `SHOT` from now on: for every machine. */
  tell(car: number, seat: number, state: number): void;
};

/**
 * Those shot at in a car, at the authority: what a wound does to him, how the car is driven after it and how each gets out. Everybody in it ducks. Grazed, a driver ducks and stops or makes off, by character;
 * slumped, his car rolls on without him until it stands, the others flee it and he falls out of it, a casualty like anyone shot in the street.
 */
export class ShotSeats {
  private readonly ports: ShotSeatPorts;
  private readonly wound = new Float32Array(MAX_CARS * MAX_SEATS);
  private readonly state = new Uint8Array(MAX_CARS * MAX_SEATS);
  private readonly since = new Float64Array(MAX_CARS * MAX_SEATS);
  /** Per car: how many of its seats are not well, how long (s) it has stood, and where the last shot came from. */
  private readonly busy = new Uint8Array(MAX_CARS);
  private readonly stood = new Float64Array(MAX_CARS);
  private readonly thrownFor = new Float64Array(MAX_CARS);
  private readonly fromX = new Float64Array(MAX_CARS);
  private readonly fromZ = new Float64Array(MAX_CARS);
  /** Per car, its driver's `TEMPER`. */
  private readonly temper = new Uint8Array(MAX_CARS);
  private seconds = 0;

  constructor(ports: ShotSeatPorts) {
    this.ports = ports;
  }

  /** How `seat` of `car` is (`SHOT`). */
  stateOf(car: number, seat: number): number {
    return this.state[car * MAX_SEATS + seat]!;
  }

  /** Another machine ran the city until now, and `seat` of `car` is in state `state` there: from here on it is this one's. */
  adopt(car: number, seat: number, state: number, seconds: number): void {
    const at = car * MAX_SEATS + seat;
    if (this.state[at] === SHOT.well && state !== SHOT.well) this.busy[car] = this.busy[car]! + 1;
    this.state[at] = state;
    this.since[at] = seconds;
  }

  /** The city is made anew: nobody has been shot at. */
  reset(): void {
    this.state.fill(SHOT.well);
    this.wound.fill(0);
    this.busy.fill(0);
  }

  /** A bullet from (x, z) gives whoever is in `seat` of `car`, whose driver is of `temper`, the wound `wound`. True when it makes him slump. */
  hit(car: number, seat: number, wound: number, temper: number, x: number, z: number): boolean {
    const at = car * MAX_SEATS + seat;
    if (this.state[at] === SHOT.slumped) return false;
    this.temper[car] = temper;
    this.fromX[car] = x;
    this.fromZ[car] = z;
    this.wound[at] = this.wound[at]! + wound;
    if (this.wound[at]! >= 1) {
      this.set(car, seat, SHOT.slumped);
      this.stood[car] = 0;
      // His foot is on the gas or off it as he was hit: told by the car and the second, so no draw is spent on it.
      if (seat === SEAT_DRIVER) this.ports.takeWheel(car, (car + Math.floor(this.seconds)) % 3 === 0 ? WHEEL.stuck : WHEEL.limp, x, z);
    }
    // The others first: a driver who runs from a parked car leaves them in it, and they are looked after as long as they are ducked.
    for (let other = SEAT_DRIVER + 1; other < MAX_SEATS; other++) if (this.stateOf(car, other) === SHOT.well && this.ports.inSeat(car, other)) this.set(car, other, SHOT.ducked);
    this.scareDriver(car);
    return this.state[at] === SHOT.slumped;
  }

  /** A step of `dt` s at crowd second `seconds`. */
  step(seconds: number, dt: number): void {
    this.seconds = seconds;
    for (let car = 0; car < MAX_CARS; car++) if (this.busy[car] !== 0) this.tend(car, dt);
  }

  private tend(car: number, dt: number): void {
    const { ports } = this;
    const speed = ports.speedOf(car);
    const thrown = this.stateOf(car, SEAT_DRIVER) === SHOT.slumped && ports.thrownOut(car);
    this.thrownFor[car] = thrown ? this.thrownFor[car]! + dt : 0;
    for (let seat = 0; seat < MAX_SEATS; seat++) {
      if (this.stateOf(car, seat) !== SHOT.well && (speed < 0 || !(ports.inSeat(car, seat) || (thrown && seat === SEAT_DRIVER)))) this.set(car, seat, SHOT.well);
    }
    if (this.busy[car] === 0) return;
    this.stood[car] = speed < STANDS ? this.stood[car]! + dt : 0;
    // Slumped at the wheel, thrown out, or run off on foot: nobody drives it.
    if (this.stateOf(car, SEAT_DRIVER) === SHOT.slumped || !ports.inSeat(car, SEAT_DRIVER)) this.tendAdrift(car, speed);
    else this.tendDriven(car);
  }

  /** Nobody drives it any more. */
  private tendAdrift(car: number, speed: number): void {
    const age = this.seconds - this.since[car * MAX_SEATS]!;
    if (age > STUCK_FOOT_SECONDS) this.ports.takeWheel(car, WHEEL.limp, this.fromX[car]!, this.fromZ[car]!);
    if (this.thrownFor[car]! > LANDS_SECONDS) this.leave(car, SEAT_DRIVER, "fell");
    if (speed > STEP_OUT_SPEED) return;
    for (let seat = SEAT_DRIVER + 1; seat < MAX_SEATS; seat++) {
      if (this.stateOf(car, seat) !== SHOT.slumped && age > FIRST_OUT_SECONDS + NEXT_OUT_SECONDS * seat && this.ports.inSeat(car, seat)) this.leave(car, seat, "fled");
    }
    if (this.stood[car]! < FALLS_OUT_SECONDS && age < CREEP_SECONDS) return;
    // The driver last: with him gone the car is nobody's.
    for (let seat = MAX_SEATS - 1; seat >= SEAT_DRIVER; seat--) if (this.stateOf(car, seat) === SHOT.slumped) this.leave(car, seat, "fell");
  }

  /** The driver still can: he keeps down, makes off, and pulls up for one who has slumped. */
  private tendDriven(car: number): void {
    const driver = this.stateOf(car, SEAT_DRIVER);
    const age = this.seconds - this.since[car * MAX_SEATS]!;
    let slumped = -1;
    for (let seat = SEAT_DRIVER + 1; seat < MAX_SEATS; seat++) if (this.stateOf(car, seat) === SHOT.slumped) slumped = seat;
    if (driver === SHOT.ducked && age > DUCK_SECONDS) {
      if (slumped < 0 && this.temper[car] === TEMPER.stays) this.calm(car);
      else if (slumped < 0) this.makeOff(car);
      else if (this.stood[car]! > FIRST_OUT_SECONDS) this.leave(car, slumped, "fell");
      return;
    }
    if (driver === SHOT.fleeing && slumped >= 0 && age > CARRY_SECONDS) {
      this.set(car, SEAT_DRIVER, SHOT.ducked);
      this.ports.takeWheel(car, WHEEL.stop, this.fromX[car]!, this.fromZ[car]!);
      return;
    }
    if (driver === SHOT.fleeing && age > FLEE_SECONDS) this.calm(car);
    else if (driver === SHOT.well && slumped < 0) this.calm(car);
  }

  private scareDriver(car: number): void {
    const now = this.stateOf(car, SEAT_DRIVER);
    if (now === SHOT.slumped || !this.ports.inSeat(car, SEAT_DRIVER)) return;
    if (this.temper[car] === TEMPER.bolts) this.makeOff(car);
    else if (now !== SHOT.fleeing) {
      this.set(car, SEAT_DRIVER, SHOT.ducked);
      this.ports.takeWheel(car, WHEEL.stop, this.fromX[car]!, this.fromZ[car]!);
    }
  }

  /** The driver floors it away from the shot; out of a car that is on no trip he runs on foot. */
  private makeOff(car: number): void {
    if (this.stateOf(car, SEAT_DRIVER) !== SHOT.fleeing) this.set(car, SEAT_DRIVER, SHOT.fleeing);
    if (!this.ports.takeWheel(car, WHEEL.flee, this.fromX[car]!, this.fromZ[car]!)) this.leave(car, SEAT_DRIVER, "fled");
  }

  /** It is over: they sit up, and he drives on as before. A graze is forgotten with it, since the seat may be another's the next time. */
  private calm(car: number): void {
    for (let seat = 0; seat < MAX_SEATS; seat++) if (this.stateOf(car, seat) !== SHOT.well) this.set(car, seat, SHOT.well);
    this.ports.takeWheel(car, WHEEL.his, 0, 0);
  }

  private leave(car: number, seat: number, how: "fled" | "fell"): void {
    // Well again before he is out: the seat's next occupant starts unhurt.
    this.set(car, seat, SHOT.well);
    this.ports.putOut(car, seat, how);
  }

  private set(car: number, seat: number, state: number): void {
    const at = car * MAX_SEATS + seat;
    const was = this.state[at]!;
    this.since[at] = this.seconds;
    if (state === SHOT.well) this.wound[at] = 0;
    if (was === state) return;
    this.state[at] = state;
    this.busy[car] = this.busy[car]! + Number(state !== SHOT.well) - Number(was !== SHOT.well);
    this.ports.tell(car, seat, state);
  }
}
