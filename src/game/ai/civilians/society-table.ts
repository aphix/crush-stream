import { hypot2 } from "../../kernel/physics-core.js";
import { PLACE_KIND } from "../../world/openworld/walk-graph.ts";
import { TEEN_AGE } from "./civilian-ages.ts";
import { dayOf } from "./civilian-clock.ts";
import {
  COFFEE_DETOUR_METRES,
  COFFEE_LEAD_HOURS,
  CRIME_PER_DECISION,
  DECISION_JITTER,
  DISTANCE_SCALE,
  FEAR_AVOID,
  FLAG,
  HOURS_PER_GAME_DAY,
  JOB_AGE,
  MOOD_NEED_LEVEL,
  NEED,
  NEIGHBOUR_REACH,
  NIGHT_FEAR_WEIGHT,
  NIGHT_FROM_HOUR,
  NIGHT_TO_HOUR,
  NO_PLACE,
  PULL_LEAD_TICKS,
  PURPOSE,
  RESIDENT_INT,
  RESIDENT_INT_STRIDE,
  RETIRE_AGE,
  SHIFT_DWELL_MINUTES,
  SHIFT_HOURS_AFTER,
  SPECIES,
  TICKS_PER_GAME_HOUR,
  TICKS_PER_GAME_MINUTE,
  TIRED_REST_LEVEL,
} from "./civilian-constants.ts";
import { moodOf } from "./civilian-mood.ts";
import { hasLiving } from "./civilian-roles.ts";
import { TRAIT, traitOf } from "./civilian-traits.ts";
import { EVENT_CODE, MOOD } from "./civilian-names.ts";
import { admits, ageOf, isHomeless, type CityState } from "./civilian-state.ts";
import { SIGN } from "./feed-shown.ts";
import { placeCalls, SIGN_SPOT_COUNT, signAt } from "./feed-signs.ts";
import { SIGN_CALL, SIGN_SPOT } from "./resident-spine.ts";
import { carStandsAt } from "./society-cars.ts";
import { ladderShare, PLEASURE_RUNG } from "./needs.ts";
import { closingKitchen } from "./society-hunger.ts";
import { binToEatFrom, nextBottle } from "./society-litter.ts";
import { VENUE, isHourIn, isOutOfDoors } from "./society-venues.ts";
import { shiftStartOf } from "./society-hours.ts";
import { isDarkShut, isPlaceDark } from "./society-blackout.ts";
import { isRainedOff, isRainedShut } from "./society-rain.ts";
import { opinionOf } from "./rumor-memory.ts";
import { isFull } from "./society-seats.ts";

/** Who a resident is to the table: bits a row asks for any of. */
const JOB = { employed: 1, jobless: 2, broke: 4, retired: 8, child: 16, adult: 32, criminal: 64, wanted: 128, homeless: 256 } as const;
/** Where they must be now: anywhere, at home, or at their workplace after a shift's length of dwell. */
const FROM = { anywhere: 0, home: 1, work: 2 } as const;
/** How a row picks its place. */
export const TARGET = { coffeeOnTheWay: 1, coffee: 2, bar: 3, ownDoor: 5, neighbour: 6, shopDoor: 7, shopWithStaff: 8, stoopSitter: 9, parkedCar: 10, hideout: 11, club: 12, cardRoom: 13, redLamp: 14, openStudio: 15, doorway: 16, bottle: 17, pitch: 18, kitchen: 19, bin: 20, darkStoop: 21 } as const;

/** The age (years) a bar serves from. */
export const DRINKING_AGE = 21;

const moods = (...list: number[]): number => list.reduce((mask, mood) => mask | (1 << mood), 0);
/** A row that lists no moods takes any but afraid. */
const ANY_MOOD = 0;
const ALL_DAY = [0, HOURS_PER_GAME_DAY] as const;

/**
 * Mood x job x location -> what a resident does where. A row applies when the resident has any of `jobs` (0: any), all `traits` (FLAG bits), a mood in `moods` (none listed: any but afraid), is `from` where it says, in
 * `hours` [from, to) with the `need` at least `needLevel` (-1: no need). Its worth against a need's utility (0..1) is `strength` times the need's level; `target` picks the place, `dwell` is game minutes.
 * `lean` names a `TRAIT` and how much it tells: the row is worth 1 + lean times as much to those who have most of it, 1 - lean to those who have none (a lean under 0 the other way round).
 */
export type InteractionRow = {
  name: string;
  purpose: number;
  jobs: number;
  traits: number;
  moods: number;
  from: number;
  hours: readonly [number, number];
  need: number;
  needLevel: number;
  strength: number;
  target: number;
  dwell: readonly [number, number];
  lean?: readonly [trait: number, lean: number];
};

/** Sitting out on the stoop in the evening, and the hours someone is mugged on theirs: a mugger finds a victim only where one sits, so the muggings run from dusk to the last hour that starts a sit. */
const STOOP_EVENING = [17, 23] as const;
const MUG_HOURS = [20, 0] as const;
/** In a power cut a thief dares at any hour of the dark, and oftener (`CRIME_PER_DECISION`). */
const DUSK_TO_DAWN = [18, 6] as const;
const CRIME_IN_THE_DARK = 0.9;
const CALM_MOODS = moods(MOOD.fine, MOOD.happy, MOOD.proud, MOOD.lonely, MOOD.restless);
const LOW_MOODS = moods(MOOD.sad, MOOD.angry, MOOD.annoyed, MOOD.worried, MOOD.restless);

export const INTERACTIONS: readonly InteractionRow[] = [
  { name: "coffee on the way to work", purpose: PURPOSE.coffee, jobs: JOB.employed, traits: FLAG.coffeeFan, moods: ANY_MOOD, from: FROM.home, hours: [5, 10], need: -1, needLevel: 0, strength: 0.6, target: TARGET.coffeeOnTheWay, dwell: [15, 30] },
  { name: "morning coffee out of work", purpose: PURPOSE.coffee, jobs: JOB.jobless | JOB.retired, traits: FLAG.coffeeFan, moods: ANY_MOOD, from: FROM.home, hours: [7, 11], need: -1, needLevel: 0, strength: 0.5, target: TARGET.coffee, dwell: [20, 45] },
  { name: "a drink after work", purpose: PURPOSE.drink, jobs: JOB.employed, traits: FLAG.drinker, moods: ANY_MOOD, from: FROM.work, hours: [17, 3], need: NEED.rest, needLevel: TIRED_REST_LEVEL, strength: 0.8, target: TARGET.bar, dwell: [60, 150], lean: [TRAIT.thrill, 0.5] },
  { name: "a drink to forget", purpose: PURPOSE.drink, jobs: JOB.adult, traits: 0, moods: LOW_MOODS, from: FROM.anywhere, hours: [16, 3], need: -1, needLevel: 0, strength: 0.6, target: TARGET.bar, dwell: [45, 120], lean: [TRAIT.discipline, -0.8] },
  { name: "sitting out on the stoop in the evening", purpose: PURPOSE.stoopSit, jobs: JOB.adult, traits: 0, moods: CALM_MOODS, from: FROM.home, hours: STOOP_EVENING, need: NEED.social, needLevel: 0.25, strength: 0.5, target: TARGET.ownDoor, dwell: [30, 90], lean: [TRAIT.sociability, 0.4] },
  { name: "sitting out on the stoop by day", purpose: PURPOSE.stoopSit, jobs: JOB.retired | JOB.jobless, traits: 0, moods: CALM_MOODS, from: FROM.home, hours: [10, 15], need: NEED.social, needLevel: 0.25, strength: 0.5, target: TARGET.ownDoor, dwell: [30, 90], lean: [TRAIT.sociability, 0.4] },
  { name: "a chat with a neighbor", purpose: PURPOSE.stoopTalk, jobs: JOB.adult, traits: 0, moods: moods(MOOD.happy, MOOD.lonely, MOOD.fine, MOOD.proud), from: FROM.home, hours: [10, 20], need: NEED.social, needLevel: 0.4, strength: 0.45, target: TARGET.neighbour, dwell: [10, 25], lean: [TRAIT.sociability, 1] },
  { name: "an argument with a neighbor", purpose: PURPOSE.argue, jobs: JOB.adult, traits: 0, moods: moods(MOOD.angry, MOOD.annoyed), from: FROM.home, hours: [8, 22], need: -1, needLevel: 0, strength: 0.9, target: TARGET.neighbour, dwell: [8, 18], lean: [TRAIT.aggression, 1] },
  { name: "loitering when broke", purpose: PURPOSE.loiter, jobs: JOB.broke, traits: 0, moods: ANY_MOOD, from: FROM.home, hours: [11, 23], need: -1, needLevel: 0, strength: 0.4, target: TARGET.shopDoor, dwell: [30, 120], lean: [TRAIT.discipline, -0.5] },
  { name: "lifting from a shop", purpose: PURPOSE.shoplift, jobs: JOB.criminal, traits: 0, moods: ANY_MOOD, from: FROM.anywhere, hours: [10, 19], need: -1, needLevel: 0, strength: 0.9, target: TARGET.shopWithStaff, dwell: [10, 16] },
  { name: "mugging someone on their stoop", purpose: PURPOSE.mug, jobs: JOB.criminal, traits: 0, moods: ANY_MOOD, from: FROM.anywhere, hours: MUG_HOURS, need: -1, needLevel: 0, strength: 0.9, target: TARGET.stoopSitter, dwell: [10, 16], lean: [TRAIT.aggression, 0.8] },
  { name: "trying the parked cars", purpose: PURPOSE.breakIn, jobs: JOB.criminal, traits: 0, moods: ANY_MOOD, from: FROM.anywhere, hours: [22, 5], need: -1, needLevel: 0, strength: 0.9, target: TARGET.parkedCar, dwell: [10, 16], lean: [TRAIT.thrill, 0.5] },
  { name: "lying low while wanted", purpose: PURPOSE.flee, jobs: JOB.wanted, traits: 0, moods: ANY_MOOD, from: FROM.anywhere, hours: ALL_DAY, need: -1, needLevel: 0, strength: 1.5, target: TARGET.hideout, dwell: [45, 120] },
  // Tenants
  { name: "a night at the club", purpose: PURPOSE.clubQueue, jobs: JOB.adult, traits: 0, moods: CALM_MOODS, from: FROM.anywhere, hours: [21, 1], need: -1, needLevel: 0, strength: 0.8, target: TARGET.club, dwell: [6, 20], lean: [TRAIT.thrill, 0.9] },
  { name: "a game of cards for money", purpose: PURPOSE.knock, jobs: JOB.adult, traits: 0, moods: CALM_MOODS, from: FROM.anywhere, hours: [20, 1], need: -1, needLevel: 0, strength: 0.7, target: TARGET.cardRoom, dwell: [2, 4], lean: [TRAIT.thrill, 1] },
  { name: "the red lamp door", purpose: PURPOSE.redLamp, jobs: JOB.adult, traits: 0, moods: moods(MOOD.lonely, MOOD.restless, MOOD.fine), from: FROM.anywhere, hours: [19, 1], need: -1, needLevel: 0, strength: 0.35, target: TARGET.redLamp, dwell: [90, 180], lean: [TRAIT.discipline, -0.8] },
  { name: "an artist's open studio", purpose: PURPOSE.artShow, jobs: JOB.adult, traits: 0, moods: ANY_MOOD, from: FROM.anywhere, hours: [17, 22], need: -1, needLevel: 0, strength: 0.9, target: TARGET.openStudio, dwell: [30, 70], lean: [TRAIT.sociability, 0.6] },
  { name: "a doorway for the night", purpose: PURPOSE.sleepRough, jobs: JOB.homeless, traits: 0, moods: ANY_MOOD, from: FROM.anywhere, hours: [21, 2], need: -1, needLevel: 0, strength: 1.3, target: TARGET.doorway, dwell: [360, 440], lean: [TRAIT.sociability, -0.7] },
  { name: "cans and bottles for the deposit", purpose: PURPOSE.bottles, jobs: JOB.homeless, traits: 0, moods: ANY_MOOD, from: FROM.anywhere, hours: [6, 21], need: -1, needLevel: 0, strength: 0.6, target: TARGET.bottle, dwell: [2, 4], lean: [TRAIT.discipline, 0.5] },
  { name: "asking for change by a shop", purpose: PURPOSE.askChange, jobs: JOB.homeless, traits: 0, moods: ANY_MOOD, from: FROM.anywhere, hours: [8, 20], need: -1, needLevel: 0, strength: 0.5, target: TARGET.pitch, dwell: [40, 100], lean: [TRAIT.sociability, 0.5] },
  // CityServices
  { name: "what a kitchen has left at closing", purpose: PURPOSE.leftovers, jobs: JOB.homeless, traits: 0, moods: ANY_MOOD, from: FROM.anywhere, hours: ALL_DAY, need: NEED.food, needLevel: 0.3, strength: 2, target: TARGET.kitchen, dwell: [12, 22] },
  { name: "food out of the trash", purpose: PURPOSE.binFood, jobs: JOB.homeless, traits: 0, moods: ANY_MOOD, from: FROM.anywhere, hours: [7, 23], need: NEED.food, needLevel: 0.75, strength: 0.7, target: TARGET.bin, dwell: [4, 8], lean: [TRAIT.discipline, -0.3] },
  { name: "food from a shop without paying", purpose: PURPOSE.shoplift, jobs: JOB.homeless, traits: 0, moods: ANY_MOOD, from: FROM.anywhere, hours: [8, 21], need: NEED.food, needLevel: 0.75, strength: 1.2, target: TARGET.shopWithStaff, dwell: [8, 14], lean: [TRAIT.discipline, -0.8] },
  // Blackout
  { name: "out on the stoop while the lights are out", purpose: PURPOSE.stoopSit, jobs: JOB.adult, traits: 0, moods: ANY_MOOD, from: FROM.anywhere, hours: [7, 2], need: -1, needLevel: 0, strength: 3, target: TARGET.darkStoop, dwell: [20, 60], lean: [TRAIT.sociability, 0.6] },
];

function intAt(state: CityState, resident: number, field: number): number {
  return state.ints[resident * RESIDENT_INT_STRIDE + field]!;
}

/** Whether somebody woke `resident` within the last game hour: she walks about before she lies down anywhere again. */
function isWokenLately(state: CityState, resident: number, tick: number): boolean {
  return intAt(state, resident, RESIDENT_INT.moodEvent) === EVENT_CODE.wokenUp && tick - intAt(state, resident, RESIDENT_INT.moodTick) < TICKS_PER_GAME_HOUR;
}

/** Whether somebody lies or sits by the door of `place` at `tick` already. */
function isPitchTaken(state: CityState, resident: number, place: number, tick: number): boolean {
  for (let other = 0; other < state.capacity; other++) {
    const purpose = intAt(state, other, RESIDENT_INT.legPurpose);
    if ((purpose !== PURPOSE.sleepRough && purpose !== PURPOSE.askChange) || intAt(state, other, RESIDENT_INT.place) !== place || other === resident) continue;
    if (intAt(state, other, RESIDENT_INT.alive) === 1 && tick < intAt(state, other, RESIDENT_INT.nextDecisionTick)) return true;
  }
  return false;
}

function jobsOf(state: CityState, resident: number, day: number): number {
  const flags = intAt(state, resident, RESIDENT_INT.flags);
  const age = ageOf(state, resident, day);
  if (age < JOB_AGE) return JOB.child;
  let jobs: number = JOB.adult;
  if (age >= RETIRE_AGE) jobs |= JOB.retired;
  else if (hasLiving(state, resident)) jobs |= JOB.employed;
  else jobs |= JOB.jobless;
  if ((flags & FLAG.broke) !== 0) jobs |= JOB.broke;
  if (isHomeless(state, resident)) jobs |= JOB.homeless;
  if ((flags & FLAG.wanted) !== 0) jobs |= JOB.wanted;
  else if ((flags & (FLAG.criminal | FLAG.custody)) === FLAG.criminal) jobs |= JOB.criminal;
  return jobs;
}

function distanceBetween(state: CityState, from: number, to: number): number {
  const { placeX, placeZ } = state.index;
  return hypot2(placeX[to]! - placeX[from]!, placeZ[to]! - placeZ[from]!);
}

/** Whether `place` lets anyone in at `tick`, whose hour of the day is `hour`. */
export function isOpenAt(state: CityState, place: number, tick: number, hour: number): boolean {
  return state.closedUntilTick[place]! <= tick && state.venues.hourWeight[place * HOURS_PER_GAME_DAY + hour]! >= 1 && !isRainedShut(state, place, tick) && !isDarkShut(state, place, tick);
}

/** The nearest place of `venue` that is open at this hour and not shut by a wreck; ties go to the lower place id. */
function nearestOpenVenue(state: CityState, venue: number, from: number, tick: number, hour: number): number {
  const list = state.venues.byVenue[venue]!;
  let best = NO_PLACE;
  let bestDistance = Infinity;
  for (let at = 0; at < list.length; at++) {
    const place = list[at]!;
    const distance = distanceBetween(state, from, place);
    if (distance >= bestDistance || !isOpenAt(state, place, tick, hour) || (place !== from && isFull(state, place))) continue;
    bestDistance = distance;
    best = place;
  }
  return best;
}

/** The open coffee shop that adds least walking between where they are and their workplace, when the detour is small and the shift is neither close nor under way. */
function coffeeOnTheWay(state: CityState, resident: number, current: number, tick: number, hour: number): number {
  const work = intAt(state, resident, RESIDENT_INT.work);
  const hoursToShift = (shiftStartOf(state, resident) - hour + HOURS_PER_GAME_DAY) % HOURS_PER_GAME_DAY;
  if (work === NO_PLACE || hoursToShift < COFFEE_LEAD_HOURS || hoursToShift > HOURS_PER_GAME_DAY - SHIFT_HOURS_AFTER) return NO_PLACE;
  const list = state.venues.byVenue[VENUE.coffee]!;
  const direct = distanceBetween(state, current, work);
  let best = NO_PLACE;
  let bestDetour = COFFEE_DETOUR_METRES;
  for (let at = 0; at < list.length; at++) {
    const place = list[at]!;
    const detour = distanceBetween(state, current, place) + distanceBetween(state, place, work) - direct;
    if (detour >= bestDetour || !isOpenAt(state, place, tick, hour)) continue;
    bestDetour = detour;
    best = place;
  }
  return best;
}

/** Residents dwelling now where the walk graph has their door (`ok` says whether this one counts); the nearest to `current` is the partner. */
function nearestDweller(state: CityState, resident: number, current: number, tick: number, ok: (other: number, place: number) => boolean): number {
  let best = -1;
  let bestDistance = Infinity;
  for (let other = 0; other < state.capacity; other++) {
    if (other === resident || intAt(state, other, RESIDENT_INT.alive) === 0 || intAt(state, other, RESIDENT_INT.species) !== SPECIES.person) continue;
    if ((intAt(state, other, RESIDENT_INT.flags) & (FLAG.hurt | FLAG.custody | FLAG.cast)) !== 0) continue;
    const place = intAt(state, other, RESIDENT_INT.place);
    if (state.index.doorNode[place]! < 0 || intAt(state, other, RESIDENT_INT.arriveTick) > tick || intAt(state, other, RESIDENT_INT.nextDecisionTick) - tick < PULL_LEAD_TICKS) continue;
    const distance = distanceBetween(state, current, place);
    if (distance >= bestDistance || !ok(other, place)) continue;
    bestDistance = distance;
    best = other;
  }
  return best;
}

/** The door of the nearest neighbour at home, no child, nor for a chat one she has heard bad things of: one whose sign draws `call` before the others (a baby's banner a chat, a party a row). */
function neighbourDoor(state: CityState, resident: number, current: number, tick: number, call: number): number {
  const day = dayOf(tick, state.startHour);
  const isNear = (other: number, place: number) =>
    state.index.kindOf[place] === PLACE_KIND.home && place !== current && distanceBetween(state, current, place) <= NEIGHBOUR_REACH && ageOf(state, other, day) >= TEEN_AGE && (call === SIGN_CALL.anger || opinionOf(state, resident, other, tick) !== "bad");
  const called = nearestDweller(state, resident, current, tick, (other, place) => isNear(other, place) && placeCalls(state, place, call, tick));
  const neighbour = called !== -1 ? called : nearestDweller(state, resident, current, tick, isNear);
  state.scratchPartner = neighbour;
  return neighbour === -1 ? NO_PLACE : intAt(state, neighbour, RESIDENT_INT.place);
}

/** The share of nights out that are spent on a bench in the park (`cueBench`), the others in a shop's doorway. */
const BENCH_SHARE = 0.4;

/** A bench in the park is worth the walk for the night from this near (m); from farther off a doorway has to do. */
const BENCH_METRES = 45;

function isParkNear(state: CityState, current: number): boolean {
  const parks = state.venues.byVenue[VENUE.park]!;
  for (let at = 0; at < parks.length; at++) if (distanceBetween(state, current, parks[at]!) < BENCH_METRES) return true;
  return false;
}

/** The nearest eatery or shop that is open (or shut for the night) at `tick` with nobody by its door yet. */
function doorstep(state: CityState, resident: number, current: number, tick: number, hour: number, open: boolean): number {
  let best = NO_PLACE;
  let bestDistance = Infinity;
  for (const kind of [PLACE_KIND.shop, PLACE_KIND.food]) {
    const list = state.index.byKind[kind]!;
    for (let at = 0; at < list.length; at++) {
      const place = list[at]!;
      const distance = distanceBetween(state, current, place);
      if (distance >= bestDistance || isOpenAt(state, place, tick, hour) !== open || isPitchTaken(state, resident, place, tick)) continue;
      bestDistance = distance;
      best = place;
    }
  }
  return best;
}

/** The card room has one table: with this many there or on the way, those who run it too, it is full. */
const CARD_PLAYERS = 9;

function cardTable(state: CityState, current: number, tick: number, hour: number): number {
  const room = nearestOpenVenue(state, VENUE.cardRoom, current, tick, hour);
  let there = 0;
  for (let resident = 0; resident < state.capacity && room !== NO_PLACE; resident++) if (intAt(state, resident, RESIDENT_INT.alive) === 1 && intAt(state, resident, RESIDENT_INT.place) === room) there++;
  return there < CARD_PLAYERS ? room : NO_PLACE;
}

/** The studio on an evening its board is out. */
function openStudio(state: CityState, current: number, tick: number, hour: number): number {
  const studio = nearestOpenVenue(state, VENUE.studio, current, tick, hour);
  return studio !== NO_PLACE && signAt(state, studio * SIGN_SPOT_COUNT + SIGN_SPOT.front, tick, hour) === SIGN.openStudio ? studio : NO_PLACE;
}

/** A shop or supermarket with staff on its books, the nearer of the two. */
function staffedShop(state: CityState, current: number, tick: number, hour: number): number {
  const shop = nearestOpenVenue(state, VENUE.shop, current, tick, hour);
  const market = nearestOpenVenue(state, VENUE.supermarket, current, tick, hour);
  const staffed = (place: number) => place !== NO_PLACE && state.headcount[place]! > 0;
  if (staffed(shop) && (!staffed(market) || distanceBetween(state, current, shop) <= distanceBetween(state, current, market))) return shop;
  return staffed(market) ? market : NO_PLACE;
}

/** The place of the nearest person out on a stoop or at a door (not a mugger), who is the victim. */
function stoopSitter(state: CityState, resident: number, current: number, tick: number): number {
  const victim = nearestDweller(state, resident, current, tick, (other) => isOutOfDoors(state, other) && intAt(state, other, RESIDENT_INT.legPurpose) !== PURPOSE.mug);
  state.scratchPartner = victim;
  return victim === -1 ? NO_PLACE : intAt(state, victim, RESIDENT_INT.place);
}

/** Where somebody caught in a dark block sits the cut out: in front of the home they are at, else on the nearest stoop of that block with a seat nobody has or is on the way to. A thief has better to do. */
function darkStoop(state: CityState, resident: number, current: number, tick: number): number {
  if (!isPlaceDark(state, current, tick) || (intAt(state, resident, RESIDENT_INT.flags) & FLAG.criminal) !== 0) return NO_PLACE;
  if (state.index.kindOf[current] === PLACE_KIND.home) return current;
  const { power, index, venues } = state;
  const block = power.blockAt(index.placeX[current]!, index.placeZ[current]!);
  const homes = index.byKind[PLACE_KIND.home]!;
  let best = NO_PLACE;
  let bestDistance = Infinity;
  for (let at = 0; at < homes.length; at++) {
    const home = homes[at]!;
    if (venues.stoopCount[home] === 0 || power.blockAt(index.placeX[home]!, index.placeZ[home]!) !== block) continue;
    const distance = distanceBetween(state, current, home);
    if (distance >= bestDistance || sittersAt(state, home) >= venues.stoopCount[home]!) continue;
    bestDistance = distance;
    best = home;
  }
  return best;
}

/** How many sit on the stoop of `home` or are on their way to it. */
function sittersAt(state: CityState, home: number): number {
  let sitters = 0;
  for (let other = 0; other < state.capacity; other++) if (intAt(state, other, RESIDENT_INT.alive) === 1 && intAt(state, other, RESIDENT_INT.place) === home && intAt(state, other, RESIDENT_INT.legPurpose) === PURPOSE.stoopSit) sitters++;
  return sitters;
}

/** The kerb of the nearest parked car of someone dwelling at it, whose owner is the victim. */
function parkedCar(state: CityState, resident: number, current: number, tick: number): number {
  const owner = nearestDweller(state, resident, current, tick, (other) => carStandsAt(state, other, tick) === intAt(state, other, RESIDENT_INT.place));
  state.scratchPartner = owner;
  return owner === -1 ? NO_PLACE : intAt(state, owner, RESIDENT_INT.place);
}

function nearestHideout(state: CityState, current: number): number {
  const list = state.index.byKind[PLACE_KIND.hide]!;
  let best = NO_PLACE;
  let bestDistance = Infinity;
  for (let at = 0; at < list.length; at++) {
    const distance = distanceBetween(state, current, list[at]!);
    if (distance >= bestDistance || (list[at] !== current && isFull(state, list[at]!))) continue;
    bestDistance = distance;
    best = list[at]!;
  }
  return best;
}

function targetPlace(state: CityState, resident: number, row: InteractionRow, current: number, tick: number, hour: number, draw: () => number): number {
  state.scratchPartner = NO_PLACE;
  const steals = row.jobs === JOB.homeless && row.purpose === PURPOSE.shoplift;
  if ((row.jobs === JOB.criminal || steals) && (tick < intAt(state, resident, RESIDENT_INT.crimeNotBefore) || draw() >= (isPlaceDark(state, current, tick) ? CRIME_IN_THE_DARK : CRIME_PER_DECISION))) return NO_PLACE;
  if (steals && (intAt(state, resident, RESIDENT_INT.flags) & FLAG.wanted) !== 0) return NO_PLACE;
  switch (row.target) {
    case TARGET.coffeeOnTheWay:
      return coffeeOnTheWay(state, resident, current, tick, hour);
    case TARGET.coffee:
      return nearestOpenVenue(state, VENUE.coffee, current, tick, hour);
    case TARGET.bar:
      return ageOf(state, resident, dayOf(tick, state.startHour)) < DRINKING_AGE ? NO_PLACE : nearestOpenVenue(state, VENUE.bar, current, tick, hour);
    case TARGET.ownDoor:
      return intAt(state, resident, RESIDENT_INT.home);
    case TARGET.darkStoop:
      return darkStoop(state, resident, current, tick);
    case TARGET.neighbour:
      return neighbourDoor(state, resident, current, tick, row.purpose === PURPOSE.argue ? SIGN_CALL.anger : SIGN_CALL.visit);
    case TARGET.shopDoor: {
      const shop = nearestOpenVenue(state, VENUE.shop, current, tick, hour);
      return shop !== NO_PLACE ? shop : nearestOpenVenue(state, VENUE.supermarket, current, tick, hour);
    }
    case TARGET.shopWithStaff:
      return staffedShop(state, current, tick, hour);
    case TARGET.stoopSitter:
      return stoopSitter(state, resident, current, tick);
    case TARGET.parkedCar:
      return parkedCar(state, resident, current, tick);
    case TARGET.hideout:
      return nearestHideout(state, current);
    case TARGET.club:
      return nearestOpenVenue(state, VENUE.club, current, tick, hour);
    case TARGET.cardRoom:
      return cardTable(state, current, tick, hour);
    case TARGET.redLamp:
      return intAt(state, resident, RESIDENT_INT.partner) === NO_PLACE ? nearestOpenVenue(state, VENUE.redLamp, current, tick, hour) : NO_PLACE;
    case TARGET.openStudio:
      return openStudio(state, current, tick, hour);
    case TARGET.doorway:
      if (isWokenLately(state, resident, tick)) return NO_PLACE;
      return draw() < BENCH_SHARE && isParkNear(state, current) ? nearestOpenVenue(state, VENUE.park, current, tick, hour) : doorstep(state, resident, current, tick, hour, false);
    case TARGET.pitch:
      return doorstep(state, resident, current, tick, hour, true);
    case TARGET.kitchen:
      return closingKitchen(state, resident, current, tick);
    case TARGET.bin:
      return binToEatFrom(state, current);
    case TARGET.bottle:
      return nextBottle(state, current);
    default:
      return NO_PLACE;
  }
}

function applies(state: CityState, resident: number, row: InteractionRow, jobs: number, mood: number, current: number, tick: number, hour: number): boolean {
  if (row.jobs !== 0 && (row.jobs & jobs) === 0) return false;
  if ((intAt(state, resident, RESIDENT_INT.flags) & row.traits) !== row.traits) return false;
  if (row.moods === ANY_MOOD ? mood === MOOD.afraid : ((row.moods >> mood) & 1) === 0) return false;
  const isInHours = isHourIn(hour, row.hours[0], row.hours[1]) || (row.jobs === JOB.criminal && row.purpose !== PURPOSE.shoplift && isHourIn(hour, DUSK_TO_DAWN[0], DUSK_TO_DAWN[1]) && isPlaceDark(state, current, tick));
  if (!isInHours || isRainedOff(state, row.purpose, tick)) return false;
  if (row.from === FROM.home && current !== intAt(state, resident, RESIDENT_INT.home)) return false;
  if (row.from === FROM.work && (current !== intAt(state, resident, RESIDENT_INT.work) || (state.weighing?.dwelt ?? tick - intAt(state, resident, RESIDENT_INT.arriveTick)) < SHIFT_DWELL_MINUTES * TICKS_PER_GAME_MINUTE)) return false;
  return row.need === -1 || state.scratchNeeds[row.need]! >= row.needLevel;
}

/** Offers every row that applies to the resident as a candidate against `bestUtility` (the best need's): the winner is written to `state.chosenPlace`, `chosenPurpose`, `chosenRow` and `chosenPartner`; returns the best utility. Needs `scratchNeeds` worked out to `tick`. Named residents keep their own stories. Row `wanted` (-1: none) wins if it can be done at all: `Infinity` is returned. */
export function considerInteractions(state: CityState, resident: number, current: number, tick: number, hour: number, bestUtility: number, draw: () => number, wanted: number): number {
  const flags = intAt(state, resident, RESIDENT_INT.flags);
  if (intAt(state, resident, RESIDENT_INT.species) !== SPECIES.person || (flags & (FLAG.cast | FLAG.hurt | FLAG.custody)) !== 0) return bestUtility;
  const day = dayOf(tick, state.startHour);
  const jobs = jobsOf(state, resident, day);
  if ((jobs & JOB.child) !== 0) return bestUtility;
  const mood = moodOf(state, resident, tick);
  const fearWeight = hour >= NIGHT_FROM_HOUR || hour < NIGHT_TO_HOUR ? NIGHT_FEAR_WEIGHT : 1;
  // What is only for pleasure waits for a meal, and for somebody with no home until she has slept too.
  const starving = Math.max(0, (state.scratchNeeds[NEED.food]! - MOOD_NEED_LEVEL) / (1 - MOOD_NEED_LEVEL));
  const pleasure = (jobs & JOB.homeless) !== 0 ? ladderShare(state.scratchNeeds, PLEASURE_RUNG) : 1 - starving;
  let best = bestUtility;
  for (let at = 0; at < INTERACTIONS.length; at++) {
    const row = INTERACTIONS[at]!;
    if (!applies(state, resident, row, jobs, mood, current, tick, hour)) continue;
    const place = targetPlace(state, resident, row, current, tick, hour, draw);
    if (place === NO_PLACE || !admits(state, resident, place, day)) continue;
    const level = (row.need === -1 ? 1 : state.scratchNeeds[row.need]!) * (row.lean === undefined ? 1 : 1 + row.lean[1] * (2 * traitOf(state, resident, row.lean[0]) - 1));
    // The street outside is open all night.
    const hours = row.jobs === JOB.homeless ? 1 : state.venues.hourWeight[place * HOURS_PER_GAME_DAY + hour]!;
    const isNoPleasure = (row.jobs & (JOB.homeless | JOB.criminal | JOB.wanted)) !== 0 || row.purpose === PURPOSE.coffee;
    const utility = ((row.strength * level * hours * (isNoPleasure ? 1 : pleasure)) / (1 + distanceBetween(state, current, place) / DISTANCE_SCALE) / (1 + FEAR_AVOID * fearWeight * state.fear[state.index.doorNode[place]!]!)) * (1 + (draw() * 2 - 1) * DECISION_JITTER);
    state.weighing?.options.push({ purpose: row.purpose, place, need: -1, row: at, score: utility });
    const worth = at === wanted ? Infinity : utility;
    if (worth <= best) continue;
    best = worth;
    state.chosenRow = at;
    state.chosenPlace = place;
    state.chosenPurpose = row.purpose;
    state.chosenPartner = state.scratchPartner;
  }
  return best;
}
