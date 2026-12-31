import type { CivilianCrowd } from "../ai/civilians/civilian-crowd.ts";
import { residentFirstName } from "../ai/civilians/civilian-mood.ts";
import { type Nerve, nerveOf, outLine } from "../ai/civilians/driver-nerve.ts";
import { OUT_HOW } from "../ai/civilians/out-of-car.ts";
import type { FootHud } from "../hud/hud-store.ts";
import { hypot2 } from "../kernel/physics-core.js";

/** A cry that somebody answers stays this long (s) before the answer. */
const CRY_S = 1.8;
/** What somebody calls out stays this long (s), is heard this far (m) and only as it happens (s). */
const SHOUT_S = 4;
const EARSHOT_M = 14;
const FRESH_S = 3;

const _nerve: Nerve = { aggression: 0, neuroticism: 0, thrill: 0, strength: 0 };

/** What people in the street call out to this machine's player, on foot or in a car: whoever comes out of a car near him says what she thinks of it, and a driver he sat down beside what he will do. */
export class StreetShouts {
  said: FootHud["said"] = null;
  private left = 0;
  private answer: FootHud["said"] = null;
  private heard = 0;

  /** Once a frame, with this player at (x, z). */
  frame(dt: number, crowd: CivilianCrowd | null, x: number, z: number): void {
    this.left -= dt;
    if (this.left <= 0) {
      this.said = this.answer;
      this.answer = null;
      if (this.said !== null) this.left = SHOUT_S;
    }
    if (crowd === null) return;
    const outs = crowd.state.outOfCars;
    if (outs.heard === this.heard) return;
    this.heard = outs.heard;
    const resident = outs.newest;
    if (resident < 0 || outs.how[resident] === OUT_HOW.fell || outs.how[resident] === OUT_HOW.work || crowd.crowdSeconds - outs.second[resident]! > FRESH_S || hypot2(outs.x[resident]! - x, outs.z[resident]! - z) > EARSHOT_M) return;
    this.say(residentFirstName(crowd.state, resident), outLine(nerveOf(crowd.state, resident, false, _nerve), outs.how[resident] === OUT_HOW.pulled));
  }

  /** `answer`: what somebody else says to it. */
  say(name: string, line: string, answer: FootHud["said"] = null): void {
    this.said = { name, line };
    this.left = answer === null ? SHOUT_S : CRY_S;
    this.answer = answer;
  }

  hush(): void {
    this.answer = null;
    this.said = null;
  }
}
