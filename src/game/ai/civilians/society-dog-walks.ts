import { detAtan2, detCos, detSin, hypot2 } from "../../kernel/physics-core.js";
import { PARK } from "../../world/openworld/openworld-constants.ts";
import { PARK_NAME } from "../../world/openworld/openworld-programme.ts";
import { SECTOR } from "../../world/openworld/walk-graph.ts";
import { ACTIVITY } from "./civilian-activity.ts";
import { ALONE_AGE } from "./civilian-ages.ts";
import { fitnessOf } from "./civilian-body.ts";
import { STORY_PLACE_NAMES } from "./civilian-cast.ts";
import { hourOfDay, tickAt } from "./civilian-clock.ts";
import { CENTIMETRES_PER_METRE, DECISION_HZ, FLAG, MAX_PATH_NODES, MAX_WAITS, NEED, NEVER_TICK, NO_PLACE, PURPOSE, RESIDENT_FLOAT, RESIDENT_FLOAT_STRIDE, RESIDENT_INT, RESIDENT_INT_STRIDE, SPECIES, STREAM, TICKS_PER_GAME_HOUR } from "./civilian-constants.ts";
import { WALKER_BEARING_STEPS } from "./civilian-crowd-constants.ts";
import { residentDraws } from "./civilian-draws.ts";
import { legPose } from "./civilian-leg.ts";
import { type Company, cutDwellForDuty, cutDwellForShift, dueTick, missesStory, onFoot, sendResidentTo, shiftIsDue, walkTicks, type Way } from "./civilian-plan.ts";
import { type CityState, isNamed, markDirty } from "./civilian-state.ts";
import { TRAIT, traitOf } from "./civilian-traits.ts";
import { isPersonOf, WALK_EVERY_TICKS } from "./dog-homes.ts";
import { nearestNode } from "./crowd-places.ts";
import { DOG, NOBODY, STREET } from "./dog-table.ts";
import { DEED, TEMPER } from "./dog-temper.ts";
import { LITTER } from "./litter-table.ts";
import { isAsleep } from "./society-awake.ts";
import { isInAt, mindsChildren } from "./society-children.ts";
import { isCrossingBetween } from "./society-crossing.ts";
import { ANTIC_PACE, isActing, startAct, ticksToSpot } from "./society-cues.ts";
import { steerClear } from "./society-dog-avoid.ts";
import { bodyAt, noticeOthers, strainOf, temperIn } from "./society-dog-moods.ts";
import { dropLitter } from "./society-litter.ts";
import { holdWalk, isFreePerson } from "./society-reactions.ts";
import { isOpenAt } from "./society-table.ts";
import { isHourIn } from "./society-venues.ts";

/** A dog of the house on its walk: out of the door, a round through the streets with stops where it sniffs at something, and home again. */

const LONG_INDOORS_TICKS = 7 * TICKS_PER_GAME_HOUR;
/** She stays this long at home once they are back. */
const HOME_TICKS = 2 * TICKS_PER_GAME_HOUR;
/** A block (m): one of its short faces and the street beside it. */
const BLOCK_M = 71;
/** They go round so many blocks: the fitter she is the farther, and at the ends of the day only this share of what is over the least. */
const BLOCKS = { least: 2, most: 6 } as const;
const BROAD_DAY = [9, 19] as const;
const EARLY_OR_LATE = 0.4;
/** The share of the time of a round they are on the move in, for reckoning when they are back: the rest is stops and red lights. */
const ON_THE_MOVE = 0.68;
/** They are back this long (ticks) before anything is due. */
export const TO_SPARE_TICKS = 40;
/** A dog that has waited long is taken out though there is only time to go so far (m). */
const QUICK_M = BLOCK_M;
/** The nearest (m) to home a walk turns back. */
const NEAREST_TURN = 30;
/** So many places to turn back at are weighed for a round. */
const TURNS_WEIGHED = 6;
/** A street they came by is this much dearer on the way back (as fear is, `PathFinder.find`): home another way round, unless it is over three times as far. */
const TRODDEN = 0.4;
/** The shares of walks that go to the nearest cat, which the dog knows of if it sits no farther (m) than this from home, and of the others to the park. */
const TO_THE_CAT = 0.3;
const CAT_FAR = 75;
const TO_THE_PARK = 0.6;

/** Whoever takes a dog out between these hours goes to where the others are, if there is time, and home the shortest way: the crossing of the park's west path and the one through its middle. They are there about two hours later. */
const TO_THE_OTHERS = [[4, 8.5], [15, 19]] as const;
/** Between these hours whoever comes by there with a dog stops; at night it is walked on. */
const OTHERS_THERE = [[5, 21]] as const;
/** There she stands in a ring this wide (m) with whoever else has come, for as much of so long (ticks) as she has the time, once she is this near (m). */
const RING_M = 1.8;
const RING_TICKS = { least: 30, most: 160 } as const;
const RING_NEAR = 4;
/** So many have room on the ring. */
const RING_PLACES = 8;

/** She stands and waits this long (ticks) while it sniffs at something, longer when it meets another dog; then they walk on at least so far (ticks) before it wants to stop again. */
const SNIFF_TICKS = { least: 6, most: 16 } as const;
const MEET_TICKS = { least: 12, most: 20 } as const;
const WALKS_ON_TICKS = { least: 16, most: 44 } as const;
/** It stops at a post, a tree, a hydrant or a dog at rest this near (m) its person, and at another on a leash when the two people are this far (m) apart: their dogs then meet half way. */
const SNIFF_REACH = 1.7;
const MEETS_M = { least: 2, most: 3.6 } as const;
/** She does not stop this near (ticks) a door. */
const DOOR_TICKS = 8;

/** The share of walks on which it does its business, how far (m) beside its person, how long (ticks) she takes to bag it, and the discipline under which she does not. */
const MESS_SHARE = 0.6;
const BESIDE_M = 0.45;
const BAG_TICKS = 4;
const CARELESS = 0.42;

function intAt(state: CityState, resident: number, field: number): number {
  return state.ints[resident * RESIDENT_INT_STRIDE + field]!;
}

function isWithin(hours: readonly (readonly [number, number])[], hour: number): boolean {
  return hours.some(([from, to]) => isHourIn(hour, from, to));
}

/** Between `least` and `most` by the unit draw `share`, whole. */
function ticksBetween(ticks: { readonly least: number; readonly most: number }, share: number): number {
  return Math.round(ticks.least + (ticks.most - ticks.least) * share);
}

/** The dog `walker` is out with, -1 for none. */
export function dogOutWith(state: CityState, walker: number): number {
  const { dogs } = state;
  for (let dog = 0; dog < dogs.capacity; dog++) if (dogs.isDog(dog) && dogs.get(dog, DOG.out) === walker) return dog;
  return -1;
}

/** Whether `resident`'s workplace is open at `tick` and nobody else is behind its counter, or on the way there: no dog comes before that. */
function isMissedAtWork(state: CityState, resident: number, tick: number): boolean {
  const { venues, seatOwner } = state;
  const work = intAt(state, resident, RESIDENT_INT.work);
  if (work === NO_PLACE || venues.opensAt[work]! < 0 || (intAt(state, resident, RESIDENT_INT.flags) & FLAG.laidOff) !== 0 || !isOpenAt(state, work, tick, hourOfDay(tick, state.startHour))) return false;
  const first = venues.seatBase[work]! + venues.seatCount[work]! + venues.standCount[work]!;
  for (let spot = first; spot < first + venues.clerkCount[work]!; spot++) if (seatOwner[spot]! !== NO_PLACE && seatOwner[spot]! !== resident) return false;
  return venues.clerkCount[work]! > 0;
}

/** Whether `resident`, old enough to be out alone, has nobody to look after or to meet, no counter that is empty without her and no dog with her. */
function isFreeForDog(state: CityState, resident: number, tick: number): boolean {
  if (!isFreePerson(state, resident) || !isPersonOf(state, resident, tick, ALONE_AGE) || intAt(state, resident, RESIDENT_INT.charge) !== NO_PLACE) return false;
  return intAt(state, resident, RESIDENT_INT.groupLead) === NO_PLACE && !mindsChildren(state, resident, tick) && dogOutWith(state, resident) < 0 && !isMissedAtWork(state, resident, tick);
}

/** Whether `resident` is at home, awake and free for a dog. */
export function isInForDog(state: CityState, resident: number, tick: number): boolean {
  return isInAt(state, resident, intAt(state, resident, RESIDENT_INT.home), tick) && !isAsleep(state, resident, tick) && isFreeForDog(state, resident, tick);
}

/** Whether the dog of `home` has been indoors for so long that somebody should see to it. */
export function isDogWaiting(state: CityState, home: number, tick: number): boolean {
  const { dogs } = state;
  for (let dog = 0; dog < dogs.capacity; dog++) {
    if (dogs.isDog(dog) && dogs.get(dog, DOG.home) === home && dogs.get(dog, DOG.owner) >= 0) return dogs.isWell(dog) && dogs.get(dog, DOG.out) === NOBODY && tick - dogs.get(dog, DOG.walkedTick) >= LONG_INDOORS_TICKS;
  }
  return false;
}

/** `resident`, out with a dog and stopped short of home, brings it there; one who is done where she is and has nothing to do goes home to a dog that has waited long, if there is time for a quick round. True: her next leg is planned. */
export function keepDogWalk(state: CityState, resident: number, tick: number, current: number): boolean {
  const home = intAt(state, resident, RESIDENT_INT.home);
  if (current === home) return false;
  const dog = dogOutWith(state, resident);
  // One that has only just come along with her is on no leash: she goes home, and it follows.
  if (dog >= 0) return sendResidentTo(state, resident, tick, home, state.dogs.get(dog, DOG.leashed) === 1 ? PURPOSE.walkDog : NEED.rest, HOME_TICKS);
  if (!isDogWaiting(state, home, tick) || !isFreeForDog(state, resident, tick) || shiftIsDue(state, resident, current, tick)) return false;
  const walk = walkTicks(state, resident, current, home, tick);
  const isWorthIt = walk >= 0 && metresInTime(state, resident, home, tick + walk, tick) >= QUICK_M;
  // From home her story could be out of reach, and then nothing would seem to wait for her there.
  return isWorthIt && !missesStory(state, resident, tick, current, home, 0) && sendResidentTo(state, resident, tick, home, NEED.rest, HOME_TICKS);
}

/** Whether `resident` steps in at her own door in this tick, her coat still on, free for a dog. */
function justCameHome(state: CityState, resident: number, tick: number): boolean {
  return intAt(state, resident, RESIDENT_INT.arriveTick) === tick && intAt(state, resident, RESIDENT_INT.place) === intAt(state, resident, RESIDENT_INT.home) && isFreeForDog(state, resident, tick);
}

/** How far (m) `resident`, setting out from `home` with a dog at tick `from`, gets and is back a while before anything is due (`dueTick`), as reckoned at `tick`. */
function metresInTime(state: CityState, resident: number, home: number, from: number, tick = from): number {
  const seconds = (dueTick(state, resident, home, from, tick) - from - TO_SPARE_TICKS) / DECISION_HZ;
  return seconds * ON_THE_MOVE * state.floats[resident * RESIDENT_FLOAT_STRIDE + RESIDENT_FLOAT.pace]!;
}

/** Where walks turn back on a map: the corners where a street is crossed, every node of its paths but the doors, its parks, and where the dogs meet (`NO_PLACE`: nowhere). */
type Turns = { readonly corners: readonly number[]; readonly paths: readonly number[]; readonly parks: readonly number[]; readonly meadow: number };

/** Worked out once a map. */
const TURNS = new WeakMap<object, Turns>();

function turnsOf(state: CityState): Turns {
  const known = TURNS.get(state.map);
  if (known !== undefined) return known;
  const { graph, places } = state.map;
  // The block party's street is gone into from the sidewalk: no door for a dog to pass by.
  const doors = new Set(places.flatMap(({ name, doorNode }) => (STORY_PLACE_NAMES.includes(name) ? [] : [doorNode])));
  const paths = Array.from(graph.nodeX, (_, node) => node).filter((node) => !doors.has(node));
  const corners = paths.filter((node) => graph.edgeCrossing.subarray(graph.edgeStart[node]!, graph.edgeStart[node + 1]!).includes(1));
  const parks = places.flatMap((place) => (place.sector === SECTOR.recreation && place.doorNode >= 0 && !STORY_PLACE_NAMES.includes(place.name) ? [place.doorNode] : []));
  const park = places.find((place) => place.name === PARK_NAME);
  const meadow = park === undefined ? NO_PLACE : nearestNode(state.map, park.x + PARK.crossPaths[0], park.z);
  const turns = { corners, paths, parks, meadow };
  TURNS.set(state.map, turns);
  return turns;
}

/** The pavement before the place where the cat nearest `home` sits, if one is near enough for a walk; none otherwise. */
function nodeOfCat(state: CityState, home: number): number {
  const { placeX, placeZ, doorNode, carNode } = state.index;
  let nearest = NO_PLACE;
  let least = CAT_FAR;
  for (let animal = 0; animal < state.cast.length; animal++) {
    if (intAt(state, animal, RESIDENT_INT.species) !== SPECIES.cat || intAt(state, animal, RESIDENT_INT.alive) === 0) continue;
    const place = intAt(state, animal, RESIDENT_INT.place);
    if (place === NO_PLACE || place === home || doorNode[place]! < 0) continue;
    const away = hypot2(placeX[place]! - placeX[home]!, placeZ[place]! - placeZ[home]!);
    if (away >= least) continue;
    least = away;
    nearest = place;
  }
  return nearest === NO_PLACE ? NO_PLACE : carNode[nearest]!;
}

/** The round being weighed, and the best so far, with the share of the way at which the dog does its business (over 1: not this time). */
const tried: Way = { nodes: new Uint16Array(MAX_PATH_NODES), count: 0 };
const round = { nodes: new Uint16Array(MAX_PATH_NODES), count: 0, mess: 0 };

/** Into `tried`: from node `door` to `turn` the shortest way, and back another if there is one, a street they came by being `trodden` dearer. Its length (m); Infinity for one no leg holds, or with more crossings than a leg can wait at. `worn` is the city's fear, lent to mark the way there. */
function tryRound(state: CityState, door: number, turn: number, worn: Float32Array, trodden = TRODDEN): number {
  const { nodeX, nodeZ } = state.map.graph;
  const { nodes } = tried;
  const there = state.finder.find(door, turn, worn, 1, nodes, 0, MAX_PATH_NODES);
  if (there < 2) return Infinity;
  for (let step = 1; step < there - 1; step++) worn[nodes[step]!] = state.fear[nodes[step]!]! + trodden;
  const back = state.finder.find(turn, door, worn, 1, nodes, there - 1, MAX_PATH_NODES - there + 1);
  for (let step = 1; step < there - 1; step++) worn[nodes[step]!] = state.fear[nodes[step]!]!;
  tried.count = there - 1 + back;
  let metres = back === 0 ? Infinity : 0;
  let crossings = 0;
  for (let step = 1; step < tried.count; step++) {
    const from = nodes[step - 1]!;
    const to = nodes[step]!;
    metres += hypot2(nodeX[to]! - nodeX[from]!, nodeZ[to]! - nodeZ[from]!);
    if (isCrossingBetween(state, from, to)) crossings++;
  }
  return crossings > MAX_WAITS ? Infinity : metres;
}

function keepTried(): void {
  round.nodes.set(tried.nodes.subarray(0, tried.count));
  round.count = tried.count;
}

/** Into `round`: the way `resident` goes with dog `dog` at `tick`, past a cat or through the park or by the corner that makes it nearest to the length she likes. False when none fits in before what waits for her. */
function planRound(state: CityState, dog: number, resident: number, tick: number): boolean {
  const home = intAt(state, resident, RESIDENT_INT.home);
  const door = state.index.doorNode[home]!;
  // One who should be on her way to work, or is late for it already.
  if (door < 0 || shiftIsDue(state, resident, home, tick)) return false;
  const inTime = metresInTime(state, resident, home, tick);
  const longest = Math.min(BLOCKS.most * BLOCK_M, inTime);
  if (longest < (isDogWaiting(state, home, tick) ? QUICK_M : BLOCKS.least * BLOCK_M)) return false;
  const { nodeX, nodeZ } = state.map.graph;
  const { corners, paths, parks, meadow } = turnsOf(state);
  const draw = residentDraws(state.seed, dog, STREAM.pets, tick);
  const keenness = ((fitnessOf(state, resident) + draw()) / 2) * (isHourIn(hourOfDay(tick, state.startHour), BROAD_DAY[0], BROAD_DAY[1]) ? 1 : EARLY_OR_LATE);
  const wished = Math.min(longest, BLOCK_M * (BLOCKS.least + (BLOCKS.most - BLOCKS.least) * keenness));
  round.mess = draw() < MESS_SHARE ? 0.3 + 0.5 * draw() : 2;
  const worn = state.fear.slice();
  const away = (node: number): number => hypot2(nodeX[node]! - nodeX[door]!, nodeZ[node]! - nodeZ[door]!);
  // The time they stand there is no time to walk in.
  const stood = (RING_TICKS.least / DECISION_HZ) * ON_THE_MOVE * state.floats[resident * RESIDENT_FLOAT_STRIDE + RESIDENT_FLOAT.pace]!;
  if (meadow !== NO_PLACE && isWithin(TO_THE_OTHERS, hourOfDay(tick, state.startHour)) && 2 * away(meadow) <= inTime - stood && tryRound(state, door, meadow, worn, 0) <= inTime - stood) {
    keepTried();
    return true;
  }
  const cat = draw() < TO_THE_CAT ? nodeOfCat(state, home) : NO_PLACE;
  const park = draw() < TO_THE_PARK && parks.length > 0 ? parks.reduce((one, other) => (away(other) < away(one) ? other : one)) : NO_PLACE;
  for (const turn of [cat, park]) {
    if (turn === NO_PLACE || turn === door || 2 * away(turn) > longest || tryRound(state, door, turn, worn) > longest) continue;
    keepTried();
    return true;
  }
  const inReach = (nodes: readonly number[]): number[] => nodes.filter((node) => away(node) >= NEAREST_TURN && 2 * away(node) <= longest);
  const start = draw();
  let least = Infinity;
  // From the middle of a long front with little time, they turn round on the way to its corner.
  for (const turns of [inReach(corners), inReach(paths)]) {
    for (let at = 0; at < TURNS_WEIGHED && at < turns.length; at++) {
      const metres = tryRound(state, door, turns[Math.floor(((start + at / TURNS_WEIGHED) % 1) * turns.length)]!, worn);
      if (metres > longest || Math.abs(metres - wished) >= least) continue;
      least = Math.abs(metres - wished);
      keepTried();
    }
    if (least < Infinity) return true;
  }
  return false;
}

const withDog: Company & { way: Way } = { ...onFoot(), way: round };

/** Dog `dog` has waited long enough: its owner, else the first of the household with the time, takes it round the blocks as they come in, or, when it is asked about, from what they do at home. */
function takeOut(state: CityState, dog: number, tick: number, isAsked: boolean): void {
  const { dogs } = state;
  if (tick - dogs.get(dog, DOG.walkedTick) < WALK_EVERY_TICKS) return;
  const home = dogs.get(dog, DOG.home);
  const owner = dogs.get(dog, DOG.owner);
  let walker = NOBODY;
  for (let resident = 0; resident < state.capacity && walker !== owner; resident++) {
    // One whose fight at the door is over in this very tick still stands where it had her: she goes in first.
    if (isNamed(state, resident) || intAt(state, resident, RESIDENT_INT.asideTick) >= tick) continue;
    if (intAt(state, resident, RESIDENT_INT.home) !== home || (walker !== NOBODY && resident !== owner)) continue;
    if ((justCameHome(state, resident, tick) || (isAsked && isInForDog(state, resident, tick))) && planRound(state, dog, resident, tick)) walker = resident;
  }
  // Planned again for whoever goes: the owner, looked at last, may not have had the time.
  if (walker === NOBODY || !planRound(state, dog, walker, tick)) return;
  withDog.start = tick;
  withDog.pace = state.floats[walker * RESIDENT_FLOAT_STRIDE + RESIDENT_FLOAT.pace]!;
  if (!sendResidentTo(state, walker, tick, home, PURPOSE.walkDog, HOME_TICKS, withDog)) return;
  cutDwellForShift(state, walker, tick);
  cutDwellForDuty(state, walker, tick);
  dogs.set(dog, DOG.out, walker);
  dogs.set(dog, DOG.leashed, 1);
  dogs.set(dog, DOG.arriveTick, tick);
  dogs.set(dog, DOG.nextTick, intAt(state, walker, RESIDENT_INT.departTick) + WALKS_ON_TICKS.least);
  const way = intAt(state, walker, RESIDENT_INT.arriveTick) - tick;
  dogs.set(dog, DOG.messTick, round.mess <= 1 ? tick + Math.round(way * round.mess) : NEVER_TICK);
}

/** Back at her door, or taken from her: dog `dog` is out with nobody, and whoever had it walks no dog any more. */
function bringIn(state: CityState, dog: number, tick: number): void {
  const { dogs } = state;
  const walker = dogs.get(dog, DOG.out);
  const isBack = intAt(state, walker, RESIDENT_INT.place) === intAt(state, walker, RESIDENT_INT.home) && tick >= intAt(state, walker, RESIDENT_INT.arriveTick);
  const isTakenAway = intAt(state, walker, RESIDENT_INT.alive) === 0 || (intAt(state, walker, RESIDENT_INT.flags) & (FLAG.hurt | FLAG.custody)) !== 0 || intAt(state, walker, RESIDENT_INT.driveLeaveTick) !== NEVER_TICK;
  if (isBack || isTakenAway) letGo(state, dog, tick);
}

/** Dog `dog` is out with nobody any more, and whoever had it walks no dog. */
export function letGo(state: CityState, dog: number, tick: number): void {
  const { dogs, ints } = state;
  const walker = dogs.get(dog, DOG.out);
  dogs.set(dog, DOG.out, NOBODY);
  dogs.set(dog, DOG.deed, DEED.none);
  dogs.set(dog, DOG.walkedTick, tick);
  if (intAt(state, walker, RESIDENT_INT.legPurpose) !== PURPOSE.walkDog) return;
  ints[walker * RESIDENT_INT_STRIDE + RESIDENT_INT.legPurpose] = NEED.rest;
  markDirty(state, walker);
}

/** `resident`, at (fromX, fromZ) on her way, leaves it for (x, z), does `activity` there for `ticks` facing (atX, atZ), and goes on; the tick she is on her way again. */
export function stopFor(state: CityState, resident: number, tick: number, fromX: number, fromZ: number, x: number, z: number, atX: number, atZ: number, activity: number, ticks: number): number {
  const there = Math.ceil((hypot2(x - fromX, z - fromZ) / ANTIC_PACE) * DECISION_HZ);
  const until = tick + 2 * there + ticks;
  const base = resident * RESIDENT_INT_STRIDE;
  state.ints[base + RESIDENT_INT.actX] = Math.round(x * CENTIMETRES_PER_METRE);
  state.ints[base + RESIDENT_INT.actZ] = Math.round(z * CENTIMETRES_PER_METRE);
  state.ints[base + RESIDENT_INT.actBearing] = Math.round((detAtan2(atX - x, atZ - z) / (2 * Math.PI)) * WALKER_BEARING_STEPS) & (WALKER_BEARING_STEPS - 1);
  holdWalk(state, resident, tick, 0, fromX, fromZ, until);
  startAct(state, resident, activity, tick, until);
  return until;
}

/** Whether `walker` walks along with her dog at `tick`, clear of doors, kerbs and the road and held by nothing; where she is is in `state.pose`. */
function isStrolling(state: CityState, walker: number, tick: number): boolean {
  const { pose } = state;
  if (intAt(state, walker, RESIDENT_INT.legPurpose) !== PURPOSE.walkDog || isActing(state, walker, tick) || intAt(state, walker, RESIDENT_INT.asideTick) >= tick) return false;
  if (tick - intAt(state, walker, RESIDENT_INT.departTick) < DOOR_TICKS || intAt(state, walker, RESIDENT_INT.arriveTick) - tick < DOOR_TICKS) return false;
  return legPose(state, walker, tick / DECISION_HZ, pose) && !pose.waiting && !pose.evading && !isCrossingBetween(state, pose.from, pose.to);
}

/** Dog `dog` does its business by the way: its person bends down and bags it, or could not care less and walks on. While she cannot stop it waits. */
function relieve(state: CityState, dog: number, tick: number): void {
  const { pose } = state;
  const walker = state.dogs.get(dog, DOG.out);
  if (!isStrolling(state, walker, tick)) {
    state.dogs.set(dog, DOG.messTick, tick + 1);
    return;
  }
  // On her right, where it walks.
  const x = pose.x - pose.dirZ * BESIDE_M;
  const z = pose.z + pose.dirX * BESIDE_M;
  if (traitOf(state, walker, TRAIT.discipline) < CARELESS) dropLitter(state, LITTER.mess, x, z, tick);
  else stopFor(state, walker, tick, pose.x, pose.z, pose.x, pose.z, x, z, ACTIVITY.pickUp, BAG_TICKS);
}

/** A dog whose leash was let go stands there a moment (ticks), then trots home (m/s). */
const STARTLED_TICKS = 2 * DECISION_HZ;
const HOMEWARD_PACE = 2.2;

/** `walker` has no hand left for a leash from crowd second `seconds` on: she runs, is arrested, lies in the street or drives off. The dog she is out with is left at `spot`, or where she is on her way, which her row still says. */
export function slipLeash(state: CityState, walker: number, seconds: number, spot: { x: number; z: number } | null = null): void {
  const { dogs, pose } = state;
  const dog = dogOutWith(state, walker);
  if (dog < 0) return;
  const isOut = legPose(state, walker, seconds, pose);
  const tick = tickAt(seconds);
  letGo(state, dog, tick);
  if (!isOut && spot === null) return;
  const { x, z } = spot ?? pose;
  const near = spot === null ? NO_PLACE : nearestNode(state.map, x, z);
  dogs.set(dog, DOG.loose, 1);
  dogs.set(dog, DOG.node, spot === null ? pose.to : near);
  dogs.set(dog, DOG.before, spot === null ? pose.from : near);
  dogs.set(dog, DOG.toX, Math.round(x * CENTIMETRES_PER_METRE));
  dogs.set(dog, DOG.toZ, Math.round(z * CENTIMETRES_PER_METRE));
  dogs.set(dog, DOG.departTick, tick);
  dogs.set(dog, DOG.arriveTick, tick);
  dogs.set(dog, DOG.nextTick, tick + STARTLED_TICKS);
}

/** Dog `dog`, by itself, goes on from where it is to the walk graph's node `to` at `pace` m/s, by way of `before`; the tick it is there. */
export function trotTo(state: CityState, dog: number, before: number, to: number, pace: number, tick: number): number {
  const { dogs } = state;
  const { nodeX, nodeZ } = state.map.graph;
  const fromX = dogs.get(dog, DOG.toX);
  const fromZ = dogs.get(dog, DOG.toZ);
  const arrive = tick + Math.ceil((hypot2(nodeX[to]! - fromX / CENTIMETRES_PER_METRE, nodeZ[to]! - fromZ / CENTIMETRES_PER_METRE) / pace) * DECISION_HZ);
  dogs.set(dog, DOG.fromX, fromX);
  dogs.set(dog, DOG.fromZ, fromZ);
  dogs.set(dog, DOG.toX, Math.round(nodeX[to]! * CENTIMETRES_PER_METRE));
  dogs.set(dog, DOG.toZ, Math.round(nodeZ[to]! * CENTIMETRES_PER_METRE));
  dogs.set(dog, DOG.departTick, tick);
  dogs.set(dog, DOG.arriveTick, arrive);
  dogs.set(dog, DOG.before, before);
  dogs.set(dog, DOG.node, to);
  return arrive;
}

const homeward = new Uint16Array(MAX_PATH_NODES);

/** Loose dog `dog` goes on to the next corner of its way home, and is in once it is at the door: from then on somebody takes it out again. */
function trotHome(state: CityState, dog: number, tick: number): void {
  const { dogs } = state;
  if (tick < dogs.get(dog, DOG.nextTick)) return;
  const at = dogs.get(dog, DOG.node);
  const door = state.index.doorNode[dogs.get(dog, DOG.home)]!;
  const isAtNode = dogs.get(dog, DOG.toX) === Math.round(state.map.graph.nodeX[at]! * CENTIMETRES_PER_METRE) && dogs.get(dog, DOG.toZ) === Math.round(state.map.graph.nodeZ[at]! * CENTIMETRES_PER_METRE);
  const count = isAtNode && at === door ? 1 : state.finder.find(at, door, state.fear, 0, homeward, 0, MAX_PATH_NODES);
  if (count === 0 || (count === 1 && isAtNode)) {
    dogs.set(dog, DOG.loose, 0);
    dogs.set(dog, DOG.walkedTick, tick);
    return;
  }
  // Let go between two corners it makes for the one that is on its way.
  const before = dogs.get(dog, DOG.before);
  const next = isAtNode || (count > 1 && homeward[1] === before) ? homeward[1]! : at;
  dogs.set(dog, DOG.nextTick, trotTo(state, dog, at, next, HOMEWARD_PACE, tick));
}

/** What a dog has its nose at: a stray (`NOBODY`: a post, a tree or a hydrant) and where. A scratch. */
const scent = { dog: NOBODY, x: 0, z: 0 };
/** How far (m) short of another dog's middle, or of half way to it, its nose is at. */
const NOSE_M = 0.25;

/** Into `scent`: `NOSE_M` short of (x, z) on the side of (fromX, fromZ). */
function noseTo(x: number, z: number, fromX: number, fromZ: number): void {
  const away = hypot2(fromX - x, fromZ - z);
  const share = away > NOSE_M ? NOSE_M / away : 1;
  scent.x = x + (fromX - x) * share;
  scent.z = z + (fromZ - z) * share;
}

/** Into `scent`: the post, tree or hydrant nearest (x, z), or a stray at rest, within `SNIFF_REACH`. */
function smells(state: CityState, x: number, z: number, tick: number): boolean {
  const { dogs } = state;
  const { sniffed } = state.map;
  let nearest = SNIFF_REACH;
  scent.dog = NOBODY;
  for (let at = 0; sniffed !== undefined && at < sniffed.length; at += 2) {
    const away = hypot2(sniffed[at]! - x, sniffed[at + 1]! - z);
    if (away >= nearest) continue;
    nearest = away;
    scent.x = sniffed[at]!;
    scent.z = sniffed[at + 1]!;
  }
  for (let dog = 0; dog < dogs.capacity; dog++) {
    if (!dogs.isWell(dog) || dogs.get(dog, DOG.owner) !== STREET || dogs.get(dog, DOG.feeder) !== NOBODY || tick < dogs.get(dog, DOG.arriveTick)) continue;
    const strayX = dogs.get(dog, DOG.toX) / CENTIMETRES_PER_METRE;
    const strayZ = dogs.get(dog, DOG.toZ) / CENTIMETRES_PER_METRE;
    const away = hypot2(strayX - x, strayZ - z);
    if (away >= nearest) continue;
    nearest = away;
    scent.dog = dog;
    noseTo(strayX, strayZ, x, z);
  }
  return nearest < SNIFF_REACH;
}

/** The person of `dog`, on her way at (x, z), stands facing (atX, atZ) until it has had its nose at `scent` for `ticks`; they walk on for `walksOn` before it wants to stop again. */
function waitForDog(state: CityState, dog: number, tick: number, x: number, z: number, atX: number, atZ: number, ticks: number, walksOn: number): void {
  sniffsAt(state, dog, tick, stopFor(state, state.dogs.get(dog, DOG.out), tick, x, z, x, z, atX, atZ, ACTIVITY.leadDog, ticks), walksOn);
}

/** `dog` has its nose at `scent` from `tick` until `until`, and does not want to stop again for `walksOn` ticks after that. */
function sniffsAt(state: CityState, dog: number, tick: number, until: number, walksOn: number): void {
  const { dogs } = state;
  dogs.set(dog, DOG.toX, Math.round(scent.x * CENTIMETRES_PER_METRE));
  dogs.set(dog, DOG.toZ, Math.round(scent.z * CENTIMETRES_PER_METRE));
  dogs.set(dog, DOG.departTick, tick);
  dogs.set(dog, DOG.arriveTick, until);
  dogs.set(dog, DOG.nextTick, until + walksOn);
}

/** The dog on a leash whose person is where hers and that of `dog`, at (x, z), can meet, -1 for none; she is in `state.pose`. Nobody stops with one that barks at every dog. */
function dogToMeet(state: CityState, dog: number, x: number, z: number, tick: number): number {
  const { dogs, pose } = state;
  if (temperIn(state, dog) === TEMPER.barker) return -1;
  for (let other = 0; other < dogs.capacity; other++) {
    if (other === dog || temperIn(state, other) === TEMPER.barker || !dogs.isDog(other) || dogs.get(other, DOG.out) === NOBODY || !isStrolling(state, dogs.get(other, DOG.out), tick)) continue;
    const apart = hypot2(pose.x - x, pose.z - z);
    if (apart >= MEETS_M.least && apart <= MEETS_M.most) return other;
  }
  return -1;
}

/** Whether somebody stands at (x, z) at `tick` with a dog other than `dog`. */
function isTaken(state: CityState, dog: number, x: number, z: number, tick: number): boolean {
  const { dogs } = state;
  for (let other = 0; other < dogs.capacity; other++) {
    const walker = other === dog || !dogs.isDog(other) ? NOBODY : dogs.get(other, DOG.out);
    if (walker === NOBODY || !isActing(state, walker, tick)) continue;
    if (hypot2(intAt(state, walker, RESIDENT_INT.actX) / CENTIMETRES_PER_METRE - x, intAt(state, walker, RESIDENT_INT.actZ) / CENTIMETRES_PER_METRE - z) < 1) return true;
  }
  return false;
}

/** The person of `dog`, by the meadow at (x, z), takes her place in the ring and stands there with the others for as long as she has. */
function standInRing(state: CityState, dog: number, tick: number, x: number, z: number, draw: () => number): void {
  const { nodeX, nodeZ } = state.map.graph;
  const { meadow } = turnsOf(state);
  const { dogs } = state;
  const walker = dogs.get(dog, DOG.out);
  const spare = dueTick(state, walker, dogs.get(dog, DOG.home), tick) - TO_SPARE_TICKS - intAt(state, walker, RESIDENT_INT.arriveTick);
  const ticks = Math.max(RING_TICKS.least, Math.min(RING_TICKS.most, spare));
  let spotX = 0;
  let spotZ = 0;
  for (let place = 0; place < RING_PLACES; place++) {
    const turn = (2 * Math.PI * ((dog + place) % RING_PLACES)) / RING_PLACES;
    spotX = nodeX[meadow]! + RING_M * detSin(turn);
    spotZ = nodeZ[meadow]! + RING_M * detCos(turn);
    if (!isTaken(state, dog, spotX, spotZ, tick)) break;
  }
  const until = stopFor(state, walker, tick, x, z, spotX, spotZ, nodeX[meadow]!, nodeZ[meadow]!, ACTIVITY.leadDog, ticks);
  noseTo(nodeX[meadow]!, nodeZ[meadow]!, spotX, spotZ);
  // Once she is on her spot; until then it walks beside her.
  sniffsAt(state, dog, tick + ticksToSpot(state, walker), until, ticksBetween(WALKS_ON_TICKS, draw()));
}

/** Dog `dog`, on the leash, comes by another or by something to sniff at, and its person waits for it. */
function stopOnTheWay(state: CityState, dog: number, tick: number): void {
  const { dogs, pose } = state;
  if (tick < dogs.get(dog, DOG.nextTick) || !isStrolling(state, dogs.get(dog, DOG.out), tick)) return;
  const { x, z } = pose;
  const draw = residentDraws(state.seed, dog, STREAM.pets, tick);
  const { meadow } = turnsOf(state);
  if (meadow !== NO_PLACE && isWithin(OTHERS_THERE, hourOfDay(tick, state.startHour)) && hypot2(state.map.graph.nodeX[meadow]! - x, state.map.graph.nodeZ[meadow]! - z) < RING_NEAR) {
    standInRing(state, dog, tick, x, z, draw);
    return;
  }
  const other = dogToMeet(state, dog, x, z, tick);
  if (other >= 0) {
    const otherX = pose.x;
    const otherZ = pose.z;
    const ticks = ticksBetween(MEET_TICKS, draw());
    noseTo((x + otherX) / 2, (z + otherZ) / 2, x, z);
    waitForDog(state, dog, tick, x, z, otherX, otherZ, ticks, ticksBetween(WALKS_ON_TICKS, draw()));
    noseTo((x + otherX) / 2, (z + otherZ) / 2, otherX, otherZ);
    waitForDog(state, other, tick, otherX, otherZ, x, z, ticks, ticksBetween(WALKS_ON_TICKS, draw()));
    return;
  }
  if (!smells(state, x, z, tick)) return;
  waitForDog(state, dog, tick, x, z, scent.x, scent.z, ticksBetween(SNIFF_TICKS, draw()), ticksBetween(WALKS_ON_TICKS, draw()));
  // A stray stays to be sniffed at.
  if (scent.dog !== NOBODY) dogs.set(scent.dog, DOG.nextTick, Math.max(dogs.get(scent.dog, DOG.nextTick), dogs.get(dog, DOG.arriveTick)));
}

/** A dog goes for whom it barks at when they are this near (m), and its person needs so long (ticks) to haul it in: the longer the more the leash asks of her. */
const LUNGES_WITHIN = 6;
const HAUL_TICKS = { least: 6, most: 20 } as const;
const target = { x: 0, z: 0 };

/** Dog `dog`, barking at somebody, throws itself into the leash once they are near: its person stops, holds it and hauls it in. One who stands with it already only holds it. */
function lungeAt(state: CityState, dog: number, tick: number): void {
  const { dogs, pose } = state;
  const walker = dogs.get(dog, DOG.out);
  if (!bodyAt(state, dogs.get(dog, DOG.deedWith), tick, target) || !isStrolling(state, walker, tick)) return;
  const { x, z } = pose;
  if (hypot2(target.x - x, target.z - z) > LUNGES_WITHIN) return;
  const until = stopFor(state, walker, tick, x, z, x, z, target.x, target.z, ACTIVITY.haulDog, ticksBetween(HAUL_TICKS, Math.min(1, strainOf(state, dog, walker, tick))));
  dogs.set(dog, DOG.deed, DEED.lunge);
  dogs.set(dog, DOG.deedUntil, until);
  dogs.set(dog, DOG.nextTick, Math.max(dogs.get(dog, DOG.nextTick), until + WALKS_ON_TICKS.least));
}

function stepWalk(state: CityState, dog: number, tick: number): void {
  const { dogs } = state;
  if (tick === dogs.get(dog, DOG.messTick)) relieve(state, dog, tick);
  if (dogs.get(dog, DOG.leashed) === 1 && !(isStrolling(state, dogs.get(dog, DOG.out), tick) && steerClear(state, dog, dogs.get(dog, DOG.out), tick))) {
    stopOnTheWay(state, dog, tick);
    noticeOthers(state, dog, tick);
    if (dogs.get(dog, DOG.deed) === DEED.bark && tick < dogs.get(dog, DOG.deedUntil)) lungeAt(state, dog, tick);
  }
  bringIn(state, dog, tick);
}

/** One tick of dog `dog`, which has a home; `isAsked`: in this tick somebody at home may think of it. */
export function stepHomeDog(state: CityState, dog: number, tick: number, isWalkTime: boolean, isAsked: boolean): void {
  if (state.dogs.get(dog, DOG.out) !== NOBODY) stepWalk(state, dog, tick);
  else if (state.dogs.get(dog, DOG.loose) === 1) trotHome(state, dog, tick);
  else if (isWalkTime) takeOut(state, dog, tick, isAsked);
}
