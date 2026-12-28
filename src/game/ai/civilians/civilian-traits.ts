import { LOOK } from "./civilian-crowd-constants.ts";
import { RESIDENT_INT_STRIDE } from "./civilian-constants.ts";
import { lookOf } from "./civilian-look-word.ts";
import type { CityState } from "./civilian-state.ts";

/** What a person is like all their life, each 0..1: most people are near a half in each, the ends are rare. */
export const TRAIT = { neuroticism: 0, aggression: 1, sociability: 2, discipline: 3, generosity: 4, thrill: 5 } as const;
/** The builds people come back to without the food, the walking or the lifting that moves them, drawn like the traits. */
export const FRAME = { weight: 6, strength: 7, fitness: 8 } as const;

/** How fond of animals she is: apart from `TRAIT`, whose rows are what people say of each other. */
export const ANIMAL_LOVE = 9;

/** Odd multipliers that scramble the look's who-hash, one number a trait, so that being jumpy goes with nothing else read from the look (dress, face, skin). */
const TRAIT_SALT = 0x6a09e667;
const SCRAMBLE_FIRST = 0x85ebca6b;
const SCRAMBLE_SECOND = 0xc2b2ae35;
/** Three draws of this many bits are averaged: one draw makes the ends as common as the middle. */
const DRAW_BITS = 10;
const DRAW_MASK = (1 << DRAW_BITS) - 1;
export const DRAWS_MOST = 3 * DRAW_MASK;

/** Trait `trait` (or `FRAME`) of the person with look word `look`: from the word alone, which the brain and the drawing both have. */
export function traitOfLook(look: number, trait: number): number {
  return traitDraws(look, trait) / DRAWS_MOST;
}

/** `traitOfLook` in whole draws, 0 to `DRAWS_MOST`: for who asks every frame, since a fraction returned from a call that is not inlined is boxed. */
export function traitDraws(look: number, trait: number): number {
  let hash = (look & LOOK.hashMask) ^ Math.imul(trait + 1, TRAIT_SALT);
  hash = Math.imul(hash ^ (hash >>> 16), SCRAMBLE_FIRST);
  hash = Math.imul(hash ^ (hash >>> 13), SCRAMBLE_SECOND);
  hash ^= hash >>> 16;
  return (hash & DRAW_MASK) + ((hash >>> DRAW_BITS) & DRAW_MASK) + ((hash >>> (2 * DRAW_BITS)) & DRAW_MASK);
}

export function traitOf(state: CityState, resident: number, trait: number): number {
  return traitOfLook(lookOf(state.seed, state.ints, resident * RESIDENT_INT_STRIDE), trait);
}

/** Her neuroticism into `state.jumpy[resident]`, worked out again only when her look word changes: a double returned from a call V8 does not inline is boxed, and walkers that evade or flinch ask every frame. */
export function noteNeuroticism(state: CityState, resident: number): void {
  const look = lookOf(state.seed, state.ints, resident * RESIDENT_INT_STRIDE);
  if (state.jumpyLook[resident] === look) return;
  state.jumpyLook[resident] = look;
  state.jumpy[resident] = traitOfLook(look, TRAIT.neuroticism);
}
