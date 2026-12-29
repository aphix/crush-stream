import * as THREE from "three";
import { SPECIES } from "../ai/civilians/civilian-constants.ts";
import { LOOK, POLICE_HASH } from "../ai/civilians/civilian-crowd-constants.ts";
import { DARK_HAIRS, DARK_TONE, hairOf, toneOf } from "../ai/civilians/civilian-descent.ts";
import type { CrowdPoses } from "../ai/civilians/crowd-poses.ts";
import { WINTER_WEAR } from "../ai/civilians/winter-wear.ts";
import { ATTIRE_DRAWS, ATTIRE_WEAR, ATTIRE, CAP_COLOURS, LOOK_FIELD, LOOK_SCRAMBLE, MOUSTACHE_DRAWS, SHADES_DRAWS, WINTER_CAPS, WINTER_COATS } from "./civilian-art-constants.ts";
import { GREY_HAIRS, HAIRS, OUTFIT, type DriverLook } from "./driver-look.ts";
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
/** Sets a look's skin draw apart from its clothes'. */
const SKIN_SALT = 0x5bd1e995;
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
  dressOfLook(look, out);
  out.marks = marks;
  out.age = age;
  const young = isUnderAge(out);
  if (young) out.mustache = false;
  if ((marks & WINTER_WEAR) !== 0) wrapUp(look, young, out);
  const isGrey = GREY_HAIRS.includes(out.hair);
  if (colouring === 0) {
    if (isGrey && age < GREY_FROM) out.hair = HAIRS[(look & LOOK.hashMask) % UNGREYED]!;
    return;
  }
  out.skin = SKINS[toneOf(colouring)]!;
  if (isGrey ? age < GREY_FROM : young || !DYED_HAIRS.includes(out.hair)) out.hair = HAIRS[hairOf(colouring)]!;
}

/** Long sleeves and long trousers over whatever bares arms or legs, in its own colours but for a coat's. */
function wrapUp(look: number, young: boolean, out: DriverLook): void {
  const scrambled = scrambleLook(look);
  const draw = fieldOf(scrambled, LOOK_FIELD.cap);
  const isLight = out.outfit === OUTFIT.TEE || out.outfit === OUTFIT.TOP;
  if (isLight && !young && draw >= (1 << LOOK_FIELD.cap.bits) - WINTER_COATS) {
    const coats = ATTIRE_WEAR[ATTIRE.SUIT]!.shirts;
    out.outfit = OUTFIT.SUIT;
    out.shirt = coats[fieldOf(scrambled, LOOK_FIELD.shirt) % coats.length]!;
    return;
  }
  if (isLight) out.outfit = OUTFIT.LONG_SLEEVE;
  if (out.outfit === OUTFIT.LONG_SLEEVE && draw < WINTER_CAPS) out.hat ??= capOf(scrambled);
}

/** `out` dressed as crowd look `look` says: build (the look's own woman bit), today's clothes, hair, cap, face; the same look always dresses the same. Returns the attire the look drew. */
export function dressOfLook(look: number, out: DriverLook): number {
  out.species = SPECIES.person;
  if (isPoliceLook(look)) return dressPolice(look, out);
  const scrambled = scrambleLook(look);
  const attire = ATTIRE_DRAWS[fieldOf(scrambled, LOOK_FIELD.attire)]!;
  const skin = (scrambleLook(look ^ SKIN_SALT) >>> 16) % SKINS.length;
  const hairs = skin < DARK_TONE ? HAIRS.length : DARK_HAIRS;
  const wear = ATTIRE_WEAR[attire]!;
  const woman = ((look >>> LOOK.womanShift) & 1) === 1;
  const shirt = wear.shirts[fieldOf(scrambled, LOOK_FIELD.shirt) % wear.shirts.length]!;
  const capped = fieldOf(scrambled, LOOK_FIELD.cap) < wear.capSixteenths;
  out.woman = woman;
  out.outfit = woman ? wear.outfitWoman : wear.outfitMan;
  out.shirt = shirt;
  out.pants = wear.trousers.length === 0 ? shirt : wear.trousers[fieldOf(scrambled, LOOK_FIELD.trousers) % wear.trousers.length]!;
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
  return look.skin ?? FACES[look.face!]!.skin;
}

/** sRGB colour `hex` as linear red, green and blue written at `target[at ..]`. */
export function writeLinearColour(hex: number, target: Float32Array, at: number): void {
  for (let channel = 0; channel < COLOUR_CHANNELS; channel++) {
    target[at + channel] = LINEAR_OF_BYTE[(hex >>> (BITS_PER_CHANNEL * (COLOUR_CHANNELS - 1 - channel))) & CHANNEL_MASK]!;
  }
}
