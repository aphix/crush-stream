import * as THREE from "three";
import { ACTIVITY, ACTIVITY_OPEN_ENDED, ACTIVITY_SECONDS } from "../ai/civilians/civilian-activity.ts";
import { STRIDE_RADIANS_PER_METRE } from "../ai/civilians/civilian-crowd-constants.ts";
import { hypot2 } from "../kernel/physics-core.js";
import type { RagdollSystem } from "../present/engine-ragdoll.ts";
import { Pace } from "./onfoot-figure.ts";
import type { FigurePose } from "./openworld-players.ts";

/** He has stood this long (s) with nothing asked of him before he stands easy. Tuned by feel. */
const EASY_AFTER_S = 7;
/** Asked to move, he is back in his own body this long (s) after. */
const BACK_S = 0.3;
/** What he does with the time, over and over, and for how long (s). */
const ROUND = [
  { activity: ACTIVITY.idle, seconds: 21 },
  { activity: ACTIVITY.handsInPockets, seconds: 14 },
  { activity: ACTIVITY.checkWatch, seconds: ACTIVITY_SECONDS.checkWatch },
  { activity: ACTIVITY.idle, seconds: 33 },
  { activity: ACTIVITY.stretch, seconds: ACTIVITY_SECONDS.stretch },
] as const;

/** What it asks of the ragdolls: where his walker is and how it stands, and whether it is drawn. */
type RestBody = Pick<RagdollSystem, "walkerTorso" | "showWalker"> & { walker: Pick<RagdollSystem["walker"], "state" | "facing"> & { floor: { readonly level: number } } };

const _torso = new THREE.Vector3();

/** His figure while he stands about: drawn where his walker stands and wherever it goes until he is back in it. The walker is under it all the while, so his controls, hits and camera are what they were. */
export class OnFootRest {
  readonly pose: FigurePose = { x: 0, z: 0, yaw: 0, stride: 0, speed: 0, feetY: 0, surfaceY: 0, activity: ACTIVITY.none, clock: 0, left: ACTIVITY_OPEN_ENDED, held: 0, use: 0, look: 0 };
  drawn = false;
  private readonly pace = new Pace();
  private stoodFor = 0;
  private at = 0;
  private isLeaving = false;

  /** A frame; `isIdle`: he is on his feet in one place, and neither his hands nor his feet are asked for anything. */
  frame(dt: number, isIdle: boolean, ragdolls: RestBody): void {
    this.stoodFor = isIdle ? this.stoodFor + dt : 0;
    if (!this.drawn && this.stoodFor < EASY_AFTER_S) return;
    if (ragdolls.walker.state !== "stand" || !ragdolls.walkerTorso(_torso)) {
      this.end(ragdolls);
      return;
    }
    if (!this.drawn) this.begin(ragdolls);
    const { pose } = this;
    const moved = hypot2(_torso.x - pose.x, _torso.z - pose.z);
    if (isIdle) this.pace.stand();
    pose.speed = isIdle ? 0 : this.pace.after(moved, dt);
    if (!isIdle) pose.stride += moved * STRIDE_RADIANS_PER_METRE;
    this.standAt(ragdolls);
    pose.clock += dt;
    pose.left -= dt;
    if (!isIdle && !this.isLeaving) {
      this.isLeaving = true;
      pose.left = Math.min(pose.left, BACK_S);
    }
    if (pose.left > 0) return;
    if (this.isLeaving) this.end(ragdolls);
    else this.goOn();
  }

  /** It is over this instant: his own body is drawn. */
  end(ragdolls: RestBody): void {
    this.stoodFor = 0;
    if (!this.drawn) return;
    this.drawn = false;
    ragdolls.showWalker(true);
  }

  private begin(ragdolls: RestBody): void {
    this.drawn = true;
    this.isLeaving = false;
    this.at = ROUND.length - 1;
    this.pose.stride = 0;
    this.standAt(ragdolls);
    this.goOn();
    ragdolls.showWalker(false);
  }

  private standAt(ragdolls: RestBody): void {
    const { pose } = this;
    pose.x = _torso.x;
    pose.z = _torso.z;
    pose.yaw = ragdolls.walker.facing;
    // Over the floor his walker stands on (a stoop, a bonnet and a crate are none of the street's) as it is drawn, or he would hop as the one takes the other's place; both are drawn up on the street from there.
    pose.feetY = ragdolls.walker.floor.level;
  }

  private goOn(): void {
    this.at = (this.at + 1) % ROUND.length;
    const { activity, seconds } = ROUND[this.at]!;
    this.pose.activity = activity;
    this.pose.clock = 0;
    this.pose.left = seconds;
  }
}
