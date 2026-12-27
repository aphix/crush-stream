import { SIP } from "../present/civilian-anim-rig.ts";
import { raisedAt } from "../present/hand-grips.ts";
import { HELD_ITEMS } from "../world/openworld/held-items.ts";

const SIP_S: number = HELD_ITEMS.cup.useSeconds;

/** A player's right hand on a cup, and taking it to his mouth. */
export class CupGrip {
  held = false;
  private sipFor = SIP_S;

  frame(dt: number): void {
    this.sipFor = Math.min(SIP_S, this.sipFor + dt);
  }

  take(): void {
    this.held = true;
    this.sipFor = SIP_S;
  }

  drop(): void {
    this.held = false;
  }

  /** The cup is on its way to his mouth, at it or on its way down. */
  get sipping(): boolean {
    return this.sipFor < SIP_S;
  }

  raise(): void {
    this.sipFor = 0;
  }

  /** How far through a sip he is (`CrowdPoses.use`). */
  use(): number {
    return this.sipping ? this.sipFor / SIP_S : 0;
  }

  /** How he holds it, for his arm: 0 no cup, 1 in his hand, to 2 at his mouth. */
  grip(): number {
    return this.held ? 1 + raisedAt(this.use()) : 0;
  }

  /** How far (rad) the cup is tipped to his mouth. */
  tilt(): number {
    return SIP.tilt * raisedAt(this.use()) ** 2;
  }
}
