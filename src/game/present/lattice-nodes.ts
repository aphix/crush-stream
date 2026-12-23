import { float, uint, uniform } from "three/tsl";
import type { Node } from "three/webgpu";

/** A uniform that reads `source.value` every frame: the engine's shared knobs (a tier switch) move without a rebuild. */
export function followNumber(source: { value: number }) {
  const follower = uniform(source.value);
  follower.onFrameUpdate(() => {
    follower.value = source.value;
  });
  return follower;
}

/** The two multipliers of the GLSL lattice hashes' rounds, and the span 32 bits cover. */
const FIRST_MULTIPLIER = 0x85ebca6b;
const SECOND_MULTIPLIER = 0xc2b2ae35;
const HASH_SPAN = 4294967296;

/** The 32-bit hash of lattice point (a, b) the GLSL noises share (`uint(a * 7919 + b) ^ salt`, then two multiply and xor-shift rounds); wraps as unsigned arithmetic does. `secondMultiplier`: the second round's, where a GLSL hash has its own. */
export function latticeBits(a: Node<"int">, b: Node<"int">, salt: number, secondMultiplier = SECOND_MULTIPLIER): Node<"uint"> {
  const seeded = uint(a.mul(7919).add(b)).bitXor(uint(salt));
  const first = seeded.mul(uint(FIRST_MULTIPLIER));
  const mixed = first.bitXor(first.shiftRight(uint(13)));
  const second = mixed.mul(uint(secondMultiplier));
  return second.bitXor(second.shiftRight(uint(16)));
}

/** A hash's 32 bits as a float in [0, 1). */
export function unitHash(bits: Node<"uint">): Node<"float"> {
  return float(bits).div(HASH_SPAN);
}
