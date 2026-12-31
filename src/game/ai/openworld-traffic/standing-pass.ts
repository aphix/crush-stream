import { detCos, detSin, hypot2 } from "../../kernel/physics-core.js";
import { hash01 } from "../../kernel/scalar.ts";
import { MAX_CARS } from "../../scenes/fleet.ts";
import type { RoadNetwork } from "../../world/openworld/openworld-roads.ts";
import { reachAcross } from "../contact-guard.ts";
import type { AiCar } from "../derby-ai.ts";
import { LINE_W } from "../race-ai.ts";
import { easeNow } from "../road-grip.ts";
import { PASS_CLEAR, PASS_TAIL, WreckPass } from "../wreck-pass.ts";
import type { TrafficCables } from "./traffic-cables.ts";
import { BOX_MARGIN, CABLE_REACH, CRUISE_SPEED, FOLLOW_GAP, NOSE_OVERHANG, PARK_SWING, PASS_GREEN_STOOD, PASS_RETRY, PASS_SPEED, PASS_START_SECONDS, PASS_WAIT, PATH_REACH, PATH_SAMPLE_STEP, PERSON_GAP, STANDING_SPEED, STOP_COMMIT, TRAFFIC_SEED } from "./traffic-constants.ts";
import { greenSeconds, LIGHT, lightState } from "./traffic-lights.ts";
import type { PeopleField, WalkerField } from "./traffic-sight.ts";
import { pointAtArc, type TripRoute } from "./trip-route.ts";

/** A car the traffic has not driven for this long (s) is not on a trip: it stands for its own reasons. */
const DRIVEN_SECONDS = 1;
/** Room (m) a pass keeps from a car beyond `sideReach`, at which it is no longer in the way. */
const PASS_ROOM = 0.3;
/** Past a standing car by this much (m, centre to centre) a car may turn in ahead of it: a car's length and a metre. */
const CLEAR_AHEAD = 5.5;
/** A route point this far (m) off the line of the lane is past a turn or a swing into a space. */
const OFF_LINE = 1;
/** Reach (m) a turned car's nose or tail must add to count (`sideReach`): one parked a few degrees off (`KERB_JITTER_YAW`) is in line. */
const TURNED_LEAST = 0.1;
/** Past the last of a cable (m) a car's centre is where its tail is clear of it, and the cable is noted across the road every so far (m), nearer than a car is wide. */
const CABLE_TAIL = PASS_TAIL - NOSE_OVERHANG;
const CABLE_STEP = 1.5;
/** A driver lets a car on a call that is this near (m) behind him, and gets on, go round first. */
const CALL_BEHIND = 40;
/** Room (m) before and behind a car that turns in the road, and how long (s) that takes. */
const TURN_ROOM = 6;
const TURN_SECONDS = 7;

/** How far (m) sideways of a line going (tx, tz) car `other` is in the way of a car on it: `PATH_REACH` for one in line with it, more the further it is turned across (its nose or tail reaches out). */
export function sideReach(other: AiCar, tx: number, tz: number): number {
  const noseX = detSin(other.yaw);
  const noseZ = detCos(other.yaw);
  return PATH_REACH + Math.max(0, reachAcross(Math.abs(noseX * tz - noseZ * tx), Math.abs(noseX * tx + noseZ * tz)) - LINE_W - TURNED_LEAST);
}

/** A car other than `self`, slower than `slowerThan` m/s, in junction `junction`'s box; null when there is none. */
export function carInBox(network: RoadNetwork, self: AiCar, junction: number, others: readonly AiCar[], slowerThan: number): AiCar | null {
  const half = network.boxHalf + BOX_MARGIN;
  const centreX = network.junctionX[junction]!;
  const centreZ = network.junctionZ[junction]!;
  for (let index = 0; index < others.length; index++) {
    const other = others[index]!;
    if (other.id === self.id) continue;
    if (Math.abs(other.x - centreX) < half && Math.abs(other.z - centreZ) < half && hypot2(other.vx, other.vz) < slowerThan) return other;
  }
  return null;
}

/**
 * How a traffic car gets round one that stands in its lane for good: held up for a few seconds, it takes the lane `WreckPass` finds past it (the racers' pass round stopped cars) through the
 * oncoming lane and back, when that is free for as long as the pass takes, nobody is on the road there and its own light lets it. State per car id; allocates nothing after construction.
 */
export class StandingPass {
  private readonly network: RoadNetwork;
  /** Who is on the streets, as the driver that owns this knows them. */
  private readonly street: { readonly people: PeopleField | null; readonly walkers: WalkerField | null; readonly cables: TrafficCables; readonly unlit: Uint8Array };
  private readonly lanes = new WreckPass();
  /** The lane's line where the car asking is (its point and direction), and the point `place` was last asked about: metres along it and to its left. */
  private readonly line = { x: 0, z: 0, tx: 0, tz: 0 };
  private along = 0;
  private left = 0;
  private readonly sample = { x: 0, z: 0, tx: 0, tz: 0 };
  /** Per car on a trip: its route, how far along it is (m) and the crowd second it was last driven. */
  private readonly routes = new Array<TripRoute | null>(MAX_CARS).fill(null);
  private readonly arc = new Float64Array(MAX_CARS);
  private readonly drivenAt = new Float64Array(MAX_CARS).fill(-Infinity);
  /** Per car on a trip, 1 when no signal holds it. */
  private readonly runsReds = new Uint8Array(MAX_CARS);
  /** Per car: how long (s) it waits behind such a car before it looks for a way round, on no urgent trip. */
  private readonly patience = Float64Array.from({ length: MAX_CARS }, (_, id) => PASS_WAIT.least + hash01(id, TRAFFIC_SEED) * (PASS_WAIT.most - PASS_WAIT.least));
  /** Per car: the seconds a car that stands for good has held it up. */
  private readonly heldFor = new Float64Array(MAX_CARS);
  /** Per car: where on its route (arc, m) the car it passes stands, where the pass ends (0: it passes none) and the pass's lane (m left of the route). */
  private readonly passBy = new Float64Array(MAX_CARS);
  private readonly passTo = new Float64Array(MAX_CARS);
  private readonly lane = new Float64Array(MAX_CARS);
  /** Per car, 1 when it could go round but for its route turning at the junction. */
  private readonly turnHeld = new Uint8Array(MAX_CARS);
  /** Per car, 1 when the way round it last looked for is only shut for now: by a light, a queue, a car or a person on it. */
  private readonly waits = new Uint8Array(MAX_CARS);
  /** Per car, over 0 when no way leads round what holds it and none will by waiting: 1 for the car that looked, one more for every car queued between; and the id of the car that shuts the way (-1: none). */
  private readonly shut = new Uint8Array(MAX_CARS);
  private readonly shutBy = new Int16Array(MAX_CARS).fill(-1);
  /** The part of a cable that lies on the lane (`cableOnLane`): from how far to how far (m) along it. */
  private cableFrom = 0;
  private cableTo = 0;

  constructor(network: RoadNetwork, street: { readonly people: PeopleField | null; readonly walkers: WalkerField | null; readonly cables: TrafficCables; readonly unlit: Uint8Array }) {
    this.network = network;
    this.street = street;
  }

  /** Car `id` has a new route or none: it passes nobody and has waited for nobody. */
  forget(id: number): void {
    this.drivenAt[id] = -Infinity;
    this.heldFor[id] = 0;
    this.passTo[id] = 0;
    this.turnHeld[id] = 0;
    this.waits[id] = 0;
    this.shut[id] = 0;
    this.lanes.forget(id);
  }

  /** Whether car `id` is on its way round a standing car. */
  passes(id: number): boolean {
    return this.passTo[id]! > 0;
  }

  /** How far (m) left of its route car `id` drives at `arc` m along it: the pass's lane until the pass ends, else 0. */
  offsetAt(id: number, arc: number): number {
    return arc < this.passTo[id]! ? this.lane[id]! : 0;
  }

  /** Whether car `id` could go round the car that holds it at a light if its route went straight on there. */
  heldByTurn(id: number): boolean {
    return this.turnHeld[id] === 1;
  }

  /** Whether the traffic drives car `id`: it is on its trip. */
  isDriven(id: number, seconds: number): boolean {
    return id >= 0 && seconds - this.drivenAt[id]! < DRIVEN_SECONDS;
  }

  /** Car `id`, on its trip still, turns back: it passes nobody, waits for nobody and is on no route. */
  leave(id: number, seconds: number): void {
    this.forget(id);
    this.routes[id] = null;
    this.drivenAt[id] = seconds;
  }

  /** Whether no way leads round what holds car `id`, or the queue it stands in, and none will by waiting. */
  isShut(id: number): boolean {
    return this.shut[id]! > 0;
  }

  /** The car that shuts the way of car `id` (`isShut`), of `others`; null when none does. */
  blocker(id: number, others: readonly AiCar[]): AiCar | null {
    if (this.shut[id] === 0) return null;
    for (let index = 0; index < others.length; index++) if (others[index]!.id === this.shutBy[id]) return others[index]!;
    return null;
  }

  /** Whether car `self`, on a street going (tx, tz), has the road to itself for a turn: nobody comes there in the oncoming lane while it turns, and nobody is on foot in the road. */
  roomToTurn(self: AiCar, tx: number, tz: number, others: readonly AiCar[], seconds: number): boolean {
    const { line, network } = this;
    line.x = self.x;
    line.z = self.z;
    line.tx = tx;
    line.tz = tz;
    return !this.personOnRoad(TURN_ROOM) && !this.someoneComes(self, 2 * network.laneOffset, TURN_ROOM - FOLLOW_GAP, TURN_SECONDS, others, seconds);
  }

  /** Whether the lane going (tx, tz) is clear for `room` m behind the middle of car `self`: of the bodies of cars and of everybody on foot. */
  clearBehind(self: AiCar, tx: number, tz: number, room: number, others: readonly AiCar[]): boolean {
    const { line, street } = this;
    line.x = self.x;
    line.z = self.z;
    line.tx = tx;
    line.tz = tz;
    for (let index = 0; index < others.length; index++) {
      const other = others[index]!;
      this.place(other.x, other.z);
      if (other.id !== self.id && this.along <= 0 && this.along > -room - NOSE_OVERHANG && Math.abs(this.left) < sideReach(other, tx, tz)) return false;
    }
    const { people, walkers } = street;
    if (people !== null) for (let index = 0; index < people.count; index++) if (people.shown[index] === 1 && this.isBehind(people.x[index]!, people.z[index]!, room)) return false;
    if (walkers !== null) for (let index = 0; index < walkers.count; index++) if (this.isBehind(walkers.x[index]!, walkers.z[index]!, room)) return false;
    return true;
  }

  private isBehind(x: number, z: number, room: number): boolean {
    this.place(x, z);
    return this.along <= 0 && this.along > -room && Math.abs(this.left) < PATH_REACH;
  }

  /** Puts `line` at car `self`'s place along the lane it is in or swings into: the route's line `PARK_SWING` m on. */
  private findLane(self: AiCar, route: TripRoute, arc: number): void {
    const { line } = this;
    pointAtArc(route, arc + PARK_SWING, 0, line);
    this.place(self.x, self.z);
    line.x += line.tx * this.along;
    line.z += line.tz * this.along;
  }

  /** Where (x, z) lies by the lane's line, into `along` and `left`. */
  private place(x: number, z: number): void {
    const { line } = this;
    const dx = x - line.x;
    const dz = z - line.z;
    this.along = dx * line.tx + dz * line.tz;
    this.left = dx * line.tz - dz * line.tx;
  }

  /** One step of car `self`, `arc` m along `route`, behind `lead` (null: no car holds it; `cableAhead`: how far (m) on a cable of its crosses the lane, 0 when the car itself is in the way): starts, keeps up or ends its pass. The speed (m/s) that allows. */
  tend(self: AiCar, route: TripRoute, arc: number, lead: AiCar | null, cableAhead: number, others: readonly AiCar[], seconds: number, dt: number, urgent: boolean): number {
    const id = self.id;
    this.routes[id] = route;
    this.arc[id] = arc;
    this.drivenAt[id] = seconds;
    this.runsReds[id] = urgent ? 1 : 0;
    if (this.passes(id)) return this.goOn(self, route, arc, others, seconds);
    const stands = hypot2(self.vx, self.vz) < STANDING_SPEED;
    // One on a call goes round a queue as it goes round what holds it; nobody goes round the car he is tied to.
    if (lead === null || !(this.standsForGood(lead, seconds) || (urgent && this.isStill(lead))) || !stands || this.street.cables.ties(id, lead.id)) {
      this.heldFor[id] = 0;
      // One that stands behind a car waiting its turn waits with it: taken for one that comes, it would hold up the queue on the other side.
      this.waits[id] = lead !== null && stands ? this.waits[lead.id]! : 0;
      const before = lead !== null && stands ? this.shut[lead.id]! : 0;
      // None past every car there is: two that stand nose to nose, each behind the other, would keep it alive between them.
      this.shut[id] = before === 0 || before >= MAX_CARS ? 0 : before + 1;
      if (lead !== null) this.shutBy[id] = this.shutBy[lead.id]!;
      return Infinity;
    }
    const wait = urgent ? PASS_WAIT.urgent : this.patience[id]!;
    this.heldFor[id] = this.heldFor[id]! + dt;
    if (this.heldFor[id]! < wait) return Infinity;
    this.heldFor[id] = wait - PASS_RETRY;
    this.findLane(self, route, arc);
    if (!urgent && this.callBehind(self, others, seconds)) {
      this.waits[id] = 1;
      return Infinity;
    }
    this.place(lead.x, lead.z);
    const ahead = cableAhead > 0 ? cableAhead : this.along;
    this.lanes.forget(id);
    if (this.wayRound(self, route, arc, ahead, others, seconds, PASS_START_SECONDS)) this.passBy[id] = arc + ahead;
    else this.shutBy[id] = lead.id;
    this.shut[id] = this.waits[id] === 0 && !this.passes(id) && this.turnHeld[id] === 0 ? 1 : 0;
    return Infinity;
  }

  /** Whether a car on a call comes up behind car `self`, or stands there only since a moment ago: it goes round first. */
  private callBehind(self: AiCar, others: readonly AiCar[], seconds: number): boolean {
    for (let index = 0; index < others.length; index++) {
      const other = others[index]!;
      if (other.id === self.id || this.runsReds[other.id] === 0 || !this.isDriven(other.id, seconds) || this.shut[other.id]! > 0) continue;
      this.place(other.x, other.z);
      if (this.along < 0 && this.along > -CALL_BEHIND && Math.abs(this.left - this.network.laneOffset) < this.network.boxHalf && detSin(other.yaw) * this.line.tx + detCos(other.yaw) * this.line.tz > 0.5) return true;
    }
    return false;
  }

  /** A pass under way: given up while the car is still behind the one it passes and the way closes; back into its lane once that one is astern and nobody is level with it there (one that drives off is let go ahead, one that stands is driven clear of); over when it is back. */
  private goOn(self: AiCar, route: TripRoute, arc: number, others: readonly AiCar[], seconds: number): number {
    const id = self.id;
    this.findLane(self, route, arc);
    const turnsIn = this.passTo[id]!;
    if (arc >= turnsIn + PARK_SWING) {
      this.passTo[id] = 0;
      return Infinity;
    }
    if (arc >= turnsIn) return PASS_SPEED * easeNow();
    if (arc >= turnsIn - PATH_SAMPLE_STEP) {
      const speedBeside = this.speedBeside(self, others);
      if (speedBeside < 0) return PASS_SPEED * easeNow();
      this.passTo[id] = arc + PATH_SAMPLE_STEP;
      return speedBeside < STANDING_SPEED ? PASS_SPEED * easeNow() : 0;
    }
    const ahead = this.passBy[id]! - arc;
    if (ahead > 2 * NOSE_OVERHANG && !this.wayRound(self, route, arc, ahead, others, seconds, 0)) this.passTo[id] = 0;
    return PASS_SPEED * easeNow();
  }

  /** Whether `other` stands and is not a car of traffic's on its trip, which waits for something itself. One on a cable stands for good once that lies, whoever sits in it: until then it is being towed. */
  private standsForGood(other: AiCar, seconds: number): boolean {
    const { cables } = this.street;
    if (cables.holds(other.id)) return cables.holdsForGood(other.id);
    return hypot2(other.vx, other.vz) < STANDING_SPEED && !this.isDriven(other.id, seconds);
  }

  /** Whether `other` is where it is and stays there for now: it stands, or rolls to and fro on a cable that lies. */
  private isStill(other: AiCar): boolean {
    return hypot2(other.vx, other.vz) < STANDING_SPEED || this.street.cables.holdsNow(other.id);
  }

  /** Whether `other` will not go by itself: it stands for good, or waits its own turn to go round a standing car (two that stand in each other's way would wait for ever). */
  private staysPut(other: AiCar, seconds: number): boolean {
    return this.waits[other.id] === 1 || this.standsForGood(other, seconds);
  }

  /** Whether the way round the car standing `ahead` m on is open now, `delay` s of getting under way counted; then its lane and its end are the car's. */
  private wayRound(self: AiCar, route: TripRoute, arc: number, ahead: number, others: readonly AiCar[], seconds: number, delay: number): boolean {
    const id = self.id;
    this.turnHeld[id] = 0;
    this.waits[id] = 1;
    const urgent = this.runsReds[id] === 1;
    const free = this.laneFreeFrom(self, ahead, others, seconds, urgent);
    if (free === 0) return false;
    // Its own space may lie just behind the standing car: it swings into it as soon as it is clear of that one.
    const end = Math.min(free, route.length - PARK_SWING - arc);
    const back = end + PARK_SWING;
    const time = back / (PASS_SPEED * easeNow()) + delay;
    if (!this.junctionsAllow(self, route, arc, back, time, others, seconds)) return false;
    if (end < free - PASS_TAIL + CLEAR_AHEAD || this.offLine(route, arc + end)) {
      this.waits[id] = 0;
      return false;
    }
    const lane = this.laneRound(self, back, others, seconds, false);
    if (this.lanes.blockaded) {
      // A queue at a light drives off: only what stays put shuts the way for good.
      this.laneRound(self, back, others, seconds, true);
      if (this.lanes.blockaded) this.waits[id] = 0;
      return false;
    }
    if (this.personOnRoad(back) || this.someoneComes(self, lane, back, time, others, seconds)) return false;
    this.waits[id] = 0;
    this.lane[id] = lane;
    this.passTo[id] = arc + end;
    return true;
  }

  /** How far (m) on the car's own lane is free behind the one standing `ahead` m on, the cable that lies there and any others standing close after it; 0 when that one is gone or a car that waits is among them (a queue), which only one that is `urgent` goes round as long as it stands. */
  private laneFreeFrom(self: AiCar, ahead: number, others: readonly AiCar[], seconds: number, urgent: boolean): number {
    let end = 0;
    for (let grown = true; grown; ) {
      grown = false;
      for (let index = 0; index < others.length; index++) {
        const other = others[index]!;
        this.place(other.x, other.z);
        if (other.id === self.id || this.along <= 0 || this.along + PASS_TAIL <= end || this.along > Math.max(ahead, end + PARK_SWING) + FOLLOW_GAP || Math.abs(this.left) > sideReach(other, this.line.tx, this.line.tz)) continue;
        if (!this.standsForGood(other, seconds) && !(urgent && this.isStill(other))) return 0;
        end = this.along + PASS_TAIL;
        grown = true;
      }
      const { cables } = this.street;
      for (let cable = 0; cable < cables.count; cable++) {
        if (!cables.liesFor(cable, self.id) || !this.cableOnLane(cable) || this.cableTo <= 0 || this.cableTo + CABLE_TAIL <= end || this.cableFrom > Math.max(ahead, end + PARK_SWING) + FOLLOW_GAP) continue;
        end = this.cableTo + CABLE_TAIL;
        grown = true;
      }
    }
    return end;
  }

  /** Whether cable `cable` lies across or along the lane, near enough to its line to be in a car's way: then from where to where along it, into `cableFrom` and `cableTo`. */
  private cableOnLane(cable: number): boolean {
    const { x, z } = this.street.cables;
    this.place(x[2 * cable]!, z[2 * cable]!);
    const fromAlong = this.along;
    const fromLeft = this.left;
    this.place(x[2 * cable + 1]!, z[2 * cable + 1]!);
    const over = this.left - fromLeft;
    // The shares of its length at which it comes within reach of the line and leaves it again.
    let first = 0;
    let last = 1;
    if (Math.abs(over) < 1e-6) {
      if (Math.abs(fromLeft) > CABLE_REACH) return false;
    } else {
      const a = (-CABLE_REACH - fromLeft) / over;
      const b = (CABLE_REACH - fromLeft) / over;
      first = Math.max(0, Math.min(a, b));
      last = Math.min(1, Math.max(a, b));
      if (first > last) return false;
    }
    const step = this.along - fromAlong;
    this.cableFrom = fromAlong + step * (step > 0 ? first : last);
    this.cableTo = fromAlong + step * (step > 0 ? last : first);
    return true;
  }

  /** Whether every junction on the next `back` m lets the pass by in `time` s: the car's own light has been green for `PASS_GREEN_STOOD` s and stays so, and a box it comes into before it is back in its lane is empty and crossed straight on. */
  private junctionsAllow(self: AiCar, route: TripRoute, arc: number, back: number, time: number, others: readonly AiCar[], seconds: number): boolean {
    for (let signal = 0; signal < route.signalCount; signal++) {
      const exit = route.boxArc[signal]! + 2 * this.network.boxHalf;
      const stop = route.stopArc(signal);
      if (exit < arc || stop > arc + back) continue;
      const junction = route.signalJunction[signal]!;
      if (arc <= stop + STOP_COMMIT) {
        const phase = route.signalPhase[signal]!;
        const urgent = this.runsReds[self.id] === 1 || this.street.unlit[junction] === 1;
        if (!urgent && (lightState(junction, phase, seconds - PASS_GREEN_STOOD) !== LIGHT.green || lightState(junction, phase, seconds) !== LIGHT.green)) return false;
        const turns = this.offLine(route, exit);
        // A pass cannot end in a turn, nor outlast the longest green (a left turn's is short): waited for, it would never come.
        if ((turns && arc + back > route.boxArc[signal]!) || (!urgent && PASS_GREEN_STOOD + time > greenSeconds(phase))) {
          this.turnHeld[self.id] = turns ? 1 : 0;
          this.waits[self.id] = 0;
          return false;
        }
        if (!urgent && lightState(junction, phase, seconds + time) !== LIGHT.green) return false;
      }
      const inBox = arc + back > route.boxArc[signal]! ? carInBox(this.network, self, junction, others, Infinity) : null;
      if (inBox !== null) {
        if (this.staysPut(inBox, seconds)) this.waits[self.id] = 0;
        return false;
      }
    }
    return true;
  }

  /** Whether `route` at `arc` m has left the line of the lane the car is in. */
  private offLine(route: TripRoute, arc: number): boolean {
    pointAtArc(route, arc, 0, this.sample);
    this.place(this.sample.x, this.sample.z);
    return Math.abs(this.left) > OFF_LINE;
  }

  /** The lane (m left of the route) `WreckPass` takes past what stands on the next `back` m: each car noted so that the room the racers keep from it (`PASS_CLEAR`) is what a car turned as it is needs. `stayingOnly`: only the cars that stay put are noted. */
  private laneRound(self: AiCar, back: number, others: readonly AiCar[], seconds: number, stayingOnly: boolean): number {
    const { line, lanes, network } = this;
    lanes.begin(self.id, 0);
    for (let index = 0; index < others.length; index++) {
      const other = others[index]!;
      if (other.id === self.id || !this.isStill(other) || (stayingOnly && !this.staysPut(other, seconds))) continue;
      this.place(other.x, other.z);
      const lateral = this.left - network.laneOffset;
      if (this.along > back || Math.abs(lateral) > network.boxHalf) continue;
      const spare = PASS_CLEAR - PASS_ROOM - sideReach(other, line.tx, line.tz);
      lanes.note(this.along, lateral < 0 ? lateral - spare : lateral + spare);
    }
    this.noteCables(self.id, back);
    const own = -network.laneOffset;
    return lanes.choose(self.id, own, own + this.offsetAt(self.id, this.arc[self.id]!), 2 * network.laneOffset - LINE_W / 2, back) - own;
  }

  /** Notes every cable that lies on the next `back` m of the road, point by point across it: a car's side keeps `CABLE_REACH` from it. */
  private noteCables(self: number, back: number): void {
    const { cables } = this.street;
    const { laneOffset, boxHalf } = this.network;
    const spare = PASS_CLEAR - CABLE_REACH;
    for (let cable = 0; cable < cables.count; cable++) {
      if (!cables.liesFor(cable, self)) continue;
      const fromX = cables.x[2 * cable]!;
      const fromZ = cables.z[2 * cable]!;
      this.place(fromX, fromZ);
      const fromLeft = this.left;
      this.place(cables.x[2 * cable + 1]!, cables.z[2 * cable + 1]!);
      const steps = Math.max(1, Math.ceil(Math.abs(this.left - fromLeft) / CABLE_STEP));
      for (let step = 0; step <= steps; step++) {
        const share = step / steps;
        this.place(fromX + (cables.x[2 * cable + 1]! - fromX) * share, fromZ + (cables.z[2 * cable + 1]! - fromZ) * share);
        const lateral = this.left - laneOffset;
        if (this.along <= 0 || this.along > back || Math.abs(lateral) > boxHalf) continue;
        this.lanes.note(this.along, lateral < 0 ? lateral - spare : lateral + spare);
      }
    }
  }

  /** Whether a person or a body on foot is on the carriageway along the next `back` m. */
  private personOnRoad(back: number): boolean {
    const { people, walkers } = this.street;
    if (people !== null) for (let index = 0; index < people.count; index++) if (people.shown[index] === 1 && this.onRoad(people.x[index]!, people.z[index]!, back)) return true;
    if (walkers !== null) for (let index = 0; index < walkers.count; index++) if (this.onRoad(walkers.x[index]!, walkers.z[index]!, back)) return true;
    return false;
  }

  private onRoad(x: number, z: number, back: number): boolean {
    this.place(x, z);
    return this.along > -NOSE_OVERHANG && this.along < back + PERSON_GAP && Math.abs(this.left - this.network.laneOffset) < this.network.boxHalf;
  }

  /** Whether a car that moves or is on its trip is in the pass's lane, or comes into it within `time` s: along its own route at the cruise or faster, a car traffic does not drive straight on as it goes. One that waits its own turn to go round a standing car is only looked for where it stands: whichever of two such asks first goes first. */
  private someoneComes(self: AiCar, lane: number, back: number, time: number, others: readonly AiCar[], seconds: number): boolean {
    const { sample } = this;
    for (let index = 0; index < others.length; index++) {
      const other = others[index]!;
      if (other.id === self.id || this.standsForGood(other, seconds)) continue;
      const speed = hypot2(other.vx, other.vz);
      // Nor does one come whose way is shut, from the other side of what shuts it: it was taken to drive through that, and nobody on this side turned back.
      const route = this.waits[other.id] === 0 && this.shut[other.id] === 0 && this.isDriven(other.id, seconds) ? this.routes[other.id]! : null;
      const reach = route === null ? time * speed : Math.min(time * Math.max(CRUISE_SPEED, speed), this.runsReds[other.id] === 1 ? Infinity : this.metresToRed(route, this.arc[other.id]!, time, seconds));
      if (hypot2(other.x - self.x, other.z - self.z) > reach + back + FOLLOW_GAP) continue;
      this.place(other.x, other.z);
      const isBehind = this.along < 0 && Math.abs(this.left) < PATH_REACH;
      if (isBehind) continue;
      if (this.inPassLane(other.x, other.z, lane, back)) return true;
      let segment = 0;
      for (let on = PATH_SAMPLE_STEP; on <= reach; on += PATH_SAMPLE_STEP) {
        if (route !== null) {
          segment = pointAtArc(route, this.arc[other.id]! + on, segment, sample);
          // One that is on its way round somebody comes in the lane it does that in.
          const out = this.offsetAt(other.id, this.arc[other.id]! + on);
          sample.x += sample.tz * out;
          sample.z -= sample.tx * out;
        }
        if (route !== null ? this.inPassLane(sample.x, sample.z, lane, back) : this.inPassLane(other.x + (other.vx / speed) * on, other.z + (other.vz / speed) * on, lane, back)) return true;
      }
    }
    return false;
  }

  /** How far (m) a car `arc` m along `route` gets before a light that is red for the next `time` s; Infinity when none is. */
  private metresToRed(route: TripRoute, arc: number, time: number, seconds: number): number {
    for (let signal = 0; signal < route.signalCount; signal++) {
      const stop = route.stopArc(signal);
      if (stop + STOP_COMMIT < arc) continue;
      const junction = route.signalJunction[signal]!;
      const phase = route.signalPhase[signal]!;
      if (this.street.unlit[junction] === 0 && lightState(junction, phase, seconds) === LIGHT.red && lightState(junction, phase, seconds + time) === LIGHT.red) return Math.max(0, stop - arc);
    }
    return Infinity;
  }

  private inPassLane(x: number, z: number, lane: number, back: number): boolean {
    this.place(x, z);
    return this.along > -PASS_TAIL && this.along < back + FOLLOW_GAP && Math.abs(this.left - lane) < PATH_REACH;
  }

  /** The speed (m/s) of a car in the car's own lane level with it, as one that drove off while it was being passed; -1 when there is none. */
  private speedBeside(self: AiCar, others: readonly AiCar[]): number {
    for (let index = 0; index < others.length; index++) {
      const other = others[index]!;
      this.place(other.x, other.z);
      if (other.id !== self.id && Math.abs(this.along) < PASS_TAIL - NOSE_OVERHANG && Math.abs(this.left) < PATH_REACH) return hypot2(other.vx, other.vz);
    }
    return -1;
  }
}
