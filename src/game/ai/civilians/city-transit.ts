import { detAtan2, hypot2 } from "../../kernel/physics-core.js";
import { HEADING_DX, HEADING_DZ, rightX, rightZ } from "../../world/openworld/openworld-roads.ts";
import { serviceKerbs } from "../../world/openworld/openworld-transit.ts";
import type { OpenWorldMap } from "../../world/openworld/walk-graph.ts";
import { busLine, truckRound, type BusLine, type ServiceRound } from "../openworld-traffic/service-timetable.ts";
import { CYCLE_SECONDS } from "../openworld-traffic/traffic-lights.ts";
import { DAYS_PER_WEEK, HOURS_PER_GAME_DAY, MINUTES_PER_GAME_HOUR } from "./civilian-constants.ts";
import { nearestNode } from "./crowd-places.ts";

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

/** The bus and the rubbish truck as the brain knows them: a pure function of the layout, the same in the worker and on every peer. */
export type CityTransit = { readonly bus: BusLine; readonly stops: readonly ServiceStop[]; readonly rounds: readonly TruckRound[]; readonly shared: boolean };

/** The truck sets out at this game hour, before the shops open, for the rounds of the weekday (Monday first; none on a Sunday), with this long (s) between two. */
const TRUCK_HOUR = 5;
const ROUNDS_OF_WEEKDAY: readonly (readonly number[])[] = [[0, 1], [2, 3], [0, 1], [2, 3], [0, 1], [2, 3], []];
const TURNROUND_SECONDS = 20;

/** Which round the truck is on and how far into it (s): what `readTruck` fills. */
export class TruckClock {
  round = -1;
  since = 0;
}

/** The truck's round at crowd second `seconds` into `out`; false while it is on none. Each begins on a whole light cycle, as its times were reckoned. */
export function readTruck(transit: CityTransit, startHour: number, startWeekday: number, seconds: number, out: TruckClock): boolean {
  // A crowd second is a game minute.
  const day = Math.floor((seconds / MINUTES_PER_GAME_HOUR + startHour) / HOURS_PER_GAME_DAY);
  const rounds = ROUNDS_OF_WEEKDAY[(day + startWeekday) % DAYS_PER_WEEK]!;
  let start = Math.ceil(((day * HOURS_PER_GAME_DAY + TRUCK_HOUR - startHour) * MINUTES_PER_GAME_HOUR) / CYCLE_SECONDS) * CYCLE_SECONDS;
  for (let turn = 0; turn < rounds.length; turn++) {
    out.round = rounds[turn]!;
    out.since = seconds - start;
    if (out.since < 0) return false;
    if (out.since < transit.rounds[out.round]!.seconds) return true;
    start = Math.ceil((start + transit.rounds[out.round]!.seconds + TURNROUND_SECONDS) / CYCLE_SECONDS) * CYCLE_SECONDS;
  }
  return false;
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

/** The services of a city of `residents` people. */
export function buildCityTransit(map: OpenWorldMap, residents: number): CityTransit {
  const kerbs = serviceKerbs();
  const at = map.bins ?? new Float32Array(0);
  const rounds = kerbs.truck.map((spots) => spots.map((spot) => ({ spot, stop: stopAt(map, spot), bins: [] as number[] })));
  const every = rounds.flat();
  for (let bin = 0; bin * 2 < at.length; bin++) {
    let nearest = every[0]!;
    for (const candidate of every) if (hypot2(candidate.stop.x - at[bin * 2]!, candidate.stop.z - at[bin * 2 + 1]!) < hypot2(nearest.stop.x - at[bin * 2]!, nearest.stop.z - at[bin * 2 + 1]!)) nearest = candidate;
    nearest.bins.push(bin);
  }
  return {
    shared: residents <= SHARED_RESIDENTS,
    bus: busLine(),
    stops: kerbs.bus.map((spot) => stopAt(map, spot)),
    rounds: rounds.map((stops) => {
      const walked = stops.map(({ stop, bins }) => walkBins(at, stop, bins));
      const timed = truckRound(stops.map(({ spot }) => spot), (index) => walked[index]!.seconds);
      const tipped = new Float64Array(at.length / 2).fill(-1);
      for (const [index, walk] of walked.entries()) for (const [turn, bin] of walk.order.entries()) tipped[bin] = timed.due[index]! + walk.tipped[turn]!;
      return { ...timed, stops: stops.map(({ stop }) => stop), bins: walked.map(({ order }) => order), tipped };
    }),
  };
}
