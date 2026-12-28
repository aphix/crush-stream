import { HELD, heldItem, isTasted, itemOfLitter, type LitterName } from "../../world/openworld/held-items.ts";
import { ACTIVITY } from "./civilian-activity.ts";
import { dayOf } from "./civilian-clock.ts";
import { NEED, NEVER_TICK, NO_SEAT, PURPOSE, RESIDENT_INT, RESIDENT_INT_STRIDE } from "./civilian-constants.ts";
import { ageOf, type CityState } from "./civilian-state.ts";
import { LITTER } from "./litter-table.ts";
import { isDrawnUnder } from "./society-idle.ts";
import { DOOR_TICKS, phoneOf, walksAlone } from "./society-phone.ts";
import { DRINKING_AGE } from "./society-table.ts";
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

/** What a guest drinks where drink is poured: whichever row his own draw for the stay falls under first. Tuned by feel. */
const POURED: Readonly<Record<number, readonly (readonly [drink: number, under: number])[]>> = {
  [VENUE.bar]: [[HELD.glass, 0.45], [HELD.bottle, 0.7], [HELD.cocktail, 0.82], [HELD.tumbler, 0.94], [HELD.shot, 1]],
  [VENUE.club]: [[HELD.glass, 0.1], [HELD.bottle, 0.4], [HELD.cocktail, 0.75], [HELD.tumbler, 0.87], [HELD.shot, 1]],
  [VENUE.redLamp]: [[HELD.tumbler, 0.45], [HELD.cocktail, 0.8], [HELD.bottle, 1]],
};

/** The share of a club's dancers with a drink in the hand. */
const DANCES_WITH_DRINK = 0.35;
/** The draws of what he drinks are apart from those of what he does with his time. */
const DRINK_ROUND = 1 << 27;
const DANCER_ROUND = 1 << 28;

/** What is in the hand of somebody who carried a piece of litter's kind out of a shop, by `LITTER` code. */
const CARRIED = (Object.keys(LITTER) as (keyof typeof LITTER)[]).map((kind) => (kind === "mess" ? HELD.none : itemOfLitter(kind satisfies LitterName)));

/** What resident `resident` has in his hand at `tick` (`HELD`): pure from the rows, so every machine draws the same. */
export function heldOf(state: CityState, resident: number, tick: number): number {
  const { ints } = state;
  const base = resident * RESIDENT_INT_STRIDE;
  if (ints[base + RESIDENT_INT.alive] === 0) return HELD.none;
  const has = tick < ints[base + RESIDENT_INT.arriveTick]! ? carriedAlong(state, resident, tick) : servedTo(state, resident, tick);
  return has === HELD.none ? phoneOf(state, resident, tick) : has;
}

/** What he bought and eats or drinks as he walks, until he is done with it (`packHands`). */
function carriedAlong(state: CityState, resident: number, tick: number): number {
  const { ints } = state;
  const base = resident * RESIDENT_INT_STRIDE;
  const done = ints[base + RESIDENT_INT.handTick]!;
  const what = ints[base + RESIDENT_INT.handWhat]!;
  if (done === NEVER_TICK || what <= 0 || tick >= done || tick < ints[base + RESIDENT_INT.departTick]! + DOOR_TICKS) return HELD.none;
  if (tick < ints[base + RESIDENT_INT.asideTick]! || !walksAlone(state, resident, ints[base + RESIDENT_INT.legPurpose]!)) return HELD.none;
  return CARRIED[what - 1]!;
}

/** What he was served where he is. Each reason to hold something is one line here. */
function servedTo(state: CityState, resident: number, tick: number): number {
  const { ints } = state;
  const base = resident * RESIDENT_INT_STRIDE;
  const arrived = ints[base + RESIDENT_INT.arriveTick]!;
  const venue = state.venues.venueOf[ints[base + RESIDENT_INT.place]!]!;
  const purpose = ints[base + RESIDENT_INT.legPurpose]!;
  if (purpose === NEED.work || tick < arrived + SERVED_AFTER || tick >= ints[base + RESIDENT_INT.nextDecisionTick]!) return HELD.none;
  if (venue === VENUE.club) return purpose === PURPOSE.clubNight && isDrawnUnder(state, resident, DANCER_ROUND + arrived, DANCES_WITH_DRINK) ? drinkOf(state, resident, venue, tick) : HELD.none;
  if (venue === VENUE.redLamp) return purpose === PURPOSE.redLamp ? drinkOf(state, resident, venue, tick) : HELD.none;
  if (ints[base + RESIDENT_INT.seat] === NO_SEAT) return HELD.none;
  if (purpose === PURPOSE.mealOut || (purpose === NEED.food && (venue === VENUE.bar || venue === VENUE.diner))) return HELD.takeaway;
  if (venue === VENUE.bar) return ints[base + RESIDENT_INT.act] === ACTIVITY.dance ? HELD.none : drinkOf(state, resident, venue, tick);
  if (venue === VENUE.coffee) return HELD.cup;
  return HELD.none;
}

/** His own drink for this stay at a place of `venue`; nobody under age is poured one. */
function drinkOf(state: CityState, resident: number, venue: number, tick: number): number {
  if (ageOf(state, resident, dayOf(tick, state.startHour)) < DRINKING_AGE) return HELD.soda;
  const poured = POURED[venue]!;
  const stay = DRINK_ROUND + state.ints[resident * RESIDENT_INT_STRIDE + RESIDENT_INT.arriveTick]!;
  for (let at = 0; at < poured.length - 1; at++) if (isDrawnUnder(state, resident, stay, poured[at]![1])) return poured[at]![0];
  return poured[poured.length - 1]![0];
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
