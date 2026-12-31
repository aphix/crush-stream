import type * as THREE from "three";
import { DECAL_FACE_AT, DECAL_FLAT, DECAL_H, DECAL_HALF_X, DECAL_HALF_Z, DECAL_NO_PAINT, DECAL_RAISE_STEP, DECAL_W, DECAL_Y, decalMap, FABRIC, FABRIC_CONTRAST, FABRIC_ENV, FABRIC_MAP, FABRIC_MATERIAL, FABRIC_RELIEF, FABRIC_ROUGHNESS, FABRIC_TILE } from "./dummy-cloth.ts";
import { DRESS_DECALS, GLOVED_SHIFT, ROUND_NECK } from "./dummy-dress.ts";
import { EYE_U, FACE_HALF_WIDTH, hisFace, printV } from "./dummy-head.ts";
import { HAIR_LIES, LANE_FIRST, LIES_INWARD, LOOSE_FLARE, LOOSE_INWARD } from "./dummy-jiggle.ts";
import { CLOSED_AT, closeHandGlsl, HOLDING, LEAN_OUT_AT, LEAN_UP_AT } from "./hand-close.ts";
import { UNDER_AGE, YOUNG_GLSL, youngTexture } from "./dummy-young-shape.ts";
import { ARMPIT_MIX, ARMPIT_RAISE_FROM, ARMPIT_RAISE_TO, ARMPIT_TOP_FULL_Y, ARMPIT_TOP_GONE_Y, BUILD, CAPPED, CUTS_AT, EVERY_BUILD, FLAGS_AT, HEAD, LEFT_ARM, LIDS_AT, NORMAL_PORTLY_ATTRIBUTE, NORMAL_WOMAN_ATTRIBUTE, ON_BODY_MESH, OPTIONAL, ORBS_AT, PALETTE_AT, PEAKED, PERSON_AT, PRINT_ATTRIBUTE, ROLE, ROLES, RIGHT_ARM, SHAPE_PORTLY_ATTRIBUTE, SHAPE_WOMAN_ATTRIBUTE, SHOULDER_JOINTS, SITE, SLOT_AT, TORSO } from "./dummy-rig.ts";
import { FACE_FRAGMENT, FACE_PAINT_COMMON, HAIRLINE_FRAGMENT, WRAP_FRAGMENT } from "./dummy-face-paint.ts";
import { MARK, PERSON_SHAPE, STRUCK_SIDE_GLSL } from "./dummy-person.ts";
import { FACE_RELIEF, faceReliefMap, PRINT_CELL, PRINT_CELLS, PRINT_TEXELS, printMap } from "./dummy-texture.ts";
import { KNIT_FOLD_V, KNIT_PULL, UNDER_CAP } from "./dummy-wear.ts";
import { RIM_FRAGMENT, RIM_LIGHT } from "./rim-light.ts";
import { ROOM_LIT_GLSL } from "./room-people.ts";
import { MATERIAL_STRENGTH, MATERIAL_STRENGTH_GLSL } from "../vehicle/material-class.ts";
import { MAT, type MaterialId } from "../kernel/material-ids.ts";
import { NodePatch, patchMaterial } from "../vehicle/material-seam.ts";
import { lightByStreetLamps } from "../vehicle/street-lamps.ts";
import { ShadowPositionPort } from "./shadow-position.ts";

/**
 * The dummies' shader patch: GLSL skinning from the slot's pose row; in the fragment the slot's garment cuts over the body
 * (sleeve, trouser leg and waist, neckline, shoe top), its fabrics' weave and relief, its outfit's decals, then the prints.
 */

/**
 * The skinning in GLSL: each vertex rides bones `bones.x` and `bones.y` (weight `bones.z` on the second), moved by the
 * slot's bone transforms (`pose`); `dollShown` and `skinPoint` are the same rules in TS. A vertex the slot's build does not
 * draw collapses to a point. A man's clothes hang off the body (the push in the shapes' and normals' w: the woman's for the man
 * and her, the portly man's for him) where the slot's cuts put cloth, scaled by its outfit (flags texel z: torso and sleeves, w: trousers).
 */
const glslFloat = (value: number): string => value.toFixed(6);
const DOLL_COMMON = /* glsl */ `
attribute vec4 ${SHAPE_WOMAN_ATTRIBUTE};
attribute vec4 ${SHAPE_PORTLY_ATTRIBUTE};
attribute vec4 ${NORMAL_WOMAN_ATTRIBUTE};
attribute vec4 ${NORMAL_PORTLY_ATTRIBUTE};
attribute vec4 bones;
attribute vec4 roleKind;
uniform sampler2D dolls;
// The slot this instance shows (DRAWN_SLOT).
int dollSlot = 0;
vec4 dollTexel(int x) { return texelFetch(dolls, ivec2(x, dollSlot), 0); }
// The vertex at rest in her own build, before what makes her this person; and the share of it a cast or a bandage is on.
vec4 dollOwn = vec4(0.0);
vec3 dollTurn(vec4 q, vec3 v) { return v + 2.0 * cross(q.xyz, cross(q.xyz, v) + q.w * v); }
bool dollShown() {
  int flags = int(dollTexel(${FLAGS_AT}).x + 0.5);
  int kinds = int(roleKind.y + 0.5);
  return (kinds & flags & ${EVERY_BUILD}) != 0 && (kinds & ${OPTIONAL} & ~flags) == 0;
}
${closeHandGlsl()}
${PERSON_SHAPE}
${YOUNG_GLSL}
// What a vertex at rest point rest moves by in its torso's frame, by one of its lanes (addSway).
vec3 dollSway(int first, float lane, vec3 rest) {
  if (lane == 0.0) return vec3(0.0);
  int pairs = int(0.5 * lane);
  int site = first + pairs;
  vec3 lag = dollTexel(${ORBS_AT} + site).xyz;
  if (site == ${SITE.HAIR} || site == ${SITE.HEM}) {
    vec2 outward = rest.xz / max(length(rest.xz), 0.0001);
    float held = ${glslFloat(1 - LOOSE_INWARD)} - (site == ${SITE.HAIR} ? ${glslFloat(LIES_INWARD)} * dollTexel(${ORBS_AT + SITE.HEM}).w : 0.0);
    lag.xz += outward * (${glslFloat(LOOSE_FLARE)} * max(lag.y, 0.0) - held * min(dot(lag.xz, outward), 0.0));
  }
  return (lane - float(2 * pairs)) * lag;
}
// Hair that would sink into the ground under a head that lies is laid on it (layHair).
vec3 dollHairLies(vec3 p, float lane, vec3 rest) {
  if (int(0.5 * lane) != ${SITE.HAIR - LANE_FIRST[0]}) return p;
  float over = p.y - dollTexel(${ORBS_AT + SITE.HAIR}).w;
  if (over >= ${glslFloat(HAIR_LIES.thick)}) return p;
  float lift = (${glslFloat(HAIR_LIES.thick)} * exp(over / ${glslFloat(HAIR_LIES.thick)} - 1.0) - over) * min(1.0, (lane - ${glslFloat(2 * (SITE.HAIR - LANE_FIRST[0]))}) / ${glslFloat(HAIR_LIES.loose)});
  vec3 aside = dollTurn(dollTexel(1), vec3(rest.x, 0.0, rest.z) / max(length(rest.xz), 0.0001));
  return p + lift * vec3(${glslFloat(HAIR_LIES.aside)} * aside.x, 1.0, ${glslFloat(HAIR_LIES.aside)} * aside.z);
}
// How much of the vertex at rest point p lies under the cap somebody wears (UNDER_CAP), and how much the cap keeps it from swinging; the cap itself does neither.
vec2 dollTucked(vec3 p, int flags) {
  int role = int(roleKind.x + 0.5);
  if ((flags & ${CAPPED}) == 0 || role == ${ROLE.HAIR} || role == ${ROLE.BRIM} || role == ${ROLE.EYES}) return vec2(0.0);
  float edge = ${glslFloat(KNIT_PULL.rim)} - ((flags & ${PEAKED}) == 0 ? ${glslFloat(KNIT_PULL.drop)} - ${glslFloat(KNIT_PULL.slant)} * p.z : 0.0);
  float over = p.y - edge;
  if (role != ${ROLE.LOCKS}) return vec2(smoothstep(${UNDER_CAP.skin.map(glslFloat).join(", ")}, over), 0.0);
  return vec2(smoothstep(${UNDER_CAP.locks.map(glslFloat).join(", ")}, over), smoothstep(${UNDER_CAP.held.map(glslFloat).join(", ")}, over));
}
void dollSkin(out vec3 p, out vec3 n) {
  int a = int(bones.x + 0.5);
  int b = int(bones.y + 0.5);
  vec4 qa = dollTexel(2 * a + 1);
  vec4 qb = dollTexel(2 * b + 1);
  int flags = int(dollTexel(${FLAGS_AT}).x + 0.5);
  vec3 shaped = position;
  vec3 shapedNormal = normal;
  if ((flags & 2) != 0) {
    shaped = ${SHAPE_WOMAN_ATTRIBUTE}.xyz;
    shapedNormal = ${NORMAL_WOMAN_ATTRIBUTE}.xyz;
  } else if ((flags & 4) != 0) {
    shaped = ${SHAPE_PORTLY_ATTRIBUTE}.xyz;
    shapedNormal = ${NORMAL_PORTLY_ATTRIBUTE}.xyz;
  }
  vec3 pull = vec3(0.0);
  if ((int(roleKind.y + 0.5) & ${CAPPED}) != 0 && int(roleKind.x + 0.5) != ${ROLE.LOCKS} && (flags & ${PEAKED}) == 0) {
    float low = clamp(1.0 - (shaped.y - ${glslFloat(KNIT_PULL.rim)}) / ${glslFloat(KNIT_PULL.high)}, 0.0, 1.0);
    float wider = ${glslFloat(KNIT_PULL.stretch)} * min(1.0, low / ${glslFloat(KNIT_PULL.fold)});
    pull = vec3(shaped.x * wider, -low * (${glslFloat(KNIT_PULL.drop)} - ${glslFloat(KNIT_PULL.slant)} * shaped.z), shaped.z * wider);
  }
  vec2 tucked = dollTucked(shaped, flags);
  vec3 tuck = ${glslFloat(UNDER_CAP.inward)} * tucked.x * (vec3(0.0, ${glslFloat(UNDER_CAP.y)}, ${glslFloat(UNDER_CAP.z)}) - shaped);
  float age = dollTexel(${PERSON_AT}).z;
  if (age < ${UNDER_AGE.toFixed(1)}) {
    float size = dollYoung(shaped, shapedNormal, (flags & ${BUILD.GIRL}) != 0, age, mix(float(a == ${HEAD}), float(b == ${HEAD}), bones.z));
    pull *= size;
    tuck *= size;
  }
  shaped += pull;
  if ((bones.z < 0.5 ? a : b) == ${HOLDING}) {
    float closed = dollTexel(${CLOSED_AT}).w;
    if (closed > 0.0) dollCloseHand(shaped, shapedNormal, flags, closed, vec2(dollTexel(${LEAN_OUT_AT}).w, dollTexel(${LEAN_UP_AT}).w));
  }
  int role = int(roleKind.x + 0.5);
  dollOwn.xyz = shaped;
  shaped = personOf(shaped, shapedNormal, role, a, b, bones.z, dollOwn.w, (flags & 2) != 0) + tuck;
  vec4 cuts = dollTexel(${CUTS_AT});
  vec4 flagged = dollTexel(${FLAGS_AT});
  vec2 hung = (flags & 4) != 0 ? vec2(${SHAPE_PORTLY_ATTRIBUTE}.w, ${NORMAL_PORTLY_ATTRIBUTE}.w) : vec2(${SHAPE_WOMAN_ATTRIBUTE}.w, ${NORMAL_WOMAN_ATTRIBUTE}.w);
  float hangs = role == ${ROLE.ARM} ? flagged.z * step(cuts.x, position.y) : (role == ${ROLE.LEGS} ? flagged.w * step(cuts.y, position.y) : flagged.z);
  vec3 rest = shaped + hangs * vec3(hung.x, 0.0, hung.y);
  vec3 pa = dollTexel(2 * a).xyz + dollTurn(qa, rest);
  vec3 pb = dollTexel(2 * b).xyz + dollTurn(qb, rest);
  p = dollShown() ? mix(pa, pb, bones.z) : vec3(0.0);
  n = normalize(mix(dollTurn(qa, shapedNormal), dollTurn(qb, shapedNormal), bones.z));
  if (a == ${TORSO} && (b == ${LEFT_ARM} || b == ${RIGHT_ARM}) && bones.z > 0.0 && bones.z < 1.0 && dollShown()) {
    vec3 down = vec3(0.0, -1.0, 0.0);
    vec4 qt = dollTexel(1);
    vec4 ql = dollTexel(2 * b + 1);
    float share = ${glslFloat(ARMPIT_MIX)} * 4.0 * bones.z * (1.0 - bones.z) * (1.0 - smoothstep(${glslFloat(ARMPIT_TOP_FULL_Y)}, ${glslFloat(ARMPIT_TOP_GONE_Y)}, rest.y)) * smoothstep(${glslFloat(ARMPIT_RAISE_FROM)}, ${glslFloat(ARMPIT_RAISE_TO)}, 1.0 - dot(dollTurn(ql, down), dollTurn(qt, down)));
    if (share > 0.0) {
      vec4 qc = dot(qt, ql) < 0.0 ? -ql : ql;
      vec4 qm = normalize(qt + qc);
      vec3 joint = b == ${LEFT_ARM} ? vec3(${SHOULDER_JOINTS[0].map(glslFloat).join(", ")}) : vec3(${SHOULDER_JOINTS[1].map(glslFloat).join(", ")});
      p = mix(p, dollTexel(0).xyz + dollTurn(qt, joint) + dollTurn(qm, rest - joint), share);
      n = normalize(mix(n, dollTurn(qm, shapedNormal), share));
    }
  }
  if (roleKind.z + roleKind.w > 0.0 && dollShown()) p = mix(dollHairLies(p + dollTurn(dollTexel(1), dollSway(${LANE_FIRST[0]}, roleKind.z, rest) + dollSway(${LANE_FIRST[1]}, roleKind.w, rest)), roleKind.z, rest), p, tucked.y);
}
vec3 dollColour() { return dollTexel(${PALETTE_AT} + int(roleKind.x + 0.5)).rgb; }`;

/** What a body region shows where the cuts put it: bare skin, the top, the trousers, the shoes (their roles, in this order). */
const PICK = { BARE: 0, TOP: 1, PANTS: 2, SHOES: 3 } as const;
/** Behind the ridge of her shoulders (rest z, m), a scoop runs no lower than her neck's base (m, her rest): as high as its front comes over the ridge, so the two meet there. */
const SHOULDER_RIDGE_Z = -0.03;
const BACK_NECKLINE = 1.457;
/** The upright axis (rest z, m) of the cone a crew neck is cut by, opening upward at 45 degrees: a level cut runs out along the nearly level tops of the shoulders. It stands forward of the neck's middle, so the ring rides higher behind and dips in front. */
const NECK_AXIS_Z = -0.015;
/** A crew neck's rib ends in a stitched groove this wide (m) each side of its middle, sunk this deep (m) and shaded so. */
const RIB_GROOVE_HALF = 0.003;
const RIB_GROOVE_SINK = -0.0003;
const RIB_GROOVE_SHADE = 0.86;
/** A scoop's hem ends in the same groove, this far (m) down the cloth from its edge: narrower than a crew neck's rib. */
const SCOOP_HEM = 0.0122;
/** A scoop's distance to its edge is held within this (m): past it its estimate runs away and only the side counts. Its curve's slope is read up to the second (m) nearer the edge. */
const SCOOP_REACH = 0.15;
const SCOOP_SLOPE_REACH = 0.01;
/** The scoop dips this far (m) at her middle and not at all this far out: her skin lies back between her breasts, so from above a level cut draws a peak there. */
const SCOOP_DIP = 0.004;
const SCOOP_DIP_HALF = 0.06;
/** The least screen span (m) an edge is spread over: no division by a derivative of 0. */
const LEAST_SPAN = 1e-6;
/** The body's skin above this (m, the man's rest: under the neck, over every hand) takes the torso's cut too, so a neckline falling between a shirt row and the neck's skin row is cut sharp instead of blended along the triangle. */
const NECK_SKIN_FROM = 1.3;
/** Cut-offs fray (m) over this much above the leg's cut and drop threads this far below it; long trousers (cut under this) do not. */
const FRAY_ABOVE = 0.012;
const FRAY_BELOW = 0.01;
const FRAY_FROM = 0.05;
/** A loose thread's colour (linear): bleached indigo. */
const FRAY_THREAD = [0.62, 0.66, 0.72] as const;
/** The steepest a fabric's relief may tilt the normal (rise over run): woven crests reach 0.24, a jump between two fabrics at a cut would glint. */
const BUMP_SLOPE = 0.3;

/** A knitted cap over its folded edge (v of the star's print, 6 cm a unit): this dark, from `blur` under the fold to as far over it, and darker still right over the fold, by `shadow` fading out over `reach`. */
const KNIT = { fold: KNIT_FOLD_V, blur: 0.03, crown: 0.84, shadow: 0.4, reach: 0.14 } as const;

/** Each role's fabric, or the outfit's (its top's, trousers', shoes'), or a crown's: a cap's twill over the head, else hair. */
const OUTFIT_TOP = -1;
const OUTFIT_PANTS = -2;
const OUTFIT_SHOES = -3;
const CROWN = -4;
const ROLE_FABRIC: Record<keyof typeof ROLE, number> = {
  SHIRT: OUTFIT_TOP, SKIN: FABRIC.SKIN, LEGS: OUTFIT_PANTS, HAIR: CROWN, SHOE: OUTFIT_SHOES, BRIM: FABRIC.TWILL, BADGE: FABRIC.NONE, EYES: FABRIC.NONE, LOCKS: FABRIC.HAIR,
  MUSTACHE: FABRIC.HAIR, TIE: FABRIC.TWILL, COLLAR: FABRIC.COTTON, ARM: OUTFIT_TOP, BELT: FABRIC.LEATHER, BUCKLE: FABRIC.NONE, SOLE: FABRIC.NONE, PATCH: FABRIC.TWILL,
};
/** The registry material of the roles that are not their fabric's (metal, glass, rubber; `FABRIC_MATERIAL` names the rest). */
const ROLE_MATERIAL: Partial<Record<keyof typeof ROLE, MaterialId>> = { BADGE: MAT.BADGE_METAL, BUCKLE: MAT.BUCKLE_METAL, EYES: MAT.EYE_GLASS, SOLE: MAT.SOLE_RUBBER };
/** A role's own roughness, over its fabric's (-1: the fabric's): metal, glass and rubber. */
const ROLE_ROUGHNESS: Partial<Record<keyof typeof ROLE, number>> = { BADGE: 0.3, BUCKLE: 0.3, EYES: 0.1, SOLE: 0.8 };
const ROLE_METAL: Partial<Record<keyof typeof ROLE, number>> = { BADGE: 1, BUCKLE: 1 };
/** A role's own env share over its fabric's (-1: the fabric's): the metal and the eyes mirror the studio, a rubber sole barely. */
const ROLE_ENV: Partial<Record<keyof typeof ROLE, number>> = { BADGE: 1, BUCKLE: 1, EYES: 1, SOLE: 0.25 };

const byRole = (table: Partial<Record<keyof typeof ROLE, number>>, absent: number): number[] =>
  Object.entries(ROLE).sort(([, a], [, b]) => a - b).map(([name]) => table[name as keyof typeof ROLE] ?? absent);

const DECAL_LAYERS = DRESS_DECALS.length;
const FRONT_TEXELS = DECAL_FACE_AT["-z"];
const SIDE_TEXELS = DECAL_FACE_AT["-x"] - DECAL_FACE_AT["+x"];

/**
 * The garment cuts (both stages, `dolls` declared): a body vertex's region (torso, arm, leg, foot by its role) takes its
 * colour from where the slot's cuts put its rest point; `pick` is the strongest region's (`PICK`).
 */
const DOLL_CUTS = /* glsl */ `
vec4 dollRow(int x, int slot) { return texelFetch(dolls, ivec2(x, slot), 0); }
const int DOLL_PICK_ROLE[4] = int[4](${ROLE.SKIN}, ${ROLE.SHIRT}, ${ROLE.LEGS}, ${ROLE.SHOE});
vec3 dollPicked(int slot, int pick) { return dollRow(${PALETTE_AT} + DOLL_PICK_ROLE[pick], slot).rgb; }
int dollNeckPower(vec4 scoop) {
  return (int(scoop.w + 0.5) >> 16) & 15;
}
bool dollGloved(vec4 scoop) {
  return ((int(scoop.w + 0.5) >> ${GLOVED_SHIFT}) & 1) != 0;
}
// A scoop's height (m) and how fast it climbs, aside m from her middle.
float dollScoopHeight(vec4 scoop, float aside) {
  float dip = max(1.0 - aside * aside / ${glslFloat(SCOOP_DIP_HALF ** 2)}, 0.0);
  return mix(scoop.x, scoop.y, pow(aside / max(scoop.z, 0.001), float(dollNeckPower(scoop)))) - ${glslFloat(SCOOP_DIP)} * dip * dip;
}
float dollScoopSlope(vec4 scoop, float aside) {
  float power = float(dollNeckPower(scoop));
  float wide = max(scoop.z, 0.001);
  float dip = max(1.0 - aside * aside / ${glslFloat(SCOOP_DIP_HALF ** 2)}, 0.0);
  return (scoop.y - scoop.x) * power / wide * pow(aside / wide, power - 1.0) + ${glslFloat((4 * SCOOP_DIP) / SCOOP_DIP_HALF ** 2)} * aside * dip;
}
// The rest point the neckline is read at: the man's p for a crew neck, her own for a scoop (his lies unevenly on her).
vec3 dollNeckPoint(vec4 scoop, vec3 p, vec3 hers) {
  return dollNeckPower(scoop) == ${ROUND_NECK} ? p : hers;
}
// The height of the neckline over rest point p: skin above it, cloth below.
float dollNeckline(vec4 scoop, vec3 p) {
  float ahead = p.z - ${glslFloat(NECK_AXIS_Z)};
  if (dollNeckPower(scoop) == ${ROUND_NECK}) return scoop.x + sqrt(p.x * p.x + ahead * ahead);
  float curve = dollScoopHeight(scoop, abs(p.x));
  return p.z > ${glslFloat(SHOULDER_RIDGE_Z)} ? curve : max(curve, ${glslFloat(BACK_NECKLINE)});
}
vec3 dollCut(int slot, vec3 p, vec3 neck, vec4 region, out int pick) {
  vec4 cuts = dollRow(${CUTS_AT}, slot);
  vec4 scoop = dollRow(${CUTS_AT + 1}, slot);
  bool scooped = neck.y > dollNeckline(scoop, neck);
  ivec4 picks = ivec4(p.y < cuts.z ? ${PICK.PANTS} : (scooped ? ${PICK.BARE} : ${PICK.TOP}), p.y < cuts.x ? (dollGloved(scoop) ? ${PICK.SHOES} : ${PICK.BARE}) : ${PICK.TOP}, p.y < cuts.y ? ${PICK.BARE} : ${PICK.PANTS}, p.y < cuts.w ? ${PICK.SHOES} : ${PICK.BARE});
  int strongest = region.x >= max(region.y, max(region.z, region.w)) ? 0 : (region.y >= max(region.z, region.w) ? 1 : (region.z >= region.w ? 2 : 3));
  pick = region.x + region.y + region.z + region.w > 0.0 ? picks[strongest] : ${PICK.BARE}; // no region weight (a hand without a glove, a shell): never a garment picked by rest height alone
  vec4 share = region / max(region.x + region.y + region.z + region.w, 0.0001);
  return share.x * dollPicked(slot, picks.x) + share.y * dollPicked(slot, picks.y) + share.z * dollPicked(slot, picks.z) + share.w * dollPicked(slot, picks.w);
}`;

/** The fragment's tables and helpers: fabric by pick and by role, and the bump (three's `perturbNormalArb`, from a height's screen slopes). */
/** The parts (`PARTS`: the torso 0, the head 1) a first-person eye inside the body does not see: `applyDolls`' `viewHidden` slot draws its skin only where it rides other parts more. */
const VIEW_HIDDEN_LAST_PART = 1;
/** The eyes' middle row in a face cell's v; the baked pupils sit within a texel of it and 2 of `EYE_U` (measured on the atlas). */
const EYE_V = printV(hisFace().eyes.print);
/** The iris warp's spread (a Gaussian's sigma) across and up a face cell: 3 and 1.5 texels, about half an eye's opening, so the lids barely move. Tuned by feel against the atlas. */
const EYE_SPREAD_U = 3 / PRINT_TEXELS;
const EYE_SPREAD_V = 1.5 / PRINT_TEXELS;
/** Past 3 sigmas (squared) the warp is under 1 % of its shift: the fragment skips it. */
const EYE_WARP_END = 9;
/** A human eyeball's radius (m): its iris moves this far times the turn's sine; one scale serves u and v, the face cell's texels being near square on the head. */
const EYEBALL_RADIUS_M = 0.012;
const EYE_SHIFT_PER_RAD = EYEBALL_RADIUS_M / (2 * FACE_HALF_WIDTH);

const DOLL_FRAGMENT_COMMON = /* glsl */ `
uniform sampler2D dolls;
uniform sampler2D prints;
uniform sampler2D faceRelief;
uniform float uRim;
uniform float uSkinSss;
uniform highp sampler2DArray fabrics;
uniform highp sampler2DArray decals;
varying vec4 vPrint;
flat varying int vDollRole;
// MSAA shades a pixel's centre even off a sliver triangle; centroid keeps the region weights between their vertices' 0 and 1.
centroid varying vec4 vDollRegion;
varying vec4 vDollOwn;
varying vec3 vDollColour;
flat varying int vDollSlot;
flat varying int vDollWord;
varying float vDollHidden;
varying vec3 vDollNeckP;
uniform int uViewHidden;
${DOLL_CUTS}
// How much of a face print's point (u, v) is an eye: 1 at its middle, 0 from the lids out.
float dollEyeShare(vec2 uv) {
  vec2 off = vec2((abs(uv.x - 0.5) - ${glslFloat(EYE_U)}) / ${glslFloat(EYE_SPREAD_U)}, (uv.y - ${glslFloat(EYE_V)}) / ${glslFloat(EYE_SPREAD_V)});
  float spread = dot(off, off);
  return spread > ${glslFloat(EYE_WARP_END)} ? 0.0 : exp(-0.5 * spread);
}
// A face print's (u, v) warped so each iris moves by the slot's eye turn (its orb texels' w), fading out toward the lids, which stay put.
vec2 dollEyes(vec2 uv, float share, int slot) {
  vec2 turn = vec2(dollRow(${ORBS_AT}, slot).w, dollRow(${ORBS_AT + 1}, slot).w);
  return uv - share * ${glslFloat(EYE_SHIFT_PER_RAD)} * vec2(turn.x, -turn.y);
}
const float DOLL_RELIEF[${FABRIC.NONE}] = float[${FABRIC.NONE}](${FABRIC_RELIEF.map(glslFloat).join(", ")});
const float DOLL_CONTRAST[${FABRIC.NONE}] = float[${FABRIC.NONE}](${FABRIC_CONTRAST.map(glslFloat).join(", ")});
const float DOLL_FABRIC_ROUGHNESS[${FABRIC.NONE + 1}] = float[${FABRIC.NONE + 1}](${FABRIC_ROUGHNESS.map(glslFloat).join(", ")});
const float DOLL_FABRIC_ENV[${FABRIC.NONE + 1}] = float[${FABRIC.NONE + 1}](${FABRIC_ENV.map(glslFloat).join(", ")});
const int DOLL_ROLE_FABRIC[${ROLES}] = int[${ROLES}](${byRole(ROLE_FABRIC, FABRIC.NONE).join(", ")});
const float DOLL_ROLE_ROUGHNESS[${ROLES}] = float[${ROLES}](${byRole(ROLE_ROUGHNESS, -1).map(glslFloat).join(", ")});
const float DOLL_ROLE_METAL[${ROLES}] = float[${ROLES}](${byRole(ROLE_METAL, 0).map(glslFloat).join(", ")});
const float DOLL_ROLE_ENV[${ROLES}] = float[${ROLES}](${byRole(ROLE_ENV, -1).map(glslFloat).join(", ")});
// The curve steepens within a hem's width, so its slope is read again halfway to the edge: read once, the hem pinches at the U's corners.
float dollScoopHem(vec4 scoop, vec3 p, vec3 n) {
  float side = p.x < 0.0 ? -n.x : n.x;
  float under = dollScoopHeight(scoop, abs(p.x)) - p.y;
  float slopeHere = dollScoopSlope(scoop, abs(p.x));
  float acrossHere = side * slopeHere - n.y;
  float partHere = sqrt(max(1.0 + slopeHere * slopeHere - acrossHere * acrossHere, 0.01));
  float inward = clamp(0.5 * under / partHere, ${glslFloat(-SCOOP_SLOPE_REACH)}, ${glslFloat(SCOOP_SLOPE_REACH)}) * (slopeHere - acrossHere * side) / partHere;
  float slope = dollScoopSlope(scoop, max(abs(p.x) - inward, 0.0));
  float across = side * slope - n.y;
  float curve = under / sqrt(max(1.0 + slope * slope - across * across, 0.01));
  float base = (${glslFloat(BACK_NECKLINE)} - p.y) / sqrt(max(1.0 - n.y * n.y, 0.01));
  float behind = (${glslFloat(SHOULDER_RIDGE_Z)} - p.z) / sqrt(max(1.0 - n.z * n.z, 0.01));
  return clamp(max(curve, min(base, behind)), ${glslFloat(-SCOOP_REACH)}, ${glslFloat(SCOOP_REACH)});
}
// How far (m) down the cloth from the neckline's edge the rest point p is (under 0: up the skin). A crew neck's: its height under the cut, over how fast the two part along the body there, whose rest normal is n.
float dollHem(vec4 scoop, vec3 p, vec3 n) {
  float down = 0.0; // One way out: Windows' shader compiler warns of an early return's value on every page.
  if (dollNeckPower(scoop) != ${ROUND_NECK}) down = dollScoopHem(scoop, p, n);
  else {
    float ahead = p.z - ${glslFloat(NECK_AXIS_Z)};
    float outward = (n.x * p.x + n.z * ahead) / max(sqrt(p.x * p.x + ahead * ahead), 0.001);
    float across = outward - n.y;
    down = (dollNeckline(scoop, p) - p.y) / sqrt(max(2.0 - across * across, 0.01));
  }
  return down;
}
// The share (0 to a half) of a pixel spanning span (m), its middle down (m) from a scoop's edge, that lies over the edge. A crew neck's edge stays sharp.
float dollOverEdge(vec4 scoop, float down, float span) {
  return dollNeckPower(scoop) == ${ROUND_NECK} ? 0.0 : max(0.5 - abs(down) / max(span, ${glslFloat(LEAST_SPAN)}), 0.0);
}
// The rib's groove at off (m) from its middle, 1 at its deepest, where a pixel spans spread (m): one thinner than a pixel is a pixel wide and as much fainter, or it would come and go as he moves.
float dollGrooveAt(float off, float spread) {
  float wide = max(${glslFloat(RIB_GROOVE_HALF)}, spread);
  return ${glslFloat(RIB_GROOVE_HALF)} / wide * (1.0 - smoothstep(0.5, 1.0, abs(off) / wide));
}
int dollPickFabric(int pick, int kit) { return pick == ${PICK.BARE} ? ${FABRIC.SKIN} : (kit >> (4 * (pick - 1))) & 15; }
int dollRoleFabric(int role, int kit, int flags) {
  int fabric = DOLL_ROLE_FABRIC[role];
  if (fabric == ${CROWN}) return (flags & ${CAPPED}) == 0 ? ${FABRIC.HAIR} : ((flags & ${PEAKED}) != 0 ? ${FABRIC.TWILL} : ${FABRIC.JERSEY});
  return fabric < 0 ? (kit >> (4 * (-fabric - 1))) & 15 : fabric;
}
vec3 dollBump(vec3 surfPos, vec3 surfNorm, vec2 dHdxy, float facing) {
  vec3 sigmaX = dFdx(surfPos);
  vec3 sigmaY = dFdy(surfPos);
  vec2 steepest = ${glslFloat(BUMP_SLOPE)} * vec2(length(sigmaX), length(sigmaY));
  dHdxy = clamp(dHdxy, -steepest, steepest);
  vec3 r1 = cross(sigmaY, surfNorm);
  vec3 r2 = cross(surfNorm, sigmaX);
  float det = dot(sigmaX, r1) * facing;
  vec3 grad = sign(det) * (dHdxy.x * r1 + dHdxy.y * r2);
  return normalize(abs(det) * surfNorm - grad);
}
${FACE_PAINT_COMMON}`;

/**
 * The cloth over a fragment: the cut colour blended over the vertex colour by how much body region the fragment is, the
 * fabric's weave (triplanar on the rest point, so it rides the body) darkening its hollows, cut-offs' fray, then the
 * outfit's decals on the body itself, never a shell over it (relief and shade on its cloth, paint on any of it). The rest point and normal are the spray patch's `vSprayP`/`vSprayN`.
 */
const CLOTH_FRAGMENT = /* glsl */ `
vec3 dollP = vSprayP;
vec3 dollN = normalize(vSprayN);
int dollPick;
vec4 dollCuts = dollRow(${CUTS_AT}, vDollSlot);
vec4 dollScoop = dollRow(${CUTS_AT + 1}, vDollSlot);
int dollKit = int(dollScoop.w + 0.5);
vec3 dollNeckP = vDollNeckP;
vec3 dollNeckN = dollNeckPower(dollScoop) == ${ROUND_NECK} ? dollN : normalize(cross(dFdx(vDollNeckP), dFdy(vDollNeckP)));
vec3 dollCutColour = dollCut(vDollSlot, dollP, dollNeckP, vDollRegion, dollPick);
float dollDown = dollHem(dollScoop, dollNeckP, dollNeckN);
float dollHemOff = dollDown - (dollNeckPower(dollScoop) == ${ROUND_NECK} ? dollScoop.z : ${glslFloat(SCOOP_HEM)});
float dollHemSpan = fwidth(dollHemOff);
float dollOver = vDollRegion.x * dollOverEdge(dollScoop, dollDown, dollHemSpan);
if (dollOver > 0.0) dollCutColour += (dollDown > 0.0 ? -dollOver : dollOver) * (dollPicked(vDollSlot, ${PICK.TOP}) - dollPicked(vDollSlot, ${PICK.BARE}));
float dollOnBody = min(vDollRegion.x + vDollRegion.y + vDollRegion.z + vDollRegion.w, 1.0);
vec3 dollCloth = mix(vDollColour, dollCutColour, dollOnBody);
int dollRoleHere = vDollRole & ${ON_BODY_MESH - 1};
int dollFlags = int(dollRow(${FLAGS_AT}, vDollSlot).x + 0.5);
float dollOverFold = vPrint.y - ${glslFloat(KNIT.fold)};
if (vDollRole == ${ROLE.HAIR} && (dollFlags & ${CAPPED | PEAKED}) == ${CAPPED}) dollCloth *= 1.0 - smoothstep(${glslFloat(-KNIT.blur)}, ${glslFloat(KNIT.blur)}, dollOverFold) * (${glslFloat(1 - KNIT.crown)} + ${glslFloat(KNIT.shadow)} * (1.0 - smoothstep(0.0, ${glslFloat(KNIT.reach)}, dollOverFold)));
// Any region weight takes the pick's fabric: switching to the role's at 0.5 made a wrist's relief jump (an arm's role fabric is the top's) and glint.
int dollFabric = dollOnBody > 0.0 ? dollPickFabric(dollPick, dollKit) : dollRoleFabric(dollRoleHere, dollKit, dollFlags);
int dollWeaveAt = min(dollFabric, ${FABRIC.NONE - 1});
vec3 dollPlanes = pow(abs(dollN), vec3(4.0));
dollPlanes /= dollPlanes.x + dollPlanes.y + dollPlanes.z;
vec3 dollTile = dollP / ${glslFloat(FABRIC_TILE)};
float dollLayer = float(dollWeaveAt >> 2);
vec4 dollWeave = dollPlanes.x * texture(fabrics, vec3(dollTile.zy, dollLayer)) + dollPlanes.y * texture(fabrics, vec3(dollTile.xz, dollLayer)) + dollPlanes.z * texture(fabrics, vec3(dollTile.xy, dollLayer));
float dollRise = dollWeave[dollWeaveAt & 3];
float dollWoven = float(dollFabric < ${FABRIC.NONE});
dollCloth *= 1.0 + dollWoven * DOLL_CONTRAST[dollWeaveAt] * (dollRise - 0.5) * 2.0;
float dollHeight = dollWoven * DOLL_RELIEF[dollWeaveAt] * dollRise;
float dollAbove = dollP.y - dollCuts.y;
float dollFray = dollPick == ${PICK.PANTS} || dollRoleHere == ${ROLE.LEGS} ? 1.0 - smoothstep(0.0, ${glslFloat(FRAY_ABOVE)}, dollAbove) : (dollPick == ${PICK.BARE} && vDollRegion.z > 0.5 ? 1.0 - smoothstep(0.0, ${glslFloat(FRAY_BELOW)}, -dollAbove) : 0.0);
dollFray *= step(${glslFloat(FRAY_FROM)}, dollCuts.y) * step(${glslFloat(-FRAY_BELOW)}, dollAbove) * step(dollAbove, ${glslFloat(FRAY_ABOVE)});
dollCloth = mix(dollCloth, vec3(${FRAY_THREAD.map(glslFloat).join(", ")}), dollFray * smoothstep(0.45, 0.7, dollWeave.g));
float dollRibbed = step(0.5, dollOnBody) * float(dollPick == ${PICK.TOP}) * step(0.001, dollScoop.z);
float dollGroove = dollRibbed * dollGrooveAt(dollHemOff, dollHemSpan);
dollCloth *= mix(1.0, ${glslFloat(RIB_GROOVE_SHADE)}, dollGroove);
dollHeight += dollGroove * ${glslFloat(RIB_GROOVE_SINK)};
int dollDecalLayer = (dollKit >> 12) & 15;
vec3 dollFacing = abs(dollN);
bool dollSideways = dollFacing.x >= dollFacing.z;
float dollAcross = dollSideways ? (dollP.z + ${glslFloat(DECAL_HALF_Z)}) / ${glslFloat(2 * DECAL_HALF_Z)} : (dollP.x + ${glslFloat(DECAL_HALF_X)}) / ${glslFloat(2 * DECAL_HALF_X)};
float dollFaceAt = dollSideways ? (dollN.x > 0.0 ? ${glslFloat(DECAL_FACE_AT["+x"])} : ${glslFloat(DECAL_FACE_AT["-x"])}) : (dollN.z > 0.0 ? ${glslFloat(DECAL_FACE_AT["+z"])} : ${glslFloat(DECAL_FACE_AT["-z"])});
vec2 dollDecalSt = vec2((dollFaceAt + clamp(dollAcross, 0.0, 1.0) * (dollSideways ? ${glslFloat(SIDE_TEXELS)} : ${glslFloat(FRONT_TEXELS)})) / ${glslFloat(DECAL_W)}, (dollP.y - ${glslFloat(DECAL_Y[0])}) / ${glslFloat(DECAL_Y[1] - DECAL_Y[0])});
float dollDecalOn = float(vDollRole >= ${ON_BODY_MESH} && dollDecalLayer < ${DECAL_LAYERS}) * step(0.0, dollAcross) * step(dollAcross, 1.0) * step(0.0, dollDecalSt.y) * step(dollDecalSt.y, 1.0) * step(dollFacing.y, max(dollFacing.x, dollFacing.z));
int dollDecalLayerAt = min(dollDecalLayer, ${DECAL_LAYERS - 1});
vec4 dollDecal = texture(decals, vec3(dollDecalSt, float(dollDecalLayerAt)));
float dollPaint = texelFetch(decals, ivec3(ivec2(clamp(dollDecalSt, 0.0, 0.9999) * vec2(${DECAL_W}.0, ${DECAL_H}.0)), dollDecalLayerAt), 0).b * 255.0;
float dollOnCloth = dollDecalOn * step(0.5, dollOnBody) * float(dollPick != ${PICK.BARE});
dollCloth *= mix(1.0, dollDecal.r * 255.0 / ${glslFloat(DECAL_FLAT)}, dollOnCloth);
dollHeight += dollOnCloth * (dollDecal.g * 255.0 - ${glslFloat(DECAL_FLAT)}) * ${glslFloat(DECAL_RAISE_STEP)};
if (dollPaint < ${glslFloat(DECAL_NO_PAINT - 0.5)}) dollCloth = mix(dollCloth, dollRow(${PALETTE_AT} + int(dollPaint + 0.5), vDollSlot).rgb, dollDecal.a * dollDecalOn);
diffuseColor.rgb *= dollCloth;
float dollRoughness = DOLL_ROLE_ROUGHNESS[dollRoleHere] >= 0.0 ? DOLL_ROLE_ROUGHNESS[dollRoleHere] : DOLL_FABRIC_ROUGHNESS[min(dollFabric, ${FABRIC.NONE})];
float dollMetalness = DOLL_ROLE_METAL[dollRoleHere];
float dollEnv = DOLL_ROLE_ENV[dollRoleHere] >= 0.0 ? DOLL_ROLE_ENV[dollRoleHere] : DOLL_FABRIC_ENV[min(dollFabric, ${FABRIC.NONE})];
float dollSkin = float(dollFabric == ${FABRIC.SKIN});
if (dollOver > 0.0) {
  int dollOverFabric = dollPickFabric(dollDown > 0.0 ? ${PICK.BARE} : ${PICK.TOP}, dollKit);
  dollRoughness = mix(dollRoughness, DOLL_FABRIC_ROUGHNESS[dollOverFabric], dollOver);
  dollEnv = mix(dollEnv, DOLL_FABRIC_ENV[dollOverFabric], dollOver);
  dollSkin = mix(dollSkin, float(dollOverFabric == ${FABRIC.SKIN}), dollOver);
}`;

/**
 * The print over a fragment: the atlas cell's texel at the vertex's (u, v), held inside the cell, over the cloth by its
 * alpha and the vertex's weight; a face's relief raises its brows, lips and chin where its picture shows. Cell -1 is the
 * slot's face (its flags texel's y). `dollPixel`: what a pixel spans there (m), facing the eye (the same all over the screen at one depth), and along the turned face, at most three times that.
 */
const PRINT_FRAGMENT = /* glsl */ `
vec2 dollPixel = vec2(abs(vViewPosition.z) * length(dFdx(vViewPosition.xy / vViewPosition.z)));
dollPixel.y = clamp(max(fwidth(dollP.x), fwidth(dollP.y)), dollPixel.x, 3.0 * dollPixel.x);
if (vPrint.w > 0.0) {
  vec2 printUv = clamp(vPrint.xy, ${(0.5 / PRINT_TEXELS).toFixed(5)}, ${(1 - 0.5 / PRINT_TEXELS).toFixed(5)});
  float printCell = floor(vPrint.z + 0.5);
  // The capped man's picture wears dark glasses: nothing of his eyes shows to move.
  float eyeShare = printCell < ${glslFloat(PRINT_CELL.BADGE - 0.5)} && printCell != ${glslFloat(PRINT_CELL.CAP_MAN)} ? dollEyeShare(printUv) : 0.0;
  vec2 inkUv = eyeShare > 0.0 ? dollEyes(printUv, eyeShare, vDollSlot) : printUv;
  vec4 ink = texture2D(prints, vec2(inkUv.x, (printCell + inkUv.y) / ${PRINT_CELLS}.0));
  // Over a shut eye the picture shows bare skin.
  if (eyeShare > 0.0) ink.a *= 1.0 - eyeShare * dollRow(${LIDS_AT}, vDollSlot).w;
  if (vPrint.z < ${glslFloat(PRINT_CELL.BADGE - 0.5)}) {
    ${FACE_FRAGMENT}
    dollHeight += ${glslFloat(FACE_RELIEF)} * (texture2D(faceRelief, printUv).r * 2.0 - 1.0) * ink.a * vPrint.w * (1.0 - faceNearness);
  } else diffuseColor.rgb = mix(diffuseColor.rgb, ink.rgb, ink.a * vPrint.w);
}`;

/** Splashes of paint on an artist's clothes: a grid of 6 cm cells over the resting body, a blot of its own colour and place in about half of them. */
const PAINT_FRAGMENT = /* glsl */ `
if ((vDollWord & ${MARK.paint}) != 0 && dollSkin < 0.5 && dollP.y < 1.4) {
  vec2 paintAt = vec2(dollP.x + 0.4 * dollP.z, dollP.y) * 16.0;
  vec2 paintCell = floor(paintAt);
  vec3 paintDraw = fract(sin(vec3(dot(paintCell, vec2(127.1, 311.7)), dot(paintCell, vec2(269.5, 183.3)), dot(paintCell, vec2(419.2, 371.9)))) * 43758.5453);
  float paintBlot = 1.0 - smoothstep(0.3 * paintDraw.z, 0.3 * paintDraw.z + 0.06, distance(fract(paintAt), 0.3 + 0.4 * paintDraw.xy));
  vec3 paintColour = 0.5 + 0.5 * cos(6.2832 * (paintDraw.x + vec3(0.0, 0.33, 0.67)));
  diffuseColor.rgb = mix(diffuseColor.rgb, paintColour * paintColour, paintBlot * step(0.45, paintDraw.z));
}`;

/** 1 on the tiers that can draw the skin's subsurface look (high, ultra), 0 elsewhere; the rim light's slider is its strength (`RIM_LIGHT`). One switch every dummy material shares (a uniform, so no program changes). */
export const SKIN_SSS = { value: 0 };

/** After a plain skin shader's fresnel look (three.js forum, "Skin shader WIP"): blood under the edge, deeper albedo at grazing angles, a soft warm rim. */
const SKIN_BLOOD = [0.15, 0.02, 0.03] as const;
/** The albedo's edge: how far it goes toward its square (saturated, same luma), how much darker, and the colour-to-luma ratio's cap (a blue texel of the face print has a ratio near 14: unbounded it flared); the rim's share is of the albedo itself. Tuned from shots: the forum's full square and 0.5 added rim glowed orange at game distances. */
const SKIN_EDGE_SATURATION = 0.5;
const SKIN_EDGE_DEPTH = 0.9;
const SKIN_TONE_RATIO_MAX = 2.0;
const SKIN_RIM = 0.1;
/** The dark-shade blood tint's share, and the albedo luma (linear) under which it fades to the dark skin's share: a flat add of blood on dark skin glows red. */
const SKIN_SHADE_TINT = 0.25;
const SKIN_DARK_SHARE = 0.3;
const SKIN_DARK_LUMA_FROM = 0.04;
const SKIN_DARK_LUMA_TO = 0.3;

/** Skin fragments' albedo: deeper, more saturated and bloodied toward the edge, plus a rim; arithmetic on the view normal, no fetch. The print's varying is extrapolated at a silhouette sample, so its albedo can be negative there: clamped before the colour-to-luma ratio, which blew it up to a bright sparkle. Declares `skinBlood` (the tint with its edge share) for the shade after the lights. */
const SKIN_FRAGMENT = /* glsl */ `
float skinSss = uSkinSss * uRim * dollSkin;
vec3 skinBlood = vec3(0.0);
if (skinSss > 0.0) {
  float skinFresnel = skinSss * (1.0 - clamp(dot(normalize(vNormal), normalize(vViewPosition)), 0.0, 1.0));
  float skinSublit = skinFresnel * skinFresnel;
  vec3 skinAlbedo = max(diffuseColor.rgb, vec3(0.0));
  float skinLuma = dot(skinAlbedo, vec3(0.2126, 0.7152, 0.0722));
  vec3 skinDeep = skinAlbedo * mix(vec3(1.0), min(skinAlbedo / max(skinLuma, 0.0001), vec3(${glslFloat(SKIN_TONE_RATIO_MAX)})), ${glslFloat(SKIN_EDGE_SATURATION)}) * ${glslFloat(SKIN_EDGE_DEPTH)};
  skinDeep *= vec3(1.0) + vec3(${SKIN_BLOOD.map(glslFloat).join(", ")});
  diffuseColor.rgb = mix(skinAlbedo, skinDeep, skinSublit);
  diffuseColor.rgb *= 1.0 + pow(skinFresnel, 4.0) * ${glslFloat(SKIN_RIM)};
  skinBlood = skinSublit * vec3(${SKIN_BLOOD.map(glslFloat).join(", ")}) * ${glslFloat(SKIN_SHADE_TINT)} * mix(${glslFloat(SKIN_DARK_SHARE)}, 1.0, smoothstep(${glslFloat(SKIN_DARK_LUMA_FROM)}, ${glslFloat(SKIN_DARK_LUMA_TO)}, skinLuma));
}`;

/** The lit skin's shade takes a red tint where it is dark and near an edge, after the forum's `outgoingLight += (1 - length) * blood * fresnel`. */
const SKIN_SHADE_FRAGMENT = "outgoingLight += max(1.0 - length(outgoingLight), 0.0) * skinBlood;";

/** Every outfit's decals, one layer each (`DRESS_DECALS`), baked once for every dummy. */
const DECALS = decalMap(DRESS_DECALS);

/** An instance matrix whose first two columns are zero (a zero scale) shows nobody and is clipped before it is skinned: the warm-up's draw of a mesh with nobody out. */
const HIDDEN_SLOT_EXIT = "if (dot(instanceMatrix[0].xyz, instanceMatrix[0].xyz) == 0.0 && dot(instanceMatrix[1].xyz, instanceMatrix[1].xyz) == 0.0) {\ngl_Position = vec4(2.0, 2.0, 2.0, 1.0);\nreturn;\n}\n";

const DRAWN_SLOT = `dollSlot = int(texelFetch(dolls, ivec2(${SLOT_AT}, gl_InstanceID), 0).w + 0.5);\n`;

/** The WebGPU halves of `applyDolls` (`present/dummy-nodes.ts`): the lit material's graph, the depth material's, and the shadow pass's position (three ignores `customDepthMaterial`). */
export const DOLL_NODE_PATCH = new NodePatch("dolls");
export const DOLL_DEPTH_NODE_PATCH = new NodePatch("dolls-depth");
export const DOLL_SHADOW = new ShadowPositionPort<[THREE.Texture]>();

/** What one patched material's graph reads: its bone texture and its first-person hidden slot. */
type DollInputs = { readonly dolls: THREE.Texture; readonly viewHidden: { value: number } };
const dollInputs = new WeakMap<THREE.Material, DollInputs>();

/** The bone texture and hidden slot `material` was patched with (`applyDolls`). */
export function dollInputsOf(material: THREE.Material): DollInputs | undefined {
  return dollInputs.get(material);
}

/** The tables and cut-offs of the GLSL above that its node graph reads, so the two cannot drift. */
export const DOLL_LOOK = {
  pick: PICK,
  roundNeck: ROUND_NECK,
  neckAxisZ: NECK_AXIS_Z,
  backNeckline: BACK_NECKLINE,
  shoulderRidgeZ: SHOULDER_RIDGE_Z,
  ribGroove: { half: RIB_GROOVE_HALF, sink: RIB_GROOVE_SINK, shade: RIB_GROOVE_SHADE },
  scoopNeck: { hem: SCOOP_HEM, reach: SCOOP_REACH, slopeReach: SCOOP_SLOPE_REACH, dip: SCOOP_DIP, dipHalf: SCOOP_DIP_HALF, leastSpan: LEAST_SPAN },
  neckSkinFrom: NECK_SKIN_FROM,
  fray: { above: FRAY_ABOVE, below: FRAY_BELOW, from: FRAY_FROM, thread: FRAY_THREAD },
  bumpSlope: BUMP_SLOPE,
  onBodyMesh: ON_BODY_MESH,
  crown: CROWN,
  knit: KNIT,
  roleFabric: byRole(ROLE_FABRIC, FABRIC.NONE),
  roleRoughness: byRole(ROLE_ROUGHNESS, -1),
  roleMetal: byRole(ROLE_METAL, 0),
  roleEnv: byRole(ROLE_ENV, -1),
  viewHiddenLastPart: VIEW_HIDDEN_LAST_PART,
  eyes: { v: EYE_V, spreadU: EYE_SPREAD_U, spreadV: EYE_SPREAD_V, warpEnd: EYE_WARP_END, shiftPerRad: EYE_SHIFT_PER_RAD },
  skin: {
    blood: SKIN_BLOOD,
    saturation: SKIN_EDGE_SATURATION,
    depth: SKIN_EDGE_DEPTH,
    toneRatioMax: SKIN_TONE_RATIO_MAX,
    rim: SKIN_RIM,
    shadeTint: SKIN_SHADE_TINT,
    darkShare: SKIN_DARK_SHARE,
    darkLumaFrom: SKIN_DARK_LUMA_FROM,
    darkLumaTo: SKIN_DARK_LUMA_TO,
  },
  decals: DECALS,
  decalLayers: DECAL_LAYERS,
  frontTexels: FRONT_TEXELS,
  sideTexels: SIDE_TEXELS,
} as const;

/** The marks word, and in `dollOwn.w` the wrapped forearm's share of the vertex: a print weight under 0 on the struck side. */
const WRAPPED_ARM = `int word = int(dollTexel(${PERSON_AT}).w + 0.5);
if ((word & ${MARK.bandage | MARK.plaster}) != 0 && position.x * ${STRUCK_SIDE_GLSL} > 0.0) dollOwn.w = max(0.0, -${PRINT_ATTRIBUTE}.w);`;

/**
 * Patch `material` to skin from `dolls`; `lit` also skins the normal and draws the cloth: the slot's cut colours, fabrics,
 * decals and prints in the fragment, the fabric's relief as a bump, each role's roughness and metal, and the rim light (`RIM_LIGHT`).
 */
export function applyDolls(material: THREE.Material, dolls: THREE.Texture, lit: boolean, viewHidden: { value: number }): void {
  if (lit) material.userData.materialIds = { fabric: FABRIC_MATERIAL, role: ROLE_MATERIAL };
  dollInputs.set(material, { dolls, viewHidden });
  if (lit) DOLL_SHADOW.applyTo(material, dolls);
  const prints = printMap();
  patchMaterial(material, {
    glsl: (shader) => {
      shader.uniforms.dolls = { value: dolls };
      shader.uniforms.youngs = { value: youngTexture() };
      if (!lit) {
        shader.vertexShader = shader.vertexShader.replace("#include <common>", `#include <common>\n${DOLL_COMMON}`);
        shader.vertexShader = shader.vertexShader.replace("#include <begin_vertex>", `${HIDDEN_SLOT_EXIT}${DRAWN_SLOT}#include <begin_vertex>\nvec3 dollP;\nvec3 dollN;\ndollSkin(dollP, dollN);\ntransformed = dollP;`);
        return;
      }
      Object.assign(shader.uniforms, { prints: { value: prints }, faceRelief: { value: faceReliefMap() }, fabrics: { value: FABRIC_MAP }, decals: { value: DECALS }, uRim: RIM_LIGHT, uSkinSss: SKIN_SSS, materialStrength: MATERIAL_STRENGTH, uViewHidden: viewHidden });
      shader.vertexShader = shader.vertexShader
        .replace(
          "#include <common>",
          `#include <common>\n${DOLL_COMMON}\n${DOLL_CUTS}\nattribute vec4 ${PRINT_ATTRIBUTE};\nvarying vec4 vPrint;\nflat varying int vDollRole;\ncentroid varying vec4 vDollRegion;\nvarying vec3 vDollColour;\nflat varying int vDollSlot;\nvarying float vDollHidden;\nvarying vec3 vDollNeckP;\nvarying vec4 vDollOwn;\nflat varying int vDollWord;`,
        )
        .replace("#include <beginnormal_vertex>", `${HIDDEN_SLOT_EXIT}${DRAWN_SLOT}#include <beginnormal_vertex>\n${WRAPPED_ARM}\nvec3 dollP;\nvec3 dollN;\ndollSkin(dollP, dollN);\nobjectNormal = dollN;`)
        .replace(
          "#include <begin_vertex>",
          `#include <begin_vertex>
vec4 dollFlags = dollTexel(${FLAGS_AT});
bool dollFace = ${PRINT_ATTRIBUTE}.z < -0.5;
vPrint = vec4(${PRINT_ATTRIBUTE}.x, dollFace && (int(dollFlags.x + 0.5) & ${BUILD.WOMAN}) != 0 ? -1.0 - ${PRINT_ATTRIBUTE}.z : ${PRINT_ATTRIBUTE}.y, dollFace ? dollFlags.y : ${PRINT_ATTRIBUTE}.z, ${PRINT_ATTRIBUTE}.w);
vec4 dollScoopHere = dollTexel(${CUTS_AT + 1});
// A knitted cap has no star, a boot no rubber cap on its toe.
if ((abs(${PRINT_ATTRIBUTE}.z - ${glslFloat(PRINT_CELL.EMBLEM)}) < 0.5 && (int(dollFlags.x + 0.5) & ${PEAKED}) == 0) || (abs(${PRINT_ATTRIBUTE}.z - ${glslFloat(PRINT_CELL.TOE_CAP)}) < 0.5 && ((int(dollScoopHere.w + 0.5) >> 8) & 15) == ${FABRIC.LEATHER})) vPrint.w = 0.0;
int dollRole = int(roleKind.x + 0.5);
float dollBodyMesh = float(bones.w > 0.0);
vDollRole = dollRole + ${ON_BODY_MESH} * int(dollBodyMesh);
vDollRegion = dollBodyMesh * vec4(float(dollRole == ${ROLE.SHIRT} || (dollRole == ${ROLE.SKIN} && position.y > ${glslFloat(NECK_SKIN_FROM)})), float(dollRole == ${ROLE.ARM} || (dollRole == ${ROLE.SKIN} && position.y <= ${glslFloat(NECK_SKIN_FROM)} && dollGloved(dollScoopHere))), float(dollRole == ${ROLE.LEGS}), float(dollRole == ${ROLE.SHOE}));
int dollVertexPick;
vDollNeckP = dollNeckPoint(dollScoopHere, position, ${SHAPE_WOMAN_ATTRIBUTE}.xyz);
vDollColour = vDollRegion.x + vDollRegion.y + vDollRegion.z + vDollRegion.w > 0.0 ? dollCut(dollSlot, position, vDollNeckP, vDollRegion, dollVertexPick) : dollColour();
vDollSlot = dollSlot;
vDollOwn = dollOwn;
vDollWord = word;
vDollHidden = (int(bones.x + 0.5) <= ${VIEW_HIDDEN_LAST_PART} ? 1.0 - bones.z : 0.0) + (int(bones.y + 0.5) <= ${VIEW_HIDDEN_LAST_PART} ? bones.z : 0.0);
transformed = dollP;`,
        );
      shader.fragmentShader = shader.fragmentShader
        .replace("#include <common>", `#include <common>\n${MATERIAL_STRENGTH_GLSL}\n${ROOM_LIT_GLSL}\n${DOLL_FRAGMENT_COMMON}`)
        .replace("#include <clipping_planes_fragment>", "if (vDollSlot == uViewHidden && vDollHidden > 0.5) discard;\n#include <clipping_planes_fragment>")
        .replace("#include <map_fragment>", `#include <map_fragment>\n${CLOTH_FRAGMENT}\n${PAINT_FRAGMENT}\n${PRINT_FRAGMENT}\n${HAIRLINE_FRAGMENT}\nif (dollPick == ${PICK.BARE}) {${WRAP_FRAGMENT}}\n${SKIN_FRAGMENT}`)
        .replace("#include <roughnessmap_fragment>", "#include <roughnessmap_fragment>\nroughnessFactor = dollRoughness;")
        .replace("#include <metalnessmap_fragment>", "#include <metalnessmap_fragment>\nmetalnessFactor = dollMetalness;")
        .replace("#include <normal_fragment_maps>", "#include <normal_fragment_maps>\nnormal = dollBump(-vViewPosition, normal, vec2(dFdx(dollHeight), dFdy(dollHeight)), faceDirection);\n// Hair and cloth turned over by their sway keep the normals they had: one that faces away from the eye is turned to it, or it takes the whole rim.\nnormal -= 2.0 * min(dot(normal, normalize(vViewPosition)), 0.0) * normalize(vViewPosition);")
        .replace("#include <lights_fragment_end>", `#include <lights_fragment_end>\n${RIM_FRAGMENT}\nreflectedLight.indirectSpecular *= materialSpecular(dollEnv);`)
        .replace("#include <opaque_fragment>", `${SKIN_SHADE_FRAGMENT}\noutgoingLight = roomLit(outgoingLight, diffuseColor.rgb, normal, geometryViewDir, dollRow(0, vDollSlot).w);\n#include <opaque_fragment>`);
      lightByStreetLamps(shader);
    },
    key: (previous) => `${previous()}|dolls-${lit}`,
    node: lit ? DOLL_NODE_PATCH : DOLL_DEPTH_NODE_PATCH,
  });
  material.vertexColors = false;
  material.needsUpdate = true;
}
