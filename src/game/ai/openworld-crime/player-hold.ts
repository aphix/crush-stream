import { detAtan2, detCos, detSin, hypot2 } from "../../kernel/physics-core.js";
import { wrapPi } from "../../kernel/scalar.ts";
import { ARREST } from "../civilians/civilian-activity.ts";
import { DEED, RUNG } from "./chase-ladder.ts";
import { BUST_REACH, COPS_PER_CASE, CRIME_STEP_SECONDS, FACE_GAP, FOOT_HOLD_REACH, FOOT_HOLD_SPEED, HOLD_HEIGHT } from "./crime-constants.ts";
import { COP_MODE } from "./foot-cops.ts";
import type { FootLaw } from "./foot-law.ts";
import type { FootBody } from "./offence-source.ts";

/** How the cops have hold of a player: not at all, on his feet, or pinned to the ground. */
export const HOLD = { none: 0, standing: 1, ground: 2 } as const;

/** He tears loose of one cop by pulling this long (s); a second pair of hands, or a knee on him, makes that so many times as long. Tuned by feel. */
const TEAR_SECONDS = 0.8;
const TWO_HOLD = 2.2;
const PINNED = 3;
/** A leap is worth so many times its own time of pulling. */
const LEAP_PULLS = 6;
/** The cuffs go on this many times as fast on one who lies: nobody watches a bar for twelve seconds with his face on the street. */
const PINNED_RATE = 2;
/** The cop he shakes off is thrown back to this far (m) from him. */
const SHOVED_TO = 1.9;
/** A cop goes round him this fast (rad/s) and steps in or back this fast (m/s) for his grip, and has it when he is this near (m) his place. */
const ROUND_RATE = 7;
const STEP_IN = 4;
const HAS_GRIP = 0.25;
/** He steps in close only once he is within this far (rad) of the side he takes hold from. */
const AT_SIDE = 0.8;
/** The one who cuffs him stands this far (m) from his middle, this far round (rad) from the way he faces. */
const CUFFS_FROM = hypot2(ARREST.cuffBehind, ARREST.cuffAside);
const CUFFS_ROUND = detAtan2(ARREST.cuffAside, -ARREST.cuffBehind);
/** The second cop has him by the arm, this far (m) off, at his right. */
const AT_ARM = 0.72;
/** Whoever kneels over him does so this far (m) from his middle, his near foot short of his trunk. */
const KNEEL_GAP = 0.7;
/** Brought down he leaves the way he ran, no faster than this (m/s) and so much up, and lies by so long (s) after. */
const FELLED_PACE = 4;
const FELLED_LIFT = 1.5;
const FALLS_SECONDS = 0.8;
/** Torn loose on the ground he has so long (s) to get up before they have him again. */
const UP_SECONDS = 2.6;
/** And so long (s) after that before anybody dives at him again: a good run is his. */
const BREATHER_SECONDS = 6;
/** Farther than this (m) from his cop something else has taken him: a hook, a car. */
const TAKEN_AWAY = 3;

/** The cops' hold of one player on foot: who has him, how long, and how near he is to tearing loose. The host judges when it begins and ends; every peer's copy moves the cops. */
export class PlayerHold {
  kind: number = HOLD.none;
  /** Seconds of the bust hold run so far. */
  heldFor = 0;
  /** The cop who has him, and a second one who helps; -1 for none. */
  readonly hands = Int8Array.of(-1, -1);
  /** The crowd second each of them had got his grip, Infinity while he still steps up. */
  readonly gripAt = Float64Array.of(Infinity, Infinity);
  private torn = 0;
  /** The crowd second until which he is still falling from a cop's dive, whatever his machine says; and until which nobody has a hand on him again. */
  private fallsUntil = -Infinity;
  private looseUntil = -Infinity;
  private readonly law: FootLaw;
  private readonly body: FootBody;
  private readonly bustSeconds: number;
  private readonly actor: number;

  constructor(law: FootLaw, body: FootBody, bustSeconds: number, actor: number) {
    this.law = law;
    this.body = body;
    this.bustSeconds = bustSeconds;
    this.actor = actor;
  }

  /** One grid step of his chase `caseIndex`: the cop who has him in cuffs with it, -1 while nobody has. */
  step(caseIndex: number, seconds: number): number {
    const { body, law } = this;
    if (law.authority) this.dropLost(seconds);
    const nearest = this.nearestCop(caseIndex, -1);
    if (law.authority) this.stepTackles(caseIndex, seconds);
    if (this.kind !== HOLD.none) this.stepHeld(caseIndex, seconds);
    else {
      const gap = nearest < 0 ? Infinity : law.cops.gapTo(nearest, body.x, body.z);
      const slow = body.lies || body.speed < FOOT_HOLD_SPEED;
      this.heldFor = slow && gap <= FOOT_HOLD_REACH ? this.heldFor + CRIME_STEP_SECONDS : 0;
      if (law.authority && slow && !body.armed && gap <= BUST_REACH && seconds >= this.looseUntil && !law.cops.isDazed(nearest, seconds)) this.take(nearest, seconds);
    }
    if (!law.authority || this.heldFor < this.bustSeconds) return -1;
    return this.hands[0]! >= 0 ? this.hands[0]! : nearest;
  }

  /** The cops who run after him dive at him: one who gets him brings him down, and has him there. */
  private stepTackles(caseIndex: number, seconds: number): void {
    const { law, body } = this;
    const mayDive = this.kind === HOLD.none && seconds >= this.looseUntil + BREATHER_SECONDS;
    for (let index = 0; index < COPS_PER_CASE; index++) {
      const cop = law.table.copAt(caseIndex, index);
      if (cop < 0 || !law.tackles.step(cop, body, law.ladder.step[RUNG.player + this.actor]!, mayDive, seconds) || this.kind !== HOLD.none) continue;
      const pace = Math.min(body.speed, FELLED_PACE);
      this.fallsUntil = seconds + FALLS_SECONDS;
      this.take(cop, seconds);
      law.fell(this.actor, body.dirX * pace, FELLED_LIFT, body.dirZ * pace);
    }
  }

  /** Cop `cop` lays hands on him. */
  take(cop: number, seconds: number): void {
    this.end();
    this.kind = this.isDown(seconds) ? HOLD.ground : HOLD.standing;
    this.torn = 0;
    this.seize(0, cop);
    this.law.raiseGrip(this.actor, cop, seconds);
    this.law.engineOf(this.actor)?.held(true);
  }

  /** He shakes them off: they are thrown back, need a moment, and come again. */
  breakLoose(seconds: number): void {
    if (this.kind === HOLD.none) return;
    const { cops } = this.law;
    // Off the ground he needs a moment to get to his feet.
    if (this.kind === HOLD.ground) this.looseUntil = seconds + UP_SECONDS;
    for (let which = 0; which < this.hands.length; which++) {
      const cop = this.hands[which]!;
      if (cop < 0) continue;
      cops.daze(cop, seconds);
      this.shoveBack(cop);
    }
    this.law.ladder.add(RUNG.player + this.actor, DEED.blow);
    this.letGo(seconds);
  }

  /** Nobody has hold of him any more, and the bar is empty. */
  letGo(seconds: number): void {
    if (this.kind === HOLD.none) return;
    this.end();
    this.heldFor = 0;
    this.law.raiseGrip(this.actor, -1, seconds);
    this.law.engineOf(this.actor)?.held(false);
  }

  /** The cops' hands are free again, with nobody told: he is cuffed, or his chase is over. */
  end(): void {
    const { cops } = this.law;
    for (let which = 0; which < this.hands.length; which++) {
      const cop = this.hands[which]!;
      if (cop >= 0 && cops.mode[cop] === COP_MODE.grip) cops.resume(cop);
      this.hands[which] = -1;
      this.gripAt[which] = Infinity;
    }
    this.kind = HOLD.none;
  }

  private seize(which: number, cop: number): void {
    this.hands[which] = cop;
    this.gripAt[which] = Infinity;
    this.law.cops.grip(cop);
  }

  /** The nearest cop of his case on the same floor with free hands who is not `but`, -1 for none. */
  private nearestCop(caseIndex: number, but: number): number {
    const { law, body } = this;
    const { cops, table, walkers } = law;
    let best = -1;
    let bestGap = Infinity;
    for (let index = 0; index < COPS_PER_CASE; index++) {
      const cop = table.copAt(caseIndex, index);
      if (cop < 0 || cop === but || !cops.isAfter(cop) || Math.abs(walkers.y[cop]! - body.feet) > HOLD_HEIGHT) continue;
      const gap = cops.gapTo(cop, body.x, body.z);
      if (gap >= bestGap) continue;
      best = cop;
      bestGap = gap;
    }
    return best;
  }

  /** A cop who was knocked down, or whom he was taken from, has no hold of him; the second then has him alone. */
  private dropLost(seconds: number): void {
    if (this.kind === HOLD.none) return;
    const { cops } = this.law;
    for (let which = this.hands.length - 1; which >= 0; which--) {
      const cop = this.hands[which]!;
      if (cop < 0 || (cops.mode[cop] === COP_MODE.grip && cops.gapTo(cop, this.body.x, this.body.z) <= TAKEN_AWAY)) continue;
      if (cops.mode[cop] === COP_MODE.grip) cops.resume(cop);
      this.hands[which] = which === 0 ? this.hands[1]! : -1;
      this.gripAt[which] = which === 0 ? this.gripAt[1]! : Infinity;
      if (which === 0) this.hands[1] = -1;
    }
    if (this.hands[0]! < 0) this.letGo(seconds);
  }

  private stepHeld(caseIndex: number, seconds: number): void {
    const { body, law, hands } = this;
    const isDown = this.isDown(seconds);
    this.kind = isDown ? HOLD.ground : HOLD.standing;
    this.heldFor += CRIME_STEP_SECONDS * (isDown ? PINNED_RATE : 1);
    const pulls = body.leaps ? LEAP_PULLS : body.strains || (!isDown && body.speed > FOOT_HOLD_SPEED) ? 1 : -1;
    this.torn = Math.max(0, this.torn + pulls * CRIME_STEP_SECONDS);
    if (law.authority && this.torn >= TEAR_SECONDS * (hands[1]! >= 0 ? TWO_HOLD : 1) * (isDown ? PINNED : 1)) {
      this.breakLoose(seconds);
      return;
    }
    if (hands[1]! < 0) {
      const second = this.nearestCop(caseIndex, hands[0]!);
      if (second >= 0 && !law.cops.isDazed(second, seconds) && law.cops.gapTo(second, body.x, body.z) <= BUST_REACH) this.seize(1, second);
    }
    const facing = detAtan2(body.dirX, body.dirZ);
    // Lying he faces the way his head points: they kneel at his sides, the first at the one he is on.
    const side = isDown && detSin(this.bearingOf(hands[0]!) - facing) < 0 ? -Math.PI / 2 : Math.PI / 2;
    this.moveIn(0, facing + (isDown ? side : CUFFS_ROUND), isDown ? KNEEL_GAP : CUFFS_FROM, seconds);
    if (hands[1]! >= 0) this.moveIn(1, facing - side, isDown ? KNEEL_GAP : AT_ARM, seconds);
  }

  private isDown(seconds: number): boolean {
    return this.body.lies || seconds < this.fallsUntil;
  }

  /** The way (rad) cop `cop` is from him. */
  private bearingOf(cop: number): number {
    const { walkers } = this.law;
    return detAtan2(walkers.x[cop]! - this.body.x, walkers.z[cop]! - this.body.z);
  }

  /** One step of the cop with hand `which` on him to his place, `near` m off him on the side `toward` (rad), round him and not through him. */
  private moveIn(which: number, toward: number, near: number, seconds: number): void {
    const { body, law } = this;
    const { walkers, cops } = law;
    const cop = this.hands[which]!;
    cops.aimX[cop] = body.x;
    cops.aimZ[cop] = body.z;
    // Flat on the street from his dive he gets up before he comes near.
    if (law.tackles.divedFor(cop, seconds) !== Infinity) return;
    const from = this.bearingOf(cop);
    const off = wrapPi(toward - from);
    const most = ROUND_RATE * CRIME_STEP_SECONDS;
    const bearing = from + Math.max(-most, Math.min(most, off));
    const gap = cops.gapTo(cop, body.x, body.z);
    const wanted = Math.abs(off) <= AT_SIDE ? near : FACE_GAP;
    const step = STEP_IN * CRIME_STEP_SECONDS;
    const far = gap + Math.max(-step, Math.min(step, wanted - gap));
    const x = body.x + detSin(bearing) * far;
    const z = body.z + detCos(bearing) * far;
    // With his back to a wall they take hold of him from the side they stand on.
    if (walkers.canStep(cop, x, z)) walkers.shift(cop, x, z, CRIME_STEP_SECONDS);
    if (this.gripAt[which] === Infinity && cops.gapTo(cop, body.x, body.z) <= near + HAS_GRIP) this.gripAt[which] = seconds;
  }

  private shoveBack(cop: number): void {
    const { body } = this;
    const { walkers } = this.law;
    const dx = walkers.x[cop]! - body.x;
    const dz = walkers.z[cop]! - body.z;
    const gap = hypot2(dx, dz);
    if (gap === 0) return;
    const x = body.x + (dx / gap) * SHOVED_TO;
    const z = body.z + (dz / gap) * SHOVED_TO;
    if (walkers.canStep(cop, x, z)) walkers.shift(cop, x, z, CRIME_STEP_SECONDS);
  }
}
