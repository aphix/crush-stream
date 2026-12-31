import { detCos, detSin } from "../../kernel/physics-core.js";
import { clamp } from "../../kernel/scalar.ts";
import { MAX_CARS } from "../../scenes/fleet.ts";
import type { DriveInput } from "../../vehicle/car-drive.ts";
import type { RoadNetwork } from "../../world/openworld/openworld-roads.ts";
import type { AiCar } from "../derby-ai.ts";
import { easeNow } from "../road-grip.ts";
import { BOX_MARGIN, BOX_PATIENCE, BRAKE_OFF, BRAKE_SPAN, CROSS_FIRST, NOSE_OVERHANG, STOP_BRAKE, STOP_BRAKE_YELLOW, STOP_COMMIT, STOP_MARGIN } from "./traffic-constants.ts";
import { isLeftPhase } from "./traffic-lights.ts";
import type { TripRoute } from "./trip-route.ts";

/**
 * Who goes first at a crossing among the cars no light holds (the police's and the ambulance), whoever steers them: one that is in it, else one that can stop no more, else one on a call, else the nearer one. Every other
 * whose way crosses that one's stops at the bar, or short of the box, until it is through. Worked out from the snapshots of the step, so both cars of a pair come to the same answer. State per car id; allocates nothing after construction.
 */
export class CrossingOrder {
  /** Per car: the speed (m/s) at which it still stops for one that goes first, Infinity when none does. */
  readonly cap = new Float64Array(MAX_CARS).fill(Infinity);
  private readonly network: RoadNetwork;
  /** Per car: how far (m) along its way it is, as its driver keeps it. */
  private readonly arc: Float64Array;
  /** Per car: its way (null: it steers itself), whether it is on a call, and the crowd second it last asked: one that has not for a moment is on no trip. */
  private readonly routes: (TripRoute | null)[] = Array.from({ length: MAX_CARS }, () => null);
  private readonly onCall = new Uint8Array(MAX_CARS);
  private readonly askedAt = new Float64Array(MAX_CARS).fill(-Infinity);
  /** Per car, as `look` last found it: the crossing before it (-1: none), how far (m) its middle is from the box (0: in it), and the phase its way takes there (-1: it steers itself). */
  private readonly crossing = new Int16Array(MAX_CARS);
  private readonly gap = new Float64Array(MAX_CARS);
  private readonly phase = new Int8Array(MAX_CARS);
  /** Per car: how long (s) it has waited for one that stands in the box, and of which crossing. */
  private readonly waited = new Float64Array(MAX_CARS);
  private readonly waitedAt = new Int16Array(MAX_CARS).fill(-1);

  constructor(network: RoadNetwork, arc: Float64Array) {
    this.network = network;
    this.arc = arc;
  }

  /** Car `id` sets off, or is put somewhere: it waits for nobody. */
  forget(id: number): void {
    this.cap[id] = Infinity;
    this.askedAt[id] = -Infinity;
    this.waitedAt[id] = -1;
  }

  /** One step of car `self`, on `route` (null: it steers itself), `onCall` with its siren on: `cap` is how fast it may go for whoever goes first at the crossing before it. */
  ask(self: AiCar, route: TripRoute | null, onCall: boolean, others: readonly AiCar[], seconds: number, dt: number): void {
    const { id } = self;
    this.routes[id] = route;
    this.onCall[id] = onCall ? 1 : 0;
    this.askedAt[id] = seconds;
    this.cap[id] = Infinity;
    this.look(self);
    const crossing = this.crossing[id]!;
    if (crossing !== this.waitedAt[id]) {
      this.waitedAt[id] = crossing;
      this.waited[id] = 0;
    }
    if (crossing < 0 || this.gap[id] === 0) return;
    for (let index = 0; index < others.length; index++) {
      const other = others[index]!;
      if (other.id === id || seconds - this.askedAt[other.id]! > CROSS_FIRST.asked || other.crashed || !other.alive) continue;
      this.look(other);
      if (this.crossing[other.id] !== crossing || !this.counts(other) || !this.crosses(self, other) || !this.goesFirst(other, self)) continue;
      if (along(other) < CROSS_FIRST.moving) {
        // Hunters close in on whom they hunt, in a crossing too: they keep off each other themselves.
        if (route === null && this.routes[other.id] === null) continue;
        // It stands in the box: something holds it there, and maybe for good.
        if (this.waited[id]! > BOX_PATIENCE) continue;
        this.waited[id]! += dt;
      }
      this.cap[id] = this.stopSpeed(self);
      return;
    }
  }

  /** Whether car `self` stands and waits for whoever goes first. */
  isHeld(self: AiCar): boolean {
    return this.cap[self.id]! < CROSS_FIRST.moving && Math.abs(along(self)) < CROSS_FIRST.moving;
  }

  /** Has car `self`, which steers itself, brake down to its `cap`, whatever `out` has it do ahead. */
  brake(self: AiCar, out: DriveInput): void {
    const over = along(self) - this.cap[self.id]!;
    if (out.throttle < 0 || over < -BRAKE_OFF) return;
    out.throttle = 0;
    out.boost = false;
    out.brake = Math.max(out.brake, clamp((over + BRAKE_OFF) / BRAKE_SPAN, 0, 1), this.cap[self.id] === 0 ? 1 : 0);
  }

  /** The crossing car `car` is in, or comes to next within `CROSS_FIRST.look` m: the way it faces leads through its box, and so does its route. */
  private look(car: AiCar): void {
    const { id } = car;
    const { boxHalf, junctionCount, junctionX, junctionZ } = this.network;
    const route = this.routes[id]!;
    const noseX = detSin(car.yaw);
    const noseZ = detCos(car.yaw);
    let nearest: number = CROSS_FIRST.look;
    this.crossing[id] = -1;
    for (let junction = 0; junction < junctionCount; junction++) {
      const dx = junctionX[junction]! - car.x;
      const dz = junctionZ[junction]! - car.z;
      const gap = Math.max(0, Math.max(Math.abs(dx), Math.abs(dz)) - boxHalf);
      if (gap >= nearest) continue;
      // One that leaves is out of everybody's way once its middle is out of the box.
      if (gap > 0 && (dx * noseX + dz * noseZ < 0 || Math.abs(dx * noseZ - dz * noseX) > boxHalf + BOX_MARGIN)) continue;
      const phase = route === null ? -1 : phaseAt(route, junction, this.arc[id]!, CROSS_FIRST.look + 2 * boxHalf);
      // Its way ends before that crossing, or turned off. One sent another way in the box is in it all the same, though its way begins past it.
      if (route !== null && phase < 0 && gap > 0) continue;
      nearest = gap;
      this.crossing[id] = junction;
      this.gap[id] = gap;
      this.phase[id] = phase;
    }
  }

  /** Whether `other`, before the same crossing, is there at all as long as it matters: in it, or on its way and there within `CROSS_FIRST.within` s. One that stands before it lets others go. */
  private counts(other: AiCar): boolean {
    const gap = this.gap[other.id]!;
    const pace = along(other);
    return gap === 0 || (pace >= CROSS_FIRST.moving && gap < pace * CROSS_FIRST.within);
  }

  /** Whether the ways of the two over their crossing meet: not when one phase of the lights serves both, but for two who turn left before each other and would be locked in its middle, nor for one behind the other. Of one that steers itself only the way it faces is known. */
  private crosses(self: AiCar, other: AiCar): boolean {
    const mine = this.phase[self.id]!;
    const theirs = this.phase[other.id]!;
    const facing = detCos(self.yaw - other.yaw);
    if (mine >= 0 && mine === theirs) return isLeftPhase(mine) && facing < -CROSS_FIRST.inLine;
    if (facing > CROSS_FIRST.inLine) return false;
    return (mine >= 0 && theirs >= 0) || facing > -CROSS_FIRST.inLine || isLeftPhase(mine) || isLeftPhase(theirs);
  }

  /** Whether `other` goes before `self`, which is not in the crossing yet. */
  private goesFirst(other: AiCar, self: AiCar): boolean {
    if (this.gap[other.id] === 0) return true;
    const isBound = this.canStopNoMore(self);
    if (isBound !== this.canStopNoMore(other)) return !isBound;
    if (this.onCall[self.id] !== this.onCall[other.id]) return this.onCall[other.id] === 1;
    const nearer = this.gap[self.id]! - this.gap[other.id]!;
    return nearer === 0 ? other.id < self.id : nearer > 0;
  }

  /** Whether car `car` is too fast to stop short of the box any more. */
  private canStopNoMore(car: AiCar): boolean {
    const pace = along(car);
    return pace > CROSS_FIRST.moving && pace * pace > 2 * CROSS_FIRST.brake * easeNow() * (this.gap[car.id]! - CROSS_FIRST.shortOf);
  }

  /** The speed (m/s) at which car `self` still stops at the bar, or, past that or too fast for it, short of the box. */
  private stopSpeed(self: AiCar): number {
    const { boxHalf, stopBar } = this.network;
    const gap = this.gap[self.id]!;
    const toBar = gap - (stopBar - boxHalf) - NOSE_OVERHANG - STOP_MARGIN;
    const pace = along(self);
    const atBar = toBar > -STOP_COMMIT && pace * pace <= 2 * STOP_BRAKE_YELLOW * easeNow() * Math.max(0, toBar) + CROSS_FIRST.moving;
    return Math.sqrt(2 * STOP_BRAKE * easeNow() * Math.max(0, atBar ? toBar : gap - CROSS_FIRST.shortOf));
  }
}

/** How fast (m/s) `car` goes the way it faces: below 0 when it backs. */
function along(car: AiCar): number {
  return car.vx * detSin(car.yaw) + car.vz * detCos(car.yaw);
}

/** The phase of the lights `route` takes over crossing `junction` within `reach` m of `arc`, where the car is on it; -1 when it does not go there now: a way round the block goes over one crossing twice. */
function phaseAt(route: TripRoute, junction: number, arc: number, reach: number): number {
  for (let signal = 0; signal < route.signalCount; signal++) if (route.signalJunction[signal] === junction && Math.abs(route.boxArc[signal]! - arc) < reach) return route.signalPhase[signal]!;
  return -1;
}
