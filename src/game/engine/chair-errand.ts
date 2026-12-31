import { ACTIVITY, ACTIVITY_OPEN_ENDED, ACTIVITY_SECONDS } from "../ai/civilians/civilian-activity.ts";
import { CAR_DOOR, carDoorOpenness, type DoorSpot } from "../ai/civilians/civilian-car-door.ts";
import { NO_PLACE, RESIDENT_INT, RESIDENT_INT_STRIDE } from "../ai/civilians/civilian-constants.ts";
import type { CivilianCrowd } from "../ai/civilians/civilian-crowd.ts";
import type { CrowdPoses } from "../ai/civilians/crowd-poses.ts";
import type { CrowdWalkers } from "../ai/civilians/crowd-walkers.ts";
import { OUT_HOW } from "../ai/civilians/out-of-car.ts";
import { FootWalkers } from "../ai/openworld-crime/foot-walkers.ts";
import { TRIP } from "../ai/openworld-traffic/traffic-constants.ts";
import { detCos, detSin, hypot2 } from "../kernel/physics-core.js";
import { BODY_KIND, type BodyFrame } from "../net/body-codec.ts";
import type { DeformableCar } from "../vehicle/car.ts";
import { activeGround } from "../world/ground.ts";
import { HELD } from "../world/openworld/held-items.ts";
import { writePoseRows } from "./openworld-shared.ts";

/** What he needs of the traffic: his car stops short of its space (`haltFor`) and is the one that stands there (`haltedCar`). */
type ErrandPorts = {
  /** Resident `resident`'s car stops short of the space it goes to from now on; -1: nobody's does. */
  haltFor(resident: number): void;
  /** The car that has stopped for that, -1 while none has. */
  haltedCar(): number;
  /** Nobody is at the wheel of car `id` for a moment; -1: every driver is in his car. */
  driverOut(id: number): void;
  /** How the trip of car `id` stands (`TRIP`). */
  tripOf(id: number): number;
  /** Its driver is out of car `id` for good. */
  abandon(id: number): void;
  car(id: number): Pick<DeformableCar, "group" | "style" | "yaw"> | undefined;
  doorSpot(id: number, out: DoorSpot): boolean;
  openDoor(id: number, radians: number): void;
};

/** What he does with the chair: whether it is still there, taking it, and letting it fall at a spot. */
type ErrandChair = {
  isThere(): boolean;
  take(): void;
  drop(x: number, z: number): void;
};

/** What he is at: out of the car, to the chair, down to it, back, into the car; while it parks; and once his row has him on foot meanwhile, out again and after it. */
const STAGE = { none: 0, out: 1, go: 2, lift: 3, back: 4, in: 5, parks: 6, outAgain: 7, follow: 8 } as const;
const HIM = 0;
/** The car of one who goes without. */
const ON_FOOT = -1;
const WALK = 1.5;
/** He catches up with where his row has him at this pace (m/s). */
const HURRY = 2.2;
/** How near (m) he goes to a spot, to the chair, and to where his row has him before it takes over. */
const THERE = 0.15;
const REACH = 0.65;
const CAUGHT_UP = 0.15;
/** He goes round the front corner of his car this far (m) off it. */
const OFF_CAR = 0.5;
/** Home before his car, he goes for a chair no farther off than this (m). */
const FETCHES_WITHIN = 30;
/** So far into the clip (s) his hand is at the chair. */
const TAKES_AT = 0.8;
/** No stage on foot, nor the parking, goes on longer than this (s). */
const STAGE_MOST = 25;
const ANY_WAY = { x: 0, z: 0 };

/**
 * Whoever guards his parking spot comes home while somebody watches it: his car stops short of the space, he gets out, takes his chair and gets in with it, and parks; home before the car, he goes and gets it on foot. On the machine that has the city; `SavedSpot` says when.
 * He is drawn where his row does not have him, as `CityWorks`' worker is; whatever ends it (hit, shot, his car taken) puts him out there (`comeOff`).
 */
export class ChairErrand {
  private readonly crowd: Pick<CivilianCrowd, "state" | "poses" | "putOut" | "dress" | "befell">;
  private readonly ports: ErrandPorts;
  private readonly walkers: FootWalkers;
  private readonly door: DoorSpot = { x: 0, z: 0, yaw: 0, feetY: 0, surfaceY: 0, floorY: 0 };
  private readonly spot = { x: 0, y: 0, z: 0 };
  private readonly sent = Int32Array.of(-1);
  private chair: ErrandChair | null = null;
  private stage: number = STAGE.none;
  private clock = 0;
  private owner = NO_PLACE;
  private car = -1;
  private chairX = 0;
  private chairZ = 0;
  private isRoundCorner = false;
  private hasChair = false;

  constructor(crowd: Pick<CivilianCrowd, "state" | "poses" | "putOut" | "dress" | "befell">, ports: ErrandPorts) {
    this.crowd = crowd;
    this.ports = ports;
    this.walkers = new FootWalkers(crowd.state.map.graph, 1, null);
    const others = crowd.befell;
    crowd.befell = (resident, how) => {
      if (this.isOut && resident === this.owner) this.comeOff(how);
      else others?.(resident, how);
    };
  }

  /** Whether he is at it, from the moment his car stands till his row has him again. */
  get isOut(): boolean {
    return this.stage !== STAGE.none;
  }

  /** Whether he is drawn on his feet. */
  private get isDrawn(): boolean {
    return this.isOut && this.stage !== STAGE.parks;
  }

  /** The chair at (x, z) stands in resident `owner`'s way (`NO_PLACE`: in nobody's): his car stops short of it, and once it stands there he gets out; one who is on his feet nearby goes for it at once. */
  expect(owner: number, x: number, z: number, chair: ErrandChair): void {
    if (this.isOut) return;
    this.ports.haltFor(owner);
    if (owner === NO_PLACE) return;
    const { poses } = this.crowd;
    const isAfoot = poses.shown[owner] === 1 && hypot2(poses.x[owner]! - x, poses.z[owner]! - z) <= FETCHES_WITHIN;
    const car = isAfoot ? ON_FOOT : this.ports.haltedCar();
    if (car < 0 && !isAfoot) return;
    this.owner = owner;
    this.car = car;
    this.chair = chair;
    this.chairX = x;
    this.chairZ = z;
    this.hasChair = false;
    if (isAfoot) {
      this.walkers.place(HIM, poses.x[owner]!, poses.z[owner]!);
      this.walkers.yaw[HIM] = poses.yaw[owner]!;
      this.enter(STAGE.go);
      return;
    }
    this.crowd.dress(owner);
    this.ports.driverOut(car);
    this.enter(STAGE.out);
  }

  /** Once a crowd step, after everybody is placed by their rows. */
  step(dt: number): void {
    if (!this.isOut) return;
    const { ports, crowd, owner } = this;
    const isAlive = crowd.state.ints[owner * RESIDENT_INT_STRIDE + RESIDENT_INT.alive] === 1;
    const isAfoot = this.car === ON_FOOT;
    const trip = isAfoot ? TRIP.over : ports.tripOf(this.car);
    if (!isAlive || (!isAfoot && (!ports.doorSpot(this.car, this.door) || (trip === TRIP.over && this.stage !== STAGE.follow)))) {
      this.comeOff(OUT_HOW.work);
      return;
    }
    this.clock += dt;
    const isTooLong = this.clock > STAGE_MOST;
    if (this.stage === STAGE.out || this.stage === STAGE.outAgain) {
      if (this.isThroughDoor(ACTIVITY.carOut)) this.stepAway();
    } else if (this.stage === STAGE.go) {
      if (!this.chair!.isThere()) this.goBack();
      else if (this.walkRound(this.chairX, this.chairZ, REACH, WALK, dt) || isTooLong) this.enter(STAGE.lift);
    } else if (this.stage === STAGE.lift) this.lift();
    else if (this.stage === STAGE.back) {
      if (this.walkRound(this.door.x, this.door.z, THERE, WALK, dt) || isTooLong) this.enter(STAGE.in);
    } else if (this.stage === STAGE.in) {
      if (this.isThroughDoor(ACTIVITY.carIn)) this.driveOn();
    } else if (this.stage === STAGE.parks) this.waitTillParked(trip, isTooLong);
    else this.follow(dt, isTooLong);
  }

  /** The one way it is broken off: he is on his feet there, on every machine, and his car stands where it stopped. */
  private comeOff(how: number): void {
    const { ports, crowd, owner, spot, walkers } = this;
    const wasDrawn = this.isDrawn;
    this.stage = STAGE.none;
    ports.driverOut(-1);
    ports.haltFor(NO_PLACE);
    if (this.car !== ON_FOOT) ports.openDoor(this.car, 0);
    if (!wasDrawn) return;
    if (this.car !== ON_FOOT && ports.tripOf(this.car) === TRIP.driving) ports.abandon(this.car);
    spot.x = walkers.x[HIM]!;
    spot.z = walkers.z[HIM]!;
    if (this.hasChair) this.chair!.drop(spot.x, spot.z);
    if (crowd.state.ints[owner * RESIDENT_INT_STRIDE + RESIDENT_INT.alive] === 1) crowd.putOut(owner, how, spot, ANY_WAY);
  }

  /** He is a body the others step round and cars stop for. */
  feed(walkers: CrowdWalkers): void {
    if (!this.isDrawn) return;
    const { x, z, yaw, speed } = this.walkers;
    walkers.addBody(x[HIM]!, z[HIM]!, detSin(yaw[HIM]!) * speed[HIM]!, detCos(yaw[HIM]!) * speed[HIM]!);
  }

  /** His record for the guests, under his own number. */
  writePoses(out: BodyFrame, poses: CrowdPoses): void {
    this.sent[0] = this.isDrawn ? this.owner : -1;
    writePoseRows(out, BODY_KIND.civilian, poses, this.sent, 1);
  }

  private enter(stage: number): void {
    this.stage = stage;
    this.clock = 0;
    this.isRoundCorner = this.car === ON_FOOT;
  }

  /** To his car, or, without one, to where his row has him. */
  private goBack(): void {
    this.enter(this.car === ON_FOOT ? STAGE.follow : STAGE.back);
  }

  /** Getting out or in (`code`) at his car's door, which swings with him; whether he is through. */
  private isThroughDoor(code: number): boolean {
    const { door, walkers } = this;
    const { poses } = this.crowd;
    const seconds = code === ACTIVITY.carIn ? ACTIVITY_SECONDS.carIn : ACTIVITY_SECONDS.carOut;
    walkers.place(HIM, door.x, door.z);
    walkers.yaw[HIM] = door.yaw;
    walkers.halt(HIM);
    this.pose(code, seconds - this.clock);
    poses.feetY[this.owner] = door.feetY;
    poses.surfaceY[this.owner] = door.surfaceY;
    poses.floorY[this.owner] = door.floorY;
    poses.farDoor[this.owner] = 0;
    const isThrough = this.clock >= seconds;
    this.ports.openDoor(this.car, isThrough ? 0 : carDoorOpenness(code, this.clock) * CAR_DOOR.openRad);
    return isThrough;
  }

  private stepAway(): void {
    this.enter(this.stage === STAGE.out ? STAGE.go : STAGE.follow);
  }

  private lift(): void {
    this.walkers.face(HIM, this.chairX, this.chairZ);
    if (!this.hasChair && this.clock >= TAKES_AT && this.chair!.isThere()) {
      this.chair!.take();
      this.hasChair = true;
    }
    this.pose(ACTIVITY.pickUp, ACTIVITY_SECONDS.pickUp - this.clock);
    if (this.clock >= ACTIVITY_SECONDS.pickUp) this.goBack();
  }

  private driveOn(): void {
    this.ports.driverOut(-1);
    this.ports.haltFor(NO_PLACE);
    this.enter(STAGE.parks);
    this.hide();
  }

  /** Nobody sees him while he parks, though his row may have him home already; then he gets out at that door, too. */
  private waitTillParked(trip: number, isTooLong: boolean): void {
    const { poses } = this.crowd;
    const isRowOut = poses.shown[this.owner] === 1 && poses.activity[this.owner] !== ACTIVITY.carOut;
    if (trip !== TRIP.parked && !isTooLong) this.hide();
    else if (isRowOut && trip === TRIP.parked) {
      this.enter(STAGE.outAgain);
      this.isThroughDoor(ACTIVITY.carOut);
    } else this.stage = STAGE.none;
  }

  /** After his row, which has him on his way to his seat or on it; indoors: to his door. */
  private follow(dt: number, isTooLong: boolean): void {
    const { poses, state } = this.crowd;
    const { owner } = this;
    const isRowOut = poses.shown[owner] === 1;
    const { doorX, doorZ } = state.map.places[state.ints[owner * RESIDENT_INT_STRIDE + RESIDENT_INT.home]!]!;
    if (this.walkRound(isRowOut ? poses.x[owner]! : doorX, isRowOut ? poses.z[owner]! : doorZ, CAUGHT_UP, HURRY, dt) || isTooLong) this.stage = STAGE.none;
  }

  /** On to (x, z), round the front corner of his car first; whether he is within `reach` m of it. */
  private walkRound(x: number, z: number, reach: number, pace: number, dt: number): boolean {
    const { walkers, door } = this;
    const car = this.ports.car(this.car);
    let toX = x;
    let toZ = z;
    if (!this.isRoundCorner && car !== undefined) {
      const sin = detSin(car.yaw);
      const cos = detCos(car.yaw);
      const { x: carX, z: carZ } = car.group.position;
      const { dims } = car.style;
      const side = Math.sign((door.x - carX) * cos - (door.z - carZ) * sin);
      const across = side * (dims.width / 2 + OFF_CAR);
      const along = dims.wheelbase / 2 + dims.overhang.front + OFF_CAR;
      toX = carX + across * cos + along * sin;
      toZ = carZ - across * sin + along * cos;
    }
    const gap = hypot2(toX - walkers.x[HIM]!, toZ - walkers.z[HIM]!);
    const stop = this.isRoundCorner ? reach : THERE;
    const isThere = gap <= stop;
    if (!isThere) walkers.moveToward(HIM, toX, toZ, Math.min(pace * dt, gap), dt);
    else if (this.isRoundCorner) walkers.carry(HIM, 0, dt);
    this.pose(ACTIVITY.none, ACTIVITY_OPEN_ENDED);
    if (!isThere) return false;
    const isDone = this.isRoundCorner;
    this.isRoundCorner = true;
    return isDone;
  }

  private hide(): void {
    this.crowd.poses.shown[this.owner] = 0;
  }

  /** He is drawn where he is, doing `activity` for `left` s more, the chair in his hand once he has it. */
  private pose(activity: number, left: number): void {
    const { owner, walkers } = this;
    const { poses } = this.crowd;
    poses.shown[owner] = 1;
    poses.abed[owner] = 0;
    poses.lying[owner] = 0;
    poses.x[owner] = walkers.x[HIM]!;
    poses.z[owner] = walkers.z[HIM]!;
    poses.yaw[owner] = walkers.yaw[HIM]!;
    poses.speed[owner] = walkers.speed[HIM]!;
    poses.stride[owner] = walkers.stride[HIM]!;
    poses.feetY[owner] = activeGround().heightAt(walkers.x[HIM]!, walkers.z[HIM]!);
    poses.partner[owner] = -1;
    poses.activity[owner] = activity;
    poses.activityClock[owner] = activity === ACTIVITY.none ? 0 : this.clock;
    poses.activityLeft[owner] = left;
    poses.held[owner] = this.hasChair ? HELD.lawnChair : 0;
  }
}
