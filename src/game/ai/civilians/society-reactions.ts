import { detAtan2, detCos, detSin, hypot2 } from "../../kernel/physics-core.js";
import { PLACE_NAMES } from "./civilian-cast.ts";
import { drawnAt, setAside } from "./civilian-aside.ts";
import { NOBODY } from "./dog-table.ts";
import { RUMOR, RUMOR_SLOTS } from "./rumor-table.ts";
import { bandage, bruise, drunkOf, keepNeeds, noteEvent, noteSleep, settleBody, stressOf, workOutNeeds } from "./civilian-body.ts";
import { dayOf, tickAt } from "./civilian-clock.ts";
import {
  CENTIMETRES_PER_METRE,
  COMES_OVER_MOST,
  CRIME_COOLDOWN_TICKS,
  CRIME_FEAR,
  CRIME_KIND,
  DECISION_HZ,
  EVENT_LEAD_TICKS,
  FEAR_RADIUS,
  FIGHT_ANGRY_FACTOR,
  FIGHT_BACK_TICKS,
  FIGHT_CHANCE,
  FIGHT_CLOSE_METRES,
  FIGHT_FEAR,
  FIGHT_HALF_GAP,
  FIGHT_PLAYER,
  FIGHT_TICKS,
  FIGHT_WANTED_TICKS,
  FLAG,
  FLEE_INSIDE_MINUTES,
  JAYWALK_STOP_TICKS,
  JOB_AGE,
  MAX_PATH_NODES,
  NEED,
  NEVER_TICK,
  NO_INDEX,
  NO_BEARING,
  NO_PLACE,
  PURPOSE,
  REPORT_LEAN,
  REPORT_MINUTES,
  REPORT_SHARE,
  RESIDENT_FLOAT,
  RESIDENT_FLOAT_STRIDE,
  RESIDENT_INT,
  RESIDENT_INT_STRIDE,
  SPECIES,
  STREAM,
  TICKS_PER_GAME_MINUTE,
  WANTED_TICKS,
  WITNESS_RADIUS,
} from "./civilian-constants.ts";
import { WALKER_BEARING_STEPS } from "./civilian-crowd-constants.ts";
import { residentDraws } from "./civilian-draws.ts";
import { comesOverSeconds, legPose, placeNow } from "./civilian-leg.ts";
import { nearestPlaceTo } from "./civilian-map-index.ts";
import { EVENT_CODE } from "./civilian-names.ts";
import { endFight, finishFight, sendResidentTo, standOutside } from "./civilian-plan.ts";
import { stayOnArrival } from "./society-hours.ts";
import { clearCues, CUE, setCue, startAct } from "./society-cues.ts";
import { freeCell, hasLogged, holdTicks, leaveChildren, letOutAt, offenceOf } from "./society-custody.ts";
import { ACTIVITY } from "./civilian-activity.ts";
import { bondOf, FRIEND_BOND } from "./society-friends.ts";
import { ageOf, isDownAt, markDirty, residentName, type CityState } from "./civilian-state.ts";
import { TRAIT, traitOf } from "./civilian-traits.ts";
import { fightEndTick } from "./society-activity.ts";
import { leaveCar } from "./society-outage.ts";
import { crimeKindOf, isAngry } from "./society-crime.ts";
import { replanWaits } from "./society-crossing.ts";
import { releaseSeat } from "./society-seats.ts";
import { isOutdoorPurpose, isOutOfDoors } from "./society-venues.ts";
import { settleAway } from "./society-bus.ts";

function intAt(state: CityState, resident: number, field: number): number {
  return state.ints[resident * RESIDENT_INT_STRIDE + field]!;
}

/** Fear of the corners within `FEAR_RADIUS` of (x, z), falling off linearly to the edge. */
export function raiseFear(state: CityState, x: number, z: number, amount: number): void {
  const { nodeX, nodeZ } = state.map.graph;
  for (let node = 0; node < state.fear.length; node++) {
    const distance = hypot2(nodeX[node]! - x, nodeZ[node]! - z);
    if (distance >= FEAR_RADIUS) continue;
    state.fear[node] = Math.min(1, state.fear[node]! + amount * (1 - distance / FEAR_RADIUS));
    state.fearDirty = true;
  }
}

export function isDwelling(state: CityState, resident: number, tick: number): boolean {
  return intAt(state, resident, RESIDENT_INT.alive) === 1 && intAt(state, resident, RESIDENT_INT.arriveTick) <= tick && tick < intAt(state, resident, RESIDENT_INT.nextDecisionTick);
}

/** Someone who lives the street's life and can be drawn into events: a living, unhurt, free person with no story of their own. */
export function isFreePerson(state: CityState, resident: number): boolean {
  return intAt(state, resident, RESIDENT_INT.alive) === 1 && intAt(state, resident, RESIDENT_INT.species) === SPECIES.person && (intAt(state, resident, RESIDENT_INT.flags) & (FLAG.hurt | FLAG.custody | FLAG.cast)) === 0;
}

/** Runs home (or just goes in, if already there) and stays in for a while. */
export function fleeHome(state: CityState, resident: number, tick: number): void {
  const home = intAt(state, resident, RESIDENT_INT.home);
  const stayIn = FLEE_INSIDE_MINUTES * TICKS_PER_GAME_MINUTE;
  const at = placeNow(state, resident, tick);
  if (at === home) standOutside(state, resident, tick, NEED.rest, stayIn, at);
  else sendResidentTo(state, resident, tick, home, PURPOSE.flee, stayIn);
}

/** How much readier to hit someone drink makes people at its worst. */
const DRUNK_TEMPER = 2;
/** Someone whose nerves outweigh their temper by this much runs from a fight; drink over this much makes them forget it. */
const COWARD_GAP = 0.25;
const BOLD_DRUNK = 0.3;

/** How ready `resident` is to come to blows at `tick`: about 1 for someone average, 0 for the meekest, several times that for the quarrelsome, the drunk and the stressed. */
export function temperOf(state: CityState, resident: number, tick: number): number {
  const aggression = 2 * traitOf(state, resident, TRAIT.aggression);
  return aggression * aggression * (1 + DRUNK_TEMPER * drunkOf(state, resident, tick)) * (0.6 + stressOf(state, resident, tick));
}

/** Whether `resident` runs rather than fight. */
function backsDown(state: CityState, resident: number, tick: number): boolean {
  return traitOf(state, resident, TRAIT.neuroticism) - traitOf(state, resident, TRAIT.aggression) > COWARD_GAP && drunkOf(state, resident, tick) < BOLD_DRUNK;
}

/** A bystander this near (m) may step into a fight: farther off it would be over before they got there. */
const STEP_IN_METRES = 6;
/** Whoever parts the two stays where she stood, her door or her spot in the open, and talks to them from there: this near (m) at most. */
const PART_METRES = 4;
/** The chance an average bystander joins in, how many times that when a friend or one of the household is in it, and the chance one parts the two. */
const JOIN_SHARE = 0.08;
const FRIEND_JOIN_FACTOR = 4;
const PART_SHARE = 0.25;
/** The two are parted this long (ticks) after the first blow: they have hit each other once or twice. */
const PART_AFTER_TICKS = 5;
/** Whoever parted them talks to them this long (game minutes). */
const PART_MINUTES = 12;

function isFriendOf(state: CityState, resident: number, other: number): boolean {
  if (other < 0) return false;
  return intAt(state, resident, RESIDENT_INT.companion) === other || intAt(state, resident, RESIDENT_INT.partner) === other || intAt(state, resident, RESIDENT_INT.home) === intAt(state, other, RESIDENT_INT.home) || bondOf(state, resident, other) >= FRIEND_BOND;
}

/** `resident` goes for `against`, who is in a fight with someone else, from the side of the two. */
function joinFight(state: CityState, resident: number, against: number, anchor: number, tick: number): void {
  const side = (intAt(state, against, RESIDENT_INT.fightBearing) + WALKER_BEARING_STEPS / 4) & (WALKER_BEARING_STEPS - 1);
  const yaw = (side / WALKER_BEARING_STEPS) * 2 * Math.PI;
  const x = intAt(state, against, RESIDENT_INT.fightX) / CENTIMETRES_PER_METRE + detSin(yaw) * 2 * FIGHT_HALF_GAP;
  const z = intAt(state, against, RESIDENT_INT.fightZ) / CENTIMETRES_PER_METRE + detCos(yaw) * 2 * FIGHT_HALF_GAP;
  enterFight(state, resident, against, anchor, x, z, tick, (side + WALKER_BEARING_STEPS / 2) & (WALKER_BEARING_STEPS - 1), 0, fightEndTick(state, against) - FIGHT_TICKS - tick);
  bruise(state, against, fightEndTick(state, against) - FIGHT_TICKS + 1);
}

/** `resident` steps in between `partyA` and `partyB` (-1: the player, or a car), who stop after a blow or two, and talks to them. */
function partFight(state: CityState, resident: number, anchor: number, tick: number, partyA: number, partyB: number): void {
  const seen = drawnAt(state, resident, tick / DECISION_HZ, drawn);
  const parted = fightEndTick(state, partyA) - FIGHT_TICKS + PART_AFTER_TICKS;
  state.ints[partyA * RESIDENT_INT_STRIDE + RESIDENT_INT.fightPartedTick] = parted;
  if (partyB >= 0) state.ints[partyB * RESIDENT_INT_STRIDE + RESIDENT_INT.fightPartedTick] = parted;
  standOutside(state, resident, tick, PURPOSE.partFight, PART_MINUTES * TICKS_PER_GAME_MINUTE);
  if (seen) setAside(state, resident, drawn.x, drawn.z, tick);
  state.ints[resident * RESIDENT_INT_STRIDE + RESIDENT_INT.companion] = partyA;
  // Who comes between two fighters catches a blow meant for one of them.
  bandage(state, resident, tick);
  noteEvent(state, resident, EVENT_CODE.partedFight, anchor, tick);
}

/** What `resident`, standing `distance` m from a fight that begins at `anchor`, does about it by the unit draw `unit`: the hot-headed join in, against a stranger to them; the kind and steady part the two; most (false) neither. */
function stepIn(state: CityState, resident: number, anchor: number, distance: number, tick: number, partyA: number, partyB: number, unit: number): boolean {
  if (!isFighter(state, resident, tick)) return false;
  const friendA = isFriendOf(state, resident, partyA);
  const friendB = isFriendOf(state, resident, partyB);
  if (partyB >= 0 && unit < JOIN_SHARE * temperOf(state, resident, tick) * (friendA !== friendB ? FRIEND_JOIN_FACTOR : 1)) {
    joinFight(state, resident, friendA && !friendB ? partyB : partyA, anchor, tick);
    return true;
  }
  if (distance > PART_METRES || unit < 1 - PART_SHARE * 2 * traitOf(state, resident, TRAIT.generosity) * (1.5 - traitOf(state, resident, TRAIT.neuroticism))) return false;
  partFight(state, resident, anchor, tick, partyA, partyB);
  return true;
}

/** Where `resident` is out of doors at `place` at `tick`, into `drawn`: on her spot in the open or her stoop, else at its door, as for one who has gone from there. */
function standsAt(state: CityState, resident: number, place: number, tick: number): void {
  const isThere = isDwelling(state, resident, tick) && intAt(state, resident, RESIDENT_INT.place) === place;
  if (isThere && isOutOfDoors(state, resident) && drawnAt(state, resident, tick / DECISION_HZ, drawn)) return;
  drawn.x = state.index.placeX[place]!;
  drawn.z = state.index.placeZ[place]!;
}

/** Everyone standing at a door, or in the open, within `WITNESS_RADIUS` of a crime or fight at (x, z), by `place`, sees it: the first by it who will steps into a `fight`; most of the others report it, the generous more than the nervous, and the rest run home. */
function witnessAll(state: CityState, place: number, x: number, z: number, tick: number, partyA: number, partyB: number, fight: boolean, isFrightening = true): void {
  let settled = !fight;
  for (let resident = 0; resident < state.capacity; resident++) {
    if (resident === partyA || resident === partyB || !isFreePerson(state, resident) || !isDwelling(state, resident, tick)) continue;
    if (!isOutOfDoors(state, resident) || intAt(state, resident, RESIDENT_INT.fightTick) !== NEVER_TICK) continue;
    standsAt(state, resident, intAt(state, resident, RESIDENT_INT.place), tick);
    const distance = hypot2(drawn.x - x, drawn.z - z);
    if (distance > WITNESS_RADIUS) continue;
    const draw = residentDraws(state.seed, resident, STREAM.crime, tick);
    if (!settled && distance <= STEP_IN_METRES && stepIn(state, resident, place, distance, tick, partyA, partyB, draw())) {
      settled = true;
      continue;
    }
    if (draw() < REPORT_SHARE + REPORT_LEAN * (traitOf(state, resident, TRAIT.generosity) - traitOf(state, resident, TRAIT.neuroticism))) {
      standOutside(state, resident, tick, PURPOSE.report, REPORT_MINUTES * TICKS_PER_GAME_MINUTE);
      noteEvent(state, resident, EVENT_CODE.reportedCrime, place, tick);
    } else if (isFrightening) {
      fleeHome(state, resident, tick);
      noteEvent(state, resident, EVENT_CODE.fledDanger, place, tick);
    }
  }
}

/** A player ran into `resident` and put her down at (x, z), and no cop saw it: whoever stands there and will phones the police (`witnessAll`); nobody runs from that. */
export function seeFall(state: CityState, resident: number, x: number, z: number, tick: number): void {
  witnessAll(state, nearestPlaceTo(state.index, x, z, NO_PLACE), x, z, tick, resident, -1, false, false);
}

/** `resident` has a crime of `kind` open, done at `place` at tick `happened`: wanted for a game day from then. */
export function openCrime(state: CityState, resident: number, kind: number, place: number, happened: number): void {
  const base = resident * RESIDENT_INT_STRIDE;
  const { ints } = state;
  ints[base + RESIDENT_INT.crimeTick] = happened;
  ints[base + RESIDENT_INT.crimeKind] = kind;
  ints[base + RESIDENT_INT.crimePlace] = place;
  ints[base + RESIDENT_INT.flags] |= FLAG.wanted;
  ints[base + RESIDENT_INT.wantedUntilTick] = happened + WANTED_TICKS;
  ints[base + RESIDENT_INT.crimeNotBefore] = happened + CRIME_COOLDOWN_TICKS;
}

/** The criminal at the crime place, when the host's crime event lands: wanted for a game day from the tick it happened (so a peer that hears late writes the same row), a line in their log. Nothing happens unless they are there with a crime purpose and no crime open. */
export function applyCrime(state: CityState, criminal: number, seconds: number, tick: number): void {
  const base = criminal * RESIDENT_INT_STRIDE;
  const { ints } = state;
  const kind = crimeKindOf(ints[base + RESIDENT_INT.legPurpose]!);
  if (ints[base + RESIDENT_INT.alive] === 0 || kind === CRIME_KIND.none || ints[base + RESIDENT_INT.crimeTick] !== NEVER_TICK) return;
  if ((ints[base + RESIDENT_INT.flags]! & (FLAG.wanted | FLAG.custody | FLAG.hurt)) !== 0 || !isDwelling(state, criminal, tick)) return;
  const place = ints[base + RESIDENT_INT.place]!;
  const happened = tickAt(seconds);
  openCrime(state, criminal, kind, place, happened);
  const victim = ints[base + RESIDENT_INT.crimeVictim]!;
  if (kind === CRIME_KIND.theft) noteEvent(state, criminal, EVENT_CODE.shoplifted, place, happened);
  else if (kind === CRIME_KIND.breakIn) noteEvent(state, criminal, EVENT_CODE.brokeIntoCar, place, happened);
  else noteEvent(state, criminal, EVENT_CODE.muggedSomeone, victim >= 0 ? residentName(state, victim) : NO_PLACE, happened);
}

/** Everyone else's side of a crime, `EVENT_LEAD_TICKS` after it: the corner is feared, the shop's staff, the car's owner or the mugged are angry or afraid, and witnesses react. */
export function reactToCrime(state: CityState, criminal: number, tick: number): void {
  const base = criminal * RESIDENT_INT_STRIDE;
  const kind = state.ints[base + RESIDENT_INT.crimeKind]!;
  if (state.ints[base + RESIDENT_INT.crimeTick] === NEVER_TICK) return;
  const place = state.ints[base + RESIDENT_INT.crimePlace]!;
  const victim = state.ints[base + RESIDENT_INT.crimeVictim]!;
  const { nodeX, nodeZ } = state.map.graph;
  const door = state.index.doorNode[place]!;
  raiseFear(state, nodeX[door]!, nodeZ[door]!, CRIME_FEAR);
  if (kind === CRIME_KIND.theft) {
    for (let resident = 0; resident < state.capacity; resident++) if (intAt(state, resident, RESIDENT_INT.alive) === 1 && intAt(state, resident, RESIDENT_INT.work) === place && resident !== criminal) noteEvent(state, resident, EVENT_CODE.shopRobbed, place, tick);
  } else if (victim >= 0 && intAt(state, victim, RESIDENT_INT.alive) === 1) {
    if (kind === CRIME_KIND.breakIn) noteEvent(state, victim, EVENT_CODE.carBrokenInto, place, tick);
    else {
      bruise(state, victim, tick);
      noteEvent(state, victim, EVENT_CODE.wasMugged, place, tick);
      if (isFreePerson(state, victim)) fleeHome(state, victim, tick);
    }
  }
  standsAt(state, criminal, place, tick);
  witnessAll(state, place, drawn.x, drawn.z, tick, criminal, victim, false);
}

/** Whether a fight has `resident` at `tick`: she is in one, stands where it had her until its time is up, or is just coming away from there. */
export function isInFight(state: CityState, resident: number, tick: number): boolean {
  if (intAt(state, resident, RESIDENT_INT.fightTick) !== NEVER_TICK) return true;
  const since = tick - intAt(state, resident, RESIDENT_INT.asideTick);
  return since < COMES_OVER_MOST * DECISION_HZ && since < comesOverSeconds(state, resident) * DECISION_HZ;
}

/** Whether `resident` is one who comes to blows: a free person, grown up and in no other fight at `tick`. */
export function isFighter(state: CityState, resident: number, tick: number): boolean {
  return isFreePerson(state, resident) && !isInFight(state, resident, tick) && ageOf(state, resident, dayOf(tick, state.startHour)) >= JOB_AGE;
}

function isWalking(state: CityState, resident: number, tick: number): boolean {
  return intAt(state, resident, RESIDENT_INT.arriveTick) > tick;
}

const drawn = { x: 0, z: 0 };

/** Whether a fighter can come to a fight that begins at `tick` from where she is: on foot on her walk (not clearing a road), or at a place's door (one drawn inside its room is not). */
function canCome(state: CityState, resident: number, tick: number): boolean {
  if (isWalking(state, resident, tick)) return intAt(state, resident, RESIDENT_INT.driveLeaveTick) === NEVER_TICK && legPose(state, resident, tick / DECISION_HZ, state.pose) && !state.pose.evading;
  return isOutOfDoors(state, resident) || !drawnAt(state, resident, tick / DECISION_HZ, drawn);
}

/** How many ticks of her walk `resident` goes back at `tick` for a fight over what happened at tick `met`: none from a door. */
function ticksBack(state: CityState, resident: number, met: number, tick: number): number {
  if (!isWalking(state, resident, tick)) return 0;
  return Math.min(EVENT_LEAD_TICKS, tick - Math.max(met, intAt(state, resident, RESIDENT_INT.departTick), intAt(state, resident, RESIDENT_INT.asideTick)));
}

/** Where `resident` comes to a fight, into `state.pose`: `back` ticks back along her walk from `tick` and facing along it, else where she is at a place in the open or the door of the place she is at, facing along x. */
function comesTo(state: CityState, resident: number, back: number, tick: number): void {
  const { pose } = state;
  if (isWalking(state, resident, tick) && legPose(state, resident, (tick - back) / DECISION_HZ, pose)) return;
  const place = state.map.places[intAt(state, resident, RESIDENT_INT.place)]!;
  pose.x = place.doorX;
  pose.z = place.doorZ;
  if (place.openAir !== undefined) drawnAt(state, resident, tick / DECISION_HZ, pose);
  // Along the street: the doors' run along x, a place in the open lies along its own.
  const isAlongZ = place.openAir !== undefined && place.depth > place.width;
  pose.dirX = isAlongZ ? 0 : 1;
  pose.dirZ = isAlongZ ? 1 : 0;
}

/** The least (ticks) a walk that a fight put back leaves of her stay at its end: half a minute, enough to walk into a room, do what she came for and walk out. */
const SHORTEST_STAY = 30 * DECISION_HZ;

/**
 * `resident` arrives `later` ticks after she would have, and leaves the place when she would have, but stays `SHORTEST_STAY` first, or the whole of a shorter stay: with half a second left of it she was drawn through the room and out again at
 * 30 m/s. A place that shuts before then she finds closed or leaves as it shuts (`stayOnArrival`).
 */
export function arriveLater(state: CityState, resident: number, later: number): void {
  const base = resident * RESIDENT_INT_STRIDE;
  const { ints } = state;
  const stay = Math.max(0, ints[base + RESIDENT_INT.nextDecisionTick]! - ints[base + RESIDENT_INT.arriveTick]!);
  const arrive = ints[base + RESIDENT_INT.arriveTick]! + later;
  const wanted = Math.max(ints[base + RESIDENT_INT.nextDecisionTick]! - arrive, Math.min(stay, SHORTEST_STAY));
  const place = ints[base + RESIDENT_INT.place]!;
  const purpose = ints[base + RESIDENT_INT.legPurpose]!;
  const guest = purpose !== NEED.work && !isOutdoorPurpose(purpose) && place !== ints[base + RESIDENT_INT.home]! && place !== ints[base + RESIDENT_INT.work]!;
  const left = wanted > 0 ? stayOnArrival(state, resident, place, arrive, wanted, guest) : 0;
  if (left === 0) releaseSeat(state, resident);
  ints[base + RESIDENT_INT.arriveTick] = arrive;
  ints[base + RESIDENT_INT.nextDecisionTick] = arrive + left;
  settleAway(state, resident);
}

/** Holds `resident`'s walk at (x, z) until tick `end` (a fight's, unless told): she comes `back` ticks of it back, and at the end walks on from there. */
export function holdWalk(state: CityState, resident: number, tick: number, back: number, x: number, z: number, end = tick + FIGHT_BACK_TICKS + FIGHT_TICKS): void {
  const base = resident * RESIDENT_INT_STRIDE;
  const { ints } = state;
  const later = end - (tick - back);
  ints[base + RESIDENT_INT.departTick]! += later;
  arriveLater(state, resident, later);
  ints[base + RESIDENT_INT.fightBack] = back;
  setAside(state, resident, x, z, end);
}

/** `resident`'s walk is held no longer than `tick`, in whose step she walks on. */
export function letGo(state: CityState, resident: number, tick: number): void {
  const base = resident * RESIDENT_INT_STRIDE;
  const early = state.ints[base + RESIDENT_INT.asideTick]! - tick;
  if (early <= 0 || state.ints[base + RESIDENT_INT.pathCount] === 0) return;
  state.ints[base + RESIDENT_INT.departTick]! -= early;
  state.ints[base + RESIDENT_INT.asideTick] = tick;
  arriveLater(state, resident, -early);
}

/** The walk of `resident`, held until `tick`, goes on: the fight or whatever held her is over, and the lights on her way are asked again. */
export function walkOn(state: CityState, resident: number, tick: number): void {
  finishFight(state, resident, tick);
  state.ints[resident * RESIDENT_INT_STRIDE + RESIDENT_INT.act] = 0;
  arriveLater(state, resident, replanWaits(state, resident, tick));
  markDirty(state, resident);
}

/**
 * `resident`, whom `state.pose` (`legPose` at `tick`) has running on after a dodge to catch up with the schedule of her walk, walks on from where she is: her schedule is moved there, to the nearest tick, so she arrives that much
 * later, and the lights ahead are asked again. False, with nothing written, for one who runs back, waits at a kerb or is ahead of her schedule: that dodge is not over.
 */
export function walkFromHere(state: CityState, resident: number, tick: number): boolean {
  const { ints, pose, pathDistance } = state;
  const base = resident * RESIDENT_INT_STRIDE;
  // Her turn in a line does not wait for her.
  if (ints[base + RESIDENT_INT.driveFirst] !== NO_INDEX) return false;
  const first = resident * MAX_PATH_NODES;
  // The tick at which her schedule was where she is.
  let was = ints[base + RESIDENT_INT.departTick]! + (pose.walked / state.floats[resident * RESIDENT_FLOAT_STRIDE + RESIDENT_FLOAT.speed]!) * DECISION_HZ;
  for (let wait = 0; wait < ints[base + RESIDENT_INT.waitCount]!; wait++) {
    if (pathDistance[first + ints[base + RESIDENT_INT.waitIndex0 + wait]!]! <= pose.walked) was += ints[base + RESIDENT_INT.waitTicks0 + wait]!;
  }
  if (pose.speed <= 0 || was > tick) return false;
  const later = Math.round(tick - was);
  ints[base + RESIDENT_INT.departTick]! += later;
  arriveLater(state, resident, later + replanWaits(state, resident, tick));
  return true;
}

/**
 * Puts a fighter in a fight at her spot (spotX, spotZ), facing `bearing`, the other fighter (a civilian, `FIGHT_PLAYER`, or -1: a car) noted; one who fights a civilian or turns on the player is wanted for assault. A
 * walker comes `back` ticks of her walk back to it; one at a door steps out to it, `wait` ticks before the first blow.
 */
function enterFight(state: CityState, resident: number, other: number, anchor: number, spotX: number, spotZ: number, tick: number, bearing: number, back: number, wait: number): void {
  const base = resident * RESIDENT_INT_STRIDE;
  const walks = isWalking(state, resident, tick);
  const seen = !walks && drawnAt(state, resident, tick / DECISION_HZ, drawn);
  if (walks) holdWalk(state, resident, tick, back, spotX, spotZ);
  else standOutside(state, resident, tick, PURPOSE.fight, wait + FIGHT_TICKS);
  state.ints[base + RESIDENT_INT.fightTick] = tick;
  state.ints[base + RESIDENT_INT.fightPartner] = other;
  state.ints[base + RESIDENT_INT.fightBearing] = bearing;
  state.ints[base + RESIDENT_INT.fightX] = Math.round(spotX * CENTIMETRES_PER_METRE);
  state.ints[base + RESIDENT_INT.fightZ] = Math.round(spotZ * CENTIMETRES_PER_METRE);
  if (seen) setAside(state, resident, drawn.x, drawn.z, tick);
  if (other >= 0 || other === FIGHT_PLAYER) {
    state.ints[base + RESIDENT_INT.flags] |= FLAG.wanted;
    state.ints[base + RESIDENT_INT.wantedUntilTick] = tick + FIGHT_WANTED_TICKS;
  }
  if (other >= 0) {
    noteEvent(state, resident, EVENT_CODE.fought, residentName(state, other), tick);
    return;
  }
  // Nobody comes out of a fight with the player or a car unmarked; which of two civilians is hit is `startFight`'s to say.
  bruise(state, resident, tick + wait + 1);
  noteEvent(state, resident, other === FIGHT_PLAYER ? EVENT_CODE.foughtWalker : EVENT_CODE.foughtStranger, anchor, tick);
}

/**
 * A fight between `victim` and `other` (-1: no civilian) over what happened at crowd second `seconds`, where the victim was then: whoever walked on comes back for it, nobody is set down there. None when one of the two is
 * no fighter, cannot come, or is not near the spot. People at doors about see it. With a `bearing` the other is the human player who shoved the victim, who turns that way on him (`byCar`: a car).
 */
export function startFight(state: CityState, victim: number, other: number, seconds: number, tick: number, bearing = NO_BEARING, byCar = false): void {
  const second = bearing === NO_BEARING ? other : -1;
  if (!isFighter(state, victim, tick) || !canCome(state, victim, tick)) return;
  if (second >= 0 && (!isFighter(state, second, tick) || !canCome(state, second, tick))) return;
  const met = tickAt(seconds);
  const { pose } = state;
  const victimBack = ticksBack(state, victim, met, tick);
  comesTo(state, victim, victimBack, tick);
  const { x, z } = pose;
  // Two civilians square up along the lane she was walking, so a passer goes by beside them, never between.
  const alongX = second >= 0 ? pose.dirX * FIGHT_HALF_GAP : 0;
  const alongZ = second >= 0 ? pose.dirZ * FIGHT_HALF_GAP : 0;
  const anchor = nearestPlaceTo(state.index, x, z, NO_PLACE);
  if (anchor === NO_PLACE) return;
  const secondBack = second >= 0 ? ticksBack(state, second, met, tick) : 0;
  if (second >= 0) {
    comesTo(state, second, secondBack, tick);
    if (hypot2(pose.x - x, pose.z - z) > FIGHT_CLOSE_METRES) return;
  }
  const wait = isWalking(state, victim, tick) || (second >= 0 && isWalking(state, second, tick)) ? FIGHT_BACK_TICKS : 0;
  const lane = Math.round((detAtan2(alongX, alongZ) / (2 * Math.PI)) * WALKER_BEARING_STEPS) & (WALKER_BEARING_STEPS - 1);
  const back = (lane + WALKER_BEARING_STEPS / 2) & (WALKER_BEARING_STEPS - 1);
  // The lower id starts it and stands behind the spot (`readFight`).
  const side = victim < second ? -1 : 1;
  enterFight(state, victim, bearing !== NO_BEARING && !byCar ? FIGHT_PLAYER : second, anchor, x + side * alongX, z + side * alongZ, tick, second < 0 ? bearing : side < 0 ? lane : back, victimBack, wait);
  if (second >= 0) {
    enterFight(state, second, victim, anchor, x - side * alongX, z - side * alongZ, tick, side < 0 ? back : lane, secondBack, wait);
    // The one who did not start it is the one who is hit (`readFight`), first in the half second after they square up.
    bruise(state, Math.max(victim, second), tick + wait + 1);
  }
  raiseFear(state, x, z, FIGHT_FEAR);
  witnessAll(state, anchor, x, z, tick, victim, second, true);
}

/** A push (by a civilian, a car, or with a `bearing` the human player on foot): the seeded chance that it becomes a fight, small, several times larger when either civilian is angry, and larger the worse the temper of the one pushed; none with someone who runs from fights, who goes home if she stands at a door. */
export function applyPush(state: CityState, subject: number, seconds: number, tick: number, bearing: number, byCar: boolean): void {
  const victim = subject % state.capacity;
  const other = Math.floor(subject / state.capacity) - 1;
  const angry = isAngry(state, victim, tick) || (other >= 0 && isAngry(state, other, tick));
  if (residentDraws(state.seed, victim, STREAM.fight, tickAt(seconds))() >= FIGHT_CHANCE * (angry ? FIGHT_ANGRY_FACTOR : 1) * temperOf(state, victim, tick)) return;
  if (other >= 0 && bearing === NO_BEARING && backsDown(state, other, tick)) {
    if (!isFreePerson(state, other) || !isDwelling(state, other, tick) || !isOutOfDoors(state, other)) return;
    const from = intAt(state, other, RESIDENT_INT.place);
    fleeHome(state, other, tick);
    noteEvent(state, other, EVENT_CODE.fledDanger, from, tick);
    return;
  }
  startFight(state, victim, other, seconds, tick, bearing, byCar);
}

const down = { x: 0, z: 0 };

/** A civilian run down in front of someone standing at a door or in the open: the seeded chance that they take on the driver. One who stands there from a fight is no bystander: most likely it was with her. */
export function applyKnockWitness(state: CityState, knocked: number, seconds: number, tick: number): void {
  if (!isDownAt(state, knocked, down)) return;
  const { x: spotX, z: spotZ } = down;
  let witness = -1;
  let nearest = WITNESS_RADIUS;
  for (let resident = 0; resident < state.capacity; resident++) {
    const purpose = intAt(state, resident, RESIDENT_INT.legPurpose);
    if (resident === knocked || purpose === PURPOSE.fight || !isOutOfDoors(state, resident) || !isFreePerson(state, resident) || !isDwelling(state, resident, tick)) continue;
    standsAt(state, resident, intAt(state, resident, RESIDENT_INT.place), tick);
    const distance = hypot2(drawn.x - spotX, drawn.z - spotZ);
    if (distance >= nearest) continue;
    nearest = distance;
    witness = resident;
  }
  if (witness < 0) return;
  const chance = FIGHT_CHANCE * (isAngry(state, witness, tick) ? FIGHT_ANGRY_FACTOR : 1) * temperOf(state, witness, tick);
  if (residentDraws(state.seed, witness, STREAM.fight, tickAt(seconds))() < chance) startFight(state, witness, -1, seconds, tick);
}

/** Off the street from `seconds` for `ticks`, the leg, seat and fight given up, a line saying what for (`offence`): a bust's custody, held in the police station when the map has one (else at home); let out from its door, they go home. */
function takeIntoCustody(state: CityState, resident: number, seconds: number, ticks: number, offence: number): void {
  const base = resident * RESIDENT_INT_STRIDE;
  const { ints } = state;
  const struck = tickAt(seconds);
  const held = state.index.placeByName.get(PLACE_NAMES.policeStation) ?? ints[base + RESIDENT_INT.home]!;
  const was = ints[base + RESIDENT_INT.place]!;
  settleBody(state, resident, struck);
  workOutNeeds(state, resident, struck);
  releaseSeat(state, resident);
  leaveCar(state, resident, struck);
  endFight(state, resident);
  clearCues(state, resident);
  ints[base + RESIDENT_INT.fromPlace] = held;
  ints[base + RESIDENT_INT.place] = held;
  ints[base + RESIDENT_INT.departTick] = struck;
  ints[base + RESIDENT_INT.arriveTick] = struck;
  ints[base + RESIDENT_INT.pathCount] = 0;
  ints[base + RESIDENT_INT.legPurpose] = NEED.rest;
  ints[base + RESIDENT_INT.companion] = NO_PLACE;
  ints[base + RESIDENT_INT.cell] = freeCell(state, struck);
  ints[base + RESIDENT_INT.nextDecisionTick] = letOutAt(struck, ticks, ints[base + RESIDENT_INT.cell]!);
  ints[base + RESIDENT_INT.flags] |= FLAG.custody;
  keepNeeds(state, resident);
  noteSleep(state, resident, ageOf(state, resident, dayOf(struck, state.startHour)));
  noteEvent(state, resident, EVENT_CODE.arrested, was + state.index.placeCount * offence, struck);
}

/** A bust: the wanted (or fighting) resident is taken off the street for as long as `holdTicks` says, then home; crime and fight state clear. Anyone else is left alone (the window the event hid them for still runs: an inline step and the worker must hide the same). */
export function applyBust(state: CityState, resident: number, seconds: number): void {
  const base = resident * RESIDENT_INT_STRIDE;
  const { ints } = state;
  const arrestable = (ints[base + RESIDENT_INT.flags]! & FLAG.wanted) !== 0 || ints[base + RESIDENT_INT.fightTick] !== NEVER_TICK;
  if (ints[base + RESIDENT_INT.alive] === 0 || !arrestable || (ints[base + RESIDENT_INT.flags]! & (FLAG.custody | FLAG.hurt)) !== 0) return;
  const ticks = holdTicks(state, resident, ints[base + RESIDENT_INT.crimeKind]!, tickAt(seconds));
  const offence = offenceOf(state, resident);
  ints[base + RESIDENT_INT.holds]++;
  ints[base + RESIDENT_INT.flags] &= ~FLAG.wanted;
  ints[base + RESIDENT_INT.wantedUntilTick] = 0;
  ints[base + RESIDENT_INT.crimeTick] = NEVER_TICK;
  ints[base + RESIDENT_INT.crimeKind] = CRIME_KIND.none;
  ints[base + RESIDENT_INT.crimePlace] = NO_PLACE;
  ints[base + RESIDENT_INT.crimeVictim] = NO_PLACE;
  takeIntoCustody(state, resident, seconds, ticks, offence);
  leaveChildren(state, resident, tickAt(seconds));
}

/** A fine for crossing against the light (coins): half a day's wage. */
const JAYWALK_FINE = 1;

/**
 * A jaywalker the police stopped at `seconds`: a word the first time, a fine while her log still has the last one, and her walk is held where they stopped her until he has said his piece (the law draws her there till
 * the society knows of it). Not someone hurt, held already, dead, or a named resident keeping their stories.
 */
export function applyJaywalk(state: CityState, resident: number, seconds: number, tick: number): void {
  if (!isFreePerson(state, resident)) return;
  const again = [EVENT_CODE.jaywalkWarned, EVENT_CODE.jaywalkFined].some((code) => hasLogged(state, resident, code, 0));
  const row = resident * RESIDENT_INT_STRIDE + RESIDENT_INT.purse;
  // What she owes at cards is not the police's: a fine takes only what she has.
  if (again && state.ints[row]! > 0) state.ints[row] = Math.max(0, state.ints[row]! - JAYWALK_FINE);
  noteEvent(state, resident, again ? EVENT_CODE.jaywalkFined : EVENT_CODE.jaywalkWarned, intAt(state, resident, RESIDENT_INT.place), tick);
  holdForAWord(state, resident, seconds, tick);
}

/** The police have asked `suspect` (a resident, `playerOwner(actor)`) about every rumor they were told of over: nobody asks again. */
export function clearSuspect(state: CityState, suspect: number): void {
  const { rumors } = state;
  for (let slot = 0; slot < RUMOR_SLOTS; slot++) if (rumors.get(slot, RUMOR.suspect) === suspect) rumors.set(slot, RUMOR.suspect, NOBODY);
}

/** `resident`, whom somebody told the police of, was stopped by a cop at `seconds` and asked about it: nothing came of it, and nobody asks again. */
export function applyAsked(state: CityState, resident: number, seconds: number, tick: number): void {
  clearSuspect(state, resident);
  if (!isFreePerson(state, resident)) return;
  noteEvent(state, resident, EVENT_CODE.questioned, intAt(state, resident, RESIDENT_INT.place), tick);
  holdForAWord(state, resident, seconds, tick);
}

/** Her walk is held where a cop stopped `resident` at `seconds`, for as long as he talks to her. */
function holdForAWord(state: CityState, resident: number, seconds: number, tick: number): void {
  if (!isWalking(state, resident, tick) || isInFight(state, resident, tick) || !canCome(state, resident, tick)) return;
  const struck = tickAt(seconds);
  const back = ticksBack(state, resident, struck, tick);
  comesTo(state, resident, back, tick);
  const { x, z, dirX, dirZ } = state.pose;
  const until = struck + JAYWALK_STOP_TICKS;
  holdWalk(state, resident, tick, back, x, z, until);
  setCue(state, resident, CUE.none, NEVER_TICK);
  startAct(state, resident, ACTIVITY.talk, tick, until);
  const base = resident * RESIDENT_INT_STRIDE;
  state.ints[base + RESIDENT_INT.actX] = Math.round(x * CENTIMETRES_PER_METRE);
  state.ints[base + RESIDENT_INT.actZ] = Math.round(z * CENTIMETRES_PER_METRE);
  state.ints[base + RESIDENT_INT.actBearing] = Math.round((detAtan2(dirX, dirZ) / (2 * Math.PI)) * WALKER_BEARING_STEPS) & (WALKER_BEARING_STEPS - 1);
}

/** The partner of a busted or knocked out fighter is let go of the fight, and stands where it had her until its time is up. */
export function releaseFightPartner(state: CityState, busted: number): void {
  for (let resident = 0; resident < state.capacity; resident++) {
    if (intAt(state, resident, RESIDENT_INT.fightPartner) !== busted || intAt(state, resident, RESIDENT_INT.fightTick) === NEVER_TICK) continue;
    endFight(state, resident);
    markDirty(state, resident);
  }
}

/** At an hour tick: wanted spells that have run out end, and the open crime with them. */
export function expireWanted(state: CityState, tick: number): void {
  for (let resident = 0; resident < state.capacity; resident++) {
    const base = resident * RESIDENT_INT_STRIDE;
    if ((state.ints[base + RESIDENT_INT.flags]! & FLAG.wanted) === 0 || tick < state.ints[base + RESIDENT_INT.wantedUntilTick]!) continue;
    state.ints[base + RESIDENT_INT.flags] &= ~FLAG.wanted;
    state.ints[base + RESIDENT_INT.crimeTick] = NEVER_TICK;
    state.ints[base + RESIDENT_INT.crimeKind] = CRIME_KIND.none;
    state.ints[base + RESIDENT_INT.crimePlace] = NO_PLACE;
    state.ints[base + RESIDENT_INT.crimeVictim] = NO_PLACE;
    markDirty(state, resident);
  }
}
