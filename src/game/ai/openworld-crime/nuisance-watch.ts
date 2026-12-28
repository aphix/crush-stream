import { hypot2 } from "../../kernel/physics-core.js";
import { ACTIVITY } from "../civilians/civilian-activity.ts";
import { DECISION_HZ, NEVER_TICK, RESIDENT_INT, RESIDENT_INT_STRIDE } from "../civilians/civilian-constants.ts";
import type { CityState } from "../civilians/civilian-state.ts";
import type { CrowdPoses } from "../civilians/crowd-poses.ts";
import { ACT_FLAG, isActing } from "../civilians/society-cues.ts";

/** He looks round this often (s). */
const LOOK_SECONDS = 0.5;
/** Called by a neighbour, he need not see it: he goes by the noise from this far (m). */
const CALLED_METRES = 60;
/** He lets it go on this long (ticks) before he says something. */
const PATIENCE_TICKS = 6;

/** What the watch reads and does: the society's rows, the cops as drawn, whether a free one sees a spot, and the host's word that somebody was sent home. */
type NuisancePorts = {
  readonly state: CityState;
  readonly poses: CrowdPoses;
  readonly cops: CrowdPoses;
  copSees(x: number, z: number): boolean;
  sentHome(resident: number, seconds: number): void;
};

/** Host: whoever plays the fool in the street where a cop sees it, or near one after a neighbour has called, is sent home, once an act. */
export class NuisanceWatch {
  private readonly ports: NuisancePorts;
  /** Per resident, the tick of the act she was last told off for. */
  private readonly toldTick: Int32Array;
  private lookedAt = -Infinity;

  constructor(ports: NuisancePorts) {
    this.ports = ports;
    this.toldTick = new Int32Array(ports.state.capacity).fill(NEVER_TICK);
  }

  step(seconds: number): void {
    if (seconds - this.lookedAt < LOOK_SECONDS) return;
    this.lookedAt = seconds;
    const { state, poses } = this.ports;
    const tick = Math.floor(seconds * DECISION_HZ);
    for (let resident = 0; resident < state.capacity; resident++) {
      const base = resident * RESIDENT_INT_STRIDE;
      if (poses.shown[resident] === 0 || !isActing(state, resident, tick) || state.ints[base + RESIDENT_INT.pathCount] === 0) continue;
      // Phoning for an ambulance is nobody's nuisance.
      if (state.ints[base + RESIDENT_INT.act] === ACTIVITY.phoneCall) continue;
      const began = state.ints[base + RESIDENT_INT.actTick]!;
      if (this.toldTick[resident] === began || tick - began < PATIENCE_TICKS) continue;
      const called = (state.ints[base + RESIDENT_INT.cue]! & ACT_FLAG.complainedOf) !== 0;
      if (!this.ports.copSees(poses.x[resident]!, poses.z[resident]!) && !(called && this.copIsNear(poses.x[resident]!, poses.z[resident]!))) continue;
      this.toldTick[resident] = began;
      this.ports.sentHome(resident, seconds);
    }
  }

  private copIsNear(x: number, z: number): boolean {
    const { cops } = this.ports;
    for (let cop = 0; cop < cops.count; cop++) if (cops.shown[cop] === 1 && hypot2(cops.x[cop]! - x, cops.z[cop]! - z) <= CALLED_METRES) return true;
    return false;
  }
}
