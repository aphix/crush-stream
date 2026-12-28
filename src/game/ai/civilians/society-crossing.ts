import { hypot2 } from "../../kernel/physics-core.js";
import {
  CROSS_DART_MOST,
  DECISION_HZ,
  FLAG,
  MAX_PATH_NODES,
  MAX_WAITS,
  RESIDENT_FLOAT,
  RESIDENT_FLOAT_STRIDE,
  RESIDENT_INT,
  RESIDENT_INT_STRIDE,
  STREAM,
} from "./civilian-constants.ts";
import { residentDraws } from "./civilian-draws.ts";
import type { PedestrianSignals } from "./civilian-signals.ts";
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
  return state.signals === null ? 0 : askLights(state, resident, state.signals, departTick, departTick, state.ints[base + RESIDENT_INT.decisionCount]!);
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

/** The lights ahead are asked again at `tick` on a leg that was held up, for the walker to go on from where she stands: a kerb left behind keeps its wait, one she stands at holds her at least until `tick`. Returns by how many ticks the leg is longer. */
export function replanWaits(state: CityState, resident: number, tick: number): number {
  if (state.signals === null) return 0;
  const base = resident * RESIDENT_INT_STRIDE;
  let before = 0;
  for (let wait = 0; wait < state.ints[base + RESIDENT_INT.waitCount]!; wait++) before += state.ints[base + RESIDENT_INT.waitTicks0 + wait]!;
  // The decision that made the leg was counted after its waits were drawn.
  return askLights(state, resident, state.signals, state.ints[base + RESIDENT_INT.departTick]!, tick, state.ints[base + RESIDENT_INT.decisionCount]! - 1) - before;
}

/** Writes the waits from `tick` on of the row's path walked from `departTick`, beside those the row has that ended before, drawn as the leg of decision `decision`; the ticks of them all. */
function askLights(state: CityState, resident: number, signals: PedestrianSignals, departTick: number, tick: number, decision: number): number {
  const base = resident * RESIDENT_INT_STRIDE;
  if ((state.ints[base + RESIDENT_INT.flags]! & FLAG.headDown) !== 0) return 0;
  const kept = state.ints[base + RESIDENT_INT.waitCount]!;
  const first = resident * MAX_PATH_NODES;
  const count = state.ints[base + RESIDENT_INT.pathCount]!;
  const pace = state.floats[resident * RESIDENT_FLOAT_STRIDE + RESIDENT_FLOAT.speed]!;
  const { nodeX, nodeZ } = state.map.graph;
  const draw = residentDraws(state.seed, resident, STREAM.cross, decision);
  const recklessness = (traitOf(state, resident, TRAIT.thrill) + 1 - traitOf(state, resident, TRAIT.discipline)) / 2;
  const dartChance = CROSS_DART_MOST * recklessness * recklessness * recklessness * recklessness;
  let waits = 0;
  let waitedTicks = 0;
  for (let step = 0; step + 1 < count && waits < MAX_WAITS; step++) {
    const from = state.pathNodes[first + step]!;
    const to = state.pathNodes[first + step + 1]!;
    if (!isCrossingBetween(state, from, to) || draw() < dartChance) continue;
    const reach = (departTick + waitedTicks) / DECISION_HZ + state.pathDistance[first + step]! / pace;
    let ticks = waits < kept && state.ints[base + RESIDENT_INT.waitIndex0 + waits] === step ? state.ints[base + RESIDENT_INT.waitTicks0 + waits]! : 0;
    if (reach + ticks / DECISION_HZ >= tick / DECISION_HZ) {
      const asked = Math.max(reach, tick / DECISION_HZ);
      const crossingSeconds = hypot2(nodeX[to]! - nodeX[from]!, nodeZ[to]! - nodeZ[from]!) / pace;
      ticks = Math.ceil((asked - reach + signals.waitSeconds(nodeX[from]!, nodeZ[from]!, nodeX[to]!, nodeZ[to]!, asked, crossingSeconds)) * DECISION_HZ);
    }
    if (ticks <= 0) continue;
    state.ints[base + RESIDENT_INT.waitIndex0 + waits] = step;
    state.ints[base + RESIDENT_INT.waitTicks0 + waits] = ticks;
    waits++;
    waitedTicks += ticks;
  }
  state.ints[base + RESIDENT_INT.waitCount] = waits;
  return waitedTicks;
}
