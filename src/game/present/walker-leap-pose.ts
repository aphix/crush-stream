import { detSin } from "../kernel/physics-core.js";
import { wheel } from "./ragdoll-fall.ts";
import { ARM, SHOULDER_OUT, SHOULDER_UP, solveArm } from "./walker-arm.ts";
import { GAIT } from "./walker-gait.ts";
import { DIP, HANDS, HANDS_FROM, HIPS, JUMP, LAND, LEAP, RUNNING } from "./walker-leap-moves.ts";
import type { Leap } from "./walker-leap.ts";
import { smoothstep } from "./walker-math.ts";

/** His hands go down this far (m) in from an edge and this far (m) to either side. */
export const GRIP_IN = 0.08;
const GRIP_OUT = 0.22;
/** Leaning on one hand over something he is this far (rad) over to it, and it goes down this far (m) out. */
const LEAN_ON_HAND = 1;
export const GRIP_OUT_LEANING = 0.32;
/** He leans over to it from this far (m) before its edge to this far. */
const LEAN_FROM = 1.2;
const LEAN_BY = 0.55;
/** The palm's middle rides this far (m) over the top it lies on: half the drawn hand. */
export const PALM_OVER = 0.03;
/** They let go once they are this far (m) behind him. */
const GRIP_BEHIND = 0.3;
/** Limbs and lean follow their targets at these rates (1/s), hands that hold on at theirs. */
const POSE_EASE = 18;
const GRIP_EASE = 45;
/** An arm is this long (s) behind where it is told to be: a hand is sent to where he will be by then. */
const ARM_LAG_S = 0.035;
const GRIP_RATE = 15;
const LEAN_EASE = 12;
const ROLL_EASE = 20;

/** Swinging in under the edge he caught his legs go this far (rad) ahead of him, with a wall there only this far, and are back in this long (s). */
const SWING_IN = 0.7;
const SWING_TO_WALL = 0.15;
const SWING_S = 0.45;
/** Coming down, his limbs begin to wheel with the ground this far (m) under his feet and at this speed (m/s), and do so wholly from the second of each. */
const WHEELS_OVER = [0.7, 1.5] as const;
const WHEELS_AT = [1.5, 4] as const;

const _arm = new Float64Array(3);
const _rot = new Float64Array(9);

/** The share of the way from `low` to `high` that `value` is, eased at both ends. */
function between(value: number, low: number, high: number): number {
  return smoothstep((value - low) / (high - low));
}

/** How a walker holds his limbs through a leap: hands to the top he goes over or up onto, knees up over it, legs down for the ground. */
export class LeapPose {
  /** His lean (rad): forward, and toward his left hand. */
  pitch = 0;
  roll = 0;
  /** What he is to hold his limbs at (`GAIT` order); `hold` eases the joints' targets to it. */
  private readonly aim = new Float64Array(GAIT.COUNT);
  /** The lean (rad) toward his left hand the pose he is in asks for. */
  private aside = 0;
  /** The seconds he has been at it: gone loose, his limbs go on from there (`Fall.begin`). */
  clock = 0;
  private readonly wheeling = new Float64Array(GAIT.COUNT);

  /** He leaves the ground leaning `pitch` and `roll`. */
  begin(pitch: number, roll: number): void {
    this.pitch = pitch;
    this.roll = roll;
    this.clock = 0;
  }

  /** One frame of `dt` s of `leap`, his torso turned as `turn` (x, y, z, w at `o`) has it: the joints' targets into `out`, and into `rates` how fast (rad/s) an arm turns whose hand holds on as he goes by it. True for a hand that does. */
  hold(dt: number, leap: Leap, turn: ArrayLike<number>, o: number, out: Float64Array, rates: Float64Array): boolean {
    this.clock += dt;
    this.aim[GAIT.NECK_TURN] = this.aim[GAIT.ARM_TURN_R] = 0;
    this.aside = 0;
    const lean = this.shape(leap);
    if (leap.phase === "air") this.loosens(leap);
    this.pitch += (lean - this.pitch) * Math.min(1, LEAN_EASE * dt);
    this.roll += (this.aside - this.roll) * Math.min(1, ROLL_EASE * dt);
    this.aim[GAIT.NECK_NOD] = -0.8 * this.pitch;
    const holds = leap.kind >= LEAP.vault && leap.phase !== "air" && leap.rise > HANDS_FROM && leap.hands !== HANDS.full && this.grip(leap, turn, o);
    for (let i = 0; i < GAIT.COUNT; i++) {
      const grips = holds && ((i >= GAIT.ARM_L && i <= GAIT.ELBOW_R) || i === GAIT.ARM_ROLL_L || i === GAIT.ARM_ROLL_R);
      const turns = (this.aim[i]! - out[i]!) * Math.min(1, (grips ? GRIP_EASE : POSE_EASE) * dt);
      out[i] = out[i]! + turns;
      rates[i] = grips ? Math.max(-GRIP_RATE, Math.min(GRIP_RATE, turns / dt)) : 0;
    }
    return holds;
  }

  /** The longer and faster the way down, the more of his jump's pose goes over into wheeling arms and loose legs. */
  private loosens(leap: Leap): void {
    const share = between(leap.above, WHEELS_OVER[0], WHEELS_OVER[1]) * between(-leap.speed[1]!, WHEELS_AT[0], WHEELS_AT[1]);
    if (share === 0) return;
    const { aim, wheeling } = this;
    wheel(wheeling, this.clock);
    for (let i = 0; i < GAIT.COUNT; i++) if (i !== GAIT.NECK_NOD) aim[i] = aim[i]! + (wheeling[i]! - aim[i]!) * share;
  }

  /** The limbs' aims for where he is in his leap; the lean (rad) that goes with them. */
  private shape(leap: Leap): number {
    if (leap.kind === LEAP.vault && leap.phase !== "air") return this.over(leap);
    if (leap.kind === LEAP.climb && leap.phase !== "air") return this.climbs(leap);
    if (leap.kind === LEAP.fall && leap.above > LAND) return this.falls();
    if (leap.phase === "way" && leap.level < RUNNING) return this.dips(leap);
    if (leap.kind === LEAP.vault) return this.clears(leap);
    return leap.level > RUNNING ? this.strides(leap) : this.hops(leap);
  }

  private legs(hipL: number, kneeL: number, hipR: number, kneeR: number, toes: number): void {
    const { aim } = this;
    aim[GAIT.HIP_L] = hipL;
    aim[GAIT.KNEE_L] = kneeL;
    aim[GAIT.HIP_R] = hipR;
    aim[GAIT.KNEE_R] = kneeR;
    aim[GAIT.ROLL_L] = -0.05;
    aim[GAIT.ROLL_R] = 0.05;
    aim[GAIT.ANKLE_L] = aim[GAIT.ANKLE_R] = toes;
  }

  private arms(swingL: number, swingR: number, out: number, elbow: number): void {
    const { aim } = this;
    aim[GAIT.ARM_L] = swingL;
    aim[GAIT.ARM_R] = swingR;
    aim[GAIT.ARM_ROLL_L] = -out;
    aim[GAIT.ARM_ROLL_R] = out;
    aim[GAIT.ELBOW_L] = aim[GAIT.ELBOW_R] = elbow;
  }

  /** Over it: his knees come up as his hips rise past its top; over something high he leans on his left hand and swings them by on the other side. */
  private over(leap: Leap): number {
    const hips = leap.at[1]! - HIPS - leap.top;
    const tuck = between(hips, -0.25, 0.1);
    const knee = 1.7 - 0.3 * between(leap.along - leap.near, 0, 0.3);
    this.legs(0.1 - 1.8 * tuck, 0.35 + knee * tuck, 0.1 - 1.75 * tuck, 0.35 + (knee - 0.1) * tuck, -0.3 * tuck);
    this.arms(0.3, -0.7, 0.6, -0.6);
    if (leap.rise <= HANDS_FROM) return 0.25;
    this.aside = LEAN_ON_HAND * between(leap.along - leap.near, -LEAN_FROM, -LEAN_BY);
    this.aim[GAIT.ROLL_L] = 0.2 * tuck;
    this.aim[GAIT.ROLL_R] = 0.45 * tuck;
    return 0.2;
  }

  /** Past it: his feet stay up before him until they are over the edge behind him, and go down ahead for the ground. */
  private clears(leap: Leap): number {
    const down = Math.max(this.landing(leap), between(leap.along - leap.far, 0.35, 0.8));
    this.legs(-1.65 + 1.1 * down, 1.55 - 1.2 * down, -1.6 + 1.4 * down, 1.55 - 0.95 * down, 0.1);
    this.arms(0.2 - 0.6 * down, 0.2 - 0.6 * down, 0.45, -0.7);
    return 0.15;
  }

  /** Up onto it: his feet tread the wall as he pulls, then a knee goes up on top. */
  private climbs(leap: Leap): number {
    const hips = leap.at[1]! - HIPS - leap.top;
    const tuck = between(hips, 0, 0.35);
    const follows = tuck * between(leap.along - leap.near, 0, 0.3);
    const tread = 0.25 * detSin(9 * this.clock) * Math.min(1, Math.max(0, -hips * 4));
    this.legs(-0.35 - tread - 1.35 * tuck, 0.9 + 2 * tread + 0.9 * tuck, -0.35 + tread + 0.3 * tuck - 1.5 * follows, 0.9 - 2 * tread + 1.1 * follows, 0.2 - 0.4 * tuck);
    this.arms(-0.5, -0.5, 0.35, -0.6);
    const swings = leap.caught < 0 || leap.caught > SWING_S ? 0 : (leap.walled ? SWING_TO_WALL : SWING_IN) * detSin((Math.PI * leap.caught) / SWING_S);
    this.aim[GAIT.HIP_L]! -= swings;
    this.aim[GAIT.HIP_R]! -= swings;
    return 0.1 + 0.45 * tuck - 0.4 * swings;
  }

  /** The dip before a standing jump and the push out of it. */
  private dips(leap: Leap): number {
    const down = between(leap.from[1]! - leap.at[1]!, 0, DIP);
    this.legs(-0.75 * down, 1.3 * down, -0.75 * down, 1.3 * down, -0.3 * down);
    this.arms(1.6 * down - 0.9, 1.6 * down - 0.9, 0.15, -0.35);
    return 0.12 + 0.25 * down;
  }

  /** How near (0 to 1) his feet are to the ground, for his legs to go down to it. */
  private landing(leap: Leap): number {
    return leap.speed[1]! > 0 ? 0 : 1 - between(leap.above / Math.max(1, -leap.speed[1]!), 0.04, 0.2);
  }

  private hops(leap: Leap): number {
    const landing = this.landing(leap);
    const up = Math.max(0, Math.min(1, leap.speed[1]! / JUMP));
    const hip = -0.55 + 0.45 * up + 0.2 * landing;
    const knee = 1.05 - 0.8 * up - 0.45 * landing;
    this.legs(hip, knee, hip + 0.08, knee + 0.1, 0.3 * (1 - landing));
    this.arms(-0.5 - 0.7 * up, -0.5 - 0.7 * up, 0.35 + 0.2 * landing, -0.5);
    return 0.05;
  }

  /** A runner's leap: one leg ahead, the other trailing, his arms against them. */
  private strides(leap: Leap): number {
    const landing = this.landing(leap);
    const ahead = -1.05 + 0.55 * landing;
    const aheadKnee = 0.75 - 0.4 * landing;
    const back = 0.4 - 0.1 * landing;
    const backKnee = 0.85 - 0.15 * landing;
    if (leap.lead === 0) this.legs(ahead, aheadKnee, back, backKnee, 0.1);
    else this.legs(back, backKnee, ahead, aheadKnee, 0.1);
    this.arms(leap.lead === 0 ? 0.6 : -0.9, leap.lead === 0 ? -0.9 : 0.6, 0.25, -1);
    return 0.15;
  }

  /** Off an edge: his arms are out at once. */
  private falls(): number {
    wheel(this.aim, this.clock);
    return 0.05;
  }

  /** The free hands' arms to the edge he goes over; false once it is behind them. */
  private grip(leap: Leap, turn: ArrayLike<number>, o: number): boolean {
    const x = turn[o]!;
    const y = turn[o + 1]!;
    const z = turn[o + 2]!;
    const w = turn[o + 3]!;
    // The torso's own axes in the world, a row each.
    _rot[0] = 1 - 2 * (y * y + z * z);
    _rot[1] = 2 * (x * y + z * w);
    _rot[2] = 2 * (x * z - y * w);
    _rot[3] = 2 * (x * y - z * w);
    _rot[4] = 1 - 2 * (x * x + z * z);
    _rot[5] = 2 * (y * z + x * w);
    _rot[6] = 2 * (x * z + y * w);
    _rot[7] = 2 * (y * z - x * w);
    _rot[8] = 1 - 2 * (x * x + y * y);
    const along = leap.near + GRIP_IN;
    const toX = leap.from[0]! + leap.sin * along - leap.at[0]! - leap.speed[0]! * ARM_LAG_S;
    const toY = leap.top + PALM_OVER - leap.at[1]! - leap.speed[1]! * ARM_LAG_S;
    const toZ = leap.from[2]! + leap.cos * along - leap.at[2]! - leap.speed[2]! * ARM_LAG_S;
    if (leap.sin * toX + leap.cos * toZ < -GRIP_BEHIND) return false;
    const leans = leap.kind === LEAP.vault;
    const wide = leans ? GRIP_OUT_LEANING : GRIP_OUT;
    for (let side = -1; side <= 1; side += 2) {
      if (side > 0 && (leans || leap.hands === HANDS.one)) break;
      const dx = toX + leap.cos * wide * side;
      const dz = toZ - leap.sin * wide * side;
      solveArm(
        _arm,
        _rot[0]! * dx + _rot[1]! * toY + _rot[2]! * dz - SHOULDER_OUT * side,
        _rot[3]! * dx + _rot[4]! * toY + _rot[5]! * dz - SHOULDER_UP,
        _rot[6]! * dx + _rot[7]! * toY + _rot[8]! * dz,
      );
      const s = side < 0 ? 0 : 1;
      this.aim[GAIT.ARM_L + s] = _arm[ARM.SWING]!;
      this.aim[GAIT.ARM_ROLL_L + s] = _arm[ARM.ROLL]!;
      this.aim[GAIT.ELBOW_L + s] = _arm[ARM.ELBOW]!;
    }
    return true;
  }
}
