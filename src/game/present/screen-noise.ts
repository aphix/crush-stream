import { fract, ivec2, screenCoordinate, texture } from "three/tsl";
import type { Node } from "three/webgpu";
import { BLUE_NOISE, BLUE_NOISE_SIZE } from "./blue-noise.ts";

/** The blue noise's 8-bit step: half of it lifts the table's values to their texel centres. */
const NOISE_HALF_STEP = 0.5 / 255;

/** The blue noise (0 to 1) of the pixel being drawn, turned by `phase` each frame. */
export function screenNoise(phase: Node<"float">): Node<"float"> {
  const noiseTable = texture(BLUE_NOISE);
  const grid = ivec2(screenCoordinate.xy.floor().mod(BLUE_NOISE_SIZE));
  return fract(noiseTable.load(grid).r.add(NOISE_HALF_STEP).add(phase));
}
