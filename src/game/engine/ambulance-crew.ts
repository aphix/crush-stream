import { ACTIVITY, ACTIVITY_OPEN_ENDED } from "../ai/civilians/civilian-activity.ts";
import type { CivilianCrowd } from "../ai/civilians/civilian-crowd.ts";
import { STRIDE_RADIANS_PER_METRE } from "../ai/civilians/civilian-crowd-constants.ts";
import { FootWalkers } from "../ai/openworld-crime/foot-walkers.ts";
import type { LineOfSight } from "../ai/openworld-crime/offence-source.ts";
import { AMBULANCE } from "../ai/openworld-traffic/ambulance.ts";
import { detAtan2, detCos, detSin, hypot2 } from "../kernel/physics-core.js";
import { wrapPi } from "../kernel/scalar.ts";
import { OFF_THE_STREET } from "../present/roof-floors.ts";
import { AMBULANCE_BOX } from "../present/service-shells.ts";
import { STRETCHER_STANDS } from "../present/stretcher-art.ts";
import type { DeformableCar } from "../vehicle/car.ts";
import { MEDICS, type OpenWorldMedics } from "./engine-openworld-medics.ts";

/** What the crew need of the city: where `victim` lies now (false: nowhere, somebody has her), that whatever lies for her goes, since they lift her, and where the body of medic `medic` is when a rope or a fall keeps it from his row. */
type CrewPorts = {
  lying(victim: number, out: { x: number; y: number; z: number }): boolean;
  lift(victim: number): void;
  away(medic: number, out: { x: number; y: number; z: number }): boolean;
};

type CrewCar = Pick<DeformableCar, "group" | "style" | "stored" | "yaw">;

/** The ambulance's two, the first of whom goes ahead: his way there is the way back. */
const CREW = 2;
const STAGE = { none: 0, out: 1, go: 2, kneel: 3, carry: 4, in: 5 } as const;
/** The back doors have swung clear by then (s). */
const DOORS_FIRST = 0.75;
const RUN = 3;
/** Out of and into the box, and on foot with somebody between them (m/s). */
const CLIMB = 1.5;
const CARRY = 1.6;
const KNEEL_SECONDS = 6;
/** They see to whoever it is from where they have come to by then (s). */
const GO_MOST = 25;
/** Behind the car (m, its own frame): where they stand clear of the open doors, and set out from and line up. */
const CLEAR = AMBULANCE_BOX.back - 2.5;
/** For somebody ahead of the back doors they go out past the open doors first, to here on her side (m to it, and ahead of the middle). */
const PAST_DOORS = { across: 1.8, along: AMBULANCE_BOX.back - 1.5 } as const;
/** The step up into the box: from here to here (m behind the car's middle) it climbs to its floor. */
const STEP = { from: AMBULANCE_BOX.back - 0.65, to: AMBULANCE_BOX.back - 0.17, up: 0.36 } as const;
/** A body is wholly inside from here on, and one lying with his middle here. */
const INSIDE = AMBULANCE_BOX.back + 0.42;
const LAID = AMBULANCE_BOX.back + 0.9;
/** How far (m) either side of the middle they come out. */
const ABREAST = 0.32;
/** Somebody carried: how high (m) from the street up, and from her middle to each of the two. */
const LITTER = { low: STRETCHER_STANDS, high: 0.96, ends: 1.22 } as const;
/** She has lain there by then (s): she does not lie down in their hands. */
const LAIN_SECONDS = 5;
/** The one behind, held up at a car's corner, gets round it this much faster than the one ahead goes. */
const CATCH_UP = 1.8;
/** They have her up off the street, one at each end, in this long (s). */
const LIFT_SECONDS = 0.8;
/** How fast they turn with her (rad/s). */
const TURN = 2.2;
/** The way there is kept as points this far (m) apart, this many at most. */
const TRAIL_STEP = 0.4;
const TRAIL_MOST = 256;
/** How far (m) from a car's sides each keeps: the one ahead farther, since she and the other cut his corners. He is at his place within `THERE`. */
const KEEPS_OFF = [0.7, 0.35] as const;
const THERE = 0.12;
const NEAR_ENOUGH = 1.4;
/** One on a rope pulls at it from this far (m) ahead of his body; one whose body is this far (m) from his place is missed there, and waited for so long (s). */
const PULLS_AHEAD = 0.6;
const MISSED = 1.2;
const WAIT_MOST = 60;
/** Cars farther off (m) are not in anybody's way. */
const CAR_NEAR = 6;

/**
 * The ambulance's crew at a scene, on the machine that has the city: out of its back doors once they are open, to whoever lies there round the cars, down beside her, and with her between them back the way they came and in at the back.
 * It waits for them (`isOut`). Up on a roof, where no way leads, `OpenWorldMedics` has them kneel as they are.
 */
export class AmbulanceCrew {
  /** Whom they carry, as the rows `writePoseRows` takes: -1 nobody. */
  readonly carried = Int32Array.of(-1);
  private readonly crowd: CivilianCrowd;
  private readonly medics: OpenWorldMedics;
  private readonly ports: CrewPorts;
  private readonly walkers: FootWalkers;
  private stage: number = STAGE.none;
  private clock = 0;
  private wasLoading = false;
  private victim = -1;
  /** Where she lies, and, once they carry her, where the one at her head is and which way her head is, and how far behind him the other one is. */
  private readonly spot = { x: 0, y: 0, z: 0 };
  private x = 0;
  private z = 0;
  private heading = 0;
  private long = 0;
  /** Which way (1 its left, -1 its right) they have yet to get past the open doors, 0 for each who has. */
  private readonly aside = new Int8Array(CREW);
  /** 1 for each who is off his place, and where that is; how long (s) they have waited for such a one at this scene, and how far (s of `LIFT_SECONDS`) whoever they carry is up. */
  private readonly off = new Uint8Array(CREW);
  private readonly placeX = new Float64Array(CREW);
  private readonly placeZ = new Float64Array(CREW);
  private waited = 0;
  private raised = 0;
  private readonly at = { x: 0, y: 0, z: 0 };
  /** Where each knelt. */
  private readonly kneltX = new Float64Array(CREW);
  private readonly kneltZ = new Float64Array(CREW);
  /** The ambulance's place, its yaw's sine and cosine, and how far along it (m, its frame) the pair, or the one who goes in first, is. */
  private carX = 0;
  private carZ = 0;
  private sin = 0;
  private cos = 1;
  private along = 0;
  private readonly trailX = new Float32Array(TRAIL_MOST);
  private readonly trailZ = new Float32Array(TRAIL_MOST);
  private trail = 0;

  constructor(crowd: CivilianCrowd, medics: OpenWorldMedics, clear: LineOfSight | null, ports: CrewPorts) {
    this.crowd = crowd;
    this.medics = medics;
    this.ports = ports;
    this.walkers = new FootWalkers(crowd.state.map.graph, CREW, clear);
  }

  /** Whether they are out of the ambulance, or on their way out of it or into it. */
  readonly isOut = (): boolean => this.stage !== STAGE.none;

  /** A step of `dt` s after the traffic's and the crowd's: the ambulance is in `state` and is car `car` of `cars`, for `victim` who was run down at (sceneX, sceneZ), `sceneY` m up. */
  step(state: number, cars: readonly CrewCar[], car: number, victim: number, sceneX: number, sceneZ: number, sceneY: number, dt: number): void {
    const loading = state === AMBULANCE.loading;
    const ambulance = cars[car];
    if (!loading || ambulance === undefined) {
      if (this.wasLoading) this.stop();
      this.wasLoading = false;
      return;
    }
    if (!this.wasLoading) this.begin(victim, sceneX, sceneZ, sceneY);
    this.wasLoading = true;
    if (this.stage === STAGE.none) {
      if (this.medics.walk) this.hide();
      return;
    }
    this.carX = ambulance.group.position.x;
    this.carZ = ambulance.group.position.z;
    this.sin = detSin(ambulance.yaw);
    this.cos = detCos(ambulance.yaw);
    // On his way to her nobody is missed: each gets there by himself.
    if (this.stage !== STAGE.go && this.waits(cars, dt)) return;
    this.clock += dt;
    if (this.stage === STAGE.out) this.comeOut(dt);
    else if (this.stage === STAGE.go) this.goThere(cars, dt);
    else if (this.stage === STAGE.kneel) this.seeToHer();
    else if (this.stage === STAGE.carry) this.carry(cars, dt);
    else this.getIn(dt);
  }

  private begin(victim: number, sceneX: number, sceneZ: number, sceneY: number): void {
    const { spot } = this;
    const lies = victim >= 0 && this.ports.lying(victim, spot);
    if (!lies) {
      spot.x = sceneX;
      spot.z = sceneZ;
    }
    this.victim = lies ? victim : -1;
    this.medics.walk = sceneY <= OFF_THE_STREET;
    this.stage = this.medics.walk ? STAGE.out : STAGE.none;
    this.clock = 0;
    this.along = INSIDE;
    this.trail = 0;
    this.off.fill(0);
    this.waited = 0;
  }

  private stop(): void {
    this.stage = STAGE.none;
    this.carried[0] = -1;
    if (this.medics.walk) this.hide();
    this.medics.walk = false;
  }

  private hide(): void {
    for (let medic = 0; medic < CREW; medic++) this.medics.poses.shown[medic] = 0;
  }

  private enter(stage: number): void {
    this.stage = stage;
    this.clock = 0;
  }

  /** Whether one of the two is off his place, on a rope or lying: the other waits, whoever they carry is set down on her stretcher, and he goes back to his place as far as he can. After `WAIT_MOST` s in all they go on without him. */
  private waits(cars: readonly CrewCar[], dt: number): boolean {
    const { walkers, medics } = this;
    let isShort = false;
    for (let medic = 0; medic < CREW; medic++) if (this.isOff(medic)) isShort = true;
    if (!isShort) return false;
    this.waited += dt;
    if (this.stage === STAGE.carry) {
      this.raised = Math.max(0, this.raised - dt);
      this.poseLitter(0, dt);
    }
    for (let medic = 0; medic < CREW; medic++) {
      if (this.off[medic] === 0) {
        medics.poses.speed[medic] = 0;
        continue;
      }
      if (this.waited > WAIT_MOST) {
        this.off[medic] = 0;
        medics.take(medic);
        continue;
      }
      this.holdBack(medic, this.placeX[medic]!, this.placeZ[medic]!);
      if (this.walkTo(medic, this.placeX[medic]!, this.placeZ[medic]!, cars, dt)) this.off[medic] = 0;
      this.pose(medic, walkers.x[medic]!, walkers.z[medic]!, walkers.yaw[medic]!, walkers.speed[medic]! * dt, dt, ACTIVITY.none, 0);
    }
    return true;
  }

  /** Whether `medic` is off his place; from the moment his body is `MISSED` m from it he walks back to it from there. */
  private isOff(medic: number): boolean {
    if (this.off[medic] === 1) return true;
    const { poses } = this.medics;
    if (poses.shown[medic] === 0 || !this.ports.away(medic, this.at) || hypot2(this.at.x - poses.x[medic]!, this.at.z - poses.z[medic]!) <= MISSED) return false;
    this.off[medic] = 1;
    this.placeX[medic] = poses.x[medic]!;
    this.placeZ[medic] = poses.z[medic]!;
    this.walkers.place(medic, this.at.x, this.at.z);
    this.planWay(medic, this.placeX[medic]!, this.placeZ[medic]!);
    return true;
  }

  /** `medic`, on his way to (goalX, goalZ), is held where his body is: his spot goes `PULLS_AHEAD` m ahead of it at most. */
  private holdBack(medic: number, goalX: number, goalZ: number): void {
    const { walkers, at } = this;
    if (this.ports.away(medic, at) && walkers.leash(medic, at.x, at.z, PULLS_AHEAD) && !walkers.hasRoute(medic)) this.planWay(medic, goalX, goalZ);
  }

  /** The place `across` (to its left) and `along` (ahead) of the ambulance's middle, in the world. */
  private worldX(across: number, along: number): number {
    return this.carX + across * this.cos + along * this.sin;
  }

  private worldZ(across: number, along: number): number {
    return this.carZ - across * this.sin + along * this.cos;
  }

  private comeOut(dt: number): void {
    if (this.clock < DOORS_FIRST) return;
    this.along = Math.max(CLEAR, this.along - CLIMB * dt);
    const back = detAtan2(-this.sin, -this.cos);
    for (let medic = 0; medic < CREW; medic++) {
      const across = medic === 0 ? ABREAST : -ABREAST;
      this.pose(medic, this.worldX(across, this.along), this.worldZ(across, this.along), back, CLIMB * dt, dt, ACTIVITY.none, floorAt(this.along));
      if (this.along > CLEAR) continue;
      this.walkers.place(medic, this.worldX(across, CLEAR), this.worldZ(across, CLEAR));
      const goalX = this.besideX(medic) - this.carX;
      const goalZ = this.spot.z - this.carZ;
      const isAhead = goalX * this.sin + goalZ * this.cos > PAST_DOORS.along;
      this.aside[medic] = !isAhead ? 0 : (this.spot.x - this.carX) * this.cos - (this.spot.z - this.carZ) * this.sin < 0 ? -1 : 1;
      if (!isAhead) this.planWay(medic, this.besideX(medic), this.spot.z);
    }
    if (this.along > CLEAR) return;
    this.keepTrail(this.worldX(0, CLEAR), this.worldZ(0, CLEAR));
    this.enter(STAGE.go);
  }

  private besideX(medic: number): number {
    return this.spot.x + (medic === 0 ? -MEDICS.beside : MEDICS.beside);
  }

  private planWay(medic: number, goalX: number, goalZ: number): void {
    const { walkers } = this;
    const { finder, fear } = this.crowd.state;
    if (!walkers.straightClear(walkers.x[medic]!, walkers.z[medic]!, goalX, goalZ)) walkers.plan(medic, finder, walkers.nearestSeenNode(goalX, goalZ), fear, 1);
  }

  private keepTrail(x: number, z: number): void {
    if (this.trail === TRAIL_MOST) return;
    this.trailX[this.trail] = x;
    this.trailZ[this.trail++] = z;
  }

  private goThere(cars: readonly CrewCar[], dt: number): void {
    const { walkers, spot } = this;
    let there = 0;
    for (let medic = 0; medic < CREW; medic++) {
      const goalX = this.besideX(medic);
      this.holdBack(medic, goalX, spot.z);
      if (this.aside[medic] !== 0) this.passDoors(medic, dt);
      else if (this.walkTo(medic, goalX, spot.z, cars, dt)) there++;
      this.pose(medic, walkers.x[medic]!, walkers.z[medic]!, walkers.yaw[medic]!, walkers.speed[medic]! * dt, dt, ACTIVITY.none, 0);
    }
    const last = this.trail - 1;
    if (hypot2(walkers.x[0]! - this.trailX[last]!, walkers.z[0]! - this.trailZ[last]!) >= TRAIL_STEP) this.keepTrail(walkers.x[0]!, walkers.z[0]!);
    if (there === CREW || this.clock > GO_MOST) this.enter(STAGE.kneel);
  }

  /** `medic` runs `dt` s on to (goalX, goalZ), round the cars: whether he was there, or as near as a car lets him. */
  private walkTo(medic: number, goalX: number, goalZ: number, cars: readonly CrewCar[], dt: number): boolean {
    const { walkers } = this;
    const fromX = walkers.x[medic]!;
    const fromZ = walkers.z[medic]!;
    const gap = hypot2(goalX - fromX, goalZ - fromZ);
    if (gap <= THERE) {
      walkers.carry(medic, 0, dt);
      return true;
    }
    if (walkers.hasRoute(medic)) walkers.advance(medic, RUN * dt, dt);
    else walkers.moveToward(medic, goalX, goalZ, RUN * dt, dt);
    return this.keepOff(medic, cars, fromX, fromZ, goalX, goalZ, RUN * dt) && gap < NEAR_ENOUGH;
  }

  private passDoors(medic: number, dt: number): void {
    const { walkers } = this;
    const x = this.worldX(this.aside[medic]! * PAST_DOORS.across, PAST_DOORS.along);
    const z = this.worldZ(this.aside[medic]! * PAST_DOORS.across, PAST_DOORS.along);
    walkers.moveToward(medic, x, z, RUN * dt, dt);
    if (hypot2(walkers.x[medic]! - x, walkers.z[medic]! - z) > THERE) return;
    this.aside[medic] = 0;
    this.planWay(medic, this.besideX(medic), this.spot.z);
  }

  /** Whether `medic`, who stood at (fromX, fromZ), has walked into a car: he is put back at its side, `metres` on toward the end of it that is the shorter way round to (goalX, goalZ). */
  private keepOff(medic: number, cars: readonly CrewCar[], fromX: number, fromZ: number, goalX: number, goalZ: number, metres: number): boolean {
    const { walkers } = this;
    for (let at = 0; at < cars.length; at++) {
      const car = cars[at]!;
      const { x: carX, z: carZ } = car.group.position;
      const dx = walkers.x[medic]! - carX;
      const dz = walkers.z[medic]! - carZ;
      if (car.stored || Math.abs(dx) > CAR_NEAR || Math.abs(dz) > CAR_NEAR) continue;
      const sin = detSin(car.yaw);
      const cos = detCos(car.yaw);
      const { dims } = car.style;
      const across = dx * cos - dz * sin;
      const along = dx * sin + dz * cos;
      const off = KEEPS_OFF[medic]!;
      const wide = Math.max(dims.width / 2, AMBULANCE_BOX.half) + off;
      const front = dims.wheelbase / 2 + dims.overhang.front + off;
      const back = -Math.max(dims.wheelbase / 2 + dims.overhang.rear, -AMBULANCE_BOX.back) - off;
      if (Math.abs(across) >= wide || along >= front || along <= back) continue;
      const goalAcross = (goalX - carX) * cos - (goalZ - carZ) * sin;
      const goalAlong = (goalX - carX) * sin + (goalZ - carZ) * cos;
      const wasAcross = (fromX - carX) * cos - (fromZ - carZ) * sin;
      const wasAlong = (fromX - carX) * sin + (fromZ - carZ) * cos;
      let toAcross = across;
      let toAlong = along;
      const middle = (front + back) / 2;
      const half = (front - back) / 2;
      if (cameInAt(Math.abs(wasAcross), Math.abs(across), wide) >= cameInAt(Math.abs(wasAlong - middle), Math.abs(along - middle), half)) {
        toAcross = Math.sign(wasAcross) * wide;
        // Past one end of it that is the way; beside it, the shorter one.
        const isAhead = goalAlong >= front || (goalAlong > back && front - along + Math.abs(goalAlong - front) < along - back + Math.abs(goalAlong - back));
        toAlong = wasAlong + (isAhead ? metres : -metres);
      } else {
        toAlong = wasAlong > middle ? front : back;
        const isLeft = goalAcross >= wide || (goalAcross > -wide && -across + Math.abs(goalAcross - wide) < across + Math.abs(goalAcross + wide));
        toAcross = wasAcross + (isLeft ? metres : -metres);
      }
      walkers.x[medic] = carX + toAcross * cos + toAlong * sin;
      walkers.z[medic] = carZ - toAcross * sin + toAlong * cos;
      return true;
    }
    return false;
  }

  private seeToHer(): void {
    const { walkers, spot, medics } = this;
    for (let medic = 0; medic < CREW; medic++) {
      walkers.face(medic, spot.x, spot.z);
      this.pose(medic, walkers.x[medic]!, walkers.z[medic]!, walkers.yaw[medic]!, 0, 0, ACTIVITY.kneel, 0);
      medics.poses.activityClock[medic] = this.clock;
    }
    if (this.clock < KNEEL_SECONDS) return;
    if (this.victim >= 0) this.ports.lift(this.victim);
    // A dog of the table is no row a guest is sent: it goes with them undrawn.
    this.carried[0] = this.victim < this.crowd.poses.count ? this.victim : -1;
    // The points of the way nearer her than the one at her head will stand are behind him already.
    while (this.trail > 1 && hypot2(this.trailX[this.trail - 1]! - spot.x, this.trailZ[this.trail - 1]! - spot.z) < LITTER.ends) this.trail--;
    this.heading = detAtan2(this.trailX[this.trail - 1]! - spot.x, this.trailZ[this.trail - 1]! - spot.z);
    this.x = spot.x + detSin(this.heading) * LITTER.ends;
    this.z = spot.z + detCos(this.heading) * LITTER.ends;
    for (let medic = 0; medic < CREW; medic++) {
      this.kneltX[medic] = walkers.x[medic]!;
      this.kneltZ[medic] = walkers.z[medic]!;
    }
    this.long = 2 * LITTER.ends;
    this.raised = 0;
    this.enter(STAGE.carry);
    this.poseLitter(0, 0);
  }

  /** The one at her head goes back over the points of his way there, she and the other after him as a trailer goes, round the cars; behind the doors they turn her in line with the ambulance, and straight in. */
  private carry(cars: readonly CrewCar[], dt: number): void {
    let metres = 0;
    if (this.raised < LIFT_SECONDS) {
      this.raised += dt;
      this.poseLitter(0, dt);
      return;
    }
    const long = 2 * LITTER.ends;
    if (this.trail > 0) {
      const { walkers } = this;
      const feetX = this.x - detSin(this.heading) * this.long;
      const feetZ = this.z - detCos(this.heading) * this.long;
      let left = CARRY * dt;
      while (left > 0 && this.trail > 0) {
        const dx = this.trailX[this.trail - 1]! - this.x;
        const dz = this.trailZ[this.trail - 1]! - this.z;
        const gap = hypot2(dx, dz);
        const step = Math.min(left, gap);
        if (gap > 0) {
          this.x += (dx / gap) * step;
          this.z += (dz / gap) * step;
        }
        left -= step;
        if (step === gap) this.trail--;
      }
      metres = CARRY * dt - left;
      const pulled = Math.max(0, 1 - long / Math.max(1e-6, hypot2(this.x - feetX, this.z - feetZ)));
      walkers.x[1] = feetX + (this.x - feetX) * pulled;
      walkers.z[1] = feetZ + (this.z - feetZ) * pulled;
      this.keepOff(1, cars, feetX, feetZ, this.x, this.z, CATCH_UP * metres);
      this.heading = detAtan2(this.x - walkers.x[1]!, this.z - walkers.z[1]!);
      this.long = Math.min(long, hypot2(this.x - walkers.x[1]!, this.z - walkers.z[1]!));
      this.along = CLEAR;
    } else {
      this.long = Math.min(long, this.long + CARRY * dt);
      const turn = wrapPi(detAtan2(this.sin, this.cos) - this.heading);
      this.heading += Math.max(-TURN * dt, Math.min(TURN * dt, turn));
      if (Math.abs(turn) <= TURN * dt) {
        metres = Math.min(CARRY * dt, LAID + LITTER.ends - this.along);
        this.along += metres;
        this.x = this.worldX(0, this.along);
        this.z = this.worldZ(0, this.along);
      }
    }
    this.poseLitter(metres, dt);
    if (this.trail > 0 || this.along < LAID + LITTER.ends - 1e-6) return;
    this.along = LAID - LITTER.ends;
    this.carried[0] = -1;
    this.enter(STAGE.in);
  }

  /** Her, and the two who have her: the first at her head, going backwards; with nobody to carry he goes ahead as anybody does. */
  private poseLitter(metres: number, dt: number): void {
    const { poses } = this.crowd;
    const sin = detSin(this.heading);
    const cos = detCos(this.heading);
    const patient = this.carried[0]!;
    const doing = patient >= 0 ? ACTIVITY.pushPram : ACTIVITY.none;
    const up = Math.min(1, this.clock / LIFT_SECONDS);
    for (let medic = 0; medic < CREW; medic++) {
      // Held up at a car's corner, the one behind is nearer than she is long.
      const behind = medic === 0 ? 0 : this.long;
      const isBackward = medic === 0 && patient >= 0;
      const lead = this.trail > 0 ? CLEAR : this.along - behind;
      const x = this.x - sin * behind;
      const z = this.z - cos * behind;
      this.pose(medic, this.kneltX[medic]! + (x - this.kneltX[medic]!) * up, this.kneltZ[medic]! + (z - this.kneltZ[medic]!) * up, isBackward ? this.heading + Math.PI : this.heading, isBackward ? -metres : metres, dt, doing, floorAt(lead));
      if (this.trail === 0 && lead > INSIDE) this.medics.poses.shown[medic] = 0;
    }
    if (patient < 0) return;
    const high = LITTER.low + (LITTER.high - LITTER.low) * Math.min(1, this.raised / LIFT_SECONDS);
    poses.shown[patient] = 1;
    poses.lying[patient] = 1;
    poses.x[patient] = this.x - sin * LITTER.ends;
    poses.z[patient] = this.z - cos * LITTER.ends;
    poses.yaw[patient] = this.heading + Math.PI;
    poses.feetY[patient] = high;
    poses.surfaceY[patient] = high;
    poses.speed[patient] = 0;
    poses.activity[patient] = ACTIVITY.asleep;
    poses.activityClock[patient] = LAIN_SECONDS + this.clock;
    poses.activityLeft[patient] = ACTIVITY_OPEN_ENDED;
    poses.partner[patient] = -1;
  }

  /** The one at her feet climbs in after her. */
  private getIn(dt: number): void {
    this.along += CLIMB * dt;
    this.pose(1, this.worldX(0, this.along), this.worldZ(0, this.along), detAtan2(this.sin, this.cos), CLIMB * dt, dt, ACTIVITY.none, floorAt(this.along));
    if (this.along < INSIDE) return;
    this.stage = STAGE.none;
    this.hide();
  }

  /** Medic `medic` at (x, z) facing `yaw`, `metres` on (back: under 0) in `dt` s, his feet `floor` m up. */
  private pose(medic: number, x: number, z: number, yaw: number, metres: number, dt: number, activity: number, floor: number): void {
    const { poses } = this.medics;
    poses.shown[medic] = this.medics.isTaken(medic) ? 0 : 1;
    poses.x[medic] = x;
    poses.z[medic] = z;
    poses.yaw[medic] = yaw;
    // A guest moves him on the way he faces by this: backward he waits for the next record instead.
    poses.speed[medic] = dt > 0 ? Math.max(0, metres) / dt : 0;
    poses.stride[medic] = poses.stride[medic]! + metres * STRIDE_RADIANS_PER_METRE;
    poses.activityClock[medic] = poses.activity[medic] === activity ? poses.activityClock[medic]! + dt : 0;
    poses.activity[medic] = activity;
    poses.activityLeft[medic] = ACTIVITY_OPEN_ENDED;
    poses.feetY[medic] = floor;
  }
}

/** What share of a step from `was` to `now` (m from the middle) comes before it is within `edge`, where the later of the two ways is the side he came in by; for one within it before, how far (m) out it is, as a negative. */
function cameInAt(was: number, now: number, edge: number): number {
  return was > edge ? (was - edge) / (was - now) : was - edge;
}

/** How high (m) somebody's feet are `along` the ambulance (m ahead of its middle), at its back. */
function floorAt(along: number): number {
  return STEP.up * Math.max(0, Math.min(1, (along - STEP.from) / (STEP.to - STEP.from)));
}
