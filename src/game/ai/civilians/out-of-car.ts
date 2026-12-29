import { detAtan2, hypot2 } from "../../kernel/physics-core.js";
import { ACTIVITY, ACTIVITY_SECONDS } from "./civilian-activity.ts";
import { DECISION_HZ } from "./civilian-constants.ts";
import type { CityState } from "./civilian-state.ts";
import type { ActivityReading } from "./society-activity.ts";

/** How somebody comes out of a car (`OpenWorldDirector.putOut`): hauled out by a player, out by herself and away, or fallen out (shot). `work`: out of no car, but from repairs in the street (`CityWorks.comeOff`). */
export const OUT_HOW = { pulled: 0, fled: 1, fell: 2, work: 3 } as const;

/** One who was hauled out is on the ground, and gets up, for this long (s); one who gave the car up by herself stands with her hands in the air for this long. */
const HAULED_SECONDS = 2.4;
const GIVES_UP_SECONDS = 1.4;
/** She backs off no slower than this (m/s): one who is at the sidewalk before her row says where she goes waits there. */
const LEAST_PACE = 1.3;

/** The people who came out of a car and whose rows do not say so yet: from the moment it happened to the event's reaction tick, on every machine the same (`queueEvents`). */
export class OutOfCars {
  /** The crowd second it happened, the tick from which her row knows, where it was (m), the walk node she makes for and `OUT_HOW`. */
  readonly second: Float64Array;
  readonly untilTick: Int32Array;
  readonly x: Float32Array;
  readonly z: Float32Array;
  readonly node: Int32Array;
  readonly how: Uint8Array;
  /** Whoever this machine heard of last, and how many it has heard of. */
  newest = -1;
  heard = 0;

  constructor(capacity: number) {
    this.second = new Float64Array(capacity);
    this.untilTick = new Int32Array(capacity);
    this.x = new Float32Array(capacity);
    this.z = new Float32Array(capacity);
    this.node = new Int32Array(capacity);
    this.how = new Uint8Array(capacity);
  }
}

/** Whether `resident` has come out of a car and her row, which has her in it, does not say so yet at crowd second `seconds`. */
export function isOutOfCar(state: CityState, resident: number, seconds: number): boolean {
  return seconds * DECISION_HZ < state.outOfCars.untilTick[resident]! && seconds >= state.outOfCars.second[resident]!;
}

/** `resident` beside the car she came out of (`isOutOfCar`): on the ground and up again, or with her hands up, and then to the walk node her leg starts from. */
export function readOutOfCar(state: CityState, resident: number, seconds: number, out: ActivityReading): void {
  const outs = state.outOfCars;
  const { nodeX, nodeZ } = state.map.graph;
  const node = outs.node[resident]!;
  const wayX = nodeX[node]! - outs.x[resident]!;
  const wayZ = nodeZ[node]! - outs.z[resident]!;
  const far = hypot2(wayX, wayZ);
  const since = seconds - outs.second[resident]!;
  const hauled = outs.how[resident] === OUT_HOW.pulled;
  const worked = outs.how[resident] === OUT_HOW.work;
  const stands = worked ? 0 : hauled ? HAULED_SECONDS : GIVES_UP_SECONDS;
  const pace = Math.max(LEAST_PACE, far / (outs.untilTick[resident]! / DECISION_HZ - outs.second[resident]! - stands));
  const walked = Math.min(far, Math.max(0, since - stands) * pace);
  const share = far > 0 ? walked / far : 0;
  out.placed = true;
  out.x = outs.x[resident]! + wayX * share;
  out.z = outs.z[resident]! + wayZ * share;
  if (walked > 0 && walked < far) {
    out.yaw = detAtan2(wayX, wayZ);
    out.speed = pace;
    out.walked = walked;
    return;
  }
  // Facing the car, and whoever is at it, until she goes and once she is clear of it; from repairs on the way she goes.
  out.yaw = worked ? detAtan2(wayX, wayZ) : detAtan2(-wayX, -wayZ);
  const lasts = hauled ? ACTIVITY_SECONDS.recoil : GIVES_UP_SECONDS;
  if (worked || since >= lasts) return;
  out.code = hauled ? ACTIVITY.recoil : ACTIVITY.handsUp;
  out.sinceSeconds = since;
  out.leftSeconds = lasts - since;
}
