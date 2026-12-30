import { EVENT_KIND, EVENT_TRIPLE } from "../ai/civilians/civilian-constants.ts";
import type { LookRay } from "../ai/civilians/civilian-look.ts";
import { SHOT } from "../ai/openworld-traffic/shot-seats.ts";
import { clamp01 } from "../kernel/scalar.ts";
import { MAX_CARS } from "../scenes/fleet.ts";
import { MAX_SEATS } from "../vehicle/car-seats.ts";
import type { DeformableCar } from "../vehicle/car.ts";
import { BARRIER, BEARING, isSheetAt, NO_BEARING, seatMet, type CarRay, type SeatMeeting } from "../vehicle/seat-body.ts";

/** An event's subject is the car's index times this, plus the seat times `STATES`, plus how whoever sits there is (`SHOT`). */
const STATES = Object.keys(SHOT).length;
const PER_CAR = MAX_SEATS * STATES;
/** How long (s) somebody takes to go down in the seat, or up again. */
const BEARING_SECONDS = 0.35;
/** A ray that passes a car's middle farther off than this (m) meets nobody in it. */
const CAR_REACH = 2.6;

/** What a ray asks of a car: where it is, its cabin's frame (world matrix current) and its body. */
type CabinOnRoad = Pick<DeformableCar, "group" | "interior" | "style">;

const bearingOfState = (state: number): number => (state === SHOT.ducked ? BEARING.ducked : state === SHOT.slumped ? BEARING.slumped : BEARING.upright);

/** Those shot at in cars, as every machine has them from the crowd's log (`EVENT_KIND.shotInCar`), and whom in a car a bullet meets. */
export class SeatsShotAt {
  /** By car and seat: how whoever sits there is (`SHOT`), how he held himself before, and since when (crowd seconds). */
  private readonly state = new Uint8Array(MAX_CARS * MAX_SEATS);
  private readonly before = new Uint8Array(MAX_CARS * MAX_SEATS);
  private readonly since = new Float64Array(MAX_CARS * MAX_SEATS).fill(-Infinity);
  private seconds = 0;
  /** The crowd second of the newest event read. */
  private read = -Infinity;
  private readonly ray: CarRay = { x: 0, y: 0, z: 0, dirX: 0, dirY: 0, dirZ: 0 };
  private readonly bearings = new Int8Array(MAX_SEATS);
  private readonly sizes = new Float32Array(MAX_SEATS);
  private readonly seat: SeatMeeting = { seat: -1, head: false, along: Infinity };
  /** Whom the last `meet` met: the car (-1: nobody), the seat, whether in the head, and how far along the ray (m). */
  readonly met = { car: -1, seat: -1, head: false, along: Infinity };

  static subject(car: number, seat: number, state: number): number {
    return car * PER_CAR + seat * STATES + state;
  }

  /** Reads what `log` has gained by crowd second `seconds`. The log drops its oldest when it is full, so it is read back from its end. */
  hear(log: Float64Array, seconds: number): void {
    this.seconds = seconds;
    let from = log.length;
    while (from >= EVENT_TRIPLE && log[from - 1]! > this.read) from -= EVENT_TRIPLE;
    // Those of the very second last read again: one more may have come in it, and the rest change nothing.
    while (from >= EVENT_TRIPLE && log[from - 1]! === this.read) from -= EVENT_TRIPLE;
    for (; from < log.length; from += EVENT_TRIPLE) {
      this.read = log[from + 2]!;
      if (log[from] === EVENT_KIND.shotInCar) this.note(log[from + 1]!, log[from + 2]!);
    }
  }

  private note(subject: number, seconds: number): void {
    const at = Math.floor(subject / STATES);
    const state = subject % STATES;
    if (at >= this.state.length || this.state[at] === state) return;
    this.before[at] = bearingOfState(this.state[at]!);
    this.state[at] = state;
    this.since[at] = seconds;
  }

  /** How whoever sits in `seat` of `car` holds himself now (`BEARING`), on his way down into it or up out of it. */
  bearingOf(car: number, seat: number): number {
    const at = car * MAX_SEATS + seat;
    const bearing = bearingOfState(this.state[at]!);
    return bearing === BEARING.upright && this.shareOf(car, seat) > 0 ? this.before[at]! : bearing;
  }

  /** How far (0 to 1) he is into it. */
  shareOf(car: number, seat: number): number {
    const at = car * MAX_SEATS + seat;
    const gone = clamp01((this.seconds - this.since[at]!) / BEARING_SECONDS);
    return bearingOfState(this.state[at]!) === BEARING.upright ? (this.before[at] === BEARING.upright ? 0 : 1 - gone) : gone;
  }

  /** Tells every seat whose occupant is in any state but well, for a machine that takes the city over, or for somebody who joins: a full log has dropped what was told long ago. */
  eachNotWell(tell: (car: number, seat: number, state: number) => void): void {
    for (let at = 0; at < this.state.length; at++) if (this.state[at] !== SHOT.well) tell(Math.floor(at / MAX_SEATS), at % MAX_SEATS, this.state[at]!);
  }

  /** Into `met`: the first of those in the seats of `cars` (`sizeIn`: how big whoever of the city's sits there is to a grown-up, 0 for nobody) whom `ray` passes through within `reach` m, whatever of the car is before him. */
  meet(cars: readonly CabinOnRoad[], ray: LookRay, reach: number, sizeIn: (car: number, seat: number) => number): void {
    const { met } = this;
    met.car = -1;
    met.along = reach;
    for (let car = 0; car < cars.length && car < MAX_CARS; car++) {
      const at = cars[car]!.group.position;
      const dx = at.x - ray.eyeX;
      const dy = at.y - ray.eyeY;
      const dz = at.z - ray.eyeZ;
      const along = dx * ray.dirX + dy * ray.dirY + dz * ray.dirZ;
      if (along < -CAR_REACH || along > met.along + CAR_REACH || dx * dx + dy * dy + dz * dz - along * along > CAR_REACH * CAR_REACH) continue;
      let anyone = false;
      for (let seat = 0; seat < MAX_SEATS; seat++) {
        const size = sizeIn(car, seat);
        const inIt = size > 0;
        anyone ||= inIt;
        this.sizes[seat] = size;
        this.bearings[seat] = inIt ? bearingOfState(this.state[car * MAX_SEATS + seat]!) : NO_BEARING;
      }
      if (!anyone) continue;
      this.intoCar(cars[car]!, ray);
      if (seatMet(cars[car]!.style, this.ray, this.bearings, this.sizes, met.along, this.seat).seat < 0) continue;
      met.car = car;
      met.seat = this.seat.seat;
      met.head = this.seat.head;
      met.along = this.seat.along;
    }
  }

  /** What stands before the one met, when the ray first meets his car `along` m on at a pane (`pane`) or at its body: glass, sheet metal, or a part no bullet comes through. */
  barrier(cars: readonly CabinOnRoad[], ray: LookRay, along: number, pane: boolean): number {
    if (pane) return BARRIER.glass;
    const car = cars[this.met.car]!;
    this.intoCar(car, ray);
    const { x, y, z, dirX, dirY, dirZ } = this.ray;
    return isSheetAt(car.style, this.met.seat, x + dirX * along, y + dirY * along, z + dirZ * along) ? BARRIER.sheet : BARRIER.solid;
  }

  /** `ray` in the frame of `car`'s cabin, into `this.ray`. */
  private intoCar(car: CabinOnRoad, ray: LookRay): void {
    const m = car.interior.matrixWorld.elements;
    const dx = ray.eyeX - m[12]!;
    const dy = ray.eyeY - m[13]!;
    const dz = ray.eyeZ - m[14]!;
    const own = this.ray;
    own.x = dx * m[0]! + dy * m[1]! + dz * m[2]!;
    own.y = dx * m[4]! + dy * m[5]! + dz * m[6]!;
    own.z = dx * m[8]! + dy * m[9]! + dz * m[10]!;
    own.dirX = ray.dirX * m[0]! + ray.dirY * m[1]! + ray.dirZ * m[2]!;
    own.dirY = ray.dirX * m[4]! + ray.dirY * m[5]! + ray.dirZ * m[6]!;
    own.dirZ = ray.dirX * m[8]! + ray.dirY * m[9]! + ray.dirZ * m[10]!;
  }

  /** The crowd is made anew, and its log with it. */
  reset(): void {
    this.state.fill(SHOT.well);
    this.before.fill(BEARING.upright);
    this.since.fill(-Infinity);
    this.read = -Infinity;
  }
}
