import { detCos, detSin, hypot2 } from "../../kernel/physics-core.js";
import { idleDrive, type DriveInput } from "../../vehicle/car-drive.ts";
import { BUST, CRAWL } from "../constants.ts";
import type { DoorSpot } from "../civilians/civilian-car-door.ts";
import type { AiCar } from "../derby-ai.ts";
import type { Obstacles } from "../obstacles.ts";
import { BLOW_FRESH_SECONDS, CAREFUL_PURSUIT_SPEED, CHASE_LEAD_SECONDS, ENLIST_FAR, ENLIST_NEAR, SCENE_GIVE_UP_SECONDS, STEP_OUT_SPEED, CHASE_RESUME_DISTANCE, CLOSE_PURSUIT_DISTANCE, CONVEY_GIVE_UP_SECONDS, CRIME_STREAM, HARD_BLOW, HOME_CAR_NEAR, HOME_CARS, HOME_RETRY_SECONDS, HOTHEAD_RUN_SHARE, HURT_BLOW, LINE_UP_LEAD, LINE_UP_NOW, LINE_UP_PAST, LINE_UP_RUN, LINE_UP_SECONDS, LINE_UP_SPEED, PARK_DISTANCE, REDIRECT_SECONDS, CAR_STOP_DECEL, CAR_ARRIVE_DISTANCE, CAR_AVOID_SWATH, CROWD_ARRIVE_DISTANCE, CAR_LINGER_SECONDS, CAR_STANDING_SPEED, CAR_LOST_DISTANCE, CAR_LOST_SECONDS, CAR_STOP_GAP, CAR_COP, IMPOUND_SECONDS, LET_OUT_NEAR, MAX_PATROL_CARS, PATROL_SLOTS, WRECK_STANDS_SECONDS, YIELD_DISTANCE } from "./crime-constants.ts";
import { crimeDraw } from "./crime-draw.ts";
import type { LineOfSight } from "./offence-source.ts";
import { PursuitDriver } from "./pursuit-driver.ts";
import { PERSON_GAP } from "../openworld-traffic/traffic-constants.ts";

/** A car's driver: the engine asks it each physics step and applies what it writes. */
export type CarDriver = (self: AiCar, cars: readonly AiCar[], dt: number) => DriveInput;

/** A space at a kerb, whether a car can still park in it, the point of the lane beside it, and which way that lane goes. */
export type KerbSpace = { x: number; z: number; free: boolean; laneX: number; laneZ: number; dirX: number; dirZ: number };

/** What the patrol cars need of the traffic and the engine's cars. */
export interface PatrolCarPorts {
  /** A pool car with its siren on, put on the road out of sight on an urgent trip along the streets to the kerb nearest (x, z): its handle, -1 when the pool has none free. */
  lease(toX: number, toZ: number): number;
  /** The leased car has come to the end of its trip and stands there (the traffic drove it). */
  arrived(handle: number): boolean;
  /** Re-plans the leased car's street trip from where it is to the kerb nearest (x, z); false (trip kept) when it cannot. */
  redirect(handle: number, toX: number, toZ: number): boolean;
  /** The kerb space nearest (x, z) that the leased car can line up for from where it is, a free one before a full one, coming to stand `pastMost` m past it at most, into `out`; false with none about. */
  kerbAhead(handle: number, x: number, z: number, pastMost: number, out: KerbSpace): boolean;
  /** Whether a car at (x, z) stands in a crossing, its nose and tail counted: nobody else gets through it. */
  inCrossing(x: number, z: number): boolean;
  /** The leased car is the law's no more: the traffic had it towed (a wreck, a jam), or a player drives it. */
  lost(handle: number): boolean;
  /** The leased car's place in the engine's list of cars. */
  carIndex(handle: number): number;
  snap(handle: number): AiCar;
  /** The patrol cars the foot cops may have parked of their own (0: none, the pool has no spare). */
  readonly homeCars: number;
  /** Where a person at the leased car's driver's door (or the `far` one across from it) stands, into `out`; false when it has none. */
  doorSpot(handle: number, out: DoorSpot, far?: boolean): boolean;
  /** Opens the leased car's driver's door (or the `far` one) `radians` (0 shuts it). */
  openDoor(handle: number, radians: number, far?: boolean): void;
  /** Whether there is no room to get out of the leased car by its driver's door (or the `far` one): another car, a post or a wall stands there. */
  doorBlocked(handle: number, far: boolean): boolean;
  setSirens(handle: number, on: boolean): void;
  setDriver(handle: number, driver: CarDriver | null): void;
  release(handle: number): void;
  /** Car `index` of the engine's list as the cops see it; null when there is none. */
  carSnap(index: number): AiCar | null;
  /** Hands traffic car `index` to `driver` (null: back to its own); false for a car that is not the traffic's (the player's). */
  takeTraffic(index: number, driver: CarDriver | null): boolean;
  /** Traffic car `index` is chased by the leased car `chaserHandle`: its driver runs as a racer evades a cop until `endEvade`; false for a car that is not on a street trip of the traffic's (the player's). */
  evade(index: number, chaserHandle: number): boolean;
  endEvade(index: number): void;
  /** The resident at the wheel of car `index`, -1 for none (the player). */
  driverOf(index: number): number;
  /** How far (m) ahead of (x, z) along `yaw` the way is clear of people within `side` m of that line, `look` at most. */
  clearOfPeople(x: number, z: number, yaw: number, look: number, side: number): number;
}

interface PatrolHooks {
  /** Whether a cop can get out of his car for case `caseIndex`. */
  wantsCop(caseIndex: number): boolean;
  /** The car of case `caseIndex` has come to stand: its cop gets out by the door at `door`. */
  arrived(caseIndex: number, door: Readonly<DoorSpot>, seconds: number): void;
  /** The driver of car `carIndex` was held slow beside a patrol car long enough: `resident` -1 for the player. */
  busted(resident: number, carIndex: number, seconds: number): void;
  /** Car slot `slot` has come to the station with the suspects it carried. */
  delivered(slot: number): void;
  /** Car `slot`, on its way to the station, has come to stand after a crash; the blow was one that hurts its cop. */
  crashed(slot: number, copHurt: boolean, seconds: number): void;
  /** What car slot `slot`, lent to the pack (`enlist`), does next. */
  hunt(slot: number, self: AiCar, cars: readonly AiCar[], dt: number): DriveInput;
  /** Whether resident `resident` pulls over for the police car right behind her, or drives on. */
  yields(resident: number): boolean;
}

const YIELD = { none: 0, stopping: 1, refused: 2 } as const;
/** How a car that has driven itself comes to stand: nothing yet, lining up with its lane, handed to the traffic to park, or braking where it is. */
const PARKS = { no: 0, linesUp: 1, handedOver: 2, stops: 3 } as const;
/** Braking from its line-up speed a car comes to stand about as far on as it goes in this long (s). */
const STOP_SECONDS = 0.6;
/** A car is along its lane when it points within this sine of the way the lane goes and is this near (m) to the lane's line. */
const ALONG_SINE = 0.06;
const ALONG_ASIDE = 0.8;
const PATROL_MODE = { free: 0, toScene: 1, atScene: 2, pursuing: 3, lingering: 4, parked: 5, called: 6, toStation: 7, atStation: 8, hunting: 9, wrecked: 10 } as const;

/**
 * The law's cars, leased from the traffic's pool. One drives to a scene on foot-case calls, by the streets on the traffic's urgent trip (a hothead's run, `HOTHEAD_RUN_SHARE`, straight at it), and its cop steps out; one or more chase a car whose driver the police want (`Chases` says how many, and lends them to the pack), make a traffic car they are near pull over,
 * and busts its driver by the race rule: held slow (`BUST.kph`) within `BUST.near` of the chasing car for `BUST.time` s, or `playerBustSeconds` for a human (Survival's hold).
 */
export class PatrolCars {
  /** Slots 0 .. `MAX_PATROL_CARS` - 1 are the cars a case or a chase calls; the `HOME_CARS` after them are the foot cops' own, one each, parked at the kerb nearest his beat's start. */
  readonly mode = new Uint8Array(PATROL_SLOTS);
  /** Per car: 1 on a hothead's run. */
  readonly hothead = new Uint8Array(PATROL_SLOTS);
  /** Per car: 1 while this driver has the wheel, 0 while the traffic drives the car's trip along the streets. */
  readonly wheel = new Uint8Array(PATROL_SLOTS);
  private readonly redirectAt = new Float64Array(PATROL_SLOTS);
  private readonly retryAt = new Float64Array(PATROL_SLOTS);
  /** Per car that has driven itself: how it comes to stand (`PARKS`), the space it lines up for and until when (s). */
  private readonly parks = new Uint8Array(PATROL_SLOTS);
  private readonly space: KerbSpace[] = Array.from({ length: PATROL_SLOTS }, () => ({ x: 0, z: 0, free: false, laneX: 0, laneZ: 0, dirX: 0, dirZ: 0 }));
  private readonly lineUpUntil = new Float64Array(PATROL_SLOTS);
  /** Per car: 1 while a cop and his suspect have it: on their way to it, in it, or getting out. */
  private readonly hasPair = new Uint8Array(PATROL_SLOTS);
  /** Per car on its way to the station: its velocity (m/s) one law step ago and two, the last hard blow it took and when, and the crowd second it last moved. */
  private readonly lastVx = new Float64Array(PATROL_SLOTS);
  private readonly lastVz = new Float64Array(PATROL_SLOTS);
  private readonly olderVx = new Float64Array(PATROL_SLOTS);
  private readonly olderVz = new Float64Array(PATROL_SLOTS);
  private readonly blow = new Float64Array(PATROL_SLOTS);
  private readonly blowAt = new Float64Array(PATROL_SLOTS).fill(-Infinity);
  private readonly movedAt = new Float64Array(PATROL_SLOTS);
  /** 1 for one that crashed so: it takes nobody to the station any more. */
  private readonly isWrecked = new Uint8Array(PATROL_SLOTS);
  /** Per car: 1 for a foot cop's own, which goes back to its kerb when it is done; any other is let go. */
  private readonly isHome = new Uint8Array(PATROL_SLOTS);
  private readonly ports: PatrolCarPorts;
  private readonly hooks: PatrolHooks;
  private readonly pursuit: PursuitDriver;
  private readonly playerBustSeconds: number;
  private readonly handle = new Int32Array(PATROL_SLOTS).fill(-1);
  private readonly caseIndex = new Int8Array(PATROL_SLOTS).fill(-1);
  private readonly targetCar = new Int32Array(PATROL_SLOTS).fill(-1);
  private readonly aimX = new Float64Array(PATROL_SLOTS);
  private readonly aimZ = new Float64Array(PATROL_SLOTS);
  private readonly heldFor = new Float64Array(PATROL_SLOTS);
  private readonly farFor = new Float64Array(PATROL_SLOTS);
  private readonly since = new Float64Array(PATROL_SLOTS);
  private readonly lingerUntil = new Float64Array(PATROL_SLOTS);
  /** Per car: whether it has been asked to pull over yet (`YIELD.none`), is pulling over (`YIELD.stopping`) or will not (`YIELD.refused`: a human's, or a resident's who runs). */
  private readonly yieldState = new Uint8Array(PATROL_SLOTS);
  private readonly drivers: readonly CarDriver[];
  private readonly stopDriver: CarDriver;
  private readonly obstacles: Obstacles | null;
  private readonly out: DriveInput = idleDrive();
  private readonly seed: number;
  private runs = 0;
  /** The car whose cop is out of it last (-1: none yet), and whether he got out by its far door. */
  private outOf = -1;
  private isOutFar = false;
  private readonly door: DoorSpot = { x: 0, z: 0, yaw: 0, feetY: 0, surfaceY: 0, floorY: 0 };

  constructor(ports: PatrolCarPorts, hooks: PatrolHooks, obstacles: Obstacles | null, playerBustSeconds: number, seed: number) {
    this.seed = seed;
    this.ports = ports;
    this.hooks = hooks;
    this.obstacles = obstacles;
    this.pursuit = new PursuitDriver(obstacles, ports);
    this.playerBustSeconds = playerBustSeconds;
    this.drivers = Array.from({ length: PATROL_SLOTS }, (_, slot): CarDriver => (self, cars, dt) => this.driveSlot(slot, self, cars, dt));
    this.stopDriver = () => this.brakeOut();
  }

  /** A car comes to (x, z) for case `caseIndex`; false when the pool has none. */
  dispatchToScene(caseIndex: number, x: number, z: number, seconds: number): boolean {
    const slot = this.begin(PATROL_MODE.toScene, x, z, seconds);
    if (slot < 0) return false;
    this.caseIndex[slot] = caseIndex;
    return true;
  }

  /** One more car after car `carIndex`, which is at (x, z), until `cars` of them are; whether that many are on it now. */
  pursue(carIndex: number, cars: number, x: number, z: number, seconds: number): boolean {
    const on = this.placeOf(PATROL_SLOTS, carIndex);
    if (on >= cars) return true;
    const slot = this.begin(PATROL_MODE.pursuing, x, z, seconds);
    if (slot >= 0) this.targetCar[slot] = carIndex;
    return slot >= 0 && on + 1 >= cars;
  }

  /** The resident at the wheel of car `carIndex` of the engine's list, -1 for none. */
  driverAt(carIndex: number): number {
    return this.ports.driverOf(carIndex);
  }

  /** Car `carIndex` of the engine's list as the cops see it, null past the end of it. */
  carAt(carIndex: number): AiCar | null {
    return this.ports.carSnap(carIndex);
  }

  /** The police are done with car `carIndex`: whoever chases it goes off it. */
  endPursuit(carIndex: number, seconds: number): void {
    for (let slot = 0; slot < PATROL_SLOTS; slot++) if (this.isAfter(slot, carIndex)) this.linger(slot, seconds, CAR_LINGER_SECONDS);
    // The pack may have sent its last car after somebody else.
    this.ports.endEvade(carIndex);
  }

  /** The cop of the police car nearest car `carIndex` that is after it gets out, for the foot case `caseIndex` of the one who drove it: he is out of his car, or about to be. False with none near enough and slow enough. */
  stepOut(carIndex: number, caseIndex: number, seconds: number): boolean {
    if (!this.hooks.wantsCop(caseIndex)) return false;
    const left = this.ports.carSnap(carIndex);
    let best = -1;
    let bestGap = CROWD_ARRIVE_DISTANCE;
    for (let slot = 0; slot < PATROL_SLOTS; slot++) {
      if (!this.isAfter(slot, carIndex) || left === null) continue;
      const car = this.ports.snap(this.handle[slot]!);
      const gap = hypot2(car.x - left.x, car.z - left.z);
      if (gap > bestGap || !car.alive || hypot2(car.vx, car.vz) > STEP_OUT_SPEED) continue;
      bestGap = gap;
      best = slot;
    }
    if (best < 0) return false;
    this.ports.endEvade(carIndex);
    this.ports.takeTraffic(carIndex, null);
    this.standForCase(best, caseIndex, seconds);
    this.letOut(best, caseIndex, seconds);
    return true;
  }

  /** The cop of the police car nearest (x, z) that stands or creeps, `LET_OUT_NEAR` m off at most, stops and gets out after whoever foot case `caseIndex` is about: one of the pack's, one off a chase, or the case's own whose cop is back in it, wrecked or not. Nobody does while one is out already. */
  letNearestOut(caseIndex: number, x: number, z: number, seconds: number): void {
    if (!this.hooks.wantsCop(caseIndex)) return;
    let best = -1;
    let bestGap = LET_OUT_NEAR;
    for (let slot = 0; slot < PATROL_SLOTS; slot++) {
      const mode = this.mode[slot];
      const isCases = mode === PATROL_MODE.atScene && this.caseIndex[slot] === caseIndex;
      if ((!isCases && mode !== PATROL_MODE.hunting && mode !== PATROL_MODE.pursuing && mode !== PATROL_MODE.lingering) || this.hasPair[slot] === 1 || this.ports.lost(this.handle[slot]!)) continue;
      const car = this.ports.snap(this.handle[slot]!);
      const gap = hypot2(car.x - x, car.z - z);
      if (gap >= bestGap || hypot2(car.vx, car.vz) > STEP_OUT_SPEED || !this.hasRoomToGetOut(slot)) continue;
      bestGap = gap;
      best = slot;
    }
    if (best < 0) return;
    if (this.mode[best] !== PATROL_MODE.atScene) {
      this.leaveTarget(best);
      this.standForCase(best, caseIndex, seconds);
    }
    // It rolls to a stop first.
    const car = this.ports.snap(this.handle[best]!);
    if (hypot2(car.vx, car.vz) <= CAR_STANDING_SPEED) this.letOut(best, caseIndex, seconds);
  }

  private hasRoomToGetOut(slot: number): boolean {
    return this.canUseDoor(slot, false) || this.canUseDoor(slot, true);
  }

  /** Whether there is room outside the driver's door of car `slot`, or the `far` one: no car, post or wall. */
  private canUseDoor(slot: number, far: boolean): boolean {
    const handle = this.handle[slot]!;
    return !this.ports.doorBlocked(handle, far) && this.ports.doorSpot(handle, this.door, far) && this.obstacles?.blocked(this.door.x, this.door.z) !== true;
  }

  /** Car `slot` stands where it is, for case `caseIndex`. */
  private standForCase(slot: number, caseIndex: number, seconds: number): void {
    this.targetCar[slot] = -1;
    this.caseIndex[slot] = caseIndex;
    this.since[slot] = seconds;
    this.parks[slot] = PARKS.no;
    this.mode[slot] = PATROL_MODE.atScene;
    // One that has come to a kerb stands there already.
    if (!this.ports.arrived(this.handle[slot]!)) this.ports.setDriver(this.handle[slot]!, this.stopDriver);
  }

  /** The cop of car `slot` gets out for case `caseIndex`, by the far door when there is no room at his own. */
  private letOut(slot: number, caseIndex: number, seconds: number): void {
    const handle = this.handle[slot]!;
    const far = !this.canUseDoor(slot, false) && this.canUseDoor(slot, true);
    if (!this.ports.doorSpot(handle, this.door, far)) return;
    this.outOf = slot;
    this.isOutFar = far;
    this.hooks.arrived(caseIndex, this.door, seconds);
  }

  /** The door the cop who got out last did so by stands open `radians`. */
  swingOut(radians: number): void {
    if (this.outOf >= 0 && this.mode[this.outOf] !== PATROL_MODE.free) this.ports.openDoor(this.handle[this.outOf]!, radians, this.isOutFar);
  }

  /** Whether he got out by the far door. */
  get isByFarDoor(): boolean {
    return this.isOutFar;
  }

  /** Whether car `carIndex` is the one whose cop got out of it last. */
  isLeftBehind(carIndex: number): boolean {
    return this.outOf >= 0 && this.mode[this.outOf] !== PATROL_MODE.free && this.carIndexOf(this.outOf) === carIndex;
  }

  /** Whether the law drives car `carIndex`, or has it standing. */
  holds(carIndex: number): boolean {
    for (let slot = 0; slot < PATROL_SLOTS; slot++) if (this.mode[slot] !== PATROL_MODE.free && this.carIndexOf(slot) === carIndex) return !this.ports.lost(this.handle[slot]!);
    return false;
  }

  /** Whether car `slot` chases or hunts car `carIndex`. */
  private isAfter(slot: number, carIndex: number): boolean {
    return (this.mode[slot] === PATROL_MODE.pursuing || this.mode[slot] === PATROL_MODE.hunting) && this.targetCar[slot] === carIndex;
  }

  /** Whether car `slot` is the one the driver of car `carIndex` runs from: the nearest of those after it that can drive. */
  private isNearestAfter(slot: number, carIndex: number): boolean {
    const chased = this.ports.carSnap(carIndex);
    if (chased === null) return false;
    let nearest = -1;
    let nearestGap = Infinity;
    for (let other = 0; other < PATROL_SLOTS; other++) {
      if (!this.isAfter(other, carIndex)) continue;
      const car = this.ports.snap(this.handle[other]!);
      const gap = hypot2(car.x - chased.x, car.z - chased.z);
      if (!car.alive || gap >= nearestGap) continue;
      nearestGap = gap;
      nearest = other;
    }
    return nearest === slot;
  }

  /** How many cars before slot `slot` are after car `carIndex`: the first of them presses it, the next heads it off. */
  private placeOf(slot: number, carIndex: number): number {
    let place = 0;
    for (let other = 0; other < slot; other++) if (this.isAfter(other, carIndex)) place++;
    return place;
  }

  /**
   * A police car joins the pack that hunts round (x, z), from where it stands or drives: one on a chase, else one standing free within `ENLIST_NEAR`, else a fresh one from the pool, else one standing within `ENLIST_FAR`.
   * Its slot, -1 with none: one at a scene or taking somebody to the station is not taken from it.
   */
  enlist(x: number, z: number, seconds: number): number {
    let best = -1;
    let bestGap = Infinity;
    for (let slot = 0; slot < PATROL_SLOTS; slot++) {
      const mode = this.mode[slot];
      const chases = mode === PATROL_MODE.pursuing;
      if ((!chases && mode !== PATROL_MODE.parked && mode !== PATROL_MODE.lingering) || this.hasPair[slot] === 1 || this.ports.lost(this.handle[slot]!)) continue;
      const car = this.ports.snap(this.handle[slot]!);
      const gap = chases ? 0 : hypot2(car.x - x, car.z - z);
      if (gap >= bestGap || gap > ENLIST_FAR || !car.alive) continue;
      bestGap = gap;
      best = slot;
    }
    if (bestGap > ENLIST_NEAR) {
      const fresh = this.begin(PATROL_MODE.hunting, x, z, seconds, PATROL_SLOTS);
      if (fresh >= 0) best = fresh;
    }
    if (best < 0) return -1;
    if (this.mode[best] === PATROL_MODE.lingering) this.leaveTarget(best);
    this.mode[best] = PATROL_MODE.hunting;
    this.heldFor[best] = 0;
    this.wheel[best] = 1;
    this.ports.setSirens(this.handle[best]!, true);
    this.ports.setDriver(this.handle[best]!, this.drivers[best]!);
    return best;
  }

  /** Whether car `slot` is still the pack's and can drive. */
  isHunting(slot: number): boolean {
    return this.mode[slot] === PATROL_MODE.hunting && this.ports.snap(this.handle[slot]!).alive;
  }

  /** The pack's car `slot` is after car `carIndex` (-1: somebody on foot): the bust hold runs against that one. */
  setHunted(slot: number, carIndex: number): void {
    if (this.targetCar[slot] === carIndex) return;
    this.targetCar[slot] = carIndex;
    this.heldFor[slot] = 0;
  }

  /** The pack is done with car `slot`. */
  dismiss(slot: number, seconds: number): void {
    if (this.mode[slot] === PATROL_MODE.hunting) this.linger(slot, seconds, CAR_LINGER_SECONDS);
  }

  /** Whether slot `slot` has a car. */
  isLeased(slot: number): boolean {
    return this.mode[slot] !== PATROL_MODE.free;
  }

  /** Car `slot` as the pack sees it. */
  snapOf(slot: number): AiCar {
    return this.ports.snap(this.handle[slot]!);
  }

  /** Cop `cop`'s own car, leased while the pool has one past the cars a call needs (looked for again `HOME_RETRY_SECONDS` after a miss) and parked at the kerb nearest (x, z), where his beat starts. */
  keepHome(cop: number, x: number, z: number, seconds: number): void {
    const slot = MAX_PATROL_CARS + cop;
    if (cop >= HOME_CARS || this.mode[slot] !== PATROL_MODE.free || seconds < this.retryAt[slot]! || this.homeCarsHeld() >= this.ports.homeCars) return;
    const handle = this.ports.lease(x, z);
    if (handle < 0) {
      this.retryAt[slot] = seconds + HOME_RETRY_SECONDS;
      return;
    }
    this.handle[slot] = handle;
    this.mode[slot] = PATROL_MODE.parked;
    this.isHome[slot] = 1;
    this.caseIndex[slot] = -1;
    this.targetCar[slot] = -1;
    this.aimX[slot] = x;
    this.aimZ[slot] = z;
    this.toTraffic(slot);
  }

  private homeCarsHeld(): number {
    let held = 0;
    for (let slot = MAX_PATROL_CARS; slot < PATROL_SLOTS; slot++) if (this.mode[slot] !== PATROL_MODE.free) held++;
    return held;
  }

  /**
   * The car that takes the arrest of case `caseIndex` by cop `cop` at (x, z): the nearest police car that stands free (the case's at its scene, any foot cop's own where it is parked), else a fresh one from the pool.
   * One that has just come off a chase takes them too. One over `HOME_CAR_NEAR` m off is called to the kerb nearest them. It is that pair's until `finishRide`. Its slot, -1 with none, or none that finds a way.
   */
  carForArrest(caseIndex: number, cop: number, x: number, z: number, seconds: number): number {
    let best = -1;
    let bestGap = Infinity;
    for (let slot = 0; slot < PATROL_SLOTS; slot++) {
      const atScene = this.mode[slot] === PATROL_MODE.atScene && this.caseIndex[slot] === caseIndex;
      const isFree = this.mode[slot] === PATROL_MODE.parked || this.mode[slot] === PATROL_MODE.lingering;
      if ((!isFree && !atScene) || this.hasPair[slot] === 1 || this.ports.lost(this.handle[slot]!)) continue;
      const car = this.ports.snap(this.handle[slot]!);
      if (!car.alive || this.isWrecked[slot] === 1) continue;
      const gap = hypot2(car.x - x, car.z - z);
      // The cop who came in the case's car goes back to it: it does not drive off without him.
      if (gap >= bestGap || (atScene && gap > HOME_CAR_NEAR && cop !== CAR_COP)) continue;
      bestGap = gap;
      best = slot;
    }
    if (best >= 0 && bestGap > HOME_CAR_NEAR) {
      if (this.ports.redirect(this.handle[best]!, x, z)) {
        this.leaveTarget(best);
        this.mode[best] = PATROL_MODE.called;
        this.toTraffic(best);
      } else best = -1;
    }
    if (best < 0) best = this.begin(PATROL_MODE.called, x, z, seconds);
    if (best < 0) return -1;
    if (this.mode[best] === PATROL_MODE.lingering) {
      this.leaveTarget(best);
      this.mode[best] = PATROL_MODE.parked;
      // One that is still lining up with the kerb, or being parked, comes to stand there first.
      if (this.parks[best] !== PARKS.linesUp && this.parks[best] !== PARKS.handedOver) this.ports.setDriver(this.handle[best]!, this.stopDriver);
    }
    this.since[best] = seconds;
    this.hasPair[best] = 1;
    return best;
  }

  /** Whether car `slot` has come where it was called to and stands still. */
  isStill(slot: number): boolean {
    if (this.mode[slot] === PATROL_MODE.called) return false;
    const car = this.ports.snap(this.handle[slot]!);
    return hypot2(car.vx, car.vz) < CAR_STANDING_SPEED;
  }

  /** For a player's report: what the police have car `id` for (`PATROL_MODE`), null when it is none of theirs. */
  modeOf(id: number): string | null {
    for (let slot = 0; slot < this.mode.length; slot++) if (this.mode[slot] !== PATROL_MODE.free && this.carIndexOf(slot) === id) return Object.keys(PATROL_MODE)[this.mode[slot]!]!;
    return null;
  }

  /** Car `slot`'s place in the engine's list of cars. */
  carIndexOf(slot: number): number {
    return this.ports.carIndex(this.handle[slot]!);
  }

  /** Where a person at car `slot`'s driver's door stands, into `out`. */
  doorSpot(slot: number, out: DoorSpot): boolean {
    return !(this.mode[slot] === PATROL_MODE.lingering && this.ports.lost(this.handle[slot]!)) && this.ports.doorSpot(this.handle[slot]!, out);
  }

  /** Car `slot`'s driver's door stands open `radians`. */
  openDoor(slot: number, radians: number): void {
    this.ports.openDoor(this.handle[slot]!, radians);
  }

  /** Car `slot`, its riders aboard, drives to the kerb nearest (x, z) with its siren off; false (it stays) when it finds no way. */
  convey(slot: number, x: number, z: number, seconds: number): boolean {
    const handle = this.handle[slot]!;
    if (!this.ports.redirect(handle, x, z)) return false;
    this.toTraffic(slot);
    this.ports.setSirens(handle, false);
    this.mode[slot] = PATROL_MODE.toStation;
    this.since[slot] = seconds;
    const car = this.ports.snap(handle);
    this.lastVx[slot] = this.olderVx[slot] = car.vx;
    this.lastVz[slot] = this.olderVz[slot] = car.vz;
    this.blowAt[slot] = -Infinity;
    this.movedAt[slot] = seconds;
    return true;
  }

  /** Whether car `slot`, on its way to the station, has taken a hard blow in the last seconds and stood since: read once a law step. */
  private hasCrashed(slot: number, seconds: number): boolean {
    const car = this.ports.snap(this.handle[slot]!);
    const jump = Math.max(hypot2(car.vx - this.lastVx[slot]!, car.vz - this.lastVz[slot]!), hypot2(car.vx - this.olderVx[slot]!, car.vz - this.olderVz[slot]!));
    this.olderVx[slot] = this.lastVx[slot]!;
    this.olderVz[slot] = this.lastVz[slot]!;
    this.lastVx[slot] = car.vx;
    this.lastVz[slot] = car.vz;
    const isFresh = seconds - this.blowAt[slot]! <= BLOW_FRESH_SECONDS;
    if (jump >= HARD_BLOW) {
      this.blow[slot] = isFresh ? Math.max(this.blow[slot]!, jump) : jump;
      this.blowAt[slot] = seconds;
    }
    if (hypot2(car.vx, car.vz) >= CAR_STANDING_SPEED) this.movedAt[slot] = seconds;
    return seconds - this.blowAt[slot]! <= BLOW_FRESH_SECONDS && seconds - this.movedAt[slot]! >= WRECK_STANDS_SECONDS;
  }

  /** Car `slot`'s riders are out at the station, or did not get in: it stands while they walk round it, then a cop's own car goes back to park by his beat and a case's is let go. */
  finishRide(slot: number, seconds: number): void {
    // A wreck its cop still walks round may be towed and let go by now, and its slot another case's car.
    if (this.hasPair[slot] === 0) return;
    this.hasPair[slot] = 0;
    this.linger(slot, seconds, CAR_LINGER_SECONDS);
  }

  /** The traffic drives car `slot`'s trip from here on. */
  private toTraffic(slot: number): void {
    this.wheel[slot] = 0;
    this.parks[slot] = PARKS.no;
    this.ports.setDriver(this.handle[slot]!, null);
  }

  private driveHome(slot: number): void {
    this.mode[slot] = PATROL_MODE.parked;
    this.toTraffic(slot);
    if (this.ports.redirect(this.handle[slot]!, this.aimX[slot]!, this.aimZ[slot]!)) this.mode[slot] = PATROL_MODE.called;
  }

  /** The foot case is over: the siren of whatever car is at it goes off, a cop's own too (the pack takes that along), and it is let go in a while. */
  finishCase(caseIndex: number, seconds: number): void {
    for (let slot = 0; slot < PATROL_SLOTS; slot++) {
      if (this.caseIndex[slot] === caseIndex && (this.mode[slot] === PATROL_MODE.toScene || this.mode[slot] === PATROL_MODE.atScene)) this.linger(slot, seconds, CAR_LINGER_SECONDS);
    }
  }

  /**
   * The pursuit strip's numbers for traffic car `carIndex` (a human's, whose hold is `playerBustSeconds`): how many patrol cars chase it, and the longest unbroken hold they have run on it as a share of the
   * bust hold (`hold`) and the seconds left of it (`left`): the race's own rule, `BUST`. False, `out` untouched, when none chases it.
   */
  chaseOf(carIndex: number, out: { cops: number; hold: number; left: number }): boolean {
    let cops = 0;
    let held = 0;
    let needed = this.playerBustSeconds;
    for (let slot = 0; slot < PATROL_SLOTS; slot++) {
      if (!this.isAfter(slot, carIndex)) continue;
      cops++;
      if (this.heldFor[slot]! < held) continue;
      held = this.heldFor[slot]!;
      needed = this.holdNeeded(slot);
    }
    if (cops === 0) return false;
    out.cops = cops;
    out.hold = Math.min(1, held / needed);
    out.left = Math.max(0, needed - held);
    return true;
  }

  /** Whether a leased patrol car on the road within `range` m of (x, z) sees it (`lineOfSight` null: every line is clear); `idle`: one with nobody to see to (`isIdle`). One a player took has no cop in it to see anything. */
  sees(x: number, z: number, range: number, lineOfSight: LineOfSight | null, idle = false): boolean {
    for (let slot = 0; slot < PATROL_SLOTS; slot++) {
      const mode = this.mode[slot];
      // From a wreck nobody watches the street: its cop is dazed, or out of it.
      if (mode === PATROL_MODE.free || this.isWrecked[slot] === 1 || this.ports.lost(this.handle[slot]!) || !(idle ? this.isIdle(slot) : mode !== PATROL_MODE.parked && mode !== PATROL_MODE.called)) continue;
      const car = this.ports.snap(this.handle[slot]!);
      if (hypot2(car.x - x, car.z - z) <= range && (lineOfSight === null || lineOfSight(car.x, car.z, x, z))) return true;
    }
    return false;
  }

  /** Whether the cop of car `slot` drives home or to his beat, or stands about after a case: on no call, on no chase, with nobody to take to the station. */
  private isIdle(slot: number): boolean {
    const mode = this.mode[slot];
    if (this.hasPair[slot] === 1 || !this.ports.snap(this.handle[slot]!).alive) return false;
    return mode === PATROL_MODE.lingering || ((mode === PATROL_MODE.called || mode === PATROL_MODE.parked) && !this.isStill(slot));
  }

  /** One grid step: arrivals, the chase's hold and give-up, and letting go of cars whose time is up. */
  step(seconds: number, dt: number): void {
    for (let slot = 0; slot < PATROL_SLOTS; slot++) {
      if (this.mode[slot] !== PATROL_MODE.free && this.mode[slot] !== PATROL_MODE.lingering && this.ports.lost(this.handle[slot]!)) this.giveUp(slot, seconds);
      switch (this.mode[slot]) {
        case PATROL_MODE.toScene:
          this.stepToScene(slot, seconds);
          break;
        case PATROL_MODE.pursuing:
          this.stepPursuit(slot, seconds, dt);
          break;
        case PATROL_MODE.hunting:
          this.stepHunt(slot, seconds, dt);
          break;
        case PATROL_MODE.called:
          if (this.ports.arrived(this.handle[slot]!)) this.mode[slot] = PATROL_MODE.parked;
          break;
        case PATROL_MODE.parked:
          this.stepLineUp(slot, seconds);
          break;
        case PATROL_MODE.toStation:
          this.stepToStation(slot, seconds);
          break;
        case PATROL_MODE.lingering:
          this.stepLineUp(slot, seconds);
          if (seconds < this.lingerUntil[slot]!) break;
          if (this.isHome[slot] === 0 || this.isWrecked[slot] === 1 || this.ports.lost(this.handle[slot]!)) this.letGo(slot);
          else this.driveHome(slot);
          break;
        default:
      }
    }
  }

  /** Car `slot` is gone from under the law: whoever rides in it is out by its door if it still stands, else where they got in, and walks on; the slot is free in a while, and a cop gets another car of his own (`keepHome`). */
  private giveUp(slot: number, seconds: number): void {
    if (this.mode[slot] === PATROL_MODE.toStation || this.mode[slot] === PATROL_MODE.wrecked) this.hooks.delivered(slot);
    this.linger(slot, seconds, CAR_LINGER_SECONDS);
  }

  private begin(mode: number, x: number, z: number, seconds: number, slots = MAX_PATROL_CARS): number {
    let slot = 0;
    while (slot < slots && this.mode[slot] !== PATROL_MODE.free) slot++;
    if (slot === slots) return -1;
    const handle = this.ports.lease(x, z);
    if (handle < 0) return -1;
    this.handle[slot] = handle;
    this.mode[slot] = mode;
    this.aimX[slot] = x;
    this.aimZ[slot] = z;
    this.caseIndex[slot] = -1;
    this.targetCar[slot] = -1;
    this.heldFor[slot] = 0;
    this.farFor[slot] = 0;
    this.yieldState[slot] = YIELD.none;
    this.since[slot] = seconds;
    this.hasPair[slot] = 0;
    this.isWrecked[slot] = 0;
    this.parks[slot] = 0;
    this.isHome[slot] = 0;
    this.hothead[slot] = mode === PATROL_MODE.called ? 0 : crimeDraw(this.seed, CRIME_STREAM.hothead, 0, this.runs) < HOTHEAD_RUN_SHARE ? 1 : 0;
    this.runs++;
    this.ports.setSirens(handle, mode !== PATROL_MODE.called);
    // A careful run is the traffic's own trip along the streets (a chase takes the wheel for its close-in stretch); a hothead's run is this driver's from the start.
    this.wheel[slot] = this.hothead[slot];
    this.redirectAt[slot] = seconds + REDIRECT_SECONDS;
    this.ports.setDriver(handle, this.wheel[slot] === 1 ? this.drivers[slot]! : null);
    return slot;
  }

  /** Car `slot`, which has driven itself near (x, z), is to stand along the kerb as everybody's does: it lines up with the lane of a space there, and the traffic parks it (`stepLineUp`). False with no street about that it can line up with from here. */
  private lineUp(slot: number, x: number, z: number, pastMost: number, seconds: number): boolean {
    if (!this.ports.kerbAhead(this.handle[slot]!, x, z, pastMost, this.space[slot]!)) return false;
    this.parks[slot] = PARKS.linesUp;
    this.lineUpUntil[slot] = seconds + LINE_UP_SECONDS;
    this.ports.setDriver(this.handle[slot]!, this.drivers[slot]!);
    return true;
  }

  /** The traffic takes a car that is on the street and faces along it. One whose space is full, or that the traffic has not taken while there was room before it, stops in the lane beside it, once it is along it. */
  private stepLineUp(slot: number, seconds: number): void {
    if (this.parks[slot] !== PARKS.linesUp) return;
    const space = this.space[slot]!;
    const car = this.ports.snap(this.handle[slot]!);
    const before = this.laneBefore(slot, car);
    if (before < LINE_UP_RUN) space.free = false;
    const { x, z, laneX, laneZ, dirX, dirZ } = space;
    const noseX = detSin(car.yaw);
    const noseZ = detCos(car.yaw);
    const aside = Math.abs((laneX - car.x) * dirZ - (laneZ - car.z) * dirX);
    const isAlong = noseX * dirX + noseZ * dirZ > 0 && Math.abs(noseX * dirZ - noseZ * dirX) < ALONG_SINE && aside < ALONG_ASIDE;
    const comesToStand = seconds >= this.lineUpUntil[slot]! || (!space.free && isAlong && before < LINE_UP_LEAD);
    if (comesToStand && !this.wouldBlockCrossing(car)) {
      this.parks[slot] = PARKS.stops;
      this.ports.setDriver(this.handle[slot]!, this.stopDriver);
    } else if (space.free && this.ports.redirect(this.handle[slot]!, x, z)) {
      this.parks[slot] = PARKS.handedOver;
      this.wheel[slot] = 0;
      this.ports.setDriver(this.handle[slot]!, null);
    }
  }

  /** How much lane (m) car `slot`, at `car`, has left before the space it lines up for. */
  private laneBefore(slot: number, car: AiCar): number {
    const { laneX, laneZ, dirX, dirZ } = this.space[slot]!;
    return (laneX - car.x) * dirX + (laneZ - car.z) * dirZ;
  }

  /** Whether `car`, on its brakes from now on, stands in a crossing, or comes to: it drives on through that first. */
  private wouldBlockCrossing(car: AiCar): boolean {
    return this.ports.inCrossing(car.x, car.z) || this.ports.inCrossing(car.x + car.vx * STOP_SECONDS, car.z + car.vz * STOP_SECONDS);
  }

  private stepToScene(slot: number, seconds: number): void {
    const car = this.ports.snap(this.handle[slot]!);
    const gap = hypot2(car.x - this.aimX[slot]!, car.z - this.aimZ[slot]!);
    if (this.wheel[slot] === 1 && this.parks[slot] === PARKS.no && gap <= PARK_DISTANCE) this.lineUp(slot, this.aimX[slot]!, this.aimZ[slot]!, gap <= LINE_UP_NOW ? Infinity : LINE_UP_PAST, seconds);
    this.stepLineUp(slot, seconds);
    // One that stops for the people round the scene has come as near as it gets: its cop walks the rest.
    const kept = (this.wheel[slot] === 1 || this.parks[slot] === PARKS.handedOver) && gap <= CROWD_ARRIVE_DISTANCE && this.ports.clearOfPeople(car.x, car.z, car.yaw, 2 * PERSON_GAP, CAR_AVOID_SWATH) < 2 * PERSON_GAP;
    const braked = this.parks[slot] === PARKS.stops;
    const arrived = this.ports.arrived(this.handle[slot]!) || ((gap <= CAR_ARRIVE_DISTANCE || kept || braked) && hypot2(car.vx, car.vz) < CRAWL);
    if (arrived) {
      this.mode[slot] = PATROL_MODE.atScene;
      if (this.hooks.wantsCop(this.caseIndex[slot]!)) this.letOut(slot, this.caseIndex[slot]!, seconds);
    } else if (seconds - this.since[slot]! > SCENE_GIVE_UP_SECONDS) this.linger(slot, seconds, CAR_LINGER_SECONDS);
  }

  /** The riders get out at the station; a ride longer than `CONVEY_GIVE_UP_SECONDS` ends where the car can stop, and there it stands, whatever the traffic light says, until it is done with (`finishRide`). */
  private stepToStation(slot: number, seconds: number): void {
    if (this.hasCrashed(slot, seconds)) {
      this.mode[slot] = PATROL_MODE.wrecked;
      this.isWrecked[slot] = 1;
      this.ports.setDriver(this.handle[slot]!, this.stopDriver);
      this.hooks.crashed(slot, this.blow[slot]! >= HURT_BLOW || this.ports.snap(this.handle[slot]!).crashed, seconds);
      return;
    }
    if (!this.ports.arrived(this.handle[slot]!)) {
      if (seconds - this.since[slot]! <= CONVEY_GIVE_UP_SECONDS) return;
      this.ports.setDriver(this.handle[slot]!, this.stopDriver);
      if (!this.isStill(slot)) return;
    }
    this.mode[slot] = PATROL_MODE.atStation;
    this.hooks.delivered(slot);
  }

  private stepPursuit(slot: number, seconds: number, dt: number): void {
    const offender = this.ports.carSnap(this.targetCar[slot]!);
    // A car that will not run any more is not let off: whoever sits in it is held there, and one who is out of it is chased from it (`Chases`).
    if (offender === null) {
      this.linger(slot, seconds, CAR_LINGER_SECONDS);
      return;
    }
    const cop = this.ports.snap(this.handle[slot]!);
    const gap = hypot2(offender.x - cop.x, offender.z - cop.z);
    if (this.hothead[slot] === 0) this.followStreets(slot, offender, gap, seconds);
    if (this.yieldState[slot] !== YIELD.stopping && this.isNearestAfter(slot, this.targetCar[slot]!)) this.ports.evade(this.targetCar[slot]!, this.handle[slot]!);
    if (this.yieldState[slot] === YIELD.none && gap <= YIELD_DISTANCE) {
      const resident = this.ports.driverOf(this.targetCar[slot]!);
      this.yieldState[slot] = (resident < 0 || this.hooks.yields(resident)) && this.ports.takeTraffic(this.targetCar[slot]!, this.stopDriver) ? YIELD.stopping : YIELD.refused;
    }
    this.holdSlow(slot, offender, gap, dt);
    this.farFor[slot] = gap > CAR_LOST_DISTANCE ? this.farFor[slot]! + dt : 0;
    if (this.heldFor[slot]! >= this.holdNeeded(slot)) this.bust(slot, seconds);
    else if (this.farFor[slot]! >= CAR_LOST_SECONDS) this.linger(slot, seconds, CAR_LINGER_SECONDS);
  }

  /** A car of the pack: it drives as the pack has it (`PatrolHooks.hunt`); the bust hold runs as in any chase. */
  private stepHunt(slot: number, seconds: number, dt: number): void {
    const target = this.targetCar[slot]!;
    const offender = target < 0 ? null : this.ports.carSnap(target);
    if (offender === null) return;
    if (this.isNearestAfter(slot, target)) this.ports.evade(target, this.handle[slot]!);
    const cop = this.ports.snap(this.handle[slot]!);
    this.holdSlow(slot, offender, hypot2(offender.x - cop.x, offender.z - cop.z), dt);
    if (this.heldFor[slot]! >= this.holdNeeded(slot)) this.bust(slot, seconds);
  }

  /**
   * A careful chase drives the streets to the kerb nearest where the offender will be (a second car's twice as far ahead of him, to head him off), re-aimed every `REDIRECT_SECONDS` and at once when the car has come to its space. Parked within `BUST.near` of the offender it
   * waits (the bust hold runs); come to a stop `CLOSE_PURSUIT_DISTANCE` m or less from one that is not that near (it left the road), this driver takes the wheel for the last metres, and gives it back once the
   * offender is `CHASE_RESUME_DISTANCE` off.
   */
  private followStreets(slot: number, offender: AiCar, gap: number, seconds: number): void {
    const handle = this.handle[slot]!;
    const arrived = this.wheel[slot] === 0 && this.ports.arrived(handle);
    if (arrived && gap <= CLOSE_PURSUIT_DISTANCE && gap > BUST.near) {
      this.wheel[slot] = 1;
      this.ports.setDriver(handle, this.drivers[slot]!);
      return;
    }
    if (arrived && gap <= BUST.near) return;
    if (this.wheel[slot] === 1 && gap <= CHASE_RESUME_DISTANCE) return;
    if (seconds < this.redirectAt[slot]! && !arrived) return;
    this.redirectAt[slot] = seconds + REDIRECT_SECONDS;
    const lead = CHASE_LEAD_SECONDS * (1 + this.placeOf(slot, this.targetCar[slot]!));
    if (!this.ports.redirect(handle, offender.x + offender.vx * lead, offender.z + offender.vz * lead)) return;
    this.toTraffic(slot);
  }

  /** The race's bust rule: unbroken seconds held under `BUST.kph` within `BUST.near` of the chasing car. */
  private holdSlow(slot: number, offender: AiCar, gap: number, dt: number): void {
    const slow = hypot2(offender.vx, offender.vz) * 3.6 < BUST.kph;
    this.heldFor[slot] = slow && gap <= BUST.near ? this.heldFor[slot]! + dt : 0;
  }

  private holdNeeded(slot: number): number {
    return this.ports.driverOf(this.targetCar[slot]!) >= 0 ? BUST.time : this.playerBustSeconds;
  }

  private bust(slot: number, seconds: number): void {
    const target = this.targetCar[slot]!;
    this.hooks.busted(this.ports.driverOf(target), target, seconds);
    // Its cop has got out for the driver, unless the law had no room for the case.
    if (this.isAfter(slot, target)) this.linger(slot, seconds, IMPOUND_SECONDS);
  }

  private linger(slot: number, seconds: number, forSeconds: number): void {
    this.mode[slot] = PATROL_MODE.lingering;
    this.lingerUntil[slot] = seconds + forSeconds;
    this.ports.setSirens(this.handle[slot]!, false);
    const target = this.targetCar[slot]!;
    // Another police car may still be after it: then it runs on.
    if (target >= 0 && this.placeOf(PATROL_SLOTS, target) === 0) this.ports.endEvade(target);
    // It stands where the chase left it, slantwise as like as not.
    if (this.wheel[slot] === 1 && !this.lineUp(slot, this.ports.snap(this.handle[slot]!).x, this.ports.snap(this.handle[slot]!).z, Infinity, seconds)) this.ports.setDriver(this.handle[slot]!, this.stopDriver);
  }

  /** A car this one held at the roadside goes back to its own driving, unless another police car is after it. */
  private leaveTarget(slot: number): void {
    const target = this.targetCar[slot]!;
    this.targetCar[slot] = -1;
    if (target >= 0 && this.placeOf(PATROL_SLOTS, target) === 0) this.ports.takeTraffic(target, null);
  }

  private letGo(slot: number): void {
    this.leaveTarget(slot);
    this.ports.release(this.handle[slot]!);
    this.handle[slot] = -1;
    if (this.outOf === slot) this.outOf = -1;
    this.hasPair[slot] = 0;
    this.wheel[slot] = 0;
    this.mode[slot] = PATROL_MODE.free;
  }

  private driveSlot(slot: number, self: AiCar, cars: readonly AiCar[], dt: number): DriveInput {
    if (this.mode[slot] === PATROL_MODE.hunting) return this.hooks.hunt(slot, self, cars, dt);
    if (this.parks[slot] === PARKS.linesUp && (this.mode[slot] === PATROL_MODE.toScene || this.mode[slot] === PATROL_MODE.lingering || this.mode[slot] === PATROL_MODE.parked)) {
      const { laneX, laneZ, dirX, dirZ } = this.space[slot]!;
      const on = LINE_UP_LEAD - this.laneBefore(slot, self);
      this.pursuit.drive(slot, self, cars, -1, laneX + dirX * on, laneZ + dirZ * on, 0, 0, 0, LINE_UP_SPEED, dt, this.out);
      return this.out;
    }
    if (this.mode[slot] === PATROL_MODE.toScene) {
      this.pursuit.drive(slot, self, cars, -1, this.aimX[slot]!, this.aimZ[slot]!, 0, 0, CAR_STOP_GAP, Infinity, dt, this.out);
      return this.out;
    }
    const offender = this.mode[slot] === PATROL_MODE.pursuing ? this.ports.carSnap(this.targetCar[slot]!) : null;
    if (offender === null) return this.brakeOut();
    const crawling = this.yieldState[slot] === YIELD.stopping || hypot2(offender.vx, offender.vz) < CRAWL;
    // A careful car brakes ahead of the close-in stretch so it enters it at the street's pace.
    const beyond = Math.max(0, hypot2(offender.x - self.x, offender.z - self.z) - CLOSE_PURSUIT_DISTANCE);
    const cap = this.hothead[slot] === 0 ? Math.sqrt(CAREFUL_PURSUIT_SPEED * CAREFUL_PURSUIT_SPEED + 2 * CAR_STOP_DECEL * beyond) : Infinity;
    this.pursuit.drive(slot, self, cars, this.targetCar[slot]!, offender.x, offender.z, offender.vx, offender.vz, crawling ? CAR_STOP_GAP : 0, cap, dt, this.out);
    return this.out;
  }

  private brakeOut(): DriveInput {
    this.out.throttle = 0;
    this.out.steer = 0;
    this.out.brake = 1;
    this.out.ebrake = false;
    this.out.boost = false;
    return this.out;
  }
}
