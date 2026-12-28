import { HELD, heldItem, isTasted } from "../../world/openworld/held-items.ts";
import { ACTIVITY } from "./civilian-activity.ts";
import { NEED, NO_SEAT, PURPOSE, RESIDENT_INT, RESIDENT_INT_STRIDE } from "./civilian-constants.ts";
import type { CityState } from "./civilian-state.ts";
import { phoneOf } from "./society-phone.ts";
import { VENUE } from "./society-venues.ts";

/** Somebody with a drink or a bite in his hand takes one every so often (s): this and up to as much again, by who he is. Tuned by feel. */
const USE_EVERY_S = 7;
const USE_SPREAD_S = 5;
/** Spreads neighbouring residents over the round. */
const SPREAD_STEP = 0.618034;
/** The thumb goes over a phone's screen this often (Hz). */
const SCROLL_HZ = 0.45;

/** A guest is served this many ticks after he comes in: he has bought it at the counter and sat down. */
const SERVED_AFTER = 24;

/** What resident `resident` has in his hand at `tick` (`HELD`): pure from the rows, so every machine draws the same. */
export function heldOf(state: CityState, resident: number, tick: number): number {
  const served = servedTo(state, resident, tick);
  return served === HELD.none ? phoneOf(state, resident, tick) : served;
}

/** What he was served where he is. Each reason to hold something is one line here. */
function servedTo(state: CityState, resident: number, tick: number): number {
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

/** How far through a sip or a bite of `held`, or a stroke of the thumb over a screen, he is at crowd second `seconds`, into his row of `use` (`CrowdPoses.use`); 0 between them. */
export function writeTasting(held: number, resident: number, seconds: number, use: Float32Array): void {
  use[resident] = 0;
  if (held === HELD.screen) use[resident] = (seconds * SCROLL_HZ + resident * SPREAD_STEP) % 1;
  if (!isTasted(held)) return;
  const { useSeconds } = heldItem(held);
  const share = (resident * SPREAD_STEP) % 1;
  const every = USE_EVERY_S + USE_SPREAD_S * share;
  const into = (seconds + share * every) % every;
  if (into < useSeconds) use[resident] = into / useSeconds;
}
