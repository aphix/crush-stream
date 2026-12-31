import { detAtan2, hypot2 } from "../../kernel/physics-core.js";
import { HEADING_DX, HEADING_DZ, rightX, rightZ } from "../../world/openworld/openworld-roads.ts";
import { serviceKerbs } from "../../world/openworld/openworld-transit.ts";
import type { OpenWorldMap } from "../../world/openworld/walk-graph.ts";
import { busLine, iceCreamRounds, sweeperRounds, truckRound, type BusLine, type ServiceRound, type SweeperRound } from "../openworld-traffic/service-timetable.ts";
import { CYCLE_SECONDS } from "../openworld-traffic/traffic-lights.ts";
import { DAYS_PER_WEEK, DECISION_HZ, HOURS_PER_GAME_DAY, MINUTES_PER_GAME_HOUR } from "./civilian-constants.ts";
import { clamp } from "../../kernel/scalar.ts";
import { nearestNode } from "./crowd-places.ts";
import { SERVICE } from "./litter-table.ts";

/** The collector's pace (m/s) between the truck and the bins, and the time (s) one takes to empty. */
const CREW_PACE = 1.8;
const EMPTY_SECONDS = 2.5;
/** Where the collector gets off and tips the bins in: this far (m) behind the truck's middle and toward the kerb. */
const TAIL_BEHIND = 2.9;
const TAIL_TO_KERB = 0.9;

/** A city of this many people or fewer (a phone's) has one car for both services: no bus while the truck is on its rounds. */
const SHARED_RESIDENTS = 60;

/** A kerb space a service stops in: its middle, the way the vehicle faces and its kerb side, the yaw of someone on the kerb looking at the street, and the walk-graph node beside it. */
type ServiceStop = { readonly x: number; readonly z: number; readonly dirX: number; readonly dirZ: number; readonly kerbX: number; readonly kerbZ: number; readonly streetYaw: number; readonly node: number };

/** A round of the rubbish truck: per stop, the bins its collector walks to there, in that order (indices into `OpenWorldMap.bins`), and per bin the second of the round it is tipped (-1: not on this round). */
type TruckRound = ServiceRound & { readonly stops: readonly ServiceStop[]; readonly bins: readonly (readonly number[])[]; readonly tipped: Float64Array };

/** A round of the ice cream truck, and the stops people come to. */
type IceCreamRound = ServiceRound & { readonly stops: readonly ServiceStop[] };

/** The bus, the rubbish truck, the street sweeper and the ice cream truck (`sweeps`, `iceCream`; none where one car is all the services') as the brain knows them: a pure function of the layout, the same in the worker and on every peer. */
export type CityTransit = { readonly bus: BusLine; readonly stops: readonly ServiceStop[]; readonly rounds: readonly TruckRound[]; readonly sweeps: readonly SweeperRound[]; readonly iceCream: readonly IceCreamRound[]; readonly shared: boolean };

/** When a service sets out (game hour) and for which of its rounds, by the weekday it sets out on (Monday first). */
type RoundPlan = { readonly hour: number; readonly ofWeekday: readonly (readonly number[])[] };

/** The truck sets out before the shops open, but on a Sunday, for two rounds whose streets follow on, with at least this long (s) between them to drive to the next one's first stop. */
const TRUCK_PLAN: RoundPlan = { hour: 5, ofWeekday: [[0, 2], [1, 3], [0, 2], [1, 3], [0, 2], [1, 3], []] };
/** The sweeper goes one round a night, in the quiet hours: it has the truck's car, and is in again before the truck sets out. */
const SWEEPER_PLAN: RoundPlan = { hour: 22, ofWeekday: [[0], [1], [2], [3], [0], [1], [4]] };
const TURNROUND_SECONDS = 80;
/** Two rounds of a day are at most this far (s) apart: the next begins on a whole light cycle. */
export const BETWEEN_ROUNDS_SECONDS = TURNROUND_SECONDS + CYCLE_SECONDS;

/** Which round the truck or the sweeper is on and how far into it (s): what `readTruck` and `readSweeper` fill. */
export class TruckClock {
  round = -1;
  since = 0;
}

/** The truck's round at crowd second `seconds` into `out`; false while it is on none. Each begins on a whole light cycle, as its times were reckoned. */
export function readTruck(transit: CityTransit, startHour: number, startWeekday: number, seconds: number, out: TruckClock): boolean {
  return readRound(transit.rounds, TRUCK_PLAN, startHour, startWeekday, seconds, out);
}

/** The sweeper's round at crowd second `seconds` into `out`, as `readTruck` reads the truck's. */
export function readSweeper(transit: CityTransit, startHour: number, startWeekday: number, seconds: number, out: TruckClock): boolean {
  return transit.sweeps.length > 0 && readRound(transit.sweeps, SWEEPER_PLAN, startHour, startWeekday, seconds, out);
}

function readRound(rounds: readonly ServiceRound[], plan: RoundPlan, startHour: number, startWeekday: number, seconds: number, out: TruckClock): boolean {
  // A crowd second is a game minute. A service's day begins as it sets out: a round goes on past midnight.
  const day = Math.floor((seconds / MINUTES_PER_GAME_HOUR + startHour - plan.hour) / HOURS_PER_GAME_DAY);
  const ofDay = plan.ofWeekday[(day + startWeekday + DAYS_PER_WEEK) % DAYS_PER_WEEK]!;
  let start = Math.ceil(((day * HOURS_PER_GAME_DAY + plan.hour - startHour) * MINUTES_PER_GAME_HOUR) / CYCLE_SECONDS) * CYCLE_SECONDS;
  for (let turn = 0; turn < ofDay.length; turn++) {
    out.round = ofDay[turn]!;
    out.since = seconds - start;
    if (out.since < 0) return false;
    if (out.since < rounds[out.round]!.seconds) return true;
    start = Math.ceil((start + rounds[out.round]!.seconds + TURNROUND_SECONDS) / CYCLE_SECONDS) * CYCLE_SECONDS;
  }
  return false;
}

/** What says when a service runs: the city's services, its clock, its weather (the host's pick) and its outages (`CityState` is one). */
export type ServiceCity = { readonly transit: CityTransit | null; readonly seed: number; readonly weather: number; readonly startHour: number; readonly startWeekday: number; readonly litter: { readonly ints: Int32Array } };

/** What lies this near (m) the sweeper's way goes into its mouth. */
export const SWEEP_REACH = 4;
/** By the clock a ride of the sweeper's is behind it this long (s) after it was due at its end: as late as a service's car may be before it is given up. */
export const SERVICE_GIVE_UP_SECONDS = 60;

const sweeperNow = new TruckClock();

/** The way of the ride the sweeper has behind it since the crowd tick before `tick`, by its timetable, null for none: what lay beside it is gone, whether anybody saw the car or the day was skipped. */
export function sweptWay({ transit, startHour, startWeekday, litter }: ServiceCity, tick: number): Float32Array | null {
  if (transit === null || tick < litter.ints[SERVICE.sweeper]! || !readSweeper(transit, startHour, startWeekday, tick / DECISION_HZ - SERVICE_GIVE_UP_SECONDS, sweeperNow)) return null;
  const { due, ways } = transit.sweeps[sweeperNow.round]!;
  for (let ride = 0; ride < ways.length; ride++) if (due[ride + 1]! <= sweeperNow.since && due[ride + 1]! > sweeperNow.since - 1 / DECISION_HZ) return ways[ride]!;
  return null;
}

/** Whether (x, z) lies within `SWEEP_REACH` of `way` (x, z pairs). */
export function isBesideWay(way: Float32Array, x: number, z: number): boolean {
  for (let at = 0; at + 3 < way.length; at += 2) {
    const spanX = way[at + 2]! - way[at]!;
    const spanZ = way[at + 3]! - way[at + 1]!;
    const along = clamp(((x - way[at]!) * spanX + (z - way[at + 1]!) * spanZ) / (spanX * spanX + spanZ * spanZ), 0, 1);
    if (hypot2(way[at]! + spanX * along - x, way[at + 1]! + spanZ * along - z) <= SWEEP_REACH) return true;
  }
  return false;
}

/** One car is both the bus and the truck in a small city: the bus is off the road this long (s) either side of the truck's rounds, and so for the whole of the time between two. */
const SHARED_MARGIN = Math.ceil(BETWEEN_ROUNDS_SECONDS / 2);

const truckNow = new TruckClock();

/** Whether the bus is on the road at crowd second `seconds`: not out of service, and its car not the truck's. */
export function busRuns(city: ServiceCity, transit: CityTransit, seconds: number): boolean {
  if (seconds * DECISION_HZ < city.litter.ints[SERVICE.bus]!) return false;
  if (!transit.shared) return true;
  for (let side = -1; side <= 1; side++) if (readTruck(transit, city.startHour, city.startWeekday, seconds + side * SHARED_MARGIN, truckNow)) return false;
  return true;
}

function stopAt(map: OpenWorldMap, spot: number): ServiceStop {
  const { spots } = serviceKerbs();
  const heading = spots.heading[spot]!;
  const x = spots.x[spot]!;
  const z = spots.z[spot]!;
  return { x, z, dirX: HEADING_DX[heading]!, dirZ: HEADING_DZ[heading]!, kerbX: rightX(heading), kerbZ: rightZ(heading), streetYaw: detAtan2(-rightX(heading), -rightZ(heading)), node: nearestNode(map, x, z) };
}

/** Where the collector stands at the truck's tail, into `out`. */
function truckTail(stop: ServiceStop, out: { x: number; z: number }): void {
  out.x = stop.x - stop.dirX * TAIL_BEHIND + stop.kerbX * TAIL_TO_KERB;
  out.z = stop.z - stop.dirZ * TAIL_BEHIND + stop.kerbZ * TAIL_TO_KERB;
}

/** The rubbish collector at one moment: where he stands or walks, the way he faces, his pace (m/s; 0: he empties a bin), how far he has walked (m), and the stop his truck stands at. */
export class CrewPose {
  x = 0;
  z = 0;
  yaw = 0;
  speed = 0;
  walked = 0;
  stop = 0;
}

const tailNow = { x: 0, z: 0 };

/** He goes from (`out.x`, `out.z`) toward (toX, toZ) for at most `seconds`; the seconds left once he is there, negative when he is still on his way. */
function crewWalks(out: CrewPose, toX: number, toZ: number, seconds: number): number {
  const metres = hypot2(toX - out.x, toZ - out.z);
  const left = seconds - metres / CREW_PACE;
  const share = left < 0 ? (seconds * CREW_PACE) / metres : 1;
  if (metres > 0) out.yaw = detAtan2(toX - out.x, toZ - out.z);
  out.x += (toX - out.x) * share;
  out.z += (toZ - out.z) * share;
  out.walked += metres * share;
  out.speed = left < 0 ? CREW_PACE : 0;
  return left;
}

/** The collector as the truck's clock has him, into `out`: from the truck's tail to each bin of the stop in turn and back; false while he rides. */
export function readCrew(transit: CityTransit, bins: Float32Array, clock: TruckClock, out: CrewPose): boolean {
  const round = transit.rounds[clock.round]!;
  let stop = 0;
  while (stop < round.stops.length && round.leaves[stop]! <= clock.since) stop++;
  if (stop === round.stops.length || clock.since < round.due[stop]! || round.bins[stop]!.length === 0) return false;
  truckTail(round.stops[stop]!, tailNow);
  out.x = tailNow.x;
  out.z = tailNow.z;
  out.walked = 0;
  out.stop = stop;
  let left = clock.since - round.due[stop]!;
  const order = round.bins[stop]!;
  for (let turn = 0; turn < order.length; turn++) {
    left = crewWalks(out, bins[order[turn]! * 2]!, bins[order[turn]! * 2 + 1]!, left);
    if (left < EMPTY_SECONDS) return true;
    left -= EMPTY_SECONDS;
  }
  return crewWalks(out, tailNow.x, tailNow.z, left) < 0;
}

/** `bins` in the order the collector walks them from the tail, the nearest next each time, the second each is tipped, and the seconds until the collector is back at the tail. */
function walkBins(at: Float32Array, stop: ServiceStop, bins: number[]): { order: number[]; tipped: number[]; seconds: number } {
  const tail = { x: 0, z: 0 };
  truckTail(stop, tail);
  let { x, z } = tail;
  let metres = 0;
  const left = [...bins];
  const order: number[] = [];
  const tipped: number[] = [];
  while (left.length > 0) {
    let next = 0;
    for (let index = 1; index < left.length; index++) if (hypot2(at[left[index]! * 2]! - x, at[left[index]! * 2 + 1]! - z) < hypot2(at[left[next]! * 2]! - x, at[left[next]! * 2 + 1]! - z)) next = index;
    const [bin] = left.splice(next, 1);
    metres += hypot2(at[bin! * 2]! - x, at[bin! * 2 + 1]! - z);
    x = at[bin! * 2]!;
    z = at[bin! * 2 + 1]!;
    order.push(bin!);
    tipped.push(metres / CREW_PACE + order.length * EMPTY_SECONDS);
  }
  metres += hypot2(tail.x - x, tail.z - z);
  return { order, tipped, seconds: Math.ceil(metres / CREW_PACE + order.length * EMPTY_SECONDS) };
}

/** A bin across the road counts as this much farther (m): the collector works his own side of the street. */
const ACROSS_ROAD = 20;

/** How far (m) bin `bin` is from `stop` for its collector. */
function binReach(at: Float32Array, bin: number, stop: ServiceStop): number {
  const dx = at[bin * 2]! - stop.x;
  const dz = at[bin * 2 + 1]! - stop.z;
  return hypot2(dx, dz) + (dx * stop.kerbX + dz * stop.kerbZ < 0 ? ACROSS_ROAD : 0);
}

/** The services of a city of `residents` people. */
export function buildCityTransit(map: OpenWorldMap, residents: number): CityTransit {
  const kerbs = serviceKerbs();
  const at = map.bins ?? new Float32Array(0);
  const rounds = kerbs.truck.map((spots) => spots.map((spot) => ({ spot, stop: stopAt(map, spot), bins: [] as number[] })));
  const every = rounds.flat();
  for (let bin = 0; bin * 2 < at.length; bin++) {
    let nearest = every[0]!;
    for (const candidate of every) if (binReach(at, bin, candidate.stop) < binReach(at, bin, nearest.stop)) nearest = candidate;
    nearest.bins.push(bin);
  }
  return {
    shared: residents <= SHARED_RESIDENTS,
    bus: busLine(),
    stops: kerbs.bus.map((spot) => stopAt(map, spot)),
    sweeps: residents <= SHARED_RESIDENTS ? [] : sweeperRounds(),
    iceCream: residents <= SHARED_RESIDENTS ? [] : iceCreamRounds().map((round) => ({ ...round, stops: round.spots.map((spot) => stopAt(map, spot)) })),
    rounds: rounds.map((stops) => {
      const walked = stops.map(({ stop, bins }) => walkBins(at, stop, bins));
      const timed = truckRound(stops.map(({ spot }) => spot), (index) => walked[index]!.seconds);
      const tipped = new Float64Array(at.length / 2).fill(-1);
      for (const [index, walk] of walked.entries()) for (const [turn, bin] of walk.order.entries()) tipped[bin] = timed.due[index]! + walk.tipped[turn]!;
      return { ...timed, stops: stops.map(({ stop }) => stop), bins: walked.map(({ order }) => order), tipped };
    }),
  };
}
