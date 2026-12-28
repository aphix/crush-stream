import type { RoofBox } from "../world/openworld/openworld-roofs.ts";
import type { RoofSolids } from "../world/openworld/openworld-ways-up.ts";

/** What stands on a roof (and hangs on its walls) is held while its middle is this near the eye (m), and let go past this. */
const HOLD_WITHIN = 24;
const LET_GO_PAST = 30;
/** Somebody whose torso is this high (m) is off the street: nobody below it can touch a landing or a parapet. */
export const OFF_THE_STREET = 2.4;

/** Which roofs' parapets, chimneys and landings the walkers' physics holds: those near the eye while somebody is up off the street, none otherwise. */
export class RoofFloors {
  private readonly roofs: readonly RoofSolids[];
  private readonly held: Uint8Array;
  /** How many are held: with none, and nobody up there, there is nothing to look at. */
  private count = 0;

  constructor(roofs: readonly RoofSolids[]) {
    this.roofs = roofs;
    this.held = new Uint8Array(roofs.length);
  }

  /** Whether what is held changed. */
  update(eyeX: number, eyeZ: number, high: boolean): boolean {
    if (!high && this.count === 0) return false;
    let changed = false;
    for (let at = 0; at < this.roofs.length; at++) {
      const { roof } = this.roofs[at]!;
      const dx = roof.x - eyeX;
      const dz = roof.z - eyeZ;
      const reach = this.held[at] === 1 ? LET_GO_PAST : HOLD_WITHIN;
      const hold = high && dx * dx + dz * dz < reach * reach ? 1 : 0;
      if (hold === this.held[at]) continue;
      this.held[at] = hold;
      this.count += hold === 1 ? 1 : -1;
      changed = true;
    }
    return changed;
  }

  boxes(): RoofBox[] {
    return this.roofs.flatMap((each, at) => (this.held[at] === 1 ? each.boxes : []));
  }
}
