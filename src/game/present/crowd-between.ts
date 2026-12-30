import type { CrowdPoses } from "../ai/civilians/crowd-poses.ts";
import { wrapPi } from "../kernel/scalar.ts";

/** Whoever goes further than this (m) in a step was put there: she stays where she stands, or she would slide across the street. */
const PUT_M = 1;
/** The furthest a stride goes on in a step (rad): more, or back, and it was begun anew. */
const STRIDE_STEP = 1;

/**
 * A table of people drawn between its last two sim steps, as the cars are (`PoseBlend`): the sim steps 80 times a second and a screen does not, so drawn where the last step left them runners go by fits
 * and starts. `keep` before each step, `show` before they are drawn, `giveBack` after: the next step starts from its own numbers, bit for bit.
 */
export class CrowdBetween {
  private readonly was: Record<Between, Float32Array>;
  private readonly now: Record<Between, Float32Array>;
  private readonly wasShown: Uint8Array;
  private isShown = false;

  /** For the table `poses`, whose buffers hold the dogs' rows behind the people's. */
  constructor(poses: CrowdPoses) {
    const rows = poses.x.length;
    this.was = blank(rows);
    this.now = blank(rows);
    this.wasShown = new Uint8Array(rows);
  }

  /** `poses` as they stand before a step. */
  keep(poses: CrowdPoses): void {
    copy(poses, this.was);
    this.wasShown.set(poses.shown);
  }

  /** Writes into `poses` where everybody is `share` (0 to 1) of the way through the last step. Who was hidden before it, or put somewhere by it, stays. */
  show(poses: CrowdPoses, share: number): void {
    if (!(share < 1)) return;
    copy(poses, this.now);
    this.isShown = true;
    const { was, now, wasShown } = this;
    const left = 1 - share;
    for (let row = 0; row < wasShown.length; row++) {
      if (wasShown[row] === 0 || poses.shown[row] === 0) continue;
      const x = now.x[row]! - was.x[row]!;
      const z = now.z[row]! - was.z[row]!;
      const up = now.feetY[row]! - was.feetY[row]!;
      if (x * x + z * z + up * up > PUT_M * PUT_M) continue;
      poses.x[row] = now.x[row]! - x * left;
      poses.z[row] = now.z[row]! - z * left;
      poses.feetY[row] = now.feetY[row]! - up * left;
      poses.yaw[row] = now.yaw[row]! - wrapPi(now.yaw[row]! - was.yaw[row]!) * left;
      const stride = now.stride[row]! - was.stride[row]!;
      if (stride > 0 && stride < STRIDE_STEP) poses.stride[row] = now.stride[row]! - stride * left;
    }
  }

  /** `poses` as the last step left them again. */
  giveBack(poses: CrowdPoses): void {
    if (!this.isShown) return;
    this.isShown = false;
    copy(this.now, poses);
  }
}

type Between = "x" | "z" | "yaw" | "stride" | "feetY";

function blank(rows: number): Record<Between, Float32Array> {
  return { x: new Float32Array(rows), z: new Float32Array(rows), yaw: new Float32Array(rows), stride: new Float32Array(rows), feetY: new Float32Array(rows) };
}

function copy(from: Record<Between, Float32Array>, to: Record<Between, Float32Array>): void {
  to.x.set(from.x);
  to.z.set(from.z);
  to.yaw.set(from.yaw);
  to.stride.set(from.stride);
  to.feetY.set(from.feetY);
}
