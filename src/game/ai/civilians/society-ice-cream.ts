import { hypot2 } from "../../kernel/physics-core.js";
import { clamp } from "../../kernel/scalar.ts";
import { ADULT_AGE, ALONE_AGE, TEEN_AGE, WALK_AGE } from "./civilian-ages.ts";
import { TruckClock } from "./city-transit.ts";
import { comeFrom, drawnAt } from "./civilian-aside.ts";
import { dayOf } from "./civilian-clock.ts";
import { CAR_OUT_TICKS, DECISION_HZ, EVENT_KIND, FLAG, LATERAL_MAX, MAX_PATH_NODES, NEED, NEVER_TICK, NO_PLACE, PURPOSE, RESIDENT_FLOAT, RESIDENT_FLOAT_STRIDE, RESIDENT_INT, RESIDENT_INT_STRIDE, SPECIES, STREAM, TICKS_PER_GAME_MINUTE } from "./civilian-constants.ts";
import { residentDraws } from "./civilian-draws.ts";
import { doorTick, type Duties, onFoot, sendResidentTo, withChild } from "./civilian-plan.ts";
import { ageOf, isNamed, markDirty, measurePath, type CityState } from "./civilian-state.ts";
import { HEARD_SECONDS, readIceCream } from "./ice-cream.ts";
import { goesForIceCream, lineNode, SERVE_SECONDS } from "./ice-cream-line.ts";
import { SERVICE } from "./litter-table.ts";
import { isAsleep } from "./society-awake.ts";
import { HAND_GAP, hasTimeBeforeShift, isInAt, mindsChildren, minderAtHome, NOT_FREE, olderPupilAtHome } from "./society-children.ts";
import { blankWaits, keepWaits, replanWaits, replanWaitsFrom, type Walk, waitsAlong } from "./society-crossing.ts";
import { moneyOf } from "./society-meals.ts";
import { walkOnFrom } from "./society-outage.ts";
import { arriveLater } from "./society-reactions.ts";
import { walksAlone } from "./society-phone.ts";
import { isOnTowDuty } from "./society-tow.ts";
import { VENUE } from "./society-venues.ts";

/** The jingle is heard this far (m, along the blocks) from the stop, `HEARD_SECONDS` before the truck is there: a small child gets about as far in that time. */
const HEARD_METRES = 160;
/** At a stop this many are served at most, the first this long (s) after the truck is due and the last this long before it leaves; whoever is quick is in line this long before her turn. */
const CUSTOMERS = 6;
const FIRST_SECONDS = 4;
const LAST_SECONDS = 4;
const EARLY_SECONDS = 8;
/** Of those at home or sitting in the open who hear it, this share of the children, of the teenagers and of the grown-ups with money want one; the youngest is this old. */
const CHILDREN_SHARE = 0.9;
const TEEN_SHARE = 0.7;
const GROWN_SHARE = 0.4;
const YOUNGEST = 4;
/** What somebody sits in the open for who gets up for an ice cream. */
const SITS_ABOUT: ReadonlySet<number> = new Set([NEED.social, NEED.solitude, NEED.rest]);
/** A child who goes alone runs: this many times her pace. */
const RUNS = 1.7;
/** Whoever is home again thinks of the next thing after this long. */
const HOME_TICKS = 10 * TICKS_PER_GAME_MINUTE;

/** Whoever is in line as somebody drives the truck off runs after it to the next corner, this far (m) at the most, looks after it there for this long (s) and goes home. */
const CHASE_METRES = 60;
const LOOKS_AFTER_SECONDS = 5;
/** A way goes on along the street where it turns less than this (cosine). */
const AHEAD = 0.95;

/** The first stop of every round is by the school's door. */
const SCHOOL_STOP = 0;

type BringAlong = Duties["bringAlong"];

const clock = new TruckClock();
/** Who wants one at this stop and how far (m) each has to go: the `CUSTOMERS` nearest. */
const nearest = new Int32Array(CUSTOMERS);
const far = new Float64Array(CUSTOMERS);
/** The small children of a household who go together, the youngest first: the one by the hand. */
const family = new Int32Array(3);
/** The way to the stop and home from it, and the pace on it: the stop is its step `turn`. */
const way: Walk & { turn: number } = { nodes: new Uint16Array(MAX_PATH_NODES), metres: new Float32Array(MAX_PATH_NODES), first: 0, count: 0, pace: 1, turn: 0 };
/** When she sets out along `way`, joins the line, has her cone and is home (ticks). */
const times = { departs: 0, joins: 0, served: 0, arrives: 0 };
/** Her waits at the lights along `way`, there and home. */
const waits = blankWaits();

function intAt(state: CityState, resident: number, field: number): number {
  return state.ints[resident * RESIDENT_INT_STRIDE + field]!;
}

/** Whether somebody is out with the truck: with nobody to drive it, it comes to no stop. */
export function isDrivenOut(state: CityState, tick: number): boolean {
  for (let resident = 0; resident < state.capacity; resident++) if (isOnTowDuty(state, resident, tick, EVENT_KIND.iceOut)) return true;
  return false;
}

/** Where `resident` is with time for an ice cream at `tick`: at home and awake, or sitting in the open by herself; `NO_PLACE` elsewhere. */
function hearsFrom(state: CityState, resident: number, tick: number): number {
  const home = intAt(state, resident, RESIDENT_INT.home);
  if (home === NO_PLACE || isNamed(state, resident)) return NO_PLACE;
  if (isInAt(state, resident, home, tick)) return isAsleep(state, resident, tick) ? NO_PLACE : home;
  const place = intAt(state, resident, RESIDENT_INT.place);
  if (place === NO_PLACE || state.map.places[place]!.openAir === undefined || !SITS_ABOUT.has(intAt(state, resident, RESIDENT_INT.legPurpose))) return NO_PLACE;
  if (intAt(state, resident, RESIDENT_INT.alive) === 0 || intAt(state, resident, RESIDENT_INT.species) !== SPECIES.person || (intAt(state, resident, RESIDENT_INT.flags) & NOT_FREE) !== 0) return NO_PLACE;
  return intAt(state, resident, RESIDENT_INT.arriveTick) <= tick && intAt(state, resident, RESIDENT_INT.nextDecisionTick) > tick && walksAlone(state, resident, NEED.rest) ? place : NO_PLACE;
}

/** Those within hearing of (x, z) at `tick` who want an ice cream, into `nearest`, the nearest first: how many. */
function gather(state: CityState, x: number, z: number, tick: number): number {
  const { placeX, placeZ } = state.index;
  const day = dayOf(tick, state.startHour);
  let count = 0;
  for (let resident = 0; resident < state.capacity; resident++) {
    const place = hearsFrom(state, resident, tick);
    if (place === NO_PLACE) continue;
    const metres = Math.abs(placeX[place]! - x) + Math.abs(placeZ[place]! - z);
    if (metres > HEARD_METRES || (count === CUSTOMERS && metres >= far[CUSTOMERS - 1]!)) continue;
    const age = ageOf(state, resident, day);
    const share = age < YOUNGEST ? 0 : age < TEEN_AGE ? CHILDREN_SHARE : age < ADULT_AGE ? TEEN_SHARE : moneyOf(state, resident) > 0 ? GROWN_SHARE : 0;
    if (residentDraws(state.seed, resident, STREAM.iceCream, tick)() >= share) continue;
    let slot = count < CUSTOMERS ? count++ : CUSTOMERS - 1;
    for (; slot > 0 && far[slot - 1]! > metres; slot--) {
      far[slot] = far[slot - 1]!;
      nearest[slot] = nearest[slot - 1]!;
    }
    far[slot] = metres;
    nearest[slot] = resident;
  }
  return count;
}

/** The small children awake at home with `child`, and it, into `family`: how many. */
function findFamily(state: CityState, child: number, tick: number): number {
  const home = intAt(state, child, RESIDENT_INT.home);
  const day = dayOf(tick, state.startHour);
  family[0] = child;
  let count = 1;
  for (let other = 0; other < state.capacity && count < family.length; other++) {
    if (other === child || isNamed(state, other) || !isInAt(state, other, home, tick) || isAsleep(state, other, tick)) continue;
    const age = ageOf(state, other, day);
    if (age < WALK_AGE || age >= ALONE_AGE) continue;
    const isYoungest = age < ageOf(state, family[0]!, day);
    family[count++] = isYoungest ? family[0]! : other;
    if (isYoungest) family[0] = other;
  }
  return count;
}

/** Whether somebody too small to walk would be left at home without a grown-up if `minder` went out. */
function leavesBaby(state: CityState, minder: number, tick: number): boolean {
  const home = intAt(state, minder, RESIDENT_INT.home);
  const day = dayOf(tick, state.startHour);
  let baby = false;
  for (let other = 0; other < state.capacity; other++) {
    if (other === minder || isNamed(state, other) || !isInAt(state, other, home, tick)) continue;
    const age = ageOf(state, other, day);
    if (age >= ADULT_AGE) return false;
    baby ||= age < WALK_AGE;
  }
  return baby;
}

/** The way from walk node `from` to `node` and home, into `way`; false for none. */
function findWay(state: CityState, from: number, node: number, home: number): boolean {
  const { finder, index, fear } = state;
  const there = finder.find(from, node, fear, 1, way.nodes, 0, MAX_PATH_NODES);
  if (there < 2) return false;
  const back = finder.find(node, index.doorNode[home]!, fear, 1, way.nodes, there - 1, MAX_PATH_NODES - there + 1);
  if (back < 2) return false;
  way.turn = there - 1;
  way.count = there + back - 1;
  const { nodeX, nodeZ } = state.map.graph;
  way.metres[0] = 0;
  for (let step = 1; step < way.count; step++) way.metres[step] = way.metres[step - 1]! + hypot2(nodeX[way.nodes[step]!]! - nodeX[way.nodes[step - 1]!]!, nodeZ[way.nodes[step]!]! - nodeZ[way.nodes[step - 1]!]!);
  return true;
}

/** The ticks of the way to the stop, the lights apart. */
function ticksThere(): number {
  return Math.ceil((way.metres[way.turn]! / way.pace) * DECISION_HZ);
}

/** The ticks from step `turn` of a path to its end, the lights apart. */
function ticksBack({ metres, first, count, pace }: Walk, turn: number): number {
  return Math.ceil(((metres[first + count - 1]! - metres[first + turn]!) / pace) * DECISION_HZ);
}

/** `resident`, by her decision `decision`, sets out along `way` at `departs` and is served `least` ticks after she joins the line, but not before `turn`: into `times` and `waits`. */
function timeWay(state: CityState, resident: number, decision: number, departs: number, turn: number, least: number): void {
  times.departs = departs;
  times.joins = departs + ticksThere() + waitsAlong(state, resident, decision, way, 0, way.turn, departs, waits);
  times.served = Math.max(turn, times.joins + least);
  const leaves = times.served + CAR_OUT_TICKS;
  times.arrives = leaves + ticksBack(way, way.turn) + waitsAlong(state, resident, decision, way, way.turn, way.count, leaves, waits);
}

/** `resident`'s leg just planned along `way` has the line in its middle: at `times`, with `waits`. */
function pauseInLine(state: CityState, resident: number): void {
  const base = resident * RESIDENT_INT_STRIDE;
  const { ints } = state;
  keepWaits(state, resident, waits);
  ints[base + RESIDENT_INT.departTick] = times.departs;
  ints[base + RESIDENT_INT.driveFirst] = way.turn;
  ints[base + RESIDENT_INT.driveLast] = way.turn;
  ints[base + RESIDENT_INT.driveLeaveTick] = times.joins;
  ints[base + RESIDENT_INT.driveParkTick] = times.served;
  ints[base + RESIDENT_INT.arriveTick] = times.arrives;
  ints[base + RESIDENT_INT.nextDecisionTick] = ints[base + RESIDENT_INT.arriveTick]! + HOME_TICKS;
  markDirty(state, resident);
}

/** `resident` goes for a cone to the stop at walk node `node`, a small one by the hand of whoever is at home for that, and has it at `turn` at the earliest, `latest` at the latest: when; 0 if she cannot. */
function goOut(state: CityState, resident: number, tick: number, node: number, turn: number, latest: number, bringAlong: BringAlong): number {
  const home = intAt(state, resident, RESIDENT_INT.home);
  const from = hearsFrom(state, resident, tick);
  if (from === NO_PLACE) return 0;
  const age = ageOf(state, resident, dayOf(tick, state.startHour));
  let leads = resident;
  let child: number = NO_PLACE;
  if (age < ALONE_AGE) {
    if (from !== home) return 0;
    findFamily(state, resident, tick);
    child = family[0]!;
    leads = minderAtHome(state, child, tick, 1, (minder) => !leavesBaby(state, minder, tick));
    if (leads === NO_PLACE) leads = olderPupilAtHome(state, child, tick);
    if (leads === NO_PLACE) return 0;
  } else if (age >= ADULT_AGE && (mindsChildren(state, resident, tick) || !hasTimeBeforeShift(state, resident, tick, 1))) return 0;
  if (!findWay(state, state.index.doorNode[from]!, node, home)) return 0;
  const runs = child === NO_PLACE && age < TEEN_AGE ? RUNS : 1;
  const alone = { ...onFoot(), start: doorTick(state, leads, tick), pace: state.floats[leads * RESIDENT_FLOAT_STRIDE + RESIDENT_FLOAT.pace]! * runs };
  const company = { ...(withChild(state, leads, child, tick) ?? alone), child: false, way };
  way.pace = Math.fround(company.pace);
  timeWay(state, leads, intAt(state, leads, RESIDENT_INT.decisionCount), Math.max(company.start, turn - (SERVE_SECONDS + EARLY_SECONDS) * DECISION_HZ - ticksThere()), turn, SERVE_SECONDS * DECISION_HZ);
  const { served } = times;
  if (served > latest || !sendResidentTo(state, leads, tick, home, PURPOSE.iceCream, HOME_TICKS, company)) return 0;
  pauseInLine(state, leads);
  // Nobody has her by the hand, whoever did last.
  state.ints[leads * RESIDENT_INT_STRIDE + RESIDENT_INT.guardian] = NO_PLACE;
  if (child === NO_PLACE) return served;
  const count = findFamily(state, resident, tick);
  if (count === family.length) state.floats[leads * RESIDENT_FLOAT_STRIDE + RESIDENT_FLOAT.lateral] = AMID;
  // The youngest last: she is the one who has the hand.
  for (let at = count - 1; at >= 0; at--) {
    const small = family[at]!;
    bringAlong(state, leads, small, tick, PURPOSE.iceCream, intAt(state, leads, RESIDENT_INT.nextDecisionTick));
    pauseInLine(state, small);
    walkBeside(state, small, leads, at);
  }
  return served;
}

/** Whoever has three small ones along walks here (m, off the middle of the walk), so that there is room on both sides of her. */
const AMID = 0.3;

/** Child `at` of the family walks beside `minder` as the one by the hand does (0), beyond that one, or on her other side. */
function walkBeside(state: CityState, child: number, minder: number, at: number): void {
  if (at === 0) return;
  const hers = state.floats[minder * RESIDENT_FLOAT_STRIDE + RESIDENT_FLOAT.lateral]!;
  const inward = hers > 0 ? -HAND_GAP : HAND_GAP;
  state.floats[child * RESIDENT_FLOAT_STRIDE + RESIDENT_FLOAT.lateral] = clamp(hers + inward * (at === 1 ? 2 : -1), -LATERAL_MAX, LATERAL_MAX);
}

/** The moment the ice cream truck's jingle is first heard from its next stop, children and a few others who are at home or in the park there set out for a cone. By the truck's timetable alone, so it is the same on every machine. */
export function hearJingle(state: CityState, tick: number, bringAlong: BringAlong): void {
  const { transit, litter } = state;
  if (transit === null || transit.iceCream.length === 0 || tick % DECISION_HZ !== 0) return;
  const due = tick / DECISION_HZ + HEARD_SECONDS;
  if (!readIceCream(state, due, clock)) return;
  const { due: dues, leaves, stops } = transit.iceCream[clock.round]!;
  const stop = dues.indexOf(clock.since);
  if (stop < 0 || litter.ints[SERVICE.iceCream]! > due * DECISION_HZ) return;
  const latest = (due + leaves[stop]! - dues[stop]! - LAST_SECONDS) * DECISION_HZ;
  if (!readIceCream(state, latest / DECISION_HZ, clock) || !isDrivenOut(state, tick)) return;
  const { x, z, node } = stops[stop]!;
  const count = gather(state, x, z, tick);
  let turn = (due + FIRST_SECONDS + SERVE_SECONDS) * DECISION_HZ;
  for (let next = 0; next < count && turn <= latest; next++) {
    const served = goOut(state, nearest[next]!, tick, node, turn, latest, bringAlong);
    if (served > 0) turn = served + SERVE_SECONDS * DECISION_HZ;
  }
}

/** The stop by the school where the truck stands at `tick` and sells: when it leaves (tick), 0 for none; its round and stop are in `clock` and `SCHOOL_STOP`. */
function sellsBySchool(state: CityState, tick: number): number {
  const { transit, litter } = state;
  const seconds = tick / DECISION_HZ;
  if (transit === null || transit.iceCream.length === 0 || litter.ints[SERVICE.iceCream]! > tick || !readIceCream(state, seconds, clock)) return 0;
  const { due, leaves } = transit.iceCream[clock.round]!;
  const leavesAt = seconds - clock.since + leaves[SCHOOL_STOP]!;
  if (clock.since < due[SCHOOL_STOP]! || seconds >= leavesAt || !isDrivenOut(state, tick)) return 0;
  return leavesAt * DECISION_HZ;
}

/** When whoever is last in line at walk node `node` has her cone (tick); 0 with nobody there. */
function lastServed(state: CityState, node: number, tick: number): number {
  let last = 0;
  for (let resident = 0; resident < state.capacity; resident++) if (intAt(state, resident, RESIDENT_INT.alive) !== 0 && intAt(state, resident, RESIDENT_INT.arriveTick) > tick && goesForIceCream(state, resident) && lineNode(state, resident) === node) last = Math.max(last, intAt(state, resident, RESIDENT_INT.driveParkTick));
  return last;
}

/** `leads`, out of school at `tick` or there to fetch `child` (`NO_PLACE`: nobody), goes home by the ice cream truck if it stands at the door and there is time for one more: true, her leg is planned, and the child's by her hand. */
export function goHomeByTruck(state: CityState, leads: number, child: number, tick: number, bringAlong: BringAlong): boolean {
  const from = intAt(state, leads, RESIDENT_INT.place);
  if (state.venues.byVenue[VENUE.school]?.[0] !== from || (intAt(state, leads, RESIDENT_INT.flags) & NOT_FREE) !== 0) return false;
  // Whoever came by car takes it home.
  if (intAt(state, leads, RESIDENT_INT.carOwner) !== NO_PLACE) return false;
  const leavesAt = sellsBySchool(state, tick);
  const eats = child === NO_PLACE ? leads : child;
  const share = ageOf(state, eats, dayOf(tick, state.startHour)) < TEEN_AGE ? CHILDREN_SHARE : TEEN_SHARE;
  if (leavesAt === 0 || residentDraws(state.seed, eats, STREAM.iceCream, tick)() >= share) return false;
  const { node } = state.transit!.iceCream[clock.round]!.stops[SCHOOL_STOP]!;
  const home = intAt(state, leads, RESIDENT_INT.home);
  if (home === NO_PLACE || !findWay(state, state.index.doorNode[from]!, node, home)) return false;
  const company = { ...(withChild(state, leads, child, tick) ?? { ...onFoot(), start: doorTick(state, leads, tick), pace: state.floats[leads * RESIDENT_FLOAT_STRIDE + RESIDENT_FLOAT.pace]! }), child: false, way };
  way.pace = Math.fround(company.pace);
  timeWay(state, leads, intAt(state, leads, RESIDENT_INT.decisionCount), company.start, lastServed(state, node, tick) + SERVE_SECONDS * DECISION_HZ, (EARLY_SECONDS + SERVE_SECONDS) * DECISION_HZ);
  if (times.served > leavesAt - LAST_SECONDS * DECISION_HZ || !sendResidentTo(state, leads, tick, home, PURPOSE.iceCream, HOME_TICKS, company)) return false;
  pauseInLine(state, leads);
  if (child === NO_PLACE) return true;
  bringAlong(state, leads, child, tick, PURPOSE.iceCream, intAt(state, leads, RESIDENT_INT.nextDecisionTick));
  pauseInLine(state, child);
  return true;
}

const inLine = { x: 0, z: 0 };

/** The walk node at the next corner from the stop at `node`, the way the truck faces there; `node` itself where the street has none. */
function cornerAhead({ map }: CityState, node: number, dirX: number, dirZ: number): number {
  const { nodeX, nodeZ, edgeStart, edgeTo, edgeLength, edgeCrossing } = map.graph;
  let corner = node;
  let gone = 0;
  for (let from = -1; from !== corner; ) {
    from = corner;
    for (let edge = edgeStart[from]!; edge < edgeStart[from + 1]!; edge++) {
      const to = edgeTo[edge]!;
      const metres = edgeLength[edge]!;
      if (edgeCrossing[edge] === 1 || gone + metres > CHASE_METRES || (nodeX[to]! - nodeX[from]!) * dirX + (nodeZ[to]! - nodeZ[from]!) * dirZ < AHEAD * metres) continue;
      corner = to;
      gone += metres;
      break;
    }
  }
  return corner;
}

/** `resident`, in at home, runs out past walk node `node` after what drives off along (dirX, dirZ), as far as the corner, and walks home again; false, nothing planned, when there is no way. */
export function runToCorner(state: CityState, resident: number, tick: number, node: number, dirX: number, dirZ: number, purpose: number): boolean {
  const home = intAt(state, resident, RESIDENT_INT.home);
  if (!findWay(state, state.index.doorNode[home]!, cornerAhead(state, node, dirX, dirZ), home)) return false;
  return sendResidentTo(state, resident, tick, home, purpose, HOME_TICKS, { ...onFoot(), start: doorTick(state, resident, tick), pace: state.floats[resident * RESIDENT_FLOAT_STRIDE + RESIDENT_FLOAT.pace]! * RUNS, way });
}

/** `resident`, in line at `node` as somebody drives the truck off at `tick`, runs after it; false for whoever does not: a grown-up, a small child, and whoever has one by the hand. */
function runAfter(state: CityState, resident: number, node: number, tick: number): boolean {
  const base = resident * RESIDENT_INT_STRIDE;
  const { ints, floats } = state;
  const age = ageOf(state, resident, dayOf(tick, state.startHour));
  if (age < ALONE_AGE || age >= ADULT_AGE || ints[base + RESIDENT_INT.charge] !== NO_PLACE) return false;
  const stop = state.transit!.iceCream.flatMap(({ stops }) => stops).find((one) => one.node === node);
  const corner = stop === undefined ? node : cornerAhead(state, node, stop.dirX, stop.dirZ);
  if (corner === node || !findWay(state, node, corner, ints[base + RESIDENT_INT.place]!)) return false;
  const speed = floats[resident * RESIDENT_FLOAT_STRIDE + RESIDENT_FLOAT.pace]! * RUNS;
  floats[resident * RESIDENT_FLOAT_STRIDE + RESIDENT_FLOAT.speed] = speed;
  state.pathNodes.set(way.nodes.subarray(0, way.count), resident * MAX_PATH_NODES);
  ints[base + RESIDENT_INT.pathCount] = way.count;
  measurePath(state, resident);
  ints[base + RESIDENT_INT.flags] |= FLAG.fromOutside;
  way.pace = Math.fround(speed);
  timeWay(state, resident, ints[base + RESIDENT_INT.decisionCount]! - 1, tick, 0, LOOKS_AFTER_SECONDS * DECISION_HZ);
  pauseInLine(state, resident);
  return true;
}

/** `resident` meant to go to the truck from her own door after decision `tick`, and does not; false: she is on her way, or sets out from somewhere else. */
function staysHome(state: CityState, resident: number, tick: number): boolean {
  const { ints, pathNodes } = state;
  const base = resident * RESIDENT_INT_STRIDE;
  const first = resident * MAX_PATH_NODES;
  if (ints[base + RESIDENT_INT.departTick]! <= tick || pathNodes[first] !== pathNodes[first + ints[base + RESIDENT_INT.pathCount]! - 1]) return false;
  ints[base + RESIDENT_INT.departTick] = tick;
  ints[base + RESIDENT_INT.arriveTick] = tick;
  ints[base + RESIDENT_INT.driveParkTick] = ints[base + RESIDENT_INT.driveLeaveTick]!;
  ints[base + RESIDENT_INT.nextDecisionTick] = tick + HOME_TICKS;
  return true;
}

/** `resident`, on her way to the line, goes as far as the stop and home from there. */
function turnRound(state: CityState, resident: number): void {
  const base = resident * RESIDENT_INT_STRIDE;
  const { ints } = state;
  const turn = ints[base + RESIDENT_INT.driveLast]!;
  const leaves = ints[base + RESIDENT_INT.driveLeaveTick]! + CAR_OUT_TICKS;
  const walk = { nodes: state.pathNodes, metres: state.pathDistance, first: resident * MAX_PATH_NODES, count: ints[base + RESIDENT_INT.pathCount]!, pace: state.floats[resident * RESIDENT_FLOAT_STRIDE + RESIDENT_FLOAT.speed]! };
  ints[base + RESIDENT_INT.driveParkTick] = ints[base + RESIDENT_INT.driveLeaveTick]!;
  ints[base + RESIDENT_INT.arriveTick] = leaves + ticksBack(walk, turn) + replanWaitsFrom(state, resident, turn, leaves);
  ints[base + RESIDENT_INT.nextDecisionTick] = ints[base + RESIDENT_INT.arriveTick]! + HOME_TICKS;
}

/** Whoever is out for an ice cream at `tick` and has not got it goes home: no truck comes, or it is off. `isDrivenOff`: somebody took it from under their noses. */
export function breakUpLine(state: CityState, tick: number, isDrivenOff = false): void {
  const { ints } = state;
  for (let resident = 0; resident < state.capacity; resident++) {
    const base = resident * RESIDENT_INT_STRIDE;
    if (ints[base + RESIDENT_INT.alive] === 0 || !goesForIceCream(state, resident) || ints[base + RESIDENT_INT.driveParkTick]! <= tick) continue;
    const isSeen = drawnAt(state, resident, (tick - 1 / 2) / DECISION_HZ, inLine);
    const isInLine = ints[base + RESIDENT_INT.driveLeaveTick]! <= tick;
    const node = lineNode(state, resident);
    if (isInLine && !(isDrivenOff && runAfter(state, resident, node, tick)) && walkOnFrom(state, resident, node, tick)) arriveLater(state, resident, replanWaits(state, resident, tick));
    // Not there yet: she stays at home if she has not left it, else she goes as far as the corner and turns round.
    if (!isInLine && !staysHome(state, resident, tick)) turnRound(state, resident);
    if (isInLine && isSeen) comeFrom(state, resident, inLine.x, inLine.z, tick);
    if (ints[base + RESIDENT_INT.handTick] !== NEVER_TICK) ints[base + RESIDENT_INT.handTick] = NEVER_TICK;
    markDirty(state, resident);
  }
}

/** Weather the host picks sends the truck home, and with it whoever is out for it: it stands at no stop now and is at none by the time its jingle would have to be heard. */
export function leaveUnserved(state: CityState, tick: number): void {
  if (tick % TICKS_PER_GAME_MINUTE !== 0 || state.transit === null || state.transit.iceCream.length === 0) return;
  const seconds = tick / DECISION_HZ;
  if (!readIceCream(state, seconds, clock) && !readIceCream(state, seconds + HEARD_SECONDS, clock)) breakUpLine(state, tick);
}
