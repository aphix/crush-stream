import { GRAVITY } from "../kernel/constants.ts";
import { detCos, detSin, hypot2 } from "../kernel/physics-core.js";
import { NO_FLOOR } from "../world/ground.ts";
import { PARTS } from "./ragdoll-body.ts";
import { DIP, HANDS, HANDS_FROM, HIPS, JUMP, LAND, LEAP, LEAP_END, RUNNING } from "./walker-leap-moves.ts";
import type { Reach } from "./walker-reach.ts";

/** Heights (m) over his feet: what is lower is a step; his waist, the most he vaults; his chest, the most he gets up on with one hand; where his fingers reach with a hop, the most he gets up on at all. */
const STEP_OVER = 0.35;
const WAIST = 1.15;
const CHEST = 1.4;
const FINGERS = 2.3;
/** He goes over nothing deeper (m) than this from a stand and at a run (a car's hood), and not where the ground beyond lies more than this under his feet. */
const DEEP_STANDING = 1;
const DEEP_RUNNING = 2;
const DROP_MOST = 3.5;
/** He looks this far (m) ahead for what is in his way, and this much farther per m/s. */
const LOOK = 0.8;
const LOOK_PER_SPEED = 0.28;
/** An edge is looked for this finely (m), and this far (m) past where his breadth meets something; what lies past it is read this finely (m). */
const EDGE_STEP = 0.05;
const EDGE_WITHIN = 0.5;
const ACROSS_STEP = 0.08;
/** Tops are looked for from this far (m) over the highest that would do. */
const ASK_OVER = 0.15;
/** Something ends where it falls this far (m) under its highest. */
const ENDS = 0.3;

/** The dip and the push of a standing jump take these long (s), a runner's push this. */
const DIP_S = 0.12;
const PUSH_S = 0.1;
const RUN_PUSH_S = 0.06;
/** A hop on the way somewhere goes at least this fast (m/s). */
const HOP_ON = 2.2;
/** With both hands full he leaves the ground at this share of his jump. */
const LADEN = 0.6;
/** In the air he changes his level speed by at most this much (m/s²). */
const AIR_STEER = 3;

/** His torso's centre passes this far (m) over a top with his knees up, and over one he leans on with a hand, low enough for the arm to reach it. */
const OVER = 0.8;
const OVER_ON_HAND = 0.56;
/** His torso with his knees up reaches this far (m) up and down from its centre; under him this much (m) stays free over a top. */
const TUCKED = 0.55;
const FREE_UNDER = 0.13;
/** His chest and shoulders are this far (m) up and down from a middle this far over his torso's centre. */
const CHEST_UP = 0.2;
/** He goes over at least this fast (m/s), and comes up to it this fast (m/s), more by this share of his speed, in no less than this long (s). */
const VAULT_SPEED = 2.6;
const VAULT_RISE = 3;
const VAULT_RISE_SHARE = 0.35;
const RISE_LEAST_S = 0.12;
/** His torso's centre stays this far (m) off an edge until it is over it, and is past the far one by this much (m) before his legs come down. */
const OFF_EDGE = 0.28;
const PAST_EDGE = 0.35;
/** He goes over only where nothing as high as his chest stands within this long (s) of his way beyond: else he would run into it, and gets up on what is before him. */
const ROOM_BEYOND_S = 0.2;
/** His legs are clear of a far edge this far (m) past it. */
const LEGS_PAST = 0.65;
/** Going over he keeps to his height at this rate (1/s), and gets back to his speed at this one (m/s²). */
const KEEP_HEIGHT = 8;
const KEEP_SPEED = 12;

/** Hanging by his fingers his torso's centre is this far (m) under them; he pulls himself up at this speed (m/s), and steps in over the edge in this long (s). */
const HANG = 0.8;
const GRAB_S = 0.18;
const PULL = 1.7;
const STEP_IN_S = 0.3;
/** On top he comes out of it with his torso's centre this high (m) over it, and stands up from there. */
const CROUCH = 0.88;
/** He stands this far (m) in from the edge, or as far in as there is room. */
const STAND_IN = [0.32, 0.22, 0.12] as const;

/** On his feet his torso's centre is this high (m) over them. */
const STANDING = PARTS[0].c[1];
/** Under this height (m) of his torso's centre over it a floor is at his thighs, not under his feet. */
const LAND_LEAST = 0.8;
/** The deepest fall looked down (m). */
const DEEPEST = 60;
/** A top holds him that goes on, within this much (m) of its height, this far (m) ahead of or behind him. */
const LEVEL = 0.15;
const FOOTHOLD = 0.1;
/** Down to this speed (m/s, a drop of 1.5 m) he lands on his feet; from there he staggers the more, by at most this share, and past this speed (a drop of 3.3 m) his legs give. */
const SOFT = 5.5;
const HARD = 8;
const STAGGER_MOST = 0.75;
/** A fall his legs will not take is a ragdoll's from this high (m) over the ground, with time to put his arms out. */
const BRACE_FROM = 1;

/** His torso held back this far (m) from where a leap has it, he is blocked; in the air, or on a way he planned. */
const BLOCKED = 0.08;
const BLOCKED_ON_WAY = 0.25;
/** Held up in the air with nothing to stand on for this long (s), he tumbles off it. */
const HUNG_S = 0.35;

/** A leap in one number for the wire (`Leap.word`): its kind, its phase, how high (m) what he goes over stands and how far (m) past its edge he is, the last two in steps this big. */
const WORD_STEP = 0.08;
const WORD_PHASES = ["way", "cross", "air"] as const;
const WORD_RISES = 32;
const WORD_PASTS = 64;
/** A mirrored leap is brought to where it is told to be at this rate (1/s): under a tenth of a second, for records 15 a second. */
const MIRROR_RATE = 14;

/** A way's knots: when (s), how far along (m), how high (m), and both speeds (m/s) there. */
const KNOT = 5;
const KNOTS = 4;

/**
 * Everything a walker does off the ground: a jump, a vault over what is no higher than his waist, a climb up onto what his fingers reach, and any fall. It says where his torso's centre is to be;
 * his own body, held to it by the walker's frame, meets the world as ever, so nothing here takes him through a solid. How he holds his limbs on the way is `LeapPose`'s.
 */
export class Leap {
  kind: number = LEAP.jump;
  /** On the way he planned (a dip, a vault's rise, a climb), across a top at its height, or in the air. */
  phase: "way" | "cross" | "air" = "air";
  /** Where his torso's centre is to be (m) and its speed (m/s). */
  readonly at = new Float64Array(3);
  readonly speed = new Float64Array(3);
  /** Where it was when he left the ground, and the way he faces. */
  readonly from = new Float64Array(3);
  yaw = 0;
  sin = 0;
  cos = 1;
  /** What his hands are free to do (`HANDS`), and the leg that goes ahead at a run (0 left, 1 right). */
  hands: number = HANDS.both;
  lead = 0;
  /** What he goes over or onto: how far ahead (m) of `from` its near and its far edge are, its top (m) and how far (m) that is over his feet. */
  near = 0;
  far = 0;
  top = 0;
  rise = 0;
  /** How far (m) he has come. */
  along = 0;
  /** How far (m) his feet are over what is under him in the air: Infinity over nothing. */
  above = Infinity;
  private readonly reach: Reach;
  private readonly knots = new Float64Array(KNOTS * KNOT);
  private count = 0;
  private clock = 0;
  /** After his way: across a top, in the air, or on his feet. */
  private then: "cross" | "air" | "stand" = "air";
  /** The speed (m/s) he goes over a top at, and whether he has been over it yet. */
  private pace = 0;
  private over = OVER;
  private wasOver = false;
  private hung = 0;

  constructor(reach: Reach) {
    this.reach = reach;
  }

  /** The speed (m/s) he goes over the ground. */
  get level(): number {
    return hypot2(this.speed[0]!, this.speed[2]!);
  }

  /** His hands and knees go round an edge: they are not to catch on it. */
  get rounds(): boolean {
    return this.kind >= LEAP.vault && (this.phase !== "air" || this.along - this.far < LEGS_PAST);
  }

  /** Where he is in his leap, for who draws him elsewhere (`mirror`). */
  get word(): number {
    const past = Math.round((this.along - (this.phase === "air" ? this.far : this.near)) / WORD_STEP) + WORD_PASTS / 2;
    const rise = Math.max(0, Math.min(WORD_RISES - 1, Math.round(this.rise / WORD_STEP)));
    return this.kind + 4 * (WORD_PHASES.indexOf(this.phase) + 4 * (rise + WORD_RISES * Math.max(0, Math.min(WORD_PASTS - 1, past))));
  }

  /** One frame of `dt` s of a leap another machine has him in (`word`), his feet on `floor` before it: at `to` (his torso's centre and its velocity). Nothing of it is planned or landed here. */
  mirror(dt: number, to: ArrayLike<number>, word: number, floor: number): void {
    const { at, speed, from } = this;
    this.kind = word & 3;
    this.phase = WORD_PHASES[Math.min(2, (word >> 2) & 3)]!;
    this.rise = ((word >> 4) & (WORD_RISES - 1)) * WORD_STEP;
    this.along = (((word >> 9) & (WORD_PASTS - 1)) - WORD_PASTS / 2) * WORD_STEP;
    this.near = this.far = 0;
    this.top = floor + this.rise;
    const ease = Math.min(1, MIRROR_RATE * dt);
    for (let axis = 0; axis < 3; axis++) {
      speed[axis] = to[3 + axis]!;
      at[axis] = at[axis]! + speed[axis]! * dt + (to[axis]! - at[axis]!) * ease;
    }
    from[0] = at[0]! - this.sin * this.along;
    from[1] = floor + STANDING;
    from[2] = at[2]! - this.cos * this.along;
    this.overWhat();
  }

  /** The other machine has him on his feet again: he comes down here by himself. */
  comesDown(): void {
    this.phase = "air";
    this.hung = 0;
  }

  /** What a landing at the speed he comes down at leaves of his strength (0 to 1). */
  get left(): number {
    return 1 - STAGGER_MOST * Math.max(0, Math.min(1, (-this.speed[1]! - SOFT) / (HARD - SOFT)));
  }

  /** He leaves the ground at (x, y, z), his torso's centre, his feet on `floor`, facing `yaw` at `speed` m/s with `asked` m/s wanted: over what is ahead, up onto it, or plainly up. */
  begin(x: number, y: number, z: number, yaw: number, floor: number, speed: number, asked: number, hands: number): void {
    this.set(x, y, z, yaw, hands);
    this.speed[0] = this.sin * speed;
    this.speed[1] = 0;
    this.speed[2] = this.cos * speed;
    this.phase = "way";
    if (!this.edgeAhead(floor, LOOK + LOOK_PER_SPEED * speed) || !(this.overIt(floor, speed) || this.ontoIt(floor, speed))) this.jump(speed, asked);
  }

  /** The ground is gone from under him, or he lets go of what held him: he falls from (x, y, z) at (vx, vz) m/s, facing `yaw`. */
  drop(x: number, y: number, z: number, yaw: number, vx: number, vz: number, hands: number): void {
    this.set(x, y, z, yaw, hands);
    this.kind = LEAP.fall;
    this.phase = "air";
    this.speed[0] = vx;
    this.speed[1] = 0;
    this.speed[2] = vz;
  }

  private set(x: number, y: number, z: number, yaw: number, hands: number): void {
    this.at[0] = this.from[0] = x;
    this.at[1] = this.from[1] = y;
    this.at[2] = this.from[2] = z;
    this.yaw = yaw;
    this.sin = detSin(yaw);
    this.cos = detCos(yaw);
    this.hands = hands;
    this.count = this.clock = this.along = this.hung = this.rise = 0;
    this.above = Infinity;
    this.wasOver = false;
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

  /** Whether something over a step's height stands within `look` m before him: the edge of it straight ahead goes to `near`. */
  private edgeAhead(floor: number, look: number): boolean {
    const x = this.from[0]!;
    const z = this.from[2]!;
    const gap = this.reach.ahead(x, z, this.yaw, floor + STEP_OVER, floor + WAIST, 0.12, look);
    if (gap >= look) return false;
    for (let along = gap + EDGE_STEP / 2; along < gap + EDGE_WITHIN; along += EDGE_STEP) {
      if (this.topAhead(along, floor + WAIST + ASK_OVER, floor) < floor + STEP_OVER) continue;
      this.near = along;
      return true;
    }
    return false;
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
    if (!this.wayClear(crest, this.over, Math.min(0, before), this.far + PAST_EDGE)) return false;
    this.pace = Math.max(speed, VAULT_SPEED);
    const past = this.far + PAST_EDGE;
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
    let stand = NO_FLOOR;
    let ask = 0;
    let spot = 0;
    // From waist height first: in a room the highest his fingers reach may be over the ceiling.
    for (const height of [floor + WAIST, most]) {
      ask = height + ASK_OVER;
      for (let k = 0; k < STAND_IN.length && stand === NO_FLOOR; k++) {
        spot = this.near + STAND_IN[k]!;
        stand = this.reach.standTop(this.from[0]! + this.sin * spot, this.from[2]! + this.cos * spot, ask, floor + STEP_OVER);
      }
      if (stand !== NO_FLOOR) break;
    }
    if (stand === NO_FLOOR) return false;
    const edge = Math.max(stand, this.topAhead(this.near + EDGE_STEP / 2, ask, floor));
    const before = this.near - OFF_EDGE;
    if (edge > most || !this.wayClear(edge, OVER, Math.min(0, before), spot)) return false;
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

  /** One frame of `dt` s, his torso's centre at `body` as it is, wanting `asked` m/s along `heading`: how it ends (`LEAP_END`). */
  step(dt: number, body: ArrayLike<number>, heading: number, asked: number): number {
    this.heldBack(dt, body);
    if (this.hung > HUNG_S) return LEAP_END.felled;
    if (this.phase === "cross") this.cross(dt);
    else if (this.phase === "air") return this.fly(dt, heading, asked);
    else if (this.followWay(dt)) {
      if (this.then === "stand" && this.stands(true)) return LEAP_END.landed;
      this.phase = this.then === "cross" ? "cross" : "air";
    }
    return LEAP_END.none;
  }

  /** The world holds his body back from where he is to be: he goes on along what holds him, not into it, and a way he planned is over: he falls from where he is. */
  private heldBack(dt: number, body: ArrayLike<number>): void {
    const { at, speed } = this;
    const dx = at[0]! - body[0]!;
    const dy = at[1]! - body[1]!;
    const dz = at[2]! - body[2]!;
    const slip = hypot2(dx, dz);
    const flies = this.phase === "air";
    const most = flies ? BLOCKED : BLOCKED_ON_WAY;
    this.hung = flies && dy < -BLOCKED / 2 ? this.hung + dt : 0;
    if (slip <= most && Math.abs(dy) <= most) return;
    if (slip > most) {
      at[0] = body[0]! + (dx * BLOCKED) / slip;
      at[2] = body[2]! + (dz * BLOCKED) / slip;
      const into = Math.max(0, speed[0]! * dx + speed[2]! * dz) / (slip * slip);
      speed[0] = speed[0]! - into * dx;
      speed[2] = speed[2]! - into * dz;
    }
    if (Math.abs(dy) > most) {
      at[1] = body[1]! + Math.sign(dy) * BLOCKED;
      if (speed[1]! * dy > 0) speed[1] = 0;
    }
    if (flies) return;
    this.kind = LEAP.fall;
    this.phase = "air";
    speed[1] = Math.min(speed[1]!, 0);
  }

  /** Along his way by a cubic through its knots; true past the last one. */
  private followWay(dt: number): boolean {
    this.clock += dt;
    const { knots } = this;
    let k = 0;
    while (k + 2 < this.count && this.clock >= knots[(k + 1) * KNOT]!) k++;
    const a = k * KNOT;
    const b = a + KNOT;
    const span = knots[b]! - knots[a]!;
    const u = Math.min(1, (this.clock - knots[a]!) / span);
    const h0 = 1 + u * u * (2 * u - 3);
    const h1 = u * (1 - u) * (1 - u) * span;
    const h2 = u * u * (3 - 2 * u);
    const h3 = u * u * (u - 1) * span;
    const ends = u === 1;
    // The frame's rest past the last knot goes on at its speed, or he would hang there for it.
    const rest = ends ? this.clock - knots[b]! : 0;
    const along = knots[a + 1]! * h0 + knots[a + 3]! * h1 + knots[b + 1]! * h2 + knots[b + 3]! * (h3 + rest);
    const y = knots[a + 2]! * h0 + knots[a + 4]! * h1 + knots[b + 2]! * h2 + knots[b + 4]! * (h3 + rest);
    const pace = ends ? knots[b + 3]! : (along - this.along) / dt;
    this.speed[0] = this.sin * pace;
    this.speed[1] = ends ? knots[b + 4]! : (y - this.at[1]!) / dt;
    this.speed[2] = this.cos * pace;
    this.at[0] = this.at[0]! + this.sin * (along - this.along);
    this.at[1] = y;
    this.at[2] = this.at[2]! + this.cos * (along - this.along);
    this.along = along;
    return ends;
  }

  /** Over the top of what he vaults, at its height and his speed, until his legs are past its far edge, wherever that is by now. */
  private cross(dt: number): void {
    const { at, speed } = this;
    const here = this.reach.top(at[0]!, at[2]!, at[1]! - ASK_OVER, this.lowest(this.along));
    const behind = this.reach.top(at[0]! - this.sin * PAST_EDGE, at[2]! - this.cos * PAST_EDGE, at[1]! - ASK_OVER, this.lowest(this.along - PAST_EDGE));
    const over = here !== NO_FLOOR || behind !== NO_FLOOR;
    if (Number.isFinite(here)) this.top = Math.max(this.top, here);
    this.wasOver ||= over;
    const pace = this.level + Math.min(this.pace - this.level, KEEP_SPEED * dt);
    speed[0] = this.sin * pace;
    speed[1] = Math.max(-1, Math.min(VAULT_RISE, KEEP_HEIGHT * (this.top + this.over - at[1]!)));
    speed[2] = this.cos * pace;
    this.move(dt);
    const past = this.along - this.near;
    if ((this.wasOver && !over) || past > DEEP_RUNNING + PAST_EDGE || (!this.wasOver && past > OFF_EDGE)) this.phase = "air";
  }

  /** The lowest top (m) at `along` that is still part of what he goes over: short of its far edge all that is no step (a bench's seat before its back), past it what is as high as the rest. */
  private lowest(along: number): number {
    return along < this.far ? this.from[1]! - STANDING + STEP_OVER : this.top - ENDS;
  }

  private move(dt: number): void {
    const { at, speed } = this;
    if (this.reach.walled(at[0]!, at[2]!, at[0]! + speed[0]! * dt, at[2]! + speed[2]! * dt)) speed[0] = speed[2] = 0;
    for (let axis = 0; axis < 3; axis++) at[axis] = at[axis]! + speed[axis]! * dt;
    this.along += (this.sin * speed[0]! + this.cos * speed[2]!) * dt;
  }

  private fly(dt: number, heading: number, asked: number): number {
    const { at, speed } = this;
    if (asked > 0 && this.kind !== LEAP.fall) {
      const pace = Math.max(Math.min(asked, HOP_ON), this.level);
      const gapX = detSin(heading) * pace - speed[0]!;
      const gapZ = detCos(heading) * pace - speed[2]!;
      const share = Math.min(1, (AIR_STEER * dt) / Math.max(1e-6, hypot2(gapX, gapZ)));
      speed[0] = speed[0]! + gapX * share;
      speed[2] = speed[2]! + gapZ * share;
    }
    speed[1] = speed[1]! - GRAVITY * dt;
    this.move(dt);
    this.overWhat();
    if (speed[1]! > 0) return LEAP_END.none;
    if (this.above < BRACE_FROM && Math.sqrt(speed[1]! * speed[1]! + 2 * GRAVITY * Math.max(0, this.above)) > HARD) return LEAP_END.felled;
    return this.above <= 0 && this.above > LAND_LEAST - LAND && this.stands(false) ? LEAP_END.landed : LEAP_END.none;
  }

  private overWhat(): void {
    const { at } = this;
    const under = this.reach.top(at[0]!, at[2]!, at[1]! - HIPS, at[1]! - DEEPEST);
    this.above = Number.isFinite(under) ? at[1]! - under - LAND : Infinity;
  }

  /** Whether there is a floor for his feet under him now (`climbed`: he has got up onto it, whatever its breadth). */
  private stands(climbed: boolean): boolean {
    const { at } = this;
    const top = this.reach.top(at[0]!, at[2]!, at[1]! - HIPS, at[1]! - LAND - ENDS);
    return Number.isFinite(top) && (climbed || this.holds(top, 1) || this.holds(top, -1));
  }

  private holds(top: number, way: number): boolean {
    return Number.isFinite(this.reach.top(this.at[0]! + this.sin * way * FOOTHOLD, this.at[2]! + this.cos * way * FOOTHOLD, top + LEVEL, top - LEVEL));
  }
}
