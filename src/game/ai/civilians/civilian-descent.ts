import { BACKGROUND_ROWS, FAMILY_NAMES, FEMALE_NAMES, MALE_NAMES } from "./civilian-backgrounds.ts";
import { GENDER, STREAM } from "./civilian-constants.ts";
import { residentDraws } from "./civilian-draws.ts";

/**
 * What a person has by birth, in one number: her family's background (`BACKGROUND`) over the low byte, and in that byte her colouring, 1 + skin tone times `NATURAL_HAIRS` + natural hair. 0: nobody's (an animal's).
 */
const COLOURING_RANGE = 256;
const SKIN_TONES = 16;
const NATURAL_HAIRS = 14;
/** From this skin tone on natural hair is one of the first `DARK_HAIRS`, black to brown. */
export const DARK_TONE = 8;
export const DARK_HAIRS = 8;
export const DESCENT_MOST = BACKGROUND_ROWS.length * COLOURING_RANGE - 1;

export function descentOf(background: number, tone: number, hair: number): number {
  return background * COLOURING_RANGE + 1 + tone * NATURAL_HAIRS + (tone < DARK_TONE ? hair : Math.min(hair, DARK_HAIRS - 1));
}

const backgroundOf = (descent: number): number => Math.floor(descent / COLOURING_RANGE);

/** The byte of a descent that the drawing reads. */
export function colouringOf(descent: number): number {
  return descent % COLOURING_RANGE;
}

/** The steps of a colouring (or a whole descent) on the two scales. */
export function toneOf(colouring: number): number {
  return Math.floor((colouringOf(colouring) - 1) / NATURAL_HAIRS);
}

export function hairOf(colouring: number): number {
  return (colouringOf(colouring) - 1) % NATURAL_HAIRS;
}

/** One person in ten is as fair or as dark as anybody in the city, whatever is usual in the family. */
const ANY_TONE_SHARE = 0.1;
/** The share of couples who met among their own; the rest met as strangers do. */
const ALIKE_COUPLES = 0.6;

const NAMES_OF = BACKGROUND_ROWS.map(({ women, men, families }) => ({
  women: women.map((name) => FEMALE_NAMES.indexOf(name)),
  men: men.map((name) => MALE_NAMES.indexOf(name)),
  families: families.map((name) => FAMILY_NAMES.indexOf(name)),
}));

/** The draws of who is born, moves in or lives in slot `resident` from game day `day` on: apart from every other draw, so that no other hangs on a background. */
export function descentDraws(seed: number, resident: number, day: number): () => number {
  return residentDraws(seed, resident, STREAM.descent, day);
}

function stepWithin(first: number, last: number, draw: () => number): number {
  return first + Math.floor(draw() * (last - first + 1));
}

function drawBackground(draw: () => number): number {
  let left = draw();
  for (let at = 0; at < BACKGROUND_ROWS.length - 1; at++) {
    left -= BACKGROUND_ROWS[at]!.ofCity;
    if (left < 0) return at;
  }
  return BACKGROUND_ROWS.length - 1;
}

/** Somebody whose parents the city does not know; `partner`: the descent of the one she lives with as a couple. */
export function drawDescent(draw: () => number, partner: number | null = null): number {
  const own = drawBackground(draw);
  const background = partner !== null && draw() < ALIKE_COUPLES ? backgroundOf(partner) : own;
  const { tones, hairs } = BACKGROUND_ROWS[background]!;
  const tone = draw() < ANY_TONE_SHARE ? stepWithin(0, SKIN_TONES - 1, draw) : stepWithin(tones[0], tones[1], draw);
  return descentOf(background, tone, stepWithin(hairs[0], hairs[1], draw));
}

/** The child of `mother` and `father` (0: not known, it takes after her): of one's background, its skin and hair between theirs, or one step outside by a small draw of its own. */
export function childDescent(mother: number, father: number, draw: () => number): number {
  const other = father === 0 ? mother : father;
  const background = backgroundOf(draw() < 0.5 ? mother : other);
  // Most children are near the middle of their parents.
  const towardFather = (draw() + draw()) / 2;
  const between = (hers: number, his: number, steps: number): number => Math.max(0, Math.min(steps - 1, Math.round(hers + (his - hers) * towardFather + 2 * draw() - 1)));
  return descentOf(background, between(toneOf(mother), toneOf(other), SKIN_TONES), between(hairOf(mother), hairOf(other), NATURAL_HAIRS));
}

export function drawFirstName(descent: number, gender: number, draw: () => number): number {
  const { women, men } = NAMES_OF[backgroundOf(descent)]!;
  const names = gender === GENDER.female ? women : men;
  return names[Math.floor(draw() * names.length)]!;
}

export function drawFamilyName(descent: number, draw: () => number): number {
  const { families } = NAMES_OF[backgroundOf(descent)]!;
  return families[Math.floor(draw() * families.length)]!;
}
