import { HELD, heldItem } from "../../world/openworld/held-items.ts";
import type { CityState } from "./civilian-state.ts";

/** Somebody with a drink or a bite in his hand takes one every so often (s): this and up to as much again, by who he is. Tuned by feel. */
const USE_EVERY_S = 7;
const USE_SPREAD_S = 5;
/** Spreads neighbouring residents over the round. */
const SPREAD_STEP = 0.618034;

/** What resident `resident` has in his hand at `tick` (`HELD`): pure from the rows, so every machine draws the same. Each reason to hold something is one line here. */
export function heldOf(_state: CityState, _resident: number, _tick: number): number {
  return HELD.none;
}

/** How far through a sip or a bite of `held` he is at crowd second `seconds` (`CrowdPoses.use`); 0 between them. */
export function useOf(held: number, resident: number, seconds: number): number {
  const { use, useSeconds } = heldItem(held);
  if (use !== "sip" && use !== "eat") return 0;
  const share = (resident * SPREAD_STEP) % 1;
  const every = USE_EVERY_S + USE_SPREAD_S * share;
  const into = (seconds + share * every) % every;
  return into < useSeconds ? into / useSeconds : 0;
}
