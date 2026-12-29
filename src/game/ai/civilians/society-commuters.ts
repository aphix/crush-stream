import { SEAT_DRIVER } from "../../vehicle/car-seats.ts";
import { DECISION_HZ, FLAG, NO_PLACE, RESIDENT_INT, RESIDENT_INT_STRIDE } from "./civilian-constants.ts";
import { isOffStreet, type CityState } from "./civilian-state.ts";
import { OUT_HOW } from "./out-of-car.ts";
import { carSeatOf, carStandsAt } from "./society-cars.ts";

/** Whether whoever was on the way to `owner`'s car was run down or arrested before getting in, or was out on repairs and walks: the trip is off at once, though the rows give it up only at the event's reaction tick. */
function driverStopped(state: CityState, owner: number, tick: number): boolean {
  const { ints, events, outOfCars } = state;
  const leaves = ints[owner * RESIDENT_INT_STRIDE + RESIDENT_INT.carLeaveTick]!;
  for (let at = 0; at < events.length; at++) {
    const { subject, reactionDone } = events[at]!;
    if (reactionDone || subject >= state.capacity || ints[subject * RESIDENT_INT_STRIDE + RESIDENT_INT.carOwner] !== owner || carSeatOf(state, subject) !== SEAT_DRIVER) continue;
    if (state.hiddenFromTick[subject]! < leaves && isOffStreet(state, subject, tick)) return true;
    if (tick < outOfCars.untilTick[subject]! && outOfCars.how[subject] === OUT_HOW.work) return true;
  }
  return false;
}

/**
 * Fills the traffic's two lists from the brain's rows at `tick`, in place (`count` rows each, as many as the arrays hold): every car on the road, from the tick its driver gets in to the tick it is parked, with the places it goes
 * between and the crowd second it is due (the resident listed is the car's owner: a housemate may be at the wheel), and every car that stands, with the place whose kerb it stands at.
 */
export function fillCommuterFeed(
  state: CityState,
  tick: number,
  legs: { count: number; resident: Int32Array; fromPlace: Int32Array; toPlace: Int32Array; arriveSeconds: Float64Array },
  parked: { count: number; resident: Int32Array; place: Int32Array },
): void {
  legs.count = 0;
  parked.count = 0;
  const { ints } = state;
  for (let resident = 0; resident < state.capacity; resident++) {
    const base = resident * RESIDENT_INT_STRIDE;
    if (ints[base + RESIDENT_INT.alive] === 0 || (ints[base + RESIDENT_INT.flags]! & FLAG.hasCar) === 0) continue;
    let stands = carStandsAt(state, resident, tick);
    if (stands === NO_PLACE && driverStopped(state, resident, tick)) stands = ints[base + RESIDENT_INT.carPlace]!;
    if (stands !== NO_PLACE) {
      if (parked.count < parked.resident.length) {
        parked.resident[parked.count] = resident;
        parked.place[parked.count++] = stands;
      }
    } else if (legs.count < legs.resident.length) {
      legs.resident[legs.count] = resident;
      legs.fromPlace[legs.count] = ints[base + RESIDENT_INT.carPlace]!;
      legs.toPlace[legs.count] = ints[base + RESIDENT_INT.carTo]!;
      legs.arriveSeconds[legs.count++] = ints[base + RESIDENT_INT.carParkTick]! / DECISION_HZ;
    }
  }
}
