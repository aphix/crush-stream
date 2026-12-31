import { drawnAt } from "./civilian-aside.ts";
import { isDayTick, isHourTick } from "./civilian-clock.ts";
import { DECISION_HZ, NEVER_TICK, RESIDENT_INT, RESIDENT_INT_STRIDE } from "./civilian-constants.ts";
import { applyReactionEvents, applySocietyEvents, completeEvents, reopenClosedPlaces } from "./civilian-events.ts";
import { legPose } from "./civilian-leg.ts";
import { cutDwellForDuty, decideResident } from "./civilian-plan.ts";
import { hearJingle, leaveUnserved } from "./society-ice-cream.ts";
import type { CityState } from "./civilian-state.ts";
import { buildAnswer, type TickAnswer } from "./civilian-wire.ts";
import { runAntic } from "./society-antics.ts";
import { keepNeighboursUp } from "./society-awake.ts";
import { CUE, setCue } from "./society-cues.ts";
import { runGameDay } from "./society-day.ts";
import { stepDogs } from "./society-dogs.ts";
import { DUTIES, handOverGrill } from "./society-duties.ts";
import { stepGossip } from "./society-gossip.ts";
import { EVENINGS } from "./society-evenings.ts";
import { tendStories } from "./society-heirs.ts";
import { missChildren, stopLoneGames } from "./society-lamps.ts";
import { offerSeats, shareTheWay } from "./society-share.ts";
import { sweepStreets, tipBins, handsDue, isOnSpot, keepGear } from "./society-litter.ts";
import { stirInTheDark } from "./society-blackout.ts";
import { runBarCue } from "./society-nightlife.ts";
import { takeSides } from "./society-radio.ts";
import { callIn } from "./society-rain.ts";
import { expireWanted, walkOn } from "./society-reactions.ts";
import { tendDoors } from "./society-tenants.ts";

/** What `resident` had in mind for `tick` happens. */
function runCue(state: CityState, resident: number, tick: number): void {
  const base = resident * RESIDENT_INT_STRIDE;
  const cue = state.ints[base + RESIDENT_INT.cue]!;
  setCue(state, resident, CUE.none, NEVER_TICK);
  if (cue === CUE.antic) runAntic(state, resident, tick);
  else runBarCue(state, resident, cue, tick);
}

/** Whether `resident` is on her way at `tick`, or on her spot at a place in the open: where she is drawn is in `state.pose`. */
function isSeen(state: CityState, resident: number, tick: number): boolean {
  return legPose(state, resident, tick / DECISION_HZ, state.pose) || (isOnSpot(state, resident) && drawnAt(state, resident, tick / DECISION_HZ, state.pose));
}

/** Every walker a fight or something silly held until `tick` goes on, whoever has something in mind for it does it, and every resident whose dwell ends at or before it decides where to go next. */
function decideDue(state: CityState, tick: number): void {
  for (let resident = 0; resident < state.capacity; resident++) {
    const base = resident * RESIDENT_INT_STRIDE;
    if (state.ints[base + RESIDENT_INT.asideTick] === tick && state.ints[base + RESIDENT_INT.pathCount]! > 0) walkOn(state, resident, tick);
    if (state.ints[base + RESIDENT_INT.handTick] === tick && state.ints[base + RESIDENT_INT.alive] === 1 && isSeen(state, resident, tick)) handsDue(state, resident, tick);
    if (state.ints[base + RESIDENT_INT.cueTick] === tick && state.ints[base + RESIDENT_INT.alive] === 1) runCue(state, resident, tick);
    if (state.ints[base + RESIDENT_INT.alive] === 1 && state.ints[base + RESIDENT_INT.nextDecisionTick]! <= tick) {
      decideResident(state, resident, tick, EVENINGS, DUTIES);
      shareTheWay(state, resident, tick);
      offerSeats(state, resident, tick);
    }
  }
}

/**
 * Steps the city one tick: events whose reaction tick has come, at an hour tick the society (events' society side, reopenings, ended wanted spells, the radio, at a game day's start each resident's day), then the decisions due. A pure function of
 * the state, so the worker and the main thread, stepping the same ticks in order, keep equal states.
 */
function stepTick(state: CityState, tick: number): void {
  state.linesLogged.length = 0;
  applyReactionEvents(state, tick);
  if (isHourTick(tick)) {
    applySocietyEvents(state, tick);
    reopenClosedPlaces(state, tick);
    expireWanted(state, tick);
    takeSides(state, tick);
    tendStories(state, tick, cutDwellForDuty);
    keepNeighboursUp(state, tick);
    keepGear(state, tick);
    if (tick > 0 && isDayTick(tick, state.startHour)) runGameDay(state, tick);
  }
  tipBins(state, tick);
  sweepStreets(state, tick);
  stepDogs(state, tick);
  tendDoors(state, tick);
  handOverGrill(state, tick);
  callIn(state, tick);
  stirInTheDark(state, tick);
  hearJingle(state, tick, DUTIES.bringAlong);
  leaveUnserved(state, tick);
  stopLoneGames(state, tick);
  missChildren(state, tick);
  decideDue(state, tick);
  stepGossip(state, tick);
  completeEvents(state, tick);
  state.nextTick = tick + 1;
}

/** Steps the next tick and returns what it changed: the worker's work, and the main thread's when the worker's answer is late. */
export function computeTick(state: CityState, tick: number): TickAnswer {
  if (tick !== state.nextTick) throw new Error(`civilian tick ${tick} computed at tick ${state.nextTick}`);
  stepTick(state, tick);
  return buildAnswer(state, tick);
}
