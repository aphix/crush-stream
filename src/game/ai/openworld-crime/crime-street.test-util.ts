import type { DriveInput } from "../../vehicle/car-drive.ts";
import { blankAiCar, type AiCar } from "../derby-ai.ts";
import type { DoorSpot } from "../civilians/civilian-car-door.ts";
import type { CarDriver, KerbSpace } from "./patrol-cars.ts";
import { PERSON_GAP } from "../openworld-traffic/traffic-constants.ts";
import { clearAhead } from "../openworld-traffic/traffic-sight.ts";
import { CAR_AVOID_SWATH } from "./crime-constants.ts";
import { detAtan2, detCos, detSin, hypot2 } from "../../kernel/physics-core.js";

/** A bare car's pace (m/s2, m/s), and how fast its nose turns at full lock above `STEER_SPEED_REFERENCE` m/s (rad/s). */
const ACCELERATION = 6;
const BRAKE_DECELERATION = 9;
const TOP_SPEED = 30;
const STEER_RATE = 1.5;
const STEER_SPEED_REFERENCE = 5;
/** A traffic trip's pace (m/s: the urgent pace) along the fake's streets (x first, then z), and how far short (m, along z) of the point asked for its kerb space stands by default: across the sidewalk from a door. */
const TRIP_SPEED = 20;
const KERB_SPACE_OFFSET = 6;

/** How fast (m/s) a car somebody got away in goes. */
const GETAWAY_SPEED = 8;

/** The traffic and the engine's cars as the patrol cars see them, with a point-mass for physics: a car with a driver does what the driver writes, a leased one without drives its trip along the streets (x, then z) to its kerb space, any other keeps its velocity. */
export class FakeStreet {
  readonly snaps: AiCar[] = [];
  readonly drivers: (CarDriver | null)[] = [];
  readonly sirens: boolean[] = [];
  readonly residents: number[] = [];
  readonly traffic: boolean[] = [];
  readonly released: number[] = [];
  /** Per car: where its traffic trip ends (NaN: no trip) and whether it got there. */
  readonly tripX: number[] = [];
  readonly tripZ: number[] = [];
  readonly tripDone: boolean[] = [];
  /** The leased cars the traffic has towed or a player has taken, by handle. */
  readonly gone = new Set<number>();
  /** How far short (m) of a point the next trip's kerb space stands. */
  kerbOffset = KERB_SPACE_OFFSET;
  readonly redirects: { handle: number; x: number; z: number }[] = [];
  /** Per car: the patrol car (its handle) its driver runs from, -1 when none. */
  readonly evading: number[] = [];
  /** The people on the street: set `count` and their places. */
  readonly people = { count: 0, x: new Float32Array(8), z: new Float32Array(8) };
  /** Where the next leased car appears. */
  leaseAt = { x: 0, z: 0, yaw: 0 };
  leases = 0;
  /** How many cars the foot cops may have of their own (0: none), how far (m) east of a car its driver's door stands, and the angle each car's door was last opened to. */
  homeCars = 0;
  readonly doorRadians: number[] = [];
  doorBeside = 1.5;

  /** Puts a car on the street cruising at `speed` along `yaw`: its index in the engine's list. `resident` -1 is the player's. */
  addCar(x: number, z: number, yaw: number, speed: number, resident: number, traffic: boolean): number {
    const car = blankAiCar(this.snaps.length);
    car.x = x;
    car.z = z;
    car.yaw = yaw;
    car.vx = detSin(yaw) * speed;
    car.vz = detCos(yaw) * speed;
    this.snaps.push(car);
    this.drivers.push(null);
    this.sirens.push(false);
    this.residents.push(resident);
    this.traffic.push(traffic);
    this.tripX.push(Number.NaN);
    this.tripZ.push(Number.NaN);
    this.tripDone.push(false);
    this.evading.push(-1);
    return car.id;
  }

  /** The leased cars, by handle: a car with no resident that is none of these is a player's. */
  readonly leased = new Set<number>();
  /** The cars whose driver came out: nobody's. */
  readonly left = new Set<number>();
  /** The cars somebody on the run can have, and who got away in which. */
  readonly toTake = new Set<number>();
  readonly gotAway = new Map<number, number>();

  /** Stands an empty car at (x, z) that somebody on the run can have; it heads along `yaw` once she drives it. */
  parkCar(x: number, z: number, yaw: number): number {
    const car = this.addCar(x, z, yaw, 0, -1, false);
    this.left.add(car);
    this.toTake.add(car);
    return car;
  }

  findCar(_resident: number, x: number, z: number, bold: boolean, isClear: (x: number, z: number, car: number) => boolean): number {
    let best = -1;
    let bestGap = Infinity;
    for (const car of this.toTake) {
      const at = this.snaps[car]!;
      const gap = hypot2(at.x - x, at.z - z);
      if (gap >= bestGap || (this.residents[car]! >= 0 && !bold) || !isClear(at.x, at.z, car)) continue;
      best = car;
      bestGap = gap;
    }
    return best;
  }

  holdCar(car: number, out: DoorSpot): boolean {
    return this.toTake.has(car) && this.doorSpot(car, out);
  }

  /** The cars another one stands right in front of. */
  readonly behind = new Set<number>();

  isOpenGround(car: number): boolean {
    return !this.behind.has(car);
  }

  /** The cars that do not start for whoever gets in. */
  readonly stalls = new Set<number>();

  takeWheel(car: number): boolean {
    this.residents[car] = -1;
    return true;
  }

  driveOff(car: number, resident: number): number {
    if (this.stalls.has(car)) return -1;
    const at = this.snaps[car]!;
    this.toTake.delete(car);
    this.left.delete(car);
    this.residents[car] = resident;
    this.traffic[car] = true;
    this.gotAway.set(resident, car);
    at.vx = detSin(at.yaw) * GETAWAY_SPEED;
    at.vz = detCos(at.yaw) * GETAWAY_SPEED;
    return car;
  }

  isAtWheel(resident: number): boolean {
    const car = this.gotAway.get(resident);
    return car !== undefined && this.residents[car] === resident;
  }

  /** Cars the pool has in all. */
  pool = Infinity;

  lease(toX: number, toZ: number): number {
    if (this.leased.size - this.released.length >= this.pool) return -1;
    this.leases++;
    const handle = this.addCar(this.leaseAt.x, this.leaseAt.z, this.leaseAt.yaw, 0, -1, false);
    this.leased.add(handle);
    this.tripX[handle] = toX;
    this.tripZ[handle] = toZ - this.kerbOffset;
    return handle;
  }

  /** The cars with no room at their driver's door. */
  readonly wedged = new Set<number>();

  doorBlocked(handle: number, far: boolean): boolean {
    return !far && this.wedged.has(handle);
  }

  doorSpot(handle: number, out: DoorSpot, far = false): boolean {
    const car = this.snaps[handle]!;
    if (!car.alive) return false;
    out.x = car.x + (far ? -this.doorBeside : this.doorBeside);
    out.z = car.z;
    out.yaw = -Math.PI / 2;
    out.feetY = 0;
    out.surfaceY = 0.5;
    out.floorY = 0.3;
    return true;
  }

  openDoor(handle: number, radians: number): void {
    this.doorRadians[handle] = radians;
  }

  lost(handle: number): boolean {
    return this.gone.has(handle);
  }

  arrived(handle: number): boolean {
    return this.tripDone[handle]!;
  }

  /** Re-aims the leased car's trip, as the traffic does along its streets; every call is kept for a row to read. */
  redirect(handle: number, toX: number, toZ: number): boolean {
    this.redirects.push({ handle, x: toX, z: toZ });
    this.tripX[handle] = toX;
    this.tripZ[handle] = toZ - this.kerbOffset;
    this.tripDone[handle] = false;
    return true;
  }

  /** The fake street has a space wherever one is wanted, 20 m on for a car that is there already. */
  kerbAhead(handle: number, x: number, z: number, _pastMost: number, out: KerbSpace): boolean {
    const car = this.snaps[handle]!;
    const way = x < car.x ? -1 : 1;
    out.x = Math.abs(x - car.x) < 20 ? car.x + 20 * way : x;
    out.z = z;
    out.laneX = out.x;
    out.laneZ = z;
    out.free = true;
    out.dirX = way;
    out.dirZ = 0;
    return true;
  }

  /** The fake street's crossings: none, unless a row lays one. */
  inCrossing(_x: number, _z: number): boolean {
    return false;
  }

  carIndex(handle: number): number {
    return handle;
  }

  snap(handle: number): AiCar {
    return this.snaps[handle]!;
  }

  setSirens(handle: number, on: boolean): void {
    this.sirens[handle] = on;
  }

  setDriver(handle: number, driver: CarDriver | null): void {
    this.drivers[handle] = driver;
  }

  release(handle: number): void {
    this.released.push(handle);
    this.snaps[handle]!.alive = false;
    this.drivers[handle] = null;
  }

  carSnap(index: number): AiCar | null {
    return this.snaps[index] ?? null;
  }

  takeTraffic(index: number, driver: CarDriver | null): boolean {
    if (!this.traffic[index]) return false;
    this.drivers[index] = driver;
    return true;
  }

  evade(index: number, chaserHandle: number): boolean {
    if (!this.traffic[index]) return false;
    this.evading[index] = chaserHandle;
    return true;
  }

  endEvade(index: number): void {
    this.evading[index] = -1;
  }

  driverOf(index: number): number {
    return this.residents[index] ?? -1;
  }

  clearOfPeople(x: number, z: number, yaw: number, look: number, side: number): number {
    return clearAhead(this.people, null, x, z, yaw, look, side);
  }

  step(dt: number): void {
    for (let index = 0; index < this.snaps.length; index++) {
      const car = this.snaps[index]!;
      const driver = this.drivers[index];
      if (!car.alive || driver === null) {
        if (car.alive && !Number.isNaN(this.tripX[index]!)) this.driveTrip(index, car, dt);
        else if (car.alive) this.move(car, dt);
        continue;
      }
      this.drive(car, driver(car, this.snaps, dt), dt);
    }
  }

  private drive(car: AiCar, input: DriveInput, dt: number): void {
    const speed = hypot2(car.vx, car.vz);
    const next = Math.min(TOP_SPEED, Math.max(0, speed + (Math.max(0, input.throttle) * ACCELERATION - input.brake * BRAKE_DECELERATION) * dt));
    car.yaw += input.steer * STEER_RATE * Math.min(1, speed / STEER_SPEED_REFERENCE) * dt;
    car.vx = detSin(car.yaw) * next;
    car.vz = detCos(car.yaw) * next;
    this.move(car, dt);
  }

  /** The traffic's trip: along x to the space's x, then along z to it, at `TRIP_SPEED`; there it stands. Like the traffic it stops `PERSON_GAP` m short of people. */
  private driveTrip(index: number, car: AiCar, dt: number): void {
    const dx = this.tripX[index]! - car.x;
    const dz = this.tripZ[index]! - car.z;
    const along = Math.abs(dx) > 0.01 ? dx : dz;
    const step = Math.min(Math.abs(along), TRIP_SPEED * dt);
    if (step < 0.01) {
      car.vx = 0;
      car.vz = 0;
      this.tripDone[index] = true;
      return;
    }
    car.yaw = Math.abs(dx) > 0.01 ? detAtan2(Math.sign(dx), 0) : detAtan2(0, Math.sign(dz));
    if (this.clearOfPeople(car.x, car.z, car.yaw, PERSON_GAP, CAR_AVOID_SWATH) < PERSON_GAP) {
      car.vx = 0;
      car.vz = 0;
      return;
    }
    car.vx = Math.abs(dx) > 0.01 ? (Math.sign(dx) * step) / dt : 0;
    car.vz = Math.abs(dx) > 0.01 ? 0 : (Math.sign(dz) * step) / dt;
    this.move(car, dt);
  }

  private move(car: AiCar, dt: number): void {
    car.x += car.vx * dt;
    car.z += car.vz * dt;
  }
}
