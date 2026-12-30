import { detCos, detSin, hypot2 } from "../../kernel/physics-core.js";
import type { AiCar } from "../derby-ai.ts";
import type { DoorSpot } from "../civilians/civilian-car-door.ts";
import { CROWD_ARRIVE_DISTANCE, HOME_CARS, LINE_UP_RUN, MAX_PATROL_CARS, PATROL_SLOTS, PATROL_START_DISTANCE } from "./crime-constants.ts";
import type { CarDriver, KerbSpace } from "./patrol-cars.ts";

/** So much more road (m) a car needs to line up for each metre it is off the lane, and to come round from the opposite way. */
const RUN_PER_ASIDE = 0.4;
const RUN_TO_TURN = 10;
/** From a car's middle to its nose or tail (m). */
const CAR_HALF_LENGTH = 2.5;

/** A car the traffic leased: its engine index, the driver slot the traffic applies when it is set (null: its own trip driver), whether it is on a call, so it leaves a kerb without waiting for a gap, and whether it is the law's no more. */
export type LeasedCar = { readonly index: number; readonly arrived: boolean; driver: CarDriver | null; onCall: boolean; readonly lost: boolean };

/** What the law uses of the open world's traffic (`OpenWorldTraffic` has all of it). */
export type TrafficApi = {
  readonly parkingSpots: { readonly count: number; readonly x: ArrayLike<number>; readonly z: ArrayLike<number>; readonly yaw: ArrayLike<number>; readonly stays: ArrayLike<number> };
  /** How far (m) from the street's middle its lane's and its kerb spaces' lines are, and the crossings' middles and how far the carriageways reach from them. */
  readonly network: { readonly laneOffset: number; readonly parkingOffset: number; readonly junctionCount: number; readonly junctionX: ArrayLike<number>; readonly junctionZ: ArrayLike<number>; readonly boxHalf: number };
  readonly snaps: readonly AiCar[];
  /** How many pool cars the law may lease. */
  readonly patrolPool: number;
  /** Where a person at the driver's door of car `carIndex` stands, into `out`; false for a car not in the field. */
  driverDoorSpotOf(carIndex: number, out: DoorSpot, far?: boolean): boolean;
  openDriverDoor(carIndex: number, radians: number, far?: boolean): void;
  nearestSpot(x: number, z: number): number;
  /** Whether no car stands at kerb space `spot` and none holds it. */
  spotIsFree(spot: number): boolean;
  /** Calls `listener` for every car that runs a red light until the returned function is called. */
  onRedLightRun(listener: (carIndex: number, x: number, z: number, seconds: number) => void): () => void;
  spawnDrivenCar(resident: number, fromSpot: number, toSpot: number, options?: { urgent?: boolean }): LeasedCar | null;
  despawn(handle: LeasedCar): void;
  drivenCarAt(carIndex: number): LeasedCar | null;
  /** Traffic car `carIndex` runs from patrol car `chaserIndex` until `endEvade`; false for a car that is not on a street trip of the traffic's. */
  evade(carIndex: number, chaserIndex: number): boolean;
  endEvade(carIndex: number): void;
  /** Re-plans a leased car's trip along the streets from where it is to space `toSpot`; false (trip kept) when there is no way or the car is off the street. */
  redirect(handle: LeasedCar, toSpot: number): boolean;
  residentOf(carIndex: number): number;
  /** How far (m) ahead of (x, z) along `yaw` the way is clear of people within `side` m of that line, `look` at most. */
  clearOfPeople(x: number, z: number, yaw: number, look: number, side: number): number;
};

/** The patrol cars' cars: leased from the traffic's pool as urgent trips from a space about `PATROL_START_DISTANCE` m from the scene to the space nearest it. */
export class TrafficPatrolPorts {
  private readonly traffic: TrafficApi;
  private readonly sirens: (carIndex: number, on: boolean) => void;
  private readonly leased: (LeasedCar | null)[] = Array.from({ length: PATROL_SLOTS }, () => null);

  private readonly blocked: (carIndex: number, far: boolean) => boolean;

  /** `sirens` turns car `carIndex` of the engine's list's light bar on or off (a police body's); `blocked`: whether there is no room to get out of it by its driver's door, or the `far` one. */
  constructor(traffic: TrafficApi, sirens: (carIndex: number, on: boolean) => void, blocked: (carIndex: number, far: boolean) => boolean = () => false) {
    this.blocked = blocked;
    this.traffic = traffic;
    this.sirens = sirens;
  }

  /** Cars the foot cops may have of their own: the pool's cars past the ones a case calls. */
  get homeCars(): number {
    return Math.max(0, Math.min(HOME_CARS, this.traffic.patrolPool - MAX_PATROL_CARS));
  }

  doorSpot(handle: number, out: DoorSpot, far = false): boolean {
    return this.traffic.driverDoorSpotOf(this.leased[handle]!.index, out, far);
  }

  openDoor(handle: number, radians: number, far = false): void {
    this.traffic.openDriverDoor(this.leased[handle]!.index, radians, far);
  }

  doorBlocked(handle: number, far: boolean): boolean {
    return this.blocked(this.leased[handle]!.index, far);
  }

  lease(toX: number, toZ: number): number {
    const slot = this.leased.indexOf(null);
    const to = this.traffic.nearestSpot(toX, toZ);
    const from = this.startSpot(toX, toZ, to);
    if (slot < 0 || to < 0 || from < 0) return -1;
    const handle = this.traffic.spawnDrivenCar(-1, from, to, { urgent: true });
    if (handle === null) return -1;
    this.leased[slot] = handle;
    return slot;
  }

  arrived(handle: number): boolean {
    return this.leased[handle]!.arrived;
  }

  lost(handle: number): boolean {
    return this.leased[handle]!.lost;
  }

  redirect(handle: number, toX: number, toZ: number): boolean {
    const to = this.traffic.nearestSpot(toX, toZ);
    return to >= 0 && this.traffic.redirect(this.leased[handle]!, to);
  }

  inCrossing(x: number, z: number): boolean {
    const { network } = this.traffic;
    const half = network.boxHalf + CAR_HALF_LENGTH;
    for (let junction = 0; junction < network.junctionCount; junction++) {
      if (Math.abs(x - network.junctionX[junction]!) < half && Math.abs(z - network.junctionZ[junction]!) < half) return true;
    }
    return false;
  }

  /** The space nearest (x, z) no car stands in or holds, `CROWD_ARRIVE_DISTANCE` m off at most, with road enough before it for the car to line up on its lane from where it is; with none, the space beside whose lane the car comes to stand nearest (x, z), if that is no more than `pastMost` m past it. */
  kerbAhead(handle: number, x: number, z: number, pastMost: number, out: KerbSpace): boolean {
    const { parkingSpots: spots, network } = this.traffic;
    const car = this.snap(handle);
    const noseX = detSin(car.yaw);
    const noseZ = detCos(car.yaw);
    let nearest = Infinity;
    for (let spot = 0; spot < spots.count; spot++) {
      const gap = hypot2(spots.x[spot]! - x, spots.z[spot]! - z);
      if (gap >= CROWD_ARRIVE_DISTANCE) continue;
      const dirX = detSin(spots.yaw[spot]!);
      const dirZ = detCos(spots.yaw[spot]!);
      // The lane is nearer the middle of the street than the kerb, which is on its right.
      const laneX = spots.x[spot]! + dirZ * (network.parkingOffset - network.laneOffset);
      const laneZ = spots.z[spot]! - dirX * (network.parkingOffset - network.laneOffset);
      const ahead = (laneX - car.x) * dirX + (laneZ - car.z) * dirZ;
      const aside = Math.abs((laneX - car.x) * dirZ - (laneZ - car.z) * dirX);
      const turn = (1 - (noseX * dirX + noseZ * dirZ)) / 2;
      const run = LINE_UP_RUN + RUN_PER_ASIDE * aside + RUN_TO_TURN * turn;
      const free = ahead >= run && spots.stays[spot] === 0 && this.traffic.spotIsFree(spot);
      const past = Math.max(0, run - ahead);
      const rank = free ? gap : CROWD_ARRIVE_DISTANCE + gap + past;
      if (rank >= nearest || past > pastMost) continue;
      nearest = rank;
      out.free = free;
      out.x = spots.x[spot]!;
      out.z = spots.z[spot]!;
      out.laneX = laneX;
      out.laneZ = laneZ;
      out.dirX = dirX;
      out.dirZ = dirZ;
    }
    return nearest < Infinity;
  }

  carIndex(handle: number): number {
    return this.leased[handle]!.index;
  }

  snap(handle: number): AiCar {
    return this.traffic.snaps[this.leased[handle]!.index]!;
  }

  setSirens(handle: number, on: boolean): void {
    this.leased[handle]!.onCall = on;
    this.sirens(this.leased[handle]!.index, on);
  }

  setDriver(handle: number, driver: CarDriver | null): void {
    this.leased[handle]!.driver = driver;
  }

  release(handle: number): void {
    this.traffic.despawn(this.leased[handle]!);
    this.leased[handle] = null;
  }

  carSnap(index: number): AiCar | null {
    return this.traffic.snaps[index] ?? null;
  }

  takeTraffic(index: number, driver: CarDriver | null): boolean {
    const handle = this.traffic.drivenCarAt(index);
    if (handle === null) return false;
    handle.driver = driver;
    return true;
  }

  evade(index: number, chaserHandle: number): boolean {
    return this.traffic.evade(index, this.leased[chaserHandle]!.index);
  }

  endEvade(index: number): void {
    this.traffic.endEvade(index);
  }

  driverOf(index: number): number {
    return this.traffic.residentOf(index);
  }

  clearOfPeople(x: number, z: number, yaw: number, look: number, side: number): number {
    return this.traffic.clearOfPeople(x, z, yaw, look, side);
  }

  /** The free space whose distance from (x, z) is nearest `PATROL_START_DISTANCE`, other than `to`; the lower number on a tie. A space a car stands in or holds is passed over: a cruiser put there would stand on it. -1 with none. */
  private startSpot(x: number, z: number, to: number): number {
    const { parkingSpots } = this.traffic;
    let best = -1;
    let bestMiss = Infinity;
    for (let spot = 0; spot < parkingSpots.count; spot++) {
      const miss = Math.abs(hypot2(parkingSpots.x[spot]! - x, parkingSpots.z[spot]! - z) - PATROL_START_DISTANCE);
      if (spot === to || miss >= bestMiss || !this.traffic.spotIsFree(spot)) continue;
      bestMiss = miss;
      best = spot;
    }
    return best;
  }
}
