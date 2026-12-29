import { EYE_PITCH_LIMIT, EYE_YAW_LIMIT, HASH16, hash16 } from "./civilian-gaze-constants.ts";
import { LIDS_AT, ORBS_AT, ROW_TEXELS } from "./dummy-rig.ts";

/** How somebody keeps his eyes: awake he blinks, and with nothing to look at they wander; asleep they are shut; out cold they stay as they are. */
export const EYES_KEPT = { awake: 0, asleep: 1, out: 2 } as const;

/** One blink begins somewhere in the first `BLINK_WITHIN_S` of every stretch of `BLINK_EVERY_S` (s): two are 2 to 6 s apart. */
const BLINK_EVERY_S = 4;
const BLINK_WITHIN_S = 2;
/** Lids fall faster than they rise (s). */
const LIDS_FALL_S = 0.05;
const LIDS_RISE_S = 0.1;
/** This share of blinks is a double one, its second this long (s) after the first. */
const TWICE_SHARE = 0.15;
const TWICE_AFTER_S = 0.3;
/** Salts of a person's draws: how far his stretches are out of step, and in each when he blinks and whether twice. */
const SALT = { phase: 21, when: 22, twice: 23, wander: 24 } as const;
const SALTS = 32;

/** Idle eyes begin and stop wandering over this long (s). */
const WANDER_EASE_S = 0.6;
/** An eye's two turns: across, and up or down. How far (rad) each goes at most, and how far it wanders. */
const AXES = 2;
const LIMIT = Float64Array.of(EYE_YAW_LIMIT, EYE_PITCH_LIMIT);
const WANDER = Float64Array.of(0.1, 0.05);
/** How fast idle eyes wander (rad/s of their two swings), and the step (rad) they are drawn in: a still figure's row is not sent for less. */
const WANDER_SLOW = 0.37;
const WANDER_FAST = 0.9;
const WANDER_STEP = 0.004;

/**
 * The eyes of a mesh's dummies: per slot whose they are, how he keeps them, where he was told to look, and from these and the clock what his row has of them (`step`).
 * Its numbers go from one method to the next through arrays: V8 boxes a double a call returns.
 */
export class DummyEyes {
  /** The dummies' own clock (s): it runs as slowly as they do. */
  private readonly seconds = new Float64Array(1);
  private readonly who: Int32Array;
  private readonly kept: Uint8Array;
  /** 1 while he looks at nothing. */
  private readonly idle: Uint8Array;
  /** How much of the wandering is in his eyes now (0 to 1): it comes and goes, so they never jump. */
  private readonly loose: Float32Array;
  /** Each slot's turn in the head (rad): toward its +x, then down. */
  private readonly turned: Float32Array;

  constructor(slots: number) {
    this.who = new Int32Array(slots);
    this.kept = new Uint8Array(slots);
    this.idle = new Uint8Array(slots).fill(1);
    this.loose = new Float32Array(slots);
    this.turned = new Float32Array(slots * AXES);
  }

  /** Slot `s` holds person `who`, awake, looking at nothing. */
  settle(s: number, who: number): void {
    this.who[s] = who;
    this.kept[s] = EYES_KEPT.awake;
    this.loose[s] = 0;
    this.turn(s, 0, 0, true);
  }

  keep(s: number, kept: number): void {
    this.kept[s] = kept;
  }

  turn(s: number, yaw: number, pitch: number, isIdle: boolean): void {
    this.turned[s * AXES] = yaw;
    this.turned[s * AXES + 1] = pitch;
    this.idle[s] = Number(isIdle);
  }

  /** The first `count` slots' eyes `dt` s on. */
  advance(count: number, dt: number): void {
    this.seconds[0] = this.seconds[0]! + dt;
    const most = dt / WANDER_EASE_S;
    for (let s = 0; s < count; s++) {
      const wanders = this.kept[s] === EYES_KEPT.awake ? this.idle[s]! : 0;
      this.loose[s] = this.loose[s]! + Math.max(-most, Math.min(most, wanders - this.loose[s]!));
    }
  }

  /** `rows[at]` is how far shut (0 to 1) slot `s`'s lids are now. */
  private blink(rows: Float32Array, at: number, s: number): void {
    const who = this.who[s]!;
    const own = this.seconds[0]! + (BLINK_EVERY_S * hash16(who, SALT.phase)) / HASH16;
    const stretch = Math.floor(own / BLINK_EVERY_S);
    let since = own - stretch * BLINK_EVERY_S - (BLINK_WITHIN_S * hash16(who, stretch * SALTS + SALT.when)) / HASH16;
    if (since > TWICE_AFTER_S && hash16(who, stretch * SALTS + SALT.twice) < TWICE_SHARE * HASH16) since -= TWICE_AFTER_S;
    rows[at] = Math.max(0, Math.min(since / LIDS_FALL_S, 1 - (since - LIDS_FALL_S) / LIDS_RISE_S));
  }

  /** `rows[at]` is slot `s`'s turn along `axis`, with what of the wandering is in his eyes. */
  private aim(rows: Float32Array, at: number, s: number, axis: number): void {
    const phase = hash16(this.who[s]!, SALT.wander + axis) / 1000;
    const seconds = this.seconds[0]!;
    const swing = 0.6 * Math.sin(WANDER_SLOW * seconds + phase) + 0.4 * Math.sin(WANDER_FAST * seconds + 2 * phase);
    const wandered = Math.round((this.loose[s]! * WANDER[axis]! * swing) / WANDER_STEP) * WANDER_STEP;
    rows[at] = Math.max(-LIMIT[axis]!, Math.min(LIMIT[axis]!, this.turned[s * AXES + axis]! + wandered));
  }

  /** Slot `s`'s lids and eye turn as of now in its row of `rows`: whether any of them moved. */
  step(rows: Float32Array, s: number): boolean {
    const row = s * ROW_TEXELS;
    const lids = (row + LIDS_AT) * 4 + 3;
    const across = (row + ORBS_AT) * 4 + 3;
    const down = across + 4;
    const wereShut = rows[lids]!;
    const wereAcross = rows[across]!;
    const wereDown = rows[down]!;
    if (this.kept[s] === EYES_KEPT.awake) this.blink(rows, lids, s);
    else rows[lids] = this.kept[s] === EYES_KEPT.asleep ? 1 : 0;
    this.aim(rows, across, s, 0);
    this.aim(rows, down, s, 1);
    return rows[lids] !== wereShut || rows[across] !== wereAcross || rows[down] !== wereDown;
  }
}
