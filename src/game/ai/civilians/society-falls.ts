import { hypot2 } from "../../kernel/physics-core.js";
import { ACTIVITY } from "./civilian-activity.ts";
import { drawnAt, setAside } from "./civilian-aside.ts";
import { tickAt } from "./civilian-clock.ts";
import { CENTIMETRES_PER_METRE, DECISION_HZ, EVENT_LEAD_TICKS, FALL_HOLD_TICKS, FLAG, HURT_PACE, MAX_PATH_NODES, NEVER_TICK, NO_INDEX, NO_PLACE, RESIDENT_FLOAT, RESIDENT_FLOAT_STRIDE, RESIDENT_INT, RESIDENT_INT_STRIDE, SPECIES } from "./civilian-constants.ts";
import { legPose } from "./civilian-leg.ts";
import { type CityState, markDirty } from "./civilian-state.ts";
import { nearestNode } from "./crowd-places.ts";
import { clearCues, startAct } from "./society-cues.ts";
import { leaveCar, walkOnFrom } from "./society-outage.ts";
import { arriveLater, holdWalk } from "./society-reactions.ts";
import { isOutOfDoors } from "./society-venues.ts";

/** Lying within this far (m) of her walk or her spot she goes on with it; from farther off (thrown, dragged, or her row indoors by now) she sets out anew from the walk node nearest to where she lies. */
const NEAR_METRES = 4;

const here = { x: 0, z: 0 };

function intAt(state: CityState, resident: number, field: number): number {
  return state.ints[resident * RESIDENT_INT_STRIDE + field]!;
}

/** Her walk, whose schedule had her at tick `was` where she fell, goes on from there at tick `end`, no faster than `HURT_PACE`: she gets there that much later. False, nothing written, when she was not on it then. */
function limpOn(state: CityState, resident: number, was: number, end: number): boolean {
  if (!legPose(state, resident, was / DECISION_HZ, state.pose)) return false;
  const { ints, pathDistance } = state;
  const base = resident * RESIDENT_INT_STRIDE;
  const first = resident * MAX_PATH_NODES;
  const speed = resident * RESIDENT_FLOAT_STRIDE + RESIDENT_FLOAT.speed;
  const { walked } = state.pose;
  const pace = Math.fround(Math.min(state.floats[speed]!, HURT_PACE));
  let waits = 0;
  let waited = 0;
  for (let wait = 0; wait < ints[base + RESIDENT_INT.waitCount]!; wait++) {
    const ticks = ints[base + RESIDENT_INT.waitTicks0 + wait]!;
    waits += ticks;
    if (pathDistance[first + ints[base + RESIDENT_INT.waitIndex0 + wait]!]! <= walked) waited += ticks;
  }
  const depart = end - waited - Math.round((walked / pace) * DECISION_HZ);
  const arrive = depart + Math.max(1, Math.ceil((pathDistance[first + ints[base + RESIDENT_INT.pathCount]! - 1]! / pace) * DECISION_HZ)) + waits;
  state.floats[speed] = pace;
  ints[base + RESIDENT_INT.departTick] = depart;
  arriveLater(state, resident, arrive - ints[base + RESIDENT_INT.arriveTick]!);
  ints[base + RESIDENT_INT.fightBack] = 0;
  return true;
}

/** `resident` fell at tick `met` and lies at (x, z), where her row, which had her go on, has her from tick `tick`: she stands there until `end` and goes on. */
function goOnFrom(state: CityState, resident: number, x: number, z: number, met: number, tick: number, end: number): void {
  const { ints } = state;
  const base = resident * RESIDENT_INT_STRIDE;
  clearCues(state, resident);
  const walks = ints[base + RESIDENT_INT.pathCount]! > 0 && ints[base + RESIDENT_INT.arriveTick]! > tick;
  const onFoot = walks && ints[base + RESIDENT_INT.driveFirst] === NO_INDEX;
  // Held already (she fell again, a phone call), her schedule is at the end of that.
  const was = Math.max(met, ints[base + RESIDENT_INT.asideTick]!);
  if (onFoot && legPose(state, resident, was / DECISION_HZ, state.pose) && hypot2(state.pose.x - x, state.pose.z - z) <= NEAR_METRES && limpOn(state, resident, was, end)) setAside(state, resident, x, z, end);
  else if (!walks && isOutOfDoors(state, resident) && drawnAt(state, resident, tick / DECISION_HZ, here) && hypot2(here.x - x, here.z - z) <= NEAR_METRES) {
    setAside(state, resident, x, z, tick);
    markDirty(state, resident);
    return;
  } else {
    leaveCar(state, resident, tick);
    const speed = resident * RESIDENT_FLOAT_STRIDE + RESIDENT_FLOAT.speed;
    state.floats[speed] = Math.min(state.floats[resident * RESIDENT_FLOAT_STRIDE + RESIDENT_FLOAT.pace]!, HURT_PACE);
    if (!walkOnFrom(state, resident, nearestNode(state.map, x, z), tick)) return;
    holdWalk(state, resident, tick, 0, x, z, end);
  }
  ints[base + RESIDENT_INT.actX] = Math.round(x * CENTIMETRES_PER_METRE);
  ints[base + RESIDENT_INT.actZ] = Math.round(z * CENTIMETRES_PER_METRE);
  ints[base + RESIDENT_INT.actBearing] = 0;
  startAct(state, resident, ACTIVITY.idle, tick, end);
}

/**
 * `resident` was knocked off her feet at crowd second `seconds` and lay at (x, z) (`EVENT_KIND.fell`): nothing a doctor is called for. Her row, in which she has walked on for `EVENT_LEAD_TICKS`, has her there again, on her
 * feet by now, and she goes on from there, slower; a child she had by the hand, or who had her, with her. One in a fight, in custody or in hospital is not hers to say.
 */
export function applyFall(state: CityState, resident: number, x: number, z: number, seconds: number, tick: number): void {
  const base = resident * RESIDENT_INT_STRIDE;
  if (state.ints[base + RESIDENT_INT.alive] === 0 || state.ints[base + RESIDENT_INT.species] !== SPECIES.person) return;
  if ((state.ints[base + RESIDENT_INT.flags]! & (FLAG.hurt | FLAG.custody)) !== 0 || state.ints[base + RESIDENT_INT.fightTick] !== NEVER_TICK) return;
  const met = Math.max(tickAt(seconds), tick - EVENT_LEAD_TICKS);
  const end = tick + FALL_HOLD_TICKS;
  for (const field of [RESIDENT_INT.charge, RESIDENT_INT.guardian]) {
    const other = intAt(state, resident, field);
    if (other !== NO_PLACE && intAt(state, other, RESIDENT_INT.arriveTick) > tick && drawnAt(state, other, seconds, here)) goOnFrom(state, other, here.x, here.z, met, tick, end);
  }
  goOnFrom(state, resident, x, z, met, tick, end);
}
