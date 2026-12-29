import { hypot2 } from "../../kernel/physics-core.js";
import { ACTIVITY } from "./civilian-activity.ts";
import { ADULT_AGE } from "./civilian-ages.ts";
import { noteEvent, noteMoment } from "./civilian-body.ts";
import { hourOfDay, isDayTick } from "./civilian-clock.ts";
import { CENTIMETRES_PER_METRE, DECISION_HZ, HOSPITAL_TICKS, NEVER_TICK, NO_PLACE, PURPOSE, RESIDENT_INT, RESIDENT_INT_STRIDE, STREAM, TICKS_PER_GAME_DAY, TICKS_PER_GAME_HOUR, WOUND_DEATH_CHANCE } from "./civilian-constants.ts";
import { residentDraws } from "./civilian-draws.ts";
import { legPose } from "./civilian-leg.ts";
import { nearestPlaceTo } from "./civilian-map-index.ts";
import { EVENT_CODE } from "./civilian-names.ts";
import { dueTick, sendResidentTo, shiftIsDue, walkTicks } from "./civilian-plan.ts";
import type { CityState } from "./civilian-state.ts";
import { ANIMAL_LOVE, traitOf } from "./civilian-traits.ts";
import { giveHome, hasDog, HUNGRY_AFTER_TICKS, isPersonOf, putOnStreet, whelp } from "./dog-homes.ts";
import { DOG, DOG_NAME_COUNT, NOBODY, playerOwner, STREET } from "./dog-table.ts";
import { isCrossingBetween } from "./society-crossing.ts";
import { isActing } from "./society-cues.ts";
import { dogOutWith, isInForDog, letGo, stepHomeDog, stopFor, TO_SPARE_TICKS } from "./society-dog-walks.ts";
import { isFreePerson } from "./society-reactions.ts";
import { isHourIn } from "./society-venues.ts";

/** Tuned for two or three walks a day: people are home from getting up to the early afternoon and again late at night. */
const WALK_HOURS = [5, 1] as const;
/** Whoever goes to a stray stays this long (ticks) where it was. */
const SEEKS_TICKS = 40;
/** How often a dog that is due, or a stray's friend, is thought of: each dog at its own moment, so they do not all go out as the city wakes. */
const ASK_EVERY_TICKS = TICKS_PER_GAME_HOUR / 2;
const ASK_STEP = 23;

/** A stray trots at a dog's walk (m/s) and rests between two corners this long. */
const STRAY_PACE = 1.1;
const REST_TICKS = { least: 8 * DECISION_HZ, most: 55 * DECISION_HZ } as const;
/** How near (m) a stray lets somebody come before she stops for it, and how fond of animals she has to be: about a third of people are. */
const NOTICES = 9;
const FOND = 0.56;
/** She crouches this far (m) off it, and gives it this long. */
const HAND_REACH = 0.75;
const FEED_TICKS = 28;
/** A `handFed` subject is the dog plus this many times the player; there are never as many dogs. */
const PLAYER_AT = 64;
/** The feedings by one friend after which it goes home with her, and how long it remembers one who has stopped coming. */
const TRUSTS_AT = 4;
const REMEMBERS_TICKS = TICKS_PER_GAME_DAY;
/** It takes nothing from anybody else for this long after its friend fed it, and mostly keeps to the corners by her door. */
const WAITS_TICKS = TICKS_PER_GAME_DAY / 2;
const KEEPS_NEAR = 0.75;
/** With less of her walk left than this she is at her door. */
const SPARE_TICKS = 6;

function intAt(state: CityState, resident: number, field: number): number {
  return state.ints[resident * RESIDENT_INT_STRIDE + field]!;
}

/** Whether `resident`, setting out from home at `tick`, is back from `place`, after `linger` ticks there, a while before anything is due (`dueTick`). */
function isBackInTime(state: CityState, resident: number, tick: number, place: number, linger: number, due: number): boolean {
  const home = intAt(state, resident, RESIDENT_INT.home);
  const there = walkTicks(state, resident, home, place, tick);
  const back = walkTicks(state, resident, place, home, tick);
  return there >= 0 && back >= 0 && tick + there + linger + back + TO_SPARE_TICKS <= due;
}

/** Whether stray `dog` trusts its friend, a resident with no dog at home, enough to go with her: she need not wait until it is hungry again. */
function isWonOver(state: CityState, dog: number): boolean {
  const friend = state.dogs.get(dog, DOG.friend);
  return friend >= 0 && state.dogs.get(dog, DOG.trust) >= TRUSTS_AT && !hasDog(state, intAt(state, friend, RESIDENT_INT.home));
}

/** Whether `resident` is on a way on which a dog can go home with her. */
function isHomeward(state: CityState, resident: number): boolean {
  return intAt(state, resident, RESIDENT_INT.place) === intAt(state, resident, RESIDENT_INT.home) || intAt(state, resident, RESIDENT_INT.legPurpose) === PURPOSE.seekStray;
}

/** The stray's friend goes to where it is with something to eat, if it is hungry and she has the time. */
function goToStray(state: CityState, dog: number, tick: number): void {
  const { dogs } = state;
  const friend = dogs.get(dog, DOG.friend);
  if (friend < 0 || (tick - dogs.get(dog, DOG.fedTick) < HUNGRY_AFTER_TICKS && !isWonOver(state, dog)) || !isInForDog(state, friend, tick)) return;
  if (shiftIsDue(state, friend, intAt(state, friend, RESIDENT_INT.home), tick)) return;
  const place = nearestPlaceTo(state.index, dogs.get(dog, DOG.toX) / CENTIMETRES_PER_METRE, dogs.get(dog, DOG.toZ) / CENTIMETRES_PER_METRE, intAt(state, friend, RESIDENT_INT.home));
  if (place === NO_PLACE || !isBackInTime(state, friend, tick, place, SEEKS_TICKS, dueTick(state, friend, intAt(state, friend, RESIDENT_INT.home), tick))) return;
  sendResidentTo(state, friend, tick, place, PURPOSE.seekStray, SEEKS_TICKS);
}

/** An owner who died or moved out leaves the dog to a grown-up of the home it lives in, else it is on the street again. */
function passOn(state: CityState, dog: number, tick: number): void {
  const { dogs } = state;
  const owner = dogs.get(dog, DOG.owner);
  const home = dogs.get(dog, DOG.home);
  if (intAt(state, owner, RESIDENT_INT.alive) === 1 && intAt(state, owner, RESIDENT_INT.home) === home) return;
  for (let heir = 0; heir < state.capacity; heir++) {
    if (heir === owner || intAt(state, heir, RESIDENT_INT.home) !== home || !isPersonOf(state, heir, tick, ADULT_AGE)) continue;
    giveHome(state, dog, heir);
    noteEvent(state, heir, EVENT_CODE.tookOverDog, dogs.get(dog, DOG.name), tick);
    return;
  }
  putOnStreet(state, dog, state.index.carNode[home]!, tick);
}

/** The corner next to `node` on the same block, or `node` itself, that is nearest the door of `friend`. */
function cornerNearest(state: CityState, node: number, friend: number): number {
  const { index } = state;
  const { edgeStart, edgeTo, nodeX, nodeZ } = state.map.graph;
  const home = intAt(state, friend, RESIDENT_INT.home);
  let nearest = node;
  let least = hypot2(nodeX[node]! - index.placeX[home]!, nodeZ[node]! - index.placeZ[home]!);
  for (let edge = edgeStart[node]!; edge < edgeStart[node + 1]!; edge++) {
    const next = edgeTo[edge]!;
    const away = hypot2(nodeX[next]! - index.placeX[home]!, nodeZ[next]! - index.placeZ[home]!);
    if (away >= least || isCrossingBetween(state, node, next) || index.doorNode.includes(next)) continue;
    least = away;
    nearest = next;
  }
  return nearest;
}

/** The stray goes on to a neighbouring corner of its own block: toward its friend's door, or any but the one it came from unless there is no other. */
function trotOn(state: CityState, dog: number, tick: number): void {
  const { dogs, index } = state;
  const { edgeStart, edgeTo, nodeX, nodeZ } = state.map.graph;
  const node = dogs.get(dog, DOG.node);
  const before = dogs.get(dog, DOG.before);
  const draw = residentDraws(state.seed, dog, STREAM.pets, tick);
  const edges = edgeStart[node + 1]! - edgeStart[node]!;
  const start = Math.floor(draw() * edges);
  let to = node;
  for (let step = 0; step < edges; step++) {
    const next = edgeTo[edgeStart[node]! + ((start + step) % edges)]!;
    if (isCrossingBetween(state, node, next) || index.doorNode.includes(next)) continue;
    to = next;
    if (next !== before) break;
  }
  const friend = dogs.get(dog, DOG.friend);
  if (friend >= 0 && draw() < KEEPS_NEAR) to = cornerNearest(state, node, friend);
  const arrive = tick + Math.ceil((hypot2(nodeX[to]! - nodeX[node]!, nodeZ[to]! - nodeZ[node]!) / STRAY_PACE) * DECISION_HZ);
  dogs.set(dog, DOG.fromX, dogs.get(dog, DOG.toX));
  dogs.set(dog, DOG.fromZ, dogs.get(dog, DOG.toZ));
  dogs.set(dog, DOG.toX, Math.round(nodeX[to]! * CENTIMETRES_PER_METRE));
  dogs.set(dog, DOG.toZ, Math.round(nodeZ[to]! * CENTIMETRES_PER_METRE));
  dogs.set(dog, DOG.departTick, tick);
  dogs.set(dog, DOG.arriveTick, arrive);
  dogs.set(dog, DOG.before, node);
  dogs.set(dog, DOG.node, to);
  dogs.set(dog, DOG.nextTick, arrive + Math.round(REST_TICKS.least + (REST_TICKS.most - REST_TICKS.least) * draw()));
}

function isAloneOnFoot(state: CityState, resident: number, tick: number): boolean {
  if (!isFreePerson(state, resident) || intAt(state, resident, RESIDENT_INT.pathCount) === 0 || intAt(state, resident, RESIDENT_INT.arriveTick) - tick < SPARE_TICKS) return false;
  if (intAt(state, resident, RESIDENT_INT.driveLeaveTick) !== NEVER_TICK || intAt(state, resident, RESIDENT_INT.asideTick) >= tick || isActing(state, resident, tick)) return false;
  if (intAt(state, resident, RESIDENT_INT.groupLead) !== NO_PLACE || intAt(state, resident, RESIDENT_INT.charge) !== NO_PLACE || intAt(state, resident, RESIDENT_INT.guardian) !== NO_PLACE) return false;
  return intAt(state, resident, RESIDENT_INT.legPurpose) !== PURPOSE.flee && dogOutWith(state, resident) < 0;
}

/** Whoever walks by, likes animals and has the time crouches by the stray and holds out food: its friend before anybody else. */
function meetSomebody(state: CityState, dog: number, tick: number): boolean {
  const { dogs, pose } = state;
  const isHungry = tick - dogs.get(dog, DOG.fedTick) >= HUNGRY_AFTER_TICKS;
  if (!isHungry && !isWonOver(state, dog)) return false;
  const x = dogs.get(dog, DOG.toX) / CENTIMETRES_PER_METRE;
  const z = dogs.get(dog, DOG.toZ) / CENTIMETRES_PER_METRE;
  const friend = dogs.get(dog, DOG.friend);
  const waitsForFriend = friend !== NOBODY && tick - dogs.get(dog, DOG.friendTick) < WAITS_TICKS;
  let kind = NOBODY;
  let kindX = 0;
  let kindZ = 0;
  for (let resident = state.cast.length; resident < state.capacity; resident++) {
    if (resident !== friend && (!isHungry || waitsForFriend || traitOf(state, resident, ANIMAL_LOVE) < FOND)) continue;
    if (!isHungry && !isHomeward(state, resident)) continue;
    if (!isAloneOnFoot(state, resident, tick) || !isPersonOf(state, resident, tick, ADULT_AGE)) continue;
    if (!legPose(state, resident, tick / DECISION_HZ, pose) || pose.evading || pose.waiting || hypot2(pose.x - x, pose.z - z) > NOTICES || isCrossingBetween(state, pose.from, pose.to)) continue;
    if (kind !== NOBODY && resident !== friend) continue;
    kind = resident;
    kindX = pose.x;
    kindZ = pose.z;
  }
  if (kind === NOBODY) return false;
  const away = hypot2(kindX - x, kindZ - z);
  const beside = away > 0 ? HAND_REACH / away : 0;
  const spotX = x + (kindX - x) * beside;
  const spotZ = z + (kindZ - z) * beside;
  const until = stopFor(state, kind, tick, kindX, kindZ, spotX, spotZ, x, z, ACTIVITY.feedDog, FEED_TICKS);
  dogs.set(dog, DOG.feeder, kind);
  dogs.set(dog, DOG.feedUntil, until - (until - tick - FEED_TICKS) / 2);
  dogs.set(dog, DOG.nextTick, until);
  return true;
}

/** Stray `dog` has eaten out of the hand of `who` (an owner's code): it takes a new friend, if `isFree` to have it, when the last has stopped coming, and trusts its friend more each time. True once `who` has won it over. */
function trustsMore(state: CityState, dog: number, who: number, isFree: boolean, tick: number): boolean {
  const { dogs } = state;
  dogs.set(dog, DOG.fedTick, tick);
  const isForgotten = dogs.get(dog, DOG.friend) === NOBODY || tick - dogs.get(dog, DOG.friendTick) > REMEMBERS_TICKS;
  if (isForgotten && isFree) {
    dogs.set(dog, DOG.friend, who);
    dogs.set(dog, DOG.trust, 0);
  }
  if (dogs.get(dog, DOG.friend) !== who) return false;
  dogs.set(dog, DOG.trust, dogs.get(dog, DOG.trust) + 1);
  dogs.set(dog, DOG.friendTick, tick);
  return dogs.get(dog, DOG.trust) >= TRUSTS_AT;
}

/** The subject of a `handFed` event: `player` holds out food to `dog`; and the dog in one. */
export function handFedSubject(dog: number, player: number): number {
  return dog + PLAYER_AT * player;
}
export function dogOfSubject(subject: number): number {
  return subject % PLAYER_AT;
}

/** A player's hand feeds a stray as a resident's does, meal by meal; the dog he has won over goes with him from then on. */
export function eatFromPlayer(state: CityState, subject: number, tick: number): void {
  const { dogs } = state;
  const dog = dogOfSubject(subject);
  const who = playerOwner(Math.floor(subject / PLAYER_AT));
  if (!dogs.isDog(dog) || dogs.get(dog, DOG.owner) !== STREET || dogs.get(dog, DOG.feeder) !== NOBODY || tick - dogs.get(dog, DOG.fedTick) < HUNGRY_AFTER_TICKS) return;
  if (!trustsMore(state, dog, who, true, tick)) return;
  dogs.set(dog, DOG.owner, who);
  dogs.set(dog, DOG.name, nameFor(state, dog, tick));
}

function nameFor(state: CityState, who: number, tick: number): number {
  return 1 + Math.floor(residentDraws(state.seed, who, STREAM.pets, tick)() * DOG_NAME_COUNT);
}

/** It has eaten out of `feeder`'s hand: it trusts its friend more each time, takes a new one with no dog at home when the last has stopped coming, and goes home with the one who has won it over unless she is on her way somewhere else. */
function hasEaten(state: CityState, dog: number, tick: number): void {
  const { dogs } = state;
  const feeder = dogs.get(dog, DOG.feeder);
  dogs.set(dog, DOG.feeder, NOBODY);
  if (!isFreePerson(state, feeder)) return;
  const home = intAt(state, feeder, RESIDENT_INT.home);
  const isWon = trustsMore(state, dog, feeder, !hasDog(state, home), tick);
  const x = dogs.get(dog, DOG.toX) / CENTIMETRES_PER_METRE;
  const z = dogs.get(dog, DOG.toZ) / CENTIMETRES_PER_METRE;
  if (!isWon || !isHomeward(state, feeder) || hasDog(state, home)) {
    noteMoment(state, feeder, EVENT_CODE.fedStray, nearestPlaceTo(state.index, x, z, NO_PLACE), tick);
    return;
  }
  const name = nameFor(state, feeder, tick);
  giveHome(state, dog, feeder);
  dogs.set(dog, DOG.name, name);
  dogs.set(dog, DOG.out, feeder);
  dogs.set(dog, DOG.leashed, 0);
  noteEvent(state, feeder, EVENT_CODE.tookInDog, name, tick);
}

/** A stray that has found a home leaves the street to another, which comes in at the edge of the map, while there are slots. */
function letStrayIn(state: CityState, tick: number): void {
  const { dogs } = state;
  const { portals } = state.map;
  let free = -1;
  let strays = 0;
  for (let dog = dogs.capacity - 1; dog >= 0; dog--) {
    if (!dogs.isDog(dog)) free = dog;
    else if (dogs.get(dog, DOG.owner) === STREET) strays++;
  }
  if (free < 0 || strays >= dogs.strays || portals.length === 0) return;
  const draw = whelp(state, free);
  dogs.set(free, DOG.fedTick, tick - HUNGRY_AFTER_TICKS);
  putOnStreet(state, free, portals[Math.floor(draw() * portals.length)]!, tick);
}

/** Dog `dog` was knocked down at tick `struck` at (x, z): off its leash or out of the hand that fed it, and off the street as anybody knocked down is; its owner hears of it. */
export function knockDog(state: CityState, dog: number, x: number, z: number, struck: number): void {
  const { dogs } = state;
  if (!dogs.isDog(dog) || dogs.get(dog, DOG.hurtTick) !== NEVER_TICK) return;
  if (dogs.get(dog, DOG.out) !== NOBODY) letGo(state, dog, struck);
  dogs.set(dog, DOG.feeder, NOBODY);
  dogs.set(dog, DOG.hurtTick, struck);
  dogs.set(dog, DOG.knockX, Math.round(x * CENTIMETRES_PER_METRE));
  dogs.set(dog, DOG.knockZ, Math.round(z * CENTIMETRES_PER_METRE));
  tellOwner(state, dog, EVENT_CODE.dogKnocked, struck);
}

function tellOwner(state: CityState, dog: number, code: number, tick: number): void {
  const owner = state.dogs.get(dog, DOG.owner);
  if (owner >= 0 && intAt(state, owner, RESIDENT_INT.alive) === 1) noteEvent(state, owner, code, state.dogs.get(dog, DOG.name), tick);
}

/** Dog `dog`'s stay with the vet is over: it is well again, or has died there by the draw a resident's wounds have (`diesOfWounds`). */
function leaveVet(state: CityState, dog: number, tick: number): void {
  const { dogs } = state;
  const isLost = residentDraws(state.seed, state.capacity + dog, STREAM.wound, dogs.get(dog, DOG.hurtTick))() < WOUND_DEATH_CHANCE;
  tellOwner(state, dog, isLost ? EVENT_CODE.dogLost : EVENT_CODE.dogBack, tick);
  dogs.set(dog, DOG.hurtTick, NEVER_TICK);
  if (isLost) dogs.set(dog, DOG.coat, 0);
}

/** One tick of every dog: work for a stray only when it has rested, for one with a home only while it is out or its owner is gone. */
export function stepDogs(state: CityState, tick: number): void {
  const { dogs } = state;
  if (tick > 0 && isDayTick(tick, state.startHour)) letStrayIn(state, tick);
  const isWalkTime = isHourIn(hourOfDay(tick, state.startHour), WALK_HOURS[0], WALK_HOURS[1]);
  for (let dog = 0; dog < dogs.capacity; dog++) {
    if (!dogs.isDog(dog)) continue;
    if (dogs.get(dog, DOG.hurtTick) !== NEVER_TICK) {
      if (tick >= dogs.get(dog, DOG.hurtTick) + HOSPITAL_TICKS) leaveVet(state, dog, tick);
      continue;
    }
    const isAsked = isWalkTime && (tick + dog * ASK_STEP) % ASK_EVERY_TICKS === 0;
    if (dogs.get(dog, DOG.owner) >= 0) {
      if (dogs.get(dog, DOG.out) === NOBODY) passOn(state, dog, tick);
      if (dogs.get(dog, DOG.owner) !== STREET) stepHomeDog(state, dog, tick, isWalkTime, isAsked);
    } else if (dogs.get(dog, DOG.owner) !== STREET) continue;
    else if (dogs.get(dog, DOG.feeder) !== NOBODY) {
      if (tick >= dogs.get(dog, DOG.feedUntil)) hasEaten(state, dog, tick);
    } else {
      if (isAsked) goToStray(state, dog, tick);
      const hasMet = tick >= dogs.get(dog, DOG.arriveTick) && tick % DECISION_HZ === 0 && meetSomebody(state, dog, tick);
      if (!hasMet && tick >= dogs.get(dog, DOG.nextTick)) trotOn(state, dog, tick);
    }
  }
}
