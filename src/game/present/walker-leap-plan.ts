import { detAtan2, detCos, detSin, hypot2 } from "../kernel/physics-core.js";
import { WAIST } from "../ai/openworld-crime/hurdles.ts";
import { NO_FLOOR } from "../world/ground.ts";
import { WALK_STEP } from "./walker-floor.ts";
import { DIP, HANDS, HANDS_FROM, JUMP, LAND, LEAP, RIDE_MOST, RUNNING, STANDING } from "./walker-leap-moves.ts";
import { wrapAngle } from "./walker-math.ts";
import type { Reach } from "./walker-reach.ts";

/** Heights (m) over his feet: what is lower is a step; his waist (`WAIST`), the most he vaults; his chest, the most he gets up on with one hand; where his fingers reach with a hop, the most he gets up on at all. */
export const STEP_OVER = 0.35;
const CHEST = 1.4;
const FINGERS = 2.3;
/** He goes over nothing deeper (m) than this from a stand and at a run (a car's hood), and not where the ground beyond lies more than this under his feet. */
const DEEP_STANDING = 1;
export const DEEP_RUNNING = 2;
const DROP_MOST = 3.5;
/** He looks this far (m) ahead for what is in his way, and this much farther per m/s. */
const LOOK = 0.8;
const LOOK_PER_SPEED = 0.28;
/** An edge is looked for this finely (m), and this far (m) past where his breadth meets something; what lies past it is read this finely (m). */
const EDGE_STEP = 0.05;
const EDGE_WITHIN = 0.5;
const ACROSS_STEP = 0.08;
/** Tops are looked for from this far (m) over the highest that would do. */
export const ASK_OVER = 0.15;
/** Something ends where it falls this far (m) under its highest. */
export const ENDS = 0.3;

/** The dip and the push of a standing jump take these long (s), a runner's push this. */
const DIP_S = 0.12;
const PUSH_S = 0.1;
const RUN_PUSH_S = 0.06;
/** A hop on the way somewhere goes at least this fast (m/s). */
export const HOP_ON = 2.2;
/** With both hands full he leaves the ground at this share of his jump. */
const LADEN = 0.6;

/** His torso's centre passes this far (m) over a top with his knees up, and over one he leans on with a hand, low enough for the arm to reach it. */
export const OVER = 0.8;
export const OVER_ON_HAND = 0.56;
/** His torso with his knees up reaches this far (m) up and down from its centre; under him this much (m) stays free over a top. */
const TUCKED = 0.55;
const FREE_UNDER = 0.13;
/** His chest and shoulders are this far (m) up and down from a middle this far over his torso's centre. */
const CHEST_UP = 0.2;
/** He goes over at least this fast (m/s), and comes up to it this fast (m/s), more by this share of his speed, in no less than this long (s). */
const VAULT_SPEED = 2.6;
export const VAULT_RISE = 3;
const VAULT_RISE_SHARE = 0.35;
const RISE_LEAST_S = 0.12;
/** His torso's centre stays this far (m) off an edge until it is over it, and is past the far one by this much (m) before his legs come down. */
export const OFF_EDGE = 0.28;
export const PAST_EDGE = 0.35;
/** He goes over only where nothing as high as his chest stands within this long (s) of his way beyond: else he would run into it, and gets up on what is before him. */
const ROOM_BEYOND_S = 0.2;

/** Hanging by his fingers his torso's centre is this far (m) under them; he pulls himself up at this speed (m/s), and steps in over the edge in this long (s). */
const HANG = 0.8;
const GRAB_S = 0.18;
const PULL = 1.7;
const STEP_IN_S = 0.3;
/** On top he comes out of it with his torso's centre this high (m) over it, and stands up from there. */
const CROUCH = 0.88;
/** He stands this far (m) in from the edge, or as far in as there is room. */
const STAND_IN = [0.32, 0.22, 0.12] as const;
/** In the air his hands take an edge from his waist, this high (m) over his feet, to where his raised fingers are, this far (m) ahead of his torso's centre at most. */
const CATCH_LEAST = 1;
/** Come down with his body on the edge he catches it from here on. */
const LIES_ON = 0.6;
const CATCH_MOST = 2.1;
const CATCH_REACH = 0.6;
/** Falling faster than this (m/s) his fingers do not hold; slower, his arms take his fall up at this much (m/s²), and he hangs this long (s) before he pulls. */
const HOLDS_MOST = 7;
const ARREST = 35;
const HANG_S = 0.12;
/** An edge faces his hands within 50 degrees of square: either shoulder is this much (m) nearer to it or farther from it than his middle at most. */
const CATCH_SKEW = 0.18;
/** What his soles are over by this much (m) or less in the air is no edge before him. */
const UNDERFOOT = 0.05;
/** Hung in a slot he gets back onto an edge no farther than this (m) behind him. */
const BACK_MOST = 0.9;

/** Sprinting, he takes off for what he runs at this long (s) before he is at it. */
const TAKE_OFF_S = 0.2;
/** With nothing there he looks again after this far (m), with something he will not take after this far; or when he has turned by this much (rad). */
const LOOK_ON = 1;
const LOOK_AGAIN = 0.5;
const LOOK_TURN = 0.15;
/** He runs at what faces him within 40 degrees of square: it is as far ahead of his one shoulder as of the other, each this far (m) out, but for this much (m). */
const SHOULDER = 0.15;
const SQUARE_WITHIN = 0.25;
/** He goes by himself to no place he could drop farther from than this (m): it leaves him five sixths of his strength. */
const SOFT_DROP = 1.9;
/** The ground beyond is read as far as this long (s) of his way takes him, this coarsely (m). */
const DROP_AHEAD_S = 0.4;
const DROP_STEP = 0.3;
/** A car faster than this (m/s) is not one to run over. */
const PARKED = 1;

/** A way's knots: when (s), how far along (m), how high (m), and both speeds (m/s) there. */
export const KNOT = 5;
const KNOTS = 5;

const _drift = new Float64Array(2);

/** What stands ahead of a walker and the way he takes over it, up onto it, or plainly up: knots that `Leap` follows. */
export class LeapPlan {
  kind: number = LEAP.jump;
  /** Where his torso's centre was when he left the ground (m), and the way he faces. */
  readonly from = new Float64Array(3);
  yaw = 0;
  sin = 0;
  cos = 1;
  /** What his hands are free to do (`HANDS`). */
  hands: number = HANDS.both;
  /** What he goes over or onto: how far ahead (m) of `from` its near and its far edge are, its top (m) and how far (m) that is over his feet. */
  near = 0;
  far = 0;
  top = 0;
  rise = 0;
  protected readonly reach: Reach;
  protected readonly knots = new Float64Array(KNOTS * KNOT);
  protected count = 0;
  /** After his way: across a top, in the air, or on his feet. */
  protected then: "cross" | "air" | "stand" = "air";
  /** What he catches hold of moves (a car). */
  protected moves = false;
  /** A wall stands under the edge he hangs on, for his feet to come up against (`feelsWall`). */
  walled = false;
  /** How far ahead (m) of `from` he can stand on what he gets up on (`standIn`). */
  private spot = 0;
  /** The speed (m/s) he goes over a top at, and how far (m) over it. */
  protected pace = 0;
  protected over = OVER;
  /** Where a sprinter last looked at what is ahead, the way he faced, and how far (m) he goes on before he looks again. */
  private lookedX = 0;
  private lookedZ = 0;
  private lookedYaw = 0;
  private lookAfter = 0;

  constructor(reach: Reach) {
    this.reach = reach;
  }

  /** He stands with his torso's centre at (x, y, z), facing `yaw`: nothing is planned. */
  protected stand(x: number, y: number, z: number, yaw: number, hands: number): void {
    this.from[0] = x;
    this.from[1] = y;
    this.from[2] = z;
    this.faces(yaw);
    this.hands = hands;
    this.count = this.rise = 0;
  }

  protected faces(yaw: number): void {
    this.yaw = yaw;
    this.sin = detSin(yaw);
    this.cos = detCos(yaw);
  }

  /** The press: over what is ahead of a man at `speed` m/s with his feet on `floor`, up onto it, or, with neither, a jump on toward the `asked` m/s. */
  protected planPress(floor: number, speed: number, asked: number): void {
    if (!this.edgeAhead(floor, LOOK + LOOK_PER_SPEED * speed) || !(this.overIt(floor, speed) || this.ontoIt(floor, speed))) this.jump(speed, asked);
  }

  /**
   * The sprint, which is the press held down: what a press would take, once he is where he takes off for it, if he runs at it and not along it, and no drop that would hurt him lies
   * beyond. Never a jump. Not a car that moves, nor, with `atDoor` (a car's door is offered to him), any car. False is not asked again until he has gone on or turned.
   */
  protected planSprint(x: number, y: number, z: number, yaw: number, floor: number, speed: number, hands: number, atDoor: boolean): boolean {
    if (hypot2(x - this.lookedX, z - this.lookedZ) < this.lookAfter && Math.abs(wrapAngle(yaw - this.lookedYaw)) < LOOK_TURN) return false;
    this.lookedX = x;
    this.lookedZ = z;
    this.lookedYaw = yaw;
    this.stand(x, y, z, yaw, hands);
    const takesOff = OFF_EDGE + TAKE_OFF_S * speed;
    this.lookAfter = LOOK_ON;
    if (!this.edgeAhead(floor, takesOff + LOOK_ON)) return false;
    if (this.near > takesOff) {
      this.lookAfter = this.near - takesOff;
      return false;
    }
    this.lookAfter = LOOK_AGAIN;
    if (!this.runsAt(floor) || this.isCarToLeave(floor, atDoor)) return false;
    const beyond = DROP_AHEAD_S * speed;
    if (this.overIt(floor, speed) && this.softBeyond(this.top + this.over - LAND, this.far + EDGE_STEP, this.far + PAST_EDGE + beyond)) return true;
    this.count = 0;
    return this.ontoIt(floor, speed) && this.softBeyond(this.top, this.near + EDGE_STEP, this.near + PAST_EDGE + beyond);
  }

  private knot(time: number, along: number, y: number, vAlong: number, vy: number): void {
    const o = this.count++ * KNOT;
    this.knots[o] = time;
    this.knots[o + 1] = along;
    this.knots[o + 2] = y;
    this.knots[o + 3] = vAlong;
    this.knots[o + 4] = vy;
  }

  private topAhead(along: number, from: number, to: number): number {
    return this.reach.top(this.from[0]! + this.sin * along, this.from[2]! + this.cos * along, from, to);
  }

  /** Whether something over a step's height stands within `look` m before him: the edge of it straight ahead goes to `near`. The next stair of a flight is no edge: he walks up it. */
  private edgeAhead(floor: number, look: number): boolean {
    const gap = this.reach.ahead(this.from[0]!, this.from[2]!, this.yaw, floor + STEP_OVER, floor + WAIST, 0.12, look);
    if (gap >= look) return false;
    const ask = floor + WAIST + ASK_OVER;
    for (let along = gap + EDGE_STEP / 2; along < gap + EDGE_WITHIN; along += EDGE_STEP) {
      const top = this.topAhead(along, ask, floor);
      if (top < floor + STEP_OVER || top - this.topAhead(along - EDGE_STEP, ask, floor) <= WALK_STEP) continue;
      this.near = along;
      return true;
    }
    return false;
  }

  /** Whether what is ahead stands across his way and not along it. */
  private runsAt(floor: number): boolean {
    const most = this.near + SQUARE_WITHIN;
    const one = this.shoulderGap(floor + STEP_OVER, floor + WAIST, SHOULDER, most);
    const other = this.shoulderGap(floor + STEP_OVER, floor + WAIST, -SHOULDER, most);
    return one < most && other < most && Math.abs(one - other) <= SQUARE_WITHIN;
  }

  private shoulderGap(low: number, high: number, aside: number, most: number): number {
    return this.reach.ahead(this.from[0]! + this.cos * aside, this.from[2]! - this.sin * aside, this.yaw, low, high, EDGE_STEP / 2, most);
  }

  /** The floor (m) under height `ask` he can stand on, no lower than `least`, in from the edge `near` m ahead: how far ahead it is to `spot`. `NO_FLOOR` where there is none. */
  private standIn(ask: number, least: number): number {
    for (let look = 0; look < STAND_IN.length; look++) {
      this.spot = this.near + STAND_IN[look]!;
      const stand = this.reach.standTop(this.from[0]! + this.sin * this.spot, this.from[2]! + this.cos * this.spot, ask, least);
      if (stand !== NO_FLOOR) return stand;
    }
    return NO_FLOOR;
  }

  /** Whether what is ahead is a car that moves, or, `atDoor`, one he may be about to get into. */
  private isCarToLeave(floor: number, atDoor: boolean): boolean {
    const along = this.near + EDGE_STEP;
    const top = this.topAhead(along, floor + FINGERS + ASK_OVER, floor);
    if (!Number.isFinite(top) || !this.reach.drift(this.from[0]! + this.sin * along, top, this.from[2]! + this.cos * along, _drift)) return false;
    return atDoor || hypot2(_drift[0]!, _drift[1]!) > PARKED;
  }

  /** Whether, his feet at height `feet`, no floor from `start` to `end` m ahead lies deeper under them than `SOFT_DROP`; a wall there stops him before the rest. */
  private softBeyond(feet: number, start: number, end: number): boolean {
    for (let along = start; along < end + DROP_STEP; along += DROP_STEP) {
      const under = this.topAhead(Math.min(along, end), feet + ASK_OVER, feet - SOFT_DROP);
      if (under === NO_FLOOR) return false;
      if (under === Infinity) return true;
    }
    return true;
  }

  /** Whether he gets clear `over` m over a top at `top` from `start` to `end` m ahead: up to there from where he is, and across, his knees up. Never over a course's wall: it keeps him in. */
  private wayClear(top: number, over: number, start: number, end: number): boolean {
    const y = this.from[1]!;
    const x = this.from[0]! + this.sin * start;
    const z = this.from[2]! + this.cos * start;
    const passing = top + over;
    if (this.reach.walled(this.from[0]!, this.from[2]!, this.from[0]! + this.sin * end, this.from[2]! + this.cos * end)) return false;
    if (passing > y && this.reach.sweep(x, y, z, this.yaw, 0.17, 0.3, 0.1, 0, passing - y, 0) < 1) return false;
    return this.reach.sweep(x, passing, z, this.yaw, 0.2, Math.min(TUCKED, over - FREE_UNDER), 0.12, this.sin * (end - start), 0, this.cos * (end - start)) === 1;
  }

  /** How far ahead (m) he goes up to get over an edge `top` high and on to `end` m: `OFF_EDGE` short of it, or, with something at his back, right where he is; Infinity where neither way is clear. */
  private upAt(top: number, end: number): number {
    const before = this.near - OFF_EDGE;
    if (this.wayClear(top, OVER, Math.min(0, before), end)) return before;
    return before < 0 && this.wayClear(top, OVER, 0, end) ? 0 : Infinity;
  }

  /** Plans the vault over what is ahead: no higher than his waist, no deeper than he can clear, with a floor beyond. False where there is none. */
  private overIt(floor: number, speed: number): boolean {
    const deepest = speed > RUNNING ? DEEP_RUNNING : DEEP_STANDING;
    let crest = NO_FLOOR;
    let beyond = Infinity;
    this.far = 0;
    for (let along = this.near; along <= this.near + deepest; along += ACROSS_STEP) {
      beyond = this.topAhead(along, floor + WAIST + ASK_OVER, floor - DROP_MOST);
      // It ends where the floor is again (a bench's seat behind its back is still the bench), or, deeper than he clears, where it first falls away.
      if (beyond < floor + STEP_OVER) {
        this.far = along;
        break;
      }
      if (this.far === 0 && beyond < crest - ENDS) this.far = along;
      crest = Math.max(crest, beyond);
    }
    if (this.far === 0 || beyond === NO_FLOOR || crest > floor + WAIST) return false;
    if (crest > floor + HANDS_FROM && this.hands === HANDS.full) return false;
    const before = this.near - OFF_EDGE;
    this.over = crest > floor + HANDS_FROM ? OVER_ON_HAND : OVER;
    const past = this.far + PAST_EDGE;
    if (!this.wayClear(crest, this.over, Math.min(0, before), past)) return false;
    this.pace = Math.max(speed, VAULT_SPEED);
    const room = ROOM_BEYOND_S * this.pace;
    if (this.reach.sweep(this.from[0]! + this.sin * past, crest + this.over + CHEST_UP, this.from[2]! + this.cos * past, this.yaw, 0.2, CHEST_UP, 0.12, this.sin * room, 0, this.cos * room) < 1) return false;
    this.kind = LEAP.vault;
    this.top = crest;
    this.rise = crest - floor;
    const y = this.from[1]!;
    const time = Math.max(RISE_LEAST_S, (crest + this.over - y) / (VAULT_RISE + VAULT_RISE_SHARE * speed), before / this.pace);
    const mean = before / time;
    this.knot(0, 0, y, Math.max(0, Math.min(speed, 3 * mean)), 0);
    this.knot(time, before, Math.max(y, crest + this.over), Math.max(1, Math.min(this.pace, 1.6 * mean)), 0);
    this.then = "cross";
    return true;
  }

  /** Plans the climb up onto what is ahead: within his reach, with room to stand on it. False where there is none. */
  private ontoIt(floor: number, speed: number): boolean {
    const most = floor + (this.hands === HANDS.both ? FINGERS : this.hands === HANDS.one ? CHEST : HANDS_FROM);
    // From waist height first: in a room the highest his fingers reach may be over the ceiling.
    let ask = floor + WAIST + ASK_OVER;
    let stand = this.standIn(ask, floor + STEP_OVER);
    if (stand === NO_FLOOR) {
      ask = most + ASK_OVER;
      stand = this.standIn(ask, floor + STEP_OVER);
    }
    if (stand === NO_FLOOR) return false;
    const { spot } = this;
    const edge = Math.max(stand, this.topAhead(this.near + EDGE_STEP / 2, ask, floor));
    const before = edge > most ? Infinity : this.upAt(edge, spot);
    if (before === Infinity) return false;
    this.kind = LEAP.climb;
    this.top = edge;
    this.rise = edge - floor;
    const y = this.from[1]!;
    const hops = this.rise < HANDS_FROM;
    const going = hops ? Math.max(1.5, speed) : 1;
    const grab = hops ? Math.max(y, edge + OVER) : Math.max(y, edge - HANG);
    let clock = Math.max(GRAB_S, before / Math.max(HOP_ON, speed), (grab - y) / JUMP);
    this.knot(0, 0, y, Math.max(0, Math.min(speed, (3 * before) / clock)), 0);
    this.knot(clock, before, grab, hops ? going : 0, hops ? 0 : 1);
    if (!hops) {
      clock += (edge + OVER - grab) / PULL;
      this.knot(clock, before + EDGE_STEP, edge + OVER, 0.6, 0.6);
    }
    this.knot(clock + (hops ? (spot - before) / going : STEP_IN_S), spot, stand + CROUCH, going, 0);
    this.then = "stand";
    return true;
  }

  /** The way back for a man hung at (x, y, z), facing `yaw`, in a slot too narrow for him: up, his knees over the edge behind him, and onto it. False where he can stand on nothing there. */
  protected planBack(x: number, y: number, z: number, yaw: number, hands: number): boolean {
    // What he came off is in it, however high he hangs, and the slot's bottom, over a step lower, is not.
    const least = Math.max(y, this.from[1]!) - LAND - ENDS;
    this.stand(x, y, z, yaw + Math.PI, hands);
    const ask = y + HANG + ASK_OVER;
    let stand = NO_FLOOR;
    // His chest may hang over the top of what stopped him: he looks on past it.
    for (this.near = 0; this.near <= BACK_MOST && stand === NO_FLOOR; this.near += EDGE_STEP) {
      if (Number.isFinite(this.topAhead(this.near, ask, least))) stand = this.standIn(ask, least);
    }
    if (stand === NO_FLOOR) return false;
    const { spot } = this;
    this.kind = LEAP.climb;
    this.top = stand;
    const over = Math.max(y, stand + OVER);
    const clock = Math.max(RISE_LEAST_S, (over - y) / PULL);
    this.knot(0, 0, y, 0, 0);
    this.knot(clock, 0, over, 0, 0);
    this.knot(clock + Math.max(STEP_IN_S, spot / HOP_ON), spot, stand + CROUCH, 0, 0);
    this.then = "stand";
    return true;
  }

  /** Plans the catch of what stands before a man in the air (`edgeInAir`) at `at`, his torso's centre, going at `speed`: his hands on its edge, hung, and up onto it. `lies`: something holds his body up. False where he does not catch it. */
  catches(at: ArrayLike<number>, speed: ArrayLike<number>, yaw: number, hands: number, lies: boolean): boolean {
    this.stand(at[0]!, at[1]!, at[2]!, yaw, hands);
    const most = at[1]! - STANDING + (hands === HANDS.both ? CATCH_MOST : CHEST);
    if (!this.edgeInAir(most) || this.rise < (lies ? LIES_ON : CATCH_LEAST) || speed[1]! < -HOLDS_MOST) return false;
    const { near, top } = this;
    const over = near + EDGE_STEP;
    this.moves = this.reach.drift(at[0]! + this.sin * over, top, at[2]! + this.cos * over, _drift);
    if (hypot2(_drift[0]!, _drift[1]!) > RIDE_MOST) return false;
    let stand = this.standIn(top + ASK_OVER, top - ENDS);
    // A car's top goes on up behind its edge.
    if (stand === NO_FLOOR) stand = this.standIn(most + ASK_OVER, top);
    const crest = Math.max(top, stand);
    const before = stand === NO_FLOOR ? Infinity : this.upAt(crest, this.spot);
    if (before === Infinity) return false;
    this.kind = LEAP.climb;
    const y = at[1]!;
    const falls = Math.min(0, speed[1]!);
    let clock = Math.max(GRAB_S, -falls / ARREST);
    const hold = Math.max(top - HANG, y + (falls * clock) / 2);
    this.knot(0, 0, y, Math.max(0, Math.min(this.sin * speed[0]! + this.cos * speed[2]!, (3 * before) / clock)), speed[1]!);
    this.knot(clock, before, hold, 0, 0);
    clock += HANG_S;
    this.knot(clock, before, hold, 0, 0);
    clock += (crest + OVER - hold) / PULL;
    this.knot(clock, before + EDGE_STEP, crest + OVER, 0.6, 0.6);
    this.knot(clock + STEP_IN_S, this.spot, stand + CROUCH, 1, 0);
    this.then = "stand";
    return true;
  }

  /** Finds the edge within reach before a man in the air, over his soles and no higher (m) than `most`, where his free hands reach, and turns him square to it: `near`, `top` and `rise`. False, and no `rise`, where there is none or it does not face him. */
  private edgeInAir(most: number): boolean {
    const x = this.from[0]!;
    const y = this.from[1]!;
    const z = this.from[2]!;
    const feet = y - STANDING;
    let along = this.reach.ahead(x, z, this.yaw, feet + UNDERFOOT, most, 0.12, CATCH_REACH);
    if (along >= CATCH_REACH) return false;
    let top = NO_FLOOR;
    for (along += EDGE_STEP / 2; along < CATCH_REACH + EDGE_STEP; along += EDGE_STEP) {
      top = this.topAhead(along, most, feet + UNDERFOOT);
      if (top !== NO_FLOOR) break;
    }
    if (!Number.isFinite(top)) return false;
    const beside = along + CATCH_SKEW;
    const one = this.shoulderGap(top - UNDERFOOT, top - UNDERFOOT / 2, SHOULDER, beside);
    const other = this.shoulderGap(top - UNDERFOOT, top - UNDERFOOT / 2, -SHOULDER, beside);
    if (one >= beside || other >= beside) return false;
    const turn = detAtan2(one - other, 2 * SHOULDER);
    this.stand(x, y, z, this.yaw - turn, this.hands);
    this.near = along * detCos(turn);
    this.top = top;
    this.rise = top - feet;
    return true;
  }

  /** Looks for a wall under the edge `near` m ahead, where his hanging legs are. */
  protected feelsWall(): void {
    const { from, near, top } = this;
    const most = near + CATCH_SKEW;
    this.walled = this.reach.ahead(from[0]!, from[2]!, this.yaw, top - 2 * HANG, top - HANG, SHOULDER, most) < most;
  }

  /** The plan `other` is his own from here. */
  protected takeOver(other: LeapPlan): void {
    this.stand(other.from[0]!, other.from[1]!, other.from[2]!, other.yaw, other.hands);
    this.kind = other.kind;
    this.near = this.far = other.near;
    this.top = other.top;
    this.rise = other.rise;
    this.moves = other.moves;
    this.count = other.count;
    this.then = other.then;
    this.knots.set(other.knots);
  }

  private jump(speed: number, asked: number): void {
    this.kind = LEAP.jump;
    const y = this.from[1]!;
    const up = this.hands === HANDS.full ? LADEN * JUMP : JUMP;
    const going = asked > 0 ? Math.max(speed, Math.min(asked, HOP_ON)) : speed;
    this.knot(0, 0, y, speed, 0);
    if (speed < RUNNING) {
      this.knot(DIP_S, (DIP_S * (speed + going)) / 2, y - DIP, going, 0);
      this.knot(DIP_S + PUSH_S, (DIP_S * (speed + going)) / 2 + PUSH_S * going, y - DIP + (PUSH_S * up) / 2, going, up);
    } else this.knot(RUN_PUSH_S, RUN_PUSH_S * speed, y + (RUN_PUSH_S * up) / 2, going, up);
    this.then = "air";
  }
}
