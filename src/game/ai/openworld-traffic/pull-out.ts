import { detAtan2, detCos, detSin, hypot2 } from "../../kernel/physics-core.js";
import { clamp, wrapPi } from "../../kernel/scalar.ts";
import { MAX_CARS } from "../../scenes/fleet.ts";
import { DRIVE, type DriveInput } from "../../vehicle/car-drive.ts";
import type { ClassStats } from "../../vehicle/vehicle-classes.ts";
import { SURFACES } from "../../world/catalog.ts";
import { SURFACE } from "../../world/constants.ts";
import { HALF_LONG, HALF_WIDE } from "../contact-guard.ts";
import type { AiCar } from "../derby-ai.ts";
import { turnRate } from "../race-ai.ts";
import { easeNow, roadNow } from "../road-grip.ts";
import type { TrafficCables } from "./traffic-cables.ts";
import { CABLE_REACH, PERSON_GAP, PERSON_REACH, PULL_OUT, PURSUIT_SHORT, SHUFFLE } from "./traffic-constants.ts";
import { clearAhead, type PeopleField, type WalkerField } from "./traffic-sight.ts";
import { bodyGap, type Pose } from "./turn-back.ts";

/** How far a car is on its tight way out: not on one, swinging, or in its lane and still beside the one it went round. */
const ON_WAY = { no: 0, swings: 1, beside: 2 } as const;
/** How a car gets out of its space (`PullOut.look`): nothing stands ahead and it goes as ever; it rolls back first; it stands far enough back to swing out tightly; or it has no room to do either. */
export const WAY_OUT = { free: 0, back: 1, tight: 2, boxed: 3 } as const;

/**
 * Gets a car out of its space when one stands right ahead of it: it rolls back in its space, as it shuffles when it parks (`stroke`), until a tight swing takes its nose past that car, swings out so and
 * comes into the lane; from there its route has it, and until it is past that car it turns no nearer to it (`keepOff`). State per car id; allocates nothing after construction.
 */
export class PullOut {
  private readonly street: { readonly people: PeopleField | null; readonly walkers: WalkerField | null; readonly cables: TrafficCables };
  /** Per car: what `look` last found and when (crowd s) it plans again, how far (m) along its street it rolls back to, and how far out it is (`ON_WAY`). */
  private readonly way = new Uint8Array(MAX_CARS);
  private readonly planAt = new Float64Array(MAX_CARS);
  private readonly backsTo = new Float64Array(MAX_CARS);
  private readonly swings = new Uint8Array(MAX_CARS);
  /** Per car, as it swings: the yaw of the street it stood along, and where across it (m, to its left) the line of the spaces and the lane's run. */
  private readonly streetYaw = new Float64Array(MAX_CARS);
  private readonly kerbAt = new Float64Array(MAX_CARS);
  private readonly laneAt = new Float64Array(MAX_CARS);
  /** Per car on its way out, the space it left. */
  private readonly fromX = new Float64Array(MAX_CARS);
  private readonly fromZ = new Float64Array(MAX_CARS);
  /** The cars of the last plan that stand near enough to touch, as indexes. */
  private readonly near = new Int32Array(MAX_CARS);
  private nearCount = 0;
  private readonly from: Pose = { x: 0, z: 0, yaw: 0 };
  private readonly next: Pose = { x: 0, z: 0, yaw: 0 };

  constructor(street: { readonly people: PeopleField | null; readonly walkers: WalkerField | null; readonly cables: TrafficCables }) {
    this.street = street;
  }

  /** Car `id` was put somewhere, or is told to leave: it has looked at nothing yet. */
  forget(id: number): void {
    this.way[id] = WAY_OUT.free;
    this.planAt[id] = -Infinity;
    this.swings[id] = ON_WAY.no;
  }

  /** How car `self`, told to leave the space it stands in along a street of yaw `yaw`, gets out of it now (`WAY_OUT`). */
  look(self: AiCar, yaw: number, others: readonly AiCar[], seconds: number): number {
    const { id } = self;
    if (!this.isBoxedAhead(self, yaw, others)) {
      this.planAt[id] = -Infinity;
      return (this.way[id] = WAY_OUT.free);
    }
    const isThere = this.way[id] === WAY_OUT.back && this.along(self, yaw) <= this.backsTo[id]!;
    if (seconds >= this.planAt[id]! || isThere) {
      this.planAt[id] = seconds + PULL_OUT.askEvery;
      this.way[id] = this.plan(self, yaw, others);
    }
    return this.way[id]!;
  }

  /** One step of car `self` rolling straight back in its space along a street of yaw `yaw`, into `out` (cleared): it waits for a person or a player on foot behind it. */
  back(self: AiCar, yaw: number, cls: ClassStats, out: DriveInput): void {
    this.stroke(self, cls, -1, yaw + Math.PI, SHUFFLE.speed, 0, out);
  }

  /** Car `id` swings out of the space at (x, z) along a street of yaw `yaw` from now on (`swing`), into the lane `toLane` m to its left. */
  begin(id: number, x: number, z: number, yaw: number, toLane: number): void {
    this.swings[id] = ON_WAY.swings;
    this.fromX[id] = x;
    this.fromZ[id] = z;
    this.streetYaw[id] = yaw;
    this.kerbAt[id] = across(x, z, yaw);
    this.laneAt[id] = this.kerbAt[id]! + toLane;
  }

  isSwinging(id: number): boolean {
    return this.swings[id] === ON_WAY.swings;
  }

  /** Car `self`, on its route again but still beside the one it went round, goes straight on where the turn `out` asks for would bring its side nearer to a car: one that stops in the lane there and then goes round a stander would turn its flank into the parked one. */
  keepOff(self: AiCar, cls: ClassStats, others: readonly AiCar[], out: DriveInput): void {
    const { id } = self;
    if (this.swings[id] !== ON_WAY.beside) return;
    if (hypot2(self.x - this.fromX[id]!, self.z - this.fromZ[id]!) > PULL_OUT.past) {
      this.swings[id] = ON_WAY.no;
      return;
    }
    const pace = Math.abs(self.vx * detSin(self.yaw) + self.vz * detCos(self.yaw));
    const bend = (out.steer * turnRate(cls, pace, roadNow(SURFACES[SURFACE.asphalt]))) / Math.max(0.2, pace);
    this.gatherNear(self, others);
    if (!this.clears(self, bend, others) && this.clears(self, 0, others)) out.steer = 0;
  }

  /** One step of car `self` as it swings out, into `out` (cleared): its wheels over until its nose is past whatever stands ahead, then on into its lane. It waits for a person, and for a car it would touch unless it `pushes`. */
  swing(self: AiCar, cls: ClassStats, others: readonly AiCar[], pushes: boolean, out: DriveInput): void {
    const { id } = self;
    const yaw = this.streetYaw[id]!;
    const toLane = this.laneAt[id]! - across(self.x, self.z, yaw);
    if (toLane < PULL_OUT.inLane) {
      this.swings[id] = ON_WAY.beside;
      return;
    }
    this.gatherNear(self, others);
    const turned = wrapPi(self.yaw - yaw);
    const isOut = this.isOut(self, yaw, this.kerbAt[id]!, others) || turned > PULL_OUT.mostTurned;
    let bend = isOut ? (2 * detSin(detAtan2(toLane, PURSUIT_SHORT) - turned)) / PURSUIT_SHORT : 1 / PULL_OUT.circle;
    if (!pushes && !this.clears(self, bend, others)) {
      // Its tail is still beside the one it goes round: straight on, or farther out, until that is past too.
      bend = this.clears(self, 0, others) ? 0 : 1 / PULL_OUT.circle;
      if (!isOut || !this.clears(self, bend, others)) {
        out.brake = 1;
        return;
      }
    }
    const pace = Math.abs(self.vx * detSin(self.yaw) + self.vz * detCos(self.yaw));
    this.stroke(self, cls, 1, self.yaw, PULL_OUT.speed, pace * bend, out);
  }

  /** Whether car `self`, a step on and turning `bend` rad a metre, still keeps clear of the cars near it: no nearer to one than half its room, or no nearer than it is. */
  private clears(self: AiCar, bend: number, others: readonly AiCar[]): boolean {
    this.advance(self, bend);
    for (let at = 0; at < this.nearCount; at++) {
      const other = others[this.near[at]!]!;
      const gap = bodyGap(this.next, other);
      if (gap < PULL_OUT.room / 2 && gap < bodyGap(self, other)) return false;
    }
    return true;
  }

  /**
   * One stroke of car `self`, into `out`: it rolls `way` (1 ahead, -1 back) at `dryPace` m/s, slower on ice, its wheels over for `turn` rad/s, and stands on its brake while it still rolls the other way or a person is near on the way it goes (`yaw`).
   * It turns only as far as it rolls: `applyDrive` would turn it on the spot.
   */
  stroke(self: AiCar, cls: ClassStats, way: number, yaw: number, dryPace: number, turn: number, out: DriveInput): void {
    const { people, walkers } = this.street;
    const speed = dryPace * easeNow();
    const along = way * (self.vx * detSin(self.yaw) + self.vz * detCos(self.yaw));
    if (along < -0.05 || along > 2 * speed || clearAhead(walkers, null, self.x, self.z, yaw, clearAhead(people, people?.shown ?? null, self.x, self.z, yaw, PERSON_GAP, PERSON_REACH), PERSON_REACH) < PERSON_GAP) {
      out.brake = 1;
      return;
    }
    const pace = Math.abs(along);
    out.throttle = way * clamp(speed / DRIVE.maxFwd + (speed - pace) * 0.4, 0, 1);
    out.steer = clamp(turn / Math.max(0.2, turnRate(cls, pace, roadNow(SURFACES[SURFACE.asphalt]))), -1, 1);
  }

  /** Whether a car stands by the kerb ahead, nearer than an ordinary swing out clears it. */
  isBoxedAhead(self: AiCar, yaw: number, others: readonly AiCar[]): boolean {
    const sin = detSin(yaw);
    const cos = detCos(yaw);
    for (let index = 0; index < others.length; index++) {
      const other = others[index]!;
      const dx = other.x - self.x;
      const dz = other.z - self.z;
      const ahead = dx * sin + dz * cos;
      if (other.id !== self.id && ahead > 0 && ahead < PULL_OUT.ahead && Math.abs(dx * cos - dz * sin) < PULL_OUT.beside) return true;
    }
    return false;
  }

  /** The least a car has to roll back until the swing clears what stands there, the car behind it too, and whether it can: a way of `WAY_OUT` but `free`, and `backsTo`. */
  private plan(self: AiCar, yaw: number, others: readonly AiCar[]): number {
    const { from } = this;
    const kerb = across(self.x, self.z, yaw);
    this.gatherNear(self, others);
    from.x = self.x;
    from.z = self.z;
    from.yaw = self.yaw;
    for (let back = 0; back <= PULL_OUT.mostBack; back += PULL_OUT.step) {
      if (this.swingClears(from, yaw, kerb, others)) {
        if (back === 0) return WAY_OUT.tight;
        this.backsTo[self.id] = this.along(from, yaw);
        return WAY_OUT.back;
      }
      from.x = self.x - (back + PULL_OUT.step) * detSin(self.yaw);
      from.z = self.z - (back + PULL_OUT.step) * detCos(self.yaw);
      from.yaw = self.yaw;
      if (this.street.cables.lyingNear(from.x - HALF_LONG * detSin(self.yaw), from.z - HALF_LONG * detCos(self.yaw), CABLE_REACH, self.id) >= 0) break;
    }
    return WAY_OUT.boxed;
  }

  /** Whether a car at `at` that swings out from there, off the kerb's line `kerb`, keeps clear of every car near it until its nose is out. */
  private swingClears(at: Pose, yaw: number, kerb: number, others: readonly AiCar[]): boolean {
    const { next } = this;
    next.x = at.x;
    next.z = at.z;
    next.yaw = at.yaw;
    while (!this.isOut(next, yaw, kerb, others)) {
      if (wrapPi(next.yaw - yaw) > PULL_OUT.mostTurned) return false;
      this.advance(next, 1 / PULL_OUT.circle);
      for (let index = 0; index < this.nearCount; index++) if (bodyGap(next, others[this.near[index]!]!) < PULL_OUT.room) return false;
    }
    return true;
  }

  /** Where the car at `car` is a step on, turning `bend` rad a metre, into `next`. */
  private advance(car: Pose, bend: number): void {
    const { next } = this;
    const turned = PULL_OUT.step * bend;
    const middle = car.yaw + turned / 2;
    next.x = car.x + PULL_OUT.step * detSin(middle);
    next.z = car.z + PULL_OUT.step * detCos(middle);
    next.yaw = car.yaw + turned;
  }

  /** Whether the kerb side of the nose of a car at `car` is out past the street side of every car near it that stands ahead by the kerb, on the line `kerb` (`across`) of the spaces: going on along the street it clears them. */
  private isOut(car: Pose, yaw: number, kerb: number, others: readonly AiCar[]): boolean {
    const sin = detSin(yaw);
    const cos = detCos(yaw);
    const nose = HALF_LONG * detSin(car.yaw - yaw) - HALF_WIDE * detCos(car.yaw - yaw);
    for (let at = 0; at < this.nearCount; at++) {
      const other = others[this.near[at]!]!;
      const dx = other.x - car.x;
      const dz = other.z - car.z;
      const side = dx * cos - dz * sin;
      // One farther to the street side of the spaces drives, or stands, in the lane, however far out this one is by now.
      if (dx * sin + dz * cos <= 0 || across(other.x, other.z, yaw) - kerb >= PULL_OUT.byKerb) continue;
      if (nose < side + this.widest(other, yaw) + PULL_OUT.room) return false;
    }
    return true;
  }

  /** How far (m) across a street of yaw `yaw` the body of `car` reaches from its middle. */
  private widest(car: Pose, yaw: number): number {
    return HALF_LONG * Math.abs(detSin(car.yaw - yaw)) + HALF_WIDE * Math.abs(detCos(car.yaw - yaw));
  }

  private along(car: Pose, yaw: number): number {
    return car.x * detSin(yaw) + car.z * detCos(yaw);
  }

  private gatherNear(self: AiCar, others: readonly AiCar[]): void {
    this.nearCount = 0;
    for (let index = 0; index < others.length; index++) {
      const other = others[index]!;
      if (other.id !== self.id && Math.abs(other.x - self.x) < PULL_OUT.near && Math.abs(other.z - self.z) < PULL_OUT.near) this.near[this.nearCount++] = index;
    }
  }
}

/** Where (x, z) lies across a street of yaw `yaw` (m, to its left). */
function across(x: number, z: number, yaw: number): number {
  return x * detCos(yaw) - z * detSin(yaw);
}
