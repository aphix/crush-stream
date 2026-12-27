import { once } from "../../kernel/scalar.ts";
import { serviceKerbs } from "../../world/openworld/openworld-transit.ts";
import { CRUISE_SPEED, NOSE_OVERHANG, STOP_BRAKE, STOP_MARGIN } from "./traffic-constants.ts";
import { CYCLE_SECONDS, LIGHT, lightState } from "./traffic-lights.ts";
import { RoutePlanner, TripRoute } from "./trip-route.ts";

/** Pulling away, a loaded van's (m/s²): slower than the pool's cars go, so the timetable is one they keep. */
const RECKON_PULL = 2;
const RECKON_STEP = 0.25;
/** No ride between two stops takes longer (s): a guard on the loop, never met. */
const RECKON_LIMIT = 300;
/** Spare time a ride is given for a gap at the kerb and people in the road: a fixed part (s) and a share of the ride. */
const SLACK_SECONDS = 9;
const SLACK_SHARE = 0.15;
/** The bus stands at least this long (s) at a stop once it is due there. */
const BUS_DWELL_SECONDS = 8;
/** Phases of the light cycle tried for the bus's round, to find the one that waits least (s apart). */
const PHASE_STEP = 4;

/** A round's stops as kerb spaces, and when it is due at each and leaves it (s after the round's start). */
export type ServiceRound = { readonly spots: readonly number[]; readonly due: Float64Array; readonly leaves: Float64Array; readonly seconds: number };

/** Seconds a careful driver takes along `route` setting out at crowd second `start`: its caps, its signals, a stop at its end. */
function reckonRide(route: TripRoute, start: number): number {
  let arc = 0;
  let speed = 0;
  let signal = 0;
  for (let elapsed = 0; elapsed < RECKON_LIMIT; elapsed += RECKON_STEP) {
    const left = route.length - arc;
    if (left < 0.5) return elapsed;
    let limit = Math.min(CRUISE_SPEED, Math.sqrt(2 * STOP_BRAKE * left));
    for (let point = 0; point < route.count; point++) {
      const ahead = route.arc[point]! - arc;
      if (ahead >= 0) limit = Math.min(limit, Math.sqrt(route.cap[point]! ** 2 + 2 * STOP_BRAKE * ahead));
    }
    while (signal < route.signalCount && route.barArc[signal]! - NOSE_OVERHANG - STOP_MARGIN < arc - 0.5) signal++;
    if (signal < route.signalCount && lightState(route.signalJunction[signal]!, route.signalPhase[signal]!, start + elapsed) !== LIGHT.green) {
      limit = Math.min(limit, Math.sqrt(2 * STOP_BRAKE * Math.max(0, route.barArc[signal]! - NOSE_OVERHANG - STOP_MARGIN - arc)));
    }
    speed = Math.min(limit, speed + RECKON_PULL * RECKON_STEP);
    arc += Math.max(speed, 0.05) * RECKON_STEP;
  }
  return RECKON_LIMIT;
}

/** The round over `spots` begun at crowd second `start` (its due time at the first), standing `dwell(stop)` s at each; `closed`: it ends back at the first. */
function timeRound(planner: RoutePlanner, spots: readonly number[], start: number, dwell: (stop: number) => number, closed: boolean): ServiceRound {
  const route = new TripRoute();
  const due = new Float64Array(spots.length);
  const leaves = new Float64Array(spots.length);
  let clock = 0;
  for (let stop = 0; stop < spots.length; stop++) {
    due[stop] = clock;
    leaves[stop] = clock + dwell(stop);
    clock = leaves[stop]!;
    const next = stop + 1 < spots.length ? spots[stop + 1]! : closed ? spots[0]! : -1;
    if (next < 0) break;
    if (!planner.plan(route, spots[stop]!, next)) throw new Error(`openworld: no way for a service between kerb spaces ${spots[stop]} and ${next}`);
    clock += Math.ceil(reckonRide(route, start + clock) * (1 + SLACK_SHARE) + SLACK_SECONDS);
  }
  return { spots, due, leaves, seconds: clock };
}

/** The bus's round: due at its first stop at crowd seconds `phase + n * seconds`, a whole number of light cycles apart, so every round meets the same lights. */
export type BusLine = ServiceRound & { readonly phase: number };

export const busLine = once((): BusLine => {
  const { network, spots, bus } = serviceKerbs();
  const planner = new RoutePlanner(network, spots);
  let best = timeRound(planner, bus, 0, () => BUS_DWELL_SECONDS, true);
  let phase = 0;
  for (let tried = PHASE_STEP; tried < CYCLE_SECONDS; tried += PHASE_STEP) {
    const round = timeRound(planner, bus, tried, () => BUS_DWELL_SECONDS, true);
    if (round.seconds >= best.seconds) continue;
    best = round;
    phase = tried;
  }
  const seconds = Math.ceil(best.seconds / CYCLE_SECONDS) * CYCLE_SECONDS;
  return { ...best, seconds, phase };
});

/** The truck's round over `spots`, begun on a whole light cycle, with `dwell(stop)` s at each for the bins there. */
export function truckRound(spots: readonly number[], dwell: (stop: number) => number): ServiceRound {
  const kerbs = serviceKerbs();
  return timeRound(new RoutePlanner(kerbs.network, kerbs.spots), spots, 0, dwell, false);
}
