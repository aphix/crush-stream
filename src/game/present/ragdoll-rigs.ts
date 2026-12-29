import { SIZE_OF_SPECIES } from "../ai/civilians/crowd-poses.ts";
import { SPECIES } from "../ai/civilians/civilian-constants.ts";
import { ANIMAL_SHAPES, type AnimalShape, HEAD_UP } from "./animal-shapes.ts";
import { type DriverLook, statureOf } from "./driver-look.ts";
import { PERSON, type Rig, rigOf, TOTAL_MASS } from "./ragdoll-body.ts";

/** A hind paw's height (m), and the hair (m) a front leg hangs clear of the trunk it touches. */
const PAW = 0.03;
const CLEAR = 0.005;

/**
 * A cat's or dog's body, of the person's parts and joints: the trunk lies along z, both arms are its front legs, and its hind legs have the person's feet for paws. The lengths are `shape`'s, over the size its weight gives it
 * (`Rig`'s are times `Doll.size`), and one density makes it weigh that.
 */
function fourLegs(species: number, shape: AnimalShape): Rig {
  const { leg, legHalf, legX, legZ, bodyHalfHeight, bodyHalfWidth, headHalf, snout } = shape;
  const front = shape.bodyLength / 2;
  const back = leg + 2 * bodyHalfHeight;
  const knee = (leg + PAW) / 2;
  const parts = [
    { c: [0, leg + bodyHalfHeight, 0], h: [bodyHalfWidth, bodyHalfHeight, front] },
    { c: [0, back + headHalf * HEAD_UP, front + headHalf + CLEAR + snout / 2], h: [headHalf, headHalf, headHalf + snout / 2] },
    ...[-legX, legX].flatMap((x) => [
      { c: [x, leg * 0.75 - CLEAR / 2, legZ], h: [legHalf, leg / 4 - CLEAR / 2, legHalf] },
      { c: [x, leg / 4, legZ], h: [legHalf, leg / 4, legHalf] },
    ]),
    ...[-legX, legX].flatMap((x) => [
      { c: [x, (leg + knee) / 2, -legZ], h: [legHalf, (leg - knee) / 2, legHalf] },
      { c: [x, (knee + PAW) / 2, -legZ], h: [legHalf, (knee - PAW) / 2, legHalf] },
    ]),
    ...[-legX, legX].map((x) => ({ c: [x, PAW / 2, -legZ + legHalf / 4], h: [legHalf, PAW / 2, legHalf] })),
  ];
  const points = [
    [0, back, front],
    [-legX, leg, legZ],
    [-legX, leg / 2, legZ],
    [legX, leg, legZ],
    [legX, leg / 2, legZ],
    [-legX, leg, -legZ],
    [-legX, knee, -legZ],
    [legX, leg, -legZ],
    [legX, knee, -legZ],
    [-legX, PAW, -legZ],
    [legX, PAW, -legZ],
  ];
  const size = SIZE_OF_SPECIES[species]!;
  const inSizes = (m: readonly number[]): [number, number, number] => [m[0]! / size, m[1]! / size, m[2]! / size];
  const sized = parts.map(({ c, h }) => ({ c: inSizes(c), h: inSizes(h) }));
  const density = TOTAL_MASS / sized.reduce((sum, { h }) => sum + 8 * h[0] * h[1] * h[2], 0);
  return rigOf(species, sized, PERSON.joints.map(([a, b], j) => [a, b, ...inSizes(points[j]!)] as const), () => density);
}

/** Whose body a dummy has, by `SPECIES`. */
export const RIGS: readonly Rig[] = [PERSON, fourLegs(SPECIES.cat, ANIMAL_SHAPES[SPECIES.cat]!), fourLegs(SPECIES.dog, ANIMAL_SHAPES[SPECIES.dog]!)];

/** Whose body whoever wears `look` has. */
export function rigOfLook(look: DriverLook): Rig {
  return RIGS[look.species ?? SPECIES.person]!;
}

/** How high (m) the torso's middle of whoever wears `look` stands over the feet. */
export function torsoOver(look: DriverLook): number {
  return rigOfLook(look).parts[0]!.c[1] * statureOf(look);
}
