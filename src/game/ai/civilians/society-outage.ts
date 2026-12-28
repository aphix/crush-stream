import { tickAt } from "./civilian-clock.ts";
import {
  DECISION_HZ,
  FLAG,
  MAX_PATH_NODES,
  NEED,
  NEVER_TICK,
  RESIDENT_FLOAT,
  RESIDENT_FLOAT_STRIDE,
  RESIDENT_INT,
  RESIDENT_INT_STRIDE,
  TICKS_PER_GAME_HOUR,
} from "./civilian-constants.ts";
import { stayOnArrival } from "./civilian-plan.ts";
import { markDirty, measurePath, type CityState } from "./civilian-state.ts";
import { SERVICE } from "./litter-table.ts";
import { goesByBus } from "./society-bus.ts";
import { clearDriveLeg } from "./society-cars.ts";
import { releaseSeat } from "./society-seats.ts";
import { isOutdoorPurpose } from "./society-venues.ts";

/** A wrecked bus or truck is off the road this long: three game hours. */
const REPAIR_TICKS = 3 * TICKS_PER_GAME_HOUR;

/** Her ride is off at `tick`: she walks on from the stop, or, on board, from `node` where the bus stands. */
function walkInstead(state: CityState, resident: number, node: number, tick: number): void {
  const base = resident * RESIDENT_INT_STRIDE;
  const first = resident * MAX_PATH_NODES;
  const { ints } = state;
  const ticksPerMetre = DECISION_HZ / state.floats[resident * RESIDENT_FLOAT_STRIDE + RESIDENT_FLOAT.speed]!;
  const place = ints[base + RESIDENT_INT.place]!;
  if (tick < ints[base + RESIDENT_INT.driveLeaveTick]!) {
    const toStop = Math.ceil(state.pathDistance[first + ints[base + RESIDENT_INT.driveFirst]!]! * ticksPerMetre);
    ints[base + RESIDENT_INT.departTick] = Math.max(ints[base + RESIDENT_INT.departTick]!, tick - toStop);
  } else {
    const count = state.finder.find(node, state.index.doorNode[place]!, state.noFear, 1, state.pathNodes, first, MAX_PATH_NODES);
    if (count === 0) return;
    ints[base + RESIDENT_INT.pathCount] = count;
    ints[base + RESIDENT_INT.departTick] = tick;
    ints[base + RESIDENT_INT.flags] |= FLAG.fromOutside;
  }
  const stay = ints[base + RESIDENT_INT.nextDecisionTick]! - ints[base + RESIDENT_INT.arriveTick]!;
  const purpose = ints[base + RESIDENT_INT.legPurpose]!;
  const arrive = ints[base + RESIDENT_INT.departTick]! + Math.max(1, Math.ceil(measurePath(state, resident) * ticksPerMetre));
  const left = stayOnArrival(state, resident, place, arrive, stay, purpose !== NEED.work && !isOutdoorPurpose(purpose));
  clearDriveLeg(state, resident);
  ints[base + RESIDENT_INT.arriveTick] = arrive;
  ints[base + RESIDENT_INT.nextDecisionTick] = arrive + left;
  ints[base + RESIDENT_INT.handTick] = NEVER_TICK;
  if (left === 0) releaseSeat(state, resident);
  markDirty(state, resident);
}

/** The bus or the truck (`subject` % 2, `SERVICE`) came to grief at crowd second `seconds` near walk node `subject` / 2: it is out of service for `REPAIR_TICKS`, and whoever counted on the bus walks. */
export function applyServiceOut(state: CityState, subject: number, seconds: number, tick: number): void {
  const service = subject % 2;
  const until = tickAt(seconds) + REPAIR_TICKS;
  state.litter.ints[service] = until;
  state.litter.dirty = true;
  if (service !== SERVICE.bus) return;
  for (let resident = 0; resident < state.capacity; resident++) {
    const base = resident * RESIDENT_INT_STRIDE;
    if (state.ints[base + RESIDENT_INT.alive] === 0 || state.ints[base + RESIDENT_INT.pathCount] === 0 || !goesByBus(state, resident)) continue;
    if (state.ints[base + RESIDENT_INT.driveParkTick]! > tick && state.ints[base + RESIDENT_INT.driveLeaveTick]! < until) walkInstead(state, resident, Math.floor(subject / 2), tick);
  }
}
