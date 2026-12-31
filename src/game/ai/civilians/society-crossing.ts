import { hypot2 } from "../../kernel/physics-core.js";
import {
  CROSS_DART_MOST,
  DECISION_HZ,
  FLAG,
  MAX_PATH_NODES,
  MAX_WAITS,
  NO_INDEX,
  NO_PLACE,
  RESIDENT_FLOAT,
  RESIDENT_FLOAT_STRIDE,
  RESIDENT_INT,
  RESIDENT_INT_STRIDE,
  STREAM,
} from "./civilian-constants.ts";
import { residentDraws } from "./civilian-draws.ts";
import type { CityState } from "./civilian-state.ts";
import { TRAIT, traitOf } from "./civilian-traits.ts";

/** Whether the way between two neighbouring nodes of the walk graph crosses a road. */
export function isCrossingBetween(state: CityState, from: number, to: number): boolean {
  const { edgeStart, edgeTo, edgeCrossing } = state.map.graph;
  for (let edge = edgeStart[from]!; edge < edgeStart[from + 1]!; edge++) if (edgeTo[edge] === to) return edgeCrossing[edge] !== 0;
  return false;
}

/** The resident's leg has no waits at kerbs. */
export function clearWaits(state: CityState, resident: number): void {
  state.ints[resident * RESIDENT_INT_STRIDE + RESIDENT_INT.waitCount] = 0;
}

/**
 * Works out the waits at kerbs of the leg resident \`resident\` has just been given along \`state.pathNodes\` (departing at \`departTick\`, walking at their pace): each crossing a walker comes to is waited at while the cars of the
 * street have the green (\`state.signals\`), the next crossing met that much later. A walker who goes against the light (by a seeded draw for each crossing, likelier for the reckless) waits for none, nor does one with her head down over her phone (\`FLAG.headDown\`). Up to \`MAX_WAITS\` are kept in the
 * row (the later crossings are walked without one); returns their total, in ticks, for the leg to be that much longer. Nothing is written, and 0 returned, without lights.
 */
export function planWaits(state: CityState, resident: number, departTick: number): number {
  const base = resident * RESIDENT_INT_STRIDE;
  state.ints[base + RESIDENT_INT.waitCount] = 0;
  if ((state.ints[base + RESIDENT_INT.flags]! & FLAG.headDown) !== 0) return 0;
  const waited = waitsAlong(state, resident, state.ints[base + RESIDENT_INT.decisionCount]!, walkOf(state, resident), 0, MAX_PATH_NODES, departTick, asked);
  keepWaits(state, resident, asked);
  return waited;
}

/** `resident`, who sets off beside `lead` on the same way at the same pace, waits where he waits: the ticks of it all. */
export function takeWaits(state: CityState, resident: number, lead: number): number {
  const { ints } = state;
  const waits = ints[lead * RESIDENT_INT_STRIDE + RESIDENT_INT.waitCount]!;
  let total = 0;
  ints[resident * RESIDENT_INT_STRIDE + RESIDENT_INT.waitCount] = waits;
  for (let wait = 0; wait < waits; wait++) {
    for (const field of [RESIDENT_INT.waitIndex0, RESIDENT_INT.waitTicks0]) ints[resident * RESIDENT_INT_STRIDE + field + wait] = ints[lead * RESIDENT_INT_STRIDE + field + wait]!;
    total += ints[lead * RESIDENT_INT_STRIDE + RESIDENT_INT.waitTicks0 + wait]!;
  }
  return total;
}

/** A way to ask the lights along: its `count` nodes and the metres walked to each, from `first` on, at `pace` m/s. */
export type Walk = { nodes: Uint16Array; metres: Float32Array; first: number; count: number; pace: number };

/** The waits of a way: at which of its steps and for how many ticks. */
export type Waits = { count: number; index: Int32Array; ticks: Int32Array };
export const blankWaits = (): Waits => ({ count: 0, index: new Int32Array(MAX_WAITS), ticks: new Int32Array(MAX_WAITS) });
/** The waits of the leg being asked for, and those its row had. */
const asked = blankWaits();
const kept = blankWaits();
const NO_WALK: Walk = { nodes: new Uint16Array(0), metres: new Float32Array(0), first: 0, count: 0, pace: 1 };
const rowWalk: Walk = { ...NO_WALK };

/** The way in `resident`'s row. */
function walkOf(state: CityState, resident: number): Walk {
  rowWalk.nodes = state.pathNodes;
  rowWalk.metres = state.pathDistance;
  rowWalk.first = resident * MAX_PATH_NODES;
  rowWalk.count = state.ints[resident * RESIDENT_INT_STRIDE + RESIDENT_INT.pathCount]!;
  rowWalk.pace = state.floats[resident * RESIDENT_FLOAT_STRIDE + RESIDENT_FLOAT.speed]!;
  return rowWalk;
}

/** The row's waits at the nodes before step `until` of its path, into `waits`; their total in ticks. */
function readWaits(state: CityState, resident: number, waits: Waits, until = MAX_PATH_NODES): number {
  const base = resident * RESIDENT_INT_STRIDE;
  let total = 0;
  waits.count = 0;
  for (let wait = 0; wait < state.ints[base + RESIDENT_INT.waitCount]!; wait++) {
    if (state.ints[base + RESIDENT_INT.waitIndex0 + wait]! >= until) break;
    waits.index[wait] = state.ints[base + RESIDENT_INT.waitIndex0 + wait]!;
    waits.ticks[wait] = state.ints[base + RESIDENT_INT.waitTicks0 + wait]!;
    total += waits.ticks[wait]!;
    waits.count++;
  }
  return total;
}

/** Writes `waits` into the row. */
export function keepWaits(state: CityState, resident: number, waits: Waits): void {
  const base = resident * RESIDENT_INT_STRIDE;
  for (let wait = 0; wait < waits.count; wait++) {
    state.ints[base + RESIDENT_INT.waitIndex0 + wait] = waits.index[wait]!;
    state.ints[base + RESIDENT_INT.waitTicks0 + wait] = waits.ticks[wait]!;
  }
  state.ints[base + RESIDENT_INT.waitCount] = waits.count;
}

/** Whoever has `resident` along on this leg, whose word it is when they cross; else herself. */
function leaderOf({ ints }: CityState, resident: number): number {
  const base = resident * RESIDENT_INT_STRIDE;
  const guardian = ints[base + RESIDENT_INT.guardian]!;
  if (guardian === NO_PLACE) return resident;
  const hers = guardian * RESIDENT_INT_STRIDE;
  return ints[hers + RESIDENT_INT.legPurpose] === ints[base + RESIDENT_INT.legPurpose] && ints[hers + RESIDENT_INT.place] === ints[base + RESIDENT_INT.place] ? guardian : resident;
}

/** The decision that made `walker`'s leg: it was counted after its waits were drawn. */
function decisionOf({ ints }: CityState, walker: number): number {
  return ints[walker * RESIDENT_INT_STRIDE + RESIDENT_INT.decisionCount]! - 1;
}

/** The lights ahead are asked again at `tick` on a leg that was held up, for the walker to go on from where she stands: a kerb left behind keeps its wait, one she stands at holds her at least until `tick`. Returns by how many ticks the leg is longer. A leg with a ride or a line in it is timed by that: 0. */
export function replanWaits(state: CityState, resident: number, tick: number): number {
  const base = resident * RESIDENT_INT_STRIDE;
  if (state.signals === null || state.ints[base + RESIDENT_INT.driveFirst] !== NO_INDEX || (state.ints[base + RESIDENT_INT.flags]! & FLAG.headDown) !== 0) return 0;
  const before = readWaits(state, resident, kept);
  const walker = leaderOf(state, resident);
  asked.count = 0;
  const waited = askLights(state, walker, decisionOf(state, walker), walkOf(state, resident), 0, MAX_PATH_NODES, state.ints[base + RESIDENT_INT.departTick]!, tick, asked);
  keepWaits(state, resident, asked);
  return waited - before;
}

/** The ticks `walker` waits at lights on steps `from` to `to` of `walk`, leaving the first of them at `departTick`, by the draws of her decision `decision`; the waits are added to `waits`, which begins anew at step 0. */
export function waitsAlong(state: CityState, walker: number, decision: number, walk: Walk, from: number, to: number, departTick: number, waits: Waits): number {
  if (from === 0) waits.count = 0;
  kept.count = 0;
  return state.signals === null ? 0 : askLights(state, walker, decision, walk, from, to, departTick, departTick, waits);
}

/** The lights of the second part of `resident`'s leg, from step `turn` of her path on, are asked again: she leaves there at `departTick`. The ticks they take. */
export function replanWaitsFrom(state: CityState, resident: number, turn: number, departTick: number): number {
  readWaits(state, resident, asked, turn);
  kept.count = 0;
  const walker = leaderOf(state, resident);
  const waited = state.signals === null ? 0 : askLights(state, walker, decisionOf(state, walker), walkOf(state, resident), turn, MAX_PATH_NODES, departTick, departTick, asked);
  keepWaits(state, resident, asked);
  return waited;
}

/** Adds to `into` the waits from `tick` on at steps `from` to `to` of `walk`, whose step `from` is left at `departTick`, beside those in `kept` that ended before; the ticks of these all. */
function askLights(state: CityState, walker: number, decision: number, walk: Walk, from: number, to: number, departTick: number, tick: number, into: Waits): number {
  const { nodes, metres, first, count, pace } = walk;
  const { nodeX, nodeZ } = state.map.graph;
  const signals = state.signals!;
  const draw = residentDraws(state.seed, walker, STREAM.cross, decision);
  const recklessness = (traitOf(state, walker, TRAIT.thrill) + 1 - traitOf(state, walker, TRAIT.discipline)) / 2;
  const dartChance = CROSS_DART_MOST * recklessness * recklessness * recklessness * recklessness;
  let waitedTicks = 0;
  for (let step = 0; step + 1 < count && step < to && into.count < MAX_WAITS; step++) {
    const node = nodes[first + step]!;
    const next = nodes[first + step + 1]!;
    if (!isCrossingBetween(state, node, next) || draw() < dartChance || step < from) continue;
    const reach = (departTick + waitedTicks) / DECISION_HZ + (metres[first + step]! - metres[first + from]!) / pace;
    let ticks = into.count < kept.count && kept.index[into.count] === step ? kept.ticks[into.count]! : 0;
    if (reach + ticks / DECISION_HZ >= tick / DECISION_HZ) {
      const at = Math.max(reach, tick / DECISION_HZ);
      const crossingSeconds = hypot2(nodeX[next]! - nodeX[node]!, nodeZ[next]! - nodeZ[node]!) / pace;
      ticks = Math.ceil((at - reach + signals.waitSeconds(nodeX[node]!, nodeZ[node]!, nodeX[next]!, nodeZ[next]!, at, crossingSeconds)) * DECISION_HZ);
    }
    if (ticks <= 0) continue;
    into.index[into.count] = step;
    into.ticks[into.count++] = ticks;
    waitedTicks += ticks;
  }
  return waitedTicks;
}
