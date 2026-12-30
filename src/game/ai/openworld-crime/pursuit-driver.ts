import { detAtan2, detCos, detSin, hypot2 } from "../../kernel/physics-core.js";
import { clamp, wrapPi } from "../../kernel/scalar.ts";
import type { DriveInput } from "../../vehicle/car-drive.ts";
import { classStats } from "../../vehicle/vehicle-classes.ts";
import { SURFACES } from "../../world/catalog.ts";
import { activeGround } from "../../world/ground.ts";
import { Backoff, pursuitSteer } from "../cop-brain.ts";
import type { AiCar } from "../derby-ai.ts";
import type { Obstacles } from "../obstacles.ts";
import { Pedals } from "../pedals.ts";
import { arcSpeed, brakeOver } from "../race-ai.ts";
import { easeNow, easeWheel, roadNow, turnRate } from "../road-grip.ts";
import { PERSON_GAP } from "../openworld-traffic/traffic-constants.ts";
import type { PatrolCarPorts } from "./patrol-cars.ts";
import { AVOID_TURN_COST, AVOID_TURNS, BRAKE_SECONDS, CAR_AVOID_DECEL, CAR_AVOID_GAP, CAR_AVOID_LOOK, CAR_AVOID_SWATH, CAR_LEAD_SECONDS, CAR_STOP_DECEL, HOLD_BRAKE_SPEED, PATROL_SLOTS } from "./crime-constants.ts";

const PATROL_CLASS = classStats("sedan");
const GROUND = SURFACES.asphalt;
/** Metres of clear road the heading search looks along, from a speed-scaled reach: the hunters' own. */
const LOOK_BASE = 8;
const LOOK_PER_SPEED = 1.1;
const LOOK_MIN = 12;
const LOOK_MAX = 34;
/** Pure pursuit looks this share of the speed ahead, between these reaches (m). */
const REACH_PER_SPEED = 0.8;
const REACH_MIN = 8;
const REACH_MAX = 24;
/** On ice the police take a bend faster than the tires hold, and run wide: by this share for the whole of the grip gone, a quarter on sheer ice. */
const ICE_RISK = 0.33;
/** A car slowed for a solid on its line still rolls this fast (m/s), so it can steer round it; a touch at a walking pace throws nobody. Tuned by feel. */
const SOLID_CREEP = 3;
/** A car this slow (m/s) that wants to stand still is held on the brake. */
const STANDING_SPEED = 1;
/** Besides straight ahead, people are looked for along the bend a turning car is in, this long (s) on, in so many steps: with one step there was a blind wedge between it and the nose. */
const TURN_SECONDS = 1;
const TURN_STEPS = 3;

/**
 * Somebody near a car's line, or near the way to what it drives at, may be right before it a moment later, since it weaves: within `NEAR_LINE` m of either it keeps to a speed it can still brake hard from (m/s2), and need go no slower
 * than `PASSING_SPEED` m/s, at which it goes past them.
 */
const NEAR_LINE = 2 * CAR_AVOID_SWATH;
const HARD_BRAKE = 7;
export const PASSING_SPEED = 12;

/** A foot on the brake for people eases off over this much speed (m/s) under what they allow, comes off (`Pedals.latch`), and the gas comes back over as much again: full gas and full brake took turns, and the brake lights with them. */
const EASE_OFF = 2;
/** With its pedals so eased a car settles this much (m/s) under what people allow: it is let past those beside its line that much faster, or it would pass at a jogger's pace on ice. */
const SETTLES_UNDER = 1.2 * EASE_OFF;
/** People are looked for as far as a car this much faster (m/s) would need: past where the gas is whole again (`EASE_OFF` twice), so that they are not lost from sight as the car slows for them. */
const LOOK_OVER = 5;

type Street = Pick<PatrolCarPorts, "clearOfPeople">;

/**
 * The speed (m/s) that stops short of the first person on the way car `self` goes, as the traffic does: along its nose (its tail when it goes `backwards`) and along the bend it takes at `steer`, so that one who stands on the inside of a
 * curve is seen in time. Going forward it slows early for whoever stands near that line or near the way to (aimX, aimZ), where it is going: a hunting car that wove at 100 km/h had him on its nose's line for the last 30 m only. A hothead's run through the park met the bystanders of the fight it was called to at 60 km/h.
 */
function peopleLimit(street: Street, self: AiCar, speed: number, steer: number, backwards: boolean, aimX: number, aimZ: number): number {
  const ease = easeNow();
  const sees = speed + LOOK_OVER;
  const look = PERSON_GAP + sees * BRAKE_SECONDS + (sees * sees) / (2 * CAR_AVOID_DECEL * ease);
  const way = backwards ? self.yaw + Math.PI : self.yaw;
  let clear = street.clearOfPeople(self.x, self.z, way, look, CAR_AVOID_SWATH);
  // Where the bend has brought the car after a time lies half as far aside as it has turned by then.
  const bend = (steer * turnRate(PATROL_CLASS, speed, roadNow(GROUND)) * TURN_SECONDS) / 2;
  const reach = PERSON_GAP + speed * TURN_SECONDS;
  for (let step = 1; step <= TURN_STEPS; step++) {
    const along = street.clearOfPeople(self.x, self.z, way + (bend * step) / TURN_STEPS, reach, CAR_AVOID_SWATH);
    if (along < reach) clear = Math.min(clear, along);
  }
  const limit = clear >= look ? Infinity : Math.sqrt(2 * CAR_AVOID_DECEL * ease * Math.max(0, clear - PERSON_GAP));
  if (backwards) return limit;
  const early = PERSON_GAP + sees * BRAKE_SECONDS + (sees * sees) / (2 * HARD_BRAKE * ease);
  const toAim = Math.min(early, hypot2(aimX - self.x, aimZ - self.z));
  let near = street.clearOfPeople(self.x, self.z, way, early, NEAR_LINE);
  const between = street.clearOfPeople(self.x, self.z, detAtan2(aimX - self.x, aimZ - self.z), toAim, NEAR_LINE);
  if (between < toAim) near = Math.min(near, between);
  return near >= early ? limit : Math.min(limit, Math.max(PASSING_SPEED * ease + SETTLES_UNDER, Math.sqrt(2 * HARD_BRAKE * ease * Math.max(0, near - PERSON_GAP))));
}

/** Whatever `out` has car `self` do on its way to (aimX, aimZ), it stops for people (`peopleLimit`), by the brake latch every AI driver has (`Pedals.latch`). */
export function brakeForPeople(street: Street, pedals: Pedals, self: AiCar, aimX: number, aimZ: number, out: DriveInput): void {
  const speed = hypot2(self.vx, self.vz);
  const over = Math.max(speed, STANDING_SPEED) - peopleLimit(street, self, speed, out.steer, out.throttle < 0, aimX, aimZ);
  if (!pedals.latch(self.id, over, 0, EASE_OFF)) {
    const gas = clamp(-over / EASE_OFF - 1, 0, 1);
    out.throttle = Math.min(out.throttle, gas);
    out.boost = out.boost && gas === 1;
    return;
  }
  out.throttle = 0;
  out.boost = false;
  out.brake = Math.max(out.brake, clamp(1 + over / EASE_OFF, 0, 1));
}

/** The police's open-ground pursuit for one car at a time of `PATROL_SLOTS`: pure pursuit (`pursuitSteer`) at where the aim will be, bent round the course's solids when `obstacles` are given, held to the speed its turn allows (`arcSpeed`) and brought to a stop short of the aim on request, with the wedge back-off the police share (`Backoff`). */
export class PursuitDriver {
  private readonly obstacles: Obstacles | null;
  private readonly street: Street;
  private readonly pedals = new Pedals();
  private readonly backoff = new Backoff(PATROL_SLOTS);
  private readonly side = new Int8Array(PATROL_SLOTS).fill(1);

  constructor(obstacles: Obstacles | null, street: Street) {
    this.obstacles = obstacles;
    this.street = street;
  }

  /** Writes into `out` what car `self` (patrol slot `slot`) does over `dt` s to drive at (aimX, aimZ) moving at (aimVx, aimVz), at most `maxSpeed` m/s; it stops `stopGap` m short of the aim (0: never stops). */
  drive(slot: number, self: AiCar, others: readonly AiCar[], targetId: number, aimX: number, aimZ: number, aimVx: number, aimVz: number, stopGap: number, maxSpeed: number, dt: number, out: DriveInput): void {
    out.throttle = 0;
    out.steer = 0;
    out.brake = 0;
    out.ebrake = false;
    out.boost = false;
    if (this.backoff.backing(slot, dt, out)) {
      brakeForPeople(this.street, this.pedals, self, aimX, aimZ, out);
      this.pedals.follow(self.id, out);
      return;
    }
    const road = roadNow(GROUND);
    const ease = easeNow();
    const speed = hypot2(self.vx, self.vz);
    const distance = hypot2(aimX - self.x, aimZ - self.z);
    const lead = Math.min(CAR_LEAD_SECONDS, distance / Math.max(LOOK_BASE, speed));
    const leadX = aimX + aimVx * lead;
    const leadZ = aimZ + aimVz * lead;
    const leadDistance = hypot2(leadX - self.x, leadZ - self.z);
    const heading = this.openHeading(slot, self, detAtan2(leadX - self.x, leadZ - self.z), speed, leadDistance);
    const alpha = wrapPi(heading - self.yaw);
    out.steer = pursuitSteer(alpha, Math.min(leadDistance, clamp(speed * REACH_PER_SPEED, REACH_MIN, REACH_MAX)), speed, turnRate(PATROL_CLASS, speed, road));
    easeWheel(PATROL_CLASS, speed, road, out);
    const turnSpeed = arcSpeed(PATROL_CLASS, Math.max(4, leadDistance), Math.min(Math.abs(alpha), Math.PI / 2), road) * (1 + ICE_RISK * (1 - activeGround().slick));
    const stopSpeed = stopGap > 0 ? Math.sqrt(2 * CAR_STOP_DECEL * ease * Math.max(0, distance - stopGap)) : Infinity;
    const wanted = Math.min(turnSpeed, stopSpeed, maxSpeed, this.carLimit(self, others, targetId), this.solidLimit(self, speed), peopleLimit(this.street, self, speed, out.steer, false, aimX, aimZ));
    const brake = brakeOver(this.pedals, self.id, speed - wanted);
    if (brake > 0) out.brake = brake;
    else out.throttle = Math.min(1, wanted / PATROL_CLASS.topSpeed);
    if (wanted < STANDING_SPEED && speed < HOLD_BRAKE_SPEED) out.brake = 1;
    this.pedals.shape(self.id, out, dt);
    this.backoff.watch(slot, self.x, self.z, dt, out);
  }

  /** The speed (m/s) that keeps `CAR_AVOID_GAP` m behind the nearest car (any but `self` and the one chased, `targetId`) ahead within `CAR_AVOID_LOOK` m on its line, taking that car's own pace along it: unlimited with none. */
  private carLimit(self: AiCar, others: readonly AiCar[], targetId: number): number {
    const forwardX = detSin(self.yaw);
    const forwardZ = detCos(self.yaw);
    let limit = Infinity;
    for (let index = 0; index < others.length; index++) {
      const other = others[index]!;
      if (other.id === self.id || other.id === targetId || !other.alive) continue;
      const dx = other.x - self.x;
      const dz = other.z - self.z;
      const ahead = dx * forwardX + dz * forwardZ;
      if (ahead <= 0 || ahead > CAR_AVOID_LOOK / easeNow() || Math.abs(dx * forwardZ - dz * forwardX) > CAR_AVOID_SWATH) continue;
      const along = Math.max(0, other.vx * forwardX + other.vz * forwardZ);
      limit = Math.min(limit, along + Math.sqrt(2 * CAR_AVOID_DECEL * easeNow() * Math.max(0, ahead - CAR_AVOID_GAP)));
    }
    return limit;
  }

  /** The speed (m/s) that stops short of the first solid on the line the car is going now: a bend round it (`openHeading`) is not taken at once, so a car at speed with a tree a few metres down its line brakes while it turns (a hothead had met a street tree at 19 m/s and thrown his driver). */
  private solidLimit(self: AiCar, speed: number): number {
    const obstacles = this.obstacles;
    if (obstacles === null) return Infinity;
    const look = clamp(speed * LOOK_PER_SPEED + LOOK_BASE, LOOK_MIN, LOOK_MAX) / easeNow();
    const run = obstacles.run(self.x, self.z, self.yaw, look);
    return run >= look ? Infinity : Math.max(SOLID_CREEP, Math.sqrt(2 * CAR_STOP_DECEL * easeNow() * run));
  }

  /** How far (m) the way along `heading` is clear of solids and people, `length` at most. */
  private clearRun(self: AiCar, heading: number, length: number): number {
    const run = this.obstacles === null ? length : this.obstacles.run(self.x, self.z, heading, length);
    return this.street.clearOfPeople(self.x, self.z, heading, run, CAR_AVOID_SWATH);
  }

  /** The heading nearest `want` whose way is clear for the next stretch (`clearRun`); the one with the longest clear run when none is, each radian of bend costing `AVOID_TURN_COST` m. */
  private openHeading(slot: number, self: AiCar, want: number, speed: number, aimDistance: number): number {
    const length = Math.min(aimDistance, clamp(speed * LOOK_PER_SPEED + LOOK_BASE, LOOK_MIN, LOOK_MAX) / easeNow());
    let best = want;
    let bestScore = this.clearRun(self, want, length);
    if (bestScore >= length) return want;
    const preferred = this.side[slot]!;
    for (let at = 0; at < AVOID_TURNS.length; at++) {
      for (let attempt = 0; attempt < 2; attempt++) {
        const side = attempt === 0 ? preferred : -preferred;
        const heading = want + side * AVOID_TURNS[at]!;
        const run = this.clearRun(self, heading, length);
        const score = run >= length ? Infinity : run - AVOID_TURNS[at]! * AVOID_TURN_COST;
        if (score <= bestScore) continue;
        bestScore = score;
        best = heading;
        this.side[slot] = side;
        if (run >= length) return heading;
      }
    }
    return best;
  }
}
