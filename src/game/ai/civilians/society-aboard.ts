import { MAX_SEATS } from "../../vehicle/car-seats.ts";
import { ACTIVITY } from "./civilian-activity.ts";
import { DECISION_HZ, NEED, NO_PLACE, RESIDENT_INT, RESIDENT_INT_STRIDE } from "./civilian-constants.ts";
import { isOffStreet, type CityState } from "./civilian-state.ts";
import type { CrowdPoses } from "./crowd-poses.ts";
import { dogDueTick } from "./dog-homes.ts";
import { isAsleep } from "./society-awake.ts";
import { carSeatOf, getOutTick, mayDrive, satTick } from "./society-cars.ts";
import { isInAt, mindsChildren, NOT_FREE } from "./society-children.ts";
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

/** Whether `resident` is in at work by her row at `tick`, and as free to go out from it as one at home is (`isInAt`). */
export function isInAtWork(state: CityState, resident: number, tick: number): boolean {
  const work = intAt(state, resident, RESIDENT_INT.work);
  if (work === NO_PLACE || intAt(state, resident, RESIDENT_INT.place) !== work || intAt(state, resident, RESIDENT_INT.alive) === 0) return false;
  return (intAt(state, resident, RESIDENT_INT.flags) & NOT_FREE) === 0 && tick >= intAt(state, resident, RESIDENT_INT.arriveTick) && intAt(state, resident, RESIDENT_INT.legPurpose) === NEED.work;
}

/** Whether `resident` is in by her row, at home or at work, and not drawn on her feet (`shown`, by resident) at `tick`: she can be out in a car that is on no trip of anybody's rows, and there is one of her (`CrowdPoses.atWheel`). */
export function isUnseenInside(state: CityState, resident: number, shown: Uint8Array, tick: number): boolean {
  if (shown[resident] !== 0 || tick < state.outOfCars.untilTick[resident]!) return false;
  return isInAt(state, resident, intAt(state, resident, RESIDENT_INT.home), tick) || isInAtWork(state, resident, tick);
}

/** For how long (s) `resident` stays where she is by her row, from `tick` on; at home at most until the dog there wants its walk (`dogDueTick`). */
export function stayLeft(state: CityState, resident: number, tick: number): number {
  const home = intAt(state, resident, RESIDENT_INT.home);
  const next = intAt(state, resident, RESIDENT_INT.nextDecisionTick);
  return ((intAt(state, resident, RESIDENT_INT.place) === home ? Math.min(next, dogDueTick(state, home)) : next) - tick) / DECISION_HZ;
}

/** Whether `resident` can take a car about town for `seconds` from `tick` on: up, not at table, in with nothing else on for that long (by day most people are at work: an errand for it), and fit to drive. One who sits before her TV goes only while no player is near enough to see her gone (`isSeen`). */
export function canDriveAbout(state: CityState, resident: number, { shown, abed, activity, x, z }: Pick<CrowdPoses, "shown" | "abed" | "activity" | "x" | "z">, tick: number, seconds: number, isSeen: (x: number, z: number) => boolean): boolean {
  if (abed[resident] !== 0 && ((activity[resident] !== ACTIVITY.watch && activity[resident] !== ACTIVITY.play) || isSeen(x[resident]!, z[resident]!))) return false;
  if ( stayLeft(state, resident, tick) < seconds || !isUnseenInside(state, resident, shown, tick)) return false;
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
