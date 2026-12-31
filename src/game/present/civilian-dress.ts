import * as THREE from "three";
import { SPECIES } from "../ai/civilians/civilian-constants.ts";
import { LOOK, POLICE_HASH } from "../ai/civilians/civilian-crowd-constants.ts";
import { DARK_HAIRS, DARK_TONE, hairOf, toneOf } from "../ai/civilians/civilian-descent.ts";
import { MARK, WEAR } from "../ai/civilians/civilian-marks.ts";
import type { CrowdPoses } from "../ai/civilians/crowd-poses.ts";
import { HOUSE_CLOTHES, WINTER_WEAR } from "../ai/civilians/winter-wear.ts";
import {
  ATTIRE_DRAWS, ATTIRE_WEAR, ATTIRE, BOOT_COLOURS, GLOVE_COLOURS, CAP_COLOURS, CORD_COLOUR, HOODIE_DRAWS, KNIT_COLOURS, LOOK_FIELD, LOOK_SCRAMBLE, LOUD_ONE_IN, LOUD_TOPS, MOURNING_COLOURS, MOURNING_TIE, MOUSTACHE_DRAWS,
  OPEN_DRAWS, POLO_DRAWS, SCARF_COLOURS, SHADES_DRAWS, SUIT_SHIRTS, SUIT_TROUSERS_WOMAN, TIE_COLOURS, TIELESS_DRAWS, TROUSERS_GAP, UNDER_SHIRTS, WINTER_CAPS, WINTER_COLOURS, WINTER_FRONTS,
} from "./civilian-art-constants.ts";
import { FRONT, GREY_HAIRS, HAIRS, OUTFIT, type DriverLook } from "./driver-look.ts";
import { COP_LOOK } from "./dummy-dress.ts";
import { FACE, FACES } from "./dummy-faces.ts";
import { isUnderAge } from "./dummy-person.ts";

/** The men's faces: the reference's two without a name (the president's and the elder's are people of the course, and the cap man's wears dark glasses). */
const MAN_FACES = [FACE.MAN, FACE.COP] as const;
/** The city's skins (sRGB), fair to dark, one a tone (`toneOf`). */
const SKINS: readonly number[] = [0xcf9f82, 0xc99878, 0xb98867, 0xb48162, 0xb48162, 0xb77e61, 0xad7559, 0xa8744f, 0x98654a, 0x98654a, 0x86563e, 0x7f5039, 0x774a35, 0x6b412e, 0x644030, 0x5a3829];
/** Nobody's hair is grey before this age; until then it is one of the colours before the greys, which are the natural ones (`hairOf`). */
const GREY_FROM = 45;
const UNGREYED = HAIRS.indexOf(GREY_HAIRS[0]!);
const DYED_HAIRS = HAIRS.slice(UNGREYED + GREY_HAIRS.length);
/** Sets a look's skin draw apart from its clothes', and what varies within an attire, the top's colour, winter's and mourning's clothes each apart from all the others: none moves a draw that was there before it. */
const SKIN_SALT = 0x5bd1e995;
const WARDROBE_SALT = 0x3c6ef372;
const COLOUR_SALT = 0x1f83d9ab;
const WINTER_SALT = 0x6a09e667;
const MOURNING_SALT = 0x510e527f;
const BYTE_RANGE = 256;
const BYTE_MAX = 255;
const COLOUR_CHANNELS = 3;
const BITS_PER_CHANNEL = 8;
const CHANNEL_MASK = 0xff;
/** Working-space (linear) value of each sRGB byte: the dummy and the far figure draw the same colour. */
const LINEAR_OF_BYTE = Float32Array.from({ length: BYTE_RANGE }, (_, byte) => new THREE.Color().setRGB(byte / BYTE_MAX, byte / BYTE_MAX, byte / BYTE_MAX, THREE.SRGBColorSpace).r);

type LookField = (typeof LOOK_FIELD)[keyof typeof LOOK_FIELD];

function scrambleLook(look: number): number {
  let bits = Math.imul(look ^ (look >>> LOOK_SCRAMBLE.shiftFirst), LOOK_SCRAMBLE.first);
  bits = Math.imul(bits ^ (bits >>> LOOK_SCRAMBLE.shiftSecond), LOOK_SCRAMBLE.second);
  return (bits ^ (bits >>> LOOK_SCRAMBLE.shiftFirst)) >>> 0;
}

function fieldOf(scrambled: number, field: LookField): number {
  return (scrambled >>> field.shift) & ((1 << field.bits) - 1);
}

function capOf(scrambled: number): number {
  return CAP_COLOURS[fieldOf(scrambled, LOOK_FIELD.shirt) % CAP_COLOURS.length]!;
}

/** Whether `look` is a foot cop's: the one who-hash no civilian has. */
export function isPoliceLook(look: number): boolean {
  return (look & LOOK.hashMask) === POLICE_HASH;
}

/** `out` as row `row` of `poses` is drawn: her clothes, what shows on her, and her age, which her size follows. */
export function dressOfRow(poses: Pick<CrowdPoses, "look" | "colouring" | "marks" | "age">, row: number, out: DriverLook): void {
  const look = poses.look[row]!;
  dressOfPerson(look, poses.colouring[row]!, poses.marks[row]!, poses.age[row]!, out);
  // A cat or a dog wears its coat, which the word has.
  out.species = look >>> LOOK.speciesShift;
}

/** `out` as a person of look `look` and `age` years is drawn, with what shows on her: `dressOfLook` in the skin and hair she was born with (`colouring`; 0: those the look draws), but no child has a moustache or dyed hair and only the old are grey. */
export function dressOfPerson(look: number, colouring: number, marks: number, age: number, out: DriverLook): void {
  const attire = dressOfLook(look, out, (marks & WEAR.crew) !== 0);
  out.marks = marks;
  out.age = age;
  const young = isUnderAge(out);
  if (young) out.mustache = false;
  // In bed and at her own table she has none of the clothes she goes out in.
  const isOut = (marks & HOUSE_CLOTHES) === 0;
  const mourns = isOut && (marks & (MARK.mourning | WEAR.funeral)) !== 0;
  if (mourns) mourn(look, !young && (marks & WEAR.funeral) !== 0, out);
  else if (!young) vary(look, attire, out);
  if (isOut && (marks & WINTER_WEAR) !== 0) wrapUp(look, attire, mourns, out);
  if (colouring !== 0) out.skin = SKINS[toneOf(colouring)]!;
  // A scarf in a coat's collar of nearly her skin's colour looks like a bare chest.
  if (!mourns && out.front === FRONT.COAT && out.accent !== undefined) out.accent = apartFrom(skinOfLook(out), SCARF_COLOURS, SCARF_COLOURS.indexOf(out.accent) + 1, out.accent);
  const isGrey = GREY_HAIRS.includes(out.hair);
  if (colouring === 0) {
    if (isGrey && age < GREY_FROM) out.hair = HAIRS[(look & LOOK.hashMask) % UNGREYED]!;
    return;
  }
  if (isGrey ? age < GREY_FROM : young || !DYED_HAIRS.includes(out.hair)) out.hair = HAIRS[hairOf(colouring)]!;
}

/** What sets `out`, a grown-up dressed in `attire` by her look, apart from the others in it: a suit's tie and shirt, a top's front. From her look alone, so it is hers near, far, thrown and at the wheel, on every machine. A uniform, scrubs and a rider's jacket stay as they are, and so does a woman's own top. */
function vary(look: number, attire: number, out: DriverLook): void {
  const draws = scrambleLook(look ^ WARDROBE_SALT);
  const first = draws & 15;
  const second = (draws >>> 4) & 15;
  const third = (draws >>> 8) & 7;
  if (out.outfit === OUTFIT.SUIT) {
    out.accent = SUIT_SHIRTS[first % SUIT_SHIRTS.length]!;
    out.tie = third < TIELESS_DRAWS ? null : TIE_COLOURS[second % TIE_COLOURS.length]!;
    return;
  }
  if ((attire !== ATTIRE.CASUAL && attire !== ATTIRE.HOODIE) || (out.outfit !== OUTFIT.TEE && out.outfit !== OUTFIT.LONG_SLEEVE)) return;
  if (out.outfit === OUTFIT.TEE) out.front = first < POLO_DRAWS ? FRONT.POLO : FRONT.PLAIN;
  else out.front = first < HOODIE_DRAWS ? FRONT.HOODIE : first < HOODIE_DRAWS + OPEN_DRAWS ? FRONT.OPEN : FRONT.PLAIN;
  if (out.front === FRONT.OPEN) out.accent = otherThan(out.shirt, UNDER_SHIRTS, second);
  else if (out.front === FRONT.HOODIE) out.accent = CORD_COLOUR;
}

/** The colour of `colours` that `draw` picks, or the next one that is not `taken`. */
function otherThan(taken: number, colours: readonly number[], draw: number): number {
  const picked = colours[draw % colours.length]!;
  return picked === taken ? colours.find((colour) => colour !== taken)! : picked;
}

/**
 * The dark clothes of a mourner in place of her own colours: charcoal, black or navy, no arms or legs bare, no cap. To a funeral itself (`formal`: a grown-up on the day of one) everybody goes in a suit, with a dark tie.
 * A uniform stays.
 */
function mourn(look: number, formal: boolean, out: DriverLook): void {
  if (out.outfit === OUTFIT.UNIFORM) return;
  const draws = scrambleLook(look ^ MOURNING_SALT);
  const at = draws % MOURNING_COLOURS.length;
  if (formal) out.outfit = OUTFIT.SUIT;
  else if (out.outfit !== OUTFIT.SUIT) out.outfit = OUTFIT.LONG_SLEEVE;
  out.shirt = MOURNING_COLOURS[at]!;
  out.pants = out.outfit === OUTFIT.SUIT && !out.woman ? out.shirt : MOURNING_COLOURS[(at + 1 + ((draws >>> 8) & 1)) % MOURNING_COLOURS.length]!;
  out.hat = null;
  if (out.outfit === OUTFIT.SUIT) out.tie = MOURNING_TIE;
}

/**
 * What she has on over everything in the cold: a coat with a scarf in its collar, a hoodie or a zipped jacket, buttoned or zipped to the neck, in a dark colour of winter's (a rider's jacket and the crew's scrubs keep
 * theirs, a mourner's stay dark), over long trousers of another colour; gloves for half the people, a knitted cap for about as many, dark boots. Every other grown-up in a suit has a coat over it, the rest go as they are but for the gloves.
 * A uniform stays.
 */
function wrapUp(look: number, attire: number, mourns: boolean, out: DriverLook): void {
  if (out.outfit === OUTFIT.UNIFORM) return;
  const draws = scrambleLook(look ^ WINTER_SALT);
  out.gloves = (draws & 1) === 0;
  // A child whose look drew a suit is drawn in a plain long top: she needs a coat as the other children do.
  const suited = out.outfit === OUTFIT.SUIT && !isUnderAge(out);
  if (suited && ((draws >>> 4) & 1) === 0) return;
  const over = WINTER_FRONTS[(draws >>> 5) & 15]!;
  const works = attire === ATTIRE.DELIVERY || attire === ATTIRE.SCRUBS;
  out.outfit = OUTFIT.LONG_SLEEVE;
  out.front = suited || mourns ? FRONT.COAT : over.front;
  if (!works && !mourns) out.shirt = WINTER_COLOURS[(draws >>> 9) % WINTER_COLOURS.length]!;
  if (!mourns && attire !== ATTIRE.SCRUBS) out.pants = apartFrom(out.shirt, ATTIRE_WEAR[ATTIRE.CASUAL]!.trousers, draws >>> 13, out.pants);
  out.accent = mourns ? out.pants : out.front === FRONT.COAT ? SCARF_COLOURS[(draws >>> 16) % SCARF_COLOURS.length]! : over.plain ? undefined : CORD_COLOUR;
  out.tie = undefined;
  out.boots = BOOT_COLOURS[(draws >>> 1) % (out.gloves ? GLOVE_COLOURS : BOOT_COLOURS.length)]!;
  if (mourns || attire === ATTIRE.DELIVERY) return;
  out.knitted = out.hat !== null || (draws >>> 20) % 16 < WINTER_CAPS;
  if (out.knitted) out.hat = KNIT_COLOURS[(draws >>> 24) % KNIT_COLOURS.length]!;
}

/** How far two colours (sRGB) lie apart to the eye: their channels' differences squared, weighted 2, 4 and 3. */
export function colourGap(a: number, b: number): number {
  const red = (a >>> 16) - (b >>> 16);
  const green = ((a >>> 8) & CHANNEL_MASK) - ((b >>> 8) & CHANNEL_MASK);
  const blue = (a & CHANNEL_MASK) - (b & CHANNEL_MASK);
  return 2 * red * red + 4 * green * green + 3 * blue * blue;
}

/** `own` where it is another colour than `top` (`TROUSERS_GAP`), else the first of `colours` from place `draw` on that is. */
function apartFrom(top: number, colours: readonly number[], draw: number, own: number): number {
  if (colourGap(top, own) >= TROUSERS_GAP) return own;
  for (let step = 0; step < colours.length; step++) {
    const colour = colours[(draw + step) % colours.length]!;
    if (colourGap(top, colour) >= TROUSERS_GAP) return colour;
  }
  return own;
}

/** The colour of the top look `look` wears of `shirts`: where she has the choice (`free`), now and then a loud one. */
function topOf(look: number, shirts: readonly number[], free: boolean): number {
  const draws = scrambleLook(look ^ COLOUR_SALT);
  const colours = free && draws % LOUD_ONE_IN === 0 ? LOUD_TOPS : shirts;
  return colours[(draws >>> 12) % colours.length]!;
}

/** `out` dressed as crowd look `look` says: build (the look's own woman bit), today's clothes, hair, cap, face; the same look always dresses the same. Returns the attire the look drew, or for one of the ambulance's `crew` her scrubs. */
export function dressOfLook(look: number, out: DriverLook, crew = false): number {
  out.species = SPECIES.person;
  out.tie = undefined;
  out.accent = undefined;
  out.front = undefined;
  out.gloves = undefined;
  out.knitted = undefined;
  out.boots = undefined;
  if (isPoliceLook(look)) return dressPolice(look, out);
  const scrambled = scrambleLook(look);
  const attire = crew ? ATTIRE.SCRUBS : ATTIRE_DRAWS[fieldOf(scrambled, LOOK_FIELD.attire)]!;
  const skin = (scrambleLook(look ^ SKIN_SALT) >>> 16) % SKINS.length;
  const hairs = skin < DARK_TONE ? HAIRS.length : DARK_HAIRS;
  const wear = ATTIRE_WEAR[attire]!;
  const woman = ((look >>> LOOK.womanShift) & 1) === 1;
  const shirt = topOf(look, wear.shirts, attire === ATTIRE.CASUAL || attire === ATTIRE.HOODIE);
  const trousers = attire === ATTIRE.SUIT && woman ? SUIT_TROUSERS_WOMAN : wear.trousers;
  const drawn = fieldOf(scrambled, LOOK_FIELD.trousers);
  const capped = fieldOf(scrambled, LOOK_FIELD.cap) < wear.capSixteenths;
  out.woman = woman;
  out.outfit = woman ? wear.outfitWoman : wear.outfitMan;
  out.shirt = shirt;
  out.pants = trousers.length === 0 ? shirt : apartFrom(shirt, trousers, drawn, trousers[drawn % trousers.length]!);
  out.hair = HAIRS[fieldOf(scrambled, LOOK_FIELD.hair) % hairs]!;
  out.hat = capped ? (attire === ATTIRE.DELIVERY ? shirt : capOf(scrambled)) : null;
  out.mustache = !woman && fieldOf(scrambled, LOOK_FIELD.moustache) < MOUSTACHE_DRAWS;
  out.shades = attire !== ATTIRE.SCRUBS && fieldOf(scrambled, LOOK_FIELD.shades) < SHADES_DRAWS;
  out.face = woman ? FACE.WOMAN : MAN_FACES[fieldOf(scrambled, LOOK_FIELD.face) % MAN_FACES.length]!;
  out.who = look;
  out.skin = SKINS[skin]!;
  return attire;
}

/** The uniformed division's look (`COP_LOOK`) in the build the look word says; the dummy wears its own uniform garment for a police look (`isPoliceLook`). */
function dressPolice(look: number, out: DriverLook): number {
  const woman = ((look >>> LOOK.womanShift) & 1) === 1;
  out.woman = woman;
  out.outfit = COP_LOOK.outfit;
  out.shirt = COP_LOOK.shirt;
  out.pants = COP_LOOK.pants;
  out.hair = COP_LOOK.hair;
  out.hat = null;
  out.mustache = false;
  out.shades = false;
  out.face = woman ? FACE.WOMAN : FACE.COP;
  out.who = look;
  out.skin = undefined;
  return ATTIRE.SUIT;
}

/** The skin (sRGB) a dressed face shows. */
export function skinOfLook(look: DriverLook): number {
  // A player's saved look names no face: he has the one `dressRow` gives him close by.
  return look.skin ?? FACES[look.face ?? (look.woman ? FACE.WOMAN : FACE.MAN)]!.skin;
}

/** sRGB colour `hex` as linear red, green and blue written at `target[at ..]`. */
export function writeLinearColour(hex: number, target: Float32Array, at: number): void {
  for (let channel = 0; channel < COLOUR_CHANNELS; channel++) {
    target[at + channel] = LINEAR_OF_BYTE[(hex >>> (BITS_PER_CHANNEL * (COLOUR_CHANNELS - 1 - channel))) & CHANNEL_MASK]!;
  }
}
