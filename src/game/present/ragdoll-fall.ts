import type { World } from "@dimforge/rapier3d-simd";
import { detSin } from "../kernel/physics-core.js";
import type { Doll } from "./ragdoll-body.ts";
import { GAIT } from "./walker-gait.ts";
import { HIP_L, MOTOR_FLOOR, MOTORS, turnDampingShare, turnShare } from "./walker-motors.ts";

/** A limb motor's stiffness and damping as shares of the get-up's (`MOTORS`): while he braces, and once he has let go. */
type Muscle = { brace: readonly [stiffness: number, damping: number]; limp: readonly [stiffness: number, damping: number] };
/** Every joint alike, so that he comes to rest and stays there. */
const LIMP: Muscle["limp"] = [0.08, 0.08];
const ARM_MUSCLE: Muscle = { brace: [2.5, 1.4], limp: LIMP };
const LEG_MUSCLE: Muscle = { brace: [0.12, 0.3], limp: LIMP };
const NECK_MUSCLE: Muscle = { brace: [1, 0.5], limp: LIMP };
/** `JOINTS`: the neck is the first, the arms the next four (`MotorRow.arm`), then the hips, knees and ankles. */
const muscleOf = (row: (typeof MOTORS)[number]): Muscle => (row.arm ? ARM_MUSCLE : row.joint >= HIP_L ? LEG_MUSCLE : NECK_MUSCLE);
const BRACE_STIFFNESS = Float64Array.from(MOTORS, (row) => row.stiffness * muscleOf(row).brace[0]);
const BRACE_DAMPING = Float64Array.from(MOTORS, (row) => row.damping * muscleOf(row).brace[1]);
const LIMP_STIFFNESS = Float64Array.from(MOTORS, (row) => row.stiffness * muscleOf(row).limp[0]);
const LIMP_DAMPING = Float64Array.from(MOTORS, (row) => row.damping * muscleOf(row).limp[1]);

/** The brace comes up over this long (s), ends when his torso or his head is this near the ground (m) or after this long at most (s), and is let go at this rate (1/s). */
const BRACE_RISE = 0.12;
const BRACE_UNTIL = 0.24;
const HEAD_DOWN = 0.18;
const BRACE_LONGEST = 1.1;
const LET_GO_RATE = 10;
/** Thrown faster than this (m/s) he braces less, and at the second speed only by the least share: the hit has him. */
const DAZED_FROM = 4;
const DAZED_AT = 14;
const DAZED_SHARE = 0.25;
/** He reaches for the ground where it will be this much later (s) at the rate he is turning. */
const LOOK_AHEAD = 0.2;
/** Under this much hold he has let go: the motors stay as they were last set. */
const LET_GO = 0.01;

/** This high (m, his torso's centre) over the ground and higher he does not brace for it yet: he wheels his arms at this rate (rad/s) by this much (rad). */
const WHEELS_FROM = 2.2;
const WHEEL_RATE = 9;
const WHEEL_BY = 0.45;

/** The head's height in `Doll.cur`. */
const HEAD_Y = 8;

const clamp = (value: number, low: number, high: number): number => Math.max(low, Math.min(high, value));

/** How somebody holds his limbs on a long way down, `clock` s into it, into `pose` (rad, `GAIT` order): his arms out and wheeling, his knees loose. */
export function wheel(pose: Float64Array, clock: number): void {
  const swing = WHEEL_BY * detSin(WHEEL_RATE * clock);
  pose[GAIT.HIP_L] = -0.6;
  pose[GAIT.KNEE_L] = 1;
  pose[GAIT.HIP_R] = -0.15;
  pose[GAIT.KNEE_R] = 0.6;
  pose[GAIT.ROLL_L] = -0.05;
  pose[GAIT.ROLL_R] = 0.05;
  pose[GAIT.ANKLE_L] = pose[GAIT.ANKLE_R] = 0.3;
  pose[GAIT.ARM_L] = swing - 0.6;
  pose[GAIT.ARM_R] = -swing - 0.6;
  pose[GAIT.ARM_ROLL_L] = -1;
  pose[GAIT.ARM_ROLL_R] = 1;
  pose[GAIT.ELBOW_L] = pose[GAIT.ELBOW_R] = -0.5;
}

/**
 * How a dummy who was on his feet goes down: he puts his arms out to where the ground comes from (ahead, behind him or to that side), keeps his head off it, his hips and knees giving; then the muscles let go and he lies
 * with his limbs where they fell. Only his own joints' motors: who falls, when and where to is the throw's or the walker's.
 */
export class Fall {
  /** Still being driven: from `begin` till he has let go. */
  active = false;
  private readonly pose = new Float64Array(GAIT.COUNT);
  private age = 0;
  /** How long (s) he has wheeled his arms on a long way down; 0 when he does not. */
  private wheeled = 0;
  private hold = 0;
  private letGo = false;
  private thrownAt = 0;
  /** The ground's direction last frame along his side (+x), up and chest (+z) axes. */
  private sideWas = 0;
  private chestWas = 0;
  /** Turns over from fall to fall: which leg and arm lie bent the more. */
  private bentSide = 1;

  /** `cold`: a blow to the head has put him out, and he goes down without bracing. `wheeled`: he has wheeled his arms this long (s) in the air, and goes on till the ground is near. */
  begin(cold = false, wheeled = 0): void {
    this.active = true;
    this.wheeled = wheeled;
    this.age = this.hold = this.thrownAt = 0;
    this.letGo = cold;
    this.bentSide = -this.bentSide;
  }

  end(): void {
    this.active = false;
  }

  /** One frame of `dt` s, his torso's centre `above` m over the ground: every motor's target and strength. */
  drive(world: World, doll: Doll, dt: number, above: number): void {
    if (this.wheeled > 0 && above > WHEELS_FROM) {
      this.wheeled += dt;
      this.hold = Math.min(1, this.hold + dt / BRACE_RISE);
      wheel(this.pose, this.wheeled);
      this.pull(world, doll);
      return;
    }
    this.wheeled = 0;
    const cur = doll.cur;
    const x = cur[3]!;
    const y = cur[4]!;
    const z = cur[5]!;
    const w = cur[6]!;
    const side = -2 * (x * y + w * z);
    const chest = -2 * (y * z - w * x);
    const turning = this.age > 0 ? LOOK_AHEAD / dt : 0;
    const toSide = clamp(side + (side - this.sideWas) * turning, -1, 1);
    const toChest = clamp(chest + (chest - this.chestWas) * turning, -1, 1);
    this.sideWas = side;
    this.chestWas = chest;
    this.age += dt;
    if (this.age < BRACE_RISE) this.thrownAt = Math.max(this.thrownAt, doll.speed);
    if (above < BRACE_UNTIL * doll.size || above + cur[HEAD_Y]! - cur[1]! < HEAD_DOWN * doll.size || this.age > BRACE_LONGEST) this.letGo = true;
    const dazed = 1 - (1 - DAZED_SHARE) * clamp((this.thrownAt - DAZED_FROM) / (DAZED_AT - DAZED_FROM), 0, 1);
    if (this.letGo) this.hold *= Math.exp(-LET_GO_RATE * dt);
    else this.hold = dazed * Math.min(1, this.age / BRACE_RISE);
    this.aim(this.letGo, toSide, toChest);
    this.pull(world, doll);
    if (this.letGo && this.hold < LET_GO) this.active = false;
  }

  /** Every motor to its target, as strongly as he holds. */
  private pull(world: World, doll: Doll): void {
    const raw = world.impulseJoints.raw;
    const turn = turnShare(doll.size);
    const ease = turnDampingShare(doll.size);
    for (let i = 0; i < MOTORS.length; i++) {
      const row = MOTORS[i]!;
      const stiffness = LIMP_STIFFNESS[i]! + (BRACE_STIFFNESS[i]! - LIMP_STIFFNESS[i]!) * this.hold;
      const damping = LIMP_DAMPING[i]! + (BRACE_DAMPING[i]! - LIMP_DAMPING[i]!) * this.hold;
      raw.jointConfigureMotor(doll.joints[row.joint]!.handle, row.axis, row.target < 0 ? 0 : this.pose[row.target]!, 0, Math.max(MOTOR_FLOOR, stiffness) * turn, Math.max(MOTOR_FLOOR, damping) * ease);
    }
  }

  /** The pose (rad, `GAIT` order) for ground coming from `toSide` (+1: his +x side) and `toChest` (+1: he goes down on his face, -1: on his back). */
  private aim(lying: boolean, toSide: number, toChest: number): void {
    const pose = this.pose;
    const onFace = Math.max(0, toChest);
    const onBack = Math.max(0, -toChest);
    for (let s = 0; s < 2; s++) {
      const outward = s === 0 ? -1 : 1;
      const under = Math.max(0, toSide * outward);
      const over = Math.max(0, -toSide * outward);
      const more = outward === this.bentSide ? 1 : 0;
      // Ahead of him, behind him, out to the side he falls to; the other arm comes across. On his face the arms slide out ahead and apart, so he is not left propped on his elbows.
      pose[GAIT.ARM_L + s] = lying ? 0.1 * onBack - (2 + 0.4 * more) * onFace - 0.15 * over : 0.95 * onBack - 1.6 * onFace - 0.7 * over - 0.25 * under;
      pose[GAIT.ARM_ROLL_L + s] = outward * (lying ? 0.3 + 0.25 * more + 0.4 * onFace : 0.22 + 0.45 * onBack + 0.95 * under - 0.35 * over);
      pose[GAIT.ELBOW_L + s] = lying ? -0.35 - 0.5 * more * (1 - onFace) : -0.45 - 0.1 * onBack + 0.1 * onFace;
      pose[GAIT.HIP_L + s] = lying ? -0.06 - 0.24 * more : -0.15 - 0.6 * onBack - 0.25 * more;
      pose[GAIT.ROLL_L + s] = outward * (lying ? 0.14 : 0.08);
      pose[GAIT.KNEE_L + s] = lying ? 0.12 + 0.35 * more : 0.3 + 0.35 * onBack + 0.2 * onFace + 0.3 * more;
      pose[GAIT.ANKLE_L + s] = 0.25;
    }
    pose[GAIT.ARM_TURN_R] = 0;
    // The head up off the ground ahead, the chin in going backwards; lying on his face it is turned to a side.
    pose[GAIT.NECK_NOD] = lying ? 0 : 0.6 * onBack - 0.55 * onFace;
    pose[GAIT.NECK_TURN] = lying ? this.bentSide * (0.2 + 0.5 * onFace) : 0;
  }
}
