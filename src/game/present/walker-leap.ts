import { GRAVITY } from "../kernel/constants.ts";
import { detAtan2, detCos, detSin, hypot2 } from "../kernel/physics-core.js";
import { NO_FLOOR } from "../world/ground.ts";
import { HANDS, HIPS, LAND, LEAP, LEAP_END, RIDE_MOST, STANDING } from "./walker-leap-moves.ts";
import { ASK_OVER, DEEP_RUNNING, ENDS, HOP_ON, KNOT, LeapPlan, OFF_EDGE, PAST_EDGE, STEP_OVER, VAULT_RISE } from "./walker-leap-plan.ts";
import type { Reach } from "./walker-reach.ts";

/** In the air he changes his level speed by at most this much (m/s²). */
const AIR_STEER = 3;
/** His legs are clear of a far edge this far (m) past it. */
const LEGS_PAST = 0.65;
/** Going over he keeps to his height at this rate (1/s), and gets back to his speed at this one (m/s²). */
const KEEP_HEIGHT = 8;
const KEEP_SPEED = 12;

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

/** He goes loose this far (m, ten feet) under where he left the ground, or from here, once nothing before him on his way down to there could stop him. */
const LOOSE_AT = 3;
const LOOSE_FROM = 1;
/** What could stop him, half its height and depth (m): from his soles to his raised hands, and from his chest to where his hands reach. */
const WAY_HIGH = 1;
const WAY_DEEP = 0.3;
/** He looks where he goes from this speed (m/s) on, slower the way he faces; he turns to what is beside him, and what is behind him (this cosine off the way he faces) he does not catch. */
const LOOKS_FROM = 1;
const LOOKS_WITHIN = -0.1;
/** A top this far (m) over his soles or less takes his feet, knees bent; a higher one stops his legs: he comes no nearer to it than his chest hangs, slowing by this much per m left (1/s). */
const KNEES = 0.2;
const STOPS = 12;
/** Told to go this far back (cosine) from the edge he hangs on he lets go of it, at this speed (m/s) off the wall. */
const BACK_OFF = -0.3;
const PUSH_OFF = 0.7;

/** His torso held back this far (m) from where a leap has it, he is blocked; in the air, or on a way he planned. */
const BLOCKED = 0.08;
const BLOCKED_ON_WAY = 0.25;
/** Held up in the air with nothing to stand on for this long (s), he gets back onto the edge behind him, or, with none there, tumbles off what holds him. */
const HUNG_S = 0.35;

/** A leap in one number for the wire (`Leap.word`): its kind, its phase, how high (m) what he goes over stands and how far (m) past its edge he is, the last two in steps this big. */
const WORD_STEP = 0.08;
const WORD_PHASES = ["way", "cross", "air"] as const;
/** The phase that says he hangs on or climbs an edge he caught in the air: its height is then told from his torso's centre up, from this far (m) under it. */
const WORD_CAUGHT = 3;
const CAUGHT_LOWEST = -1.2;
const WORD_RISES = 32;
const WORD_PASTS = 64;
/** A mirrored leap is brought to where it is told to be at this rate (1/s): under a tenth of a second, for records 15 a second. */
const MIRROR_RATE = 14;

/**
 * Everything a walker does off the ground: a jump, a vault over what is no higher than his waist, a climb up onto what his fingers reach, and any fall. It says where his torso's centre is to be;
 * his own body, held to it by the walker's frame, meets the world as ever, so nothing here takes him through a solid. What he does about what is ahead is `LeapPlan`'s, how he holds his limbs on the way `LeapPose`'s.
 */
export class Leap extends LeapPlan {
  /** On the way he planned (a dip, a vault's rise, a climb), across a top at its height, or in the air. */
  phase: "way" | "cross" | "air" = "air";
  /** Where his torso's centre is to be (m) and its speed (m/s). */
  readonly at = new Float64Array(3);
  readonly speed = new Float64Array(3);
  /** The leg that goes ahead at a run (0 left, 1 right). */
  lead = 0;
  /** How far (m) he has come. */
  along = 0;
  /** How far (m) his feet are over what is under him in the air: Infinity over nothing. */
  above = Infinity;
  /** How big he is to a grown-up (`Doll.size`): how high his torso and his hips are over the floor he comes down on. */
  size = 1;
  private clock = 0;
  /** Whether he has been over the top he crosses yet. */
  private wasOver = false;
  private hung = 0;
  /** The seconds since he caught the edge he hangs on and climbs up by; -1 when he caught none. */
  caught = -1;
  /** What stands before him in the air, and whether his legs are at it. */
  private readonly ledge: LeapPlan;
  private nears = false;
  /** His feet were this high (m) when he last had hold of anything: he falls from there. */
  private leftAt = 0;
  /** What he climbed was in his way: he catches nothing more in this leap. */
  private fumbled = false;
  private readonly drift = new Float64Array(2);
  /** He hung in a slot too narrow for him and is on his way back out of it, once a leap: `from` is where he hung. */
  back = false;

  constructor(reach: Reach) {
    super(reach);
    this.ledge = new LeapPlan(reach);
  }

  /** The speed (m/s) he goes over the ground. */
  get level(): number {
    return hypot2(this.speed[0]!, this.speed[2]!);
  }

  /** His hands and knees go round an edge: they are not to catch on it. */
  get rounds(): boolean {
    return this.nears || this.kind >= LEAP.vault && (this.phase !== "air" || this.along - this.far < LEGS_PAST);
  }

  /** Where he is in his leap, for who draws him elsewhere (`mirror`). */
  get word(): number {
    const past = Math.round((this.along - (this.phase === "air" ? this.far : this.near)) / WORD_STEP) + WORD_PASTS / 2;
    const high = this.caught < 0 ? this.rise : this.top - this.at[1]! - CAUGHT_LOWEST;
    const rise = Math.max(0, Math.min(WORD_RISES - 1, Math.round(high / WORD_STEP)));
    return this.kind + 4 * ((this.caught < 0 ? WORD_PHASES.indexOf(this.phase) : WORD_CAUGHT) + 4 * (rise + WORD_RISES * Math.max(0, Math.min(WORD_PASTS - 1, past))));
  }

  /** One frame of `dt` s of a leap another machine has him in (`word`), his feet on `floor` before it: at `to` (his torso's centre, its velocity and the way he faces). Nothing of it is planned or landed here. */
  mirror(dt: number, to: ArrayLike<number>, word: number, floor: number): void {
    const { at, speed, from } = this;
    this.kind = word & 3;
    const phase = (word >> 2) & 3;
    const catches = phase === WORD_CAUGHT && this.caught < 0;
    this.caught = phase === WORD_CAUGHT ? Math.max(0, this.caught) + dt : -1;
    this.phase = phase === WORD_CAUGHT ? "way" : WORD_PHASES[phase]!;
    // What his legs meet in the air his own machine has seen to.
    this.nears = this.phase === "air";
    this.rise = ((word >> 4) & (WORD_RISES - 1)) * WORD_STEP;
    this.along = (((word >> 9) & (WORD_PASTS - 1)) - WORD_PASTS / 2) * WORD_STEP;
    this.near = this.far = 0;
    this.top = floor + this.rise;
    if (phase === WORD_CAUGHT) {
      this.faces(to[6]!);
      this.top = to[1]! + CAUGHT_LOWEST + this.rise;
      this.rise = this.top - floor;
    }
    const ease = Math.min(1, MIRROR_RATE * dt);
    for (let axis = 0; axis < 3; axis++) {
      speed[axis] = to[3 + axis]!;
      at[axis] = at[axis]! + speed[axis]! * dt + (to[axis]! - at[axis]!) * ease;
    }
    from[0] = at[0]! - this.sin * this.along;
    from[1] = floor + STANDING * this.size;
    from[2] = at[2]! - this.cos * this.along;
    if (catches) this.feelsWall();
    this.overWhat();
  }

  /** The other machine has him on his feet again: he comes down here by himself. */
  comesDown(): void {
    this.phase = "air";
    this.caught = -1;
    this.hung = 0;
    this.leftAt = this.at[1]! - STANDING * this.size;
  }

  /** What a landing at the speed he comes down at leaves of his strength (0 to 1). */
  get left(): number {
    return 1 - STAGGER_MOST * Math.max(0, Math.min(1, (-this.speed[1]! - SOFT) / (HARD - SOFT)));
  }

  /** He leaves the ground at (x, y, z), his torso's centre, his feet on `floor`, facing `yaw` at `speed` m/s with `asked` m/s wanted: over what is ahead, up onto it, or plainly up. */
  begin(x: number, y: number, z: number, yaw: number, floor: number, speed: number, asked: number, hands: number): void {
    this.stand(x, y, z, yaw, hands);
    this.planPress(floor, speed, asked);
    this.goes(speed);
  }

  /** The same for one who sprints with his feet on `floor`: true when he takes what he runs at now (`planSprint`), over it or up onto it. */
  takes(x: number, y: number, z: number, yaw: number, floor: number, speed: number, hands: number, atDoor: boolean): boolean {
    if (!this.planSprint(x, y, z, yaw, floor, speed, hands, atDoor)) return false;
    this.goes(speed);
    return true;
  }

  /** The ground is gone from under him, or he lets go of what held him: he falls from (x, y, z) at (vx, vz) m/s, facing `yaw`. */
  drop(x: number, y: number, z: number, yaw: number, vx: number, vz: number, hands: number): void {
    this.stand(x, y, z, yaw, hands);
    this.goes(0);
    this.kind = LEAP.fall;
    this.phase = "air";
    this.speed[0] = vx;
    this.speed[2] = vz;
  }

  /** He leaves the ground at `speed` m/s for the way he planned. */
  private goes(speed: number): void {
    this.at.set(this.from);
    this.speed[0] = this.sin * speed;
    this.speed[1] = 0;
    this.speed[2] = this.cos * speed;
    this.phase = "way";
    this.clock = this.along = this.hung = 0;
    this.above = Infinity;
    this.wasOver = this.back = this.fumbled = this.nears = false;
    this.caught = -1;
    this.leftAt = this.from[1]! - STANDING * this.size;
  }

  /** One frame of `dt` s, his torso's centre at `body` as it is, wanting `asked` m/s along `heading`, the jump control held or not (`clings`): how it ends (`LEAP_END`). */
  step(dt: number, body: ArrayLike<number>, heading: number, asked: number, clings: boolean): number {
    this.heldBack(dt, body);
    if (this.caught >= 0) this.hangsOn(dt, heading, asked);
    if (this.hung > HUNG_S) {
      if (this.back || !this.planBack(body[0]!, body[1]!, body[2]!, this.yaw, this.hands)) return LEAP_END.felled;
      this.goes(0);
      this.back = true;
    }
    if (this.phase === "air") this.reachesFor(heading, asked, clings);
    if (this.phase === "cross") this.cross(dt);
    else if (this.phase === "air") return this.fly(dt, heading, asked);
    else if (this.followWay(dt)) {
      if (this.then === "stand" && this.stands(true)) return LEAP_END.landed;
      this.phase = this.then === "cross" ? "cross" : "air";
    }
    return LEAP_END.none;
  }

  /** In the air he looks for an edge where he steers or, with nothing asked, where he goes: his hands catch one while he steers to it or holds the jump down, and his legs stop at one they are not over. */
  private reachesFor(heading: number, asked: number, clings: boolean): void {
    const { ledge, speed } = this;
    this.nears = false;
    const yaw = asked > 0 ? heading : this.level > LOOKS_FROM ? detAtan2(speed[0]!, speed[2]!) : this.yaw;
    // His legs are still up over what he has vaulted.
    if (this.fumbled || this.hands === HANDS.full || this.rounds || detCos(yaw - this.yaw) < LOOKS_WITHIN) return;
    if (ledge.catches(this.at, speed, yaw, this.hands, this.hung > 0) && (asked > 0 || clings)) {
      this.takeOver(ledge);
      this.feelsWall();
      this.phase = "way";
      this.clock = this.along = this.hung = this.caught = 0;
      this.back = false;
      return;
    }
    // Over something higher than his soles his body has passed the edge of it.
    if (ledge.rise <= 0 || this.above < -KNEES) return;
    this.nears = true;
    const toward = speed[0]! * ledge.sin + speed[2]! * ledge.cos;
    const arrives = ledge.near / Math.max(LOOKS_FROM, toward);
    if (ledge.rise - (speed[1]! - (GRAVITY / 2) * arrives) * arrives <= KNEES) return;
    const over = toward - Math.max(0, STOPS * (ledge.near - OFF_EDGE));
    if (over <= 0) return;
    speed[0] = speed[0]! - over * ledge.sin;
    speed[2] = speed[2]! - over * ledge.cos;
  }

  /** On the edge he caught: he goes along with a car it is on, and lets go of one that goes too fast, or when he is told to go back while his hips are still under it. */
  private hangsOn(dt: number, heading: number, asked: number): void {
    const { at, from, drift } = this;
    this.caught += dt;
    let lost = false;
    if (this.moves) {
      const over = this.near + FOOTHOLD;
      this.reach.drift(from[0]! + this.sin * over, this.top, from[2]! + this.cos * over, drift);
      lost = hypot2(drift[0]!, drift[1]!) > RIDE_MOST;
      from[0] = from[0]! + drift[0]! * dt;
      from[2] = from[2]! + drift[1]! * dt;
      at[0] = at[0]! + drift[0]! * dt;
      at[2] = at[2]! + drift[1]! * dt;
    }
    if (!lost && (asked === 0 || at[1]! > this.top + HIPS || detCos(heading - this.yaw) > BACK_OFF)) return;
    this.loses(-this.sin * PUSH_OFF, -this.cos * PUSH_OFF);
  }

  /** Nothing holds him any more: he falls from where he is, going (vx, vz) m/s. */
  private loses(vx: number, vz: number): void {
    const { at, speed } = this;
    this.kind = LEAP.fall;
    this.phase = "air";
    this.caught = -1;
    this.leftAt = Math.min(this.leftAt, at[1]! - STANDING * this.size);
    speed[0] = vx;
    speed[1] = Math.min(speed[1]!, 0);
    speed[2] = vz;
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
    this.fumbled ||= this.kind === LEAP.climb;
    this.loses(speed[0]!, speed[2]!);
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
    return along < this.far ? this.from[1]! - STANDING * this.size + STEP_OVER : this.top - ENDS;
  }

  private move(dt: number): void {
    const { at, speed } = this;
    if (this.reach.walled(at[0]!, at[2]!, at[0]! + speed[0]! * dt, at[2]! + speed[2]! * dt)) speed[0] = speed[2] = 0;
    for (let axis = 0; axis < 3; axis++) at[axis] = at[axis]! + speed[axis]! * dt;
    this.along += (this.sin * speed[0]! + this.cos * speed[2]!) * dt;
  }

  private fly(dt: number, heading: number, asked: number): number {
    const { speed } = this;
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
    if (this.above <= 0 && this.above > (LAND_LEAST - LAND) * this.size && this.stands(false)) return LEAP_END.landed;
    const down = this.leftAt - (this.at[1]! - STANDING * this.size);
    return down > LOOSE_AT || (down > LOOSE_FROM && this.fallsFree(LOOSE_AT - down)) ? LEAP_END.felled : LEAP_END.none;
  }

  /** Whether he falls `left` m more with nothing before him or under him to stop him or to catch hold of: his way there, bent, as two straight ones. */
  private fallsFree(left: number): boolean {
    const { at, speed } = this;
    const vy = speed[1]!;
    const half = (vy + Math.sqrt(vy * vy + 2 * GRAVITY * left)) / GRAVITY / 2;
    const yaw = this.level > LOOKS_FROM ? detAtan2(speed[0]!, speed[2]!) : this.yaw;
    const x = at[0]! + detSin(yaw) * WAY_DEEP;
    const z = at[2]! + detCos(yaw) * WAY_DEEP;
    const y = at[1]! + WAY_HIGH - STANDING * this.size;
    const goes = speed[0]! * half;
    const comes = speed[2]! * half;
    const falls = (vy - (GRAVITY / 2) * half) * half;
    return this.reach.sweep(x, y, z, yaw, FOOTHOLD, WAY_HIGH, WAY_DEEP, goes, falls, comes) === 1 && this.reach.sweep(x + goes, y + falls, z + comes, yaw, FOOTHOLD, WAY_HIGH, WAY_DEEP, goes, -left - falls, comes) === 1;
  }

  private overWhat(): void {
    const { at } = this;
    const under = this.reach.top(at[0]!, at[2]!, at[1]! - HIPS * this.size, at[1]! - DEEPEST);
    this.above = Number.isFinite(under) ? at[1]! - under - LAND * this.size : Infinity;
  }

  /** Whether there is a floor for his feet under him now (`climbed`: he has got up onto it, whatever its breadth). */
  private stands(climbed: boolean): boolean {
    const { at } = this;
    const top = this.reach.top(at[0]!, at[2]!, at[1]! - HIPS * this.size, at[1]! - LAND * this.size - ENDS);
    return Number.isFinite(top) && (climbed || this.holds(top, 1) || this.holds(top, -1));
  }

  private holds(top: number, way: number): boolean {
    return Number.isFinite(this.reach.top(this.at[0]! + this.sin * way * FOOTHOLD, this.at[2]! + this.cos * way * FOOTHOLD, top + LEVEL, top - LEVEL));
  }
}
