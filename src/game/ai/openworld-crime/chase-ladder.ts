import { PLAYER_ACTORS } from "../civilians/civilian-constants.ts";
import { MAX_CASES, MAX_PATROL_CARS } from "./crime-constants.ts";

/**
 * How far the police go after somebody who runs, on foot or in a car: one cop on foot (one patrol car after a driver); a second cop and a patrol car (a second car after a driver); two police cars that work as a pack;
 * every police car there is, hunting as Survival's pack does.
 */
export const CHASE_STEP = { none: 0, alone: 1, backup: 2, pack: 3, hunt: 4 } as const;

/** Seconds in sight of the police from which each step is on. Tuned by feel: a run round the block stays with one or two cops, one that lasts over a minute has the whole force out. */
const STEP_FROM = [0, 0, 15, 40, 75] as const;
/** Out of everybody's sight this long (s), a chase comes down one step; from the last one it is over. One with backup on the way is lost after 18 s in all, less than a cop who was put down needs to get up. */
const HIDE_SECONDS = [0, 10, 8, 8, 8] as const;

/** What somebody chased does on the way counts as so many seconds of chase. */
export const DEED = { shot: 6, blow: 8, hurt: 15, copDown: 30 } as const;

/** What the police are after a player for, the graver the higher; 0: not known. */
export const WHY = { unknown: 0, redLight: 1, knockedOver: 2, struck: 3, stole: 4, inCopCar: 5, downed: 6, ranOver: 7, fired: 8, cop: 9, brokeOut: 10 } as const;
/** Each in the words he reads: short enough for a phone's strip. */
export const WHY_TEXT = ["", "you ran a red light", "you knocked somebody over", "you hit somebody", "you took somebody's car", "you got into a police car", "you knocked somebody down", "you ran people over", "you fired a gun", "you attacked a cop", "you broke out"] as const;

/** Whose chase a rung is: a player's (by actor, on foot or in a car), a foot case's suspect's, a resident's at the wheel. */
export const RUNG = { player: 0, foot: PLAYER_ACTORS, driver: PLAYER_ACTORS + MAX_CASES } as const;
export const DRIVER_RUNGS = MAX_PATROL_CARS;
const RUNGS = RUNG.driver + DRIVER_RUNGS;

function stepAt(heat: number): number {
  let step: number = CHASE_STEP.alone;
  while (step < CHASE_STEP.hunt && heat >= STEP_FROM[step + 1]!) step++;
  return step;
}

/** The step each chase is on. It goes up with the seconds the police have the one they chase in sight and with what he does (`DEED`), and comes down a step at a time while nobody sees him. */
export class ChaseLadder {
  readonly step = new Uint8Array(RUNGS);
  /** The highest step any chase has been on, for the diary. */
  readonly highest = new Uint8Array(RUNGS);
  /** What each chase is for (`WHY`): kept when it is over, for whoever was caught. */
  readonly why = new Uint8Array(RUNGS);
  private readonly heat = new Float64Array(RUNGS);
  private readonly unseen = new Float64Array(RUNGS);

  /** The one of `rung` did `why`: said before the chase it opens, or on the way, where only something graver counts. */
  blame(rung: number, why: number): void {
    this.why[rung] = this.step[rung] === CHASE_STEP.none ? why : Math.max(this.why[rung]!, why);
  }

  /** The chase of `rung` is on, on step `step` at least; `grace`: the police know of him but have so long (s) to get him in sight. */
  open(rung: number, step: number, grace = 0): void {
    if (this.step[rung]! >= step) return;
    this.heat[rung] = STEP_FROM[step]!;
    this.unseen[rung] = -grace;
    this.climb(rung, step);
  }

  /** He did something on the way worth `seconds` of chase; nothing when nobody is after him. */
  add(rung: number, seconds: number): void {
    if (this.step[rung] === CHASE_STEP.none) return;
    this.heat[rung]! += seconds;
    this.climb(rung, Math.max(this.step[rung]!, stepAt(this.heat[rung]!)));
  }

  /** `dt` s more of the chase, him in sight of any police or not; false once it is over: lost. */
  tick(rung: number, seen: boolean, dt: number): boolean {
    const step = this.step[rung]!;
    if (step === CHASE_STEP.none) return false;
    if (seen) {
      this.unseen[rung] = 0;
      this.add(rung, dt);
      return true;
    }
    this.unseen[rung]! += dt;
    if (this.unseen[rung]! < HIDE_SECONDS[step]!) return true;
    this.unseen[rung] = 0;
    this.step[rung] = step - 1;
    this.heat[rung] = STEP_FROM[step - 1]!;
    return step > CHASE_STEP.alone;
  }

  /** How many seconds of chase the one of `rung` has behind him, in sight and by his deeds; -1 when nobody is after him. */
  secondsOf(rung: number): number {
    return this.step[rung] === CHASE_STEP.none ? -1 : this.heat[rung]!;
  }

  /** Seconds he must stay out of sight for the chase to come down a step; 0 while the police see him. */
  hideLeft(rung: number): number {
    const unseen = this.unseen[rung]!;
    return this.step[rung] === CHASE_STEP.none || unseen === 0 ? 0 : HIDE_SECONDS[this.step[rung]!]! - unseen;
  }

  /** A peer hears from the host what step the chase of `rung` is on, and what it is for. */
  hear(rung: number, step: number, why: number): void {
    this.close(rung);
    this.why[rung] = why;
    if (step !== CHASE_STEP.none) this.open(rung, step);
  }

  /** The chase of `rung` is over: he is caught, or nobody is after him any more. */
  close(rung: number): void {
    this.step[rung] = CHASE_STEP.none;
    this.heat[rung] = 0;
    this.unseen[rung] = 0;
  }

  /** The chase goes on as another's: a driver who got out and runs. */
  move(from: number, to: number): void {
    this.step[to] = this.step[from]!;
    this.why[to] = this.why[from]!;
    this.highest[to] = Math.max(this.highest[to]!, this.step[from]!);
    this.heat[to] = this.heat[from]!;
    this.unseen[to] = 0;
    this.close(from);
  }

  private climb(rung: number, step: number): void {
    this.step[rung] = step;
    this.highest[rung] = Math.max(this.highest[rung]!, step);
  }
}
