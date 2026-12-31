import { hypot2 } from "../../kernel/physics-core.js";
import { PARKING_SPACE } from "../../world/openworld/openworld-parking.ts";
import { AMBULANCE_DEPOT_METRES, AMBULANCE_LOAD_MOST, AMBULANCE_LOAD_SECONDS, AMBULANCE_QUEUE } from "./traffic-constants.ts";
import { LEASE, type DrivenCar, type MoverFleet } from "./mover-fleet.ts";
import { spotUnseen, type TrafficContext } from "./traffic-ports.ts";

/** Where a call is: nothing out, on its way to the scene, loading at it, or driving off. */
export const AMBULANCE = { idle: 0, coming: 1, loading: 2, leaving: 3 } as const;
type AmbulanceState = (typeof AMBULANCE)[keyof typeof AMBULANCE];

/** It stands this much (m) farther off for a space with none behind it, and this much for a space rather than in the lane. */
const BEHIND_WORTH = 15;
const LANE_WORTH = 6;
/** Its crew get out this far (m) behind its middle. */
const DOORS = 4.5;
/** It is on its way to a space no farther (m) than this from her, wherever it halts. */
const GOES_BY = 80;
/** Held up this near (m) her it stops there. */
const HELD_NEAR = 12;
/** A call that could not go is tried again after this long (s): to look for its way takes as long as the whole crowd's step. */
const RETRY_SECONDS = 1;

/**
 * The open world's ambulance: one call at a time, the others wait their turn (`AMBULANCE_QUEUE`). `call` sends an ambulance (a white pickup under an ambulance's body, its lights on, leased from the movers) from a space at the edge of the district along the streets to beside whoever lies there, where it halts in the lane (`wayPast`) unless a free space is about as near,
 * where it stands `AMBULANCE_LOAD_SECONDS` with its lights on, or for as long as its crew are out of it (`crewIsOut`, `AMBULANCE_LOAD_MOST` at most), then drives to another far space and is put away once it gets there (or at once when no eye sees it and none is near).
 */
export class AmbulanceService {
  state: AmbulanceState = AMBULANCE.idle;
  /** The space the ambulance stands at while it loads, -1 when none is out. */
  scene = -1;
  /** Where the call it is out on was for (x, z: where the one run down lies), and who is down there (-1: unknown); meaningless while none is out. */
  sceneX = 0;
  sceneZ = 0;
  victim = -1;
  /** Called with the victim (-1: unknown) when the ambulance has loaded and is about to leave: whoever holds their body lets it go. */
  onLoaded: ((victim: number) => void) | null = null;
  /** Whether its crew are still out of it or carry somebody; null: it has none to wait for. */
  crewIsOut: (() => boolean) | null = null;
  /** The calls that wait, the players' own first; those have places of their own beyond the city's `AMBULANCE_QUEUE`. */
  private readonly queueX = new Float64Array(2 * AMBULANCE_QUEUE);
  private readonly queueZ = new Float64Array(2 * AMBULANCE_QUEUE);
  private readonly queueVictim = new Int32Array(2 * AMBULANCE_QUEUE);
  private queued = 0;
  /** The crowd second the first waiting call was last tried at. */
  private triedAt = -Infinity;
  private queuedOfPlayers = 0;
  private handle: DrivenCar | null = null;
  private since = 0;
  private readonly context: TrafficContext;
  private readonly fleet: MoverFleet;

  constructor(context: TrafficContext, fleet: MoverFleet) {
    this.context = context;
    this.fleet = fleet;
  }

  /**
   * A call for someone down at (x, z), `victim` (-1: unknown), at crowd second `seconds`: the ambulance goes there, or when one is out already, or still on its way back, the call waits its turn. A player's own goes before the city's that wait, never before the one it is out on. False when none is in the pool or the queue is full.
   */
  call(x: number, z: number, seconds: number, victim = -1, isPlayers = false): boolean {
    if (this.fleet.ambulance === 0) return false;
    if (this.state === AMBULANCE.idle && this.queued === 0 && this.start(x, z, seconds, victim)) return true;
    if (this.queued >= (isPlayers ? 2 : 1) * AMBULANCE_QUEUE) return false;
    const turn = isPlayers ? this.queuedOfPlayers++ : this.queued;
    this.shiftQueue(turn + 1, turn);
    this.queueX[turn] = x;
    this.queueZ[turn] = z;
    this.queueVictim[turn] = victim;
    this.queued++;
    return true;
  }

  private start(x: number, z: number, seconds: number, victim: number): boolean {
    const scene = this.nearestSpot(x, z);
    if (scene < 0) return false;
    const depot = this.farSpot(scene);
    if (depot < 0) return false;
    const goal = this.wayPast(depot, scene, x, z);
    const handle = this.fleet.spawn(-1, depot, goal, LEASE.ambulance, Infinity, -1);
    if (handle === null) return false;
    this.handle = handle;
    this.scene = goal;
    this.sceneX = x;
    this.sceneZ = z;
    this.victim = victim;
    this.state = AMBULANCE.coming;
    this.since = seconds;
    return true;
  }

  /** The calls that wait from place `from` on move to place `to` on. */
  private shiftQueue(to: number, from: number): void {
    this.queueX.copyWithin(to, from, this.queued);
    this.queueZ.copyWithin(to, from, this.queued);
    this.queueVictim.copyWithin(to, from, this.queued);
  }

  /** The first waiting call goes now if it can; it keeps its turn when it cannot (no car, no space). */
  private startNext(seconds: number): void {
    if (this.queued === 0 || Math.abs(seconds - this.triedAt) < RETRY_SECONDS) return;
    this.triedAt = seconds;
    if (!this.start(this.queueX[0]!, this.queueZ[0]!, seconds, this.queueVictim[0]!)) return;
    this.shiftQueue(0, 1);
    this.queued--;
    this.queuedOfPlayers = Math.max(0, this.queuedOfPlayers - 1);
  }

  /** The engine's index of the ambulance's car, -1 while none is out. */
  get carIndex(): number {
    return this.handle === null ? -1 : this.handle.index;
  }

  step(seconds: number): void {
    const handle = this.handle;
    if (handle === null) {
      this.startNext(seconds);
      return;
    }
    // With its street shut it goes to another space than it was sent to.
    if (this.state === AMBULANCE.coming && !handle.lost) {
      this.scene = this.fleet.spotOf(handle.index);
      this.fleet.haltBeside(handle, this.sceneX, this.sceneZ, DOORS, this.gapOf(this.scene, this.sceneX, this.sceneZ) - LANE_WORTH);
    }
    if (handle.lost) {
      this.end();
    } else if (this.state === AMBULANCE.coming && (handle.arrived || this.fleet.isBeside(handle, this.sceneX, this.sceneZ, HELD_NEAR))) {
      this.state = AMBULANCE.loading;
      this.since = seconds;
    } else if (this.state === AMBULANCE.loading && seconds - this.since >= (this.crewIsOut?.() === true ? AMBULANCE_LOAD_MOST : AMBULANCE_LOAD_SECONDS)) {
      this.state = AMBULANCE.leaving;
      this.since = seconds;
      this.onLoaded?.(this.victim);
      if (!this.fleet.redirect(handle, this.farSpot(this.scene))) this.release(handle);
    } else if (this.state === AMBULANCE.leaving && (handle.arrived || this.unseenAndFar(handle, seconds))) this.release(handle);
  }

  private release(handle: DrivenCar): void {
    this.fleet.despawn(handle);
    this.end();
  }

  private end(): void {
    this.handle = null;
    this.scene = -1;
    this.victim = -1;
    this.state = AMBULANCE.idle;
  }

  private unseenAndFar(handle: DrivenCar, seconds: number): boolean {
    const { sight, sightBase } = this.context;
    const car = handle.car;
    return !sight.near(car.group.position.x, car.group.position.z, AMBULANCE_DEPOT_METRES / 2) && sight.unseenFor(sightBase + handle.index - this.fleet.first, seconds) >= sight.hideGrace;
  }

  private gapOf(spot: number, x: number, z: number): number {
    const { spots } = this.context;
    return hypot2(spots.x[spot]! - x, spots.z[spot]! - z);
  }

  /** The free space it is sent to from space `depot` for a call at (x, z): most of the curb is parked full, so rather than `near`, the nearest, one its way to which leads close by her, where it halts in the lane. */
  private wayPast(depot: number, near: number, x: number, z: number): number {
    const { spots, taken } = this.context;
    let best = near;
    let bestCost = this.gapOf(near, x, z);
    for (let spot = 0; spot < spots.count; spot++) {
      if (spots.stays[spot] === 1 || taken[spot] === 1 || this.gapOf(spot, x, z) > GOES_BY) continue;
      const cost = this.fleet.haltOnWay(depot, spot, x, z, DOORS) + LANE_WORTH;
      if (cost >= bestCost) continue;
      best = spot;
      bestCost = cost;
    }
    return best;
  }

  /** The free space nearest (x, z), one with a car in the space behind it only when that saves `BEHIND_WORTH` m: she goes in at its back doors. -1 when there is none. */
  private nearestSpot(x: number, z: number): number {
    const { spots, taken } = this.context;
    const isFree = (spot: number): boolean => spots.stays[spot] === 0 && taken[spot] === 0;
    let best = -1;
    let bestCost = Infinity;
    for (let spot = 0; spot < spots.count; spot++) {
      if (!isFree(spot)) continue;
      const hasBehind = spot > 0 && hypot2(spots.x[spot - 1]! - spots.x[spot]!, spots.z[spot - 1]! - spots.z[spot]!) < 1.1 * PARKING_SPACE;
      const cost = hypot2(spots.x[spot]! - x, spots.z[spot]! - z) + (hasBehind && !isFree(spot - 1) ? BEHIND_WORTH : 0);
      if (cost >= bestCost) continue;
      bestCost = cost;
      best = spot;
    }
    return best;
  }

  /** The free space farthest from space `from` and at least `AMBULANCE_DEPOT_METRES` from it, one no eye sees before one some eye does; -1 when there is none. */
  private farSpot(from: number): number {
    const { spots, taken } = this.context;
    if (from < 0) return -1;
    let best = -1;
    let bestUnseen = false;
    let bestDistance = 0;
    for (let spot = 0; spot < spots.count; spot++) {
      if (spots.stays[spot] === 1 || taken[spot] === 1) continue;
      const distance = hypot2(spots.x[spot]! - spots.x[from]!, spots.z[spot]! - spots.z[from]!);
      if (distance < AMBULANCE_DEPOT_METRES) continue;
      const unseen = spotUnseen(this.context, spot);
      const better = best < 0 || (unseen && !bestUnseen) || (unseen === bestUnseen && distance > bestDistance);
      if (!better) continue;
      best = spot;
      bestUnseen = unseen;
      bestDistance = distance;
    }
    return best;
  }
}
