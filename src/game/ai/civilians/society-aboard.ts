import { MAX_SEATS } from "../../vehicle/car-seats.ts";
import { NO_PLACE, RESIDENT_INT, RESIDENT_INT_STRIDE } from "./civilian-constants.ts";
import { isOffStreet, type CityState } from "./civilian-state.ts";
import { carSeatOf, getOutTick, satTick } from "./society-cars.ts";

const NOBODY = -1;

/** Whether `resident` sits in a resident's car at `tick`: from when she has got in to when she starts getting out. */
function isAboard(state: CityState, resident: number, tick: number): boolean {
  const { ints } = state;
  const base = resident * RESIDENT_INT_STRIDE;
  if (ints[base + RESIDENT_INT.carOwner] === NO_PLACE || ints[base + RESIDENT_INT.alive] === 0) return false;
  return tick >= satTick(state, resident) && tick < getOutTick(state, resident) && !isOffStreet(state, resident, tick) && tick >= state.outOfCars.untilTick[resident]!;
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
