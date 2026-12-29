import { hypot2 } from "../../kernel/physics-core.js";
import { ACTIVITY_SECONDS } from "../civilians/civilian-activity.ts";
import { CHASE_STEP } from "./chase-ladder.ts";
import { CRIME_STEP_SECONDS, FOOT_COP_COUNT, HOLD_HEIGHT } from "./crime-constants.ts";
import { COP_MODE, type FootCops } from "./foot-cops.ts";
import type { FootWalkers } from "./foot-walkers.ts";
import type { FootBody } from "./offence-source.ts";

/** Only somebody who runs is tackled: faster than this (m/s). */
const RUNS_SPEED = 2.5;
/** A cop this near (m) behind him, or at his side, for so long (s) dives at him; one of several, or late in a chase, sooner. Tuned by feel. */
const DIVE_FROM = 2.2;
const CLOSE_SECONDS = 0.6;
const CLOSE_BACKED_SECONDS = 0.3;
/** The same cop does not dive again for this long (s). */
const AGAIN_SECONDS = 7;
/** He flies this fast (m/s) this long (s), and has him when he is this near (m). A man at a sprint is out of reach of it. */
const DIVE_SPEED = 7.5;
const DIVE_SECONDS = 0.4;
const DIVE_REACH = 0.8;
/** The dive and his getting up off the street, and a while longer when he has hold of nobody. */
const DOWN_SECONDS = ACTIVITY_SECONDS.tackle;

/** The cops' dives at a player who runs from them. The host judges them; everybody sees them by the cops' poses. */
export class CopTackles {
  private readonly cops: FootCops;
  private readonly walkers: FootWalkers;
  private readonly closeFor = new Float64Array(FOOT_COP_COUNT);
  private readonly divedAt = new Float64Array(FOOT_COP_COUNT).fill(-Infinity);
  /** The way each dives (a unit vector). */
  private readonly toX = new Float64Array(FOOT_COP_COUNT);
  private readonly toZ = new Float64Array(FOOT_COP_COUNT);

  constructor(cops: FootCops, walkers: FootWalkers) {
    this.cops = cops;
    this.walkers = walkers;
  }

  /** How long (s) ago cop `cop` dived, Infinity once he is on his feet again. */
  divedFor(cop: number, seconds: number): number {
    const since = seconds - this.divedAt[cop]!;
    return since < DOWN_SECONDS ? since : Infinity;
  }

  /** One grid step of cop `cop`, who is after the player of `body` on step `chase` of the ladder: true when he brings him down. `mayDive`: nobody has the player, and it is not too soon after the last time. */
  step(cop: number, body: FootBody, chase: number, mayDive: boolean, seconds: number): boolean {
    if (this.cops.mode[cop] === COP_MODE.tackle) return this.dive(cop, body, seconds);
    this.closeFor[cop] = mayDive && this.isClose(cop, body) ? this.closeFor[cop]! + CRIME_STEP_SECONDS : 0;
    if (this.closeFor[cop]! < (chase >= CHASE_STEP.backup ? CLOSE_BACKED_SECONDS : CLOSE_SECONDS) || seconds - this.divedAt[cop]! < AGAIN_SECONDS) return false;
    this.takeOff(cop, body, seconds);
    return false;
  }

  private isClose(cop: number, body: FootBody): boolean {
    const { cops, walkers } = this;
    if (cops.mode[cop] !== COP_MODE.respond || body.lies || body.armed || body.speed < RUNS_SPEED || Math.abs(walkers.y[cop]! - body.feet) > HOLD_HEIGHT) return false;
    const ahead = (walkers.x[cop]! - body.x) * body.dirX + (walkers.z[cop]! - body.z) * body.dirZ;
    return ahead <= 0 && cops.gapTo(cop, body.x, body.z) <= DIVE_FROM;
  }

  /** He goes for where the runner is by the time he gets there, if the runner keeps on. */
  private takeOff(cop: number, body: FootBody, seconds: number): void {
    const { walkers } = this;
    const gap = this.cops.gapTo(cop, body.x, body.z);
    const flies = Math.min(DIVE_SECONDS, gap / Math.max(1, DIVE_SPEED - body.speed));
    const dx = body.x + body.dirX * body.speed * flies - walkers.x[cop]!;
    const dz = body.z + body.dirZ * body.speed * flies - walkers.z[cop]!;
    const far = Math.max(1e-6, hypot2(dx, dz));
    this.toX[cop] = dx / far;
    this.toZ[cop] = dz / far;
    this.divedAt[cop] = seconds;
    this.closeFor[cop] = 0;
    this.cops.tackle(cop);
  }

  private dive(cop: number, body: FootBody, seconds: number): boolean {
    const { cops, walkers } = this;
    const since = seconds - this.divedAt[cop]!;
    if (since >= DOWN_SECONDS) cops.resume(cop);
    if (since > DIVE_SECONDS) return false;
    const x = walkers.x[cop]! + this.toX[cop]! * DIVE_SPEED * CRIME_STEP_SECONDS;
    const z = walkers.z[cop]! + this.toZ[cop]! * DIVE_SPEED * CRIME_STEP_SECONDS;
    if (walkers.straightClear(walkers.x[cop]!, walkers.z[cop]!, x, z)) walkers.shift(cop, x, z, CRIME_STEP_SECONDS);
    cops.aimX[cop] = x + this.toX[cop]!;
    cops.aimZ[cop] = z + this.toZ[cop]!;
    // Whoever is in the air is dived under.
    return !body.leaps && !body.lies && Math.abs(walkers.y[cop]! - body.feet) <= HOLD_HEIGHT && cops.gapTo(cop, body.x, body.z) <= DIVE_REACH;
  }
}
