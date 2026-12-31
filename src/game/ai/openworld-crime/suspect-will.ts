import { ADULT_AGE, OLD_AGE } from "../civilians/civilian-ages.ts";
import { CASE_KIND } from "./case-table.ts";
import type { Nerve } from "./offence-source.ts";

/** What a suspect does about the police: not asked yet, holds out her hands, talks back first, runs, or fights the cop who lays hands on her. */
export const WILL = { none: 0, givesUp: 1, talksBack: 2, runs: 3, fights: 4 } as const;

/**
 * Of a hundred average people one cop comes for, how many do each. Who is wanted for a crime has a night in a cell to lose, so nearly half run; two who are fighting are angry already, so a third fight on (the city's
 * old share); for a red light or a question hardly anyone risks more than words. Tuned by feel.
 */
const SHARES: Readonly<Record<number, { givesUp: number; talksBack: number; runs: number; fights: number }>> = {
  [CASE_KIND.crime]: { givesUp: 31, talksBack: 17, runs: 45, fights: 7 },
  [CASE_KIND.fight]: { givesUp: 32, talksBack: 15, runs: 18, fights: 35 },
  [CASE_KIND.jaywalk]: { givesUp: 62, talksBack: 29, runs: 8, fights: 1 },
  [CASE_KIND.asked]: { givesUp: 60, talksBack: 37, runs: 3, fights: 0 },
};
/** From two cops on, running or fighting looks as good to her as this share of it did, and giving up this much better. */
const MANY_COPS = 2;
const MANY_RUN = 0.6;
const MANY_FIGHT = 0.4;
const MANY_YIELD = 1.5;
/** What drink takes from her legs, and what her temper adds to her tongue, at their most. */
const DRUNK_LEGS = 0.35;
const TEMPER_TALKS = 0.8;

/**
 * What a suspect of a `kind` case with nerve `nerve` does with `cops` cops about her, by the one draw `unit` (0 to 1). Thrill, fitness and bad nerves make legs, discipline holds still; aggression (cubed: most people never
 * hit a cop), strength and drink make fists; the sociable talk. Pure, so every machine has the same answer.
 */
export function willOf(kind: number, nerve: Nerve, cops: number, unit: number): number {
  const shares = SHARES[kind] ?? SHARES[CASE_KIND.crime]!;
  const many = cops >= MANY_COPS;
  const temper = 2 * nerve.aggression;
  const runs = shares.runs * (0.4 + 1.2 * nerve.thrill) * (0.6 + 0.8 * nerve.fitness) * (1.5 - nerve.discipline) * (0.7 + 0.6 * nerve.neuroticism) * (1 - DRUNK_LEGS * nerve.drunk) * (many ? MANY_RUN : 1);
  const fights = shares.fights * temper * temper * temper * (0.5 + nerve.strength) * (1 + nerve.drunk) * (many ? MANY_FIGHT : 1);
  const talksBack = shares.talksBack * (0.5 + nerve.sociability) * (0.6 + TEMPER_TALKS * nerve.aggression);
  const givesUp = shares.givesUp * (0.5 + nerve.discipline) * (many ? MANY_YIELD : 1);
  let left = unit * (runs + fights + talksBack + givesUp);
  if ((left -= runs) < 0) return WILL.runs;
  if ((left -= fights) < 0) return WILL.fights;
  return left - talksBack < 0 ? WILL.talksBack : WILL.givesUp;
}

/** A runner's pace (m/s): an average one is a little slower than a cop (`COP_RUN_SPEED`), a fit one keeps ahead of him, a drunk or a heavy one does not get far. */
const RUN_PACE = 3.4;
const RUN_FITNESS = 2.2;
const RUN_DRUNK = 1.4;
const RUN_HEAVY = 0.8;
const RUN_LEAST = 2.6;

/** What an arrested one does once the police car she rides in has come to stand after a crash: stays in it, climbs out at once, or waits till its cop is out and the car is between them. */
export const BREAK = { stays: 0, atOnce: 1, waits: 2 } as const;
/** The share of average people who climb out: fewer than run from a cop who comes for them (they are shaken, and in cuffs), more with the cop too hurt to stop them. Tuned by feel. */
const BREAKS_SHARE = 0.35;
const BREAKS_SHARE_COP_HURT = 0.6;
/** One whose temper and taste for thrills add up to more than this does not wait. */
const HASTY = 1;

/** What somebody of `nerve` does in the wreck (`BREAK`); `unit` is her seeded draw. */
export function breakOf(nerve: Nerve, copHurt: boolean, unit: number): number {
  const share = (copHurt ? BREAKS_SHARE_COP_HURT : BREAKS_SHARE) * (0.4 + 1.2 * nerve.thrill) * (1.5 - nerve.discipline) * (1 - DRUNK_LEGS * nerve.drunk);
  if (unit >= share) return BREAK.stays;
  return copHurt || nerve.aggression + nerve.thrill > HASTY ? BREAK.atOnce : BREAK.waits;
}

/** How a runner means to get away: not asked yet, on foot, in a car that stands empty, or in any she can get, somebody at its wheel or not. */
export const GETAWAY = { unasked: 0, onFoot: 1, parked: 2, any: 3 } as const;

/** Where life has brought a suspect: her age, whether she was held before or lives off crime, and whether she is at the end of her rope. */
export type Edge = { age: number; record: boolean; atEnd: boolean };

/** Of a hundred average people who run, so many go for a car; a record and the end of her rope make it so many times that, and nobody more than the most. Tuned by feel. */
const DRIVES_OFF = 0.05;
const WITH_RECORD = 1.5;
const AT_END = 5;
const DRIVES_OFF_MOST = 0.6;
/** The share of the old who still do what a younger one would. */
const OLD_DRIVES_OFF = 0.3;
/** Drunker than this nobody finds a car door. */
const TOO_DRUNK = 0.5;
/** One whose temper and taste for thrills add up to more than this pulls a driver out. */
const PULLS_DRIVER = 1.2;

/** The chance (0 to 1) that a runner of `nerve` and `edge` goes for a car. */
function getawayShare(nerve: Nerve, edge: Edge): number {
  if (edge.age < ADULT_AGE || nerve.drunk > TOO_DRUNK) return 0;
  const character = (0.4 + 1.2 * nerve.thrill) * (0.5 + nerve.aggression) * (1.5 - nerve.discipline);
  return Math.min(DRIVES_OFF_MOST, DRIVES_OFF * character * (edge.record ? WITH_RECORD : 1) * (edge.atEnd ? AT_END : 1) * (edge.age >= OLD_AGE ? OLD_DRIVES_OFF : 1));
}

/** What she goes for (`GETAWAY`), by her one seeded draw `unit`. */
export function getawayOf(nerve: Nerve, edge: Edge, unit: number): number {
  if (unit >= getawayShare(nerve, edge)) return GETAWAY.onFoot;
  return nerve.aggression + nerve.thrill > PULLS_DRIVER ? GETAWAY.any : GETAWAY.parked;
}

export function runPaceOf(nerve: Nerve): number {
  return Math.max(RUN_LEAST, RUN_PACE + RUN_FITNESS * nerve.fitness - RUN_DRUNK * nerve.drunk - RUN_HEAVY * Math.max(0, nerve.weight - 0.5));
}

/** Out of breath after this long (s) and so much more for the fit, she goes on at this share of her pace. */
const BREATH_SECONDS = 20;
const BREATH_FITNESS = 50;
const WINDED = 0.75;

/** The share of her pace a runner of fitness `fitness` still has `seconds` into her run. */
export function breathOf(fitness: number, seconds: number): number {
  return seconds < BREATH_SECONDS + BREATH_FITNESS * fitness ? 1 : WINDED;
}

/** A child and the old get over a fence at these shares of the pace they run at, and one as drunk as can be at so much less of hers. */
const CHILD_HOPS = 0.65;
const OLD_HOPS = 0.5;
const DRUNK_HOPS = 0.5;

/** The share of her running pace somebody `age` years old and `drunk` (0 to 1) goes over something low at. */
export function nimbleOf(age: number, drunk: number): number {
  return (age < ADULT_AGE ? CHILD_HOPS : age >= OLD_AGE ? OLD_HOPS : 1) * (1 - DRUNK_HOPS * drunk);
}

/** A runner as drunk as can be falls over in about this share of the seconds she runs: at half that, one run in two does not outlast fifteen seconds. */
const FALL_PER_SECOND = 0.09;

export function fallsOver(drunk: number, unit: number): boolean {
  return unit < FALL_PER_SECOND * drunk;
}

/** Of a hundred average people who fight one cop, so many put him down; the strong more often, and hardly anyone two of them. */
const BEATS_COP = 0.14;
const BEATS_STRONG = 0.6;

/** Whether she puts the cop down in a fight against `cops` of them, by the draw `unit`. */
export function beatsCop(nerve: Nerve, cops: number, unit: number): boolean {
  return unit < Math.max(0, BEATS_COP + BEATS_STRONG * (nerve.strength - 0.5)) / Math.max(1, cops);
}
