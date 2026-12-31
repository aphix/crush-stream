import { hypot2 } from "../../kernel/physics-core.js";
import { setAside } from "./civilian-aside.ts";
import { DECISION_HZ, FLAG, MAX_PATH_NODES, RESIDENT_FLOAT, RESIDENT_FLOAT_STRIDE, RESIDENT_INT, RESIDENT_INT_STRIDE } from "./civilian-constants.ts";
import { dueTick } from "./civilian-plan.ts";
import type { CityState } from "./civilian-state.ts";
import { TRAIT, traitOf } from "./civilian-traits.ts";
import { DOG } from "./dog-table.ts";
import { DEED } from "./dog-temper.ts";
import { LookRay, type Meeting, placeMet } from "./civilian-look.ts";
import { clearWaits, replanWaits } from "./society-crossing.ts";
import { bodyAt, provokerOf } from "./society-dog-moods.ts";
import { onFootNow } from "./society-outage.ts";
import { arriveLater } from "./society-reactions.ts";

/** Somebody who knows her dog sees whom it would go for in time, and crosses the street or turns back. */

/** She looks out for them if she is as careful as this, and sees them so far (m) off, ahead of her (cosine). */
const CAREFUL = 0.45;
const SEEN_FROM = 7;
const SEEN_UP_TO = 18;
const AHEAD = 0.75;
/** She comes by no corner this near (m) to where they are now. */
const KEEPS_OFF = 14;
/** She does not go farther than this (m) out of her way home. */
const LONGER = 120;
/** She is past them after so long (ticks). */
const PAST_TICKS = 24;

const other = { x: 0, z: 0 };
/** Her look at them, a meter over the ground, and the house in its way. */
const sight = new LookRay();
const wall: Meeting = { index: -1, along: Infinity };
const EYE_M = 1;
/** A way home being weighed, and the best so far. */
const tried = { nodes: new Uint16Array(MAX_PATH_NODES), count: 0 };
const best = { nodes: new Uint16Array(MAX_PATH_NODES), count: 0 };

function intAt(state: CityState, resident: number, field: number): number {
  return state.ints[resident * RESIDENT_INT_STRIDE + field]!;
}

/** Into `tried`: from node `behind`, which she comes from, by `next` to `door`. How far (m) it is from (x, z) on; Infinity when there is none or it comes by `other`. */
function weigh(state: CityState, behind: number, next: number, door: number, x: number, z: number, worn: Float32Array): number {
  const { nodeX, nodeZ } = state.map.graph;
  const { nodes } = tried;
  nodes[0] = behind;
  const found = state.finder.find(next, door, worn, 1, nodes, 1, MAX_PATH_NODES - 1);
  tried.count = 1 + found;
  if (found === 0) return Infinity;
  let metres = hypot2(nodeX[next]! - x, nodeZ[next]! - z);
  for (let step = 1; step < tried.count; step++) {
    const at = nodes[step]!;
    if (hypot2(nodeX[at]! - other.x, nodeZ[at]! - other.z) < KEEPS_OFF) return Infinity;
    if (step > 1) metres += hypot2(nodeX[at]! - nodeX[nodes[step - 1]!]!, nodeZ[at]! - nodeZ[nodes[step - 1]!]!);
  }
  return metres;
}

/** `walker`, at (x, z) on the way of her leg, takes `best` from there: she is on its first stretch already. */
function takeWay(state: CityState, walker: number, tick: number, x: number, z: number): void {
  const { nodeX, nodeZ } = state.map.graph;
  const base = walker * RESIDENT_INT_STRIDE;
  const { ints } = state;
  const behind = best.nodes[0]!;
  const walked = hypot2(nodeX[behind]! - x, nodeZ[behind]! - z);
  state.pathNodes.set(best.nodes.subarray(0, best.count), walker * MAX_PATH_NODES);
  ints[base + RESIDENT_INT.pathCount] = best.count;
  ints[base + RESIDENT_INT.departTick] = tick - Math.round((walked / state.floats[walker * RESIDENT_FLOAT_STRIDE + RESIDENT_FLOAT.speed]!) * DECISION_HZ);
  ints[base + RESIDENT_INT.flags]! |= FLAG.fromOutside;
  clearWaits(state, walker);
  onFootNow(state, walker);
  arriveLater(state, walker, replanWaits(state, walker, tick));
  setAside(state, walker, x, z, tick);
}

/** `walker`, strolling along with dog `dog` (`state.pose`), sees somebody it would go for ahead of her: she goes home another way, over the next crossing or back where she came from. False, nothing written, when there is nobody, she does not care or there is no way round. */
export function steerClear(state: CityState, dog: number, walker: number, tick: number): boolean {
  if (traitOf(state, walker, TRAIT.discipline) < CAREFUL) return false;
  // Taken out first: where the others are is read by way of the same scratch.
  const { x, z, dirX, dirZ, from, to, walked } = state.pose;
  const row = provokerOf(state, dog, tick, SEEN_UP_TO);
  if (row < 0 || !bodyAt(state, row, tick, other)) return false;
  const away = hypot2(other.x - x, other.z - z);
  if (away < SEEN_FROM || (other.x - x) * dirX + (other.z - z) * dirZ < AHEAD * away) return false;
  sight.eyeX = x;
  sight.eyeY = EYE_M;
  sight.eyeZ = z;
  sight.dirX = (other.x - x) / away;
  sight.dirY = 0;
  sight.dirZ = (other.z - z) / away;
  if (placeMet(state.map, sight, away, wall, true).along < away) return false;
  const { nodeX, nodeZ } = state.map.graph;
  const door = state.index.doorNode[state.dogs.get(dog, DOG.home)]!;
  const worn = state.fear.slice();
  for (let node = 0; node < worn.length; node++) if (hypot2(nodeX[node]! - other.x, nodeZ[node]! - other.z) < KEEPS_OFF) worn[node] = worn[node]! + 1;
  best.count = 0;
  let least = state.pathDistance[walker * MAX_PATH_NODES + intAt(state, walker, RESIDENT_INT.pathCount) - 1]! - walked + LONGER;
  const isBeforeCorner = hypot2(nodeX[to]! - x, nodeZ[to]! - z) > away;
  for (const [behind, next] of [[from, to], [to, from]] as const) {
    if (next === to && isBeforeCorner) continue;
    const metres = weigh(state, behind, next, door, x, z, worn);
    if (metres >= least) continue;
    least = metres;
    best.count = tried.count;
    best.nodes.set(tried.nodes);
  }
  if (best.count === 0 || tick + (least / state.floats[walker * RESIDENT_FLOAT_STRIDE + RESIDENT_FLOAT.speed]!) * DECISION_HZ > dueTick(state, walker, state.dogs.get(dog, DOG.home), tick)) return false;
  takeWay(state, walker, tick, x, z);
  state.dogs.set(dog, DOG.deed, DEED.steered);
  state.dogs.set(dog, DOG.deedWith, row);
  state.dogs.set(dog, DOG.deedUntil, tick + PAST_TICKS);
  return true;
}
