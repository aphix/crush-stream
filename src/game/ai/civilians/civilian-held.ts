import { HELD, heldItem } from "../../world/openworld/held-items.ts";
import { ACTIVITY } from "./civilian-activity.ts";
import { NEED, NO_SEAT, PURPOSE, RESIDENT_INT, RESIDENT_INT_STRIDE } from "./civilian-constants.ts";
import type { CityState } from "./civilian-state.ts";
import { VENUE } from "./society-venues.ts";

/** Somebody with a drink or a bite in his hand takes one every so often (s): this and up to as much again, by who he is. Tuned by feel. */
const USE_EVERY_S = 7;
const USE_SPREAD_S = 5;
/** Spreads neighbouring residents over the round. */
const SPREAD_STEP = 0.618034;

/** A guest is served this many ticks after he comes in: he has bought it at the counter and sat down. */
const SERVED_AFTER = 24;

/** What resident `resident` has in his hand at `tick` (`HELD`): pure from the rows, so every machine draws the same. Each reason to hold something is one line here. */
export function heldOf(state: CityState, resident: number, tick: number): number {
  const { ints } = state;
  const base = resident * RESIDENT_INT_STRIDE;
  const arrived = ints[base + RESIDENT_INT.arriveTick]!;
  if (ints[base + RESIDENT_INT.alive] === 0 || tick < arrived + SERVED_AFTER || tick >= ints[base + RESIDENT_INT.nextDecisionTick]! || ints[base + RESIDENT_INT.seat] === NO_SEAT) return HELD.none;
  const venue = state.venues.venueOf[ints[base + RESIDENT_INT.place]!]!;
  const purpose = ints[base + RESIDENT_INT.legPurpose]!;
  if (purpose === PURPOSE.mealOut || (purpose === NEED.food && (venue === VENUE.bar || venue === VENUE.diner))) return HELD.takeaway;
  if (venue === VENUE.bar && (purpose === PURPOSE.drink || purpose === PURPOSE.nightOut) && ints[base + RESIDENT_INT.act] !== ACTIVITY.dance) return HELD.glass;
  if (venue === VENUE.coffee && (purpose === PURPOSE.coffee || purpose === NEED.food)) return HELD.cup;
  return HELD.none;
}

/** How far through a sip or a bite of `held` he is at crowd second `seconds` (`CrowdPoses.use`); 0 between them. */
export function useOf(held: number, resident: number, seconds: number): number {
  const { use, useSeconds } = heldItem(held);
  if (use !== "sip" && use !== "eat") return 0;
  const share = (resident * SPREAD_STEP) % 1;
  const every = USE_EVERY_S + USE_SPREAD_S * share;
  const into = (seconds + share * every) % every;
  return into < useSeconds ? into / useSeconds : 0;
}
