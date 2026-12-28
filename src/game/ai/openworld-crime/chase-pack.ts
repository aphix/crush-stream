import { hypot2 } from "../../kernel/physics-core.js";
import type { DriveInput } from "../../vehicle/car-drive.ts";
import { idleDrive } from "../../vehicle/car-drive.ts";
import type { HunterWorld } from "../cop-brain.ts";
import { type AiCar, blankAiCar } from "../derby-ai.ts";
import { HUNT, type HunterBrain } from "../hunter.ts";
import { PERSON_GAP } from "../openworld-traffic/traffic-constants.ts";
import { CAR_AVOID_DECEL, CAR_AVOID_SWATH, PATROL_SLOTS } from "./crime-constants.ts";
import type { PatrolCars } from "./patrol-cars.ts";

/** Most people the pack hunts at once. */
export const QUARRIES = 4;
/** The brain's units: one for each police car, and the ones it keeps back from its cap for its wrecks (`huntCap`). */
const UNITS = PATROL_SLOTS + HUNT.units - HUNT.cap;
/** He sees people this long (s) before he has to brake for them. */
const BRAKE_SECONDS = 0.6;

/** Whom the pack is after: where he is and moves, and the car he drives (-1: on foot). */
export type Quarry = { x: number; z: number; yaw: number; vx: number; vz: number; car: number };

/** Survival's hunters for `racers` hunted (ids 0 on) and `units` units (ids after them), null on a course they do not know. */
export type MakeHunters = (racers: number, units: number) => HunterBrain | null;

/**
 * The police cars as Survival's hunter pack (`HunterBrain`, as it is): its units are the patrol cars the city can spare (`PatrolCars.enlist`), each from where it stands, and it hunts whoever a chase has brought that far, in a car or on
 * foot. The pack starts with the first quarry, its aggression rising from there as in a run of Survival, and is gone with the last. Its cars brake for people, the one they hunt too: they box somebody on foot in and run nobody down.
 */
export class ChasePack {
  private readonly patrol: PatrolCars;
  private readonly make: MakeHunters;
  private readonly street: { clearOfPeople(x: number, z: number, yaw: number, look: number, side: number): number };
  private brain: HunterBrain | null = null;
  private clock = 0;
  private seconds = 0;
  /** The brain's own list of cars: the hunted, then its units. */
  private readonly views: AiCar[] = Array.from({ length: QUARRIES + UNITS }, (_, id) => blankAiCar(id));
  private readonly hunted = new Uint8Array(QUARRIES);
  private readonly quarryCar = new Int32Array(QUARRIES).fill(-1);
  /** Per unit: the patrol car it drives, -1 for none. */
  private readonly slotOf = new Int8Array(UNITS).fill(-1);
  private readonly held: DriveInput = idleDrive();
  private readonly world: HunterWorld = {
    park: (id, x, _y, z) => {
      this.slotOf[id - QUARRIES] = this.patrol.enlist(x, z, this.seconds);
      this.look(id - QUARRIES);
    },
    store: (id) => {
      const slot = this.slotOf[id - QUARRIES]!;
      if (slot >= 0) this.patrol.dismiss(slot, this.seconds);
      this.slotOf[id - QUARRIES] = -1;
    },
    down: (id) => this.slotOf[id - QUARRIES]! < 0 || !this.patrol.isHunting(this.slotOf[id - QUARRIES]!),
    speed: (id) => hypot2(this.views[id]!.vx, this.views[id]!.vz),
    sirens: () => {},
    // The brain's place for a new unit is where a car is wanted, not where one appears: the traffic puts its cars on the street where it always does.
    hidden: () => true,
  };

  constructor(patrol: PatrolCars, make: MakeHunters, street: ChasePack["street"]) {
    this.patrol = patrol;
    this.make = make;
    this.street = street;
  }

  /** Cars hunting now. */
  get size(): number {
    return this.brain === null ? 0 : this.brain.hunting;
  }

  /** One grid step of `dt` s after the first `count` of `quarries`, with at most `most` cars. False when this course has no hunters: the chase stays with the cars it has. */
  step(quarries: readonly Quarry[], count: number, most: number, seconds: number, dt: number): boolean {
    this.seconds = seconds;
    if (count === 0) {
      this.end();
      return true;
    }
    if (this.brain === null) {
      this.brain = this.make(QUARRIES, UNITS);
      this.clock = 0;
      if (this.brain === null) return false;
    }
    for (let at = 0; at < QUARRIES; at++) {
      this.hunted[at] = at < count ? 1 : 0;
      this.quarryCar[at] = at < count ? quarries[at]!.car : -1;
      if (at >= count) continue;
      const view = this.views[at]!;
      const { x, z, yaw, vx, vz } = quarries[at]!;
      view.x = x;
      view.z = z;
      view.yaw = yaw;
      view.vx = vx;
      view.vz = vz;
    }
    for (let unit = 0; unit < UNITS; unit++) if (this.slotOf[unit]! >= 0) this.look(unit);
    this.brain.most = most;
    this.brain.update(this.clock, dt, this.views, this.hunted, 0, this.world);
    this.clock += dt;
    for (let unit = 0; unit < UNITS; unit++) if (this.slotOf[unit]! >= 0) this.patrol.setHunted(this.slotOf[unit]!, this.quarryCar[this.nearest(this.views[QUARRIES + unit]!)]!);
    return true;
  }

  /** What patrol car `slot` of the pack does this physics step: the brain's drive, and a foot on the brake for people on its line. */
  drive(slot: number, self: AiCar, cars: readonly AiCar[], dt: number): DriveInput {
    const unit = this.slotOf.indexOf(slot);
    if (this.brain === null || unit < 0) return this.stand();
    const view = this.views[QUARRIES + unit]!;
    copyCar(self, view);
    for (let at = 0; at < QUARRIES; at++) if (this.hunted[at] === 1 && this.quarryCar[at]! >= 0) copyCar(cars[this.quarryCar[at]!]!, this.views[at]!);
    const out = this.brain.think(view, this.views, dt);
    const speed = hypot2(self.vx, self.vz);
    const look = PERSON_GAP + speed * BRAKE_SECONDS + (speed * speed) / (2 * CAR_AVOID_DECEL);
    const clear = this.street.clearOfPeople(self.x, self.z, self.yaw, look, CAR_AVOID_SWATH);
    if (clear < look && speed > Math.sqrt(2 * CAR_AVOID_DECEL * Math.max(0, clear - PERSON_GAP))) {
      out.throttle = 0;
      out.boost = false;
      out.brake = 1;
    }
    return out;
  }

  /** Nobody is hunted any more: every car is let go. */
  private end(): void {
    if (this.brain === null) return;
    for (let unit = 0; unit < UNITS; unit++) if (this.slotOf[unit]! >= 0) this.world.store(QUARRIES + unit);
    this.brain = null;
    this.hunted.fill(0);
  }

  /** The hunted nearest `car`. */
  private nearest(car: AiCar): number {
    let best = 0;
    let bestGap = Infinity;
    for (let at = 0; at < QUARRIES; at++) {
      const gap = this.hunted[at] === 1 ? hypot2(this.views[at]!.x - car.x, this.views[at]!.z - car.z) : Infinity;
      if (gap >= bestGap) continue;
      bestGap = gap;
      best = at;
    }
    return best;
  }

  private look(unit: number): void {
    const slot = this.slotOf[unit]!;
    if (slot >= 0) copyCar(this.patrol.snapOf(slot), this.views[QUARRIES + unit]!);
  }

  private stand(): DriveInput {
    this.held.brake = 1;
    return this.held;
  }
}

/** `from` as the brain sees it, into `to`, which keeps its own id. */
function copyCar(from: AiCar, to: AiCar): void {
  to.x = from.x;
  to.y = from.y;
  to.z = from.z;
  to.yaw = from.yaw;
  to.vx = from.vx;
  to.vz = from.vz;
  to.alive = from.alive;
  to.damage = from.damage;
  to.front = from.front;
  to.rear = from.rear;
  to.idle = from.idle;
  to.crashed = from.crashed;
}
