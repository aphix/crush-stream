import { PLACE_KIND } from "../../world/openworld/walk-graph.ts";
import { FLAG, NEED, NO_PLACE, RESIDENT_INT, RESIDENT_INT_STRIDE, SPECIES, TICKS_PER_GAME_MINUTE } from "./civilian-constants.ts";
import { markDirty, type CityState } from "./civilian-state.ts";
import { isAsleep } from "./society-awake.ts";
import { rainsAt } from "./society-rain.ts";
import { isOutdoorPurpose } from "./society-venues.ts";

/** Who sits at home without light, or is about to steal, thinks again this often (game minutes), each in a turn of their own; a customer in a dark shop sooner. */
const THINKS_EVERY = 12;
const LEAVES_WITHIN = 2;

/** Whether the block `place` stands in has no power at `tick`. */
export function isPlaceDark({ power, index }: CityState, place: number, tick: number): boolean {
  return place !== NO_PLACE && power.isAnyDark(tick) && power.isDark(power.blockAt(index.placeX[place]!, index.placeZ[place]!), tick);
}

/** Whether places of `kind` shut without light: a shop, or anywhere that serves food or drink. */
export function shutsInTheDark(kind: number): boolean {
  return kind === PLACE_KIND.shop || kind === PLACE_KIND.food;
}

/** Whether a power cut has `place` shut. */
export function isDarkShut(state: CityState, place: number, tick: number): boolean {
  return shutsInTheDark(state.index.kindOf[place]!) && isPlaceDark(state, place, tick);
}

/** Once a game minute of a power cut: whoever is up at home in a dark block, or a thief about in one, thinks again now and then, and whoever is a customer in a dark shop at once. */
export function stirInTheDark(state: CityState, tick: number): void {
  if (tick % TICKS_PER_GAME_MINUTE !== 0 || !state.power.isAnyDark(tick)) return;
  const { ints } = state;
  const minute = tick / TICKS_PER_GAME_MINUTE;
  for (let resident = 0; resident < state.capacity; resident++) {
    const base = resident * RESIDENT_INT_STRIDE;
    const turn = resident + minute;
    if (turn % LEAVES_WITHIN !== 0 || ints[base + RESIDENT_INT.alive] === 0 || ints[base + RESIDENT_INT.species] !== SPECIES.person) continue;
    if (ints[base + RESIDENT_INT.arriveTick]! > tick || ints[base + RESIDENT_INT.nextDecisionTick]! <= tick + 1 || (ints[base + RESIDENT_INT.flags]! & (FLAG.cast | FLAG.hurt | FLAG.custody)) !== 0) continue;
    const place = ints[base + RESIDENT_INT.place]!;
    if (!isPlaceDark(state, place, tick) || !hasReason(state, resident, place, turn, tick)) continue;
    ints[base + RESIDENT_INT.nextDecisionTick] = tick + 1;
    markDirty(state, resident);
  }
}

function hasReason(state: CityState, resident: number, place: number, turn: number, tick: number): boolean {
  const base = resident * RESIDENT_INT_STRIDE;
  const { ints } = state;
  const purpose = ints[base + RESIDENT_INT.legPurpose]!;
  if (purpose === NEED.work) return false;
  if (isDarkShut(state, place, tick) && !isOutdoorPurpose(purpose)) return true;
  if (turn % THINKS_EVERY !== 0) return false;
  if ((ints[base + RESIDENT_INT.flags]! & (FLAG.criminal | FLAG.wanted)) === FLAG.criminal) return true;
  return place === ints[base + RESIDENT_INT.home] && !isOutdoorPurpose(purpose) && !isAsleep(state, resident, tick) && !rainsAt(state, tick);
}
