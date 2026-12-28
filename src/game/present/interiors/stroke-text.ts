import type * as THREE from "three";
import { part } from "./kit-parts.ts";

/** A character's strokes in its own box, one wide and one high: from x, from y, to x, to y, each level or upright. */
const STROKES: Readonly<Record<string, readonly (readonly [number, number, number, number])[]>> = {
  T: [[0, 1, 1, 1], [0.5, 0, 0.5, 1]],
  H: [[0, 0, 0, 1], [1, 0, 1, 1], [0, 0.5, 1, 0.5]],
  E: [[0, 0, 0, 1], [0, 0, 1, 0], [0, 0.5, 0.8, 0.5], [0, 1, 1, 1]],
  P: [[0, 0, 0, 1], [0, 1, 1, 1], [1, 0.5, 1, 1], [0, 0.5, 1, 0.5]],
  I: [[0.5, 0, 0.5, 1]],
  1: [[0.5, 0, 0.5, 1]],
  2: [[0, 1, 1, 1], [1, 0.5, 1, 1], [0, 0.5, 1, 0.5], [0, 0, 0, 0.5], [0, 0, 1, 0]],
  3: [[0, 1, 1, 1], [1, 0, 1, 1], [0, 0.5, 1, 0.5], [0, 0, 1, 0]],
  4: [[0, 0.5, 0, 1], [1, 0, 1, 1], [0, 0.5, 1, 0.5]],
  5: [[0, 1, 1, 1], [0, 0.5, 0, 1], [0, 0.5, 1, 0.5], [1, 0, 1, 0.5], [0, 0, 1, 0]],
  6: [[0, 1, 1, 1], [0, 0, 0, 1], [0, 0.5, 1, 0.5], [1, 0, 1, 0.5], [0, 0, 1, 0]],
};
/** A character fills this share of its place in the line. */
const FILL = 0.68;

/** `text` in square strokes `thick` m thick, `width` m long and `height` m high from the piece's base, read from its front (+x) with its face at `x`; a space or a character without strokes is left blank. */
export function strokeText(text: string, width: number, height: number, thick: number, x: number): THREE.BufferGeometry[] {
  const pitch = width / text.length;
  const wide = pitch * FILL;
  // Whoever reads it looks along -x: her right is -z.
  return [...text].flatMap((character, at) => {
    const left = width / 2 - at * pitch - (pitch - wide) / 2;
    return (STROKES[character] ?? []).map(([x0, y0, x1, y1]) => part(thick, (y1 - y0) * height + thick, (x1 - x0) * wide + thick, x, y0 * height, left - ((x0 + x1) / 2) * wide));
  });
}
