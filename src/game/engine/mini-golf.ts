import { FRAME_HZ } from "../kernel/constants.ts";
import { hypot2 } from "../kernel/physics-core.js";
import { EFFECT } from "../present/effect-synth.ts";
import type { Roof } from "../world/openworld/openworld-roofs.ts";
import type { CitySounds } from "./engine-audio-effects.ts";
import { FELT_HEIGHT, HOLES, isGateShut, type Patch, WINDMILL } from "../world/openworld/roof-range.ts";

/** The hardest putt (m/s). */
export const PUTT_FASTEST = 5;

/** The ball's radius, how fast the felt slows it (m/s²), and what a board leaves of its speed. */
const RADIUS = 0.025;
const FELT_DRAG = 1.15;
const BOARD_BOUNCE = 0.72;
/** The hardest putt sounds this strong (0 to 1) on the putter and on a board; one that touches a board slower than this (m/s) is not heard. */
const PUTT_LOUD = 0.5;
const SILENT = 0.15;
/** It drops into a cup whose middle it passes this near (m), no faster than this (m/s). */
const CUP = { reach: 0.075, speed: 1.7 } as const;
/** He plays a ball this near (m) to his feet, which are this near (m) to the roof's height. */
const AT_BALL = { reach: 1.12, floor: 0.5 } as const;
/** The score stays up this long (s). */
const SCORE_SECONDS = 4;
/** Small enough that the fastest putt does not pass through a board. */
const STEP = 1 / (4 * FRAME_HZ);
/** A gap in the clock longer than this (s) is not caught up with. */
const LONGEST_FRAME = 0.25;

/** The windmill's gate with a blade before it, over the whole gap. */
const BLADE: Patch = { x0: WINDMILL.x - WINDMILL.gate, x1: WINDMILL.x + WINDMILL.gate, back0: WINDMILL.back0 - WINDMILL.bladeOut, back1: WINDMILL.back0 };
const MILL_HOLE = 1;

/** This machine's player's round of mini golf: one ball on one hole at a time. It is played in the roof's own frame (`x` along the street, `back` from its edge), and nobody else in a room sees it. */
export class MiniGolf {
  private readonly roof: Roof;
  private readonly sounds: CitySounds | undefined;
  /** The hole his ball is on (-1: on none), the strokes so far, where it is and how it rolls. */
  private hole = -1;
  private strokes = 0;
  private x = 0;
  private back = 0;
  private vx = 0;
  private vBack = 0;
  /** The hole whose ball lies before him (`near`), and the crowd second of the last frame. */
  private before = -1;
  private seconds = NaN;
  private scoreLeft = 0;
  /** The world point `spotOf` found last: asked for every frame, so no object is made for it. */
  private readonly spot = { x: 0, z: 0 };
  /** What his last hole took, while it shows. */
  score: string | null = null;

  constructor(roof: Roof, sounds?: CitySounds) {
    this.roof = roof;
    this.sounds = sounds;
  }

  /** His ball is heard where it is: one-shot `kind` at `strength`. */
  private sound(kind: number, strength: number): void {
    this.spotOf(this.hole);
    this.sounds?.cityEffect(kind, strength, this.spot.x, this.roof.top + FELT_HEIGHT, this.spot.z);
  }

  private get rolls(): boolean {
    return this.vx !== 0 || this.vBack !== 0;
  }

  /** The hole whose ball somebody with his feet at (x, feet, z) can play now, -1 for none: his own where it lies, or a new one at a hole's start. */
  near(x: number, feet: number, z: number): number {
    this.before = -1;
    if (this.rolls || Math.abs(feet - this.roof.top) > AT_BALL.floor) return -1;
    let nearest: number = AT_BALL.reach;
    for (let hole = 0; hole < HOLES.length; hole++) {
      this.spotOf(hole);
      const gap = hypot2(this.spot.x - x, this.spot.z - z);
      if (gap >= nearest) continue;
      nearest = gap;
      this.before = hole;
    }
    return this.before;
  }

  /** He stands at no ball any more: one laid out for him at a hole's start is gone, his own stays where it lies. */
  leave(): void {
    this.before = -1;
  }

  /** The world point of the ball to play on hole `hole`, into `spot`: `roofPoint` of its place in the roof's frame. */
  private spotOf(hole: number): void {
    const { tee } = HOLES[hole]!;
    const { roof, spot } = this;
    const isHis = hole === this.hole;
    const out = roof.halfDepth - (isHis ? this.back : tee.back);
    const across = -(isHis ? this.x : tee.x);
    spot.x = roof.x + roof.cos * out + roof.sin * across;
    spot.z = roof.z - roof.sin * out + roof.cos * across;
  }

  /** Where his ball is to be drawn (x, y, z), into `out` from `at` on; false while there is none. */
  drawnAt(out: Float64Array, at: number): boolean {
    const hole = this.before >= 0 ? this.before : this.hole;
    if (hole < 0) return false;
    this.spotOf(hole);
    out[at] = this.spot.x;
    out[at + 1] = this.roof.top + FELT_HEIGHT;
    out[at + 2] = this.spot.z;
    return true;
  }

  /** What the HUD calls hole `hole`'s next putt. */
  words(hole: number): string {
    return `putt, hole ${hole + 1}, stroke ${hole === this.hole ? this.strokes + 1 : 1}`;
  }

  /** He putts the ball of hole `hole` at `speed` m/s along the level unit (dirX, dirZ). */
  putt(hole: number, dirX: number, dirZ: number, speed: number): void {
    if (hole !== this.hole) {
      const { tee } = HOLES[hole]!;
      this.hole = hole;
      this.strokes = 0;
      this.x = tee.x;
      this.back = tee.back;
    }
    const { cos, sin } = this.roof;
    this.strokes++;
    this.score = null;
    // Out over the street is less `back`, and across the roof runs against `x` (`spotOf`).
    this.vx = -speed * (dirX * sin + dirZ * cos);
    this.vBack = -speed * (dirX * cos - dirZ * sin);
    this.sound(EFFECT.tock, (PUTT_LOUD * speed) / PUTT_FASTEST);
  }

  /** Once a frame: the ball rolls on to crowd second `seconds`. */
  frame(seconds: number): void {
    const dt = seconds - this.seconds;
    const from = this.seconds;
    this.seconds = seconds;
    if (!(dt > 0)) return;
    if (this.score !== null) {
      this.scoreLeft -= dt;
      if (this.scoreLeft <= 0) this.score = null;
    }
    const steps = Math.ceil(Math.min(dt, LONGEST_FRAME) / STEP);
    for (let step = 1; step <= steps && this.rolls; step++) this.roll(Math.min(dt, LONGEST_FRAME) / steps, from + (dt * step) / steps);
  }

  private roll(dt: number, seconds: number): void {
    const speed = hypot2(this.vx, this.vBack);
    const kept = Math.max(0, speed - FELT_DRAG * dt) / speed;
    this.vx *= kept;
    this.vBack *= kept;
    this.x += this.vx * dt;
    this.back += this.vBack * dt;
    const { boards, cup } = HOLES[this.hole]!;
    for (let at = 0; at < boards.length; at++) this.bounce(boards[at]!);
    if (this.hole === MILL_HOLE && isGateShut(seconds)) this.bounce(BLADE);
    if (speed < CUP.speed && hypot2(this.x - cup.x, this.back - cup.back) < CUP.reach) this.drop();
  }

  /** Off board `patch` by its nearest side, if the ball is in it. */
  private bounce({ x0, x1, back0, back1 }: Patch): void {
    const left = this.x - (x0 - RADIUS);
    const right = x1 + RADIUS - this.x;
    const near = this.back - (back0 - RADIUS);
    const far = back1 + RADIUS - this.back;
    const least = Math.min(left, right, near, far);
    if (least <= 0) return;
    if (least === left || least === right) {
      const side = least === left ? -1 : 1;
      this.x += side * least;
      if (this.vx * side < 0) this.vx *= -this.knocks(Math.abs(this.vx));
    } else {
      const side = least === near ? -1 : 1;
      this.back += side * least;
      if (this.vBack * side < 0) this.vBack *= -this.knocks(Math.abs(this.vBack));
    }
  }

  /** It meets a board at `speed` m/s, and is heard to; how much of that it keeps. */
  private knocks(speed: number): number {
    if (speed > SILENT) this.sound(EFFECT.tock, (PUTT_LOUD * speed) / PUTT_FASTEST);
    return BOARD_BOUNCE;
  }

  private drop(): void {
    this.sound(EFFECT.cup, 1);
    this.score = this.strokes === 1 ? "hole in one!" : `in with ${this.strokes} strokes`;
    this.scoreLeft = SCORE_SECONDS;
    this.hole = -1;
    this.vx = 0;
    this.vBack = 0;
  }
}
