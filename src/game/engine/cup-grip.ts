import { SIP } from "../present/civilian-anim-rig.ts";
import { smoothstep } from "../present/walker-math.ts";

/** A sip takes these seconds up, at the mouth and down again. Tuned by feel. */
const SIP_UP = 0.3;
const SIP_HELD = 0.5;
const SIP_DOWN = 0.4;
const SIP_S = SIP_UP + SIP_HELD + SIP_DOWN;
/** The hand closes round a new cup over this long (s). */
const GRIP_S = 0.35;

/** A player's right hand on a cup: closing round it, and taking it to his mouth. */
export class CupGrip {
  held = false;
  private sipFor = SIP_S;
  private heldFor = 0;

  frame(dt: number): void {
    this.sipFor = Math.min(SIP_S, this.sipFor + dt);
    this.heldFor += dt;
  }

  take(): void {
    this.held = true;
    this.sipFor = SIP_S;
    this.heldFor = 0;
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

  /** How he holds it, for his arm: 0 no cup, to 1 as his hand closes on it, to 2 at his mouth. */
  grip(): number {
    return this.held ? Math.min(1, this.heldFor / GRIP_S) + this.raised() : 0;
  }

  /** How far (rad) the cup is tipped to his mouth. */
  tilt(): number {
    return SIP.tilt * this.raised() ** 2;
  }

  private raised(): number {
    const down = SIP_S - this.sipFor;
    return smoothstep(Math.max(0, Math.min(1, this.sipFor / SIP_UP, down / SIP_DOWN)));
  }
}
