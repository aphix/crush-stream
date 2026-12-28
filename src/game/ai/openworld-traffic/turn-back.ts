import { detCos, detSin, hypot2 } from "../../kernel/physics-core.js";
import { clamp, wrapPi } from "../../kernel/scalar.ts";
import { MAX_CARS } from "../../scenes/fleet.ts";
import { DRIVE, type DriveInput } from "../../vehicle/car-drive.ts";
import { HEADING_COUNT, HEADING_DX, HEADING_DZ, HEADING_YAW, rightX, rightZ, type RoadNetwork } from "../../world/openworld/openworld-roads.ts";
import { HALF_LONG, HALF_WIDE } from "../contact-guard.ts";
import type { AiCar } from "../derby-ai.ts";
import type { ShutStreets } from "./shut-streets.ts";
import type { StandingPass } from "./standing-pass.ts";
import type { TrafficCables } from "./traffic-cables.ts";
import { FOLLOW_GAP, GIVE_UP, STANDING_SPEED } from "./traffic-constants.ts";
import type { PeopleField, WalkerField } from "./traffic-sight.ts";
import { laneAt } from "./trip-route.ts";

/** What a car that turns back does now: nothing of the kind, backs down its lane to where it can turn, turns in the road, or has turned and waits for a new way. */
const PHASE = { none: 0, backing: 1, turning: 2, turned: 3 } as const;
/** Farther than this (m) from where it came to a stand, a car has moved on: its wait begins again. */
const MOVED_ON_M = 3;
/** Speed (m/s) in the turn and backing down the lane. */
const TURN_SPEED = 2;
const BACK_SPEED = 3;
/** The wheel's lock turns the car this much (rad) a metre at `TURN_SPEED`: a circle of about 2.5 m. */
const LOCK_PER_M = 0.4;
/** A car in the turn looks this far (m) on, forward or back, before it rolls on. */
const TURN_LOOK = 0.9;
/** Room (m) a turning car leaves to other cars, to the kerb and to a person. */
const CAR_ROOM = 0.35;
const KERB_ROOM = 0.15;
const PERSON_ROOM = 1.2;
/** It has turned once it faces within this (rad) of the other way: its new way takes it from there. */
const TURNED = 0.5;
/** It asks again whether it can turn this often (s), and gives a turn that gets nowhere up after this long (s). */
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

/** A driver who gets no further gives up after a time and goes another way: he turns in the road, or, where a car stands beside him, backs down his lane to where he can. The last of a queue goes first. State per car id; allocates nothing after construction. */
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
  /** Per car: the lane it turns back in, and the gear it is in as it turns (1 or -1). */
  private readonly lane = new Int16Array(MAX_CARS);
  private readonly gear = new Int8Array(MAX_CARS);
  private readonly found = { along: 0, side: 0 };
  /** Where a car would be a little further on in its turn (`fits`). */
  private readonly next = { x: 0, z: 0, yaw: 0 };

  constructor(network: RoadNetwork, street: { readonly people: PeopleField | null; readonly walkers: WalkerField | null; readonly cables: TrafficCables }, pass: StandingPass, streets: ShutStreets) {
    this.network = network;
    this.street = street;
    this.pass = pass;
    this.streets = streets;
  }

  /** Car `id` has a new way or none: it stands nowhere and turns nowhere. */
  forget(id: number): void {
    this.phase[id] = PHASE.none;
    this.stoodX[id] = Infinity;
    this.givenUp[id] = 0;
    this.askAt[id] = 0;
    this.followedAt[id] = -Infinity;
  }

  /** Whether car `id` is turning back: `drive` drives it. */
  isBusy(id: number): boolean {
    return this.phase[id] !== PHASE.none;
  }

  /** Whether car `id` has turned round and waits for a new way. */
  hasTurned(id: number): boolean {
    return this.phase[id] === PHASE.turned;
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
    const hasRoom = Math.abs(found.side - network.laneOffset) < IN_LANE && this.pass.roomToTurn(self, HEADING_DX[heading]!, HEADING_DZ[heading]!, others, seconds);
    if (!hasRoom && isFollowed) return;
    this.streets.remember(id, lane, seconds);
    this.lane[id] = lane;
    this.gear[id] = 1;
    this.turnsFrom[id] = seconds;
    this.phase[id] = hasRoom ? PHASE.turning : PHASE.backing;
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

  /** Full lock to the left, forward until something is in the way, then back, and on: the wheel turns the nose the same way whichever way the car rolls. */
  private turnRound(self: AiCar, heading: number, others: readonly AiCar[], seconds: number, out: DriveInput): void {
    const id = self.id;
    out.brake = 1;
    if (Math.abs(wrapPi(HEADING_YAW[(heading + 2) % HEADING_COUNT]! - self.yaw)) < TURNED) {
      this.phase[id] = PHASE.turned;
      return;
    }
    if (seconds - this.turnsFrom[id]! > TURN_PATIENCE) {
      this.forget(id);
      return;
    }
    const gear = this.gear[id]!;
    if (!this.fits(self, heading, gear, others)) {
      if (hypot2(self.vx, self.vz) < STANDING_SPEED && this.fits(self, heading, -gear, others)) this.gear[id] = -gear;
      return;
    }
    out.steer = 1;
    this.roll(self, gear, TURN_SPEED, out);
  }

  /** Back down the lane, straight along its line, until there is room to turn; a car behind, a person or the junction it came from stops it. */
  private backDown(self: AiCar, heading: number, others: readonly AiCar[], seconds: number, out: DriveInput): void {
    const id = self.id;
    const { network, pass } = this;
    const junction = Math.floor(this.lane[id]! / HEADING_COUNT);
    const dx = self.x - network.junctionX[junction]!;
    const dz = self.z - network.junctionZ[junction]!;
    const right = dx * rightX(heading) + dz * rightZ(heading) - network.laneOffset;
    out.brake = 1;
    if (this.askAt[id]! <= seconds && Math.abs(right) < IN_LANE) {
      this.askAt[id] = seconds + ASK_SECONDS;
      if (pass.roomToTurn(self, HEADING_DX[heading]!, HEADING_DZ[heading]!, others, seconds)) {
        this.phase[id] = PHASE.turning;
        this.turnsFrom[id] = seconds;
        return;
      }
    }
    if (seconds - this.turnsFrom[id]! > TURN_PATIENCE) {
      this.forget(id);
      return;
    }
    const along = dx * HEADING_DX[heading]! + dz * HEADING_DZ[heading]!;
    if (along - HALF_LONG < network.stopBar || !pass.clearBehind(self, HEADING_DX[heading]!, HEADING_DZ[heading]!, HALF_LONG + BACK_ROOM, others)) return;
    // Rolling back, a nose turned to the right takes the car to the left.
    const lean = clamp(-right * BACK_LEAN_PER_M, -BACK_LEAN, BACK_LEAN);
    out.steer = clamp(2 * wrapPi(HEADING_YAW[heading]! + lean - self.yaw), -1, 1);
    this.roll(self, -1, BACK_SPEED, out);
  }

  /** The gas that rolls the car forward (`gear` 1) or back (-1) at `target` m/s. */
  private roll(self: AiCar, gear: number, target: number, out: DriveInput): void {
    const along = gear * (self.vx * detSin(self.yaw) + self.vz * detCos(self.yaw));
    out.brake = 0;
    out.throttle = gear * clamp(target / (gear > 0 ? DRIVE.maxFwd : DRIVE.maxRev) + (target - along) * 0.15, 0, 1);
  }

  /** Whether the car, `TURN_LOOK` m further on in its turn in gear `gear`, is still on the road, clear of every car (or on its way clear of one) and of everybody on foot. */
  private fits(self: AiCar, heading: number, gear: number, others: readonly AiCar[]): boolean {
    const { network, next } = this;
    const bend = LOCK_PER_M * TURN_LOOK;
    next.yaw = self.yaw + bend;
    next.x = self.x + gear * TURN_LOOK * detSin(self.yaw + bend / 2);
    next.z = self.z + gear * TURN_LOOK * detCos(self.yaw + bend / 2);
    const junction = Math.floor(this.lane[self.id]! / HEADING_COUNT);
    const right = (next.x - network.junctionX[junction]!) * rightX(heading) + (next.z - network.junctionZ[junction]!) * rightZ(heading);
    const noseAcross = Math.abs(detSin(next.yaw) * rightX(heading) + detCos(next.yaw) * rightZ(heading));
    const sideAcross = Math.sqrt(Math.max(0, 1 - noseAcross * noseAcross));
    const reach = Math.abs(right) + HALF_LONG * noseAcross + HALF_WIDE * sideAcross;
    if (reach > network.boxHalf - KERB_ROOM && Math.abs(right) >= Math.abs((self.x - network.junctionX[junction]!) * rightX(heading) + (self.z - network.junctionZ[junction]!) * rightZ(heading))) return false;
    for (let index = 0; index < others.length; index++) {
      const other = others[index]!;
      if (other.id === self.id || hypot2(other.x - next.x, other.z - next.z) > 2 * HALF_LONG + 2) continue;
      const gap = bodyGap(next, other);
      if (gap < CAR_ROOM && gap < bodyGap(self, other)) return false;
    }
    return !this.someoneNear(next);
  }

  private someoneNear(car: { x: number; z: number; yaw: number }): boolean {
    const { people, walkers } = this.street;
    if (people !== null) for (let index = 0; index < people.count; index++) if (people.shown[index] === 1 && pointGap(car, people.x[index]!, people.z[index]!) < PERSON_ROOM) return true;
    if (walkers !== null) for (let index = 0; index < walkers.count; index++) if (pointGap(car, walkers.x[index]!, walkers.z[index]!) < PERSON_ROOM) return true;
    return false;
  }
}

/** How far (m) the point (x, z) is outside the body of `car`; 0 and under in it. */
function pointGap(car: { x: number; z: number; yaw: number }, x: number, z: number): number {
  const sin = detSin(car.yaw);
  const cos = detCos(car.yaw);
  const dx = x - car.x;
  const dz = z - car.z;
  return Math.max(Math.abs(dx * sin + dz * cos) - HALF_LONG, Math.abs(dx * cos - dz * sin) - HALF_WIDE);
}

/** How far (m) the corners of each of two cars are outside the other's body; under 0 where one is in it. */
function bodyGap(a: { x: number; z: number; yaw: number }, b: { x: number; z: number; yaw: number }): number {
  return Math.min(cornersFrom(a, b), cornersFrom(b, a));
}

function cornersFrom(a: { x: number; z: number; yaw: number }, b: { x: number; z: number; yaw: number }): number {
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
