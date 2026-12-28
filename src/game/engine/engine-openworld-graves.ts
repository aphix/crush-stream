import type { CityState } from "../ai/civilians/civilian-state.ts";
import { stoneStands } from "../ai/civilians/society-funerals.ts";
import { GRAVE_MAX } from "../world/openworld/graveyard.ts";

/** Told of each stone that has gone up or is not there, once a change: every machine finds it in its own city's graves. */
type StoneListener = (grave: number, stands: boolean) => void;

const UNTOLD = -1;

/** The graveyard's stones for the physics: a new grave's is solid from the end of its funeral on, as it is drawn, and a spot with no grave holds nothing up. */
export class HeadstoneSolids {
  private readonly told = new Int8Array(GRAVE_MAX).fill(UNTOLD);
  private readonly tell: StoneListener;

  constructor(tell: StoneListener) {
    this.tell = tell;
  }

  /** Once a frame, at decision tick `tick`. */
  update(state: CityState, tick: number): void {
    for (let grave = 0; grave < GRAVE_MAX; grave++) {
      const stands = stoneStands(state, grave, tick);
      if (this.told[grave] === Number(stands)) continue;
      this.told[grave] = Number(stands);
      this.tell(grave, stands);
    }
  }
}
