import { detAtan2, detCos, detSin, hypot2 } from "../../kernel/physics-core.js";
import { clamp, wrapPi } from "../../kernel/scalar.ts";
import { clearDrive, DRIVE, idleDrive, type DriveInput } from "../../vehicle/car-drive.ts";
import type { ClassStats } from "../../vehicle/vehicle-classes.ts";
import { SURFACES } from "../../world/catalog.ts";
import { activeGround } from "../../world/ground.ts";
import { SURFACE } from "../../world/constants.ts";
import { HEADING_COUNT, isWithinStreet, type RoadNetwork } from "../../world/openworld/openworld-roads.ts";
import { MAX_CARS } from "../../scenes/fleet.ts";
import { Backoff } from "../cop-brain.ts";
import type { AiCar } from "../derby-ai.ts";
import { Pedals } from "../pedals.ts";
import { arcSpeed, LINE_W } from "../race-ai.ts";
import { easeNow, easeWheel, roadNow, turnRate } from "../road-grip.ts";
import {
  ARRIVED_DISTANCE,
  ARRIVED_SPEED,
  CABLE_REACH,
  CABLE_ROLL,
  BOX_BLOCKING_SPEED,
  BOX_PATIENCE,
  BRAKE_OFF,
  BRAKE_ON,
  BRAKE_SPAN,
  CAP_WINDOW,
  CHASER_MARGIN,
  FLEE_CORNER_SCALE,
  FLEE_SPEED,
  SWERVE_BEHIND,
  SWERVE_LEFT,
  SWERVE_RIGHT,
  CRUISE_SPEED,
  DENTED_SPEED,
  FOLLOW_BRAKE,
  HAUL_CORNER_SCALE,
  FOLLOW_GAP,
  LOOK_MINIMUM,
  LOOK_SECONDS,
  PARK_LOOK,
  PASS_PURSUIT,
  PATH_REACH,
  PATH_SAMPLE_STEP,
  FORESEES_AT,
  PERSON_GAP,
  PERSON_REACH,
  PURSUIT_LONG,
  PURSUIT_SHORT,
  SHAKEN_SECONDS,
  SHUFFLE,
  STOP_BRAKE,
  STOP_BRAKE_YELLOW,
  STOP_COMMIT,
  FOUR_WAY,
  HELD_TARGET,
  ICE_PACE,
  SHUT_SEEN_FROM,
  TURNED_REACH,
  URGENT_SPEED,
} from "./traffic-constants.ts";
import { CrossingOrder } from "./crossing-order.ts";
import { ShutStreets } from "./shut-streets.ts";
import { Horns } from "./horns.ts";
import { carInBox, sideReach, StandingPass } from "./standing-pass.ts";
import { TrafficCables } from "./traffic-cables.ts";
import { PullOut } from "./pull-out.ts";
import { TurnBack } from "./turn-back.ts";
import { LIGHT, lightState } from "./traffic-lights.ts";
import { clearAhead, type PeopleField, type WalkerField } from "./traffic-sight.ts";
import { blankRouteProjection, pointAtArc, projectOnRoute, type TripRoute } from "./trip-route.ts";

/** The streets run along x and z: where the product of a route's direction components is under this, it is on a street's straight, not in a turn or swinging into a space (a car parked in line beside one stands across it). */
const STRAIGHT = 0.01;

/** On ice one on a call takes a turn this much faster than others do, and slides wide in it: one chased takes them `FLEE_CORNER_SCALE` faster. */
const CALL_TURN_ON_ICE = 2.4;

/** A route point and the unit direction there. */
type RoutePoint = { x: number; z: number; tx: number; tz: number };

/**
 * Drives a car along its `TripRoute`: pure pursuit on the route's points, the speed the lowest of the cruise, the turns' caps, the signal ahead (a red, or a yellow it can stop for, holds it
 * short of the bar; a box another car blocks holds it too), the car ahead on the route (one that stands for good is driven round: `StandingPass`; where nobody gets round the driver turns back: `TurnBack`), and the end of the route (a stop). State per car id; allocates nothing after construction.
 */
export class TrafficDriver {
  private readonly network: RoadNetwork;
  /** The people on the streets, whom every car stops for; null: none are known (no crowd). */
  people: PeopleField | null = null;
  /** The players on foot, the foot cops and the medics, whom every car stops for as for a person; null: none are known. */
  walkers: WalkerField | null = null;
  /** The hook's cables, which nobody drives over (`TrafficCables.read` once a step). */
  readonly cables = new TrafficCables();
  readonly pass: StandingPass;
  readonly back: TurnBack;
  readonly horns = new Horns();
  readonly exit: PullOut;
  /** 1 for a junction whose lights have no power: a four-way stop. */
  readonly unlit: Uint8Array;
  /** Per car: the unlit signal it has made its stop at and now takes its turn over (-1: none). */
  private readonly stoodAt = new Int32Array(MAX_CARS).fill(-1);
  /** Who goes first at a crossing among the cars no light holds. */
  readonly order: CrossingOrder;
  /** The lanes nobody gets through, and who knows of them. */
  readonly streets: ShutStreets;
  /** What held the last car driven back on its route (`leadLimit`): the car (null: none), how far (m) ahead a cable of its crosses the lane (0: the car itself is in the way), or else whether somebody on foot did. */
  private lead: AiCar | null = null;
  private cableAhead = 0;
  private person = false;
  /** How much of its dry road's turns and braking the car being driven allows itself (`easeNow`). */
  private ease = 1;
  private readonly out: DriveInput = idleDrive();
  private readonly pedals = new Pedals();
  private readonly wedge = new Backoff(MAX_CARS);
  private readonly projection = blankRouteProjection();
  private readonly aim: RoutePoint = { x: 0, z: 0, tx: 0, tz: 0 };
  private readonly sample: RoutePoint = { x: 0, z: 0, tx: 0, tz: 0 };
  private readonly segment = new Int32Array(MAX_CARS);
  private readonly aimSegment = new Int32Array(MAX_CARS);
  private readonly sampleSegment = new Int32Array(MAX_CARS);
  /** Per car: the next signal on its route it has not passed, the seconds it has waited on a blocked box and the signal whose box wait ran out (-1: none). */
  private readonly signal = new Int32Array(MAX_CARS);
  private readonly boxWaited = new Float64Array(MAX_CARS);
  private readonly boxGivenUp = new Int32Array(MAX_CARS).fill(-1);
  /** Per car: the signal it decided to stop at (-1: none). A decision to stop holds until the light is green, so a yellow it could stop for is not run once its own braking has made the stop harder. */
  private readonly stopLatched = new Int32Array(MAX_CARS).fill(-1);
  private readonly arc = new Float64Array(MAX_CARS);
  /** Per car: the way it rolls while it straightens up in its space (1 ahead, -1 back, 0: it does not), and how long (s) it has been at it. */
  private readonly stroke = new Int8Array(MAX_CARS);
  private readonly shuffled = new Float64Array(MAX_CARS);
  /** Per car: where on its route (arc, m) it is to halt in its lane until it has a new one, Infinity for nowhere; and 1 once it has. */
  readonly haltAt = new Float64Array(MAX_CARS).fill(Infinity);
  private readonly halted = new Uint8Array(MAX_CARS);
  /** Per car: how fast (m/s) it may go with another on its hook, which a fast bend would throw; 0 with none. */
  readonly hauls = new Float64Array(MAX_CARS);
  /** Per car: the one on its hook, -1 for none: it comes behind, and in a tight bend it was taken for a car ahead and waited for. */
  readonly load = new Int16Array(MAX_CARS).fill(-1);
  /** Per car: how long (s) its driver has sat still since the crash that dented it. */
  private readonly shaken = new Float64Array(MAX_CARS);
  /** 1 for a car whose driver is on the run: a dent neither shakes nor slows whoever is at its wheel. */
  readonly onTheRun = new Uint8Array(MAX_CARS);
  /** 1 for a car whose driver finds her own way round people (`GetawayDriver.passPeople`): here nobody on foot stops it. */
  readonly goesRound = new Uint8Array(MAX_CARS);
  /** `leadLimit`'s scratch: the cars and people near one car's look, as indexes. */
  private readonly nearCars = new Int32Array(MAX_CARS);
  private nearPeople = new Int32Array(0);
  private nearPeopleCount = 0;

  constructor(network: RoadNetwork) {
    this.network = network;
    this.unlit = new Uint8Array(network.junctionCount);
    this.pass = new StandingPass(network, this);
    this.streets = new ShutStreets(network.junctionCount * HEADING_COUNT);
    this.back = new TurnBack(network, this, this.pass, this.streets);
    this.exit = new PullOut(this);
    this.order = new CrossingOrder(network, this.arc);
  }

  /** Whether car `id` stands where it was to halt. */
  isHalted(id: number): boolean {
    return this.halted[id] === 1;
  }

  /** Car `id` sets off or was put somewhere new: it has no history. */
  forget(id: number): void {
    this.newRoute(id);
    this.back.forget(id);
    this.exit.forget(id);
    this.order.forget(id);
  }

  /** Car `id`, on its trip, starts a new route from where it is: it has no history on it. */
  newRoute(id: number): void {
    this.segment[id] = 0;
    this.aimSegment[id] = 0;
    this.sampleSegment[id] = 0;
    this.signal[id] = 0;
    this.boxWaited[id] = 0;
    this.boxGivenUp[id] = -1;
    this.stopLatched[id] = -1;
    this.stoodAt[id] = -1;
    this.arc[id] = 0;
    this.haltAt[id] = Infinity;
    this.halted[id] = 0;
    this.stroke[id] = 0;
    this.shuffled[id] = 0;
    this.pedals.forget(id);
    this.wedge.reset(id);
    this.pass.forget(id);
    this.back.newWay(id);
  }

  /** The lane car `id` on `route` drives into past its next light, once it is near enough (`SHUT_SEEN_FROM`) to see down it; -1 until then. */
  laneAhead(id: number, route: TripRoute): number {
    const arc = this.arc[id]!;
    for (let signal = 0; signal < route.signalCount; signal++) {
      const distance = route.stopArc(signal) - arc;
      if (distance >= 0) return distance <= SHUT_SEEN_FROM ? route.nextLane[signal]! : -1;
    }
    return -1;
  }

  /** Whether car `id`, going `speed` m/s, has come to the end of `route` and stopped, along its space or as near to that as it gets (`straighten`). */
  arrived(id: number, route: TripRoute, speed: number): boolean {
    return route.length - this.arc[id]! < ARRIVED_DISTANCE && speed < ARRIVED_SPEED && this.stroke[id] === 0;
  }

  /**
   * Car `self` stands in its space: turned from the space's line it goes ahead and back by turns, its wheels over, as one does who parks between two others, and waits while a person is in its way.
   * True (with `out` set) while it does (`PullOut.stroke`).
   */
  private straighten(self: AiCar, route: TripRoute, cls: ClassStats, along: number, dt: number, out: DriveInput): boolean {
    const id = self.id;
    const { aim } = this;
    pointAtArc(route, route.length, 0, aim);
    // The way into a tight space ends slantwise; the space lies along the street, which runs along x or z.
    const alongX = Math.abs(aim.tx) > Math.abs(aim.tz);
    aim.tx = alongX ? Math.sign(aim.tx) : 0;
    aim.tz = alongX ? 0 : Math.sign(aim.tz);
    const turned = wrapPi(self.yaw - detAtan2(aim.tx, aim.tz));
    if (this.stroke[id] === 0) {
      if (Math.abs(turned) < SHUFFLE.crooked || this.shuffled[id]! >= SHUFFLE.seconds) return false;
      this.stroke[id] = 1;
    }
    this.shuffled[id]! += dt;
    if (Math.abs(turned) < SHUFFLE.straight || this.shuffled[id]! >= SHUFFLE.seconds) {
      this.stroke[id] = 0;
      this.shuffled[id] = SHUFFLE.seconds;
      return false;
    }
    const ahead = (self.x - aim.x) * aim.tx + (self.z - aim.z) * aim.tz;
    if (ahead * this.stroke[id]! > SHUFFLE.room) this.stroke[id] = -this.stroke[id]!;
    const way = this.stroke[id]!;
    // Along the space, not along the car: its nose points over the kerb, and whoever stands on the sidewalk is not in its way.
    const yaw = detAtan2(way * aim.tx, way * aim.tz);
    this.exit.stroke(self, cls, way, yaw, SHUFFLE.speed, -Math.sign(turned) * Math.min(3 * Math.abs(turned), Math.abs(along) / SHUFFLE.tightest), out);
    return true;
  }

  /** One step of car `self` rolling back in its space along a street of yaw `yaw`, before it swings out (`PullOut`). */
  rollBack(self: AiCar, yaw: number, cls: ClassStats): DriveInput {
    const out = clearDrive(this.out);
    this.exit.back(self, yaw, cls, out);
    this.pedals.follow(self.id, out);
    return out;
  }

  /** One step of car `self` as it swings out past the one ahead of its space (`PullOut`); null once it is in its lane and its route has it. */
  swingOut(self: AiCar, cls: ClassStats, others: readonly AiCar[], pushes: boolean): DriveInput | null {
    const out = clearDrive(this.out);
    if (self.crashed) this.exit.forget(self.id);
    else this.exit.swing(self, cls, others, pushes, out);
    if (!this.exit.isSwinging(self.id)) return null;
    this.pedals.follow(self.id, out);
    return out;
  }

  /** How far (m) ahead of (x, z) along `yaw` the way is clear of everybody on foot within `side` m of that line, `look` at most. */
  clearOfPeople(x: number, z: number, yaw: number, look: number, side: number): number {
    const { people, walkers } = this;
    return clearAhead(walkers, null, x, z, yaw, clearAhead(people, people?.shown ?? null, x, z, yaw, look, side), side);
  }

  /** How far (m) from (x, z) the point of `route` is that car `id` had come to at its last step. */
  offRoute(id: number, route: TripRoute, x: number, z: number): number {
    pointAtArc(route, this.arc[id]!, this.segment[id]!, this.sample);
    return hypot2(x - this.sample.x, z - this.sample.z);
  }

  /** How far (m) of `route` car `id` has left to drive, as of its last step. */
  remaining(id: number, route: TripRoute): number {
    return route.length - this.arc[id]!;
  }

  /**
   * One step for car `self` on `route` (`seconds` the crowd clock, which the signals read). `urgent`: no signal holds it, only who goes first at a crossing (`CrossingOrder`), and it drives faster. `chaser`: the patrol car after it, and it drives as a racer evades one
   * (`RaceBrain`): gas on, no signal held, the corners taken harder (`arcSpeed`), and the line swung a car width clear of the chaser's when it is close behind.
   */
  think(self: AiCar, route: TripRoute, cls: ClassStats, others: readonly AiCar[], seconds: number, dt: number, urgent: boolean, chaser: AiCar | null = null): DriveInput {
    const out = clearDrive(this.out);
    const id = self.id;
    if (!self.alive) return out;
    const minds = self.crashed && this.onTheRun[id] === 0;
    // Dented while on the run, she is over it by the time she drives like anyone.
    if (!minds) this.shaken[id] = self.crashed ? SHAKEN_SECONDS : 0;
    else if (this.shaken[id]! < SHAKEN_SECONDS) {
      this.shaken[id] = this.shaken[id]! + dt;
      // Hit while it straightened up, it stays as it stands and counts as parked.
      this.stroke[id] = 0;
      out.brake = 1;
      return out;
    }
    if (this.back.isBusy(id)) {
      this.pass.leave(id, seconds);
      this.back.drive(self, others, seconds, out);
      this.pedals.follow(id, out);
      return out;
    }
    if (this.wedge.backing(id, dt, out)) {
      this.pedals.follow(id, out);
      return out;
    }
    projectOnRoute(route, self.x, self.z, this.segment[id]!, this.projection);
    this.segment[id] = this.projection.segment;
    const arc = this.projection.arc;
    this.arc[id] = arc;
    const speed = hypot2(self.vx, self.vz);
    const along = self.vx * detSin(self.yaw) + self.vz * detCos(self.yaw);
    // Halted, it is on no trip meanwhile: the others go round it as round any car that stands (`StandingPass`).
    if (this.halted[id] === 1 || (arc > this.haltAt[id]! - ARRIVED_DISTANCE && speed < ARRIVED_SPEED && !this.pass.passes(id))) {
      this.halted[id] = 1;
      out.brake = 1;
      this.pedals.follow(id, out);
      return out;
    }
    // From here on it may count as arrived: one still turned begins to straighten up while it rolls in.
    if (chaser === null && (this.stroke[id] !== 0 || route.length - arc < ARRIVED_DISTANCE) && this.straighten(self, route, cls, along, dt, out)) {
      this.pedals.follow(id, out);
      return out;
    }
    const passLane = this.pass.offsetAt(id, arc);
    const reach = passLane === 0 && route.length - arc > PARK_LOOK ? clamp(4 + 0.5 * speed, PURSUIT_SHORT, PURSUIT_LONG) : PASS_PURSUIT;
    this.aimSegment[id] = pointAtArc(route, arc + reach, this.aimSegment[id]!, this.aim);
    // Past the route's end the aim goes on straight, along the space: aimed at the end itself, every car drove at it slantwise and stood 26 degrees off its space.
    const past = Math.max(0, arc + reach - route.length);
    this.aim.x += this.aim.tx * past;
    this.aim.z += this.aim.tz * past;
    const swing = chaser === null ? 0 : this.swerveShift(self, chaser);
    const alpha = wrapPi(detAtan2(this.aim.x + this.aim.tz * passLane + detCos(self.yaw) * swing - self.x, this.aim.z - this.aim.tx * passLane - detSin(self.yaw) * swing - self.z) - self.yaw);
    const surface = roadNow(SURFACES[SURFACE.asphalt]);
    this.ease = easeNow();
    const turnMax = turnRate(cls, speed, surface);
    out.steer = clamp((2 * Math.max(speed, 3) * detSin(alpha)) / reach / Math.max(0.2, turnMax), -1, 1);
    easeWheel(cls, speed, surface, out);
    this.exit.keepOff(self, cls, others, out);
    let target = chaser !== null ? Math.min(FLEE_SPEED, cls.topSpeed) : urgent ? URGENT_SPEED : CRUISE_SPEED;
    const hurry = chaser !== null || urgent;
    target *= 1 - (hurry ? ICE_PACE.hurried : ICE_PACE.careful + (ICE_PACE.hothead - ICE_PACE.careful) * this.back.temper[id]!) * (1 - activeGround().slick);
    if (minds) target = Math.min(target, DENTED_SPEED);
    if (this.hauls[id]! > 0) target = Math.min(target, this.hauls[id]!);
    target = Math.min(target, this.turnLimit(route, arc, chaser !== null ? FLEE_CORNER_SCALE : this.hauls[id]! > 0 ? HAUL_CORNER_SCALE : urgent && this.ease < 1 ? CALL_TURN_ON_ICE : 1));
    if (chaser !== null) target = Math.min(target, arcSpeed(cls, reach, alpha, surface));
    if (urgent) target = Math.min(target, this.order.cap[id]!);
    else if (chaser === null) target = Math.min(target, this.signalLimit(self, route, arc, along, seconds, dt, others));
    target = Math.min(target, this.leadLimit(self, route, arc, speed, others, urgent || this.stoodAt[id]! >= 0));
    if (chaser === null) {
      target = Math.min(target, this.pass.tend(self, route, arc, this.lead, this.cableAhead, others, seconds, dt, urgent));
      this.back.tend(self, this.lead, this.person, others, seconds, urgent);
      if (!urgent) this.horns.tend(id, speed, this.lead?.id ?? -1, this.person, this.stopLatched[id] !== -1, this.back.temper[id]!, seconds);
    }
    target = Math.min(target, Math.sqrt(2 * STOP_BRAKE * this.ease * Math.max(0, (this.pass.passes(id) ? route.length : Math.min(route.length, this.haltAt[id]!)) - arc)));
    const stop = target < HELD_TARGET;
    if (this.pedals.latch(id, stop ? Infinity : along - target, BRAKE_ON, BRAKE_OFF)) out.brake = stop ? 1 : clamp((along - target + BRAKE_OFF) / BRAKE_SPAN, 0, 1);
    else out.throttle = clamp(target / DRIVE.maxFwd + (target - along) * 0.15, 0, 1);
    this.pedals.shape(id, out, dt);
    // Whoever goes round people brakes for them after this: with her foot still down here she would pass for wedged and shoot backwards. `GetawayDriver.isBoxedIn` sees when she really is.
    if (this.goesRound[id] === 0) this.wedge.watch(id, self.x, self.z, dt, out);
    return out;
  }

  /** The speed (m/s) the caps of the route points ahead allow here: each point's cap, reachable by braking at `STOP_BRAKE` from the distance; `scale` raises the caps and the braking (an evading driver takes turns harder). */
  private turnLimit(route: TripRoute, arc: number, scale: number): number {
    let limit = Infinity;
    for (let point = this.projection.segment + 1; point < route.count && route.arc[point]! - arc <= CAP_WINDOW; point++) {
      const cap = route.cap[point]! * scale * (route.cap[point]! < CRUISE_SPEED ? this.ease : 1);
      limit = Math.min(limit, Math.sqrt(cap * cap + 2 * STOP_BRAKE * scale * this.ease * Math.max(0, route.arc[point]! - arc)));
    }
    return limit;
  }

  /** How far (m) to the left (+) the aim swings off the lane's line to keep `LINE_W` and `CHASER_MARGIN` clear of a chaser close behind and in the car's lane (race-ai's rule); 0 when it is not. */
  private swerveShift(self: AiCar, chaser: AiCar): number {
    const forwardX = detSin(self.yaw);
    const forwardZ = detCos(self.yaw);
    const dx = chaser.x - self.x;
    const dz = chaser.z - self.z;
    const ahead = dx * forwardX + dz * forwardZ;
    const side = dx * forwardZ - dz * forwardX;
    if (ahead > 0 || ahead < -SWERVE_BEHIND || Math.abs(side) > LINE_W) return 0;
    const away = side >= 0 ? -1 : 1;
    const clear = LINE_W + CHASER_MARGIN;
    let to = side + away * clear;
    if (to > SWERVE_LEFT || to < -SWERVE_RIGHT) to = side - away * clear;
    return clamp(to, -SWERVE_RIGHT, SWERVE_LEFT);
  }

  /** How fast (m/s) car `self` may go over the unlit crossing it has stopped at, up to the far crosswalk, for whoever goes first there; Infinity at none. */
  private turnAtUnlit(self: AiCar, route: TripRoute, arc: number, seconds: number, dt: number, others: readonly AiCar[]): number {
    const stood = this.stoodAt[self.id]!;
    if (stood < 0) return Infinity;
    const { boxHalf, stopBar } = this.network;
    const exit = route.boxArc[stood]! + 2 * boxHalf;
    if (stood >= route.signalCount || arc > exit + stopBar - boxHalf) {
      this.stoodAt[self.id] = -1;
      return Infinity;
    }
    if (arc > exit) return FOUR_WAY.pace;
    this.order.ask(self, route, false, others, seconds, dt);
    return Math.min(FOUR_WAY.pace, this.order.cap[self.id]!);
  }

  /** The speed (m/s) the next signal allows: unlimited on green, a stop at the bar on red, on yellow a stop when braking at `STOP_BRAKE_YELLOW` still makes it; one without power, a stop and then its turn. */
  private signalLimit(self: AiCar, route: TripRoute, arc: number, along: number, seconds: number, dt: number, others: readonly AiCar[]): number {
    const id = self.id;
    let signal = this.signal[id]!;
    while (signal < route.signalCount && arc > route.stopArc(signal) + STOP_COMMIT) signal++;
    this.signal[id] = signal;
    const turn = this.turnAtUnlit(self, route, arc, seconds, dt, others);
    if (signal >= route.signalCount) return turn;
    const distance = route.stopArc(signal) - arc;
    const junction = route.signalJunction[signal]!;
    let hold: boolean;
    if (this.unlit[junction] === 1) {
      // Whoever sets off round a standing car has stood behind it.
      if (along < FOUR_WAY.under && (distance < FOUR_WAY.near || this.pass.passes(id))) this.stoodAt[id] = signal;
      hold = this.stoodAt[id] !== signal;
    } else {
      const state = lightState(junction, route.signalPhase[signal]!, seconds);
      if (state === LIGHT.green) this.stopLatched[id] = -1;
      hold = this.stopLatched[id] === signal;
      if (!hold && (state === LIGHT.red || (state === LIGHT.yellow && along * along < 2 * STOP_BRAKE_YELLOW * Math.max(0, distance)))) {
        hold = true;
        this.stopLatched[id] = signal;
      }
    }
    if (!hold && this.boxGivenUp[id] !== signal && distance < CAP_WINDOW && carInBox(this.network, self, junction, others, BOX_BLOCKING_SPEED) !== null) {
      hold = true;
      this.boxWaited[id]! += along < 1 ? dt : 0;
      if (this.boxWaited[id]! > BOX_PATIENCE) {
        this.boxGivenUp[id] = signal;
        this.boxWaited[id] = 0;
      }
    }
    if (!hold) return turn;
    return Math.min(turn, distance <= 0 ? 0 : Math.sqrt(2 * STOP_BRAKE * this.ease * distance));
  }

  /** The speed (m/s) that keeps `FOLLOW_GAP` behind the nearest car on the way ahead (the route, or the lane of the car's pass), or short of a cable that lies across it, sampled every `PATH_SAMPLE_STEP` m out to what a driver at this speed looks; that car, or one the cable is on, into `lead`. `foresees`: also short of whoever will have walked into the way by then. */
  private leadLimit(self: AiCar, route: TripRoute, arc: number, speed: number, others: readonly AiCar[], foresees: boolean): number {
    const id = self.id;
    const look = Math.max(LOOK_MINIMUM, (LOOK_SECONDS * speed) / this.ease);
    const sample = this.sample;
    const passes = this.pass.passes(id);
    this.sampleSegment[id] = this.segment[id]!;
    this.lead = null;
    this.cableAhead = 0;
    this.person = false;
    let candidates = 0;
    for (let ahead = PATH_SAMPLE_STEP; ahead <= look && arc + ahead <= route.length; ahead += PATH_SAMPLE_STEP) {
      this.sampleSegment[id] = pointAtArc(route, arc + ahead, this.sampleSegment[id]!, sample);
      const onStraight = Math.abs(sample.tx * sample.tz) < STRAIGHT;
      let passLane = 0;
      if (passes) {
        passLane = this.pass.offsetAt(id, arc + ahead);
        sample.x += sample.tz * passLane;
        sample.z -= sample.tx * passLane;
      }
      // Every later sample lies within `look` along the route of the first (and a pass's lane beside it), so within that of it: only what stands that near is asked about again.
      if (ahead === PATH_SAMPLE_STEP) candidates = this.gatherAhead(id, sample.x, sample.z, look + Math.abs(passLane) + Math.max(TURNED_REACH, PERSON_REACH), others);
      for (let at = 0; at < candidates; at++) {
        const other = others[this.nearCars[at]!]!;
        const dx = other.x - sample.x;
        const dz = other.z - sample.z;
        if (Math.abs(dx) > TURNED_REACH || Math.abs(dz) > TURNED_REACH) continue;
        const off = hypot2(dx, dz);
        if (off > PATH_REACH && (!onStraight || off > sideReach(other, sample.tx, sample.tz))) continue;
        this.lead = other;
        // One on a cable rolls to and fro, or stops dead when it is taut: followed at its speed and as near as any other, it was run into.
        if (this.cables.holds(other.id)) return Math.sqrt(2 * FOLLOW_BRAKE * this.ease * Math.max(0, ahead - FOLLOW_GAP - CABLE_ROLL));
        const leadSpeed = Math.max(0, other.vx * sample.tx + other.vz * sample.tz);
        return leadSpeed + Math.sqrt(2 * FOLLOW_BRAKE * this.ease * Math.max(0, ahead - FOLLOW_GAP));
      }
      if (this.cables.count > 0 && this.cableAcross(id, sample.x, sample.z, others)) {
        this.cableAhead = ahead;
        return Math.sqrt(2 * FOLLOW_BRAKE * this.ease * Math.max(0, ahead - FOLLOW_GAP));
      }
      if (this.goesRound[id] === 0 && (this.personNearAhead(sample.x, sample.z) || (foresees && this.someoneWalksTo(sample.x, sample.z, ahead / Math.max(FORESEES_AT, speed))))) {
        this.person = true;
        return Math.sqrt(2 * FOLLOW_BRAKE * this.ease * Math.max(0, ahead - PERSON_GAP));
      }
    }
    return Infinity;
  }

  /** Whether a cable lies across the way of car `id` at (x, z); a car it is on, of `others`, into `lead`. */
  private cableAcross(id: number, x: number, z: number, others: readonly AiCar[]): boolean {
    const { cables } = this;
    const cable = cables.lyingNear(x, z, CABLE_REACH, id);
    if (cable < 0) return false;
    for (let index = 0; index < others.length; index++) {
      const other = others[index]!;
      if (other.id !== cables.car[2 * cable] && other.id !== cables.car[2 * cable + 1]) continue;
      this.lead = other;
      return true;
    }
    return false;
  }

  /** The other cars, wrecks among them (`nearCars`), and shown people (`nearPeople`) within `radius` of (x, z), in index order; how many cars. */
  private gatherAhead(id: number, x: number, z: number, radius: number, others: readonly AiCar[]): number {
    let cars = 0;
    for (let index = 0; index < others.length; index++) {
      const other = others[index]!;
      if (other.id === id || other.id === this.load[id]) continue;
      if (Math.abs(other.x - x) <= radius && Math.abs(other.z - z) <= radius) this.nearCars[cars++] = index;
    }
    const people = this.people;
    let near = 0;
    if (people !== null) {
      if (this.nearPeople.length < people.count) this.fitNearPeople(people.count);
      for (let index = 0; index < people.count; index++) {
        if (people.shown[index] === 0) continue;
        if (Math.abs(people.x[index]! - x) <= radius && Math.abs(people.z[index]! - z) <= radius) this.nearPeople[near++] = index;
      }
    }
    this.nearPeopleCount = near;
    return cars;
  }

  /** Room for `count` people in `nearPeople`: the cold path, when a crowd is bigger than any before. */
  private fitNearPeople(count: number): void {
    this.nearPeople = new Int32Array(count);
  }

  /** Whether a shown person, or a body on foot, is within `PERSON_REACH` of (x, z), asking only the people `gatherAhead` found near the look. */
  private personNearAhead(x: number, z: number): boolean {
    const people = this.people;
    if (people !== null) {
      for (let at = 0; at < this.nearPeopleCount; at++) {
        const index = this.nearPeople[at]!;
        const dx = people.x[index]! - x;
        const dz = people.z[index]! - z;
        if (Math.abs(dx) <= PERSON_REACH && Math.abs(dz) <= PERSON_REACH && hypot2(dx, dz) <= PERSON_REACH) return true;
      }
    }
    return this.walkerNear(x, z);
  }

  /** Whether one of the people `gatherAhead` found, or a body on foot, walks across the road now and will be within `PERSON_REACH` of (x, z) in `later` s. */
  private someoneWalksTo(x: number, z: number, later: number): boolean {
    const { people, walkers } = this;
    if (walkers !== null) {
      for (let index = 0; index < walkers.count; index++) {
        const nowX = walkers.x[index]!;
        const nowZ = walkers.z[index]!;
        if (hypot2(nowX + walkers.velocityX[index]! * later - x, nowZ + walkers.velocityZ[index]! * later - z) <= PERSON_REACH && isWithinStreet(this.network, nowX, nowZ, this.network.boxHalf)) return true;
      }
    }
    if (people === null) return false;
    for (let at = 0; at < this.nearPeopleCount; at++) {
      const index = this.nearPeople[at]!;
      const way = people.speed[index]! * later;
      // Nearly everybody is too far off to get there, which costs no sine to see.
      if (Math.abs(people.x[index]! - x) > way + PERSON_REACH || Math.abs(people.z[index]! - z) > way + PERSON_REACH) continue;
      const yaw = people.yaw[index]!;
      if (hypot2(people.x[index]! + way * detSin(yaw) - x, people.z[index]! + way * detCos(yaw) - z) > PERSON_REACH) continue;
      if (isWithinStreet(this.network, people.x[index]!, people.z[index]!, this.network.boxHalf)) return true;
    }
    return false;
  }

  /** Whether a body on foot (a player, standing or lying; a foot cop; a medic) is within `PERSON_REACH` of (x, z). */
  private walkerNear(x: number, z: number): boolean {
    const walkers = this.walkers;
    if (walkers === null) return false;
    for (let index = 0; index < walkers.count; index++) {
      const dx = walkers.x[index]! - x;
      const dz = walkers.z[index]! - z;
      if (Math.abs(dx) <= PERSON_REACH && Math.abs(dz) <= PERSON_REACH && hypot2(dx, dz) <= PERSON_REACH) return true;
    }
    return false;
  }
}
