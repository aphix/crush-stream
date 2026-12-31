import { hypot2 } from "../../kernel/physics-core.js";
import { SEAT_DRIVER } from "../../vehicle/car-seats.ts";
import { PLACE_KIND, SEAT_STRIDE } from "../../world/openworld/walk-graph.ts";
import { PLACE_NAMES } from "./civilian-cast.ts";
import { dayOf, hourOfDay } from "./civilian-clock.ts";
import {
  AWAY_MINUTES,
  CRIME_KIND,
  DECISION_HZ,
  DECISION_JITTER,
  DISTANCE_SCALE,
  CAR_IN_TICKS,
  CAR_OUT_TICKS,
  DRIVE_SPEED,
  EXIT_STOP_SHARE,
  FAVOURITE_CHANCE,
  FEAR_AVOID,
  FLAG,
  FLEE_FITNESS_SPAN,
  FLEE_SPEED_FACTOR,
  FRIDAY,
  HOURS_PER_GAME_DAY,
  JOB_AGE,
  LUNCH_HUNGER,
  MAX_PATH_NODES,
  NEED,
  NEED_COUNT,
  NEVER_TICK,
  NO_CELL,
  NO_IDEA,
  NIGHT_FEAR_WEIGHT,
  NIGHT_FROM_HOUR,
  NIGHT_TO_HOUR,
  NO_PLACE,
  NO_SEAT,
  PARTY_FIRST_HOUR,
  PARTY_INVITE_SHARE,
  PARK_TICKS,
  PARTY_LAST_HOUR,
  PURPOSE,
  RELEASE_REFORM_CHANCE,
  RESIDENT_FLOAT,
  RESIDENT_FLOAT_STRIDE,
  RESIDENT_INT,
  RESIDENT_INT_STRIDE,
  SCHEDULE_SLACK_TICKS,
  SEAT_MIN_DWELL_MINUTES,
  SHIFT_LEAST_MINUTES,
  SITTER_CHAT_REACH,
  SPECIES,
  STAY_MINUTES,
  STAY_UTILITY,
  STREAM,
  TICKS_PER_GAME_DAY,
  TICKS_PER_GAME_HOUR,
  TICKS_PER_GAME_MINUTE,
} from "./civilian-constants.ts";
import { ADULT_AGE, WALK_AGE } from "./civilian-ages.ts";
import { clearAside, comeFrom, drawnAt, setAside } from "./civilian-aside.ts";
import { fitnessOf, keepNeeds, noteEvent, noteSleep, settleBody, workOutNeeds } from "./civilian-body.ts";
import { residentDraws } from "./civilian-draws.ts";
import { EVENT_CODE, PURPOSE_MOODS, VISIT_BASE } from "./civilian-names.ts";
import { admits, ageOf, CityState, isNamed, logHistory, markDirty, measurePath, residentName, setMoodEvent, setVisitMood, isHomeless } from "./civilian-state.ts";
import { weekdayOf } from "./civilian-story.ts";
import { nextAppointment } from "./society-appointments.ts";
import { paceWith } from "./society-children.ts";
import { diesOfWounds } from "./society-day.ts";
import { hasHadEnough, noteStayAway, staysAway, walkOut } from "./society-work.ts";
import { crimeKindOf } from "./society-crime.ts";
import { firstClerkSpot } from "./society-decks.ts";
import { bedTickOf, homeByTick, keepsLateHours, wakeTickOf } from "./society-awake.ts";
import { funeralLeaveTick, isFuneralDay } from "./society-funerals.ts";
import { fetchLeaveTick, schoolLeaveTick } from "./society-school.ts";
import { dwellTicksOf, ladderShare, needWeight, rungOf } from "./needs.ts";
import { BENCH_SEATS, carRide, carStandsAt, chooseCar, clearDriveLeg, driveTicks, planCarPath, reserveCar, rideWith, takeCarSeat, walkMetres } from "./society-cars.ts";
import { busTrip, planBus, isAwayBusDue, isBackFromAway, settleAway } from "./society-bus.ts";
import { clearWaits, planWaits, takeWaits } from "./society-crossing.ts";
import { clearCues } from "./society-cues.ts";
import { comeOut, goAway, isAway, isDueAway } from "./society-custody.ts";
import { canPayForMeal, SOUP_HOURS } from "./society-hunger.ts";
import { ideaOf, noteWhim } from "./society-ideas.ts";
import { leaveGroup } from "./society-groups.ts";
import { holdOnSpot, inHandOnSpot, isSweeping, nextToSweep, packHands, sweptNext } from "./society-litter.ts";
import { likesToRead, noteReading, TEXTING_PACE } from "./society-phone.ts";
import { isDarkShut } from "./society-blackout.ts";
import { hasteAt, isRainedShut, rainsAt } from "./society-rain.ts";
import { eatsAtHome, eatsFirst, finishMeal, servesMeals } from "./society-meals.ts";
import { claimFloor, claimSeat, claimSpot, claimSpotNear, claimStand, claimTable, hasSpots, isFull, isStaffIn, joinBeside, releaseSeat, spotNear, STRANGERS_TALK } from "./society-seats.ts";
import { AISLE_WALK, LEFT_DOOR, LEFT_LANE, longestWalkOutTicks, planRoom, ROOM, ROOM_END, WALK, walkInTicks, walkOutTicks } from "./society-aisle.ts";
import { isAtEasel } from "./society-easel.ts";
import { missesParty, partyCallTick, partyIsNear } from "./society-block-party.ts";
import { rangeFor } from "./society-golf.ts";
import { isOnRoof, LEFT_EASEL, roofSpotLeft } from "./society-roof.ts";
import { ACTIVITY_SECONDS } from "./civilian-activity.ts";
import { boardTicks, placeNow } from "./civilian-leg.ts";
import { DRINKING_AGE, INTERACTIONS, TARGET, considerInteractions, type InteractionRow } from "./society-table.ts";
import { hasRoomFor, isCounterVenue, isForAdults, isOutdoorPurpose, isSeatedVenue, isHourIn, VENUE } from "./society-venues.ts";
import { learnsOf, noteLesson, roleOf, tells } from "./civilian-roles.ts";
import { TRAIT, traitOf } from "./civilian-traits.ts";
import { opinionOf } from "./rumor-memory.ts";
import { CLOSING_STAGGER_TICKS, partyTicksLeft, shiftStartOf, staffTicksLeft, stayOnArrival, withinHours } from "./society-hours.ts";

function intAt(state: CityState, resident: number, field: number): number {
  return state.ints[resident * RESIDENT_INT_STRIDE + field]!;
}

function isOpen(state: CityState, place: number, tick: number): boolean {
  return state.closedUntilTick[place]! <= tick && !isRainedShut(state, place, tick) && !isDarkShut(state, place, tick) && partyTicksLeft(state, place, tick) > 0;
}

/** A stay of `ticks` at `place`, cut to end when it shuts for a `guest` (a customer there, not staff, not at home) and when its staff close up for one who works there; a place already shut keeps the whole stay. */
function stayTicks(state: CityState, place: number, resident: number, guest: boolean, tick: number, ticks: number): number {
  const open = guest ? stayOnArrival(state, resident, place, tick, ticks, true) : place === intAt(state, resident, RESIDENT_INT.work) ? staffTicksLeft(state, place, tick, ticks) : ticks;
  return open > 0 ? open : ticks;
}

function isNight(hour: number): boolean {
  return hour >= NIGHT_FROM_HOUR || hour < NIGHT_TO_HOUR;
}

function distanceBetween(state: CityState, from: number, to: number): number {
  const { placeX, placeZ } = state.index;
  return hypot2(placeX[to]! - placeX[from]!, placeZ[to]! - placeZ[from]!);
}

/** Whether `place` can take resident `resident` setting out from `from` at `tick`: not wrecked, with a spot free for her where people have one each (`isFull`), no bar for one under age, and within its hours by the soonest she could be at its door (walks take game hours: one open now that will be shut when she gets there is no candidate; the place she is at is judged now). */
function openOnArrival(state: CityState, resident: number, from: number, place: number, tick: number): boolean {
  if (state.venues.venueOf[place] === VENUE.bar && ageOf(state, resident, dayOf(tick, state.startHour)) < ADULT_AGE) return false;
  if (place !== from && isFull(state, place)) return false;
  return isOpen(state, place, tick) && withinHours(state, place, soonestArrival(state, resident, from, place, tick));
}

/** The place of `kind` open to resident `resident` (`openOnArrival`) that serves best from `from` at this hour (its opening hours' weight, falling with distance), or none; ties go to the lower place id. */
function nearestOpen(state: CityState, resident: number, kind: number, from: number, tick: number, hour: number): number {
  const list = state.index.byKind[kind]!;
  let best = NO_PLACE;
  let bestScore = 0;
  for (let at = 0; at < list.length; at++) {
    const place = list[at]!;
    if (!openOnArrival(state, resident, from, place, tick)) continue;
    const score = state.venues.hourWeight[place * HOURS_PER_GAME_DAY + hour]! / (1 + distanceBetween(state, from, place) / DISTANCE_SCALE);
    if (best !== NO_PLACE && score <= bestScore) continue;
    bestScore = score;
    best = place;
  }
  return best;
}

/** The soonest tick resident `resident` could be at `to`'s door setting out from `from`'s at `tick`: the straight line at her pace, which rain quickens (a walk is never shorter). */
function soonestArrival(state: CityState, resident: number, from: number, to: number, tick: number): number {
  return tick + Math.floor((distanceBetween(state, from, to) / (state.floats[resident * RESIDENT_FLOAT_STRIDE + RESIDENT_FLOAT.pace]! * hasteAt(state, tick))) * DECISION_HZ);
}

/** The metres from one place's door to another's setting out at `tick`, along the way the walk is found (`planLeg`: the hour's fear weighed in), or -1 when there is none. */
function wayMetres(state: CityState, from: number, to: number, tick: number): number {
  return walkMetres(state, from, to, state.fear, isNight(hourOfDay(tick, state.startHour)) ? NIGHT_FEAR_WEIGHT : 1);
}

/** Ticks a resident walks from one place's door to another's setting out at `tick` (`wayMetres`), or -1 when it cannot. */
export function walkTicks(state: CityState, resident: number, from: number, to: number, tick: number): number {
  const metres = wayMetres(state, from, to, tick);
  if (metres < 0) return -1;
  return Math.max(1, Math.ceil((metres / state.floats[resident * RESIDENT_FLOAT_STRIDE + RESIDENT_FLOAT.pace]!) * DECISION_HZ));
}

/** From this long before a shift's start until an hour after it, whoever would arrive then has to go: earlier, there is time for a coffee on the way. */
const SHIFT_DUE_MINUTES = 15;

/** The tick `resident` is reckoned to be at their work setting out from `from` at `tick`: on foot, or by the car they would take then (`chooseCar`). Reckoned as a walk, a drive ended hours before the doors open, and they went home again. */
function arrivalAtWork(state: CityState, resident: number, from: number, tick: number): number {
  const work = intAt(state, resident, RESIDENT_INT.work);
  const pace = state.floats[resident * RESIDENT_FLOAT_STRIDE + RESIDENT_FLOAT.pace]!;
  // The way `planLeg` will find (0 where there is none: it plans no leg either). A multiple of the straight line took a commute along one street for too long, and they stood at a shut door.
  const metres = Math.max(0, wayMetres(state, from, work, tick));
  const owner = chooseCar(state, resident, from, work, NEED.work, metres, tick);
  return tick + (owner === NO_PLACE ? ticksOf(metres / pace) : driveTicks(state, from, owner, metres, pace, tick));
}


/** Whether `resident` may set out from `from` for their work at `tick`: a job they are not laid off from, its place not wrecked, and a shift's least time left on arrival, before the story they tell too. */
function canStartShift(state: CityState, resident: number, from: number, tick: number): boolean {
  const work = intAt(state, resident, RESIDENT_INT.work);
  const shift = SHIFT_LEAST_MINUTES * TICKS_PER_GAME_MINUTE;
  return work !== NO_PLACE && (intAt(state, resident, RESIDENT_INT.flags) & FLAG.laidOff) === 0 && isOpen(state, work, tick) && staffTicksLeft(state, work, arrivalAtWork(state, resident, from, tick), shift) >= shift && !(tellsAny(state, resident) && missesStory(state, resident, tick, from, work, shift));
}

/** Whether `resident` has to set out from `from` for their shift now: they would be there `SHIFT_DUE_MINUTES` before its start or up to an hour after it. Weighed against their other needs, one woken for it slept on, and the shop had nobody to open it. */
export function shiftIsDue(state: CityState, resident: number, from: number, tick: number): boolean {
  const work = intAt(state, resident, RESIDENT_INT.work);
  if (work === from || !canStartShift(state, resident, from, tick) || state.venues.opensAt[work]! < 0) return false;
  const due = SHIFT_DUE_MINUTES * TICKS_PER_GAME_MINUTE;
  const sinceStart = (state.startHour - shiftStartOf(state, resident) + HOURS_PER_GAME_DAY) * TICKS_PER_GAME_HOUR;
  return (arrivalAtWork(state, resident, from, tick) + sinceStart + due) % TICKS_PER_GAME_DAY < TICKS_PER_GAME_HOUR + due;
}

/** The place that would answer `need` for this resident now (a favourite, the best open one for the hour, or a story's), written to `state.chosenPlace` with the purpose in `state.chosenPurpose`. */
function candidateFor(state: CityState, resident: number, need: number, current: number, tick: number, hour: number, draw: () => number): void {
  state.chosenPurpose = need;
  state.chosenPlace = NO_PLACE;
  const person = intAt(state, resident, RESIDENT_INT.species) === SPECIES.person;
  const day = dayOf(tick, state.startHour);
  const age = person ? ageOf(state, resident, day) : 0;
  const adult = age >= JOB_AGE;
  if (need === NEED.rest) state.chosenPlace = intAt(state, resident, RESIDENT_INT.home);
  else if (need === NEED.solitude) state.chosenPlace = rainsAt(state, tick) ? NO_PLACE : nearestOpen(state, resident, PLACE_KIND.hide, current, tick, hour);
  else if (need === NEED.work) {
    if (adult && canStartShift(state, resident, current, tick) && !staysAway(state, resident, tick)) state.chosenPlace = intAt(state, resident, RESIDENT_INT.work);
  } else if (need === NEED.food && isHomeless(state, resident) && isHourIn(hour, SOUP_HOURS[0], SOUP_HOURS[1])) state.chosenPlace = state.index.shelter;
  else if (need === NEED.food && isHomeless(state, resident) && !canPayForMeal(state, resident)) state.chosenPlace = NO_PLACE;
  else if (need === NEED.food && !isHomeless(state, resident) && eatsAtHome(state, resident, draw())) state.chosenPlace = intAt(state, resident, RESIDENT_INT.home);
  else if (need === NEED.food) state.chosenPlace = nearerKitchen(state, resident, current, favouriteOrNearest(state, RESIDENT_INT.favouriteFood, PLACE_KIND.food, resident, current, tick, hour, draw), tick);
  else if (need === NEED.social) {
    const range = age >= ADULT_AGE ? rangeFor(state, resident, tick) : NO_PLACE;
    if (range !== NO_PLACE && !isFull(state, range)) {
      state.chosenPlace = range;
      state.chosenPurpose = PURPOSE.golfGuest;
      return;
    }
    const deck = state.index.placeByName.get(PLACE_NAMES.okaforDeck);
    const partyHour = hour >= PARTY_FIRST_HOUR && hour <= PARTY_LAST_HOUR;
    if (deck !== undefined && partyHour && weekdayOf(state, day) === FRIDAY && draw() < PARTY_INVITE_SHARE && isOpen(state, deck, tick)) {
      state.chosenPlace = deck;
      state.chosenPurpose = PURPOSE.partyGuest;
    } else {
      state.chosenPlace = favouriteOrNearest(state, RESIDENT_INT.favouriteHangout, PLACE_KIND.hangout, resident, current, tick, hour, draw);
      const drinks = age >= DRINKING_AGE && (hour >= DRINKS_FROM_HOUR || isNight(hour)) && (intAt(state, resident, RESIDENT_INT.flags) & FLAG.drinker) !== 0;
      if (drinks && state.chosenPlace !== NO_PLACE && state.venues.venueOf[state.chosenPlace] === VENUE.bar) state.chosenPurpose = PURPOSE.drink;
    }
  } else if (adult && state.index.exitStops.length > 0 && draw() < EXIT_STOP_SHARE) {
    const stop = state.index.exitStops[Math.floor(draw() * state.index.exitStops.length)]!;
    if (state.transit !== null && !catchesAwayBus(state, resident, current, stop, tick)) return;
    state.chosenPlace = stop;
    state.chosenPurpose = PURPOSE.busAway;
  } else {
    const shop = favouriteOrNearest(state, RESIDENT_INT.favouriteShop, PLACE_KIND.shop, resident, current, tick, hour, draw);
    state.chosenPlace = shop !== NO_PLACE ? shop : nearestOpen(state, resident, PLACE_KIND.transit, current, tick, hour);
  }
}

/** `chosen`, the eatery `resident` would go to from `current`, or a bar that cooks at this hour and is nearer. */
function nearerKitchen(state: CityState, resident: number, current: number, chosen: number, tick: number): number {
  const bars = state.venues.byVenue[VENUE.bar!]!;
  let best = chosen;
  let bestDistance = chosen === NO_PLACE ? Infinity : distanceBetween(state, current, chosen);
  for (let at = 0; at < bars.length; at++) {
    const bar = bars[at]!;
    const distance = distanceBetween(state, current, bar);
    if (distance >= bestDistance || !servesMeals(state, bar, tick) || !openOnArrival(state, resident, current, bar, tick)) continue;
    bestDistance = distance;
    best = bar;
  }
  return best;
}

/** Company sought in a bar is a drink from this hour on; by day it is a restaurant. */
const DRINKS_FROM_HOUR = 16;

function favouriteOrNearest(state: CityState, field: number, kind: number, resident: number, current: number, tick: number, hour: number, draw: () => number): number {
  const favourite = intAt(state, resident, field);
  if (favourite !== NO_PLACE && openOnArrival(state, resident, current, favourite, tick) && draw() < FAVOURITE_CHANCE) return favourite;
  return nearestOpen(state, resident, kind, current, tick, hour);
}

/** The place and purpose with the highest utility (urgency x the hour's weight, falling with distance and with fear at the door), a need's or an interaction row's (`society-table.ts`); `state.chosenPlace` is none when nothing beats `STAY_UTILITY`. An `idea` (`ideaOf`) wins over them all if it can be done: true then. */
export function chooseByUtility(state: CityState, resident: number, current: number, tick: number, hour: number, draw: () => number, idea: number = NO_IDEA): boolean {
  const person = intAt(state, resident, RESIDENT_INT.species) === SPECIES.person;
  const shiftStart = shiftStartOf(state, resident);
  const fearWeight = isNight(hour) ? NIGHT_FEAR_WEIGHT : 1;
  let bestUtility = STAY_UTILITY;
  let bestPlace = NO_PLACE;
  let bestPurpose: number = NEED.rest;
  const homeless = person && isHomeless(state, resident);
  state.chosenRow = -1;
  state.chosenPartner = NO_PLACE;
  for (let need = 0; need < NEED_COUNT; need++) {
    const urgency = state.scratchNeeds[need]!;
    if (urgency <= 0 || (!person && need !== NEED.rest && need !== NEED.solitude)) continue;
    const weight = needWeight(need, hour, shiftStart) * (homeless ? ladderShare(state.scratchNeeds, rungOf(need)) : 1);
    if (weight <= 0) continue;
    candidateFor(state, resident, need, current, tick, hour, draw);
    const place = state.chosenPlace;
    if (place === NO_PLACE) continue;
    const door = state.index.doorNode[place]!;
    const hours = state.venues.hourWeight[place * HOURS_PER_GAME_DAY + hour]!;
    const utility = ((urgency * weight * hours) / (1 + distanceBetween(state, current, place) / DISTANCE_SCALE) / (1 + FEAR_AVOID * fearWeight * state.fear[door]!)) * (1 + (draw() * 2 - 1) * DECISION_JITTER);
    state.weighing?.options.push({ purpose: state.chosenPurpose, place, need, row: -1, score: utility });
    const worth = need === idea ? Infinity : utility;
    if (worth <= bestUtility) continue;
    bestUtility = worth;
    bestPlace = place;
    bestPurpose = state.chosenPurpose;
  }
  state.chosenPlace = bestPlace;
  state.chosenPurpose = bestPurpose;
  return considerInteractions(state, resident, current, tick, hour, bestUtility, draw, idea - NEED_COUNT) === Infinity;
}

/** Whether `resident`, setting out from `current` at `tick` for `stop`, is there in time for a bus out of the neighbourhood that has her back before anything waits for her. */
function catchesAwayBus(state: CityState, resident: number, current: number, stop: number, tick: number): boolean {
  const there = tick + Math.max(0, leaveTicks(state, resident, tick, current, stop));
  return !isFull(state, stop) && isAwayBusDue(state, stop, there, NEVER_TICK) && isAwayBusDue(state, stop, there, dutyTick(state, resident, stop, there, tick));
}

/** Purposes that keep somebody out at a door which give her a spot of her own at a place that has them (`hasSpots`): the others are there for a moment, or with whoever is at the door. */
const STAYS_ON_SPOT: ReadonlySet<number> = new Set([PURPOSE.sleepRough, PURPOSE.loiter, PURPOSE.meetUp]);

function takesSpot(purpose: number): boolean {
  return !isOutdoorPurpose(purpose) || STAYS_ON_SPOT.has(purpose);
}

/** A seat or a standing spot in `place` for a guest, with company led by `lead` or without (NO_PLACE). Out together they sit at one table or stand together, but for a meal, which is eaten sitting. */
function findsSpot(state: CityState, resident: number, place: number, lead: number, purpose: number, hasStands: boolean): boolean {
  const sits = isSeatedVenue(state.venues.venueOf[place]!);
  if (lead === NO_PLACE) return (sits && claimSeat(state, resident, place, false)) || (hasStands && claimStand(state, resident, place, false));
  if (sits && claimTable(state, resident, place, lead)) return true;
  if (purpose !== PURPOSE.mealOut && hasStands && claimStand(state, resident, place, false)) return true;
  return (sits && claimSeat(state, resident, place, false)) || (hasStands && claimStand(state, resident, place, false));
}

/** A customer takes a free seat at a coffee shop, bar or diner for a dwell worth sitting through, else a standing spot of their own at a counter; staff take a clerk's spot; someone sitting out takes a stoop seat; someone standing at a door in the street takes nothing. */
export function takeSeat(state: CityState, resident: number, place: number, purpose: number): void {
  const base = resident * RESIDENT_INT_STRIDE;
  if (purpose === PURPOSE.stoopSit) {
    claimSeat(state, resident, place, true);
    return;
  }
  if (hasSpots(state, place)) {
    // A baby is in its pram, not on a spot.
    const isGrown = state.ints[base + RESIDENT_INT.species] === SPECIES.person && ageOf(state, resident, dayOf(state.ints[base + RESIDENT_INT.arriveTick]!, state.startHour)) >= WALK_AGE;
    if (isGrown && takesSpot(purpose)) claimSpot(state, resident, place, purpose);
    return;
  }
  // Standing at a door in the street (loitering, a row, a fight, looking on, waiting out a shut place) holds nothing inside: a seat, a spot or a clerk's spot stays free for someone in the room.
  if (isOutdoorPurpose(purpose)) return;
  const dwellMinutes = (state.ints[base + RESIDENT_INT.nextDecisionTick]! - state.ints[base + RESIDENT_INT.arriveTick]!) / TICKS_PER_GAME_MINUTE;
  if (state.ints[base + RESIDENT_INT.species] !== SPECIES.person) return;
  const lead = state.ints[base + RESIDENT_INT.groupLead]!;
  // Out with others where she works she is a guest like them.
  const isGuest = lead !== NO_PLACE && (purpose === PURPOSE.nightOut || purpose === PURPOSE.mealOut);
  if (state.ints[base + RESIDENT_INT.work] === place && !isGuest) {
    if (state.venues.clerkCount[place]! > 0) claimStand(state, resident, place, true, firstClerkSpot(state, resident, place));
    return;
  }
  if (dwellMinutes < SEAT_MIN_DWELL_MINUTES) return;
  const venue = state.venues.venueOf[place]!;
  const hasStands = isCounterVenue(venue) && state.venues.standCount[place]! > 0;
  const hasSpot = findsSpot(state, resident, place, lead, purpose, hasStands);
  // Whoever drove out for the morning stays on in a full shop, too: it is his car that has to be gone.
  if (!hasSpot && (!hasStands || purpose === PURPOSE.driveOut)) return;
  // She is there long enough to buy once she has walked in; with every seat and spot taken no longer, never in the room unseen.
  const walkIn = state.ints[base + RESIDENT_INT.pathCount]! > 0 ? walkInTicks(state, resident, place) : 0;
  const least = state.ints[base + RESIDENT_INT.arriveTick]! + walkIn + BUY_TICKS;
  state.ints[base + RESIDENT_INT.nextDecisionTick] = hasSpot ? Math.max(least, state.ints[base + RESIDENT_INT.nextDecisionTick]!) : least;
}

/** Whether every seat in `place`'s own room and every standing spot is held, and none by her: a room with standing spots she cannot stay in. */
function fullBesideHer(state: CityState, resident: number, place: number): boolean {
  const { seatBase, seatCount, standCount, stoopCount } = state.venues;
  if (standCount[place] === 0 || state.ints[resident * RESIDENT_INT_STRIDE + RESIDENT_INT.seat] !== NO_SEAT) return false;
  const { seats, counter } = state.map.places[place]!;
  for (let seat = stoopCount[place]!; seat < seatCount[place]! + standCount[place]!; seat++) {
    if (seat < seatCount[place]! && seats![seat * SEAT_STRIDE + 3]! > counter![3]!) continue;
    if (state.seatOwner[seatBase[place]! + seat] === NO_PLACE) return false;
  }
  return true;
}

/** Where she is in `place` at `tick`, as the reader draws her stay (`planRoom`): her seat or spot, `LEFT_LANE` at her buying lane, `LEFT_DOOR` at (or out at) its door, else none (no aisle there, not in it, or not drawn there). Part way along a walk in the room, the end she is nearer in time. */
export function leftSpotOf(state: CityState, resident: number, place: number, tick: number): number {
  const base = resident * RESIDENT_INT_STRIDE;
  const ints = state.ints;
  if (tick < ints[base + RESIDENT_INT.arriveTick]! || (ints[base + RESIDENT_INT.flags]! & (FLAG.hurt | FLAG.custody)) !== 0) return NO_SEAT;
  // Read a tick before: her stay ends at `tick`, and the hour with it.
  if (tick > ints[base + RESIDENT_INT.arriveTick]! && ints[base + RESIDENT_INT.species] === SPECIES.person && !isOutdoorPurpose(ints[base + RESIDENT_INT.legPurpose]!)) {
    if (isOnRoof(state, resident, place, tick - 1)) return roofSpotLeft(state, resident, place, tick - 1);
    if (isAtEasel(state, resident, place, tick - 1)) return LEFT_EASEL;
  }
  if (state.map.places[place]!.aisle === undefined) return NO_SEAT;
  const held = ints[base + RESIDENT_INT.seat]!;
  const isOnSpot = state.map.places[place]!.openAir !== undefined && held !== NO_SEAT;
  if (ints[base + RESIDENT_INT.nextDecisionTick] === ints[base + RESIDENT_INT.arriveTick] || (isOutdoorPurpose(ints[base + RESIDENT_INT.legPurpose]!) && !isOnSpot)) return LEFT_DOOR;
  if (isOnSpot && isBackFromAway(state, resident, place)) return LEFT_DOOR;
  const worker = isStaffIn(state, resident, place);
  if (ints[base + RESIDENT_INT.species] !== SPECIES.person || (!worker && !isOnSpot && !hasRoomFor(state.venues.venueOf[place]!))) return NO_SEAT;
  AISLE_WALK[WALK.stay] = (ints[base + RESIDENT_INT.nextDecisionTick]! - ints[base + RESIDENT_INT.arriveTick]!) / DECISION_HZ;
  if (!planRoom(state, resident, place, worker, held)) return NO_SEAT;
  const age = (tick - ints[base + RESIDENT_INT.arriveTick]!) / DECISION_HZ;
  if (isOnSpot && age < ROOM.walkIn + ROOM.walkOn) return leftOnTheWay(state, resident, place, tick);
  if (age < ROOM.walkIn / 2) return LEFT_DOOR;
  if (age < ROOM.walkIn + ROOM.buy + ROOM.walkOn / 2) {
    const goesOn = ints[base + RESIDENT_INT.pathCount] === 0 && ints[base + RESIDENT_INT.fromPlace] === place;
    return goesOn ? ints[base + RESIDENT_INT.leftSpot]! : ROOM.kind === ROOM_END.spot ? held : LEFT_LANE;
  }
  return held !== NO_SEAT ? held : LEFT_LANE;
}

/** Where she is in `place`, one in the open, part way to her spot at `tick`: the nearest she can stand at, or `LEFT_DOOR` nearer its door. An alley is so long that half way is from neither end. */
function leftOnTheWay(state: CityState, resident: number, place: number, tick: number): number {
  // The tick she comes she is at its door; her way there is not to be read any more, the next one's nodes may lie over it (`planLeg`).
  if (tick === intAt(state, resident, RESIDENT_INT.arriveTick) && intAt(state, resident, RESIDENT_INT.pathCount) > 0) return LEFT_DOOR;
  if (!drawnAt(state, resident, (tick - 1 / 2) / DECISION_HZ, fought)) return LEFT_DOOR;
  const { x, z } = fought;
  const spot = spotNear(state, resident, place, x, z);
  if (spot === NO_SEAT) return LEFT_DOOR;
  const { doorX, doorZ, seats } = state.map.places[place]!;
  return hypot2(doorX - x, doorZ - z) < hypot2(seats![spot * SEAT_STRIDE]! - x, seats![spot * SEAT_STRIDE + 1]! - z) ? LEFT_DOOR : spot;
}

/** The tick she reaches the door of the room she is walking out of at `tick` (a leg's `departTick`, or an outdoor stay's `arriveTick`), or -1 when she is not walking out. */
function walkingOutUntil(state: CityState, resident: number, tick: number): number {
  const base = resident * RESIDENT_INT_STRIDE;
  if (state.ints[base + RESIDENT_INT.pathCount]! > 0) return tick < state.ints[base + RESIDENT_INT.departTick]! ? state.ints[base + RESIDENT_INT.departTick]! : -1;
  return tick < state.ints[base + RESIDENT_INT.arriveTick]! ? state.ints[base + RESIDENT_INT.arriveTick]! : -1;
}

/** Ticks from `tick` until she is at `to`'s door having left `from`: her walk out of where she is in it (`walkOutTicks`), then the walk between the doors; -1 when there is no walk. */
function leaveTicks(state: CityState, resident: number, tick: number, from: number, to: number): number {
  const walk = walkTicks(state, resident, from, to, tick);
  return walk < 0 ? walk : walk + walkOutTicks(state, resident, from, leftSpotOf(state, resident, from, tick));
}

/** A purchase at a counter takes this many decision ticks. */
const BUY_TICKS = Math.ceil(ACTIVITY_SECONDS.buy * DECISION_HZ);

/** Where a fight at a door, or a place in the open, had her, for the walk or stay she goes to from there. */
const fought = { x: 0, z: 0 };

/** Whether `resident`, who is about to do something else at `tick`, is drawn where her row would not have her next: she has just fought at a door, or is at a place in the open, maybe part way to her spot. Where she stands is in `fought`. */
function isElsewhere(state: CityState, resident: number, tick: number): boolean {
  const purpose = intAt(state, resident, RESIDENT_INT.legPurpose);
  if (purpose !== PURPOSE.fight && !(tick > intAt(state, resident, RESIDENT_INT.arriveTick) && state.map.places[intAt(state, resident, RESIDENT_INT.place)]!.openAir !== undefined)) return false;
  return drawnAt(state, resident, (tick - 1 / 2) / DECISION_HZ, fought);
}

/** Her new row is written: she comes from where `isElsewhere` found her. */
function goOnFrom(state: CityState, resident: number, wasFighting: boolean, tick: number): void {
  if (wasFighting) setAside(state, resident, fought.x, fought.z, tick);
  else comeFrom(state, resident, fought.x, fought.z, tick);
}

/** The tick `resident` can be at the door of the place she is in at `tick`, once she has walked out of its room. */
export function doorTick(state: CityState, resident: number, tick: number): number {
  const out = walkingOutUntil(state, resident, tick);
  const place = placeNow(state, resident, tick);
  return out >= 0 ? out : tick + walkOutTicks(state, resident, place, leftSpotOf(state, resident, place, tick));
}

/** Another round keeps the spot she has, or she takes one at the table (`claimTable`) or on the floor (`claimFloor`). */
export const STAY_SPOT = { keep: 0, table: 1, floor: 2 } as const;

/** A leg or stay written into the row begins: for `purpose`, with nobody and nothing on her mind yet, from the needs last worked out. */
function beginAnew(state: CityState, resident: number, tick: number, purpose: number): void {
  const base = resident * RESIDENT_INT_STRIDE;
  state.ints[base + RESIDENT_INT.legPurpose] = purpose;
  state.ints[base + RESIDENT_INT.companion] = NO_PLACE;
  state.ints[base + RESIDENT_INT.decisionCount]++;
  state.ints[base + RESIDENT_INT.handTick] = NEVER_TICK;
  clearCues(state, resident);
  keepNeeds(state, resident);
  noteSleep(state, resident, ageOf(state, resident, dayOf(tick, state.startHour)));
}

/** The resident dwells where they are until `nextDecision`: no leg. */
export function stayPut(state: CityState, resident: number, tick: number, place: number, dwellTicks: number, purpose: number, spot: number = STAY_SPOT.keep): void {
  const base = resident * RESIDENT_INT_STRIDE;
  const wasFighting = state.ints[base + RESIDENT_INT.legPurpose] === PURPOSE.fight;
  const isFromElsewhere = isElsewhere(state, resident, tick);
  const inHand = inHandOnSpot(state, resident, tick);
  // A customer's another round where she is keeps the seat or spot she holds: she does not move to another each time.
  const here = placeNow(state, resident, tick) === place;
  const isOpenAir = state.map.places[place]!.openAir !== undefined;
  const keeps = spot === STAY_SPOT.keep && here && state.ints[base + RESIDENT_INT.place] === place && state.ints[base + RESIDENT_INT.seat] !== NO_SEAT && (isOpenAir || (state.ints[base + RESIDENT_INT.work] !== place && !isOutdoorPurpose(purpose)));
  // Where she was, so a stay that moves her within the room is walked: nothing when she keeps her spot; still walking out, where that walk started.
  const out = walkingOutUntil(state, resident, tick);
  const at = out >= 0 ? state.ints[base + RESIDENT_INT.leftSpot]! : leftSpotOf(state, resident, place, tick);
  // A seat she keeps but has not come to yet (still at the door, or buying) is walked to; up on the roof she is there already.
  const left = !here ? NO_SEAT : !keeps || (out < 0 && at !== state.ints[base + RESIDENT_INT.seat]) ? at : NO_SEAT;
  // A stay out at the door of the room she is in (a fight aside, which starts where it is raised) begins once she has walked out to it.
  const walkOut = here && !(keeps && isOpenAir) && isOutdoorPurpose(purpose) && purpose !== PURPOSE.fight ? (out >= 0 ? out - tick : walkOutTicks(state, resident, place, left)) : 0;
  if (!keeps) releaseSeat(state, resident);
  state.ints[base + RESIDENT_INT.leftSpot] = left;
  state.ints[base + RESIDENT_INT.fromPlace] = place;
  state.ints[base + RESIDENT_INT.place] = place;
  state.ints[base + RESIDENT_INT.departTick] = tick;
  state.ints[base + RESIDENT_INT.arriveTick] = tick + walkOut;
  state.ints[base + RESIDENT_INT.nextDecisionTick] = tick + walkOut + Math.max(1, dwellTicks);
  state.ints[base + RESIDENT_INT.pathCount] = 0;
  clearDriveLeg(state, resident);
  beginAnew(state, resident, tick, purpose);
  if (isOpenAir) holdOnSpot(state, resident, inHand);
  if (keeps && isOpenAir) joinBeside(state, resident, place, purpose);
  if (!keeps && !(spot === STAY_SPOT.floor && claimFloor(state, resident, place))) takeSeat(state, resident, place, purpose);
  if (isOpenAir && isFromElsewhere && purpose !== PURPOSE.fight && state.ints[base + RESIDENT_INT.seat] === NO_SEAT) {
    // One of the mourners stops where she is to report what she saw: she does not go back to the gate for it.
    claimSpotNear(state, resident, place, fought.x, fought.z);
    state.ints[base + RESIDENT_INT.leftSpot] = NO_SEAT;
  }
  if (isFromElsewhere) goOnFrom(state, resident, wasFighting, tick);
  else clearAside(state, resident);
  markDirty(state, resident);
}

function ticksOf(seconds: number): number {
  return Math.ceil(seconds * DECISION_HZ);
}

/** Where a trip by car puts the ticks: the driver walks to the car at the leg's pace, gets in (a clip, or two in turn), drives and parks, gets out as they got in, then walks in; the leg's ticks and the car's are written here. Returns the leg's length in ticks. */
function timeCarLeg(state: CityState, resident: number, tick: number, owner: number, stand: number, destination: number, metres: number): number {
  const base = resident * RESIDENT_INT_STRIDE;
  const first = resident * MAX_PATH_NODES;
  const pace = state.floats[resident * RESIDENT_FLOAT_STRIDE + RESIDENT_FLOAT.speed]!;
  const toCar = state.pathDistance[first + state.ints[base + RESIDENT_INT.driveFirst]!]!;
  const toKerb = state.pathDistance[first + state.ints[base + RESIDENT_INT.driveLast]!]!;
  const leaveTick = tick + ticksOf(toCar / pace) + boardTicks(state, resident, CAR_IN_TICKS);
  const parkTick = leaveTick + ticksOf((toKerb - toCar) / DRIVE_SPEED) + PARK_TICKS;
  reserveCar(state, resident, owner, stand, destination, leaveTick, parkTick);
  return Math.max(1, parkTick + boardTicks(state, resident, CAR_OUT_TICKS) + ticksOf((metres - toKerb) / pace) - tick);
}

/** The rear seat across from the driver's side: a child gets in there by the kerb, and nobody waits for her at a door. */
export const CHILD_SEAT = 3;

/** The way of somebody who does not take the shortest (`Company.way`): the first `count` of `nodes`. */
export type Way = { nodes: Uint16Array; count: number };

/**
 * People who go together: the tick they are all at the door, the pace (m/s) they keep, and whose way and waits at the lights they take (-1: her own). Whoever leads takes the car of `owner` (-1: with a `child` along the one that
 * suits, if any; else on foot), in which two `turns` at a door; whoever goes with a leader who drives has seat `seat` in it. `from`: the walk node she sets out from, when it is no door.
 */
export type Company = { start: number; pace: number; lead: number; owner: number; seat: number; turns: boolean; child: boolean; from?: number; way?: Way };

/** Company on foot. */
export const onFoot = (): Company => ({ start: 0, pace: 0, lead: -1, owner: NO_PLACE, seat: 0, turns: false, child: false });

const handInHand: Company = { ...onFoot(), seat: CHILD_SEAT, child: true };

/** `resident` with the small `child` she takes along from `tick` on (`Duties.bringAlong`, once her leg is planned): no faster than the child. Null for `NO_PLACE`, nobody. */
export function withChild(state: CityState, resident: number, child: number, tick: number): Company | null {
  if (child === NO_PLACE) return null;
  handInHand.turns = false;
  handInHand.child = true;
  handInHand.start = Math.max(doorTick(state, resident, tick), doorTick(state, child, tick));
  handInHand.pace = paceWith(state, child, tick, state.floats[resident * RESIDENT_FLOAT_STRIDE + RESIDENT_FLOAT.pace]!);
  return handInHand;
}

/** The owner of the car `resident` takes from `current` to `destination`, `metres` away: with company the one they agreed on, or one with a bench for a child; none, she walks. */
function carFor(state: CityState, resident: number, current: number, destination: number, purpose: number, metres: number, tick: number, company: Company | null): number {
  if (company !== null && (company.owner !== NO_PLACE || !company.child)) return company.owner;
  // Whoever fetches a child from school has her along on the way back.
  return chooseCar(state, resident, current, destination, purpose, metres, tick, company === null && purpose !== PURPOSE.schoolRun ? 1 : BENCH_SEATS);
}

/**
 * Plans the walk from where resident `resident` dwells to `destination` and a stay there, by car when one of the household's is free and within a short walk and the trip is long (`chooseCar`): the walk to the car,
 * the drive, the walk in, all one leg of the path. False (nothing written) when no walk of the allowed length exists. The needs it keeps are `state.scratchNeeds`.
 * A `customer`'s stay ends when the place shuts; one who reaches it shut finds the door closed: no seat, no dwell, she decides again there.
 * With `company` she sets off when they all do, at their pace, and waits at the lights where whoever leads does, or rides in her car.
 */
export function planLeg(state: CityState, resident: number, tick: number, destination: number, purpose: number, dwellTicks: number, customer = false, company: Company | null = null): boolean {
  const base = resident * RESIDENT_INT_STRIDE;
  const floatBase = resident * RESIDENT_FLOAT_STRIDE;
  const current = placeNow(state, resident, tick);
  if (!admits(state, resident, destination, dayOf(tick, state.startHour))) return false;
  if (destination !== current && takesSpot(purpose) && isFull(state, destination)) return false;
  const hour = hourOfDay(tick, state.startHour);
  const fearWeight = isNight(hour) ? NIGHT_FEAR_WEIGHT : 1;
  // Whoever rides in the leader's car goes her way: nothing to look up. From a node of the street (`Company.from`) she is in no room to walk out of.
  const rides = company !== null && company.lead >= 0 && intAt(state, company.lead, RESIDENT_INT.carOwner) !== NO_PLACE;
  const street = company?.from;
  const way = company?.way;
  if (way !== undefined) state.pathNodes.set(way.nodes.subarray(0, way.count), resident * MAX_PATH_NODES);
  const count = rides ? 1 : (way?.count ?? state.finder.find(street ?? state.index.doorNode[current]!, state.index.doorNode[destination]!, state.fear, fearWeight, state.pathNodes, resident * MAX_PATH_NODES, MAX_PATH_NODES));
  if (count === 0) return false;
  const wasFighting = state.ints[base + RESIDENT_INT.legPurpose] === PURPOSE.fight;
  const isFromElsewhere = isElsewhere(state, resident, tick);
  const inHand = inHandOnSpot(state, resident, tick);
  // Still walking out of a room (a reaction re-plans her): that walk goes on to the door, and the new leg sets off from it.
  const out = street === undefined ? walkingOutUntil(state, resident, tick) : -1;
  const left = out >= 0 ? state.ints[base + RESIDENT_INT.leftSpot]! : street === undefined ? leftSpotOf(state, resident, current, tick) : NO_SEAT;
  releaseSeat(state, resident);
  state.ints[base + RESIDENT_INT.pathCount] = count;
  let metres = measurePath(state, resident);
  clearDriveLeg(state, resident);
  const owner = rides ? NO_PLACE : carFor(state, resident, current, destination, purpose, metres, tick, company);
  const stand = owner === NO_PLACE ? NO_PLACE : carStandsAt(state, owner, tick);
  const byCar = owner !== NO_PLACE && planCarPath(state, resident, owner, current, stand, destination, fearWeight);
  if (byCar) metres = measurePath(state, resident);
  if (byCar && company !== null) takeCarSeat(state, resident, SEAT_DRIVER, company.turns);
  const pace = company === null ? state.floats[floatBase + RESIDENT_FLOAT.pace]! : company.pace;
  const hurries = purpose === PURPOSE.flee || purpose === PURPOSE.race;
  // In rain whoever goes alone for herself hurries; a company keeps its pace, and who is due somewhere has reckoned with her own.
  const haste = customer && company === null ? hasteAt(state, tick) : 1;
  const factor = hurries ? FLEE_SPEED_FACTOR * (1 + FLEE_FITNESS_SPAN * (2 * fitnessOf(state, resident) - 1)) : haste;
  state.floats[floatBase + RESIDENT_FLOAT.speed] = pace * factor;
  // After her speed: when she has to set out for his car is reckoned with it.
  if (rides && !rideWith(state, resident, company.lead, company.seat, current, destination)) return false;
  clearWaits(state, resident);
  // The leg sets off once she has walked out of the room she was in; one seen in no room waits for her bus where she is. People who go together do not take it.
  const ready = out >= 0 ? out : tick + walkOutTicks(state, resident, current, left);
  const byBus = company === null && !byCar && planBus(state, resident, ready, ready === tick, current, destination, purpose, metres, fearWeight);
  const start = byBus ? busTrip.start : rides ? carRide.start : company === null ? ready : Math.max(ready, company.start);
  const onFoot = company === null && !hurries && !byCar && !byBus;
  const reads = onFoot && haste === 1 && likesToRead(state, resident, tick, purpose) && mayDawdle(state, resident, tick, destination, purpose, start + ticksOf(metres / (pace * TEXTING_PACE)));
  if (reads) state.floats[floatBase + RESIDENT_FLOAT.speed] = pace * TEXTING_PACE;
  noteReading(state, resident, tick, reads);
  const waits = byCar || byBus || rides ? 0 : company !== null && company.lead >= 0 ? takeWaits(state, resident, company.lead) : planWaits(state, resident, start);
  const legTicks = byBus ? busTrip.ticks : rides ? carRide.ticks : byCar ? timeCarLeg(state, resident, start, owner, stand, destination, metres) : Math.max(1, ticksOf(metres / state.floats[floatBase + RESIDENT_FLOAT.speed]!)) + waits;
  const arrive = start + legTicks;
  const stay = stayOnArrival(state, resident, destination, arrive, Math.max(1, dwellTicks), customer);
  // A leg from a door she found shut (a stay of 0) or stood outside at is not drawn coming out of it.
  if (out < 0 && (street !== undefined || state.ints[base + RESIDENT_INT.nextDecisionTick] === state.ints[base + RESIDENT_INT.arriveTick] || isOutdoorPurpose(state.ints[base + RESIDENT_INT.legPurpose]!))) state.ints[base + RESIDENT_INT.flags] |= FLAG.fromOutside;
  else state.ints[base + RESIDENT_INT.flags] &= ~FLAG.fromOutside;
  state.ints[base + RESIDENT_INT.leftSpot] = left;
  state.ints[base + RESIDENT_INT.fromPlace] = current;
  state.ints[base + RESIDENT_INT.place] = destination;
  state.ints[base + RESIDENT_INT.departTick] = start;
  state.ints[base + RESIDENT_INT.arriveTick] = start + legTicks;
  state.ints[base + RESIDENT_INT.nextDecisionTick] = start + legTicks + stay;
  beginAnew(state, resident, tick, purpose);
  logHistory(state, resident, VISIT_BASE + purpose, destination, tick);
  if (PURPOSE_MOODS[purpose]! !== -1) setVisitMood(state, resident, VISIT_BASE + purpose, tick);
  if (stay > 0) takeSeat(state, resident, destination, purpose);
  if (isFromElsewhere) goOnFrom(state, resident, wasFighting, tick);
  else clearAside(state, resident);
  packHands(state, resident, tick, inHand);
  if (purpose === NEED.rest && destination === state.ints[base + RESIDENT_INT.home]) wakeToEat(state, resident);
  markDirty(state, resident);
  return true;
}

/** A sweeper stands this long (game minutes) at a door he has swept to, and waits this long at the depot when nothing lies about. */
const SWEEP_MINUTES = 4;
const DEPOT_MINUTES = 15;

/** At a place in the open a sweeper goes on to the spot nearest what he has come for, and stays as much longer. */
function goSweepSpot(state: CityState, resident: number, place: number): void {
  const base = resident * RESIDENT_INT_STRIDE;
  if (state.map.places[place]!.openAir === undefined || state.ints[base + RESIDENT_INT.seat] !== NO_SEAT) return;
  claimSpotNear(state, resident, place, sweptNext.x, sweptNext.z);
  state.ints[base + RESIDENT_INT.nextDecisionTick]! += walkOutTicks(state, resident, place, state.ints[base + RESIDENT_INT.seat]!);
}

/** A sweeper on his shift goes on to the oldest litter in the city, or waits at the bus stop, his depot, while there is none; false for anyone else. */
function sweepOn(state: CityState, resident: number, current: number, tick: number): boolean {
  if (!isSweeping(state, resident, tick)) return false;
  state.scratchNeeds[NEED.work] = 0;
  const next = nextToSweep(state, resident, current);
  if (next !== NO_PLACE) {
    if (!planLeg(state, resident, tick, next, PURPOSE.sweep, SWEEP_MINUTES * TICKS_PER_GAME_MINUTE)) return false;
    goSweepSpot(state, resident, next);
    return true;
  }
  const depot = intAt(state, resident, RESIDENT_INT.work);
  if (depot !== current) return planLeg(state, resident, tick, depot, NEED.work, DEPOT_MINUTES * TICKS_PER_GAME_MINUTE);
  stayPut(state, resident, tick, depot, DEPOT_MINUTES * TICKS_PER_GAME_MINUTE, NEED.work);
  return true;
}

/** Sends a resident who is dwelling to `destination` now (a story's or an event's errand, with `company` as `planLeg`), with their needs worked out to `tick`; false when no walk exists. */
export function sendResidentTo(state: CityState, resident: number, tick: number, destination: number, purpose: number, dwellTicks: number, company: Company | null = null): boolean {
  settleBody(state, resident, tick);
  workOutNeeds(state, resident, tick);
  return planLeg(state, resident, tick, destination, purpose, dwellTicks, false, company);
}

/** A resident is made to dwell at `place` (where they are, by default) for `purpose` until `dwellTicks` have gone, with their needs worked out to `tick`. */
export function standOutside(state: CityState, resident: number, tick: number, purpose: number, dwellTicks: number, place = state.ints[resident * RESIDENT_INT_STRIDE + RESIDENT_INT.place]!): void {
  settleBody(state, resident, tick);
  workOutNeeds(state, resident, tick);
  stayPut(state, resident, tick, place, dwellTicks, purpose);
}

/** Puts the next appointment of her story into the state's slot, for `resident` at `place` from tick `there` on; the walk to it (ticks), -1 for none. One that is over before she could be there is let go, but not by the cast, who have nothing else to do. */
function walkToStory(state: CityState, resident: number, place: number, there: number): number {
  const slot = state.appointment;
  let after = Math.max(intAt(state, resident, RESIDENT_INT.storyTick), there);
  while (nextAppointment(state, resident, after, slot)) {
    const walk = slot.place === place ? 0 : walkTicks(state, resident, place, slot.place, there);
    after = slot.arriveTick + slot.dwellTicks;
    if (isNamed(state, resident) || there + walk < after) return walk;
  }
  return -1;
}

/** Whether a funeral or a small child comes before `resident`'s story. */
function isKeptFromStory(state: CityState, resident: number, tick: number): boolean {
  return intAt(state, resident, RESIDENT_INT.charge) !== NO_PLACE || isFuneralDay(state, resident, tick);
}

/** The tick `resident`, at `place` from tick `there` on, has to leave it at for the next appointment of a story beside her own life; `NEVER_TICK` for one with none. */
function storyLeaveTick(state: CityState, resident: number, place: number, there: number): number {
  const walk = isNamed(state, resident) || isKeptFromStory(state, resident, there) ? -1 : walkToStory(state, resident, place, there);
  return walk < 0 ? NEVER_TICK : state.appointment.arriveTick - walk - longestWalkOutTicks(state, resident, place) - SCHEDULE_SLACK_TICKS;
}

/** Whether some story waits for `resident`: hers, or the one she learns, her one time alone. A lesson does not. */
function tellsAny(state: CityState, resident: number): boolean {
  const role = roleOf(state, resident);
  const learns = learnsOf(state, resident);
  return (role !== NO_PLACE && tells(state, resident, role)) || (learns !== NO_PLACE && tells(state, resident, learns));
}

/** So long before he drives off for the morning somebody stays by his car. */
const BEFORE_DRIVE_TICKS = 6 * TICKS_PER_GAME_HOUR;

/** Whether going from `current` to `place` now and staying `stay` ticks would bring `resident`, who has a story beside a life of her own, too late to its next appointment. The ways are only looked up when they could be. */
export function missesStory(state: CityState, resident: number, tick: number, current: number, place: number, stay: number): boolean {
  if (place === current || place === NO_PLACE || isNamed(state, resident) || isKeptFromStory(state, resident, tick) || walkToStory(state, resident, current, tick) < 0) return false;
  const { place: mast, arriveTick, purpose } = state.appointment;
  // Whoever drives off to it goes nowhere on foot before: he would be there without the car.
  if (purpose === PURPOSE.driveOut && arriveTick - tick < BEFORE_DRIVE_TICKS && place !== carStandsAt(state, resident, tick)) return true;
  if (place === mast || tick + stay + ticksOver(state, resident, tick, WAY_AT_MOST * (distanceBetween(state, current, place) + distanceBetween(state, place, mast))) <= arriveTick) return false;
  const there = tick + leaveTicks(state, resident, tick, current, place);
  const onward = walkTicks(state, resident, place, mast, there);
  return there < tick || onward < 0 || there + stay + onward + longestWalkOutTicks(state, resident, place) + SCHEDULE_SLACK_TICKS > arriveTick;
}

/** Whoever has no time to go home first waits for her story's appointment where it is, if it begins within this. */
const WAITS_THERE_TICKS = 2 * TICKS_PER_GAME_HOUR;

/** Somebody who has a story beside a life of her own keeps its appointment, unless a funeral or a small child comes first; whoever she is out with goes on without her. */
function keepStory(state: CityState, resident: number, tick: number, current: number): boolean {
  if (isKeptFromStory(state, resident, tick) || !keepAppointment(state, resident, tick, current)) return false;
  leaveGroup(state, resident);
  return true;
}

/** The appointment of a story that is due: leaves in time to be there at the appointed tick, or before it when home is too far to go to first. */
function keepAppointment(state: CityState, resident: number, tick: number, current: number): boolean {
  const waitsThere = missesStory(state, resident, tick, current, intAt(state, resident, RESIDENT_INT.home), 0);
  if (walkToStory(state, resident, current, tick) < 0) return false;
  const slot = state.appointment;
  const walk = slot.place === current ? 0 : leaveTicks(state, resident, tick, current, slot.place);
  // Come to a door with no time left to walk in and out again before she is due elsewhere, she goes straight on.
  const inAndOut = slot.place !== current && leftSpotOf(state, resident, current, tick) === LEFT_DOOR ? 2 * longestWalkOutTicks(state, resident, current) : 0;
  const isEarly = tick < slot.arriveTick - walk - SCHEDULE_SLACK_TICKS - inAndOut;
  if (walk < 0 || !isOpen(state, slot.place, tick) || (isEarly && !(waitsThere && slot.arriveTick - tick <= WAITS_THERE_TICKS))) return false;
  state.ints[resident * RESIDENT_INT_STRIDE + RESIDENT_INT.storyTick] = slot.arriveTick;
  if (slot.place === current) stayPut(state, resident, tick, current, slot.arriveTick + slot.dwellTicks - tick, slot.purpose);
  else if (!planLeg(state, resident, tick, slot.place, slot.purpose, slot.dwellTicks - (isEarly ? tick + walk - slot.arriveTick : Math.max(0, tick + walk - slot.arriveTick)))) return false;
  noteLesson(state, resident, slot.purpose);
  return true;
}

/** A named resident's walk is worth taking only if they get there in time to leave again for their next appointment. */
function walkFitsBeforeAppointment(state: CityState, resident: number, tick: number, current: number, destination: number): boolean {
  const slot = state.appointment;
  if (!nextAppointment(state, resident, Math.max(intAt(state, resident, RESIDENT_INT.storyTick), tick), slot)) return true;
  const there = leaveTicks(state, resident, tick, current, destination);
  const onward = slot.place === destination ? 0 : walkTicks(state, resident, destination, slot.place, tick + Math.max(0, there));
  // Her spot there is not known yet: the longest walk out of it is allowed for.
  const outOfIt = slot.place === destination || onward < 0 ? 0 : longestWalkOutTicks(state, resident, destination);
  return there < 0 || onward < 0 || tick + there <= slot.arriveTick - onward - outOfIt - SCHEDULE_SLACK_TICKS;
}

/** A named resident does not sleep through their next appointment: the dwell just planned is cut to end in time to walk there. */
function cutDwellForAppointment(state: CityState, resident: number, tick: number): void {
  const slot = state.appointment;
  const base = resident * RESIDENT_INT_STRIDE;
  if (!nextAppointment(state, resident, Math.max(state.ints[base + RESIDENT_INT.storyTick]!, tick), slot)) return;
  const place = state.ints[base + RESIDENT_INT.place]!;
  const walk = slot.place === place ? 0 : leaveTicks(state, resident, state.ints[base + RESIDENT_INT.nextDecisionTick]!, place, slot.place);
  if (walk < 0) return;
  const leaveBy = slot.arriveTick - walk - SCHEDULE_SLACK_TICKS;
  if (leaveBy >= state.ints[base + RESIDENT_INT.nextDecisionTick]!) return;
  state.ints[base + RESIDENT_INT.nextDecisionTick] = Math.max(state.ints[base + RESIDENT_INT.arriveTick]!, leaveBy, tick + 1);
}

/** The tick `resident`, at `place` from tick `there` on, has to leave it at to walk to the next shift that starts from `tick` on, each a little before the hour by their number; `NEVER_TICK` for one with none, or who is at work. */
function shiftLeaveTick(state: CityState, resident: number, place: number, there: number, tick: number): number {
  const work = intAt(state, resident, RESIDENT_INT.work);
  if (work === NO_PLACE || work === place || (intAt(state, resident, RESIDENT_INT.flags) & FLAG.laidOff) !== 0) return NEVER_TICK;
  const ofDay = (tick + state.startHour * TICKS_PER_GAME_HOUR) % TICKS_PER_GAME_DAY;
  const starts = tick + ((shiftStartOf(state, resident) * TICKS_PER_GAME_HOUR - ofDay + TICKS_PER_GAME_DAY) % TICKS_PER_GAME_DAY);
  return starts - (arrivalAtWork(state, resident, place, there) - there) - (resident % CLOSING_STAGGER_TICKS);
}

/** Staff do not sleep through their shift: the dwell just planned is cut to end in time to walk there (`shiftLeaveTick`); one that would end before they were well in the room is not, and they are late. */
export function cutDwellForShift(state: CityState, resident: number, tick: number): void {
  const base = resident * RESIDENT_INT_STRIDE;
  const work = state.ints[base + RESIDENT_INT.work]!;
  const place = state.ints[base + RESIDENT_INT.place]!;
  if (work === NO_PLACE || state.venues.opensAt[work]! < 0) return;
  // Asked for when they are there: a car they drive home in is theirs to take again only once it is parked.
  const there = Math.max(tick, state.ints[base + RESIDENT_INT.arriveTick]!);
  const leaveBy = shiftLeaveTick(state, resident, place, there, tick);
  if (leaveBy <= there + longestWalkOutTicks(state, resident, place) || leaveBy >= state.ints[base + RESIDENT_INT.nextDecisionTick]!) return;
  state.ints[base + RESIDENT_INT.nextDecisionTick] = leaveBy;
}

/** No way through the streets is longer than this many times the straight line: with more time than that left, it is not looked up. */
const WAY_AT_MOST = 3;
/** Nobody sets out in the evening for less than this long somewhere. */
const LEAST_OUTING_TICKS = 20 * TICKS_PER_GAME_MINUTE;

/** Decision ticks `resident` takes over `metres` at `tick`, no faster than the child she has along. */
function ticksOver(state: CityState, resident: number, tick: number, metres: number): number {
  const pace = state.floats[resident * RESIDENT_FLOAT_STRIDE + RESIDENT_FLOAT.pace]!;
  const child = intAt(state, resident, RESIDENT_INT.charge);
  return Math.ceil((metres / (child === NO_PLACE ? pace : paceWith(state, child, tick, pace))) * DECISION_HZ);
}

/** Whether a stay at `place` for `purpose` is an evening out, which goes on after others are home. */
function isNightOut(state: CityState, place: number, purpose: number): boolean {
  const venue = state.venues.venueOf[place]!;
  return purpose === PURPOSE.partyGuest || purpose === PURPOSE.sleepRough || venue === VENUE.bar || isForAdults(venue);
}

/** The tick `resident` has to leave `from`, where her row has her, at to be home in time (`homeByTick`), reckoned at `tick`; her bedtime itself when that is home, `NEVER_TICK` for one who stays out late. The way is only looked up when it could be before `until`. */
export function homeLeaveTick(state: CityState, resident: number, from: number, tick: number, until: number): number {
  const home = intAt(state, resident, RESIDENT_INT.home);
  if (home === NO_PLACE || intAt(state, resident, RESIDENT_INT.legPurpose) === PURPOSE.sleepRough || keepsLateHours(state, resident, tick)) return NEVER_TICK;
  if (from === home) return bedTickOf(state, resident, tick);
  const homeBy = homeByTick(state, resident, tick, isNightOut(state, from, intAt(state, resident, RESIDENT_INT.legPurpose)));
  const atLeast = homeBy - ticksOver(state, resident, tick, WAY_AT_MOST * distanceBetween(state, from, home));
  if (atLeast > until) return atLeast;
  // The way she will take at that hour: round the streets she is afraid of it can be twice as long as the short one, and she came home hours late.
  const metres = wayMetres(state, from, home, homeBy);
  return metres < 0 ? NEVER_TICK : homeBy - ticksOver(state, resident, tick, metres) - longestWalkOutTicks(state, resident, from);
}

/** The tick `resident`, at `place` from tick `there` on, has to leave it at for whatever waits for her next: her shift, a funeral, school, a child to fetch from it, or home before the night (at home: to be in, and to bed); `NEVER_TICK` when nothing does. */
export function dueTick(state: CityState, resident: number, place: number, there: number, tick = there): number {
  const isAtHome = place === intAt(state, resident, RESIDENT_INT.home);
  let night = NEVER_TICK;
  if (!isAtHome) night = homeLeaveTick(state, resident, place, there, there + LEAST_OUTING_TICKS);
  else if (!keepsLateHours(state, resident, there)) night = Math.min(bedTickOf(state, resident, there), homeByTick(state, resident, there, false));
  return Math.min(night, dutyTick(state, resident, place, there, tick));
}

/** As `dueTick`, but for the night: her shift, a funeral, school or a child to fetch from it. */
function dutyTick(state: CityState, resident: number, place: number, there: number, tick: number): number {
  // The next shift from `tick` on: one that begins while she is on her way there is not tomorrow's.
  return Math.min(shiftLeaveTick(state, resident, place, there, tick), funeralLeaveTick(state, resident, place, there), schoolLeaveTick(state, resident, place, there), fetchLeaveTick(state, resident, place, there), storyLeaveTick(state, resident, place, there));
}

/** What people walk to in their own time: nobody waits for them there. */
const OWN_TIME: ReadonlySet<number> = new Set([NEED.rest, NEED.food, NEED.social, NEED.errand, NEED.solitude, PURPOSE.coffee, PURPOSE.stoopSit, PURPOSE.loiter]);

/** Whether `resident`, setting out at `tick` for `place` and there at `late` if she takes her time, costs nobody anything by it, herself neither: everybody else reckons with her pace. The place is open for a while yet, and nothing is due until then. */
function mayDawdle(state: CityState, resident: number, tick: number, place: number, purpose: number, late: number): boolean {
  if (!OWN_TIME.has(purpose) || (intAt(state, resident, RESIDENT_INT.flags) & FLAG.cast) !== 0) return false;
  if (isNight(hourOfDay(tick, state.startHour)) && keepsLateHours(state, resident, tick)) return false;
  const until = late + LEAST_OUTING_TICKS;
  return (place === intAt(state, resident, RESIDENT_INT.home) || isOpen(state, place, until)) && until <= dueTick(state, resident, place, late, tick);
}

/** `resident` has a meal at home, where she is, and does not linger over it. */
export function sitDownToEat(state: CityState, resident: number, tick: number, home: number): void {
  stayPut(state, resident, tick, home, dwellTicksOf(PLACE_KIND.food, 0), NEED.food);
}

/** Whether `resident`, her needs worked out, has a meal while she waits: at home, hungry, with `ticks` to spare for it. */
export function eatsMeanwhile(state: CityState, resident: number, tick: number, ticks: number): boolean {
  const home = intAt(state, resident, RESIDENT_INT.home);
  if (intAt(state, resident, RESIDENT_INT.place) !== home || ticks < dwellTicksOf(PLACE_KIND.food, 0) || !eatsFirst(state, resident)) return false;
  sitDownToEat(state, resident, tick, home);
  return true;
}

/** Whoever comes home hungry by the leg just planned does not go straight to bed: she decides again at the door. */
function wakeToEat(state: CityState, resident: number): void {
  const next = resident * RESIDENT_INT_STRIDE + RESIDENT_INT.nextDecisionTick;
  const arrive = intAt(state, resident, RESIDENT_INT.arriveTick);
  workOutNeeds(state, resident, arrive);
  if (eatsFirst(state, resident)) state.ints[next] = Math.min(state.ints[next]!, arrive + 1);
}

/** Bedtime, or the time to set out home for it: she goes home, has something to eat if she is hungry, and stays in bed until she gets up. */
function turnIn(state: CityState, resident: number, tick: number, current: number): boolean {
  if (tick < homeLeaveTick(state, resident, current, tick, tick)) return false;
  const base = resident * RESIDENT_INT_STRIDE;
  const home = state.ints[base + RESIDENT_INT.home]!;
  const wake = wakeTickOf(state, resident, tick);
  if (current !== home) {
    if (!planLeg(state, resident, tick, home, NEED.rest, Math.max(1, wake - tick))) return false;
    // A stay is counted from her coming in: the walk is off the night, not on top of the morning.
    const next = base + RESIDENT_INT.nextDecisionTick;
    state.ints[next] = Math.min(state.ints[next]!, Math.max(state.ints[base + RESIDENT_INT.arriveTick]! + 1, wake));
    return true;
  }
  if (eatsFirst(state, resident)) sitDownToEat(state, resident, tick, home);
  else stayPut(state, resident, tick, home, wake - tick, NEED.rest);
  return true;
}

/** Whether `resident` would set out too late for `place` (for `purpose`) to be home in time (`homeByTick`) after `LEAST_OUTING_TICKS` there. */
export function isTooLateFor(state: CityState, resident: number, tick: number, current: number, place: number, purpose: number): boolean {
  const home = intAt(state, resident, RESIDENT_INT.home);
  if (home === NO_PLACE || place === home || keepsLateHours(state, resident, tick)) return false;
  const left = homeByTick(state, resident, tick, isNightOut(state, place, purpose)) - LEAST_OUTING_TICKS - tick;
  const straight = distanceBetween(state, current, place) + distanceBetween(state, place, home);
  if (ticksOver(state, resident, tick, straight) > left) return true;
  if (ticksOver(state, resident, tick, WAY_AT_MOST * straight) <= left) return false;
  return ticksOver(state, resident, tick, wayMetres(state, current, place, tick) + wayMetres(state, place, home, tick + left)) > left;
}

/** Whether setting out for `place` (`work`: for a shift there) would cost `resident` a funeral, her story's appointment, or a child of hers the way home from school with her, that she can still get to from here. */
function missesDuty(state: CityState, resident: number, tick: number, current: number, place: number, work: boolean): boolean {
  const mourns = funeralLeaveTick(state, resident, current, tick) !== NEVER_TICK;
  if (work) return mourns && isFuneralDay(state, resident, tick);
  const isHome = place === intAt(state, resident, RESIDENT_INT.home);
  if (partyIsNear(state, resident, tick) && missesParty(state, resident, tick, current, place, tick + ticksOver(state, resident, tick, walkMetres(state, current, place)), isHome ? 0 : LEAST_OUTING_TICKS)) return true;
  if (missesStory(state, resident, tick, current, place, isHome ? 0 : LEAST_OUTING_TICKS)) return true;
  const fetches = fetchLeaveTick(state, resident, current, tick) !== NEVER_TICK;
  if (!mourns && !fetches) return false;
  const there = tick + ticksOver(state, resident, tick, walkMetres(state, current, place));
  return (mourns && isTooShort(there, funeralLeaveTick(state, resident, place, there))) || (fetches && isTooShort(there, fetchLeaveTick(state, resident, place, there)));
}

/** Whether a stay from tick `there` that has to end at `leaveBy` (`NEVER_TICK`: it is too late by then) is not worth setting out for. */
function isTooShort(there: number, leaveBy: number): boolean {
  return leaveBy === NEVER_TICK || leaveBy < there + LEAST_OUTING_TICKS;
}

/** A funeral, school, a child to be fetched from it or (unless she is at work, or resting or eating at home already) bedtime is not stayed through: the dwell just planned is cut to end in time to walk there, once she has had time to walk into the room and out. */
export function cutDwellForDuty(state: CityState, resident: number, tick: number): void {
  const base = resident * RESIDENT_INT_STRIDE;
  const place = state.ints[base + RESIDENT_INT.place]!;
  const there = Math.max(tick, state.ints[base + RESIDENT_INT.arriveTick]!);
  const until = state.ints[base + RESIDENT_INT.nextDecisionTick]!;
  const purpose = state.ints[base + RESIDENT_INT.legPurpose]!;
  // Whoever is away by the bus is back when it is.
  const isAway = purpose === PURPOSE.busAway && state.transit !== null;
  const staysOn = isAway || (place === state.ints[base + RESIDENT_INT.home] ? purpose === NEED.rest || purpose === NEED.food : purpose === NEED.work);
  const bed = staysOn ? NEVER_TICK : homeLeaveTick(state, resident, place, there, until);
  const leaveBy = Math.min(bed, funeralLeaveTick(state, resident, place, there), schoolLeaveTick(state, resident, place, there), fetchLeaveTick(state, resident, place, there), storyLeaveTick(state, resident, place, there), partyCallTick(state, resident, place, there, tick));
  if (leaveBy >= until) return;
  const least = there + 1 + 2 * longestWalkOutTicks(state, resident, place);
  state.ints[base + RESIDENT_INT.nextDecisionTick] = Math.min(until, Math.max(least, leaveBy));
}

/** Whether `resident` ends a shift as the only clerk at `place`'s counter with its doors open: they stay on until another has come in, or it shuts. */
function aloneAtCounter(state: CityState, resident: number, place: number, tick: number): boolean {
  const { opensAt, seatBase, seatCount, standCount, clerkCount } = state.venues;
  const { ints } = state;
  const base = resident * RESIDENT_INT_STRIDE;
  if (ints[base + RESIDENT_INT.work] !== place || ints[base + RESIDENT_INT.legPurpose] !== NEED.work || ints[base + RESIDENT_INT.seat] === NO_SEAT) return false;
  if (opensAt[place]! < 0 || !isOpen(state, place, tick) || !withinHours(state, place, tick)) return false;
  const first = seatBase[place]! + seatCount[place]! + standCount[place]!;
  for (let spot = 0; spot < clerkCount[place]!; spot++) {
    const other = state.seatOwner[first + spot]!;
    if (other === NO_PLACE || other === resident) continue;
    const at = other * RESIDENT_INT_STRIDE;
    if (ints[at + RESIDENT_INT.arriveTick]! <= tick && ints[at + RESIDENT_INT.nextDecisionTick]! > tick) return false;
  }
  return true;
}

/** Closes a spell in hospital, in custody or away on the bus: a line for the return (and, from custody, a chance of giving crime up). */
function noteReturn(state: CityState, resident: number, tick: number, current: number): void {
  const base = resident * RESIDENT_INT_STRIDE;
  if ((state.ints[base + RESIDENT_INT.flags]! & FLAG.hurt) !== 0) {
    state.ints[base + RESIDENT_INT.flags] &= ~FLAG.hurt;
    logHistory(state, resident, EVENT_CODE.backFromHospital, current, tick);
    setMoodEvent(state, resident, EVENT_CODE.backFromHospital, tick);
  }
  if ((state.ints[base + RESIDENT_INT.flags]! & FLAG.custody) !== 0) {
    const away = isAway(state, resident);
    state.ints[base + RESIDENT_INT.flags] &= ~FLAG.custody;
    state.ints[base + RESIDENT_INT.cell] = NO_CELL;
    comeOut(state, resident, tick);
    if (residentDraws(state.seed, resident, STREAM.crime, tick)() < RELEASE_REFORM_CHANCE) state.ints[base + RESIDENT_INT.flags] &= ~FLAG.criminal;
    const code = away ? EVENT_CODE.cameBack : EVENT_CODE.released;
    logHistory(state, resident, code, current, tick);
    setMoodEvent(state, resident, code, tick);
  } else if (state.ints[base + RESIDENT_INT.legPurpose] === PURPOSE.busAway) {
    logHistory(state, resident, EVENT_CODE.backOnBus, current, tick);
  }
}

/** The fight of `resident` is over at `tick`: whoever swung at somebody and was neither parted from them nor taken away has won it. */
export function finishFight(state: CityState, resident: number, tick: number): void {
  const other = intAt(state, resident, RESIDENT_INT.fightPartner);
  const fought = intAt(state, resident, RESIDENT_INT.fightTick) !== NEVER_TICK && intAt(state, resident, RESIDENT_INT.fightPartedTick) === NEVER_TICK;
  if (fought && other > resident) noteEvent(state, resident, EVENT_CODE.wonFight, residentName(state, other), tick);
  endFight(state, resident);
}

/** `resident` is in no fight any more. */
export function endFight(state: CityState, resident: number): void {
  const base = resident * RESIDENT_INT_STRIDE;
  state.ints[base + RESIDENT_INT.fightTick] = NEVER_TICK;
  state.ints[base + RESIDENT_INT.fightPartner] = NO_PLACE;
  state.ints[base + RESIDENT_INT.fightPartedTick] = NEVER_TICK;
}

/** A neighbour dwelling at home comes out to talk or argue at the door from when the visitor gets there until the visitor leaves. */
function pullOut(state: CityState, neighbour: number, tick: number, purpose: number, visitor: number): void {
  standOutside(state, neighbour, tick, purpose, 1);
  const visiting = visitor * RESIDENT_INT_STRIDE;
  const at = neighbour * RESIDENT_INT_STRIDE;
  state.ints[at + RESIDENT_INT.arriveTick] = state.ints[visiting + RESIDENT_INT.arriveTick]!;
  state.ints[at + RESIDENT_INT.nextDecisionTick] = state.ints[visiting + RESIDENT_INT.nextDecisionTick]!;
  state.ints[at + RESIDENT_INT.companion] = visitor;
}

/** Someone out on their stoop within chatting distance who is on their own: the two talk, unless they keep to themselves. */
function linkNearbySitter(state: CityState, resident: number, tick: number): void {
  const home = intAt(state, resident, RESIDENT_INT.place);
  const sociable = traitOf(state, resident, TRAIT.sociability);
  for (let other = 0; other < state.capacity; other++) {
    const base = other * RESIDENT_INT_STRIDE;
    if (other === resident || state.ints[base + RESIDENT_INT.legPurpose] !== PURPOSE.stoopSit || state.ints[base + RESIDENT_INT.companion] !== NO_PLACE) continue;
    if (state.ints[base + RESIDENT_INT.alive] === 0 || state.ints[base + RESIDENT_INT.arriveTick]! > tick || state.ints[base + RESIDENT_INT.nextDecisionTick]! <= tick) continue;
    if (distanceBetween(state, home, state.ints[base + RESIDENT_INT.place]!) > SITTER_CHAT_REACH) continue;
    const housemates = state.ints[base + RESIDENT_INT.home] === intAt(state, resident, RESIDENT_INT.home);
    if (!housemates && (sociable + traitOf(state, other, TRAIT.sociability) < STRANGERS_TALK || opinionOf(state, resident, other, tick) === "bad" || opinionOf(state, other, resident, tick) === "bad")) continue;
    state.ints[base + RESIDENT_INT.companion] = resident;
    state.ints[resident * RESIDENT_INT_STRIDE + RESIDENT_INT.companion] = other;
    markDirty(state, other);
    return;
  }
}

/** What a chosen row does beyond the resident's own row: brings its neighbour out, joins a neighbour sitting out, or names the victim of a crime attempt. */
function afterInteraction(state: CityState, resident: number, tick: number, row: InteractionRow): void {
  const partner = state.chosenPartner;
  if (row.target === TARGET.neighbour && partner !== NO_PLACE) {
    pullOut(state, partner, tick, row.purpose, resident);
    state.ints[resident * RESIDENT_INT_STRIDE + RESIDENT_INT.companion] = partner;
  } else if (row.purpose === PURPOSE.stoopSit) linkNearbySitter(state, resident, tick);
  else if (crimeKindOf(row.purpose) !== CRIME_KIND.none) state.ints[resident * RESIDENT_INT_STRIDE + RESIDENT_INT.crimeVictim] = partner;
}

/** Home, whatever they would have chosen: someone let out of custody, or for whom it is too late in the evening for what they chose. */
function chooseHome(state: CityState, resident: number): void {
  state.chosenPlace = intAt(state, resident, RESIDENT_INT.home);
  state.chosenPurpose = NEED.rest;
  state.chosenRow = -1;
}

/** What has a claim on a person before her own wishes, and the child a grown-up takes along (`society-duties.ts`): handed in, since they plan their legs with this file. */
export type Duties = {
  /** What `resident` does now whatever she would rather; true: her next leg or stay is planned. */
  keep(state: CityState, resident: number, tick: number, current: number): boolean;
  /** She has no shift to go to, is out, and small children are alone at her home: true, she is on her way there. */
  goHomeToChildren(state: CityState, resident: number, tick: number, current: number): boolean;
  /** Whether small children would be left at home without a grown-up if she set out for `place`. */
  leavesChildren(state: CityState, resident: number, place: number, purpose: number, tick: number): boolean;
  /** The small child she takes along to `place`, or `NO_PLACE`. */
  childToTake(state: CityState, resident: number, place: number, purpose: number, tick: number): number;
  /** `child` comes along on the leg `resident` has just been given, for a stay of her own until tick `until`. */
  bringAlong(state: CityState, resident: number, child: number, tick: number, purpose: number, until: number): void;
};

/** Drink that took at least this share of a night's rest is felt in the morning (over three drinks still in the body at bedtime); a night is at least this long in bed (game minutes). */
const HANGOVER_LOSS = 0.25;
const NIGHT_MINUTES = 150;

function wakesHungover(state: CityState, resident: number, tick: number): boolean {
  if (state.floats[resident * RESIDENT_FLOAT_STRIDE + RESIDENT_FLOAT.sleepLoss]! < HANGOVER_LOSS) return false;
  return tick - intAt(state, resident, RESIDENT_INT.arriveTick) >= NIGHT_MINUTES * TICKS_PER_GAME_MINUTE;
}

/** One who walks out of a job stands out at its door this long (game minutes) before she goes. */
const WALK_OUT_MINUTES = 10;

/** What evenings and meals out have to say to a decision (`society-evenings.ts`): handed in, since they plan their legs with this file. */
export type Evenings = {
  /** She does what the people she is out with do; false: she decides for herself. */
  keepCompany(state: CityState, resident: number, tick: number): boolean;
  /** She and her partner have the evening to themselves, at home. */
  stayIn(state: CityState, resident: number, current: number, tick: number): boolean;
  /** She calls friends out, or takes the household out to eat. */
  goOut(state: CityState, resident: number, current: number, tick: number): boolean;
  /** She wakes with a hangover. */
  morningAfter(state: CityState, resident: number, tick: number): void;
  /** Her next leg or stay is written, after one at `current`. */
  afterwards(state: CityState, resident: number, current: number, tick: number): void;
};

/** Resident `resident`'s decision at the end of a dwell, at `tick`: a named resident's appointment first; for anybody else whoever she is out with, then her duties; then the best need or table row by utility; a leg to the place, or a stay. */
export function decideResident(state: CityState, resident: number, tick: number, evenings: Evenings | null = null, duties: Duties | null = null): void {
  const base = resident * RESIDENT_INT_STRIDE;
  const current = state.ints[base + RESIDENT_INT.place]!;
  const hour = hourOfDay(tick, state.startHour);
  const letOut = (state.ints[base + RESIDENT_INT.flags]! & FLAG.custody) !== 0;
  if ((state.ints[base + RESIDENT_INT.flags]! & FLAG.hurt) !== 0 && diesOfWounds(state, resident, tick)) return;
  settleBody(state, resident, tick);
  workOutNeeds(state, resident, tick);
  finishMeal(state, resident, tick);
  noteReturn(state, resident, tick, current);
  finishFight(state, resident, tick);
  if (wakesHungover(state, resident, tick)) {
    noteEvent(state, resident, EVENT_CODE.hungover, current, tick);
    evenings?.morningAfter(state, resident, tick);
  }
  const named = (state.ints[base + RESIDENT_INT.flags]! & FLAG.cast) !== 0;
  if (!named && !letOut && keepStory(state, resident, tick, current)) return;
  if (letOut) leaveGroup(state, resident);
  // Nobody is asked out who has a duty that day: a small child at the family's table goes where they go.
  else if (!named && evenings?.keepCompany(state, resident, tick) === true) return;
  if (!named && goAway(state, resident, tick, current)) return;
  if (letOut && !named && isDueAway(state, resident, tick) && planLeg(state, resident, tick, state.index.exitStops[resident % state.index.exitStops.length]!, PURPOSE.sentAway, 1)) return;
  if (named ? keepAppointment(state, resident, tick, current) : duties?.keep(state, resident, tick, current) === true) return;
  if (!named && hasHadEnough(state, resident, tick)) {
    stayPut(state, resident, tick, current, WALK_OUT_MINUTES * TICKS_PER_GAME_MINUTE, PURPOSE.stormOut);
    walkOut(state, resident, tick);
    return;
  }
  if (!letOut && !isFuneralDay(state, resident, tick) && sweepOn(state, resident, current, tick)) return;
  if (aloneAtCounter(state, resident, current, tick)) {
    // The same stay, longer: another one would begin her time at work anew, and could move her along the counter.
    state.ints[base + RESIDENT_INT.nextDecisionTick] = tick + staffTicksLeft(state, current, tick, STAY_MINUTES * TICKS_PER_GAME_MINUTE);
    markDirty(state, resident);
    if (named) cutDwellForAppointment(state, resident, tick);
    return;
  }
  const draw = residentDraws(state.seed, resident, STREAM.decision, state.ints[base + RESIDENT_INT.decisionCount]!);
  if (!named && !letOut && !isFuneralDay(state, resident, tick) && shiftIsDue(state, resident, current, tick)) {
    if (staysAway(state, resident, tick)) noteStayAway(state, resident, tick);
    else if (planLeg(state, resident, tick, state.ints[base + RESIDENT_INT.work]!, NEED.work, dwellTicksOf(PLACE_KIND.work, draw()))) {
      cutDwellForDuty(state, resident, tick);
      return;
    }
  }
  if (!named && !letOut) {
    const mayGoHome = !missesDuty(state, resident, tick, current, state.ints[base + RESIDENT_INT.home]!, false);
    if (mayGoHome && duties?.goHomeToChildren(state, resident, tick, current) === true) return;
    if (mayGoHome && evenings?.stayIn(state, resident, current, tick) === true) return;
    if (evenings?.goOut(state, resident, current, tick) === true) return;
  }
  const idea = ideaOf(state, resident, tick);
  const whimPlace = chooseByUtility(state, resident, current, tick, hour, draw, idea) ? state.chosenPlace : NO_PLACE;
  const whimPurpose = state.chosenPurpose;
  const goesOut = !named && state.chosenPlace !== NO_PLACE && state.chosenPlace !== current;
  const toWork = state.chosenPurpose === NEED.work;
  const tooLate = goesOut && !toWork && isTooLateFor(state, resident, tick, current, state.chosenPlace, state.chosenPurpose);
  // Only an evening out that still fits in goes before bed.
  const nightOut = goesOut && !tooLate && isNightOut(state, state.chosenPlace, state.chosenPurpose);
  // With no time to go home before her story's appointment she stays about, however late it is.
  const staysOut = !named && !letOut && missesStory(state, resident, tick, current, state.ints[base + RESIDENT_INT.home]!, 0);
  if (!named && !letOut && !nightOut && !staysOut && turnIn(state, resident, tick, current)) {
    cutDwellForShift(state, resident, tick);
    cutDwellForDuty(state, resident, tick);
    return;
  }
  if ((letOut && current !== state.ints[base + RESIDENT_INT.home]) || (tooLate && !staysOut)) chooseHome(state, resident);
  else if (goesOut && (missesDuty(state, resident, tick, current, state.chosenPlace, toWork) || (!toWork && duties?.leavesChildren(state, resident, state.chosenPlace, state.chosenPurpose, tick) === true))) {
    // She waits where she is until it is time.
    state.chosenPlace = NO_PLACE;
    state.chosenRow = -1;
  }
  const home = state.ints[base + RESIDENT_INT.home]!;
  const staysIn = state.chosenPlace === NO_PLACE || (state.chosenPlace === home && state.chosenPurpose === NEED.rest);
  // Nor does she set out hungry on what can wait, unless it is an idea she has taken: half an evening's walk later she would be starving.
  const canWait = idea === NO_IDEA && !toWork && state.chosenPurpose !== NEED.food && state.scratchNeeds[NEED.food]! >= LUNCH_HUNGER;
  if (current === home && (staysIn || canWait) && eatsFirst(state, resident)) {
    state.chosenPlace = home;
    state.chosenPurpose = NEED.food;
    state.chosenRow = -1;
  }
  const purpose = state.chosenPurpose;
  const row = state.chosenRow >= 0 ? INTERACTIONS[state.chosenRow]! : null;
  const walksAway = state.chosenPlace !== NO_PLACE && state.chosenPlace !== current;
  const place = walksAway && named && !walkFitsBeforeAppointment(state, resident, tick, current, state.chosenPlace) ? NO_PLACE : state.chosenPlace;
  const kind = place === NO_PLACE ? PLACE_KIND.home : state.index.kindOf[place]!;
  let dwell: number;
  // The bus has her back (`settleAway`).
  if (purpose === PURPOSE.busAway && state.transit !== null) dwell = TICKS_PER_GAME_DAY;
  else if (purpose === PURPOSE.busAway) dwell = Math.round((AWAY_MINUTES[0] + (AWAY_MINUTES[1] - AWAY_MINUTES[0]) * draw()) * TICKS_PER_GAME_MINUTE);
  else if (row !== null) dwell = Math.round((row.dwell[0] + (row.dwell[1] - row.dwell[0]) * draw()) * TICKS_PER_GAME_MINUTE);
  // Staff stay a shift wherever they work: a shop's own dwell is its customers', and its clerk left after 10 to 35 minutes.
  else dwell = dwellTicksOf(purpose === NEED.work ? PLACE_KIND.work : purpose === NEED.food ? PLACE_KIND.food : kind, draw());
  const customer = purpose !== NEED.work && !isOutdoorPurpose(purpose);
  const atWork = current === state.ints[base + RESIDENT_INT.work];
  const guest = !atWork && current !== home;
  // Outside a place's hours (its sign shows it shut), wrecked, or in a room full but for her (every seat and standing spot held, none hers), a customer is not kept inside it; nor is staff once the place has closed up or been wrecked: with nowhere else to go she goes home. A named resident whose walk home would make her miss her appointment waits at the shut place's door instead (`shutOut`): a stay outside is not a stay in it.
  // One who came to work as it was closing up is at its door still: the few ticks left would run her through the room to her spot.
  const lateForWork = atWork && state.ints[base + RESIDENT_INT.nextDecisionTick] === state.ints[base + RESIDENT_INT.arriveTick] && stayOnArrival(state, resident, current, tick, TICKS_PER_GAME_HOUR, false) === 0;
  const closedUp = atWork && (!isOpen(state, current, tick) || lateForWork || staffTicksLeft(state, current, tick, 1) === 0);
  // Done in a shop, with nothing else in mind, she does not hang about in it.
  const isDone = place === NO_PLACE && state.index.kindOf[current] === PLACE_KIND.shop;
  // Shut to her already in its last moments (`stayOnArrival`): she had the door closed on her, or has had her time in it, and another round of a tick or two would run her through the room.
  const shutNow = isDone || !isOpen(state, current, tick) || stayOnArrival(state, resident, current, tick, TICKS_PER_GAME_HOUR, true) === 0;
  const mustLeave = (guest || closedUp) && home !== NO_PLACE && (closedUp || shutNow || fullBesideHer(state, resident, current));
  const fitsHome = !mustLeave || (named ? walkFitsBeforeAppointment(state, resident, tick, current, home) : !staysOut);
  const shutIn = mustLeave && fitsHome;
  const shutOut = mustLeave && !fitsHome && (closedUp || shutNow);
  const along = duties !== null && customer && walksAway && !named && current === home ? duties.childToTake(state, resident, state.chosenPlace, purpose, tick) : NO_PLACE;
  if (place !== NO_PLACE && place !== current && planLeg(state, resident, tick, place, purpose, dwell, customer, withChild(state, resident, along, tick))) {
    if (along !== NO_PLACE) duties?.bringAlong(state, resident, along, tick, purpose, state.ints[base + RESIDENT_INT.nextDecisionTick]!);
    if (row !== null) afterInteraction(state, resident, tick, row);
  } else if (!(shutIn && (place !== current || customer) && planLeg(state, resident, tick, home, NEED.rest, dwellTicksOf(PLACE_KIND.home, draw())))) {
    if (shutOut) stayPut(state, resident, tick, current, STAY_MINUTES * TICKS_PER_GAME_MINUTE, PURPOSE.loiter);
    else if (place === NO_PLACE) stayPut(state, resident, tick, current, stayTicks(state, current, resident, guest, tick, STAY_MINUTES * TICKS_PER_GAME_MINUTE), NEED.rest);
    else if (place !== current) {
      const stayFor = row === null ? purpose : NEED.rest;
      stayPut(state, resident, tick, current, stayTicks(state, current, resident, guest && !isOutdoorPurpose(stayFor), tick, dwell), stayFor);
    } else {
      stayPut(state, resident, tick, current, stayTicks(state, current, resident, guest && customer, tick, dwell), purpose);
      if (row !== null) afterInteraction(state, resident, tick, row);
    }
  }
  if (named) {
    cutDwellForAppointment(state, resident, tick);
    settleAway(state, resident);
    return;
  }
  cutDwellForShift(state, resident, tick);
  cutDwellForDuty(state, resident, tick);
  settleAway(state, resident);
  evenings?.afterwards(state, resident, current, tick);
  if (whimPlace !== NO_PLACE) noteWhim(state, resident, whimPlace, whimPurpose, tick);
}
