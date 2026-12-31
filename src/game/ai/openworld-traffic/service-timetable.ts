import { once } from "../../kernel/scalar.ts";
import { serviceKerbs } from "../../world/openworld/openworld-transit.ts";
import { CRUISE_SPEED, HAUL_CORNER_SCALE, NOSE_OVERHANG, STOP_BRAKE, STOP_MARGIN, SWEEP_SPEED } from "./traffic-constants.ts";
import { CYCLE_SECONDS, LIGHT, lightState } from "./traffic-lights.ts";
import { RoutePlanner, TripRoute } from "./trip-route.ts";

/** The drivers a ride is reckoned with: how long (s) each waits for a gap at the kerb and how hard (m/s²) he pulls away. The last one there gives the ride its time, so a green just missed is in it. */
const RECKON_DRIVERS = [
  { waits: 0, pull: 2 },
  { waits: 4, pull: 1.1 },
  { waits: 9, pull: 1.5 },
] as const;
const RECKON_STEP = 0.25;
/** No ride between two stops takes longer (s): a guard on the loop, never met. */
const RECKON_LIMIT = 300;
/** Spare time a ride is given on top, for people in the road: a fixed part (s) and a share of the ride. */
const SLACK_SECONDS = 4;
const SLACK_SHARE = 0.08;
/** The truck's fixed part (s): its rounds keep step with the lights, so a stop it reached late behind the queue for a left turn it reached late every day, its man already off a truck that was not there. */
const TRUCK_SLACK_SECONDS = 16;
/** The bus stands at least this long (s) at a stop once it is due there. */
const BUS_DWELL_SECONDS = 8;
/** Phases of the light cycle tried for the bus's round, to find the one that waits least (s apart). */
const PHASE_STEP = 4;
const ANY_PHASE: readonly number[] = Array.from({ length: Math.ceil(CYCLE_SECONDS / PHASE_STEP) }, (_, at) => at * PHASE_STEP);

/** A round's stops as kerb spaces, and when it is due at each and leaves it (s after the round's start). */
export type ServiceRound = { readonly spots: readonly number[]; readonly due: Float64Array; readonly leaves: Float64Array; readonly seconds: number };

/** How fast (m/s) a service goes along a street, and at what share of the others' speed round a bend. */
type Pace = { readonly speed: number; readonly corner: number };
const AS_TRAFFIC: Pace = { speed: CRUISE_SPEED, corner: 1 };
const AS_SLOW: Pace = { speed: SWEEP_SPEED, corner: HAUL_CORNER_SCALE };

/** Seconds a driver who pulls away at `pull` takes along `route` at `pace` setting out at crowd second `start`: its caps, its signals, a stop at its end. */
function reckonRide(route: TripRoute, start: number, pull: number, { speed: cruise, corner }: Pace): number {
  let arc = 0;
  let speed = 0;
  let signal = 0;
  for (let elapsed = 0; elapsed < RECKON_LIMIT; elapsed += RECKON_STEP) {
    const left = route.length - arc;
    if (left < 0.5) return elapsed;
    let limit = Math.min(cruise, Math.sqrt(2 * STOP_BRAKE * left));
    for (let point = 0; point < route.count; point++) {
      const ahead = route.arc[point]! - arc;
      if (ahead >= 0) limit = Math.min(limit, Math.sqrt((route.cap[point]! * corner) ** 2 + 2 * STOP_BRAKE * corner * ahead));
    }
    while (signal < route.signalCount && route.barArc[signal]! - NOSE_OVERHANG - STOP_MARGIN < arc - 0.5) signal++;
    if (signal < route.signalCount && lightState(route.signalJunction[signal]!, route.signalPhase[signal]!, start + elapsed) !== LIGHT.green) {
      limit = Math.min(limit, Math.sqrt(2 * STOP_BRAKE * Math.max(0, route.barArc[signal]! - NOSE_OVERHANG - STOP_MARGIN - arc)));
    }
    speed = Math.min(limit, speed + pull * RECKON_STEP);
    arc += speed * RECKON_STEP;
  }
  return RECKON_LIMIT;
}

/** The round over `spots` begun at crowd second `start` (its due time at the first; null: at any, each ride as long as with the worst lights), standing `dwell(stop)` s at each, each ride at `pace` and given `slack` s on top; `closed`: it ends back at the first. */
function timeRound(planner: RoutePlanner, spots: readonly number[], start: number | null, dwell: (stop: number) => number, slack: number, closed: boolean, pace = AS_TRAFFIC): ServiceRound {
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
    const begins = start === null ? ANY_PHASE : [start];
    const setsOut = clock;
    clock += Math.ceil(Math.max(...begins.flatMap((begun) => RECKON_DRIVERS.map(({ waits, pull }) => waits + reckonRide(route, begun + setsOut + waits, pull, pace)))) * (1 + SLACK_SHARE) + slack);
  }
  return { spots, due, leaves, seconds: clock };
}

/** The bus's round: due at its first stop at crowd seconds `phase + n * seconds`, a whole number of light cycles apart, so every round meets the same lights. */
export type BusLine = ServiceRound & { readonly phase: number };

export const busLine = once((): BusLine => {
  const { network, spots, bus } = serviceKerbs();
  const planner = new RoutePlanner(network, spots);
  let best = timeRound(planner, bus, 0, () => BUS_DWELL_SECONDS, SLACK_SECONDS, true);
  let phase = 0;
  for (let tried = PHASE_STEP; tried < CYCLE_SECONDS; tried += PHASE_STEP) {
    const round = timeRound(planner, bus, tried, () => BUS_DWELL_SECONDS, SLACK_SECONDS, true);
    if (round.seconds >= best.seconds) continue;
    best = round;
    phase = tried;
  }
  const seconds = Math.ceil(best.seconds / CYCLE_SECONDS) * CYCLE_SECONDS;
  return { ...best, seconds, phase };
});

/** The street sweeper stands so long (s) at a stop: they are where its way turns, not where it has work. */
const SWEEPER_DWELL_SECONDS = 2;

/** A round of the street sweeper, and the way of each of its rides from one stop to the next: points as x, z pairs. */
export type SweeperRound = ServiceRound & { readonly ways: readonly Float32Array[] };

/** The street sweeper's rounds, each begun on a whole light cycle. */
export const sweeperRounds = once((): readonly SweeperRound[] => {
  const { network, spots: kerb, sweeper } = serviceKerbs();
  const planner = new RoutePlanner(network, kerb);
  const route = new TripRoute();
  return sweeper.map((spots) => {
    const round = timeRound(planner, spots, 0, () => SWEEPER_DWELL_SECONDS, SLACK_SECONDS, false, AS_SLOW);
    const ways = spots.slice(1).map((spot, ride) => {
      planner.plan(route, spots[ride]!, spot);
      return Float32Array.from({ length: 2 * route.count }, (_, at) => (at % 2 === 0 ? route.x : route.z)[at >> 1]!);
    });
    return { ...round, ways };
  });
});

/** The ice cream truck stands so long (s) at a stop: for whoever hears it at home to come, queue and be served. */
const ICE_CREAM_DWELL_SECONDS = 60;
/** At its first, by the school, longer: a whole school comes out at once. */
const SCHOOL_DWELL_SECONDS = 110;

/** The ice cream truck's rounds, as slow as the street sweeper's. School lets out by the hour and not by the lights, so they may begin at any moment of the lights' cycle. */
export const iceCreamRounds = once((): readonly ServiceRound[] => {
  const { network, spots: kerb, iceCream } = serviceKerbs();
  const planner = new RoutePlanner(network, kerb);
  return iceCream.map((spots) => timeRound(planner, spots, null, (stop) => (stop === 0 ? SCHOOL_DWELL_SECONDS : ICE_CREAM_DWELL_SECONDS), SLACK_SECONDS, false, AS_SLOW));
});

/** The truck's round over `spots`, begun on a whole light cycle, with `dwell(stop)` s at each for the bins there. */
export function truckRound(spots: readonly number[], dwell: (stop: number) => number): ServiceRound {
  const kerbs = serviceKerbs();
  return timeRound(new RoutePlanner(kerbs.network, kerbs.spots), spots, 0, dwell, TRUCK_SLACK_SECONDS, false);
}
