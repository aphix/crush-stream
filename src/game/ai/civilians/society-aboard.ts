import { MAX_SEATS } from "../../vehicle/car-seats.ts";
import { DECISION_HZ, NO_PLACE, RESIDENT_INT, RESIDENT_INT_STRIDE, TICKS_PER_GAME_HOUR } from "./civilian-constants.ts";
import { isOffStreet, type CityState } from "./civilian-state.ts";
import { isOutOfCar } from "./out-of-car.ts";
import { isAsleep } from "./society-awake.ts";
import { carSeatOf, getOutTick, mayDrive, satTick } from "./society-cars.ts";
import { isInAt, mindsChildren } from "./society-children.ts";
import { GROUP } from "./society-groups.ts";

/** The seat is empty, or no resident's. */
const NOBODY = -1;

function intAt(state: CityState, resident: number, field: number): number {
  return state.ints[resident * RESIDENT_INT_STRIDE + field]!;
}

/** Whether `resident` sits in a resident's car at `tick`: from when she has got in to when she starts getting out. */
function isAboard(state: CityState, resident: number, tick: number): boolean {
  const { ints } = state;
  const base = resident * RESIDENT_INT_STRIDE;
  if (ints[base + RESIDENT_INT.carOwner] === NO_PLACE || ints[base + RESIDENT_INT.alive] === 0) return false;
  return tick >= satTick(state, resident) && tick < getOutTick(state, resident) && !isOffStreet(state, resident, tick) && tick >= state.outOfCars.untilTick[resident]!;
}

/** Whoever drives a car about town has this much of her stay at home left as she sets out (ticks): a round is over by then. */
const ROUND_TICKS = 4 * TICKS_PER_GAME_HOUR;

/** Whether `resident` is at home by her row and drawn nowhere (`shown`, by resident) at `tick`: she can be out in a car that is on no trip of anybody's rows, and there is one of her. */
export function isUnseenAtHome(state: CityState, resident: number, shown: Uint8Array, tick: number): boolean {
  return shown[resident] === 0 && isInAt(state, resident, intAt(state, resident, RESIDENT_INT.home), tick) && !isOutOfCar(state, resident, tick / DECISION_HZ);
}

/** Whether `resident` can take a car about town from `tick` on: up, at home with nothing on for the round, and fit to drive. */
export function canDriveAbout(state: CityState, resident: number, shown: Uint8Array, tick: number): boolean {
  if (!isUnseenAtHome(state, resident, shown, tick) || intAt(state, resident, RESIDENT_INT.nextDecisionTick) - tick < ROUND_TICKS) return false;
  return intAt(state, resident, RESIDENT_INT.groupKind) === GROUP.none && !isAsleep(state, resident, tick) && mayDrive(state, resident, tick) && !mindsChildren(state, resident, tick);
}

/** Who sits in which seat of whose car, read from the rows: the same on every machine, whether the car itself is there to be seen or not. */
export class CarsAboard {
  private readonly state: CityState;
  /** Per owner, `MAX_SEATS` seats as `car-seats.ts` numbers them: the resident in each. */
  private readonly inSeat: Int16Array;

  constructor(state: CityState) {
    this.state = state;
    this.inSeat = new Int16Array(state.capacity * MAX_SEATS).fill(NOBODY);
  }

  /** The seats as the rows have them at `tick`. */
  read(tick: number): void {
    const { state, inSeat } = this;
    inSeat.fill(NOBODY);
    for (let resident = 0; resident < state.capacity; resident++) {
      if (isAboard(state, resident, tick)) inSeat[state.ints[resident * RESIDENT_INT_STRIDE + RESIDENT_INT.carOwner]! * MAX_SEATS + carSeatOf(state, resident)] = resident;
    }
  }

  /** The resident in `seat` of the car of resident `owner`, -1 for nobody. */
  at(owner: number, seat: number): number {
    return owner >= 0 && owner < this.state.capacity && seat >= 0 && seat < MAX_SEATS ? this.inSeat[owner * MAX_SEATS + seat]! : NOBODY;
  }
}
