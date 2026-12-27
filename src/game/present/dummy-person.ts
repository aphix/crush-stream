import { hypot2 } from "../kernel/physics-core.js";
import { BUILD, PALETTE_AT, PERSON_AT, ROLE, smooth } from "./dummy-rig.ts";

/**
 * A drawn person read from the crowd's marks word. Weight and strength are sixteenths, stored exclusive-or 8 so 0 is the
 * usual build. Age is a band exclusive-or 3 (a plain adult). The single bits are what shows on skin and clothes.
 */
const BUILD_LEVELS = 16;
const BUILD_MASK = BUILD_LEVELS - 1;
const USUAL_BUILD = 8;
const STRENGTH_SHIFT = 4;
const DRUNK_SHIFT = 8;
const DRUNK_MOST = 7;
const AGE_SHIFT = 11;
const AGE_BANDS = 8;
const ADULT_BAND = 3;
export const MARK = { blackEye: 1 << 16, bandage: 1 << 17, plaster: 1 << 18, mourning: 1 << 19, expecting: 1 << 20 } as const;

/** Years the age bands stand for: under 6, 12, 18, then 50, 65, 75, 85. */
const BAND_YEARS = [4, 9, 15, 30, 55, 70, 80, 88] as const;
const ADULT_YEARS = 30;

/** How far (m) a feature stands off the smooth head: enough to read at arm's length, under the hair and the cap. */
const SOCKET_IN = 0.008;
const BROW_OUT = 0.005;
const LIP_OUT = 0.004;
const CHEEK_OUT = 0.004;
const JAW_OUT = 0.003;
const NECK_SHARE = 0.22;
const WAIST_SHARE = 0.5;
const HIP_SHARE = 0.32;
const SHOULDER_SHARE = 0.28;
const ARM_SHARE = 0.35;
const THIGH_SHARE = 0.24;
const BELLY_OUT = 0.045;
const EXPECTING_OUT = 0.035;
const KNEE_OUT = 0.007;
const HEEL_BACK = 0.006;
const KNUCKLE_OUT = 0.003;
const CHILD_HEAD = 0.16;
const ELDER_DROP = 0.012;

const EYE_Y = 1.62;
const BROW_Y = 1.64;
const NOSE_Y = 1.6;
const LIP_Y = 1.54;
const JAW_Y = 1.52;
const CHEEK_Y = 1.58;
const EYE_X = 0.037;
const NECK_LO = 1.4;
const NECK_HI = 1.51;
const WAIST_LO = 0.98;
const WAIST_HI = 1.22;
const HIP_LO = 0.74;
const HIP_HI = 0.98;
const SHOULDER_LO = 1.32;
const SHOULDER_HI = 1.5;
const ARM_X = 0.24;
const LEG_X = 0.09;
const KNEE_Y = 0.42;
const WRIST_Y = 0.95;
const HAND_X = 0.3;

const HEAD_BONE = 1;
const FOREARM = [3, 5] as const;

function bell(dx: number, dy: number, rx: number, ry: number): number {
  return Math.exp(-((dx * dx) / (rx * rx)) - (dy * dy) / (ry * ry));
}

type PersonRead = { weight: number; strength: number; years: number; drunk: number; marks: number };

/** The marks word as the drawing uses it. A zero word is a plain sober adult of the usual build. */
export function readMarks(word: number): PersonRead {
  const band = ((word >>> AGE_SHIFT) & (AGE_BANDS - 1)) ^ ADULT_BAND;
  return {
    weight: ((word & BUILD_MASK) ^ USUAL_BUILD) / BUILD_LEVELS,
    strength: (((word >>> STRENGTH_SHIFT) & BUILD_MASK) ^ USUAL_BUILD) / BUILD_LEVELS,
    years: BAND_YEARS[band] ?? ADULT_YEARS,
    drunk: ((word >>> DRUNK_SHIFT) & DRUNK_MOST) / DRUNK_MOST,
    marks: word & (MARK.blackEye | MARK.bandage | MARK.plaster | MARK.mourning | MARK.expecting),
  };
}

/** A stable 0..1 from who she is, so noses and lips are not one face copied. */
export function heritageOf(look: number): number {
  return ((look & 0x1fffffff) % 997) / 996;
}

/**
 * Moves one rest vertex for this person. Weight and strength 0.5 leave the body where the builds put it; the face
 * still takes its features, which the smooth head never had. Clothes take the same move as the skin under them.
 */
export function shiftRest(
  x: number,
  y: number,
  z: number,
  role: number,
  boneA: number,
  boneB: number,
  boneW: number,
  woman: boolean,
  weight: number,
  strength: number,
  years: number,
  heritage: number,
  marks: number,
): [number, number, number] {
  const dw = weight - 0.5;
  const ds = strength - 0.5;
  const child = smooth(18, 6, years);
  const elder = smooth(65, 85, years);
  const head = boneA === HEAD_BONE || (boneB === HEAD_BONE && boneW > 0.35);
  const skin = role === ROLE.SKIN;
  const side = x < 0 ? -1 : 1;
  const ax = Math.abs(x);
  let ox = x;
  let oy = y;
  let oz = z;

  const armBone = (b: number) => b >= 2 && b <= 5;
  const legBone = (b: number) => b >= 6 && b <= 11;
  const armShare = armBone(boneA) && armBone(boneB) ? 1 : armBone(boneA) ? 1 - boneW : armBone(boneB) ? boneW : 0;
  const legShare = legBone(boneA) && legBone(boneB) ? 1 : legBone(boneA) ? 1 - boneW : legBone(boneB) ? boneW : 0;
  const fromArm = Math.abs(armShare - 0.5) * 2;
  const fromLeg = Math.abs(legShare - 0.5) * 2;
  if (armShare < 0.5 && legShare < 0.5) {
    const span = smooth(0.4, 0.75, y) * (1 - smooth(1.36, 1.48, y));
    const waist = smooth(0.98, 1.05, y) * (1 - smooth(1.1, 1.18, y));
    const pit = hypot2(ax - 0.17, y - 1.22);
    const fromPit = smooth(0.02, 0.08, pit);
    const girth = 1 + (dw * 0.3 * span * fromArm * fromLeg - ds * 0.08 * waist) * fromPit;
    ox = x * girth;
    oz = z * girth;
    const shoulder = smooth(SHOULDER_LO, 1.4, y) * (1 - smooth(1.46, SHOULDER_HI, y));
    ox += side * ax * 0.12 * ds * shoulder * fromArm;
    const chest = smooth(1.12, 1.22, y) * (1 - smooth(1.3, 1.4, y));
    ox += side * ax * 0.24 * ds * chest * fromArm;
    oz += z * 0.24 * ds * chest * fromArm;
    if (z > 0 && y > 0.95 && y < 1.3) oz += (0.06 * Math.max(0, dw) + (woman && (marks & MARK.expecting) !== 0 ? EXPECTING_OUT : 0)) * smooth(1.0, 1.12, y) * (1 - smooth(1.2, 1.3, y)) * fromArm;
    if (z < -0.02 && dw > 0) oz += dw * 0.02 * (bell(y - 0.84, 0, 0.035, 1) + bell(y - 1.0, 0, 0.035, 1) - 1.6 * bell(y - 0.92, 0, 0.03, 1));
    oy -= ELDER_DROP * elder * shoulder * smooth(0.08, 0.16, ax);
  }
  const arm = hypot2(ax - ARM_X, z);
  if (armShare > 0.5 && y > 0.8 && y < 1.36 && arm < 0.14) {
    const fromPit = smooth(0.02, 0.08, hypot2(ax - 0.17, y - 1.22));
    const gain = 1 + (0.24 * ds + 0.22 * dw) * fromArm * fromPit - 0.08 * elder;
    ox += side * (ax - ARM_X) * (gain - 1);
    oz += z * (gain - 1);
  }
  const thigh = hypot2(ax - LEG_X, z);
  if (legShare > 0.5 && y > 0.28 && y < 0.86 && thigh < 0.16) {
    const gain = 1 + THIGH_SHARE * dw * fromLeg;
    ox += side * (ax - LEG_X) * (gain - 1);
    oz += z * (gain - 1);
  }
  if (Math.abs(y - KNEE_Y) < 0.06 && z > -0.02) oz += KNEE_OUT * bell(y - KNEE_Y, 0, 0.035, 1) * (z > 0 ? 1 : 0.3);
  if (y < 0.1 && z < 0) oz -= HEEL_BACK * smooth(0.1, 0.02, y);
  if ((boneA === FOREARM[0] || boneA === FOREARM[1] || boneB === FOREARM[0] || boneB === FOREARM[1]) && y < WRIST_Y && ax > HAND_X) {
    oz += KNUCKLE_OUT * (1 + ds) * bell(y - 0.86, ax - 0.34, 0.04, 0.03);
  }

  if (head && y > NECK_LO && y < NECK_HI && ax < 0.07) {
    const neck = 1 + NECK_SHARE * ds + 0.16 * dw - 0.16 * elder + 0.06 * child;
    ox *= neck;
    oz *= neck;
  }
  if (head && child > 0 && y > 1.48) {
    const about = 1.5;
    const grow = 1 + CHILD_HEAD * child;
    ox *= grow;
    oy = about + (oy - about) * grow;
    oz *= grow;
  }

  if (head && skin) {
    // A woman's painted mouth sits where today's head has it; the move that opens a man's lips cuts a line through hers.
    const mouth = woman ? 0 : ax < 0.037 && z > 0.08 ? 1 - ax / 0.037 : 0;
    if (mouth > 0 && Math.abs(y - 1.56) < 0.008) {
      oy = 1.553;
      oz -= 0.0025 * mouth;
      if (ax > 0.024) oz -= 0.001;
    } else if (mouth > 0 && Math.abs(y - 1.54) < 0.008) oz += 0.003 * mouth;
    else if (mouth > 0 && Math.abs(y - 1.52) < 0.008) oz -= 0.002 * mouth;
    const socket = bell(ax - EYE_X, y - EYE_Y, 0.02, 0.02);
    oz -= SOCKET_IN * socket;
    oz += 0.003 * bell(ax - EYE_X, y - EYE_Y, 0.008, 0.006);
    oz += BROW_OUT * (woman ? 0.55 : 1) * (1 + 0.45 * elder) * bell(ax - EYE_X, y - BROW_Y, 0.03, 0.016);
    const jaw = bell(ax - 0.055, y - JAW_Y, 0.03, 0.018);
    ox += side * JAW_OUT * (woman ? -0.7 : 1) * (1 - 0.4 * elder) * jaw;
    oy -= 0.004 * elder * bell(x, y - (JAW_Y - 0.01), 0.025, 0.012);
    const cheek = bell(ax - 0.055, y - CHEEK_Y, 0.022, 0.02);
    oz += CHEEK_OUT * (child * 1.3 - elder * 0.8 + dw) * cheek;
    ox += side * 0.003 * child * cheek;
    if (y < 1.5 && y > 1.42 && z > 0.02 && ax < 0.045) oz += 0.004 * dw;
    oz += 0.0015 * bell(x, y - (JAW_Y - 0.012), 0.02, 0.01);
  }
  return [ox, oy, oz];
}

const MOURNING_ROLES = [ROLE.SHIRT, ROLE.ARM, ROLE.LEGS, ROLE.COLLAR, ROLE.TIE] as const;
const MOURNING_DIM = 0.35;

/** Writes the person texel, and dims mourning clothes. A zero weight channel means the slot was never dressed. */
export function writePerson(rows: Float32Array, at: number, word: number, heritage: number): void {
  const read = readMarks(word);
  const base = at + PERSON_AT * 4;
  rows[base] = read.weight + 1;
  rows[base + 1] = read.strength + 1;
  rows[base + 2] = read.years + Math.min(heritage, 0.49);
  rows[base + 3] = word & 0x1fffff;
  if ((read.marks & MARK.mourning) === 0) return;
  for (let role = 0; role < MOURNING_ROLES.length; role++) {
    const colour = at + (PALETTE_AT + MOURNING_ROLES[role]!) * 4;
    rows[colour] = rows[colour]! * MOURNING_DIM;
    rows[colour + 1] = rows[colour + 1]! * MOURNING_DIM;
    rows[colour + 2] = rows[colour + 2]! * MOURNING_DIM;
  }
}

const n = (value: number): string => value.toFixed(5);

/** The vertex shift, the same moves as `shiftRest`, so a sheet and the drawn person agree. */
export function personShiftGlsl(): string {
  return `
float personSmooth(float from, float to, float value) {
  float t = clamp((value - from) / (to - from), 0.0, 1.0);
  return t * t * (3.0 - 2.0 * t);
}
float personBell(float dx, float dy, float rx, float ry) {
  return exp(-((dx * dx) / (rx * rx)) - (dy * dy) / (ry * ry));
}
vec3 personOf(vec3 p, float role, float boneA, float boneB, float boneW, float flags) {
  vec4 person = dollTexel(${PERSON_AT});
  float unset = step(person.x, 0.0);
  float weight = mix(person.x - 1.0, 0.5, unset);
  float strength = mix(person.y - 1.0, 0.5, unset);
  float years = mix(floor(person.z), ${n(ADULT_YEARS)}, unset);
  float heritage = mix(fract(person.z) * 2.0, 0.5, unset);
  float word = mix(person.w, 0.0, unset);
  float dw = weight - 0.5;
  float ds = strength - 0.5;
  float child = personSmooth(18.0, 6.0, years);
  float elder = personSmooth(65.0, 85.0, years);
  float woman = step(0.5, float(int(flags) & ${BUILD.WOMAN}));
  float head = float(int(boneA + 0.5) == ${HEAD_BONE} || (int(boneB + 0.5) == ${HEAD_BONE} && boneW > 0.35));
  float skin = float(int(role + 0.5) == ${ROLE.SKIN});
  float side = p.x < 0.0 ? -1.0 : 1.0;
  float ax = abs(p.x);
  float ox = p.x;
  float oy = p.y;
  float oz = p.z;
  int aBone = int(boneA + 0.5);
  int bBone = int(boneB + 0.5);
  float aIsArm = float(aBone >= 2 && aBone <= 5);
  float bIsArm = float(bBone >= 2 && bBone <= 5);
  float aIsLeg = float(aBone >= 6 && aBone <= 11);
  float bIsLeg = float(bBone >= 6 && bBone <= 11);
  float armShare = aIsArm * bIsArm + aIsArm * (1.0 - bIsArm) * (1.0 - boneW) + (1.0 - aIsArm) * bIsArm * boneW;
  float legShare = aIsLeg * bIsLeg + aIsLeg * (1.0 - bIsLeg) * (1.0 - boneW) + (1.0 - aIsLeg) * bIsLeg * boneW;
  float fromArm = abs(armShare - 0.5) * 2.0;
  float fromLeg = abs(legShare - 0.5) * 2.0;
  if (armShare < 0.5 && legShare < 0.5) {
    float span = personSmooth(0.4, 0.75, p.y) * (1.0 - personSmooth(1.36, 1.48, p.y));
    float waist = personSmooth(0.98, 1.05, p.y) * (1.0 - personSmooth(1.1, 1.18, p.y));
    float pit = length(vec2(ax - 0.17, p.y - 1.22));
    float fromPit = personSmooth(0.02, 0.08, pit);
    float girth = 1.0 + (dw * 0.3 * span * fromArm * fromLeg - ds * 0.08 * waist) * fromPit;
    ox = p.x * girth;
    oz = p.z * girth;
    float shoulder = personSmooth(${n(SHOULDER_LO)}, 1.4, p.y) * (1.0 - personSmooth(1.46, ${n(SHOULDER_HI)}, p.y));
    ox += side * ax * 0.12 * ds * shoulder * fromArm;
    float chest = personSmooth(1.12, 1.22, p.y) * (1.0 - personSmooth(1.3, 1.4, p.y));
    ox += side * ax * 0.24 * ds * chest * fromArm;
    oz += p.z * 0.24 * ds * chest * fromArm;
    float expecting = woman * step(0.5, mod(floor(word / ${MARK.expecting}.0 + 0.5), 2.0));
    if (p.z > 0.0 && p.y > 0.95 && p.y < 1.3) oz += (0.06 * max(0.0, dw) + expecting * ${n(EXPECTING_OUT)}) * personSmooth(1.0, 1.12, p.y) * (1.0 - personSmooth(1.2, 1.3, p.y)) * fromArm;
    if (p.z < -0.02 && dw > 0.0) oz += dw * 0.02 * (personBell(p.y - 0.84, 0.0, 0.035, 1.0) + personBell(p.y - 1.0, 0.0, 0.035, 1.0) - 1.6 * personBell(p.y - 0.92, 0.0, 0.03, 1.0));
    oy -= ${n(ELDER_DROP)} * elder * shoulder * personSmooth(0.08, 0.16, ax);
  }
  float arm = length(vec2(ax - ${n(ARM_X)}, p.z));
  if (armShare > 0.5 && p.y > 0.8 && p.y < 1.36 && arm < 0.14) {
    float sleevePit = personSmooth(0.02, 0.08, length(vec2(ax - 0.17, p.y - 1.22)));
    float gain = 1.0 + (0.24 * ds + 0.22 * dw) * fromArm * sleevePit - 0.08 * elder;
    ox += side * (ax - ${n(ARM_X)}) * (gain - 1.0);
    oz += p.z * (gain - 1.0);
  }
  float thigh = length(vec2(ax - ${n(LEG_X)}, p.z));
  if (legShare > 0.5 && p.y > 0.28 && p.y < 0.86 && thigh < 0.16) {
    float gain = 1.0 + ${n(THIGH_SHARE)} * dw * fromLeg;
    ox += side * (ax - ${n(LEG_X)}) * (gain - 1.0);
    oz += p.z * (gain - 1.0);
  }
  if (abs(p.y - ${n(KNEE_Y)}) < 0.06 && p.z > -0.02) oz += ${n(KNEE_OUT)} * personBell(p.y - ${n(KNEE_Y)}, 0.0, 0.035, 1.0) * (p.z > 0.0 ? 1.0 : 0.3);
  if (p.y < 0.1 && p.z < 0.0) oz -= ${n(HEEL_BACK)} * personSmooth(0.1, 0.02, p.y);
  if ((aBone == 3 || aBone == 5 || bBone == 3 || bBone == 5) && p.y < ${n(WRIST_Y)} && ax > ${n(HAND_X)}) oz += ${n(KNUCKLE_OUT)} * (1.0 + ds) * personBell(p.y - 0.86, ax - 0.34, 0.04, 0.03);
  if (head > 0.0 && p.y > ${n(NECK_LO)} && p.y < ${n(NECK_HI)} && ax < 0.07) {
    float neck = 1.0 + ${n(NECK_SHARE)} * ds + 0.16 * dw - 0.16 * elder + 0.06 * child;
    ox *= neck;
    oz *= neck;
  }
  if (head > 0.0 && child > 0.0 && p.y > 1.48) {
    float grow = 1.0 + ${n(CHILD_HEAD)} * child;
    ox *= grow;
    oy = 1.5 + (oy - 1.5) * grow;
    oz *= grow;
  }
  if (head > 0.0 && skin > 0.0) {
    float mouth = woman > 0.5 ? 0.0 : (ax < 0.037 && p.z > 0.08 ? 1.0 - ax / 0.037 : 0.0);
    if (mouth > 0.0 && abs(p.y - 1.56) < 0.008) {
      oy = 1.553;
      oz -= 0.0025 * mouth;
      if (ax > 0.024) oz -= 0.001;
    } else if (mouth > 0.0 && abs(p.y - 1.54) < 0.008) oz += 0.003 * mouth;
    else if (mouth > 0.0 && abs(p.y - 1.52) < 0.008) oz -= 0.002 * mouth;
    oz -= ${n(SOCKET_IN)} * personBell(ax - ${n(EYE_X)}, p.y - ${n(EYE_Y)}, 0.02, 0.02);
    oz += 0.003 * personBell(ax - ${n(EYE_X)}, p.y - ${n(EYE_Y)}, 0.008, 0.006);
    oz += ${n(BROW_OUT)} * mix(1.0, 0.55, woman) * (1.0 + 0.45 * elder) * personBell(ax - ${n(EYE_X)}, p.y - ${n(BROW_Y)}, 0.03, 0.016);
    float jaw = personBell(ax - 0.055, p.y - ${n(JAW_Y)}, 0.03, 0.018);
    ox += side * ${n(JAW_OUT)} * mix(1.0, -0.7, woman) * (1.0 - 0.4 * elder) * jaw;
    oy -= 0.004 * elder * personBell(p.x, p.y - ${n(JAW_Y - 0.01)}, 0.025, 0.012);
    float cheek = personBell(ax - 0.055, p.y - ${n(CHEEK_Y)}, 0.022, 0.02);
    oz += ${n(CHEEK_OUT)} * (child * 1.3 - elder * 0.8 + dw) * cheek;
    ox += side * 0.003 * child * cheek;
    if (p.y < 1.5 && p.y > 1.42 && p.z > 0.02 && ax < 0.045) oz += 0.004 * dw;
    oz += 0.0015 * personBell(p.x, p.y - ${n(JAW_Y - 0.012)}, 0.02, 0.01);
  }
  return vec3(ox, oy, oz);
}`;
}
