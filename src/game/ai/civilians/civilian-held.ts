import { HELD, heldItem, isTasted, itemOfLitter, type LitterName } from "../../world/openworld/held-items.ts";
import { COOK_SPOT, isByTheSpeaker } from "../../world/openworld/party-street.ts";
import { isTee } from "../../world/openworld/roof-range.ts";
import { TABLE, TABLE_STRIDE } from "../../world/openworld/walk-graph.ts";
import { ACTIVITY } from "./civilian-activity.ts";
import { NEED, NEVER_TICK, NO_PLACE, NO_SEAT, PURPOSE, RESIDENT_INT, RESIDENT_INT_STRIDE } from "./civilian-constants.ts";
import { drinkOf, MEAL, PARTY_FOOD_TICKS, partyTreatOf, readMeal, SERVED_AFTER, stoopTreatOf, toGoOf } from "./civilian-meal.ts";
import type { CityState } from "./civilian-state.ts";
import type { CrowdPoses } from "./crowd-poses.ts";
import { coneLeft } from "./ice-cream-line.ts";
import { LITTER } from "./litter-table.ts";
import { golfs } from "./society-golf.ts";
import { isDrawnUnder } from "./society-idle.ts";
import { DOOR_TICKS, phoneOf, walksAlone } from "./society-phone.ts";
import { readSofa, SOFA } from "./society-tv.ts";
import { VENUE } from "./society-venues.ts";

/** Somebody with a drink in his hand takes a sip every so often (s), this and up to as much more by who he is, and one who eats a bite. Tuned by feel. */
const USE_EVERY_S = 7;
const USE_SPREAD_S = 5;
const BITE_EVERY_S = 3.5;
const BITE_SPREAD_S = 1.5;
/** Spreads neighbouring residents over the round. */
const SPREAD_STEP = 0.618034;
/** The thumb goes over a phone's screen this often (Hz). */
const SCROLL_HZ = 0.45;

/** The share of a club's dancers with a drink in the hand. */
const DANCES_WITH_DRINK = 0.35;
/** The draw is apart from those of what he does with his time. */
const DANCER_ROUND = 1 << 29;
/** The food is gone by this share of a meal: he sits over his drink for the rest. */
const EATEN_BY = 0.8;

/** What goes with the thing `heldOf` last told of: how much of the food is left (1 whole, 0 gone), 1 for a plate before him, the drink that stands by it (`HELD`), and the seat whose table all that is on. */
const HAND = { left: 1, plate: 0, beside: HELD.none as number, seat: NO_SEAT };

/** What is in the hand of somebody who carried a piece of litter's kind out of a shop, by `LITTER` code. */
const CARRIED = Object.entries(LITTER).map(([kind, code]) => (code === LITTER.mess ? HELD.none : itemOfLitter(kind as LitterName)));

/** What resident `resident` has in his hand at `tick` (`HELD`): pure from the rows, so every machine draws the same. */
export function heldOf(state: CityState, resident: number, tick: number): number {
  const { ints } = state;
  const base = resident * RESIDENT_INT_STRIDE;
  // Whoever plays catch has both hands free for the ball.
  if (ints[base + RESIDENT_INT.alive] === 0 || ints[base + RESIDENT_INT.legPurpose] === PURPOSE.playCatch) return HELD.none;
  HAND.left = 1;
  HAND.plate = 0;
  HAND.beside = HELD.none;
  HAND.seat = NO_SEAT;
  const cone = coneLeft(state, resident, tick);
  if (cone > 0) {
    HAND.left = cone;
    return HELD.cone;
  }
  // At the block party she has what is served there, not the coffee she came with.
  const isOnSpot = ints[base + RESIDENT_INT.handTick] !== NEVER_TICK && ints[base + RESIDENT_INT.legPurpose] !== PURPOSE.blockParty && state.map.places[ints[base + RESIDENT_INT.place]!]!.openAir !== undefined;
  const has = isOnSpot || tick < ints[base + RESIDENT_INT.arriveTick]! ? carriedAlong(state, resident, tick) : servedTo(state, resident, tick);
  if (has !== HELD.none) return has;
  return readSofa(state, resident, tick) ? beforeTv() : phoneOf(state, resident, tick);
}

/** Before the TV, where `readSofa` has just found her: a controller for a game, the remote with whoever chose what is on. */
function beforeTv(): number {
  if (SOFA.plays) return HELD.gamepad;
  return SOFA.chose ? HELD.remote : HELD.none;
}

/** `resident`'s hand and the table before him, as `heldOf` has them at `tick`, into his row of `poses`. */
export function writeHand(state: CityState, resident: number, tick: number, poses: CrowdPoses): void {
  poses.held[resident] = heldOf(state, resident, tick);
  poses.left[resident] = HAND.left;
  poses.plate[resident] = 0;
  poses.beside[resident] = HELD.none;
  poses.tableAhead[resident] = 0;
  if (HAND.seat === NO_SEAT) return;
  const { tables } = state.map.places[state.ints[resident * RESIDENT_INT_STRIDE + RESIDENT_INT.place]!]!;
  const at = HAND.seat * TABLE_STRIDE;
  if (tables === undefined || at >= tables.length || tables[at + TABLE.ahead] === 0) return;
  poses.plate[resident] = HAND.plate;
  poses.beside[resident] = HAND.beside;
  poses.tableAhead[resident] = tables[at + TABLE.ahead]!;
  poses.tableTop[resident] = tables[at + TABLE.top]!;
}

/** What he bought and eats or drinks as he walks, until he is done with it (`packHands`). */
function carriedAlong(state: CityState, resident: number, tick: number): number {
  const { ints } = state;
  const base = resident * RESIDENT_INT_STRIDE;
  const done = ints[base + RESIDENT_INT.handTick]!;
  const what = ints[base + RESIDENT_INT.handWhat]!;
  const left = ints[base + RESIDENT_INT.departTick]! + DOOR_TICKS;
  if (tick < left || tick < ints[base + RESIDENT_INT.asideTick]! || !walksAlone(state, resident, ints[base + RESIDENT_INT.legPurpose]!)) return HELD.none;
  const from = ints[base + RESIDENT_INT.fromPlace]!;
  const venue = from === NO_PLACE ? VENUE.other : state.venues.venueOf[from]!;
  if (done === NEVER_TICK) return venue === VENUE.supermarket && ints[base + RESIDENT_INT.place] === ints[base + RESIDENT_INT.home] ? HELD.groceries : HELD.none;
  if (what <= 0 || tick >= done) return HELD.none;
  if (what !== LITTER.wrapper + 1) return CARRIED[what - 1]!;
  HAND.left = 1 - (tick - left) / (done - left);
  return toGoOf(state, resident, venue);
}

/** What he has of the meal `readMeal` has just found: the food, and once that is gone his drink, or the paper it came in. */
function atMeal(tick: number): number {
  HAND.seat = MEAL.seat;
  HAND.plate = MEAL.food === HELD.fork ? 1 : 0;
  HAND.left = Math.max(0, 1 - (tick - MEAL.from) / (EATEN_BY * (MEAL.until - MEAL.from)));
  if (HAND.left > 0) {
    HAND.beside = MEAL.drink;
    return MEAL.food;
  }
  if (MEAL.drink !== HELD.none) return MEAL.drink;
  return HAND.plate === 1 ? HELD.none : HELD.wrapper;
}

/** What he was served where he is. Each reason to hold something is one line here. */
function servedTo(state: CityState, resident: number, tick: number): number {
  const { ints } = state;
  const base = resident * RESIDENT_INT_STRIDE;
  const arrived = ints[base + RESIDENT_INT.arriveTick]!;
  const venue = state.venues.venueOf[ints[base + RESIDENT_INT.place]!]!;
  const purpose = ints[base + RESIDENT_INT.legPurpose]!;
  // A golfer's own club, from the hatch on.
  if (golfs(purpose)) return isTee(ints[base + RESIDENT_INT.seat]!) ? HELD.golfClub : HELD.none;
  if (purpose === NEED.work || tick < arrived + SERVED_AFTER || tick >= ints[base + RESIDENT_INT.nextDecisionTick]!) return HELD.none;
  if (venue === VENUE.club) return purpose === PURPOSE.clubNight && isDrawnUnder(state, resident, DANCER_ROUND + arrived, DANCES_WITH_DRINK) ? drinkOf(state, resident, venue, tick) : HELD.none;
  if (venue === VENUE.redLamp) return purpose === PURPOSE.redLamp ? drinkOf(state, resident, venue, tick) : HELD.none;
  if (readMeal(state, resident, tick)) return atMeal(tick);
  const seat = ints[base + RESIDENT_INT.seat]!;
  if (seat === NO_SEAT) return HELD.none;
  if (purpose === PURPOSE.blockParty) {
    if (seat === COOK_SPOT) return HELD.tongs;
    const since = tick - arrived - SERVED_AFTER;
    HAND.left = Math.max(0, 1 - since / PARTY_FOOD_TICKS);
    // Whoever is by the speaker dances after the meal, with her hands free.
    return since >= PARTY_FOOD_TICKS && isByTheSpeaker(seat) ? HELD.none : partyTreatOf(state, resident, since);
  }
  if (purpose === PURPOSE.stoopSit) {
    HAND.left = Math.max(0, 1 - (tick - arrived) / (ints[base + RESIDENT_INT.nextDecisionTick]! - arrived));
    return stoopTreatOf(state, resident);
  }
  if ((venue !== VENUE.bar && venue !== VENUE.coffee) || ints[base + RESIDENT_INT.act] === ACTIVITY.dance) return HELD.none;
  HAND.seat = seat;
  return drinkOf(state, resident, venue, tick);
}

/** How far through a sip or a bite of `held`, or a stroke of the thumb over a screen, he is at crowd second `seconds`, into his row of `use` (`CrowdPoses.use`); 0 between them. */
export function writeTasting(held: number, resident: number, seconds: number, use: Float32Array): void {
  use[resident] = 0;
  if (held === HELD.screen) use[resident] = (seconds * SCROLL_HZ + resident * SPREAD_STEP) % 1;
  if (!isTasted(held)) return;
  const { useSeconds, use: uses } = heldItem(held);
  const share = (resident * SPREAD_STEP) % 1;
  const every = uses === "eat" ? BITE_EVERY_S + BITE_SPREAD_S * share : USE_EVERY_S + USE_SPREAD_S * share;
  const into = (seconds + share * every) % every;
  if (into < useSeconds) use[resident] = into / useSeconds;
}
