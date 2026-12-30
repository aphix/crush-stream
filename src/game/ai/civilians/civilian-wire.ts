import type { OpenWorldMap } from "../../world/openworld/walk-graph.ts";
import { completeEvents } from "./civilian-events.ts";
import { HISTORY_FIELD, MAX_PATH_NODES, NEVER_TICK, NO_SEAT, RESIDENT_FLOAT_STRIDE, RESIDENT_INT, RESIDENT_INT_STRIDE } from "./civilian-constants.ts";
import { EVENT_CODE } from "./civilian-names.ts";
import { CityState, commitResident, measurePath, retractResident } from "./civilian-state.ts";
import { freeSeat } from "./society-seats.ts";

/**
 * What the main thread and the brain's Web Worker (`civilian-worker.ts`) say to each other. The main thread posts the map and seed once, then the
 * events of each tick; the worker answers every tick, in order, with the rows that tick changed. Typed arrays travel by transfer both ways.
 */
export type ToCivilianWorker =
  /** `city`: the host's city as he sent it (`takeCity`), for a guest who joined it late; null: a new one. */
  { kind: "init"; seed: number; playableResidents: number; map: OpenWorldMap; signals: boolean; city: Uint8Array | null } | { kind: "plan"; tick: number; events: Float64Array };

/** What one tick changed: the residents whose rows changed with their integer rows, float rows and the path nodes of those on a leg (in row order), the places whose closing changed as (place, closed until tick) pairs, the feed signs changed as (slot, sign, until tick) triples, the whole fear field when it moved (else empty), and how many graves there are with all their rows when one was dug (else empty). */
export type TickAnswer = {
  tick: number;
  residents: Int32Array;
  ints: Int32Array;
  floats: Float32Array;
  paths: Uint16Array;
  closures: Int32Array;
  signs: Int32Array;
  fear: Float32Array;
  graves: Int32Array;
  /** The whole litter table (`LitterTable.ints`) when it changed, else empty. */
  litter: Int32Array;
  /** The whole dog table (`DogTable.ints`) when it changed, else empty. */
  dogs: Int32Array;
  /** The whole table of rumors (`RumorTable.ints`) when it changed, else empty. */
  rumors: Int32Array;
};

/** Numbers a changed sign takes in an answer: its slot, the sign, the tick it comes down. */
const SIGN_FIELDS = 3;

export type FromCivilianWorker = { kind: "answer"; answer: TickAnswer } | { kind: "failed"; message: string };

/** The buffers of an answer, for the transfer list. */
export function answerBuffers(answer: TickAnswer): ArrayBuffer[] {
  return [answer.residents.buffer, answer.ints.buffer, answer.floats.buffer, answer.paths.buffer, answer.closures.buffer, answer.signs.buffer, answer.fear.buffer, answer.litter.buffer, answer.dogs.buffer, answer.rumors.buffer, answer.graves.buffer].filter((buffer): buffer is ArrayBuffer => buffer instanceof ArrayBuffer);
}

function packSigns(state: CityState): Int32Array {
  const signs = new Int32Array(state.signChangeCount * SIGN_FIELDS);
  for (let at = 0; at < state.signChangeCount; at++) {
    const slot = state.signChanges[at]!;
    signs[at * SIGN_FIELDS] = slot;
    signs[at * SIGN_FIELDS + 1] = state.signOf[slot]!;
    signs[at * SIGN_FIELDS + 2] = state.signUntil[slot]!;
  }
  return signs;
}

/** Clears the marks of what the steps so far have changed. */
export function forgetChanges(state: CityState): void {
  for (let at = 0; at < state.dirtyCount; at++) state.dirtyMark[state.dirty[at]!] = 0;
  for (let at = 0; at < state.signChangeCount; at++) state.signMark[state.signChanges[at]!] = 0;
  state.dirtyCount = 0;
  state.signChangeCount = 0;
  state.closureCount = 0;
  state.fearDirty = false;
  state.gravesDirty = false;
  state.litter.dirty = false;
  state.dogs.dirty = false;
  state.rumors.dirty = false;
}

/** Packs what the step changed (the dirty rows, closings, signs, fear) into an answer and clears the change marks. */
export function buildAnswer(state: CityState, tick: number): TickAnswer {
  const count = state.dirtyCount;
  let pathNodes = 0;
  for (let at = 0; at < count; at++) pathNodes += state.ints[state.dirty[at]! * RESIDENT_INT_STRIDE + RESIDENT_INT.pathCount]!;
  const answer: TickAnswer = {
    tick,
    residents: new Int32Array(count),
    ints: new Int32Array(count * RESIDENT_INT_STRIDE),
    floats: new Float32Array(count * RESIDENT_FLOAT_STRIDE),
    paths: new Uint16Array(pathNodes),
    closures: state.closureChanges.slice(0, state.closureCount * 2),
    signs: packSigns(state),
    fear: state.fearDirty ? state.fear.slice() : new Float32Array(0),
    graves: new Int32Array(state.gravesDirty ? 1 + state.graves.length : 0),
    litter: state.litter.dirty ? state.litter.ints.slice() : new Int32Array(0),
    dogs: state.dogs.dirty ? state.dogs.ints.slice() : new Int32Array(0),
    rumors: state.rumors.dirty ? state.rumors.ints.slice() : new Int32Array(0),
  };
  if (state.gravesDirty) {
    answer.graves[0] = state.graveCount;
    answer.graves.set(state.graves, 1);
  }
  let pathAt = 0;
  for (let at = 0; at < count; at++) {
    const resident = state.dirty[at]!;
    answer.residents[at] = resident;
    answer.ints.set(state.ints.subarray(resident * RESIDENT_INT_STRIDE, (resident + 1) * RESIDENT_INT_STRIDE), at * RESIDENT_INT_STRIDE);
    answer.floats.set(state.floats.subarray(resident * RESIDENT_FLOAT_STRIDE, (resident + 1) * RESIDENT_FLOAT_STRIDE), at * RESIDENT_FLOAT_STRIDE);
    const nodes = state.ints[resident * RESIDENT_INT_STRIDE + RESIDENT_INT.pathCount]!;
    answer.paths.set(state.pathNodes.subarray(resident * MAX_PATH_NODES, resident * MAX_PATH_NODES + nodes), pathAt);
    pathAt += nodes;
  }
  forgetChanges(state);
  return answer;
}

/** Whether `resident` was born or moved in at `tick`: the first line of every life after the start says so, and its log's ring never comes round to it within that tick (a home holds too few to die). */
function cameAt(state: CityState, resident: number, tick: number): boolean {
  const first = resident * RESIDENT_INT_STRIDE + RESIDENT_INT.history;
  const code = state.ints[first + HISTORY_FIELD.code]!;
  return state.ints[first + HISTORY_FIELD.tick] === tick && (code === EVENT_CODE.born || code === EVENT_CODE.arrived);
}

/** Applies an answer to a mirror state that has stepped every tick before it: the rows, paths, closings and fear it carries, and the tick's event bookkeeping. Cheap: copies, no search. */
export function applyAnswer(state: CityState, answer: TickAnswer): void {
  if (answer.tick !== state.nextTick) throw new Error(`civilian answer for tick ${answer.tick} applied at tick ${state.nextTick}`);
  let pathAt = 0;
  for (let at = 0; at < answer.residents.length; at++) {
    const resident = answer.residents[at]!;
    const intBase = resident * RESIDENT_INT_STRIDE;
    const floatBase = resident * RESIDENT_FLOAT_STRIDE;
    retractResident(state, resident);
    freeSeat(state, resident);
    for (let field = 0; field < RESIDENT_INT_STRIDE; field++) state.ints[intBase + field] = answer.ints[at * RESIDENT_INT_STRIDE + field]!;
    const seat = state.ints[intBase + RESIDENT_INT.seat]!;
    // A row nobody lives in is all zeros, and says seat 0 of place 0.
    if (seat !== NO_SEAT && state.ints[intBase + RESIDENT_INT.alive] === 1) state.seatOwner[state.venues.seatBase[state.ints[intBase + RESIDENT_INT.place]!]! + seat] = resident;
    for (let field = 0; field < RESIDENT_FLOAT_STRIDE; field++) state.floats[floatBase + field] = answer.floats[at * RESIDENT_FLOAT_STRIDE + field]!;
    const nodes = state.ints[intBase + RESIDENT_INT.pathCount]!;
    for (let step = 0; step < nodes; step++) state.pathNodes[resident * MAX_PATH_NODES + step] = answer.paths[pathAt + step]!;
    pathAt += nodes;
    if (nodes > 0) measurePath(state, resident);
    // As the step does (`createResident`): the last one's hospital or jail is not hers, though the row never came dead.
    if (cameAt(state, resident, answer.tick)) {
      state.hiddenFromTick[resident] = NEVER_TICK;
      state.hiddenUntilTick[resident] = NEVER_TICK;
    }
    commitResident(state, resident);
  }
  for (let at = 0; at < answer.closures.length; at += 2) state.closedUntilTick[answer.closures[at]!] = answer.closures[at + 1]!;
  for (let at = 0; at < answer.signs.length; at += SIGN_FIELDS) {
    state.signOf[answer.signs[at]!] = answer.signs[at + 1]!;
    state.signUntil[answer.signs[at]!] = answer.signs[at + 2]!;
    state.signVersion++;
  }
  if (answer.fear.length > 0) state.fear.set(answer.fear);
  if (answer.graves.length > 0) {
    state.graveCount = answer.graves[0]!;
    for (let at = 0; at < state.graves.length; at++) state.graves[at] = answer.graves[at + 1]!;
  }
  if (answer.litter.length > 0) {
    state.litter.ints.set(answer.litter);
    state.litter.version++;
  }
  if (answer.dogs.length > 0) state.dogs.ints.set(answer.dogs);
  if (answer.rumors.length > 0) state.rumors.ints.set(answer.rumors);
  completeEvents(state, answer.tick);
  state.nextTick = answer.tick + 1;
}
