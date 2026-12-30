import { detCos, detSin, hypot2 } from "../../kernel/physics-core.js";
import { clamp, wrapPi } from "../../kernel/scalar.ts";
import { chargeBoost, clearDrive, idleDrive, type DriveInput } from "../../vehicle/car-drive.ts";
import { SURFACES } from "../../world/catalog.ts";
import { SURFACE } from "../../world/constants.ts";
import type { ClassStats } from "../../vehicle/vehicle-classes.ts";
import { isWithinStreet, nearestLine, type RoadNetwork } from "../../world/openworld/openworld-roads.ts";
import { pursuitSteer } from "../cop-brain.ts";
import type { AiCar } from "../derby-ai.ts";
import { brakeForPeople } from "../openworld-crime/pursuit-driver.ts";
import { Pedals } from "../pedals.ts";
import { turnRate } from "../race-ai.ts";
import { easeNow, easeWheel, roadNow } from "../road-grip.ts";
import { CourseDriver } from "./city-course.ts";
import { FORESEES_AT, PERSON_GAP, PERSON_REACH } from "./traffic-constants.ts";
import type { TrafficDriver } from "./traffic-driver.ts";
import { clearAheadThen, walkersAheadThen } from "./traffic-sight.ts";

/** She revs it up this long (s) before she lets the clutch go: long enough to be heard as one, short of what a cop needs to the door. */
export const REV_SECONDS = 0.7;
/** She burns her tires away until she does `done` m/s, `seconds` at most: no faster than `turning` m/s with the wheel over by `over` or more or where her driver brakes for a corner, and not with a car less than `room` m ahead within `beside` m of her line. */
const DASH = { done: 13, seconds: 3, turning: 5.5, over: 0.3, room: 16, beside: 2 } as const;
/** The nitro she keeps for later. */
const DASH_LEAVES = 0.3;
/**
 * Not `moved` m on for `chased` s with the police behind her, `free` s without or before somebody on foot, she is boxed in: she shoves ahead for `ahead` s and back for `rolls` s by turns at up to `speed` m/s, her nose `off` rad (at `turn` rad/s) out of the
 * street's line to its middle, in the second half of the time to its curb, until she is `out` m from there and within `lined` rad of the street's line, where a route begins. After `seconds` of it she gets out. Slower than rolling back in a space (`SHUFFLE.speed`) is not getting on.
 */
export const SHOVE = { moved: 0.5, chased: 1, free: 1.5, ahead: 1, rolls: 0.8, speed: 8, off: 0.6, turn: 2, out: 6, lined: 0.2, seconds: 8 } as const;
const QUARTER_TURN = Math.PI / 2;
/** Somebody on foot this fast (m/s) is on her way, not standing there. */
const WALKS = 0.3;

/**
 * Somebody on foot is in her way within `beside` m of her line, as far ahead as she comes in `seconds` s (`least` to `most` m): she steers for the first of `ROUND_TURNS` (rad), to either side, that leads past them with nobody and no car within
 * `beside` m, on the road, `offCurb` m from its curb. More than the brake for people minds beside a line (`CAR_AVOID_SWATH`), so that it lets her go on past them.
 */
const ROUND = { seconds: 1.6, least: 10, most: 25, beside: 3.2, offCurb: 1.2 } as const;
const ROUND_TURNS = [0.1, 0.2, 0.32, 0.45, 0.6] as const;

/** What she is doing at the wheel. */
const DOES = { drives: 0, course: 1, shoves: 2, givesUp: 3 } as const;
const NOBODY = -1;

/**
 * How whoever drives off in a stolen car drives where no driver of traffic would: she revs it, burns her tires, has the race's brain once she is on the city's course, shoves her way out when she is boxed in, and gives the car
 * up when that does not help. State per traffic slot.
 */
export class GetawayDriver {
  private readonly driver: TrafficDriver;
  private readonly network: RoadNetwork;
  private readonly course: CourseDriver;
  /** Whose run the course's brain drives: one at a time, a second one is driven along the streets. */
  private onCourse = NOBODY;
  private readonly does: Uint8Array;
  private readonly revsUntil: Float64Array;
  private readonly dashLeft: Float64Array;
  private readonly meter: Float64Array;
  /** Per slot: where she last got on, how long (s) she has stood there, and whether she needs a new way from where she is. */
  private readonly atX: Float64Array;
  private readonly atZ: Float64Array;
  private readonly stood: Float64Array;
  private readonly lost: Uint8Array;
  /** Per slot, while she shoves: since when, the way she pushes now (1 ahead, -1 back) and until when, the street's yaw the way she faces, and the side its middle is on (1 left, -1 right). */
  private readonly shovesFrom: Float64Array;
  private readonly push: Int8Array;
  private readonly pushUntil: Float64Array;
  private readonly street: Float64Array;
  private readonly side: Int8Array;
  private readonly out: DriveInput = idleDrive();
  private readonly pedals = new Pedals();
  /** How fast (m/s) she comes to whoever is asked about. */
  private pace: number = FORESEES_AT;

  /** The police cars are cars `policeFrom` up to `policeEnd`. */
  constructor(size: number, driver: TrafficDriver, network: RoadNetwork, policeFrom: number, policeEnd: number) {
    this.driver = driver;
    this.network = network;
    this.course = new CourseDriver(policeFrom, policeEnd);
    this.does = new Uint8Array(size);
    this.revsUntil = new Float64Array(size);
    this.dashLeft = new Float64Array(size);
    this.meter = new Float64Array(size);
    this.atX = new Float64Array(size);
    this.atZ = new Float64Array(size);
    this.stood = new Float64Array(size);
    this.lost = new Uint8Array(size);
    this.shovesFrom = new Float64Array(size);
    this.push = new Int8Array(size);
    this.pushUntil = new Float64Array(size);
    this.street = new Float64Array(size);
    this.side = new Int8Array(size);
  }

  /** She is at the wheel of slot `slot`'s car from crowd second `seconds` on. */
  begin(slot: number, seconds: number): void {
    this.end(slot);
    this.lost[slot] = 0;
    this.revsUntil[slot] = seconds + REV_SECONDS;
    this.dashLeft[slot] = DASH.seconds;
    this.meter[slot] = 1;
  }

  /** She is out of it, or somebody else has the wheel for now: where that leaves her on the course she still needs a way from there. */
  end(slot: number): void {
    if (this.onCourse === slot) this.leaveCourse(slot);
    this.does[slot] = DOES.drives;
    this.revsUntil[slot] = 0;
    this.dashLeft[slot] = 0;
    this.stood[slot] = 0;
  }

  isRevving(slot: number, seconds: number): boolean {
    return seconds < this.revsUntil[slot]!;
  }

  /** Whether she drives by no route: on the course, or shoving. */
  hasOwnWay(slot: number): boolean {
    return this.does[slot] !== DOES.drives;
  }

  /** Whether she has given the car up and is about to get out. */
  hasGivenUp(slot: number): boolean {
    return this.does[slot] === DOES.givesUp;
  }

  /** Whether the route she has does not begin where she is; `found`: she has one again. */
  isLost(slot: number): boolean {
    return this.lost[slot] === 1;
  }

  found(slot: number): void {
    this.lost[slot] = 0;
  }

  /** The race's brain has the car in slot `slot` as soon as it is on a course and at speed, and only while she `flees`. */
  lookForCourse(slot: number, self: AiCar, cars: readonly AiCar[], cls: ClassStats, flees: boolean): void {
    if (!flees && this.onCourse === slot) this.leaveCourse(slot);
    if (!flees || this.does[slot] !== DOES.drives || this.onCourse !== NOBODY || !this.course.enter(self, cars, cls, this.meter[slot]!)) return;
    this.onCourse = slot;
    this.does[slot] = DOES.course;
    this.dashLeft[slot] = 0;
  }

  private leaveCourse(slot: number): void {
    this.meter[slot] = this.course.meter;
    this.course.leave();
    this.onCourse = NOBODY;
    this.does[slot] = DOES.drives;
    this.lost[slot] = 1;
  }

  /** One step of car `self` by her own way, who takes standing for `patience` s for being boxed in; null: she follows her route. */
  drive(slot: number, self: AiCar, cars: readonly AiCar[], cls: ClassStats, patience: number, seconds: number, dt: number): DriveInput | null {
    if (this.does[slot] === DOES.givesUp) {
      const out = clearDrive(this.out);
      out.brake = 1;
      return out;
    }
    if (this.does[slot] !== DOES.shoves && this.isBoxedIn(slot, self, patience, dt)) this.beginShove(slot, self, seconds);
    if (this.does[slot] === DOES.shoves) return this.shove(slot, self, cls, seconds);
    if (this.does[slot] !== DOES.course) return null;
    const input = this.course.drive(self, cars, dt);
    if (input === null) this.leaveCourse(slot);
    // The race's brain knows of nobody on foot.
    else this.passPeople(self, cars, cls, input);
    return input;
  }

  /** Whatever `out` has car `self` do, she goes round whoever is on foot in her way, and slower as far as that needs; before one there is no way round she stops. */
  passPeople(self: AiCar, cars: readonly AiCar[], cls: ClassStats, out: DriveInput): void {
    const speed = hypot2(self.vx, self.vz);
    const look = clamp(ROUND.seconds * speed, ROUND.least, ROUND.most);
    this.pace = Math.max(FORESEES_AT, speed);
    const ahead = this.clearOfPeople(self.x, self.z, self.yaw, look, ROUND.beside);
    if (ahead < look) {
      const past = ahead + ROUND.beside;
      for (let at = 0; at < 2 * ROUND_TURNS.length; at++) {
        const turn = (at % 2 === 0 ? 1 : -1) * ROUND_TURNS[at >> 1]!;
        const yaw = self.yaw + turn;
        if (this.clearOfPeople(self.x, self.z, yaw, past, ROUND.beside) < past || !hasRoom(self, cars, yaw, past, ROUND.beside) || !isWithinStreet(this.network, self.x + ahead * detSin(yaw), self.z + ahead * detCos(yaw), this.network.boxHalf - ROUND.offCurb)) continue;
        out.steer = pursuitSteer(turn, look / 4, speed, turnRate(cls, speed, roadNow(SURFACES[SURFACE.asphalt])));
        easeWheel(cls, speed, roadNow(SURFACES[SURFACE.asphalt]), out);
        break;
      }
    }
    brakeForPeople(this, this.pedals, self, self.x + self.vx, self.z + self.vz, out);
  }

  /** `TrafficDriver.clearOfPeople` with everybody where they will be as she comes to them. */
  clearOfPeople(x: number, z: number, yaw: number, look: number, side: number): number {
    const { people, walkers } = this.driver;
    return walkersAheadThen(walkers, x, z, yaw, clearAheadThen(people, x, z, yaw, look, side, this.pace, PERSON_GAP), side, this.pace, PERSON_GAP);
  }

  /** She has not got on for a while; where somebody on foot stands before her, for `SHOVE.free` s: round one who stays she finds a way (`shove` goes over nobody). Whoever crosses before her is gone sooner than she has shoved her way by. */
  private isBoxedIn(slot: number, self: AiCar, patience: number, dt: number): boolean {
    if (hypot2(self.x - this.atX[slot]!, self.z - this.atZ[slot]!) > SHOVE.moved) {
      this.atX[slot] = self.x;
      this.atZ[slot] = self.z;
      this.stood[slot] = 0;
      return false;
    }
    if (this.isCrossedBefore(self)) return false;
    this.stood[slot] = this.stood[slot]! + dt;
    return this.stood[slot]! > (this.roomToPeople(self, self.yaw) < 2 * PERSON_GAP ? Math.max(patience, SHOVE.free) : patience);
  }

  /** Whether somebody walks close before car `self`. */
  private isCrossedBefore(self: AiCar): boolean {
    const { people } = this.driver;
    if (people === null) return false;
    const sin = detSin(self.yaw);
    const cos = detCos(self.yaw);
    for (let index = 0; index < people.count; index++) {
      if (people.shown[index] === 0 || people.speed[index]! < WALKS) continue;
      const dx = people.x[index]! - self.x;
      const dz = people.z[index]! - self.z;
      const ahead = dx * sin + dz * cos;
      if (ahead > 0 && ahead < 2 * PERSON_GAP && Math.abs(dx * cos - dz * sin) < PERSON_REACH) return true;
    }
    return false;
  }

  private roomToPeople(self: AiCar, yaw: number): number {
    return this.driver.clearOfPeople(self.x, self.z, yaw, 2 * PERSON_GAP, PERSON_REACH);
  }

  private beginShove(slot: number, self: AiCar, seconds: number): void {
    if (this.onCourse === slot) this.leaveCourse(slot);
    this.driver.exit.forget(self.id);
    this.does[slot] = DOES.shoves;
    this.shovesFrom[slot] = seconds;
    this.push[slot] = 1;
    this.pushUntil[slot] = seconds + SHOVE.ahead;
    const street = Math.round(self.yaw / QUARTER_TURN) * QUARTER_TURN;
    this.street[slot] = street;
    const { junctionX, junctionZ } = this.network;
    const toMiddle = nearestLine(junctionX, self.x) * detCos(street) - nearestLine(junctionZ, self.z) * detSin(street);
    this.side[slot] = toMiddle >= 0 ? 1 : -1;
  }

  /** One push of car `self`: over nobody on foot, whatever else is in the way. */
  private shove(slot: number, self: AiCar, cls: ClassStats, seconds: number): DriveInput | null {
    const isOut = hypot2(self.x - this.atX[slot]!, self.z - this.atZ[slot]!) > SHOVE.out;
    if (isOut && Math.abs(wrapPi(this.street[slot]! - self.yaw)) < SHOVE.lined) {
      this.does[slot] = DOES.drives;
      this.stood[slot] = 0;
      this.lost[slot] = 1;
      return null;
    }
    const out = clearDrive(this.out);
    const since = seconds - this.shovesFrom[slot]!;
    if (since > SHOVE.seconds) {
      this.does[slot] = DOES.givesUp;
      out.brake = 1;
      return out;
    }
    // Ahead she pushes on for as long as it gets her anywhere.
    const goesOn = this.push[slot] === 1 && hypot2(self.vx, self.vz) > (SHOVE.speed * easeNow()) / 2;
    if (seconds >= this.pushUntil[slot]! && !goesOn) {
      this.push[slot] = -this.push[slot]!;
      this.pushUntil[slot] = seconds + (this.push[slot] === 1 ? SHOVE.ahead : SHOVE.rolls);
    }
    const way = this.push[slot]!;
    const side = isOut ? 0 : since < SHOVE.seconds / 2 ? this.side[slot]! : -this.side[slot]!;
    const turn = clamp(wrapPi(this.street[slot]! + side * SHOVE.off - self.yaw) * (SHOVE.turn / SHOVE.off), -SHOVE.turn, SHOVE.turn);
    this.driver.exit.stroke(self, cls, way, way === 1 ? self.yaw : self.yaw + Math.PI, SHOVE.speed, turn, out);
    return out;
  }

  /** Her first seconds away along her route, whose driver asks for `input`: foot down and nitro on, her tires screaming, wherever there is room for it. */
  dash(slot: number, self: AiCar, cars: readonly AiCar[], input: DriveInput, dt: number): DriveInput {
    if (this.dashLeft[slot]! <= 0) return input;
    this.dashLeft[slot] = this.dashLeft[slot]! - dt;
    const along = self.vx * detSin(self.yaw) + self.vz * detCos(self.yaw);
    if (input.brake > 0 && along > DASH.turning) return input;
    if (along >= DASH.done) this.dashLeft[slot] = 0;
    if (this.roomToPeople(self, self.yaw) < 2 * PERSON_GAP || !hasRoom(self, cars, self.yaw, DASH.room, DASH.beside)) return input;
    const pushes = along < (Math.abs(input.steer) > DASH.over ? DASH.turning : DASH.done);
    input.brake = 0;
    if (pushes) input.throttle = 1;
    input.boost = pushes && this.meter[slot]! > DASH_LEAVES;
    this.meter[slot] = chargeBoost(this.meter[slot]!, input.boost, dt);
    return input;
  }
}

/** Whether no car is within `beside` m of the line of `length` m from car `self` along `yaw`. */
function hasRoom(self: AiCar, cars: readonly AiCar[], yaw: number, length: number, beside: number): boolean {
  const sin = detSin(yaw);
  const cos = detCos(yaw);
  for (let index = 0; index < cars.length; index++) {
    const dx = cars[index]!.x - self.x;
    const dz = cars[index]!.z - self.z;
    const ahead = dx * sin + dz * cos;
    if (ahead > 0 && ahead < length && Math.abs(dx * cos - dz * sin) < beside) return false;
  }
  return true;
}
