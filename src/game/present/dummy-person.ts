import * as THREE from "three";
import { ADULT_AGE } from "../ai/civilians/civilian-ages.ts";
import type { DriverLook } from "./driver-look.ts";
import { CAPPED, FACE_AT, FLAGS_AT, PALETTE_AT, PERSON_AT, ROLE, smooth } from "./dummy-rig.ts";

/**
 * A drawn person: her build, age and marks from the crowd's marks word, her face from her look number. Weight and strength are sixteenths, stored
 * exclusive-or 8 so 0 is the usual build; age is a band exclusive-or 3 (a plain adult); the single bits are what shows on skin and clothes.
 */
const BUILD_LEVELS = 16;
const BUILD_MASK = BUILD_LEVELS - 1;
const USUAL_BUILD = 8;
const STRENGTH_SHIFT = 4;
const DRUNK_SHIFT = 8;
const DRUNK_MOST = 7;
const AGE_SHIFT = 11;
const AGE_MASK = 7;
const ADULT_BAND = 3;
const SPIRITS_SHIFT = 14;
export const MARK = { blackEye: 1 << 16, bandage: 1 << 17, plaster: 1 << 18, mourning: 1 << 19, expecting: 1 << 20, paint: 1 << 21 } as const;
/** The row's own bit over the marks word: her struck eye and wrapped arm are the -x ones. */
const STRUCK_LEFT = 1 << 22;
const WORD_MASK = STRUCK_LEFT - 1;

/** The years each age band starts at, and where the last ends: a person stands somewhere in hers. */
const BAND_FROM = [3, 6, 12, 18, 50, 65, 75, 85, 93] as const;
/** Lines and grey hair begin here (years) and are whole at the second. */
const GREYING = [42, 74] as const;
const GREY_HAIR = 0xb9b7b2;
/** The most weight and the strength the plain body of somebody under age is drawn with (0 to 1): no belly, no broad chest or shoulders. */
const YOUNG_WEIGHT = USUAL_BUILD / BUILD_LEVELS;
const YOUNG_STRENGTH = 0;

/** Eyes (sRGB), darkest first: a dark skin draws from the first two alone. */
const EYES = [0x3a2114, 0x54331b, 0x54331b, 0x75592f, 0x62714d, 0x6488a3, 0x6488a3, 0x7f8b92] as const;
const DARK_EYES = 2;
/** A skin whose red (linear) is under this is a dark one. */
const DARK_SKIN_RED = 0.24;
/** Bare lips against the skin round them (linear, a channel each), and the lipsticks (sRGB). */
const LIP_OF_SKIN = [0.9, 0.52, 0.64] as const;
const LIPSTICKS = [0xa83a40, 0xb8606c, 0x82324a, 0xaa5b4c] as const;
/** Shares of the grown men with a clean chin and with stubble (the rest are bearded), and of the grown women without make-up. */
const CLEAN_SHAVEN = 0.5;
const STUBBLED = 0.8;
const BARE_FACED = 0.4;
/** The share of people with freckles. */
const FRECKLED = 0.25;

/** What a person's look number is drawn for, one stream each. */
const DRAW = { brow: 0, lips: 1, nose: 2, stubble: 3, eyes: 4, freckles: 5, makeup: 6, lipstick: 7, years: 8, grey: 9, side: 10 } as const;

const HAIR_ROLES = [ROLE.HAIR, ROLE.LOCKS, ROLE.MUSTACHE] as const;

const _colour = new THREE.Color();
const _other = new THREE.Color();

/** A draw in [0, 1) from who a person is. */
function drawOf(who: number, stream: number): number {
  let bits = Math.imul(who ^ Math.imul(stream + 1, 0x9e3779b9), 0x7feb352d);
  bits = Math.imul(bits ^ (bits >>> 15), 0x846ca68b);
  return ((bits ^ (bits >>> 16)) >>> 0) / 4294967296;
}

/** How drunk a marks word says she is (0 to 1). */
export const drunkOf = (word: number): number => ((word >>> DRUNK_SHIFT) & DRUNK_MOST) / DRUNK_MOST;

function stubbleOf(who: number): number {
  const draw = drawOf(who, DRAW.stubble);
  if (draw < CLEAN_SHAVEN) return 0;
  return draw < STUBBLED ? 0.3 + 0.25 * ((draw - CLEAN_SHAVEN) / (STUBBLED - CLEAN_SHAVEN)) : 0.75 + 0.25 * ((draw - STUBBLED) / (1 - STUBBLED));
}

/** Her hair in the row at `at` gone `share` of the way to grey; a cap over it (the hair role's colour) keeps its own. */
function greyHair(rows: Float32Array, at: number, share: number): void {
  const capped = (rows[at + FLAGS_AT * 4]! & CAPPED) !== 0;
  _other.setHex(GREY_HAIR);
  for (let k = capped ? 1 : 0; k < HAIR_ROLES.length; k++) {
    const colour = at + (PALETTE_AT + HAIR_ROLES[k]!) * 4;
    _colour.fromArray(rows, colour).lerp(_other, share).toArray(rows, colour);
  }
}

/** Whether whoever wears `look` is under age, and so has the plain body and plain clothes: her years or the crowd's marks say so, either alone, or a look that lost one of them would be drawn grown up. */
export function isUnderAge(look: DriverLook): boolean {
  return (look.age !== undefined && look.age < ADULT_AGE) || ((((look.marks ?? 0) >>> AGE_SHIFT) & AGE_MASK) ^ ADULT_BAND) < ADULT_BAND;
}

/** Writes the person's texels of a dressed row (`dressRow` before it): her build and marks, then her face, all of it from `look.marks` and `look.who`. */
export function writePerson(rows: Float32Array, at: number, look: DriverLook): void {
  const word = (look.marks ?? 0) & WORD_MASK;
  const who = look.who ?? look.face ?? 0;
  const band = ((word >>> AGE_SHIFT) & AGE_MASK) ^ ADULT_BAND;
  const young = isUnderAge(look);
  const drawnYears = Math.floor(BAND_FROM[band]! + (BAND_FROM[band + 1]! - BAND_FROM[band]!) * drawOf(who, DRAW.years));
  const years = young ? Math.min(look.age ?? drawnYears, ADULT_AGE - 1) : drawnYears;
  const weight = ((word & BUILD_MASK) ^ USUAL_BUILD) / BUILD_LEVELS;
  const person = at + PERSON_AT * 4;
  rows[person] = young ? Math.min(weight, YOUNG_WEIGHT) : weight;
  rows[person + 1] = young ? YOUNG_STRENGTH : (((word >>> STRENGTH_SHIFT) & BUILD_MASK) ^ USUAL_BUILD) / BUILD_LEVELS;
  rows[person + 2] = years;
  rows[person + 3] = word | (drawOf(who, DRAW.side) < 0.5 ? STRUCK_LEFT : 0);

  const face = at + FACE_AT * 4;
  rows[face] = drawOf(who, DRAW.brow);
  rows[face + 1] = drawOf(who, DRAW.lips);
  rows[face + 2] = drawOf(who, DRAW.nose);
  rows[face + 3] = look.woman || young ? 0 : stubbleOf(who);
  const skin = at + (PALETTE_AT + ROLE.SKIN) * 4;
  const eyes = rows[skin]! < DARK_SKIN_RED ? DARK_EYES : EYES.length;
  _colour.setHex(EYES[Math.floor(drawOf(who, DRAW.eyes) * eyes)]!).toArray(rows, face + 4);
  rows[face + 7] = Math.max(0, 1 - drawOf(who, DRAW.freckles) / FRECKLED);
  const makeup = look.woman && !young ? Math.max(0, (drawOf(who, DRAW.makeup) - BARE_FACED) / (1 - BARE_FACED)) : 0;
  _colour.setRGB(rows[skin]! * LIP_OF_SKIN[0], rows[skin + 1]! * LIP_OF_SKIN[1], rows[skin + 2]! * LIP_OF_SKIN[2]);
  _other.setHex(LIPSTICKS[Math.floor(drawOf(who, DRAW.lipstick) * LIPSTICKS.length)]!);
  _colour.lerp(_other, 0.85 * makeup).toArray(rows, face + 8);
  rows[face + 11] = makeup;

  greyHair(rows, at, smooth(GREYING[0], GREYING[1], years) * (0.4 + 0.6 * drawOf(who, DRAW.grey)));
}

/** The marks word's fields where `word` (int) is in scope, in GLSL. */
export const DRUNK_GLSL = `(float((word >> ${DRUNK_SHIFT}) & ${DRUNK_MOST}) / ${DRUNK_MOST}.0)`;
/** 1 in high spirits, -1 in low ones. */
export const SPIRITS_GLSL = `(float((word >> ${SPIRITS_SHIFT + 1}) & 1) - float((word >> ${SPIRITS_SHIFT}) & 1))`;
/** -1 where her struck eye and wrapped arm are the -x ones, else 1. */
export const STRUCK_SIDE_GLSL = `((word & ${STRUCK_LEFT}) != 0 ? -1.0 : 1.0)`;

/**
 * Her own nose, moved about its tip's height (`his`, `hers`, m) as a bell `out` by `up` (m): by her nose's draw wider or narrower (this share of its width, either way), and by another
 * of its digits longer or shorter (m, forward and down, either way). A child's is smaller, narrower and turned up, an old one's hangs.
 */
const NOSE = { his: 1.592, hers: 1.582, out: 0.024, up: 0.017, breadth: 0.21, narrowChild: 0.25, digit: 13, proud: 0.0022, hang: 0.0022, childBack: 0.004, childUp: 0.002, elderDown: 0.0015 } as const;

/** A plaster cast stands this far (m) off the arm, but for its ends. */
const CAST_THICK = 0.004;

/**
 * Somebody under age has the man's plain body without his chest: its front (whole from `wholeFromZ` on) goes forward by two bells `aside` and `up` (m, at rest), as `wide` and `tall`: the first sinks his
 * muscles, the second fills the edge under them. Fitted to leave the smoothest surface.
 */
const YOUNG_CHEST = {
  until: ADULT_AGE - 0.5,
  wholeFromZ: 0.05,
  bells: [
    { forward: -0.022, aside: 0.083, up: 1.296, wide: 0.068, tall: 0.068 },
    { forward: 0.0216, aside: 0.12, up: 1.2, wide: 0.045, tall: 0.07 },
  ],
} as const;

/** What the node graphs (`dummy-body-nodes.ts`, `dummy-paint-nodes.ts`) read of the marks word's fields and of the cast. */
export const PERSON_LOOK = { drunkShift: DRUNK_SHIFT, drunkMost: DRUNK_MOST, spiritsShift: SPIRITS_SHIFT, struckLeft: STRUCK_LEFT, castThick: CAST_THICK, nose: NOSE, youngChest: YOUNG_CHEST } as const;

/**
 * Moves a rest vertex for this person (`personOf`): weight and strength 0.5 leave the body where the builds put it. Clothes take the same move as the
 * skin under them. The torso thickens about its middle and each leg about its own, mixed by the leg's share of the vertex, so chest to thigh is one curve.
 */
export const PERSON_SHAPE = /* glsl */ `
float personBell(float d, float r) { return exp(-(d * d) / (r * r)); }
float personArm(int bone) { return float(bone >= 2 && bone <= 5); }
float personLeg(int bone) { return float(bone >= 6 && bone <= 11); }
/** One bell of a child's chest (YOUNG_CHEST) at a rest point: how it slopes in x and y, and how far forward it is. */
vec3 youngBell(vec3 p, float forward, vec2 middle, vec2 size) {
  vec2 off = vec2(abs(p.x), p.y) - middle;
  float z = forward * personBell(off.x, size.x) * personBell(off.y, size.y);
  return vec3(-2.0 * off / (size * size) * vec2(p.x < 0.0 ? -1.0 : 1.0, 1.0), 1.0) * z;
}
/** How far a rest point of somebody under age goes forward, in z; in x and y how that slopes, which its normal turns by. */
vec3 youngChest(vec3 p) {
  if (dollTexel(${PERSON_AT}).z > ${YOUNG_CHEST.until.toFixed(1)}) return vec3(0.0);
  return smoothstep(0.0, ${YOUNG_CHEST.wholeFromZ}, p.z) * (${YOUNG_CHEST.bells.map(({ forward, aside, up, wide, tall }) => `youngBell(p, ${forward}, vec2(${aside}, ${up}), vec2(${wide}, ${tall}))`).join(" + ")});
}
vec3 personOf(vec3 p, vec3 n, int role, int a, int b, float w, float wrapped, bool woman) {
  vec4 person = dollTexel(${PERSON_AT});
  int word = int(person.w + 0.5);
  float dw = person.x - 0.5;
  float ds = person.y - 0.5;
  float child = 1.0 - smoothstep(6.0, 18.0, person.z);
  float elder = smoothstep(65.0, 85.0, person.z);
  float armShare = mix(personArm(a), personArm(b), w);
  float legShare = mix(personLeg(a), personLeg(b), w);
  float headShare = mix(float(a == 1), float(b == 1), w);
  float side = p.x < 0.0 ? -1.0 : 1.0;
  float ax = abs(p.x);
  vec3 o = p;
  float fromArm = abs(armShare - 0.5) * 2.0;
  float fromPit = smoothstep(0.02, 0.08, length(vec2(ax - 0.17, p.y - 1.22)));
  if (armShare < 0.5) {
    float trunk = 1.0 - smoothstep(1.36, 1.48, p.y);
    float waist = smoothstep(0.98, 1.05, p.y) * (1.0 - smoothstep(1.1, 1.18, p.y));
    vec2 girth = p.xz * (0.3 * dw * trunk - 0.08 * ds * waist) * fromPit * fromArm;
    vec2 thigh = vec2(p.x - side * 0.09, p.z) * 0.46 * dw * smoothstep(0.08, 0.6, p.y);
    o.xz += mix(girth, thigh, legShare);
    float shoulder = smoothstep(1.32, 1.4, p.y) * (1.0 - smoothstep(1.46, 1.5, p.y));
    float chest = smoothstep(1.12, 1.22, p.y) * (1.0 - smoothstep(1.3, 1.4, p.y));
    o.x += p.x * ds * fromArm * (0.12 * shoulder + 0.24 * chest);
    o.z += p.z * ds * fromArm * 0.24 * chest;
    float expecting = woman && (word & ${MARK.expecting}) != 0 ? 0.035 : 0.0;
    if (p.z > 0.0) o.z += (0.06 * max(0.0, dw) + expecting) * smoothstep(1.0, 1.12, p.y) * (1.0 - smoothstep(1.2, 1.3, p.y)) * fromArm * (1.0 - legShare);
    if (p.z < -0.02) o.z += max(0.0, dw) * 0.02 * (personBell(p.y - 0.84, 0.035) + personBell(p.y - 1.0, 0.035) - 1.6 * personBell(p.y - 0.92, 0.03));
    o.y -= 0.012 * elder * shoulder * smoothstep(0.08, 0.16, ax);
  } else if (p.y > 0.8 && length(vec2(ax - 0.24, p.z)) < 0.14) {
    float gain = ((0.24 * ds + 0.22 * dw) * fromArm * fromPit - 0.08 * elder) * smoothstep(0.8, 0.9, p.y) * (1.0 - smoothstep(1.3, 1.36, p.y));
    o.xz += vec2(p.x - side * 0.24, p.z) * gain;
  }
  if ((word & ${MARK.plaster}) != 0) o += n * ${CAST_THICK} * wrapped * smoothstep(0.735, 0.765, p.y) * (1.0 - smoothstep(1.0, 1.03, p.y));
  float neck = smoothstep(0.15, 0.6, headShare) * (1.0 - smoothstep(1.49, 1.53, p.y)) * (1.0 - smoothstep(0.07, 0.13, ax));
  o.xz *= 1.0 + (0.22 * ds + 0.16 * dw - 0.16 * elder + 0.06 * child) * neck;
  if (headShare > 0.35 && p.y > 1.48) o = vec3(0.0, 1.5, 0.0) + (o - vec3(0.0, 1.5, 0.0)) * (1.0 + 0.16 * child);
  if (headShare > 0.99 && role == ${ROLE.SKIN}) {
    float eye = personBell(ax - 0.037, 0.02) * personBell(p.y - 1.62, 0.02);
    float brow = personBell(ax - 0.037, 0.03) * personBell(p.y - 1.64, 0.016);
    float cheek = personBell(ax - 0.055, 0.022) * personBell(p.y - 1.58, 0.02);
    float jaw = personBell(ax - 0.055, 0.03) * personBell(p.y - 1.52, 0.018);
    o.z += (-0.008 * eye + 0.005 * (woman ? 0.55 : 1.0) * (1.0 + 0.45 * elder) * brow) + 0.004 * (1.3 * child - 0.8 * elder + dw) * cheek;
    o.x += side * (0.003 * child * cheek + (woman ? -0.002 : 0.003) * (1.0 - 0.4 * elder) * jaw);
    o.y -= 0.004 * elder * personBell(p.x, 0.025) * personBell(p.y - 1.51, 0.012);
    float drawn = dollTexel(${FACE_AT}).z;
    float nose = personBell(p.x, ${NOSE.out}) * personBell(p.y - (woman ? ${NOSE.hers} : ${NOSE.his}), ${NOSE.up});
    float longer = 2.0 * fract(${NOSE.digit}.0 * drawn) - 1.0;
    o.x += p.x * nose * (${NOSE.breadth} * (2.0 * drawn - 1.0) - ${NOSE.narrowChild} * child);
    o.y -= nose * (${NOSE.hang} * longer - ${NOSE.childUp} * child + ${NOSE.elderDown} * elder);
    o.z += nose * (${NOSE.proud} * longer - ${NOSE.childBack} * child);
  }
  return o;
}`;
