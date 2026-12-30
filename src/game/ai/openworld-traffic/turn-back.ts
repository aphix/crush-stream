import { detCos, detSin, hypot2 } from "../../kernel/physics-core.js";
import { clamp, wrapPi } from "../../kernel/scalar.ts";
import { MAX_CARS } from "../../scenes/fleet.ts";
import { DRIVE, type DriveInput } from "../../vehicle/car-drive.ts";
import { HEADING_COUNT, HEADING_DX, HEADING_DZ, HEADING_YAW, rightX, rightZ, type RoadNetwork } from "../../world/openworld/openworld-roads.ts";
import { HALF_LONG, HALF_WIDE } from "../contact-guard.ts";
import type { AiCar } from "../derby-ai.ts";
import { easeNow } from "../road-grip.ts";
import type { ShutStreets } from "./shut-streets.ts";
import type { StandingPass } from "./standing-pass.ts";
import type { TrafficCables } from "./traffic-cables.ts";
import { FOLLOW_GAP, FREE_SELF_SECONDS, GIVE_UP, STANDING_SPEED } from "./traffic-constants.ts";
import type { PeopleField, WalkerField } from "./traffic-sight.ts";
import { laneAt } from "./trip-route.ts";

/** What a car that turns back does now: nothing of the kind, backs down its lane to where it can turn, turns in the road, or waits for a new way: it has turned round, or found no room to. */
const PHASE = { none: 0, backing: 1, turning: 2, turned: 3, stuck: 4 } as const;
/** Farther than this (m) from where it came to a stand, a car has moved on and its wait begins again: less than a place in a queue, more than it creeps after a jam that gives a little. */
const MOVED_ON_M = 5;
/** Speed (m/s) in the turn and backing down the lane. */
const TURN_SPEED = 2;
const BACK_SPEED = 3;
/** The wheel's lock turns the car this much (rad) a metre at `TURN_SPEED`: a circle of about 2.5 m. */
const LOCK_PER_M = 0.4;
/** The shares of that lock a driver tries, the most first: the car turns about its middle, so beside a parked car full lock swings its tail into that; rolling straight makes room for the next stretch. */
const LOCKS = [1, 0.5, 0.25, 0] as const;
const NO_WAY = -1;
/** A car in the turn looks this far (m) on, forward or back, before it rolls on. */
const TURN_LOOK = 0.7;
/** One with less room than that both ways, midway between two parked cars say, inches on as far as this (m) at this speed (m/s): then it has the room the other way. */
const INCH_LOOK = 0.2;
const INCH_SPEED = 0.4;
/** A turn that takes more stretches of `TURN_LOOK` than this, there and back, is not begun. */
const TURN_STRETCHES = 48;
/** Room (m) a turning car leaves to other cars, more in a turn it only thinks through (it does not drive it to the inch), to the kerb and to a person. */
const CAR_ROOM = 0.3;
const THOUGHT_ROOM = 0.55;
const KERB_ROOM = 0.15;
const PERSON_ROOM = 1.2;
/** It has turned once it faces within this (rad) of the other way: its new way takes it from there. */
const TURNED = 0.5;
/** It asks again whether it can turn this often (s), and gives a turn it has hardly begun, or backing that gets nowhere, up after this long (s). */
const ASK_SECONDS = 0.5;
const TURN_PATIENCE = 40;
/** Two cars nearer than this (m) do not turn at once. */
const ONE_AT_A_TIME = 12;
/** A car stands right behind another when it is this near (m, centre to centre). */
const CLOSE_BEHIND = FOLLOW_GAP + 3;
/** Room (m) behind its tail a car wants when it backs down its lane. */
const BACK_ROOM = 2;
/** How far (rad) a backing car turns off its lane's direction to get back to its line, and for how much of an error (rad a m). */
const BACK_LEAN = 0.25;
const BACK_LEAN_PER_M = 0.25;
/** It turns only from its own lane, its middle no farther than this (m) off the lane's line. */
const IN_LANE = 0.8;

export type Pose = { x: number; z: number; yaw: number };

/** A driver who gets no further gives up after a time and goes another way: he turns in the road, or, where there is no room for it, backs down his lane to where there is. The last of a queue goes first. State per car id; allocates nothing after construction. */
export class TurnBack {
  private readonly network: RoadNetwork;
  private readonly street: { readonly people: PeopleField | null; readonly walkers: WalkerField | null; readonly cables: TrafficCables };
  private readonly pass: StandingPass;
  private readonly streets: ShutStreets;
  /** Per car: how hot-headed its driver is, 0 to 1. */
  readonly temper = new Float64Array(MAX_CARS).fill(0.5);
  private readonly phase = new Uint8Array(MAX_CARS);
  /** Per car: where it came to a stand and when (crowd s). */
  private readonly stoodX = new Float64Array(MAX_CARS).fill(Infinity);
  private readonly stoodZ = new Float64Array(MAX_CARS);
  private readonly stoodFrom = new Float64Array(MAX_CARS);
  /** Per car, over 0 when its driver has given up, or one in the queue before him has: 1 for himself, one more for every car between. */
  private readonly givenUp = new Uint8Array(MAX_CARS);
  /** Per car: the crowd second a car last stood right behind it, it may next ask for room to turn, and its turn began. */
  private readonly followedAt = new Float64Array(MAX_CARS).fill(-Infinity);
  private readonly askAt = new Float64Array(MAX_CARS);
  private readonly turnsFrom = new Float64Array(MAX_CARS);
  /** Per car: the lane it turns back in, how far (m) along it its tail may back, and the gear it is in as it turns (1 or -1). */
  private readonly lane = new Int16Array(MAX_CARS);
  private readonly backsTo = new Float64Array(MAX_CARS);
  private readonly gear = new Int8Array(MAX_CARS);
  /** Per car, as it turns: which way its nose goes (1 to the left, round to face the other way, -1 to the right, back along the lane) and since when (crowd s) it gets on neither forward nor back. */
  private readonly side = new Int8Array(MAX_CARS).fill(1);
  private readonly wedgedFrom = new Float64Array(MAX_CARS);
  private readonly found = { along: 0, side: 0 };
  /** Where a car would be a little further on (`fits`), and where it is in a turn that is only thought through (`canTurn`). */
  private readonly next: Pose = { x: 0, z: 0, yaw: 0 };
  private readonly thought: Pose = { x: 0, z: 0, yaw: 0 };

  constructor(network: RoadNetwork, street: { readonly people: PeopleField | null; readonly walkers: WalkerField | null; readonly cables: TrafficCables }, pass: StandingPass, streets: ShutStreets) {
    this.network = network;
    this.street = street;
    this.pass = pass;
    this.streets = streets;
  }

  /** Car `id` was put somewhere, or sets off: it stands nowhere and turns nowhere. */
  forget(id: number): void {
    this.newWay(id);
    this.stoodX[id] = Infinity;
  }

  /** Car `id` has a new way from where it is. How long it has stood there goes on counting unless it has turned round: one held before its light gets a new way at every green, and would never have had enough. */
  newWay(id: number): void {
    if (this.phase[id] === PHASE.turned) this.stoodX[id] = Infinity;
    this.phase[id] = PHASE.none;
    this.givenUp[id] = 0;
    this.askAt[id] = 0;
    this.followedAt[id] = -Infinity;
  }

  /** Whether car `id` is turning back: `drive` drives it. */
  isBusy(id: number): boolean {
    return this.phase[id] !== PHASE.none;
  }

  /** Whether car `id` is through with it, turned round or not, and waits for a new way from where it is: its old one may begin before or behind it. */
  wantsWay(id: number): boolean {
    return this.phase[id]! >= PHASE.turned;
  }

  /** One step of car `self` on its way behind `lead` (null: no car holds it; `person`: somebody on foot does): counts how long it has stood, and once its driver has had enough begins the turn when there is room. `urgent`: on a call. */
  tend(self: AiCar, lead: AiCar | null, person: boolean, others: readonly AiCar[], seconds: number, urgent: boolean): void {
    const id = self.id;
    const speed = hypot2(self.vx, self.vz);
    if (hypot2(self.x - this.stoodX[id]!, self.z - this.stoodZ[id]!) > MOVED_ON_M) {
      this.stoodX[id] = self.x;
      this.stoodZ[id] = self.z;
      this.stoodFrom[id] = seconds;
    }
    // One that stands nose to nose with it is not behind it: each took the other for its follower, and neither backed off.
    const isBehind = lead !== null && speed < STANDING_SPEED && hypot2(lead.x - self.x, lead.z - self.z) < CLOSE_BEHIND && Math.abs(wrapPi(lead.yaw - self.yaw)) < Math.PI / 2;
    if (isBehind) this.followedAt[lead.id] = seconds;
    const stood = seconds - this.stoodFrom[id]!;
    const enough = (lead !== null || person) && stood >= this.patience(id, person, urgent) && !this.street.cables.holds(id);
    const before = isBehind ? this.givenUp[lead.id]! : 0;
    this.givenUp[id] = enough ? 1 : before === 0 || before >= MAX_CARS ? 0 : before + 1;
    if (this.givenUp[id] === 0 || speed >= STANDING_SPEED || seconds < this.askAt[id]!) return;
    this.askAt[id] = seconds + ASK_SECONDS;
    this.begin(self, lead, others, seconds, urgent || stood >= GIVE_UP.longest);
  }

  /** How long (s) the driver of car `id` stands before he gives up: a hothead soon, a careful one later, one on a call at once; longer where what holds him may go by itself, longest behind somebody on foot (`person`). */
  private patience(id: number, person: boolean, urgent: boolean): number {
    if (person) return GIVE_UP.person;
    const own = urgent ? GIVE_UP.urgent : GIVE_UP.careful + (GIVE_UP.hothead - GIVE_UP.careful) * this.temper[id]!;
    if (this.pass.isShut(id)) return own;
    return own + (urgent ? GIVE_UP.urgentJam : GIVE_UP.jam);
  }

  /** The turn begins, or the car backs to where it can turn, unless a car stands behind it (`pushes`: it turns all the same if it has the room) or one beside it is turning. The way it leaves gets its sign. */
  private begin(self: AiCar, lead: AiCar | null, others: readonly AiCar[], seconds: number, pushes: boolean): void {
    const { network, found } = this;
    const id = self.id;
    const lane = laneAt(network, self.x, self.z, self.yaw, found);
    if (lane < 0) return;
    const { along } = found;
    const blocker = this.pass.blocker(id, others) ?? lead;
    const heading = lane % HEADING_COUNT;
    const ahead = blocker === null ? 0 : (blocker.x - self.x) * HEADING_DX[heading]! + (blocker.z - self.z) * HEADING_DZ[heading]!;
    if (this.givenUp[id] === 1) this.streets.find(id, lane, along + Math.max(0, ahead), blocker, seconds);
    const isFollowed = seconds - this.followedAt[id]! < ASK_SECONDS;
    if ((isFollowed && !pushes) || this.turnsNear(self, others, seconds)) return;
    // One stuck on its way round somebody backs into its own lane first.
    this.lane[id] = lane;
    const hasRoom = Math.abs(found.side - network.laneOffset) < IN_LANE && this.canTurn(self, heading, others, seconds);
    if (!hasRoom && isFollowed) return;
    this.streets.remember(id, lane, seconds);
    // One that stands in the crossing it came from, its tail over the bar, may back over it; any other stops short of the bar.
    this.backsTo[id] = along - HALF_LONG < network.stopBar ? -network.boxHalf : network.stopBar;
    this.beginTurn(id, 1, seconds);
    if (!hasRoom) this.phase[id] = PHASE.backing;
  }

  /** Car `id` turns in the road from now on, its nose to the left (`side` 1) or to the right (-1). */
  private beginTurn(id: number, side: number, seconds: number): void {
    this.gear[id] = 1;
    this.side[id] = side;
    this.turnsFrom[id] = seconds;
    this.wedgedFrom[id] = seconds;
    this.phase[id] = PHASE.turning;
  }

  /** Car `self` stands across a street, where no route begins: it turns until it faces along it, whichever way is nearer. False when it is in no street. */
  straighten(self: AiCar, seconds: number): boolean {
    const { network, found } = this;
    let nearest = -1;
    let nearestTurn = Infinity;
    for (let heading = 0; heading < HEADING_COUNT; heading++) {
      const turn = wrapPi(HEADING_YAW[heading]! - self.yaw);
      if (Math.abs(turn) >= Math.abs(nearestTurn) || laneAt(network, self.x, self.z, HEADING_YAW[heading]!, found) < 0) continue;
      nearest = heading;
      nearestTurn = turn;
    }
    if (nearest < 0) return false;
    // Its nose goes left into the lane that comes the other way to the one it turns out of, or right into its own.
    const out = nearestTurn > 0 ? (nearest + 2) % HEADING_COUNT : nearest;
    this.lane[self.id] = laneAt(network, self.x, self.z, HEADING_YAW[out]!, found);
    if (this.lane[self.id]! < 0) return false;
    this.beginTurn(self.id, nearestTurn > 0 ? 1 : -1, seconds);
    return true;
  }

  /** Whether another car near by is turning back; one that crashed as it turned is only a car that stands there. */
  private turnsNear(self: AiCar, others: readonly AiCar[], seconds: number): boolean {
    for (let index = 0; index < others.length; index++) {
      const other = others[index]!;
      if (other.id !== self.id && this.isBusy(other.id) && this.pass.isDriven(other.id, seconds) && hypot2(other.x - self.x, other.z - self.z) < ONE_AT_A_TIME) return true;
    }
    return false;
  }

  /** One step of car `self` as it turns back, into `out` (cleared). */
  drive(self: AiCar, others: readonly AiCar[], seconds: number, out: DriveInput): void {
    const id = self.id;
    const heading = this.lane[id]! % HEADING_COUNT;
    if (this.phase[id] === PHASE.backing) this.backDown(self, heading, others, seconds, out);
    else if (this.phase[id] === PHASE.turning) this.turnRound(self, heading, others, seconds, out);
    else out.brake = 1;
  }

  /** Whether the car can turn round where it is: nobody comes while it does, and it gets round between what stands there now, forward and back as `turnRound` goes. */
  private canTurn(self: AiCar, heading: number, others: readonly AiCar[], seconds: number): boolean {
    if (!this.pass.roomToTurn(self, HEADING_DX[heading]!, HEADING_DZ[heading]!, others, seconds)) return false;
    this.side[self.id] = 1;
    const { thought, next } = this;
    thought.x = self.x;
    thought.z = self.z;
    thought.yaw = self.yaw;
    let gear = 1;
    let isStuck = false;
    for (let stretch = 0; stretch < TURN_STRETCHES; stretch++) {
      if (this.facesOut(self.id, heading, thought)) return true;
      if (this.lockThatFits(self.id, thought, heading, gear, others, THOUGHT_ROOM) === NO_WAY) {
        if (isStuck) return false;
        isStuck = true;
        gear = -gear;
        continue;
      }
      isStuck = false;
      thought.x = next.x;
      thought.z = next.z;
      thought.yaw = next.yaw;
    }
    return false;
  }

  /** Whether car `id` at `pose` faces a way out: back down the street of heading `heading` or, in the crossing it came from where no street goes on there, into the one on its left. */
  private facesOut(id: number, heading: number, pose: Pose): boolean {
    if (faces((heading + 2) % HEADING_COUNT, pose.yaw)) return true;
    const { network } = this;
    const crossing = this.lane[id]! - heading;
    const left = (heading + HEADING_COUNT - 1) % HEADING_COUNT;
    if (!faces(left, pose.yaw) || network.neighbour[crossing + ((heading + 2) % HEADING_COUNT)]! >= 0 || network.neighbour[crossing + left]! < 0) return false;
    const junction = crossing / HEADING_COUNT;
    return (pose.x - network.junctionX[junction]!) * HEADING_DX[heading]! + (pose.z - network.junctionZ[junction]!) * HEADING_DZ[heading]! < network.boxHalf;
  }

  /** To its side, forward until something is in the way, then back, and on: the wheel turns the nose the same way whichever way the car rolls. One that gets on neither way for a while tries the other side: left so, across the road, it would shut the street itself. */
  private turnRound(self: AiCar, heading: number, others: readonly AiCar[], seconds: number, out: DriveInput): void {
    const id = self.id;
    out.brake = 1;
    if (this.facesOut(id, heading, self) || (this.side[id] === -1 && faces(heading, self.yaw))) {
      this.phase[id] = PHASE.turned;
      return;
    }
    if (seconds - this.turnsFrom[id]! > TURN_PATIENCE && Math.abs(wrapPi(HEADING_YAW[heading]! - self.yaw)) < TURNED) {
      this.phase[id] = PHASE.stuck;
      return;
    }
    const gear = this.gear[id]!;
    const lock = this.lockThatFits(id, self, heading, gear, others, CAR_ROOM);
    if (lock === NO_WAY) {
      if (hypot2(self.vx, self.vz) >= STANDING_SPEED) return;
      if (this.lockThatFits(id, self, heading, -gear, others, CAR_ROOM) !== NO_WAY) this.gear[id] = -gear;
      else if (seconds - this.wedgedFrom[id]! > FREE_SELF_SECONDS && !faces(heading, self.yaw)) {
        this.side[id] = -this.side[id]!;
        this.wedgedFrom[id] = seconds;
      } else this.inch(self, heading, others, out);
      return;
    }
    this.wedgedFrom[id] = seconds;
    out.steer = this.side[id]! * lock;
    this.roll(self, gear, TURN_SPEED, out);
  }

  /** The last of the room there is in the gear it is in, else it changes gear. */
  private inch(self: AiCar, heading: number, others: readonly AiCar[], out: DriveInput): void {
    const gear = this.gear[self.id]!;
    const lock = this.lockThatFits(self.id, self, heading, gear, others, CAR_ROOM, INCH_LOOK);
    if (lock === NO_WAY) {
      this.gear[self.id] = -gear;
      return;
    }
    out.steer = this.side[self.id]! * lock;
    this.roll(self, gear, INCH_SPEED, out);
  }

  /** The most of the lock to its side with which car `id` at `from` gets `look` m on in gear `gear` with `room` m to every other; `NO_WAY` when it cannot. Where that takes it into `next`. */
  private lockThatFits(id: number, from: Pose, heading: number, gear: number, others: readonly AiCar[], room: number, look = TURN_LOOK): number {
    for (let at = 0; at < LOCKS.length; at++) if (this.fits(id, from, heading, gear, this.side[id]! * LOCKS[at]!, others, room, look)) return LOCKS[at]!;
    return NO_WAY;
  }

  /** Back down the lane, straight along its line, until there is room to turn; a car behind, a person or the junction it came from stops it. */
  private backDown(self: AiCar, heading: number, others: readonly AiCar[], seconds: number, out: DriveInput): void {
    const id = self.id;
    const { network } = this;
    const junction = Math.floor(this.lane[id]! / HEADING_COUNT);
    const dx = self.x - network.junctionX[junction]!;
    const dz = self.z - network.junctionZ[junction]!;
    const right = dx * rightX(heading) + dz * rightZ(heading) - network.laneOffset;
    out.brake = 1;
    if (this.askAt[id]! <= seconds && Math.abs(right) < IN_LANE) {
      this.askAt[id] = seconds + ASK_SECONDS;
      if (this.canTurn(self, heading, others, seconds)) {
        this.beginTurn(id, 1, seconds);
        return;
      }
    }
    if (seconds - this.turnsFrom[id]! > TURN_PATIENCE) {
      this.phase[id] = PHASE.stuck;
      return;
    }
    const along = dx * HEADING_DX[heading]! + dz * HEADING_DZ[heading]!;
    if (along - HALF_LONG < this.backsTo[id]! || !this.pass.clearBehind(self, HEADING_DX[heading]!, HEADING_DZ[heading]!, HALF_LONG + BACK_ROOM, others)) return;
    // Rolling back, a nose turned to the right takes the car to the left.
    const lean = clamp(-right * BACK_LEAN_PER_M, -BACK_LEAN, BACK_LEAN);
    const steer = clamp(2 * wrapPi(HEADING_YAW[heading]! + lean - self.yaw), -1, 1);
    if (this.fits(id, self, heading, -1, steer, others, CAR_ROOM)) out.steer = steer;
    else if (!this.fits(id, self, heading, -1, 0, others, CAR_ROOM)) return;
    this.roll(self, -1, BACK_SPEED, out);
  }

  /** The gas that rolls the car forward (`gear` 1) or back (-1) at `dryPace` m/s, on ice as much slower as the wheel's lock (`LOCK_PER_M`) then takes to turn it as sharply. */
  private roll(self: AiCar, gear: number, dryPace: number, out: DriveInput): void {
    const target = dryPace * easeNow();
    const along = gear * (self.vx * detSin(self.yaw) + self.vz * detCos(self.yaw));
    out.brake = 0;
    out.throttle = gear * clamp(target / (gear > 0 ? DRIVE.maxFwd : DRIVE.maxRev) + (target - along) * 0.15, 0, 1);
  }

  /** Whether car `id` at `from`, `look` m further on in gear `gear` with the wheel at `steer`, is still on the road, `room` m clear of every car (or on its way clear of one) and of everybody on foot. Where that is into `next`. */
  private fits(id: number, from: Pose, heading: number, gear: number, steer: number, others: readonly AiCar[], room: number, look = TURN_LOOK): boolean {
    const { network, next } = this;
    const bend = LOCK_PER_M * steer * look;
    next.yaw = from.yaw + bend;
    next.x = from.x + gear * look * detSin(from.yaw + bend / 2);
    next.z = from.z + gear * look * detCos(from.yaw + bend / 2);
    const junction = Math.floor(this.lane[id]! / HEADING_COUNT);
    const right = (next.x - network.junctionX[junction]!) * rightX(heading) + (next.z - network.junctionZ[junction]!) * rightZ(heading);
    const noseAcross = Math.abs(detSin(next.yaw) * rightX(heading) + detCos(next.yaw) * rightZ(heading));
    const sideAcross = Math.sqrt(Math.max(0, 1 - noseAcross * noseAcross));
    const reach = Math.abs(right) + HALF_LONG * noseAcross + HALF_WIDE * sideAcross;
    if (reach > network.boxHalf - KERB_ROOM && Math.abs(right) >= Math.abs((from.x - network.junctionX[junction]!) * rightX(heading) + (from.z - network.junctionZ[junction]!) * rightZ(heading))) return false;
    // Where no street goes on behind the crossing it came from, the road ends with that.
    const back = HALF_LONG * sideAcross + HALF_WIDE * noseAcross - (next.x - network.junctionX[junction]!) * HEADING_DX[heading]! - (next.z - network.junctionZ[junction]!) * HEADING_DZ[heading]!;
    const goesBack = (next.x - from.x) * HEADING_DX[heading]! + (next.z - from.z) * HEADING_DZ[heading]! <= 0;
    if (goesBack && back > network.boxHalf - KERB_ROOM && network.neighbour[junction * HEADING_COUNT + ((heading + 2) % HEADING_COUNT)]! < 0) return false;
    for (let index = 0; index < others.length; index++) {
      const other = others[index]!;
      if (other.id === id || hypot2(other.x - next.x, other.z - next.z) > 2 * HALF_LONG + 2) continue;
      const gap = bodyGap(next, other);
      if (gap < room && gap < bodyGap(from, other)) return false;
    }
    return !this.someoneNear(next);
  }

  private someoneNear(car: Pose): boolean {
    const { people, walkers } = this.street;
    if (people !== null) for (let index = 0; index < people.count; index++) if (people.shown[index] === 1 && pointGap(car, people.x[index]!, people.z[index]!) < PERSON_ROOM) return true;
    if (walkers !== null) for (let index = 0; index < walkers.count; index++) if (pointGap(car, walkers.x[index]!, walkers.z[index]!) < PERSON_ROOM) return true;
    return false;
  }
}

/** Whether a car at `yaw` faces along streets of heading `heading`. */
function faces(heading: number, yaw: number): boolean {
  return Math.abs(wrapPi(HEADING_YAW[heading]! - yaw)) < TURNED;
}

/** How far (m) the point (x, z) is outside the body of `car`; 0 and under in it. */
function pointGap(car: Pose, x: number, z: number): number {
  const sin = detSin(car.yaw);
  const cos = detCos(car.yaw);
  const dx = x - car.x;
  const dz = z - car.z;
  return Math.max(Math.abs(dx * sin + dz * cos) - HALF_LONG, Math.abs(dx * cos - dz * sin) - HALF_WIDE);
}

/** How far (m) the corners of each of two cars are outside the other's body; under 0 where one is in it. */
export function bodyGap(a: Pose, b: Pose): number {
  return Math.min(cornersFrom(a, b), cornersFrom(b, a));
}

function cornersFrom(a: Pose, b: Pose): number {
  const sin = detSin(a.yaw);
  const cos = detCos(a.yaw);
  let least = Infinity;
  for (let corner = 0; corner < 4; corner++) {
    const long = corner < 2 ? HALF_LONG : -HALF_LONG;
    const wide = (corner & 1) === 0 ? HALF_WIDE : -HALF_WIDE;
    least = Math.min(least, pointGap(b, a.x + long * sin + wide * cos, a.z + long * cos - wide * sin));
  }
  return least;
}
