import { SPECIES } from "../ai/civilians/civilian-constants.ts";

/** A quadruped's build (m): leg length (the hip's height), body, head, ears, snout and tail; `stride` the metres of one whole stride (both pairs of legs) at a walk. */
export type AnimalShape = {
  leg: number;
  legHalf: number;
  legX: number;
  legZ: number;
  bodyLength: number;
  bodyHalfWidth: number;
  bodyHalfHeight: number;
  headHalf: number;
  earHalf: number;
  earHeight: number;
  floppyEars: boolean;
  snout: number;
  tailLength: number;
  tailHalf: number;
  tailLift: number;
  stride: number;
};

/** How far over the back the head's middle is, of `headHalf`. */
export const HEAD_UP = 0.3;

/** A domestic cat (~46 cm of body, ~25 cm at the shoulder, ~0.5 m a stride) and a medium dog (~62 cm of body, ~50 cm at the shoulder, ~0.9 m a stride): tuned by feel on those sizes. */
export const ANIMAL_SHAPES: Readonly<Record<number, AnimalShape>> = {
  [SPECIES.cat]: { leg: 0.17, legHalf: 0.022, legX: 0.045, legZ: 0.15, bodyLength: 0.42, bodyHalfWidth: 0.07, bodyHalfHeight: 0.07, headHalf: 0.06, earHalf: 0.022, earHeight: 0.05, floppyEars: false, snout: 0, tailLength: 0.28, tailHalf: 0.015, tailLift: 1, stride: 0.5 },
  [SPECIES.dog]: { leg: 0.3, legHalf: 0.035, legX: 0.07, legZ: 0.22, bodyLength: 0.62, bodyHalfWidth: 0.11, bodyHalfHeight: 0.1, headHalf: 0.08, earHalf: 0.035, earHeight: 0.1, floppyEars: true, snout: 0.12, tailLength: 0.3, tailHalf: 0.02, tailLift: 0.6, stride: 0.9 },
};
