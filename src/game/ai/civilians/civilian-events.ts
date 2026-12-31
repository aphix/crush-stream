import { PLACE_KIND } from "../../world/openworld/walk-graph.ts";
import { playerOwner } from "./dog-table.ts";
import { WEATHER_CHOICES } from "../../world/openworld/weather.ts";
import { PLACE_NAMES } from "./civilian-cast.ts";
import { dayOf, tickAt } from "./civilian-clock.ts";
import {
  CENTIMETRES_PER_METRE,
  CLOSED_DAYS,
  EVENT_KIND,
  EVENT_LEAD_TICKS,
  EVENT_TRIPLE,
  EVENT_WORD,
  FLAG,
  HOSPITAL_NEEDS,
  HOSPITAL_TICKS,
  IDEA_TICKS,
  KNOCK_FEAR,
  ATTENTION_CRASH,
  LOOK_ON_CRASH_MINUTES,
  MECHANIC_LOOK_MINUTES,
  MECHANIC_REACH,
  NEED,
  NEED_COUNT,
  NEVER_TICK,
  NO_BEARING,
  NO_PLACE,
  OFF_STREET_TICKS,
  PURPOSE,
  RESIDENT_FLOAT,
  RESIDENT_FLOAT_STRIDE,
  RESIDENT_INT,
  RESIDENT_INT_STRIDE,
  SPECIES,
  TICKS_PER_GAME_DAY,
  TICKS_PER_GAME_HOUR,
  TICKS_PER_GAME_MINUTE,
  WRECK_FEAR,
  actorOfAsk,
  PLAYER_ACTORS,
} from "./civilian-constants.ts";
import { hypot2 } from "../../kernel/physics-core.js";
import { legPose, placeNow } from "./civilian-leg.ts";
import { addStress, bandage, bruise, noteEvent, noteSleep, settleBody } from "./civilian-body.ts";
import { EVENT_CODE, EVENT_STRESS } from "./civilian-names.ts";
import { roleOf } from "./civilian-roles.ts";
import { stepPower } from "./power-table.ts";
import { ageOf, CityState, isDownAt, logHistory, markDirty, residentName, setClosedUntil, setMoodEvent, type PendingEvent } from "./civilian-state.ts";
import { nearestPlaceTo } from "./civilian-map-index.ts";
import { applyAsked, applyBust, clearSuspect, applyCrime, applyJaywalk, applyKnockWitness, applyPush, raiseFear, reactToCrime, releaseFightPartner, seeFall, startFight } from "./society-reactions.ts";
import { WALKER_BEARING_STEPS } from "./civilian-crowd-constants.ts";
import { endFight, sendResidentTo } from "./civilian-plan.ts";
import { applyBrokeOut, applyCarStolen, applyGetaway, applyGotAway, applyRan, applyResisted } from "./society-chase.ts";
import { applyTowIn, applyTowOut } from "./society-tow.ts";
import { applyScared, applySentHome, catchOn } from "./society-antics.ts";
import { applyHelped } from "./society-helped.ts";
import { dogOfSubject, eatFromPlayer, knockDog } from "./society-dogs.ts";
import { letGoOfChild } from "./society-children.ts";
import { slipLeash } from "./society-dog-walks.ts";
import { clearCues } from "./society-cues.ts";
import { isIdeaSubject } from "./society-ideas.ts";
import { alarmAt, alarmAtKnock, callAmbulanceFor } from "./society-alarm.ts";
import { LITTER, LITTER_COUNT, SERVICE, SERVICE_COUNT } from "./litter-table.ts";
import { dropLitter, litterNear, takeLitter } from "./society-litter.ts";
import { breakUpLine } from "./society-ice-cream.ts";
import { applyServiceOut, isDrivenOff, leaveCar } from "./society-outage.ts";
import { applyRepoed, applyRepoFined, applyRepoLost } from "./society-repo.ts";
import { isOutOfCar, OUT_HOW } from "./out-of-car.ts";
import { applyOutOfCar } from "./society-out-of-car.ts";
import { applyFall } from "./society-falls.ts";
import { hearNews, isNewsSubject, packedNews } from "./society-rumors.ts";
import { releaseSeat } from "./society-seats.ts";

function intAt(state: CityState, resident: number, field: number): number {
  return state.ints[resident * RESIDENT_INT_STRIDE + field]!;
}

/** An event's subject is a u16 on the wire: a spot's axis goes in centimetres from the map's middle, and a piece's kind and height (cm) share one. */
const WORD = EVENT_WORD;
const LITTER_KINDS = 32;
/** The host's piece and a peer's lie within this far (m) of each other. */
const PICKED_WITHIN = 0.3;

/** The subject of a `spotX` or `spotZ` event for `metres`. */
export function spotSubject(metres: number): number {
  return Math.max(0, Math.min(WORD - 1, Math.round(metres * CENTIMETRES_PER_METRE) + WORD / 2));
}

/** The subject of a `litterDown` event: a piece of `kind` (`LITTER`) lying `height` m over the ground. */
export function litterSubject(kind: number, height: number): number {
  return kind + LITTER_KINDS * Math.max(0, Math.min(WORD / LITTER_KINDS - 1, Math.round(height * CENTIMETRES_PER_METRE)));
}

/** An `outOfCar` event's subject is the resident and, over this, how she came out (`OUT_HOW`). */
const OUT_HOW_UNIT = 8192;
/** The triples after it: where it was, and the walk node she makes for. */
const OUT_PARTS = 3;

/** The subject of an `outOfCar` event: `resident` came out `how` (`OUT_HOW`). */
export function outSubject(resident: number, how: number): number {
  return resident + OUT_HOW_UNIT * how;
}

/** The metres a `spotX` or `spotZ` event's `subject` stands for. */
export function metresOf(subject: number): number {
  return (subject - WORD / 2) / CENTIMETRES_PER_METRE;
}

/** The spot (m) `queueEvents` packed over a subject. */
function spotXOf(subject: number): number {
  return metresOf(Math.floor(subject / WORD) % WORD);
}
function spotZOf(subject: number): number {
  return metresOf(Math.floor(subject / (WORD * WORD)));
}

/** The `outOfCar` event at `at`, whose row changes at tick `reactionTick`: from now on she stands beside the car (`OutOfCars`). The resident, -1 for one that does not hold together. */
function noteOutOfCar(state: CityState, events: ArrayLike<number>, at: number, reactionTick: number): number {
  const seconds = events[at + 2]!;
  const resident = events[at + 1]! % OUT_HOW_UNIT;
  const x = partyAt(events, at + EVENT_TRIPLE, EVENT_KIND.spotX, seconds);
  const z = partyAt(events, at + 2 * EVENT_TRIPLE, EVENT_KIND.spotZ, seconds);
  const node = partyAt(events, at + 3 * EVENT_TRIPLE, EVENT_KIND.outWay, seconds);
  const how = Math.floor(events[at + 1]! / OUT_HOW_UNIT);
  if (x < 0 || z < 0 || node < 0 || node >= state.index.nodeCount || how > OUT_HOW.work || !isResident(state, resident)) return -1;
  const { outOfCars } = state;
  outOfCars.second[resident] = seconds;
  outOfCars.untilTick[resident] = reactionTick;
  outOfCars.x[resident] = metresOf(x);
  outOfCars.z[resident] = metresOf(z);
  outOfCars.node[resident] = node;
  outOfCars.how[resident] = how;
  outOfCars.newest = resident;
  outOfCars.heard++;
  return resident;
}

/** Whose knock the subject `subject` of a `knock` or `ambulance` event is: a resident, or a dog of the table, numbered after them (a dog's knock has where it lay over it). */
export function knockedOf(subject: number): number {
  return subject % WORD;
}

function isResident(state: CityState, subject: number): boolean {
  return Number.isInteger(subject) && subject >= 0 && subject < state.capacity;
}

/** The subject of the event at `at` when it is a `kind` of second `seconds`, else -1. */
function partyAt(events: ArrayLike<number>, at: number, kind: number, seconds: number): number {
  const named = events[at + 1]!;
  return at + EVENT_TRIPLE <= events.length && events[at] === kind && events[at + 2] === seconds && Number.isInteger(named) && named >= 0 && named < WORD ? named : -1;
}

function nextHourTick(tick: number): number {
  return Math.ceil(tick / TICKS_PER_GAME_HOUR) * TICKS_PER_GAME_HOUR;
}

/** An event as it waits in the queue: when the society hears of it follows from its kind and its reaction tick. `reactionDone`: that tick has been stepped. */
export function pendingEvent(event: Omit<PendingEvent, "societyTick" | "reactionDone">, reactionDone: boolean): PendingEvent {
  // An idea is kept until the decision it is for (`ideaOf`); it has no society side.
  const societyTick = event.kind === EVENT_KIND.idea ? event.reactionTick + IDEA_TICKS : nextHourTick(event.reactionTick);
  return { ...event, societyTick, reactionDone };
}

/**
 * Takes the host's events (kind, subject, crowd seconds; see `EVENT_KIND`), posted ahead of tick `postTick`, into the queue. Whoever an event names and whoever is drawn into it change `EVENT_LEAD_TICKS` after it, on every
 * peer the same tick however soon it heard, and the society at the first hour tick after that: none before the post, so no peer rewinds. A civilian is off the street from the tick of
 * a knock or bust, at once (never let back early: the worker and an inline step must hide the same). Subjects out of range are dropped.
 */
export function queueEvents(state: CityState, postTick: number, events: ArrayLike<number>): void {
  for (let at = 0; at + EVENT_TRIPLE <= events.length; at += EVENT_TRIPLE) {
    const kind = events[at]!;
    const seconds = events[at + 2]!;
    let subject = events[at + 1]!;
    let bearing = NO_BEARING;
    let byCar = false;
    if (kind === EVENT_KIND.push || kind === EVENT_KIND.fight) {
      const next = at + EVENT_TRIPLE;
      const party = next + EVENT_TRIPLE <= events.length && events[next + 2] === seconds ? events[next]! : -1;
      const named = events[next + 1]!;
      if ((party === EVENT_KIND.walker || party === EVENT_KIND.car) && Number.isInteger(named) && named >= 0 && named < WALKER_BEARING_STEPS) bearing = named;
      byCar = party === EVENT_KIND.car;
      if (party === EVENT_KIND.alongside || party === EVENT_KIND.walker || party === EVENT_KIND.car) at += EVENT_TRIPLE;
      if (!isResident(state, subject)) continue;
      if (party === EVENT_KIND.alongside && isResident(state, named)) subject += state.capacity * (named + 1);
    }
    // Its row does not say where a dog is, nor hers where somebody under arrest is: the event does.
    if (kind === EVENT_KIND.litterDown || kind === EVENT_KIND.litterUp || kind === EVENT_KIND.fell || kind === EVENT_KIND.cuffed || (kind === EVENT_KIND.knock && subject >= state.capacity)) {
      const x = partyAt(events, at + EVENT_TRIPLE, EVENT_KIND.spotX, seconds);
      const z = partyAt(events, at + 2 * EVENT_TRIPLE, EVENT_KIND.spotZ, seconds);
      if (x < 0 || z < 0 || !(subject >= 0 && subject < WORD)) continue;
      at += 2 * EVENT_TRIPLE;
      if (kind === EVENT_KIND.fell && events[at + EVENT_TRIPLE] === EVENT_KIND.walker && events[at + EVENT_TRIPLE + 2] === seconds) {
        bearing = 0;
        at += EVENT_TRIPLE;
      }
      subject += WORD * (x + WORD * z);
    }
    if (kind === EVENT_KIND.news) {
      const who = partyAt(events, at + EVENT_TRIPLE, EVENT_KIND.newsWho, seconds);
      const where = partyAt(events, at + 2 * EVENT_TRIPLE, EVENT_KIND.newsAt, seconds);
      if (who < 0 || where < 0) continue;
      at += 2 * EVENT_TRIPLE;
      subject = packedNews(subject, who, where);
    }
    const happened = tickAt(seconds);
    const reactionTick = Math.max(happened + EVENT_LEAD_TICKS, postTick);
    if (kind === EVENT_KIND.outOfCar) {
      subject = noteOutOfCar(state, events, at, reactionTick);
      if (subject < 0) continue;
      at += OUT_PARTS * EVENT_TRIPLE;
      // One who drove off in a getaway is off the street until she is out of that car.
      if (state.hiddenFromTick[subject]! <= happened) state.hiddenUntilTick[subject] = Math.min(state.hiddenUntilTick[subject]!, happened);
    }
    if (kind === EVENT_KIND.towIn) {
      // One who came out of the truck on the way is on the street already, with a row of her own.
      if (!(state.hiddenUntilTick[subject]! > reactionTick)) continue;
      state.hiddenUntilTick[subject] = reactionTick;
    }
    if (!subjectInRange(state, kind, subject)) continue;
    state.events.push(pendingEvent({ kind, subject, seconds, bearing, byCar, reactionTick }, false));
    const hiddenTicks = OFF_STREET_TICKS[kind] ?? 0;
    if (hiddenTicks === 0) continue;
    const hidden = knockedOf(subject);
    state.hiddenFromTick[hidden] = happened;
    state.hiddenUntilTick[hidden] = happened + hiddenTicks;
  }
}

/** The kinds whose subject is a resident, or, of a knock or an ambulance called, a dog of the table too. */
const NAMES_A_RESIDENT: ReadonlySet<number> = new Set([EVENT_KIND.crime, EVENT_KIND.bust, EVENT_KIND.jaywalk, EVENT_KIND.asked, EVENT_KIND.sentHome, EVENT_KIND.scared, EVENT_KIND.antics, EVENT_KIND.outOfCar, EVENT_KIND.ran, EVENT_KIND.gotAway, EVENT_KIND.resisted, EVENT_KIND.brokeOut, EVENT_KIND.getaway, EVENT_KIND.carStolen, EVENT_KIND.towOut, EVENT_KIND.towIn, EVENT_KIND.sweepOut, EVENT_KIND.iceOut, EVENT_KIND.partyCalled, EVENT_KIND.repoOut, EVENT_KIND.repoed, EVENT_KIND.repoLost, EVENT_KIND.repoFined]);

/** The subject of one of `NAMES_A_RESIDENT` is a resident, a wreck's a place with a door, a danger's a walk-graph node, an idea's what `ideaSubject` packs, a push's or fight's a packed pair of residents (victim + capacity * (other + 1), other -1: a player); another kind (a lone `alongside`, `walker` or `car` too) is dropped. */
export function subjectInRange(state: CityState, kind: number, subject: number): boolean {
  if (!Number.isInteger(subject) || subject < 0) return false;
  if (kind === EVENT_KIND.wreck) return subject < state.index.placeCount && state.index.doorNode[subject]! >= 0;
  if (kind === EVENT_KIND.danger) return subject < state.index.nodeCount;
  if (kind === EVENT_KIND.litterDown || kind === EVENT_KIND.litterUp) return subject % LITTER_KINDS < LITTER_COUNT && subject % LITTER_KINDS !== LITTER.mess;
  if (kind === EVENT_KIND.fell || kind === EVENT_KIND.cuffed) return subject % WORD < state.capacity;
  if (kind === EVENT_KIND.serviceOut) return subject < 2 * SERVICE_COUNT * state.index.nodeCount;
  if (kind === EVENT_KIND.weather) return subject < WEATHER_CHOICES.length;
  if (kind === EVENT_KIND.poleDown || kind === EVENT_KIND.poleUp) return subject < state.power.blocks;
  // Whether there is a dog in that slot is asked when it eats (`eatFromPlayer`), at the same tick on every machine.
  if (kind === EVENT_KIND.handFed) return dogOfSubject(subject) < state.dogs.capacity;
  if (kind === EVENT_KIND.push || kind === EVENT_KIND.fight) return subject < state.capacity * (state.capacity + 1);
  if (kind === EVENT_KIND.idea) return isIdeaSubject(state, subject);
  if (kind === EVENT_KIND.news) return isNewsSubject(state, subject);
  if (kind === EVENT_KIND.askedPlayer) return actorOfAsk(subject) < PLAYER_ACTORS;
  if (kind === EVENT_KIND.knock || kind === EVENT_KIND.ambulance || kind === EVENT_KIND.helped) return knockedOf(subject) < state.capacity + state.dogs.capacity;
  return NAMES_A_RESIDENT.has(kind) && subject < state.capacity;
}

/** The knocked civilian is out of the neighbourhood's streets and in hospital until `HOSPITAL_TICKS` after the knock, then home: their row says so, whatever they were doing. For one the police held it is the end of the hold (`noteReturn`), and her cell is free at once (`isHeld`). */
function knockResident(state: CityState, resident: number, seconds: number, tick: number): void {
  const base = resident * RESIDENT_INT_STRIDE;
  const { ints } = state;
  if (ints[base + RESIDENT_INT.alive] === 0 || (ints[base + RESIDENT_INT.flags]! & FLAG.hurt) !== 0) return;
  const struck = tickAt(seconds);
  settleBody(state, resident, struck);
  if (ints[base + RESIDENT_INT.fightTick] !== NEVER_TICK) bruise(state, resident, struck);
  bandage(state, resident, struck + HOSPITAL_TICKS);
  addStress(state, resident, EVENT_STRESS[EVENT_CODE.knocked]!, struck);
  endFight(state, resident);
  clearCues(state, resident);
  // Hand in hand no more, whichever of the two is down.
  const grownUp = ints[base + RESIDENT_INT.guardian]!;
  if (grownUp !== NO_PLACE && intAt(state, grownUp, RESIDENT_INT.charge) === resident) letGoOfChild(state, grownUp);
  letGoOfChild(state, resident);
  slipLeash(state, resident, seconds);
  const byCar = isOutOfCar(state, resident, seconds);
  const onLeg = legPose(state, resident, seconds, state.pose);
  leaveCar(state, resident, struck);
  const at = placeNow(state, resident, struck);
  const spotX = byCar ? state.outOfCars.x[resident]! : onLeg ? state.pose.x : state.index.placeX[at]!;
  const spotZ = byCar ? state.outOfCars.z[resident]! : onLeg ? state.pose.z : state.index.placeZ[at]!;
  const home = ints[base + RESIDENT_INT.home]!;
  // While her row still names the place it is at: a spot is held from the moment she sets out for it.
  releaseSeat(state, resident);
  ints[base + RESIDENT_INT.knockX] = Math.round(spotX * CENTIMETRES_PER_METRE);
  ints[base + RESIDENT_INT.knockZ] = Math.round(spotZ * CENTIMETRES_PER_METRE);
  ints[base + RESIDENT_INT.knockTick] = struck;
  ints[base + RESIDENT_INT.flags] |= FLAG.hurt;
  ints[base + RESIDENT_INT.fromPlace] = home;
  ints[base + RESIDENT_INT.place] = home;
  ints[base + RESIDENT_INT.departTick] = struck;
  ints[base + RESIDENT_INT.arriveTick] = struck;
  ints[base + RESIDENT_INT.pathCount] = 0;
  ints[base + RESIDENT_INT.legPurpose] = NEED.rest;
  ints[base + RESIDENT_INT.nextDecisionTick] = Math.max(struck + HOSPITAL_TICKS, tick + 1);
  for (let need = 0; need < NEED_COUNT; need++) state.floats[resident * RESIDENT_FLOAT_STRIDE + RESIDENT_FLOAT.needs + need] = HOSPITAL_NEEDS[need]!;
  noteSleep(state, resident, ageOf(state, resident, dayOf(tick, state.startHour)));
  logHistory(state, resident, EVENT_CODE.knocked, nearestPlaceTo(state.index, spotX, spotZ, NO_PLACE), struck);
  setMoodEvent(state, resident, EVENT_CODE.knocked, struck);
  markDirty(state, resident);
}

/** A player's litter event (`subject` as `queueEvents` packs it): the piece lies there from now on, or the one there is gone. */
function applyLitter(state: CityState, kind: number, subject: number, tick: number): void {
  const what = subject % WORD;
  const x = spotXOf(subject);
  const z = spotZOf(subject);
  if (kind === EVENT_KIND.litterDown) {
    dropLitter(state, what % LITTER_KINDS, x, z, tick, Math.floor(what / LITTER_KINDS) / CENTIMETRES_PER_METRE);
    return;
  }
  const slot = litterNear(state, x, z, PICKED_WITHIN);
  if (slot >= 0) takeLitter(state, slot);
}

/** A crash near the garage gets the mechanic out to look: from the garage, to the wreck (or the next door over when the garage itself was hit). */
function sendMechanicOut(state: CityState, wreckPlace: number, tick: number): void {
  const garage = state.index.placeByName.get(PLACE_NAMES.garage);
  if (garage === undefined) return;
  const { placeX, placeZ } = state.index;
  if (hypot2(placeX[wreckPlace]! - placeX[garage]!, placeZ[wreckPlace]! - placeZ[garage]!) > MECHANIC_REACH) return;
  for (let resident = 0; resident < state.capacity; resident++) {
    if (state.stories[roleOf(state, resident)]?.member.trait !== "mechanic") continue;
    const base = resident * RESIDENT_INT_STRIDE;
    const dwellingAtGarage = state.ints[base + RESIDENT_INT.alive] === 1 && state.ints[base + RESIDENT_INT.place] === garage && tick >= state.ints[base + RESIDENT_INT.arriveTick]! && tick < state.ints[base + RESIDENT_INT.nextDecisionTick]!;
    if (!dwellingAtGarage || (state.ints[base + RESIDENT_INT.flags]! & FLAG.hurt) !== 0) continue;
    const destination = wreckPlace !== garage ? wreckPlace : nearestPlaceTo(state.index, placeX[garage]!, placeZ[garage]!, garage);
    sendResidentTo(state, resident, tick, destination, PURPOSE.mechanicOut, MECHANIC_LOOK_MINUTES * TICKS_PER_GAME_MINUTE);
  }
}

/** The event's own side: whoever it names (run down, arrested, the criminal, the mechanic near a wreck). */
function changeNamed(state: CityState, event: PendingEvent, tick: number): void {
  const { kind, subject, seconds } = event;
  if (kind === EVENT_KIND.knock && subject >= state.capacity) knockDog(state, knockedOf(subject) - state.capacity, spotXOf(subject), spotZOf(subject), tickAt(seconds));
  else if (kind === EVENT_KIND.knock) {
    releaseFightPartner(state, subject);
    knockResident(state, subject, seconds, tick);
  } else if (kind === EVENT_KIND.wreck) sendMechanicOut(state, subject, tick);
  else if (kind === EVENT_KIND.crime) applyCrime(state, subject, seconds, tick);
  else if (kind === EVENT_KIND.bust) {
    slipLeash(state, subject, seconds);
    applyBust(state, subject, seconds);
    releaseFightPartner(state, subject);
  } else if (kind === EVENT_KIND.jaywalk) applyJaywalk(state, subject, seconds, tick);
  else if (kind === EVENT_KIND.asked) applyAsked(state, subject, seconds, tick);
  else if (kind === EVENT_KIND.askedPlayer) clearSuspect(state, playerOwner(actorOfAsk(subject)));
  else if (kind === EVENT_KIND.serviceOut) {
    applyServiceOut(state, subject, seconds, tick);
    if (subject % SERVICE_COUNT === SERVICE.iceCream) breakUpLine(state, tick, isDrivenOff(state, subject));
  } else if (kind === EVENT_KIND.litterDown || kind === EVENT_KIND.litterUp) applyLitter(state, kind, subject, tick);
  else if (kind === EVENT_KIND.fell) applyFall(state, subject % WORD, metresOf(Math.floor(subject / WORD) % WORD), metresOf(Math.floor(subject / (WORD * WORD))), seconds, tick);
  else if (kind === EVENT_KIND.cuffed) slipLeash(state, subject % WORD, seconds, { x: spotXOf(subject), z: spotZOf(subject) });
  else if (kind === EVENT_KIND.sentHome) applySentHome(state, subject, tick);
  else if (kind === EVENT_KIND.scared) applyScared(state, subject, tick);
  else if (kind === EVENT_KIND.outOfCar) applyOutOfCar(state, subject, tick);
  else if (kind === EVENT_KIND.ran) {
    applyRan(state, subject, seconds);
    releaseFightPartner(state, subject);
  } else if (kind === EVENT_KIND.gotAway) applyGotAway(state, subject, seconds);
  else if (kind === EVENT_KIND.resisted) applyResisted(state, subject, seconds);
  else if (kind === EVENT_KIND.brokeOut) applyBrokeOut(state, subject, seconds);
  else if (kind === EVENT_KIND.getaway) applyGetaway(state, subject, seconds);
  else if (kind === EVENT_KIND.carStolen) applyCarStolen(state, subject, seconds);
  else if (kind === EVENT_KIND.towOut || kind === EVENT_KIND.sweepOut || kind === EVENT_KIND.iceOut || kind === EVENT_KIND.repoOut) applyTowOut(state, kind, subject, seconds, tick);
  else if (kind === EVENT_KIND.repoed) applyRepoed(state, subject, seconds, tick);
  else if (kind === EVENT_KIND.repoLost) applyRepoLost(state, subject);
  else if (kind === EVENT_KIND.repoFined) applyRepoFined(state, subject, tick);
  else if (kind === EVENT_KIND.towIn) applyTowIn(state, subject, tick);
  else if (kind === EVENT_KIND.handFed) eatFromPlayer(state, subject, tick);
  else if (kind === EVENT_KIND.helped && subject < state.capacity) applyHelped(state, subject, tick);
  else if (kind === EVENT_KIND.news) hearNews(state, subject, tick);
  else if (kind === EVENT_KIND.partyCalled) state.parties.call(tickAt(seconds));
}

/** Whether a player phoned for the ambulance of `call`: nobody else needs to. */
function isPlayersCall(state: CityState, call: PendingEvent): boolean {
  for (let at = 0; at < state.events.length; at++) {
    const { kind, subject, seconds } = state.events[at]!;
    if (kind === EVENT_KIND.helped && subject === call.subject && seconds === call.seconds) return true;
  }
  return false;
}

/** The others' side of the event: who saw it, phones or takes it up. */
function drawOthersIn(state: CityState, event: PendingEvent, tick: number): void {
  const { kind, subject, seconds } = event;
  const { nodeX, nodeZ } = state.map.graph;
  if (kind === EVENT_KIND.knock) {
    applyKnockWitness(state, knockedOf(subject), seconds, tick);
    alarmAtKnock(state, knockedOf(subject), tick);
  } else if (kind === EVENT_KIND.ambulance && !isPlayersCall(state, event)) callAmbulanceFor(state, subject, tick);
  else if (kind === EVENT_KIND.wreck || kind === EVENT_KIND.danger) {
    const node = kind === EVENT_KIND.wreck ? state.index.doorNode[subject]! : subject;
    alarmAt(state, nodeX[node]!, nodeZ[node]!, tick, NO_PLACE, LOOK_ON_CRASH_MINUTES, ATTENTION_CRASH);
  } else if (kind === EVENT_KIND.fell && event.bearing !== NO_BEARING) seeFall(state, subject % WORD, spotXOf(subject), spotZOf(subject), tick);
  else if (kind === EVENT_KIND.crime) reactToCrime(state, subject, tick);
  else if (kind === EVENT_KIND.antics) catchOn(state, subject, tick);
  else if (kind === EVENT_KIND.outOfCar && state.outOfCars.how[subject] === OUT_HOW.pulled) alarmAt(state, state.outOfCars.x[subject]!, state.outOfCars.z[subject]!, tick, subject, LOOK_ON_CRASH_MINUTES, ATTENTION_CRASH);
  else if (kind === EVENT_KIND.push) applyPush(state, subject, seconds, tick, event.bearing, event.byCar);
  else if (kind === EVENT_KIND.fight) startFight(state, subject % state.capacity, Math.floor(subject / state.capacity) - 1, seconds, tick, event.bearing, event.byCar);
}

/** Events whose reaction tick has come, in the order the host logged them: first all of those they name, then the others drawn into them, so nobody whom one has lying in the street is a witness to another or phones about it. */
export function applyReactionEvents(state: CityState, tick: number): void {
  const { events } = state;
  for (let at = 0; at < events.length; at++) if (!events[at]!.reactionDone && events[at]!.reactionTick <= tick) changeNamed(state, events[at]!, tick);
  for (let at = 0; at < events.length; at++) {
    const event = events[at]!;
    if (event.reactionDone || event.reactionTick > tick) continue;
    event.reactionDone = true;
    drawOthersIn(state, event, tick);
  }
}

function forEachHousemate(state: CityState, home: number, except: number, act: (resident: number) => void): void {
  for (let resident = 0; resident < state.capacity; resident++) {
    if (resident === except || intAt(state, resident, RESIDENT_INT.alive) === 0 || intAt(state, resident, RESIDENT_INT.species) !== SPECIES.person) continue;
    if (intAt(state, resident, RESIDENT_INT.home) === home) act(resident);
  }
}

/** A wrecked place shuts for `CLOSED_DAYS`: its staff are laid off, and everyone in it (or on the way to it, who decides on arriving) decides again at once, so no stay planned before the wreck goes on inside a shut place. */
function closePlace(state: CityState, place: number, tick: number): void {
  setClosedUntil(state, place, tick + CLOSED_DAYS * TICKS_PER_GAME_DAY);
  for (let resident = 0; resident < state.capacity; resident++) {
    if (intAt(state, resident, RESIDENT_INT.alive) === 0) continue;
    const base = resident * RESIDENT_INT_STRIDE;
    const flags = state.ints[base + RESIDENT_INT.flags]!;
    if (state.ints[base + RESIDENT_INT.place] === place && (flags & FLAG.custody) === 0) {
      const decideAt = Math.max(state.ints[base + RESIDENT_INT.arriveTick]!, tick);
      if (state.ints[base + RESIDENT_INT.nextDecisionTick]! > decideAt) {
        state.ints[base + RESIDENT_INT.nextDecisionTick] = decideAt;
        markDirty(state, resident);
      }
    }
    if (state.ints[base + RESIDENT_INT.work] !== place) continue;
    state.ints[base + RESIDENT_INT.flags] |= FLAG.laidOff;
    noteEvent(state, resident, EVENT_CODE.workplaceClosed, place, tick);
  }
}

function applyWreck(state: CityState, place: number, tick: number): void {
  const { nodeX, nodeZ } = state.map.graph;
  const door = state.index.doorNode[place]!;
  raiseFear(state, nodeX[door]!, nodeZ[door]!, WRECK_FEAR);
  if (state.index.kindOf[place] === PLACE_KIND.home) forEachHousemate(state, place, NO_PLACE, (resident) => noteEvent(state, resident, EVENT_CODE.stoopWrecked, place, tick));
  else closePlace(state, place, tick);
}

const down = { x: 0, z: 0 };

function applyKnock(state: CityState, resident: number, tick: number): void {
  if (!isDownAt(state, resident, down)) return;
  raiseFear(state, down.x, down.z, KNOCK_FEAR);
  // A dog's owner has heard already (`knockDog`).
  if (resident >= state.capacity) return;
  const name = residentName(state, resident);
  forEachHousemate(state, intAt(state, resident, RESIDENT_INT.home), resident, (housemate) => noteEvent(state, housemate, EVENT_CODE.familyKnocked, name, tick));
}

/** At an hour tick: the society's side of every event whose hour has come (fear of the spot, a closed place and its laid-off staff, an angry family). */
export function applySocietyEvents(state: CityState, tick: number): void {
  for (let at = 0; at < state.events.length; at++) {
    const event = state.events[at]!;
    if (event.societyTick > tick) continue;
    if (event.kind === EVENT_KIND.knock) applyKnock(state, knockedOf(event.subject), tick);
    else if (event.kind === EVENT_KIND.wreck) applyWreck(state, event.subject, tick);
  }
}

/** At an hour tick: places shut long enough reopen, and their staff are back at work. */
export function reopenClosedPlaces(state: CityState, tick: number): void {
  for (let place = 0; place < state.index.placeCount; place++) {
    const until = state.closedUntilTick[place]!;
    if (until === 0 || until > tick) continue;
    setClosedUntil(state, place, 0);
    for (let resident = 0; resident < state.capacity; resident++) {
      if (intAt(state, resident, RESIDENT_INT.alive) === 0 || intAt(state, resident, RESIDENT_INT.work) !== place || !(intAt(state, resident, RESIDENT_INT.flags) & FLAG.laidOff)) continue;
      state.ints[resident * RESIDENT_INT_STRIDE + RESIDENT_INT.flags] &= ~FLAG.laidOff;
      noteEvent(state, resident, EVENT_CODE.workplaceReopened, place, tick);
    }
  }
}

/** Closes the tick's books: events whose reaction tick has passed are done, those whose society tick has passed are gone. Every peer, with or without the worker's answer, ends a tick with this. */
export function completeEvents(state: CityState, tick: number): void {
  stepPower(state, tick);
  let kept = 0;
  for (let at = 0; at < state.events.length; at++) {
    const event = state.events[at]!;
    if (event.reactionTick <= tick) {
      event.reactionDone = true;
      if (event.kind === EVENT_KIND.weather) state.weather = event.subject;
      if (event.kind === EVENT_KIND.poleDown || event.kind === EVENT_KIND.poleUp) state.power.poleStands(event.subject, event.kind === EVENT_KIND.poleUp);
    }
    if (event.societyTick > tick) state.events[kept++] = event;
  }
  state.events.length = kept;
}
