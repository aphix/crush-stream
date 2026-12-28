import { strengthOf } from "./civilian-body.ts";
import type { CityState } from "./civilian-state.ts";
import { TRAIT, traitOf } from "./civilian-traits.ts";

/** What decides how somebody at the wheel takes a stranger at the door, each 0 to 1. */
export type Nerve = { aggression: number; neuroticism: number; thrill: number; strength: number };

/** What a driver does when he sees somebody make for his door, and what he does with one who has sat down beside him. */
export const WARY = { lets: 0, locks: 1, leaves: 2 } as const;
export const COMPANY = { drivesOn: 0, getsOut: 1, sendsOut: 2 } as const;

/** One paid to drive is not in it for the thrill. */
const BY_THE_BOOK = 0.3;
/** Whoever drives for the police or the city: he does not let go. */
const TRAINED: Readonly<Nerve> = { aggression: 0.8, neuroticism: 0.1, thrill: BY_THE_BOOK, strength: 0.85 };
/** A driver the city's rows do not name. */
const UNNAMED: Readonly<Nerve> = { aggression: 0.45, neuroticism: 0.55, thrill: 0.5, strength: 0.5 };

/** One who was shot and hangs over the wheel: he holds on to nothing, locks nothing, drives off from nobody and calls nobody. */
export const LIMP: Readonly<Nerve> = { aggression: 0, neuroticism: 0.5, thrill: 0, strength: 0 };

/** How much of a gun in the hand, or of harm just done in the street, adds to a driver's fear. */
const THREAT = 0.35;
/** Over this much fear he gives the car up: about half of the city's drivers, and nearly everybody before a gun. */
const GIVES_UP = 0.5;
/** Over this a trait shows in what he does: about one in five has it so strong. */
const STRONG = 0.63;
/** Before a threat more of them see to it that they get away. */
const ALERT = 0.12;
/** What one press at the wheel wins from the weakest, and how much less from the strongest and angriest. */
const PRESS_MOST = 0.24;
const PRESS_LESS = 0.14;

/** The nerve of resident `resident`, of a trained driver or of one nobody names (-1), into `out`. */
export function nerveOf(state: CityState, resident: number, trained: boolean, out: Nerve): Nerve {
  if (resident < 0) return Object.assign(out, trained ? TRAINED : UNNAMED);
  out.aggression = traitOf(state, resident, TRAIT.aggression);
  out.neuroticism = traitOf(state, resident, TRAIT.neuroticism);
  out.thrill = traitOf(state, resident, TRAIT.thrill);
  out.strength = strengthOf(state, resident);
  return out;
}

/** The share of a driver's fear that is his nerves; the rest is how mild he is. */
const NERVES_IN_FEAR = 0.6;
const fearOf = (nerve: Readonly<Nerve>): number => NERVES_IN_FEAR * nerve.neuroticism + (1 - NERVES_IN_FEAR) * (1 - nerve.aggression) - 0.2 * (nerve.thrill - 0.5);

/** Whether he lets his car go at the first pull, rather than hold on to the wheel. `threat`: the one at his door has a gun, or did harm just now. */
export function givesUp(nerve: Readonly<Nerve>, threat: boolean): boolean {
  return fearOf(nerve) + (threat ? THREAT : 0) > GIVES_UP;
}

/** What he does (`WARY`) when he sees somebody make for his door. */
export function waryOf(nerve: Readonly<Nerve>, threat: boolean): number {
  const line = STRONG - (threat ? ALERT : 0);
  if (nerve.thrill > line) return WARY.leaves;
  return nerve.neuroticism > line ? WARY.locks : WARY.lets;
}

/** What he does (`COMPANY`) with one who has sat down in his car unasked. */
export function companyOf(nerve: Readonly<Nerve>, threat: boolean): number {
  if (threat || nerve.neuroticism > STRONG) return COMPANY.getsOut;
  return nerve.aggression > STRONG ? COMPANY.sendsOut : COMPANY.drivesOn;
}

/** How much of the wheel (0 to 1) one press wins from him. */
export function pressGain(nerve: Readonly<Nerve>): number {
  return PRESS_MOST - PRESS_LESS * (0.5 * nerve.aggression + 0.5 * nerve.strength);
}

/** Whether he goes for the one who hauled him out, and whether he calls the police (one frightened enough only runs). */
export const goesForHim = (nerve: Readonly<Nerve>): boolean => nerve.aggression > STRONG;
export const callsPolice = (nerve: Readonly<Nerve>): boolean => fearOf(nerve) < STRONG;

const HAULED_LINES = { angry: "Hey! That's my car! Come back here!", scared: "Take it! Just take it!", plain: "Are you serious? That's my car!" } as const;
const FLED_LINES = { angry: "Fine! You'll hear from the police!", scared: "Don't hurt me! Take it!", plain: "All right, all right! It's yours!" } as const;

/** What she calls after the car she came out of, `hauled` or by herself. */
export function outLine(nerve: Readonly<Nerve>, hauled: boolean): string {
  const lines = hauled ? HAULED_LINES : FLED_LINES;
  return nerve.aggression > STRONG ? lines.angry : nerve.neuroticism > STRONG ? lines.scared : lines.plain;
}

/** What a driver says to one who has sat down beside him, by what he does about it (`COMPANY`). */
export const COMPANY_LINE: Readonly<Record<number, string>> = {
  [COMPANY.drivesOn]: "Need a lift? I'm going that way.",
  [COMPANY.getsOut]: "Keep the car! I'm out of here!",
  [COMPANY.sendsOut]: "Get out of my car. Now!",
};
