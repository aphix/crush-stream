import { ACTIVITY, ACTIVITY_OPEN_ENDED, ACTIVITY_SECONDS } from "../ai/civilians/civilian-activity.ts";
import { CAR_DOOR } from "../ai/civilians/civilian-car-door.ts";
import { STRIDE_RADIANS_PER_METRE } from "../ai/civilians/civilian-crowd-constants.ts";
import { detAtan2, detSin, hypot2 } from "../kernel/physics-core.js";
import { KNEEL_DROP } from "../present/civilian-anim-clips.ts";
import { HIP_Y } from "../present/civilian-anim-rig.ts";
import { RUN_SPEED, WALK_SPEED } from "../present/walker-locomotion.ts";
import { smoothstep, wrapAngle } from "../present/walker-math.ts";
import { HELD, isWeapon } from "../world/openworld/held-items.ts";
import { climbClock, onLadder, type WayUp } from "../world/openworld/openworld-ways-up.ts";
import { SEAT } from "../world/openworld/street-seats.ts";
import type { FigurePose } from "./openworld-players.ts";

/** A seat's are `stepIn` to `stepOut`; a clip is knelt or bought through, then he straightens. */
type Phase = "none" | "stepIn" | "sitDown" | "seated" | "rise" | "stepOut" | "clip" | "straighten" | "climb" | "grasped";

/** He has turned to the seat within this far (rad). Tuned by feel. */
export const FACED = 0.2;
/** A step longer than this (m) is walked facing the way it goes; a shorter one is a shuffle. */
export const SHUFFLE_M = 0.3;
/** He turns this fast (rad/s), as a walker does at most. */
const TURN_RATE = 8;
/** The `sitDown` clip lowers him between these times (s); getting up runs it backwards this many times as fast, so he is on his feet in 0.5 s. */
const SIT_FROM = 0.2;
const SIT_TO = 1;
const RISE_RATE = 1.6;
/** The `kneel` clip takes this long (s) in and out; he gets up this many times as fast, so he is on his feet in 0.5 s. */
const KNEEL_BLEND_S = 0.7;
const STRAIGHTEN_RATE = 1.4;
/** Kneeling, his hand strokes by this (rad of turn) this often (Hz). Tuned by feel. */
const STROKE = 0.07;
const STROKE_HZ = 1.2;
/** Seated, his head turns this far (rad) at most, and gets there at this rate (1/s). Tuned by feel. */
const LOOK_MOST = Math.PI / 2;
const LOOK_RATE = 8;
/** The `buy` clip's length (s), and how fast he breaks it off (s). */
const BUY_S = ACTIVITY_SECONDS.buy;
const BUY_BLEND_S = 0.35;
/** The music's beat (s, the `dance` clip's): the city's people start on one, so whoever starts between two waits for the next. He breaks the dance off this fast (s). */
const BEAT_S = 0.5;
const DANCE_BLEND_S = 0.5;

/** A body with no news of its place for this long (s) stands. */
const STANDS_AFTER_S = 0.1;

/** How fast a figure goes that follows a body from place to place. The physics worker has no answer yet in some frames of a fast screen: those are no stop, and the way made up after them is no run. */
export class Pace {
  private speed = 0;
  private waited = 0;

  /** He stands. */
  stand(): void {
    this.speed = 0;
    this.waited = 0;
  }

  /** His speed (m/s) `dt` s on, having gone `step` m. */
  after(step: number, dt: number): number {
    this.waited += dt;
    if (step > 0 && this.waited > 0) {
      this.speed = step / this.waited;
      this.waited = 0;
    } else if (this.waited > STANDS_AFTER_S) this.speed = 0;
    return this.speed;
  }
}

/** A player on foot drawn as a figure of the crowd while he sits, kneels or buys, from where his body stands and back to it: the same for this machine's own player and for everybody else's. */
export class ActFigure {
  readonly pose: FigurePose = { x: 0, z: 0, yaw: 0, stride: 0, speed: 0, feetY: 0, surfaceY: 0, activity: ACTIVITY.none, clock: 0, left: ACTIVITY_OPEN_ENDED, held: 0, use: 0, look: 0 };
  phase: Phase = "none";
  private readonly pace = new Pace();
  /** The seconds the next `step` takes (a double handed across a call is boxed; a field is written in place). */
  dt = 0;
  /** Where his body stands, which he steps back to off a seat. */
  homeX = 0;
  homeZ = 0;
  /** What he looks at from his seat, and for how much longer (s). */
  private lookX = 0;
  private lookZ = 0;
  private lookLeft = 0;
  /** The way (rad) the animal under his hand is. */
  private toward = 0;
  /** How far down onto the seat he is (0 to 1). */
  private sunk = 0;
  private seats: Float64Array = new Float64Array(0);
  /** Where the taken seat's row starts in `seats`. */
  private seat = 0;
  /** The floor (world y) his body stands on, and how far (m) from the seat that is: he climbs to a stoop's step as he goes. */
  private homeFeet = 0;
  private climb = 0;

  /** He is drawn as this figure. */
  get active(): boolean {
    return this.phase !== "none";
  }

  /** He stands at (x, z) facing `yaw`, his feet at `feetY`: then `sit`, `kneel` or `buy`. */
  stand(x: number, z: number, yaw: number, feetY: number): void {
    const { pose } = this;
    pose.x = x;
    pose.z = z;
    pose.yaw = yaw;
    pose.feetY = feetY;
    this.homeFeet = feetY;
    this.climb = 0;
    pose.stride = 0;
    pose.speed = 0;
    pose.clock = 0;
    pose.left = ACTIVITY_OPEN_ENDED;
    this.sunk = 0;
    this.lookLeft = 0;
    pose.look = 0;
  }

  /** Seated, his head turns to (x, z) for `seconds`. */
  lookAt(x: number, z: number, seconds: number): void {
    this.lookX = x;
    this.lookZ = z;
    this.lookLeft = seconds;
  }

  /** His head eases round to what he looks at, no farther than over his shoulder, and back ahead once he has looked. */
  private turnHead(): void {
    const { pose, dt } = this;
    this.lookLeft -= dt;
    const looks = this.phase === "seated" && this.lookLeft > 0;
    const turn = looks ? Math.max(-LOOK_MOST, Math.min(LOOK_MOST, wrapAngle(detAtan2(this.lookX - pose.x, this.lookZ - pose.z) - pose.yaw))) : 0;
    pose.look += (turn - pose.look) * (1 - Math.exp(-LOOK_RATE * dt));
  }

  /** He goes to sit on the seat whose row starts at `seat` in `seats`. */
  sit(seats: Float64Array, seat: number): void {
    this.seats = seats;
    this.seat = seat;
    const { pose } = this;
    pose.surfaceY = seats[seat + SEAT.top]!;
    pose.activity = ACTIVITY.none;
    this.phase = "stepIn";
    if (this.onSteps) this.climb = this.fromStand();
    else pose.feetY = seats[seat + SEAT.floor]!;
  }

  /** The taken seat is a stoop's step. */
  private get onSteps(): boolean {
    return this.seats[this.seat + SEAT.floor] === this.seats[this.seat + SEAT.top];
  }

  /** He sits there already: somebody who has just come into the room sees no sitting down. */
  settle(): void {
    this.pose.yaw = this.seats[this.seat + SEAT.yaw]!;
    this.sinkTo(SIT_TO);
    this.climbTo();
    this.takeSeat();
  }

  /** With his hand out along `yaw`. */
  kneel(yaw: number): void {
    this.toward = yaw;
    this.pose.activity = ACTIVITY.kneel;
    this.phase = "clip";
  }

  /** On the phone, facing `yaw`. */
  phone(yaw: number): void {
    this.toward = yaw;
    this.pose.activity = ACTIVITY.phoneCall;
    this.phase = "clip";
  }

  /** At a counter whose top is at `top` m. */
  buy(top: number): void {
    this.pose.surfaceY = top;
    this.pose.activity = ACTIVITY.buy;
    this.pose.left = BUY_S;
    this.phase = "clip";
  }

  /** He dances, from the next beat of the music, which has gone on for `seconds`. */
  dance(seconds: number): void {
    this.pose.activity = ACTIVITY.dance;
    this.pose.clock = (seconds % BEAT_S) - BEAT_S;
    this.phase = "clip";
  }

  get dances(): boolean {
    return this.phase === "clip" && this.pose.activity === ACTIVITY.dance;
  }

  /** He is on the ladder of `way`, or steps onto it or off it, his feet at (x, feet, z): hands and feet are on the rungs whatever his pace, for the clip's clock is his height. */
  hang(way: WayUp, x: number, feet: number, z: number, yaw: number): void {
    const { pose } = this;
    const on = onLadder(way, x, feet, z);
    const step = this.phase === "climb" ? hypot2(x - pose.x, z - pose.z) : 0;
    this.phase = "climb";
    pose.x = x;
    pose.z = z;
    pose.yaw = yaw;
    pose.feetY = feet;
    pose.left = ACTIVITY_OPEN_ENDED;
    pose.activity = on ? ACTIVITY.climb : ACTIVITY.none;
    pose.clock = on ? climbClock(way, feet) : 0;
    pose.speed = on || step === 0 ? 0 : WALK_SPEED;
    pose.stride += step * STRIDE_RADIANS_PER_METRE;
  }

  /** A cop has him by the hands, or leads him off `cuffed`: he is drawn wherever his body stands, `dt` s on. */
  grasp(cuffed: boolean, x: number, feet: number, z: number, yaw: number, dt: number): void {
    const { pose } = this;
    const activity = cuffed ? ACTIVITY.cuffed : ACTIVITY.cuffing;
    const step = this.phase === "grasped" ? hypot2(x - pose.x, z - pose.z) : 0;
    if (this.phase !== "grasped") this.pace.stand();
    pose.clock = this.phase === "grasped" && pose.activity === activity ? pose.clock + dt : 0;
    this.phase = "grasped";
    this.sunk = 0;
    pose.activity = activity;
    pose.left = ACTIVITY_OPEN_ENDED;
    pose.x = x;
    pose.z = z;
    pose.yaw = yaw;
    pose.feetY = feet;
    pose.speed = this.pace.after(step, dt);
    pose.stride += step * STRIDE_RADIANS_PER_METRE;
  }

  /** The way out: back up and off the seat, or up off his knee. */
  leave(): void {
    const { pose } = this;
    if (this.phase === "climb" || this.phase === "grasped") this.end();
    else if (this.phase === "stepIn") this.phase = "stepOut";
    else if (this.phase === "sitDown" || this.phase === "seated") {
      pose.clock = this.phase === "seated" ? SIT_TO : Math.min(pose.clock, SIT_TO);
      pose.activity = ACTIVITY.sitDown;
      this.phase = "rise";
    } else if (this.phase === "clip") {
      pose.left = pose.activity === ACTIVITY.buy ? Math.min(pose.left, BUY_BLEND_S) : pose.activity === ACTIVITY.dance ? DANCE_BLEND_S : KNEEL_BLEND_S;
      this.phase = "straighten";
    }
  }

  /** Thing `id` is in his hand, `use` through a use of it; a weapon is put by while he sits or kneels, and on the phone he has that. */
  holds(id: number, use: number): void {
    const phones = this.pose.activity === ACTIVITY.phoneCall;
    this.pose.held = phones ? HELD.phone : isWeapon(id) ? HELD.none : id;
    this.pose.use = phones ? 0 : use;
  }

  /** It is over this instant: his own body is drawn. */
  end(): void {
    this.phase = "none";
    this.pose.activity = ACTIVITY.none;
    this.sunk = 0;
    this.lookLeft = 0;
    this.pose.look = 0;
  }

  /** How far (m) sitting or kneeling has brought his torso down. */
  drop(): number {
    const { pose } = this;
    if (pose.activity === ACTIVITY.kneel) return KNEEL_DROP * smoothstep(Math.max(0, Math.min(1, pose.clock / KNEEL_BLEND_S, pose.left / KNEEL_BLEND_S)));
    return this.sunk * Math.max(0, HIP_Y + this.homeFeet - pose.surfaceY - CAR_DOOR.hipOverSeat);
  }

  step(): void {
    const { pose, dt } = this;
    this.turnHead();
    if (this.phase === "clip" && pose.activity === ACTIVITY.buy) {
      pose.clock += dt;
      pose.left -= dt;
      if (pose.left <= 0) this.end();
    } else if (this.dances) pose.clock += dt;
    else if (this.phase === "clip") {
      pose.clock += dt;
      this.turnTo(pose.activity === ACTIVITY.phoneCall ? this.toward : this.toward + STROKE * detSin(2 * Math.PI * STROKE_HZ * pose.clock));
    } else if (this.phase === "straighten") {
      pose.left -= dt * STRAIGHTEN_RATE;
      if (pose.left <= 0) this.end();
    } else if (this.phase !== "none" && this.phase !== "climb" && this.phase !== "grasped") this.stepSeat();
  }

  private stepSeat(): void {
    const { pose, seats, seat, dt } = this;
    const yaw = seats[seat + SEAT.yaw]!;
    if (this.phase === "stepIn") {
      const there = this.stepTo(seats[seat + SEAT.standX]!, seats[seat + SEAT.standZ]!, WALK_SPEED, yaw);
      if (!there || Math.abs(wrapAngle(yaw - pose.yaw)) > FACED) return;
      this.phase = "sitDown";
      pose.activity = ACTIVITY.sitDown;
      pose.clock = 0;
    } else if (this.phase === "sitDown") {
      this.turnTo(yaw);
      pose.clock += dt;
      this.sinkTo(pose.clock);
      if (pose.clock >= SIT_TO) this.takeSeat();
    } else if (this.phase === "seated") pose.clock += dt;
    else if (this.phase === "rise") {
      pose.clock -= dt * RISE_RATE;
      this.sinkTo(pose.clock);
      if (pose.clock > SIT_FROM) return;
      this.phase = "stepOut";
      pose.activity = ACTIVITY.none;
      pose.clock = 0;
    } else if (this.stepTo(this.homeX, this.homeZ, RUN_SPEED, pose.yaw)) this.end();
  }

  private takeSeat(): void {
    this.phase = "seated";
    this.pose.activity = this.onSteps ? ACTIVITY.sitSteps : ACTIVITY.sit;
    this.pose.clock = 0;
  }

  /** He steps toward (x, z), facing the way it goes until the last shuffle turns him to `yaw`; true once he is there. */
  private stepTo(x: number, z: number, speed: number, yaw: number): boolean {
    const { pose } = this;
    const dx = x - pose.x;
    const dz = z - pose.z;
    const gap = hypot2(dx, dz);
    const step = speed * this.dt;
    this.turnTo(gap > SHUFFLE_M ? detAtan2(dx, dz) : yaw);
    if (gap <= step) {
      pose.x = x;
      pose.z = z;
      pose.speed = 0;
      this.climbTo();
      return true;
    }
    pose.x += (dx / gap) * step;
    pose.z += (dz / gap) * step;
    this.climbTo();
    pose.speed = speed;
    pose.stride += step * STRIDE_RADIANS_PER_METRE;
    return false;
  }

  /** How far (m) he is from the spot he stands on just before he sits. */
  private fromStand(): number {
    const { pose, seats, seat } = this;
    return hypot2(pose.x - seats[seat + SEAT.standX]!, pose.z - seats[seat + SEAT.standZ]!);
  }

  /** On his way between the street and a stoop's step his feet are as high as he is near to it. */
  private climbTo(): void {
    const { pose, climb } = this;
    if (climb > 0) pose.feetY = pose.surfaceY + (this.homeFeet - pose.surfaceY) * Math.min(1, this.fromStand() / climb);
  }

  private turnTo(yaw: number): void {
    const most = TURN_RATE * this.dt;
    this.pose.yaw = wrapAngle(this.pose.yaw + Math.max(-most, Math.min(most, wrapAngle(yaw - this.pose.yaw))));
  }

  /** His hips at the place the clip's second `clock` has them: they go back over the seat as they go down, on the clip's own easing, so his feet do not slide. */
  private sinkTo(clock: number): void {
    const { pose, seats, seat } = this;
    this.sunk = smoothstep(Math.max(0, Math.min(1, (clock - SIT_FROM) / (SIT_TO - SIT_FROM))));
    pose.x = seats[seat + SEAT.standX]! + (seats[seat + SEAT.hipX]! - seats[seat + SEAT.standX]!) * this.sunk;
    pose.z = seats[seat + SEAT.standZ]! + (seats[seat + SEAT.hipZ]! - seats[seat + SEAT.standZ]!) * this.sunk;
  }
}
