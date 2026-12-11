import { uint, uniform } from "three/tsl";
import type { Node } from "three/webgpu";

/** A uniform that reads `source.value` every frame: the engine's shared knobs (a tier switch) move without a rebuild. */
export function followNumber(source: { value: number }) {
  const follower = uniform(source.value);
  follower.onFrameUpdate(() => {
    follower.value = source.value;
  });
  return follower;
}

/** The 32-bit hash of lattice point (a, b) the GLSL noises share (`uint(a * 7919 + b) ^ salt`, then two multiply and xor-shift rounds); wraps as unsigned arithmetic does. */
export function latticeBits(a: Node<"int">, b: Node<"int">, salt: number, firstMultiplier: number, secondMultiplier: number): Node<"uint"> {
  const seeded = uint(a.mul(7919).add(b)).bitXor(uint(salt));
  const first = seeded.mul(uint(firstMultiplier));
  const mixed = first.bitXor(first.shiftRight(uint(13)));
  const second = mixed.mul(uint(secondMultiplier));
  return second.bitXor(second.shiftRight(uint(16)));
}
