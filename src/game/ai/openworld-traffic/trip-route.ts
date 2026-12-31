import { detCos, detSin, hypot2 } from "../../kernel/physics-core.js";
import { clamp } from "../../kernel/scalar.ts";
import { HEADING_COUNT, HEADING_DX, HEADING_DZ, isOuterLane, laneLength, rightX, rightZ, type RoadNetwork } from "../../world/openworld/openworld-roads.ts";
import { laneOfSpot, type ParkingSpots } from "../../world/openworld/openworld-parking.ts";
import { CRUISE_SPEED, LEFT_TURN_SPEED, NOSE_OVERHANG, PARK_SPEED, PARK_SWING, RIGHT_TURN_SPEED, ROUTE_POINTS, ROUTE_SIGNALS, STOP_MARGIN, TURN_PENALTY, TURN_STEPS } from "./traffic-constants.ts";
import { phaseOfApproach } from "./traffic-lights.ts";
import { STANDING, type TrafficContext } from "./traffic-ports.ts";

/** Points of a swing between the lane and a space. */
const SWING_STEPS = 5;
/** A space ahead on the same lane needs this much room (m) for a pull-out, a straight and a pull-in; nearer, the trip is a loop round the block. */
const AHEAD_MINIMUM = 2 * PARK_SWING + 3;
/** Lanes a trip chains at most: a corner to corner trip on the 4 x 4 grid with a loop round a block. */
const LANES_PER_TRIP = 24;
/** So many metres (m) of other streets somebody on the run drives rather than one length of an outer one: there is nothing there to lose the police in. */
const OUTER_DETOUR = 400;
/** Turn codes: the heading step from the lane a car leaves to the lane it takes. */
const TURN = { straight: 0, right: 1, left: 3 } as const;
const TURNS = [TURN.straight, TURN.right, TURN.left] as const;
/** Route points nearer than this to the last (m) are the same point. */
const SAME_POINT = 0.05;
/** A route planned from where a car is rejoins its lane's line this far (m) ahead of it: a gentle merge at speed. */
const REJOIN_LEAD = 8;
/** One that turns off in the crossing it stands in is on the line of the lane it takes this far (m) past the box. */
const TURN_OFF_LEAD = 3;
/** A car drives a lane when it faces along it within 60 degrees (the cosine). */
const FACING_COS = 0.5;

/** A car's way: points along its lanes, through its turns, into the space it is going to, and the signals it crosses. Filled by `RoutePlanner`, read by the driver. */
export class TripRoute {
  readonly x = new Float32Array(ROUTE_POINTS);
  readonly z = new Float32Array(ROUTE_POINTS);
  /** Distance (m) along the route to each point. */
  readonly arc = new Float32Array(ROUTE_POINTS);
  /** The fastest (m/s) a car may go at each point. */
  readonly cap = new Float32Array(ROUTE_POINTS);
  count = 0;
  /** Per signal: the arc (m) of its stop bar and of the box's edge, its junction and the phase that serves the car. */
  readonly barArc = new Float32Array(ROUTE_SIGNALS);
  readonly boxArc = new Float32Array(ROUTE_SIGNALS);
  readonly signalJunction = new Int16Array(ROUTE_SIGNALS);
  readonly signalPhase = new Uint8Array(ROUTE_SIGNALS);
  /** Per signal: the lane the car drives into past it. */
  readonly nextLane = new Int16Array(ROUTE_SIGNALS);
  signalCount = 0;
  /** The point its swing into the space begins at, and whether that swings wide of a car right behind the space. */
  pullIn = 0;
  isWide = false;

  get length(): number {
    return this.count === 0 ? 0 : this.arc[this.count - 1]!;
  }

  /** Where (arc, m) the centre of a car stops for signal `signal`: its nose short of the bar. */
  stopArc(signal: number): number {
    return this.barArc[signal]! - NOSE_OVERHANG - STOP_MARGIN;
  }

  clear(): void {
    this.count = 0;
    this.signalCount = 0;
  }
}

/** Where a car is on its route: the segment it is on and the arc length (m) of the nearest point. */
type RouteProjection = { segment: number; arc: number };

export function blankRouteProjection(): RouteProjection {
  return { segment: 0, arc: 0 };
}

/** The nearest point of the route at or after `hint`'s segment; never looks back, so a car's progress only grows. */
export function projectOnRoute(route: TripRoute, x: number, z: number, hint: number, out: RouteProjection): void {
  let segment = clamp(hint, 0, Math.max(0, route.count - 2));
  while (segment < route.count - 2) {
    const dx = route.x[segment + 1]! - route.x[segment]!;
    const dz = route.z[segment + 1]! - route.z[segment]!;
    const along = ((x - route.x[segment]!) * dx + (z - route.z[segment]!) * dz) / (dx * dx + dz * dz);
    if (along < 1) break;
    segment++;
  }
  const dx = route.x[segment + 1]! - route.x[segment]!;
  const dz = route.z[segment + 1]! - route.z[segment]!;
  const length = hypot2(dx, dz);
  const along = clamp(((x - route.x[segment]!) * dx + (z - route.z[segment]!) * dz) / (length * length), 0, 1);
  out.segment = segment;
  out.arc = route.arc[segment]! + along * length;
}

/** The point `arc` m along the route (clamped to its ends) and the unit direction there, searching on from `segment`. Returns the segment it was found on. */
export function pointAtArc(route: TripRoute, arc: number, segment: number, out: { x: number; z: number; tx: number; tz: number }): number {
  let k = clamp(segment, 0, Math.max(0, route.count - 2));
  while (k < route.count - 2 && route.arc[k + 1]! < arc) k++;
  while (k > 0 && route.arc[k]! > arc) k--;
  const dx = route.x[k + 1]! - route.x[k]!;
  const dz = route.z[k + 1]! - route.z[k]!;
  const length = route.arc[k + 1]! - route.arc[k]!;
  const along = clamp((arc - route.arc[k]!) / length, 0, 1);
  out.x = route.x[k]! + dx * along;
  out.z = route.z[k]! + dz * along;
  out.tx = dx / length;
  out.tz = dz / length;
  return k;
}

/** A car's middle every so far (m) along a route is tried for a halt. */
const HALT_STEP = 2;
const _middle = { x: 0, z: 0, tx: 0, tz: 0 };

/**
 * Where on `route` (arc, m), from `after` on, a car halts in its lane with the point `doors` m behind its middle as near (x, z) as it gets, clear of the crossings and before its swing into a space.
 * Leaves in `out` the arc and how near that is; Infinity where there is no such place.
 */
export function haltOnRoute(route: TripRoute, network: RoadNetwork, x: number, z: number, doors: number, after: number, out: { arc: number; gap: number }): void {
  out.arc = Infinity;
  out.gap = Infinity;
  const last = route.count === 0 ? 0 : route.arc[route.pullIn]!;
  const clear = network.stopBar + NOSE_OVERHANG;
  let segment = 0;
  for (let arc = after; arc < last; arc += HALT_STEP) {
    segment = pointAtArc(route, arc, segment, _middle);
    const gap = hypot2(_middle.x - doors * _middle.tx - x, _middle.z - doors * _middle.tz - z);
    if (gap >= out.gap || isAtJunction(network, _middle.x, _middle.z, clear)) continue;
    out.arc = arc;
    out.gap = gap;
  }
}

function isAtJunction(network: RoadNetwork, x: number, z: number, clear: number): boolean {
  for (let junction = 0; junction < network.junctionCount; junction++) if (Math.abs(x - network.junctionX[junction]!) < clear && Math.abs(z - network.junctionZ[junction]!) < clear) return true;
  return false;
}

/**
 * The lane a car at (x, z) heading `yaw` drives: of the lanes it faces along whose street it stands on between the junctions' centres, the one whose line is nearest; -1 when none.
 * Leaves in `out` how far (m) along it the car is, and how far to the right of the street's middle.
 */
export function laneAt(network: RoadNetwork, x: number, z: number, yaw: number, out: { along: number; side: number }): number {
  const facingX = detSin(yaw);
  const facingZ = detCos(yaw);
  let best = -1;
  let bestOff = Infinity;
  for (let lane = 0; lane < network.junctionCount * HEADING_COUNT; lane++) {
    if (network.neighbour[lane]! < 0) continue;
    const heading = lane % HEADING_COUNT;
    if (facingX * HEADING_DX[heading]! + facingZ * HEADING_DZ[heading]! < FACING_COS) continue;
    const junction = Math.floor(lane / HEADING_COUNT);
    const dx = x - network.junctionX[junction]!;
    const dz = z - network.junctionZ[junction]!;
    const along = dx * HEADING_DX[heading]! + dz * HEADING_DZ[heading]!;
    const side = dx * rightX(heading) + dz * rightZ(heading);
    const off = Math.abs(side - network.laneOffset);
    // In the box before the lane's junction a car is on the lane that comes in from behind; where no street does, it is on this one already.
    const begins = network.neighbour[junction * HEADING_COUNT + ((heading + 2) % HEADING_COUNT)]! >= 0 ? 0 : -network.boxHalf;
    if (along < begins || along > laneLength(network, heading) || Math.abs(side) > network.boxHalf || off >= bestOff) continue;
    best = lane;
    bestOff = off;
    out.along = along;
    out.side = side;
  }
  return best;
}

function smoothStep(share: number): number {
  return share * share * (3 - 2 * share);
}

/** Plans trips over the lanes: the cheapest chain of lanes from one space's lane to another's (a turn costs `TURN_PENALTY` m), then the points and signals along it. Allocates only at construction. */
export class RoutePlanner {
  private readonly network: RoadNetwork;
  private readonly spots: ParkingSpots;
  /** Whose each space is and what stands in it; null: every space is free. */
  private readonly kerb: Pick<TrafficContext, "taken" | "standing"> | null;
  private readonly lanes: number;
  private readonly cost: Float32Array;
  private readonly previous: Int16Array;
  private readonly settled: Uint8Array;
  private readonly chain = new Int16Array(LANES_PER_TRIP);
  private chainCount = 0;
  /** Per lane, 1 where the next trip planned keeps out if any other way leads there: its driver knows it is shut. */
  readonly avoided: Uint8Array;
  /** Whether the next trip planned is somebody's on the run, who takes an outer street only for want of another way (`OUTER_DETOUR`). */
  shunsOuter = false;
  /** Per lane, 1 on an outer street. */
  readonly outer: Uint8Array;
  private readonly start = { along: 0, side: 0 };
  private route: TripRoute = new TripRoute();

  constructor(network: RoadNetwork, spots: ParkingSpots, kerb: Pick<TrafficContext, "taken" | "standing"> | null = null) {
    this.network = network;
    this.spots = spots;
    this.kerb = kerb;
    this.lanes = network.junctionCount * HEADING_COUNT;
    this.cost = new Float32Array(this.lanes);
    this.previous = new Int16Array(this.lanes);
    this.settled = new Uint8Array(this.lanes);
    this.avoided = new Uint8Array(this.lanes);
    this.outer = Uint8Array.from({ length: this.lanes }, (_, lane) => (isOuterLane(network, Math.floor(lane / HEADING_COUNT), lane % HEADING_COUNT) ? 1 : 0));
  }

  /** Writes the route from space `fromSpot` to space `toSpot` into `route`; false when there is none (the same space, or a chain longer than a trip holds). */
  plan(route: TripRoute, fromSpot: number, toSpot: number): boolean {
    route.clear();
    if (fromSpot === toSpot) return false;
    this.route = route;
    const start = laneOfSpot(this.spots, fromSpot);
    const goal = laneOfSpot(this.spots, toSpot);
    const ahead = start === goal && this.spots.along[toSpot]! >= this.spots.along[fromSpot]! + AHEAD_MINIMUM;
    if (ahead) {
      this.chain[0] = start;
      this.chainCount = 1;
    } else if (!this.search(start, goal)) return false;
    this.emitPullOut(fromSpot);
    for (let index = 0; index < this.chainCount - 1; index++) this.emitLaneEnd(index);
    this.emitPullIn(toSpot, this.swingsWide(toSpot));
    return route.count < ROUTE_POINTS;
  }

  /**
   * Writes the route from a car at (x, z) heading `yaw` to space `toSpot` into `route`: from the car, back onto its lane's line `REJOIN_LEAD` m ahead, along the lanes and into the space, with no pull-out.
   * False when the car is on no lane it faces along, or there is no way. `straightOn`: whatever the shortest way is, it crosses the next junction straight on, and there is no way when the street beyond is shut.
   */
  planFrom(route: TripRoute, x: number, z: number, yaw: number, toSpot: number, straightOn = false): boolean {
    route.clear();
    this.route = route;
    const { network, spots } = this;
    let start = laneAt(network, x, z, yaw, this.start);
    if (start < 0) return false;
    let { along } = this.start;
    const length = laneLength(network, start % HEADING_COUNT);
    // In the box at its lane's far end the car is already crossing: it goes on straight, or turns off there where no street does.
    let turnsOff = false;
    if (along > length - network.boxHalf) {
      const next = network.neighbour[start]! * HEADING_COUNT + (start % HEADING_COUNT);
      turnsOff = network.neighbour[next]! < 0;
      if (!turnsOff) {
        start = next;
        along -= length;
      }
    }
    const goal = laneOfSpot(spots, toSpot);
    // Straight on is no way into a street that is shut, unless he is going there: neither from its mouth nor over the next junction.
    if (straightOn && this.avoided[start] === 1 && start !== goal) return false;
    const heading = start % HEADING_COUNT;
    const rejoin = Math.min(along + REJOIN_LEAD, laneLength(network, heading) - network.boxHalf);
    if (straightOn) {
      const beyond = network.neighbour[start]! * HEADING_COUNT + heading;
      if (network.neighbour[beyond]! < 0 || (this.avoided[beyond] === 1 && beyond !== goal)) return false;
      if (beyond === goal) {
        this.chain[0] = goal;
        this.chainCount = 1;
      } else if (!this.search(beyond, goal)) return false;
      this.chain.copyWithin(1, 0, this.chainCount++);
      this.chain[0] = start;
    } else if (start === goal && spots.along[toSpot]! >= rejoin + PARK_SWING) {
      this.chain[0] = start;
      this.chainCount = 1;
    } else if (!this.search(start, goal)) return false;
    if (turnsOff) {
      this.chain.copyWithin(0, 1, this.chainCount--);
      this.addPoint(x, z, LEFT_TURN_SPEED);
      this.pushOnLane(Math.floor(this.chain[0]! / HEADING_COUNT), this.chain[0]! % HEADING_COUNT, network.boxHalf + TURN_OFF_LEAD, network.laneOffset, LEFT_TURN_SPEED);
    } else {
      this.addPoint(x, z, CRUISE_SPEED);
      this.pushOnLane(Math.floor(start / HEADING_COUNT), heading, rejoin, network.laneOffset, CRUISE_SPEED);
    }
    for (let index = 0; index < this.chainCount - 1; index++) this.emitLaneEnd(index);
    this.emitPullIn(toSpot, this.swingsWide(toSpot));
    return route.count < ROUTE_POINTS;
  }

  /** The cheapest chain of lanes from `start` to `goal` that keeps out of the `avoided` ones between, or, where there is none, the cheapest there is. Fills `chain`. */
  private search(start: number, goal: number): boolean {
    return this.searchLanes(start, goal, true) || this.searchLanes(start, goal, false);
  }

  /** Dijkstra over lanes from `start` to `goal`, the goal reached by at least one turn (a space behind the car's own is a trip round the block); `keepsOut`: of the `avoided` lanes. Fills `chain`. */
  private searchLanes(start: number, goal: number, keepsOut: boolean): boolean {
    const { network } = this;
    this.cost.fill(Infinity);
    this.settled.fill(0);
    this.previous.fill(-1);
    this.cost[start] = 0;
    let loopCost = Infinity;
    let loopFrom = -1;
    for (;;) {
      let lane = -1;
      let best = Infinity;
      for (let candidate = 0; candidate < this.lanes; candidate++) {
        if (this.settled[candidate] === 1 || this.cost[candidate]! >= best) continue;
        best = this.cost[candidate]!;
        lane = candidate;
      }
      if (lane < 0 || (lane === goal && lane !== start)) break;
      this.settled[lane] = 1;
      const heading = lane % HEADING_COUNT;
      const next = network.neighbour[lane]!;
      for (let turnIndex = 0; turnIndex < TURNS.length; turnIndex++) {
        const turn = TURNS[turnIndex]!;
        const target = next * HEADING_COUNT + ((heading + turn) % HEADING_COUNT);
        if (network.neighbour[target]! < 0 || (keepsOut && this.avoided[target] === 1 && target !== goal)) continue;
        const through = best + laneLength(network, heading) + (turn === TURN.straight ? 0 : TURN_PENALTY) + (this.shunsOuter && this.outer[target] === 1 ? OUTER_DETOUR : 0);
        if (target === start && start === goal) {
          if (through < loopCost) {
            loopCost = through;
            loopFrom = lane;
          }
        } else if (through < this.cost[target]!) {
          this.cost[target] = through;
          this.previous[target] = lane;
        }
      }
    }
    const loop = start === goal;
    if (loop ? loopFrom < 0 : this.cost[goal] === Infinity) return false;
    let count = 0;
    let lane = loop ? loopFrom : goal;
    while (lane >= 0 && count < LANES_PER_TRIP - 1) {
      this.chain[count++] = lane;
      lane = this.previous[lane]!;
    }
    if (lane >= 0) return false;
    this.chain.subarray(0, count).reverse();
    if (loop) this.chain[count++] = goal;
    this.chainCount = count;
    return true;
  }

  private addPoint(x: number, z: number, cap: number): void {
    const route = this.route;
    const last = route.count - 1;
    if (last >= 0 && hypot2(x - route.x[last]!, z - route.z[last]!) < SAME_POINT) {
      route.cap[last] = Math.min(route.cap[last]!, cap);
      return;
    }
    if (route.count >= ROUTE_POINTS) return;
    route.x[route.count] = x;
    route.z[route.count] = z;
    route.cap[route.count] = cap;
    route.arc[route.count] = last < 0 ? 0 : route.arc[last]! + hypot2(x - route.x[last]!, z - route.z[last]!);
    route.count++;
  }

  /** The ground point `along` m ahead of junction `junction`'s centre in `heading` and `lateral` m to its right. */
  private laneX(junction: number, heading: number, along: number, lateral: number): number {
    return this.network.junctionX[junction]! + HEADING_DX[heading]! * along + rightX(heading) * lateral;
  }

  private laneZ(junction: number, heading: number, along: number, lateral: number): number {
    return this.network.junctionZ[junction]! + HEADING_DZ[heading]! * along + rightZ(heading) * lateral;
  }

  private pushOnLane(junction: number, heading: number, along: number, lateral: number, cap: number): void {
    this.addPoint(this.laneX(junction, heading, along, lateral), this.laneZ(junction, heading, along, lateral), cap);
  }

  private emitPullOut(spot: number): void {
    const { network, spots } = this;
    const junction = spots.junction[spot]!;
    const heading = spots.heading[spot]!;
    for (let step = 0; step <= SWING_STEPS; step++) {
      const lateral = network.parkingOffset + (network.laneOffset - network.parkingOffset) * smoothStep(step / SWING_STEPS);
      this.pushOnLane(junction, heading, spots.along[spot]! + (PARK_SWING * step) / SWING_STEPS, lateral, PARK_SPEED);
    }
  }

  /** Lane `index` of the chain ends at a junction: the box's edge, the signal there, and the turn into the next lane. */
  private emitLaneEnd(index: number): void {
    const { network, route } = this;
    const lane = this.chain[index]!;
    const heading = lane % HEADING_COUNT;
    const junction = network.neighbour[lane]!;
    const nextHeading = this.chain[index + 1]! % HEADING_COUNT;
    const turn = (nextHeading - heading + HEADING_COUNT) % HEADING_COUNT;
    const cap = turn === TURN.straight ? CRUISE_SPEED : turn === TURN.right ? RIGHT_TURN_SPEED : LEFT_TURN_SPEED;
    const offset = network.laneOffset;
    this.pushOnLane(junction, heading, -network.boxHalf, offset, cap);
    if (route.signalCount < ROUTE_SIGNALS) {
      const signal = route.signalCount++;
      route.boxArc[signal] = route.arc[route.count - 1]!;
      route.barArc[signal] = route.boxArc[signal]! - (network.stopBar - network.boxHalf);
      route.signalJunction[signal] = junction;
      route.signalPhase[signal] = phaseOfApproach(heading, turn === TURN.left);
      route.nextLane[signal] = this.chain[index + 1]!;
    }
    const toX = this.laneX(junction, nextHeading, network.boxHalf, offset);
    const toZ = this.laneZ(junction, nextHeading, network.boxHalf, offset);
    if (turn === TURN.straight) {
      this.addPoint(toX, toZ, cap);
      return;
    }
    // The incoming and outgoing lane lines cross at the curve's control point; the incoming line meets the outgoing one `offset` ahead or behind the junction's centre.
    const crossing = offset * (rightX(nextHeading) * HEADING_DX[heading]! + rightZ(nextHeading) * HEADING_DZ[heading]!);
    const controlX = this.laneX(junction, heading, crossing, offset);
    const controlZ = this.laneZ(junction, heading, crossing, offset);
    const fromX = route.x[route.count - 1]!;
    const fromZ = route.z[route.count - 1]!;
    for (let step = 1; step <= TURN_STEPS; step++) {
      const share = step / TURN_STEPS;
      const keep = 1 - share;
      this.addPoint(keep * keep * fromX + 2 * keep * share * controlX + share * share * toX, keep * keep * fromZ + 2 * keep * share * controlZ + share * share * toZ, cap);
    }
  }

  /** Whether the space behind `spot` is somebody's or a car stands in it: then nobody gets into `spot` straight without reversing. */
  isTight(spot: number): boolean {
    const { kerb, spots } = this;
    return kerb !== null && spot > spots.laneStart[laneOfSpot(spots, spot)]! && (kerb.taken[spot - 1] === 1 || kerb.standing[spot - 1] !== STANDING.none);
  }

  /** Whether a car swings into `spot` wide of the space behind it. A car that stands for good there is there only while a player is near: it counts though it is not there yet. */
  private swingsWide(spot: number): boolean {
    const { spots } = this;
    return this.isTight(spot) || (spot > spots.laneStart[laneOfSpot(spots, spot)]! && spots.stays[spot - 1] === 1);
  }

  /** Lays the end of `route`, into `spot`, afresh if somebody has come to the space behind that one, or gone from it, since it was laid. `carBehind`: a car stands there that is in nobody's books (a player's, a wreck). */
  layPullIn(route: TripRoute, spot: number, carBehind: boolean): void {
    const isWide = carBehind || this.swingsWide(spot);
    if (isWide === route.isWide) return;
    this.route = route;
    route.count = route.pullIn;
    this.emitPullIn(spot, isWide);
  }

  /**
   * The last lane runs to where the swing into the space begins, then swings into it and ends on its middle: along the kerb a step before that, it straightens out over the last one. Into a tight space
   * (`isWide`) it swings a step less far instead, and stands slantwise: straight in, it would drive through the corner of the car behind.
   */
  private emitPullIn(spot: number, isWide: boolean): void {
    const { network, route, spots } = this;
    route.pullIn = route.count;
    route.isWide = isWide;
    const swingSteps = isWide ? SWING_STEPS + 1 : SWING_STEPS - 1;
    const junction = spots.junction[spot]!;
    const heading = spots.heading[spot]!;
    const swingStart = spots.along[spot]! - PARK_SWING;
    this.pushOnLane(junction, heading, swingStart, network.laneOffset, CRUISE_SPEED);
    for (let step = 1; step <= SWING_STEPS; step++) {
      const lateral = network.laneOffset + (network.parkingOffset - network.laneOffset) * smoothStep(Math.min(1, step / swingSteps));
      this.pushOnLane(junction, heading, swingStart + (PARK_SWING * step) / SWING_STEPS, lateral, PARK_SPEED);
    }
  }
}
