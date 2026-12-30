import { FABRIC, FABRIC_ENV, FABRIC_RELIEF, FABRIC_ROUGHNESS, FABRIC_TILE } from "./dummy-cloth.ts";
import { restFits } from "./dummy-fit.ts";
import { herHairEdgeGlsl, hisHairEdgeGlsl } from "./dummy-hair.ts";
import { EYE_U, FACE_HALF_WIDTH, hisFace, measureHead, printTall, printV } from "./dummy-head.ts";
import { DRUNK_GLSL, MARK, SPIRITS_GLSL, STRUCK_SIDE_GLSL } from "./dummy-person.ts";
import { BUILD, FACE_AT, FLAGS_AT, LIDS_AT, ON_BODY_MESH, ORBS_AT, PALETTE_AT, PERSON_AT, ROLE } from "./dummy-rig.ts";
import { FACE_OVER_SKIN } from "./dummy-texture.ts";

/**
 * A face drawn by the shader where the face picture has too few texels: features as shapes in metres from the bridge of the nose (x toward her left, y up),
 * each softened over a pixel, so they stay sharp at any distance. Her row's face texels (`FACE_AT`) say whose they are.
 */

const n = (value: number): string => value.toFixed(5);

const head = measureHead(restFits().man);
const face = hisFace();
/** Metres a face cell spans, across and up. */
const FACE_METRES = [2 * FACE_HALF_WIDTH, printTall()] as const;
/** The nose is drawn hanging from the paint's origin: its tip's light this far under it (m), its nostrils where the skin has them. */
const TIP_Y = -0.0375;
const ORIGIN = face.tip.print - TIP_Y;
const NOSTRIL_Y = face.nostrils.print - ORIGIN;
/** A nostril's middle (m off the nose's), half width and half height: hers are smaller under a narrower tip. */
const NOSTRIL = { his: { out: 0.008, wide: 0.0046, high: 0.0021 }, hers: { out: 0.0066, wide: 0.0034, high: 0.0016 } } as const;
const ORIGIN_V = printV(ORIGIN);
/** The eyes' middles, out from the face's and over the origin, the brows' crest and the mouth's line (m). */
const EYE_X = 2 * FACE_HALF_WIDTH * EYE_U;
const EYE_Y = face.eyes.print - ORIGIN;
const BROW_Y = face.brows.print - ORIGIN;
const MOUTH_Y = face.mouth.print - ORIGIN;
/** The hollow between nose and lips lies this far (m) over the mouth's line. */
const PHILTRUM_OVER = 0.0195;
/** The paint is whole where a pixel is under the first (m) and gone over the second: there the picture has a texel a pixel, so nobody pays for it down the street. */
const PAINT_WHOLE = 0.0024;
const PAINT_GONE = 0.0042;
/** An eyeball's radius (m): its iris moves this far times the turn's sine. */
const EYEBALL = 0.012;
/** Hair strands are the hair fabric at this scale: finer than the hair's own locks. */
const STRANDS_FINER = 2.6;
const HAIR_LAYER = FABRIC.HAIR >> 2;
const HAIR_CHANNEL = "rgba"[FABRIC.HAIR & 3]!;
const TILE_TEXELS = 128;
/** Eyes and lips are this rough. */
const WET_ROUGHNESS = 0.12;
/** The painted hairline's strands reach this far (m) into the skin and back. */
const HAIR_RAGGED = 0.016;
/** A man's painted hair comes out of his skin over this much (m) about its edge: cropped hair thins out, and a harder edge is a cap's. A woman's, combed back from hers, over `HER_FADE`. */
const HIS_FADE = [-0.007, 0.014] as const;
const HER_FADE = [-0.005, 0.003] as const;
/** The scalp in a woman's parting lies between her locks: this share of her skin's light. */
const PARTING_SHADE = 0.6;
/** ...but never darker than this share of the hair beside it: on fair hair the scalp's shade was a dark line. */
const PARTING_HAIR = 0.86;

const asPrinted = (value: number): number => Number(n(value));
/** A child's face: its eyes this much larger, its brows this much thinner and this much paler, its mouth's corners this much (m) higher. */
const YOUNG_FACE = { eyes: 0.16, brows: 0.62, paler: 0.5, corners: 0.0016 } as const;

/** What the node graph of the paint (`dummy-paint-nodes.ts`) reads of this file's GLSL, as it prints them. */
export const PAINT_LOOK = {
  metres: FACE_METRES.map(asPrinted),
  originV: asPrinted(ORIGIN_V),
  eyeX: asPrinted(EYE_X),
  eyeY: asPrinted(EYE_Y),
  browY: asPrinted(BROW_Y),
  tipY: TIP_Y,
  nostrilY: asPrinted(NOSTRIL_Y),
  nostril: NOSTRIL,
  mouthY: asPrinted(MOUTH_Y),
  philtrumY: asPrinted(MOUTH_Y + PHILTRUM_OVER),
  whole: PAINT_WHOLE,
  gone: PAINT_GONE,
  eyeball: EYEBALL,
  youngFace: YOUNG_FACE,
  strandScale: asPrinted(STRANDS_FINER / FABRIC_TILE),
  hairFabric: FABRIC.HAIR,
  tileTexels: TILE_TEXELS,
  wetRoughness: WET_ROUGHNESS,
  overSkin: asPrinted(1 / FACE_OVER_SKIN),
  hair: { chin: asPrinted(head.chin), ragged: HAIR_RAGGED, hisFade: HIS_FADE, herFade: HER_FADE, parting: PARTING_SHADE, partingHair: PARTING_HAIR, relief: asPrinted(FABRIC_RELIEF[FABRIC.HAIR] / STRANDS_FINER / 2), roughness: FABRIC_ROUGHNESS[FABRIC.HAIR], env: FABRIC_ENV[FABRIC.HAIR] },
} as const;

export const FACE_PAINT_COMMON = /* glsl */ `
float faceNear(float pixel) { return 1.0 - smoothstep(${n(PAINT_WHOLE)}, ${n(PAINT_GONE)}, pixel); }
float faceSpot(vec2 p, vec2 at, vec2 r) { vec2 q = (p - at) / r; return exp(-dot(q, q)); }
// A line w wide seen by pixels t wide: thinner than a pixel, it is a pixel wide and as much fainter.
float faceLine(float d, float w, float t) { float s = max(w, t); return w / s * exp(-(d * d) / (s * s)); }
float faceIn(float d, float soft) { return smoothstep(-soft, soft, d); }
float faceBand(float v, float from, float to, float soft) { return smoothstep(from - soft, from + soft, v) * (1.0 - smoothstep(to - soft, to + soft, v)); }
// Hair strands (0 to 1) running along at.y.
float faceStrand(vec2 at, float t) {
  float lod = log2(max(t * ${n(STRANDS_FINER / FABRIC_TILE)} * ${TILE_TEXELS}.0, 1.0));
  return textureLod(fabrics, vec3(at * ${n(STRANDS_FINER / FABRIC_TILE)}, ${HAIR_LAYER}.0), lod).${HAIR_CHANNEL};
}
// Spots in this share of the cells of a slanted grid, each somewhere in its own.
float faceSpots(vec2 p, float cell, float share, float t) {
  p = mat2(0.80, 0.60, -0.60, 0.80) * p / cell;
  vec2 k = floor(p);
  vec3 h = fract(sin(vec3(dot(k, vec2(127.1, 311.7)), dot(k, vec2(269.5, 183.3)), dot(k, vec2(419.2, 371.9)))) * 43758.5453);
  float size = 0.08 + 0.12 * h.z * h.z;
  float soft = max(0.07, t / cell);
  return step(h.z, share) * (1.0 - smoothstep(size - soft, size + soft, length(p - k - 0.2 - 0.6 * h.xy)));
}
${hisHairEdgeGlsl()}
${herHairEdgeGlsl()}
// The bruise round a struck eye, over a face of bare skin colour skin.
vec3 bruiseFace(vec3 colour, vec3 skin, vec2 p, int word) {
  if ((word & ${MARK.blackEye}) == 0) return colour;
  float bruise = faceSpot(vec2(p.x * ${STRUCK_SIDE_GLSL}, p.y - ${n(EYE_Y)}), vec2(0.0385, -0.0015), vec2(0.0225, 0.0165));
  colour = mix(colour, colour * vec3(0.80, 0.72, 0.34), smoothstep(0.08, 0.35, bruise) * 0.8);
  return mix(colour, skin * vec3(0.20, 0.09, 0.19), smoothstep(0.22, 0.75, bruise) * 0.88);
}
// The sticking plaster over the brow that goes with a bandage.
vec3 plasterFace(vec3 colour, vec2 p, float t, int word) {
  if ((word & ${MARK.bandage}) == 0) return colour;
  vec2 q = vec2(p.x * ${STRUCK_SIDE_GLSL}, p.y - ${n(BROW_Y)}) - vec2(0.0360, 0.0112);
  q = vec2(0.94 * q.x - 0.34 * q.y, 0.34 * q.x + 0.94 * q.y);
  float edge = length(max(abs(q) - vec2(0.0120, 0.0024), 0.0)) - 0.0038;
  colour *= 1.0 - 0.35 * faceIn(0.0012 - edge, 0.0012 + t);
  return mix(colour, vec3(0.70, 0.50, 0.36) * (abs(q.x) < 0.0062 ? 1.12 : 1.0), faceIn(-edge, t));
}
// What a face's paint leaves behind for the lights: its colour, how much of it is wet (eyes, lips), and the relief its features add (m).
struct FacePaint { vec3 colour; float wet; float relief; };
FacePaint paintFace(vec3 skin, vec2 p, float t, int slot, int word) {
  vec4 person = dollRow(${PERSON_AT}, slot);
  vec4 made = dollRow(${FACE_AT}, slot);
  vec4 iris = dollRow(${FACE_AT + 1}, slot);
  vec4 lips = dollRow(${FACE_AT + 2}, slot);
  vec4 locks = dollRow(${LIDS_AT}, slot);
  vec3 hair = locks.rgb;
  // Dyed hair (more blue than green) grows out brown on a face.
  if (hair.b > 1.1 * hair.g) hair = vec3(0.045, 0.026, 0.016);
  bool woman = (int(dollRow(${FLAGS_AT}, slot).x + 0.5) & ${BUILD.WOMAN}) != 0;
  float years = person.z;
  float old = smoothstep(34.0, 78.0, years);
  float child = 1.0 - smoothstep(8.0, 17.0, years);
  float drunk = ${DRUNK_GLSL};
  float spirits = ${SPIRITS_GLSL};
  float side = p.x < 0.0 ? -1.0 : 1.0;
  float struck = (word & ${MARK.blackEye}) != 0 && side == ${STRUCK_SIDE_GLSL} ? 1.0 : 0.0;
  vec2 q = vec2(abs(p.x), p.y);
  // The same point from the eyes' line, and from the brows'.
  vec2 atEyes = vec2(q.x, q.y - ${n(EYE_Y)});
  vec2 atBrows = vec2(q.x, q.y - ${n(BROW_Y)});
  float hers = woman ? 1.0 : 0.0;
  FacePaint face = FacePaint(skin, 0.0, 0.0);

  // Light and shade: sockets, the nose's sides, its tip and wings, the hollow over the chin.
  float shade = 1.0;
  shade *= 1.0 - (0.2 - 0.08 * hers) * faceSpot(atEyes, vec2(0.031, 0.007), vec2(0.021, 0.0095));
  shade *= 1.0 - 0.17 * faceSpot(atEyes, vec2(0.0145, 0.004), vec2(0.0065, 0.015));
  shade *= 1.0 - 0.09 * exp(-pow((q.x - 0.0125) / 0.0055, 2.0)) * faceBand(q.y, -0.040, -0.004, 0.008);
  shade *= 1.0 + 0.07 * exp(-pow(q.x / 0.0042, 2.0)) * faceBand(q.y, -0.042, 0.004, 0.008);
  shade *= 1.0 + 0.08 * faceSpot(q, vec2(0.0, ${n(TIP_Y)}), vec2(0.0075, 0.0065));
  shade *= 1.0 - 0.20 * faceSpot(q, vec2(0.0, -0.0520), vec2(0.0130, 0.0048));
  shade *= 1.0 - 0.09 * exp(-pow(q.x / 0.0024, 2.0)) * faceBand(q.y, -0.068, -0.055, 0.002);
  shade *= 1.0 - 0.20 * faceSpot(q, vec2(0.0, ${n(MOUTH_Y - 0.0175)}), vec2(0.0150, 0.0042));
  shade *= 1.0 + 0.05 * faceSpot(q, vec2(0.0, ${n(MOUTH_Y - 0.030)}), vec2(0.0120, 0.0080));
  shade *= 1.0 + 0.05 * faceSpot(q, vec2(0.046, -0.035), vec2(0.0150, 0.0090));
  shade *= 1.0 - 0.10 * faceSpot(q, vec2(0.056, -0.050), vec2(0.0140, 0.0200));
  shade *= 1.0 - 0.10 * faceSpot(q, vec2(0.066, 0.022), vec2(0.0130, 0.0220));
  float wing = length((q - vec2(0.0112, -0.0450)) * vec2(1.0, 0.9)) - 0.0078;
  shade *= 1.0 - 0.28 * faceLine(wing, 0.0020, t) * smoothstep(0.0125, 0.0165, q.x);

  // Lines the years draw: across the brow, between the brows, from the eyes' corners, from the nose to the mouth and under it, and the bags.
  float lines = 0.0;
  for (int k = 0; k < 3; k++) lines += 0.30 * old * faceLine(atBrows.y - 0.0187 - 0.0085 * float(k) - 0.0011 * sin(p.x * 95.0 + 1.7 * float(k)), 0.0008, t) * (1.0 - smoothstep(0.022, 0.044, q.x));
  lines += (0.05 + 0.24 * old) * faceLine(q.x - 0.0062 - 0.09 * (atBrows.y + 0.0018), 0.0009, t) * faceBand(atBrows.y, -0.0088, 0.0052, 0.003);
  for (int k = -1; k < 2; k++) lines += 0.32 * old * faceLine(atEyes.y - 0.001 - 0.55 * float(k) * (q.x - 0.0520), 0.0007, t) * faceBand(q.x, 0.0570, 0.0690, 0.003);
  float down = clamp((-0.044 - q.y) / 0.036, 0.0, 1.0);
  float fold = q.x - 0.0165 - 0.0150 * pow(down, 0.7);
  lines += (0.05 + 0.15 * old + 0.2 * max(0.0, person.x - 0.5)) * (1.0 - child) * (faceLine(fold, 0.0032, t) + 0.6 * old * faceLine(fold, 0.0010, t)) * faceBand(q.y, -0.070, -0.047, 0.007);
  lines += 0.11 * old * faceLine(q.x - 0.0290 - 0.12 * (${n(MOUTH_Y)} - q.y), 0.0022, t) * faceBand(q.y, ${n(MOUTH_Y - 0.020)}, ${n(MOUTH_Y - 0.006)}, 0.006);
  lines += (0.05 + 0.24 * old + 0.12 * drunk) * faceLine(atEyes.y + 0.0125 - 7.0 * pow(q.x - 0.0360, 2.0), 0.0011, t) * faceBand(q.x, 0.0240, 0.0480, 0.004);
  face.colour *= shade * (1.0 - min(lines, 0.75));
  float bag = faceSpot(atEyes, vec2(0.0345, -0.0095), vec2(0.0120, 0.0034)) * (0.06 + 0.22 * old + 0.2 * drunk);
  face.colour *= mix(vec3(1.0), vec3(0.74, 0.62, 0.74), bag);

  // Blood under the skin: cheeks, nose, chin; rouge and drink add to it.
  float cheeks = faceSpot(q, vec2(0.0440, -0.0420), vec2(0.0190, 0.0130));
  float flush = cheeks * (0.28 + 0.30 * child + 0.42 * lips.w + 0.9 * drunk) + faceSpot(q, vec2(0.0, -0.0400), vec2(0.0100, 0.0080)) * (0.22 + 0.9 * drunk) + 0.24 * faceSpot(q, vec2(0.0, ${n(MOUTH_Y - 0.030)}), vec2(0.0150, 0.0100));
  face.colour *= mix(vec3(1.0), vec3(1.10, 0.76, 0.74), min(flush, 1.0));
  float freckled = iris.w * faceSpot(q, vec2(0.0240, -0.0340), vec2(0.0340, 0.0180));
  if (freckled > 0.02) face.colour *= mix(vec3(1.0), vec3(0.72, 0.56, 0.47), min(1.0, 1.4 * freckled) * max(faceSpots(p, 0.0029, 0.75, t), faceSpots(p.yx + 0.0171, 0.0043, 0.8, t)));
  if (old > 0.3) face.colour *= mix(vec3(1.0), vec3(0.80, 0.68, 0.58), old * faceBand(q.y, -0.085, 0.055, 0.02) * smoothstep(0.025, 0.05, q.x) * faceSpots(p + 0.0071, 0.0095, 0.45, t));

  face.colour = bruiseFace(face.colour, skin, p, word);

  // Nostrils.
  float holeX = q.x - mix(${n(NOSTRIL.his.out)}, ${n(NOSTRIL.hers.out)}, hers);
  vec2 hole = vec2(holeX, q.y - ${n(NOSTRIL_Y)} + 0.2 * holeX) / mix(vec2(${n(NOSTRIL.his.wide)}, ${n(NOSTRIL.his.high)}), vec2(${n(NOSTRIL.hers.wide)}, ${n(NOSTRIL.hers.high)}), hers);
  face.colour = mix(face.colour, skin * vec3(0.30, 0.19, 0.17), 0.85 * (1.0 - smoothstep(0.45 - t / 0.002, 1.45 + t / 0.002, length(hole))));

  // Beard or stubble: over the lip, round the mouth and along the jaw toward the ears, thinning out on the cheek and under the jaw.
  if (made.w > 0.0) {
    float edge = q.x < 0.026 ? -0.0555 : -0.0555 - 0.0075 * faceBand(q.x, 0.029, 0.040, 0.005) + 0.35 * max(0.0, q.x - 0.038);
    float soft = 1.0 + 1.2 * smoothstep(0.030, 0.050, q.x);
    float ragged = 0.009 * (faceStrand(p, t) - 0.5);
    float jaw = -0.1180 + 0.42 * max(0.0, q.x - 0.020);
    float grown = (1.0 - smoothstep(-0.0070 * soft, 0.0060 * soft, q.y - edge + ragged)) * smoothstep(jaw - 0.0120, jaw + 0.0040, q.y + ragged);
    float cover = grown * made.w * mix(0.55 + 0.45 * faceStrand(p * vec2(1.3, 1.0), t), 1.0, smoothstep(0.7, 1.0, made.w) * 0.5);
    face.colour = mix(face.colour, hair * vec3(1.04, 0.95, 0.86) * (0.45 + 0.75 * faceStrand(p + 0.011, t)), 0.9 * cover);
  }

  // Brows: an arch, thick at the nose and thin at the temple, its hairs leaning outward. It hardly falls toward the nose: one that does is a frown.
  float arch = 0.0010 + 0.0008 * hers - (q.x < 0.0420 ? 2.5 : 7.0) * pow(q.x - 0.0420, 2.0) - 0.42 * max(0.0, q.x - 0.0505) + 0.0012 * (made.y - 0.5);
  float taper = smoothstep(0.0085, 0.0170, q.x) * (1.0 - 0.8 * smoothstep(0.0400, 0.0640, q.x));
  float thick = mix(0.0022, 0.0048, made.x) * (1.0 - 0.42 * hers) * (0.35 + 0.65 * taper) * (1.0 + 0.2 * old * (1.0 - hers)) * (1.0 - ${n(YOUNG_FACE.brows)} * child);
  float lean = mix(0.9, 0.18, smoothstep(0.012, 0.045, q.x));
  vec2 along = vec2(q.x * lean - q.y, q.x + q.y * lean) / sqrt(1.0 + lean * lean);
  float strand = faceStrand(along * vec2(1.7, 1.2), t);
  float brow = 1.12 * (1.0 - smoothstep(0.35, 1.30, abs(atBrows.y - arch) / max(thick, 0.7 * t) + 1.0 * (0.5 - strand))) * faceBand(q.x, 0.0105, 0.0630, 0.0030);
  face.colour = mix(face.colour, min(hair, vec3(0.40)) * vec3(1.04, 0.84, 0.72) * (0.34 + 0.6 * strand), min(brow, 1.0) * (0.76 + 0.16 * made.x) * (1.0 - ${n(YOUNG_FACE.paler)} * child));

  // Eyes: the opening between two lids, white, iris, pupil and a glint; the lash line, the crease over it.
  vec2 e = (atEyes - vec2(${n(EYE_X)}, 0.0)) / (1.0 + ${n(YOUNG_FACE.eyes)} * child);
  e.y -= (0.03 + 0.06 * hers) * e.x;
  float open = (0.90 + 0.18 * hers + 0.24 * child - 0.12 * old - 0.34 * drunk) * (1.0 - 0.55 * struck);
  float reach = 1.0 - pow(e.x / 0.0152, 2.0);
  // The upper lid comes down to the lower one and takes its lashes along.
  float lifted = 0.0060 * open * reach * (1.0 - 9.0 * e.x);
  float lower = -0.0037 * open * reach;
  float upper = mix(lifted, lower, locks.w);
  float opening = faceIn(upper - e.y, t) * faceIn(e.y - lower, t) * step(abs(e.x), 0.0152);
  vec2 turn = vec2(side * dollRow(${ORBS_AT}, slot).w, -dollRow(${ORBS_AT + 1}, slot).w) * ${n(EYEBALL)};
  vec2 ball = e - vec2(0.0, 0.0010) - turn;
  float r = length(ball);
  vec3 white = mix(vec3(0.54, 0.49, 0.45), vec3(0.52, 0.34, 0.29), 0.7 * drunk + 0.2 * old) * (1.0 - 0.45 * pow(e.x / 0.0152, 2.0));
  vec3 colour = iris.rgb * mix(1.15, 0.28, smoothstep(0.0026, 0.0060, r)) * (0.85 + 0.3 * faceStrand(vec2(atan(ball.y, ball.x) * 0.004, r), t));
  vec3 eye = mix(white, colour, faceIn(0.0060 - r, max(t, 0.0004)));
  eye *= 1.0 - 0.96 * faceIn(0.0023 - r, max(t, 0.0003));
  eye *= 1.0 - 0.55 * exp(-max(upper - e.y, 0.0) / 0.0016);
  eye = mix(eye, skin * vec3(1.0, 0.62, 0.60), 0.8 * faceSpot(e, vec2(-0.0136, -0.0004), vec2(0.0019, 0.0016)));
  vec2 glint = vec2(p.x - side * ${n(EYE_X)} - side * turn.x + 0.0021, ball.y - 0.0021);
  eye += vec3(0.85) * exp(-dot(glint, glint) / pow(max(0.0010, 0.6 * t), 2.0)) * min(1.0, 0.0016 / t);
  // From farther off the lashes' shade fills more of a pixel than their line does.
  eye *= 1.0 - 0.35 * smoothstep(0.0008, 0.0026, t);
  float shadow = lips.w * faceBand(e.y, upper, lifted + 0.0070, 0.0016) * smoothstep(-0.1, 0.5, reach);
  face.colour = mix(face.colour, skin * vec3(0.52, 0.34, 0.36), 0.75 * shadow);
  face.colour = mix(face.colour, eye, opening);
  face.wet = opening;
  float corners = faceIn(0.0162 - abs(e.x), 0.0010);
  float crease = faceLine(e.y - lifted - 0.0030 - 0.0008 * hers, 0.0010, t) * smoothstep(-0.05, 0.35, reach);
  face.colour *= 1.0 - (0.34 + 0.14 * old) * crease;
  float lash = faceLine(e.y - mix(max(lifted, -0.0004), min(lower, 0.0004), locks.w), 0.0010 + 0.0005 * hers + 0.0007 * lips.w, t) * corners;
  float wingtip = hers * faceLine(e.y - 0.0010 - 0.55 * (e.x - 0.0135), 0.0008 + 0.0005 * lips.w, t) * faceBand(e.x, 0.0135, 0.0168 + 0.0025 * lips.w, 0.0010);
  face.colour = mix(face.colour, vec3(0.014, 0.009, 0.007), min(1.0, (0.92 * lash + 0.8 * wingtip)));
  face.colour *= 1.0 - (0.34 + 0.2 * lips.w) * faceLine(e.y - min(lower, 0.0004), 0.0007, t) * corners;
  face.relief += 0.0012 * faceSpot(e, vec2(0.0), vec2(0.0125, 0.0070)) - 0.0008 * faceSpot(q, vec2(0.0, ${n(MOUTH_Y + PHILTRUM_OVER)}), vec2(0.0032, 0.0065));

  // Mouth: a bowed upper lip, a fuller lower one, the parting line between them and its corners.
  float corner = (0.0250 - 0.0020 * hers - 0.0030 * child) * (0.93 + 0.14 * fract(made.z * 7.0));
  float k = clamp(q.x / corner, 0.0, 1.0);
  float m = q.y - ${n(MOUTH_Y)} + 0.0009 * faceSpot(q, vec2(0.0, ${n(MOUTH_Y)}), vec2(0.0050, 0.1)) - (0.0018 + 0.0018 * spirits + ${n(YOUNG_FACE.corners)} * child) * k * k;
  float full = (0.60 + 0.70 * made.y) * (0.90 + 0.26 * hers) * (1.0 - 0.38 * old);
  float bow = 1.0 - 0.26 * exp(-pow(q.x / 0.0028, 2.0)) + 0.10 * exp(-pow((q.x - 0.0058) / 0.0030, 2.0));
  // The relief is the lip's without its bow: a notch in it was a steep little slope that shone white.
  float fullTop = 0.0062 * full * pow(1.0 - k * k, 0.75);
  float top = fullTop * bow;
  float under = 0.0078 * full * pow(1.0 - k * k, 0.6);
  float mouth = faceIn(min(top - m, m + under), max(t, 0.0011 - 0.0006 * lips.w)) * faceIn(corner - q.x, 0.0008);
  vec3 lip = mix(lips.rgb, skin * 0.85, 0.35 * (1.0 - hers)) * shade * (m > 0.0 ? 0.80 : 1.0) * (0.90 + 0.2 * faceStrand(p, t));
  lip *= 1.0 + 0.30 * faceSpot(vec2(q.x, m), vec2(0.0, -0.45 * under), vec2(0.0110, 0.0018));
  face.colour = mix(face.colour, lip, mouth);
  face.wet = max(face.wet, (0.35 + 0.35 * lips.w) * mouth);
  face.colour = mix(face.colour, skin * vec3(0.20, 0.10, 0.10), 0.85 * faceLine(m, 0.0010, t) * faceIn(corner + 0.0008 - q.x, 0.0012));
  face.colour *= 1.0 - 0.35 * faceSpot(vec2(q.x - corner, m), vec2(0.0006, 0.0), vec2(0.0028, 0.0020));
  face.relief += 0.0014 * (faceSpot(vec2(q.x, m), vec2(0.0, 0.5 * fullTop), vec2(0.7 * corner, 0.8 * fullTop + 0.0005)) + 1.2 * faceSpot(vec2(q.x, m), vec2(0.0, -0.5 * under), vec2(0.65 * corner, 0.7 * under + 0.0005)));
  return face;
}`;

/**
 * A face over a fragment of bare skin: its picture (`ink`, over the skin it was taken with), and near the eye the paint in its place. `dollPixel` is what a
 * pixel spans there (m): along the head's skin, and across the print, which a face seen from the side stretches.
 */
export const FACE_FRAGMENT = /* glsl */ `
  vec3 faceSkin = diffuseColor.rgb;
  vec2 faceAt = (printUv - vec2(0.5, ${n(ORIGIN_V)})) * vec2(${FACE_METRES.map(n).join(", ")});
  vec3 faceSeen = bruiseFace(faceSkin * mix(vec3(1.0), ink.rgb * ${n(1 / FACE_OVER_SKIN)}, ink.a * vPrint.w), faceSkin, faceAt, vDollWord);
  float faceNearness = faceNear(dollPixel.x);
  if (faceNearness > 0.0) {
    FacePaint face = paintFace(faceSkin, faceAt, dollPixel.y, vDollSlot, vDollWord);
    float painted = faceNearness * vPrint.w;
    faceSeen = mix(faceSeen, mix(faceSkin, face.colour, vPrint.w), faceNearness);
    dollHeight += face.relief * painted;
    dollRoughness = mix(dollRoughness, ${n(WET_ROUGHNESS)}, face.wet * painted);
    dollEnv = mix(dollEnv, 1.0, face.wet * painted);
    dollSkin *= 1.0 - face.wet * painted;
  }
  diffuseColor.rgb = plasterFace(faceSeen, faceAt, dollPixel.y, vDollWord);`;

/** Near the eye, hair painted on the scalp under the lofted hair's edge, its lower edge in strands: the loft's own edge is a step a ring, with slits between. */
export const HAIRLINE_FRAGMENT = /* glsl */ `
if (vDollRole >= ${ON_BODY_MESH} && dollP.y > ${n(head.chin)} && dollPixel.x < ${n(PAINT_GONE)}) {
  bool hairHers = (int(dollRow(${FLAGS_AT}, vDollSlot).x + 0.5) & ${BUILD.WOMAN | BUILD.GIRL}) != 0;
  vec2 hairLies = vec2(atan(dollP.x, dollP.z) * 0.085, dollP.y);
  float hairStrand = faceStrand(hairLies, dollPixel.x);
  float hairRagged = ${n(HAIR_RAGGED)} * (0.45 * hairStrand + 0.55 * faceStrand(0.31 * hairLies + 0.013, dollPixel.x) - 0.5);
  float hairIn = hairHers ? herHairEdge(vDollOwn.xyz, hairRagged) : hisHairEdge(dollP, hairRagged);
  float hairOn = faceNear(dollPixel.x) * (hairHers ? smoothstep(${HER_FADE.map(n).join(", ")}, hairIn) : smoothstep(${HIS_FADE.map(n).join(", ")}, hairIn));
  diffuseColor.rgb = mix(diffuseColor.rgb, dollRow(${PALETTE_AT + ROLE.LOCKS}, vDollSlot).rgb * (0.50 + 0.62 * hairStrand), hairOn);
  dollHeight = mix(dollHeight, ${n(FABRIC_RELIEF[FABRIC.HAIR] / STRANDS_FINER / 2)} * hairStrand, hairOn);
  dollRoughness = mix(dollRoughness, ${n(FABRIC_ROUGHNESS[FABRIC.HAIR])}, hairOn);
  dollEnv = mix(dollEnv, ${n(FABRIC_ENV[FABRIC.HAIR])}, hairOn);
  dollSkin *= 1.0 - hairOn;
}
if (vDollRole == ${ROLE.LOCKS} && dollPixel.x < ${n(PAINT_GONE)}) {
  float parted = faceNear(dollPixel.x) * herParting(vDollOwn.xyz, dollPixel.x);
  diffuseColor.rgb = mix(diffuseColor.rgb, max(${n(PARTING_SHADE)} * dollRow(${PALETTE_AT + ROLE.SKIN}, vDollSlot).rgb, ${n(PARTING_HAIR)} * diffuseColor.rgb), parted);
}`;

/** The cast and the bandage run between these heights of the resting arm (m, the man's): from over the knuckles, and from the wrist, to under the elbow. */
const CAST_SPAN = [0.745, 1.02] as const;
const BANDAGE_SPAN = [0.8, 0.98] as const;
/** A bandage's turns are this far (m) apart. */
const TURN_PITCH = 0.016;

/** What the node graph of the wraps reads of this file. */
export const WRAP_LOOK = { cast: CAST_SPAN, bandage: BANDAGE_SPAN, pitch: TURN_PITCH } as const;

/** A cast or a bandage on a forearm (`vDollOwn.w`: the wrapped forearm's share of the fragment), run where the arm is bare: under a sleeve only what shows past it. */
export const WRAP_FRAGMENT = /* glsl */ `
if (vDollOwn.w > 0.0) {
  bool wrapCast = (vDollWord & ${MARK.plaster}) != 0;
  vec2 wrapSpan = wrapCast ? vec2(${CAST_SPAN.map(n).join(", ")}) : vec2(${BANDAGE_SPAN.map(n).join(", ")});
  float wrapOn = smoothstep(0.3, 0.7, vDollOwn.w) * faceBand(dollP.y, wrapSpan.x, wrapSpan.y, max(dollPixel.x, 0.0008));
  float wrapTurn = (dollP.y + 0.22 * dollP.z) / ${n(TURN_PITCH)};
  float wrapSeam = (1.0 - smoothstep(0.0, 0.16, abs(fract(wrapTurn) - 0.5))) * (1.0 - smoothstep(0.2, 0.7, fwidth(wrapTurn)));
  vec3 wrapColour = wrapCast ? vec3(0.80, 0.79, 0.75) * (0.92 + 0.1 * dollRise) : vec3(0.74, 0.68, 0.57) * (1.0 - 0.3 * wrapSeam);
  diffuseColor.rgb = mix(diffuseColor.rgb, wrapColour, wrapOn);
  dollHeight -= wrapCast ? 0.0 : 0.0006 * wrapSeam * wrapOn;
  dollRoughness = mix(dollRoughness, 0.92, wrapOn);
  dollSkin *= 1.0 - wrapOn;
}`;
