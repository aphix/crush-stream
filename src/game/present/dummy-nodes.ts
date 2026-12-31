import * as THREE from "three";
import { abs, attribute, clamp, cross, dFdx, dFdy, dot, exp, float, floor, Fn, fwidth, instanceIndex, int, ivec2, length, max, min, mix, normalGeometry, normalize, normalViewGeometry, normalView, pow, positionGeometry, positionLocal, positionView, positionViewDirection, select, smoothstep, sqrt, step, texture, varying, vec2, vec3, vec4 } from "three/tsl";
import type { Node, NodeMaterial } from "three/webgpu";
import { MATERIAL_STRENGTH } from "../vehicle/material-class.ts";
import { asNode, carLookOf, followed, perturbedNormal, type Rgb, type Scalar } from "../vehicle/car-look-stack.ts";
import { closedHand, flag, HeldValues, type Int, marked, personShaped, type RowReader, struckSideOf, youngMoved, type Vec2, type Vec4 } from "./dummy-body-nodes.ts";
import { DECAL_FACE_AT, DECAL_FLAT, DECAL_H, DECAL_HALF_X, DECAL_HALF_Z, DECAL_NO_PAINT, DECAL_RAISE_STEP, DECAL_W, DECAL_Y, FABRIC, FABRIC_CONTRAST, FABRIC_ENV, FABRIC_MAP, FABRIC_RELIEF, FABRIC_ROUGHNESS, FABRIC_TILE } from "./dummy-cloth.ts";
import { EYE_U } from "./dummy-head.ts";
import { HAIR_LIES, LANE_FIRST, LIES_INWARD, LOOSE_FLARE, LOOSE_INWARD } from "./dummy-jiggle.ts";
import { PAINT_LOOK } from "./dummy-face-paint.ts";
import { facedColour, faceNear, hairlineAt, paintedFace, partingAt, splashed, wrapAt, wrapTurnAt } from "./dummy-paint-nodes.ts";
import { GLOVED_SHIFT } from "./dummy-dress.ts";
import { MARK } from "./dummy-person.ts";
import { ARMPIT_MIX, ARMPIT_RAISE_FROM, ARMPIT_RAISE_TO, ARMPIT_TOP_FULL_Y, ARMPIT_TOP_GONE_Y, BONES_ATTRIBUTE, BUILD, CAPPED, CUTS_AT, EVERY_BUILD, FACE_AT, FLAGS_AT, HEAD, KINDS_ATTRIBUTE, LEFT_ARM, LIDS_AT, NORMAL_PORTLY_ATTRIBUTE, RIGHT_ARM, SHOULDER_JOINTS, TORSO, NORMAL_WOMAN_ATTRIBUTE, OPTIONAL, ORBS_AT, PALETTE_AT, PEAKED, PERSON_AT, PRINT_ATTRIBUTE, ROLE, SHAPE_PORTLY_ATTRIBUTE, SHAPE_WOMAN_ATTRIBUTE, SITE, SLOT_AT } from "./dummy-rig.ts";
import { DOLL_DEPTH_NODE_PATCH, DOLL_LOOK, DOLL_NODE_PATCH, DOLL_SHADOW, dollInputsOf, SKIN_SSS } from "./dummy-shader.ts";
import { FACE_RELIEF, faceReliefMap, PRINT_CELL, PRINT_CELLS, PRINT_TEXELS, printMap } from "./dummy-texture.ts";
import { KNIT_PULL, UNDER_CAP } from "./dummy-wear.ts";
import { RIM_LIGHT } from "./rim-light.ts";
import { roomLit } from "./room-people-nodes.ts";
import { CLOSED_AT, HOLDING, LEAN_OUT_AT, LEAN_UP_AT } from "./hand-close.ts";

/**
 * The WebGPU graph of the dummies' patch (`dummy-shader.ts`): skinning from the slot's pose row by instance index, then the cloth, prints, fabric relief, skin and rim on the node material.
 * The pose texture is read with `textureLoad`; a slot the draw hides has a zero-scale instance matrix, which collapses its skinned vertices where the matrix is applied.
 */

/** The rim's falloff exponent and colour (`rim-light.ts`, whose GLSL holds them as text). */
const RIM = { power: 5, colour: [0.85, 0.82, 0.74] } as const;
const BYTE = 255;
/** The leaf of a fabric's channel table: weaves are the first nine fabrics. */
const WOVEN_FABRICS = FABRIC.NONE;
const PALETTE_ROLE_OF_PICK = [ROLE.SKIN, ROLE.SHIRT, ROLE.LEGS, ROLE.SHOE] as const;
/** A cast or a bandage is this rough (`WRAP_FRAGMENT`). */
const WRAP_ROUGHNESS = 0.92;

function intTable(values: readonly number[], index: Int): Int {
  let out: Int = int(values[values.length - 1]!);
  for (let at = values.length - 2; at >= 0; at--) out = asNode(select(index.equal(at), int(values[at]!), out), "int");
  return out;
}

function floatTable(values: readonly number[], index: Int): Scalar {
  let out: Scalar = float(values[values.length - 1]!);
  for (let at = values.length - 2; at >= 0; at--) out = asNode(select(index.equal(at), float(values[at]!), out), "float");
  return out;
}

/** The lane `index` (0 to 3) of `value`. */
function laneOf(value: Vec4, index: Int): Scalar {
  return asNode(select(index.equal(0), value.x, select(index.equal(1), value.y, select(index.equal(2), value.z, value.w))), "float");
}

/** `value` held to at most `top`. */
function atMost(value: Int, top: number): Int {
  return asNode(select(value.greaterThan(top), int(top), value), "int");
}

/** `v` turned by the unit quaternion `q`. */
function turnBy(q: Vec4, v: Rgb): Rgb {
  return v.add(cross(q.xyz, cross(q.xyz, v).add(v.mul(q.w))).mul(2));
}

/** The marks word of slot `slot`. */
const wordOf = (row: RowReader, slot: Int): Int => int(row(PERSON_AT, slot).w.add(0.5));

/** `WRAPPED_ARM`: how much of the vertex a cast or a bandage is on, a print weight under 0 on the struck side. */
function wrappedShare(row: RowReader, slot: Int): Scalar {
  const word = wordOf(row, slot);
  const struck = marked(word, MARK.bandage | MARK.plaster).and(positionGeometry.x.mul(struckSideOf(word)).greaterThan(0));
  return select(struck, max(0, attribute(PRINT_ATTRIBUTE, "vec4").w.negate()), 0);
}

/** `own`: the vertex at rest in her own build, before what makes her this person. `held`: what its branches share, run before them. */
type Skinned = { position: Rgb; normal: Rgb; own: Rgb; held: HeldValues };

/** How far a knitted cap's crown is pulled down over the head (`KNIT_PULL`, the GLSL of `dollSkin`); nothing at any other vertex, her hair under the cap neither. */
function knitPull(shaped: Rgb, role: Int, flags: Int): Rgb {
  const { rim, high, drop, slant, stretch, fold } = KNIT_PULL;
  const isKnit = int(attribute(KINDS_ATTRIBUTE, "vec4").y.add(0.5)).bitAnd(CAPPED).notEqual(0).and(role.notEqual(ROLE.LOCKS)).and(flags.bitAnd(PEAKED).equal(0));
  const low = clamp(float(1).sub(shaped.y.sub(rim).div(high)), 0, 1);
  const wider = clamp(low.div(fold), 0, 1).mul(stretch);
  return asNode(select(isKnit, vec3(shaped.x.mul(wider), low.mul(shaped.z.mul(slant).sub(drop)), shaped.z.mul(wider)), vec3(0)), "vec3");
}

/** `dollTucked`: how much of the vertex at rest point `p` lies under the cap somebody wears, and how much the cap keeps it from swinging; the cap itself does neither. */
function tuckedAt(p: Rgb, role: Int, flags: Int): Vec2 {
  const { rim, drop, slant } = KNIT_PULL;
  const isUnder = flags.bitAnd(CAPPED).notEqual(0).and(role.notEqual(ROLE.HAIR)).and(role.notEqual(ROLE.BRIM)).and(role.notEqual(ROLE.EYES));
  const edge = select(flags.bitAnd(PEAKED).equal(0), p.z.mul(slant).add(rim - drop), float(rim));
  const over = p.y.sub(edge);
  const under = select(role.equal(ROLE.LOCKS), vec2(smoothstep(...UNDER_CAP.locks, over), smoothstep(...UNDER_CAP.held, over)), vec2(smoothstep(...UNDER_CAP.skin, over), 0));
  return asNode(select(isUnder, under, vec2(0)), "vec2");
}

/** The rest point of the slot's build at the vertex, the hand that holds something closed round it, then moved as the slot's person is made. */
function restOf(row: RowReader, slot: Int, held: HeldValues, { a, b, role, flags }: { a: Int; b: Int; role: Int; flags: Int }, wrapped: Scalar | null): Omit<Skinned, "held"> & { tucked: Vec2 } {
  const bones = attribute(BONES_ATTRIBUTE, "vec4");
  const [woman, portly] = [held.hold(marked(flags, BUILD.WOMAN)), held.hold(marked(flags, BUILD.PORTLY))];
  const built = held.hold(asNode(select(woman, attribute(SHAPE_WOMAN_ATTRIBUTE, "vec4").xyz, select(portly, attribute(SHAPE_PORTLY_ATTRIBUTE, "vec4").xyz, positionGeometry)), "vec3"));
  const builtNormal = held.hold(asNode(select(woman, attribute(NORMAL_WOMAN_ATTRIBUTE, "vec4").xyz, select(portly, attribute(NORMAL_PORTLY_ATTRIBUTE, "vec4").xyz, normalGeometry)), "vec3"));
  const person = held.hold(row(PERSON_AT, slot));
  const moved = youngMoved(held, { p: built, n: builtNormal, vertex: abs(bones.w).sub(1) }, marked(flags, BUILD.GIRL), person.z, mix(flag(a.equal(HEAD)), flag(b.equal(HEAD)), bones.z));
  const shaped = held.hold(moved.position.add(knitPull(built, role, flags).mul(moved.size)));
  const shapedNormal = held.hold(moved.normal);
  const radius = held.hold(row(CLOSED_AT, slot).w);
  const holds = held.hold(asNode(select(bones.z.lessThan(0.5), a, b), "int").equal(HOLDING).and(radius.greaterThan(0)));
  const closed = closedHand(held, shaped, shapedNormal, { woman, portly }, radius, held.hold(vec2(row(LEAN_OUT_AT, slot).w, row(LEAN_UP_AT, slot).w)));
  const own = held.hold(asNode(select(holds, closed.position, shaped), "vec3"));
  const normal = held.hold(asNode(select(holds, closed.normal, shapedNormal), "vec3"));
  const word = held.hold(asNode(int(person.w.add(0.5)), "int"));
  const tucked = held.hold(tuckedAt(built, role, flags));
  const tuck = vec3(0, UNDER_CAP.y, UNDER_CAP.z).sub(built).mul(tucked.x).mul(UNDER_CAP.inward).mul(moved.size);
  const position = held.hold(asNode(personShaped(held, { p: own, n: normal, role, a, b, w: bones.z, wrapped }, person, row(FACE_AT, slot).z, word, woman).add(tuck), "vec3"));
  return { position, normal, own, tucked };
}

/** `dollSway`. A lane of 0 names a site too, and takes none of it. */
function swayOf(row: RowReader, slot: Int, held: HeldValues, first: number, lane: Scalar, rest: Rgb): Rgb {
  const pairs = held.hold(asNode(int(lane.mul(0.5)), "int"));
  const site = pairs.add(first);
  const lag = held.hold(row(asNode(site.add(ORBS_AT), "int"), slot));
  const outward = held.hold(asNode(rest.xz.div(max(length(rest.xz), 0.0001)), "vec2"));
  const kept = float(1 - LOOSE_INWARD).sub(select(site.equal(SITE.HAIR), row(ORBS_AT + SITE.HEM, slot).w.mul(LIES_INWARD), 0));
  const push = select(site.equal(SITE.HAIR).or(site.equal(SITE.HEM)), max(lag.y, 0).mul(LOOSE_FLARE).sub(min(dot(lag.xz, outward), 0).mul(kept)), 0);
  return asNode(lag.xyz.add(vec3(outward.x, 0, outward.y).mul(push)).mul(lane.sub(float(pairs.mul(2)))), "vec3");
}

/** `dollHairLies`. */
function hairLies(row: RowReader, slot: Int, held: HeldValues, p: Rgb, lane: Scalar, rest: Rgb): Rgb {
  const { thick, aside, loose } = HAIR_LIES;
  const over = held.hold(asNode(p.y.sub(row(ORBS_AT + SITE.HAIR, slot).w), "float"));
  const lift = held.hold(asNode(exp(over.div(thick).sub(1)).mul(thick).sub(over).mul(min(1, lane.sub(2 * (SITE.HAIR - LANE_FIRST[0])).div(loose))), "float"));
  const way = turnBy(row(1, slot), asNode(vec3(rest.x, 0, rest.z).div(max(length(rest.xz), 0.0001)), "vec3"));
  const lies = int(lane.mul(0.5)).equal(SITE.HAIR - LANE_FIRST[0]).and(over.lessThan(thick));
  return asNode(select(lies, p.add(vec3(way.x.mul(aside), 1, way.z.mul(aside)).mul(lift)), p), "vec3");
}

/** Each vertex rides bones a and b (weight on b), moved by the slot's bone transforms; clothes hang off the body where the slot's cuts put cloth; a vertex the build does not draw collapses to a point. */
function skinnedFrom(row: RowReader, slot: Int, wrapped: Scalar | null = null): Skinned {
  const bones = attribute(BONES_ATTRIBUTE, "vec4");
  const roleKind = attribute(KINDS_ATTRIBUTE, "vec4");
  const shapeWoman = attribute(SHAPE_WOMAN_ATTRIBUTE, "vec4");
  const shapePortly = attribute(SHAPE_PORTLY_ATTRIBUTE, "vec4");
  const normalWoman = attribute(NORMAL_WOMAN_ATTRIBUTE, "vec4");
  const normalPortly = attribute(NORMAL_PORTLY_ATTRIBUTE, "vec4");
  const held = new HeldValues();
  const rounded = (value: Scalar): Int => held.hold(asNode(int(value.add(0.5)), "int"));
  const flagged = held.hold(row(FLAGS_AT, slot));
  const [a, b, flags, role] = [rounded(bones.x), rounded(bones.y), rounded(flagged.x), rounded(roleKind.x)];
  const { position: shaped, normal: shapedNormal, own, tucked } = restOf(row, slot, held, { a, b, role, flags }, wrapped);
  const cuts = row(CUTS_AT, slot);
  const hung = select(marked(flags, BUILD.PORTLY), vec2(shapePortly.w, normalPortly.w), vec2(shapeWoman.w, normalWoman.w));
  const hangs = select(role.equal(ROLE.ARM), flagged.z.mul(step(cuts.x, positionGeometry.y)), select(role.equal(ROLE.LEGS), flagged.w.mul(step(cuts.y, positionGeometry.y)), flagged.z));
  const rest = held.hold(asNode(shaped.add(hangs.mul(vec3(hung.x, 0, hung.y))), "vec3"));
  const qa = held.hold(row(a.mul(2).add(1), slot));
  const qb = held.hold(row(b.mul(2).add(1), slot));
  const pa = row(a.mul(2), slot).xyz.add(turnBy(qa, rest));
  const pb = row(b.mul(2), slot).xyz.add(turnBy(qb, rest));
  const kinds = int(roleKind.y.add(0.5));
  const shown = kinds.bitAnd(flags).bitAnd(EVERY_BUILD).notEqual(0).and(kinds.bitAnd(OPTIONAL).bitAnd(flags.bitNot()).equal(0));
  const plainPosition = held.hold(mix(pa, pb, bones.z));
  const plainNormal = held.hold(normalize(mix(turnBy(qa, shapedNormal), turnBy(qb, shapedNormal), bones.z)));
  // The armpit corrective (`skinPoint` in dummy-rig.ts, the GLSL of dummy-shader.ts): a torso-and-arm blend is also drawn turned by halfway between the two bones about the shoulder.
  const blends = a.equal(TORSO).and(b.equal(LEFT_ARM).or(b.equal(RIGHT_ARM))).and(bones.z.greaterThan(0)).and(bones.z.lessThan(1));
  const qt = held.hold(row(1, slot));
  const ql = qb;
  const down = vec3(0, -1, 0);
  const raise = float(1).sub(dot(turnBy(ql, down), turnBy(qt, down)));
  const share = held.hold(float(ARMPIT_MIX).mul(4).mul(bones.z).mul(float(1).sub(bones.z)).mul(float(1).sub(smoothstep(ARMPIT_TOP_FULL_Y, ARMPIT_TOP_GONE_Y, rest.y))).mul(smoothstep(ARMPIT_RAISE_FROM, ARMPIT_RAISE_TO, raise)));
  const qc = select(dot(qt, ql).lessThan(0), ql.mul(-1), ql);
  const qm = held.hold(asNode(normalize(qt.add(qc)), "vec4"));
  const joint = select(b.equal(LEFT_ARM), vec3(...SHOULDER_JOINTS[0]), vec3(...SHOULDER_JOINTS[1]));
  const turned = row(0, slot).xyz.add(turnBy(qt, joint)).add(turnBy(qm, rest.sub(joint)));
  const corrected = held.hold(blends.and(share.greaterThan(0)));
  const sway = turnBy(qt, swayOf(row, slot, held, LANE_FIRST[0], roleKind.z, rest).add(swayOf(row, slot, held, LANE_FIRST[1], roleKind.w, rest)));
  const still = held.hold(asNode(select(corrected, mix(plainPosition, turned, share), plainPosition), "vec3"));
  const swayed = held.hold(asNode(still.add(sway), "vec3"));
  const position = select(shown, mix(hairLies(row, slot, held, swayed, roleKind.z, rest), still, tucked.y), vec3(0));
  const normal = select(corrected, normalize(mix(plainNormal, turnBy(qm, shapedNormal), share)), plainNormal);
  return { position: asNode(position, "vec3"), normal: asNode(normal, "vec3"), own, held };
}

/** `dollNeckPower`. */
function neckPowerOf(scoop: Vec4): Int {
  return asNode(int(scoop.w.add(0.5)).shiftRight(16).bitAnd(15), "int");
}

/** How far rest point `p` is from the upright axis of the neck's cone. */
function fromNeckAxis(p: Rgb): Scalar {
  const ahead = p.z.sub(DOLL_LOOK.neckAxisZ);
  return asNode(sqrt(p.x.mul(p.x).add(ahead.mul(ahead))), "float");
}

/** How much of a scoop's dip is left `aside` m from her middle, before it is squared into the height. */
function scoopDip(aside: Scalar): Scalar {
  return asNode(max(float(1).sub(aside.mul(aside).div(DOLL_LOOK.scoopNeck.dipHalf ** 2)), 0), "float");
}

/** `dollScoopHeight`. */
function scoopHeight(scoop: Vec4, aside: Scalar): Scalar {
  const dip = scoopDip(aside);
  return asNode(mix(scoop.x, scoop.y, pow(aside.div(max(scoop.z, 0.001)), float(neckPowerOf(scoop)))).sub(dip.mul(dip).mul(DOLL_LOOK.scoopNeck.dip)), "float");
}

/** `dollGloved`. */
function isGloved(scoop: Vec4) {
  return asNode(int(scoop.w.add(0.5)).shiftRight(GLOVED_SHIFT).bitAnd(1), "int").notEqual(0);
}

/** `dollScoopSlope`. */
function scoopSlope(scoop: Vec4, aside: Scalar): Scalar {
  const { dip, dipHalf } = DOLL_LOOK.scoopNeck;
  const power = float(neckPowerOf(scoop));
  const wide = max(scoop.z, 0.001);
  const climb = scoop.y.sub(scoop.x).mul(power).div(wide).mul(pow(aside.div(wide), power.sub(1)));
  return asNode(climb.add(aside.mul(scoopDip(aside)).mul((4 * dip) / dipHalf ** 2)), "float");
}

/** `dollNeckPoint`: the rest point the neckline is read at, `p` of the man's for a crew neck and `hers` for a scoop. */
const neckPointOf = (scoop: Vec4, p: Rgb, hers: Rgb): Rgb => asNode(select(neckPowerOf(scoop).equal(DOLL_LOOK.roundNeck), p, hers), "vec3");

/** `dollNeckline`: skin above this height over rest point `p`, cloth below. */
function necklineOver(scoop: Vec4, p: Rgb): Scalar {
  const { roundNeck, backNeckline, shoulderRidgeZ } = DOLL_LOOK;
  const curve = scoopHeight(scoop, asNode(abs(p.x), "float"));
  return asNode(select(neckPowerOf(scoop).equal(roundNeck), scoop.x.add(fromNeckAxis(p)), select(p.z.greaterThan(shoulderRidgeZ), curve, max(curve, backNeckline))), "float");
}

/** `dollScoopHem`: how far (m) down the cloth from a scoop's edge rest point `p` is, whose rest normal is `n`. */
function scoopHemOf(scoop: Vec4, p: Rgb, n: Rgb): Scalar {
  const { reach, slopeReach } = DOLL_LOOK.scoopNeck;
  const aside = asNode(abs(p.x), "float");
  const side = select(p.x.lessThan(0), n.x.negate(), n.x);
  const under = scoopHeight(scoop, aside).sub(p.y);
  const slopeHere = scoopSlope(scoop, aside);
  const acrossHere = side.mul(slopeHere).sub(n.y);
  const partHere = sqrt(max(slopeHere.mul(slopeHere).add(1).sub(acrossHere.mul(acrossHere)), 0.01));
  const inward = clamp(under.mul(0.5).div(partHere), -slopeReach, slopeReach).mul(slopeHere.sub(acrossHere.mul(side))).div(partHere);
  const slope = scoopSlope(scoop, asNode(max(aside.sub(inward), 0), "float"));
  const across = side.mul(slope).sub(n.y);
  const curve = under.div(sqrt(max(slope.mul(slope).add(1).sub(across.mul(across)), 0.01)));
  const base = float(DOLL_LOOK.backNeckline).sub(p.y).div(sqrt(max(float(1).sub(n.y.mul(n.y)), 0.01)));
  const behind = float(DOLL_LOOK.shoulderRidgeZ).sub(p.z).div(sqrt(max(float(1).sub(n.z.mul(n.z)), 0.01)));
  return asNode(clamp(max(curve, min(base, behind)), -reach, reach), "float");
}

/** A body region's colour and the garment it picked: the slot's cuts put the rest point in bare skin, the top, the trousers or the shoes. */
type Cut = { colour: Rgb; pick: Int };

function cutOf(row: RowReader, slot: Int, p: Rgb, neck: Rgb, region: Vec4): Cut {
  const { pick } = DOLL_LOOK;
  const cuts = row(CUTS_AT, slot);
  const scoop = row(CUTS_AT + 1, slot);
  const scooped = neck.y.greaterThan(necklineOver(scoop, neck));
  const torso = asNode(select(p.y.lessThan(cuts.z), int(pick.PANTS), select(scooped, int(pick.BARE), int(pick.TOP))), "int");
  const arm = asNode(select(p.y.lessThan(cuts.x), select(isGloved(scoop), int(pick.SHOES), int(pick.BARE)), int(pick.TOP)), "int");
  const leg = asNode(select(p.y.lessThan(cuts.y), int(pick.BARE), int(pick.PANTS)), "int");
  const foot = asNode(select(p.y.lessThan(cuts.w), int(pick.SHOES), int(pick.BARE)), "int");
  const total = region.x.add(region.y).add(region.z).add(region.w);
  const strongest = select(region.x.greaterThanEqual(max(region.y, max(region.z, region.w))), int(0), select(region.y.greaterThanEqual(max(region.z, region.w)), int(1), select(region.z.greaterThanEqual(region.w), int(2), int(3))));
  const chosen = select(strongest.equal(0), torso, select(strongest.equal(1), arm, select(strongest.equal(2), leg, foot)));
  const share = region.div(max(total, 0.0001));
  const paletteOf = (garment: Int): Rgb => row(intTable(PALETTE_ROLE_OF_PICK, garment).add(PALETTE_AT), slot).rgb;
  const colour = share.x.mul(paletteOf(torso)).add(share.y.mul(paletteOf(arm))).add(share.z.mul(paletteOf(leg))).add(share.w.mul(paletteOf(foot)));
  return { colour: asNode(colour, "vec3"), pick: asNode(select(total.greaterThan(0), chosen, int(pick.BARE)), "int") };
}

/** What the vertex stage hands the fragment: `own` is the rest point in her own build, `wrapped` how much of it a cast or a bandage is on, `word` her marks. */
type DollVaryings = { print: Vec4; role: Int; region: Vec4; colour: Rgb; slot: Int; hidden: Scalar; neck: Rgb; own: Rgb; wrapped: Scalar; word: Int };

/** A role with its body bit fits this many bits of the flat varying; the marks word lies over them. */
const ROLE_BITS = 6;

function vertexVaryings(row: RowReader, slot: Int, { own, wrapped }: { own: Rgb; wrapped: Scalar }): DollVaryings {
  const { onBodyMesh, neckSkinFrom, viewHiddenLastPart } = DOLL_LOOK;
  const bones = attribute(BONES_ATTRIBUTE, "vec4");
  const roleKind = attribute(KINDS_ATTRIBUTE, "vec4");
  const print = attribute(PRINT_ATTRIBUTE, "vec4");
  const role = int(roleKind.x.add(0.5));
  const bodyMesh = flag(bones.w.greaterThan(0));
  const scoop = row(CUTS_AT + 1, slot);
  const isGlove = role.equal(ROLE.SKIN).and(positionGeometry.y.lessThanEqual(neckSkinFrom)).and(isGloved(scoop));
  const region = bodyMesh.mul(vec4(flag(role.equal(ROLE.SHIRT).or(role.equal(ROLE.SKIN).and(positionGeometry.y.greaterThan(neckSkinFrom)))), flag(role.equal(ROLE.ARM).or(isGlove)), flag(role.equal(ROLE.LEGS)), flag(role.equal(ROLE.SHOE))));
  const total = region.x.add(region.y).add(region.z).add(region.w);
  const neck = neckPointOf(scoop, positionGeometry, asNode(attribute(SHAPE_WOMAN_ATTRIBUTE, "vec4").xyz, "vec3"));
  const cut = cutOf(row, slot, positionGeometry, neck, asNode(region, "vec4"));
  const bareColour = row(role.add(PALETTE_AT), slot).rgb;
  const hiddenA = select(int(bones.x.add(0.5)).lessThanEqual(viewHiddenLastPart), float(1).sub(bones.z), float(0));
  const hiddenB = select(int(bones.y.add(0.5)).lessThanEqual(viewHiddenLastPart), bones.z, float(0));
  // WebGPU passes at most 16 varyings between the stages, so a float and a point share one, and so do the flat numbers.
  const smooth = varying(vec4(neck, hiddenA.add(hiddenB)));
  const bodyRole = role.add(int(bodyMesh).mul(onBodyMesh));
  const flat = varying(ivec2(bodyRole.add(wordOf(row, slot).mul(2 ** ROLE_BITS)), slot)).setInterpolation(THREE.InterpolationSamplingType.FLAT);
  const body = asNode(varying(vec4(own, wrapped)), "vec4");
  const flags = row(FLAGS_AT, slot);
  const isFace = print.z.lessThan(-0.5);
  const isStarless = abs(print.z.sub(PRINT_CELL.EMBLEM)).lessThan(0.5).and(int(flags.x.add(0.5)).bitAnd(PEAKED).equal(0));
  const isBoot = abs(print.z.sub(PRINT_CELL.TOE_CAP)).lessThan(0.5).and(int(scoop.w.add(0.5)).shiftRight(8).bitAnd(15).equal(FABRIC.LEATHER));
  return {
    print: asNode(varying(vec4(print.x, select(isFace.and(marked(int(flags.x.add(0.5)), BUILD.WOMAN)), float(-1).sub(print.z), print.y), select(isFace, flags.y, print.z), select(isStarless.or(isBoot), float(0), print.w))), "vec4"),
    role: asNode(flat.x.bitAnd(2 ** ROLE_BITS - 1), "int"),
    region: asNode(varying(region).setInterpolation(THREE.InterpolationSamplingType.PERSPECTIVE, THREE.InterpolationSamplingMode.CENTROID), "vec4"),
    colour: asNode(varying(select(total.greaterThan(0), cut.colour, bareColour)), "vec3"),
    slot: asNode(flat.y, "int"),
    hidden: smooth.w,
    neck: smooth.xyz,
    own: body.xyz,
    wrapped: body.w,
    word: asNode(flat.x.shiftRight(ROLE_BITS), "int"),
  };
}

/** The share of its colour a knitted cap keeps over its folded edge (`KNIT`); 1 on anything else. */
function knitGain(v: DollVaryings, row: RowReader): Scalar {
  const { knit } = DOLL_LOOK;
  const flags = asNode(int(row(FLAGS_AT, v.slot).x.add(0.5)), "int");
  const over = v.print.y.sub(knit.fold);
  const dark = smoothstep(-knit.blur, knit.blur, over).mul(float(1).sub(smoothstep(0, knit.reach, over)).mul(knit.shadow).add(1 - knit.crown));
  return asNode(select(v.role.equal(ROLE.HAIR).and(flags.bitAnd(CAPPED | PEAKED).equal(CAPPED)), float(1).sub(dark), float(1)), "float");
}

/** The fabric of a body region's pick, or of a role: the outfit's top, trousers and shoes are the slot's kit nibbles, a crown is a cap's twill, a knitted one's jersey or hair. */
function fabricOf(v: DollVaryings, row: RowReader, cut: Cut): { fabric: Int; roleHere: Int; kit: Int } {
  const { onBodyMesh, crown, roleFabric } = DOLL_LOOK;
  const kit = asNode(int(row(CUTS_AT + 1, v.slot).w.add(0.5)), "int");
  const roleHere = asNode(v.role.bitAnd(onBodyMesh - 1), "int");
  const flags = asNode(int(row(FLAGS_AT, v.slot).x.add(0.5)), "int");
  const nibble = (from: Int): Int => asNode(kit.shiftRight(asNode(select(from.lessThan(0), int(0), from).mul(4), "int")).bitAnd(15), "int");
  const pickFabric = select(cut.pick.equal(DOLL_LOOK.pick.BARE), int(FABRIC.SKIN), nibble(cut.pick.sub(1)));
  const own = intTable(roleFabric, roleHere);
  const roleKit = select(own.equal(crown), select(flags.bitAnd(CAPPED).equal(0), int(FABRIC.HAIR), select(flags.bitAnd(PEAKED).notEqual(0), int(FABRIC.TWILL), int(FABRIC.JERSEY))), select(own.lessThan(0), nibble(own.negate().sub(1)), own));
  const onBody = min(v.region.x.add(v.region.y).add(v.region.z).add(v.region.w), 1);
  return { fabric: asNode(select(onBody.greaterThan(0), pickFabric, roleKit), "int"), roleHere, kit };
}

/** The fabric's weave at the rest point (triplanar, so it rides the body): its rise, and the colour it darkens. */
type Weave = { rise: Scalar; woven: Scalar; thread: Scalar; colourGain: Scalar; height: Scalar };

function weaveOf(held: HeldValues, fabric: Int, point: Rgb, normal: Rgb): Weave {
  const weaveAt = atMost(fabric, WOVEN_FABRICS - 1);
  const planes = pow(abs(normal), vec3(4));
  const weights = planes.div(planes.x.add(planes.y).add(planes.z));
  const tile = point.div(FABRIC_TILE);
  const layer = asNode(weaveAt.shiftRight(2), "int");
  const fabrics = texture(FABRIC_MAP);
  const weave = held.hold(asNode(weights.x.mul(fabrics.sample(tile.zy).depth(layer)).add(weights.y.mul(fabrics.sample(tile.xz).depth(layer))).add(weights.z.mul(fabrics.sample(tile.xy).depth(layer))), "vec4"));
  const rise = laneOf(weave, weaveAt.bitAnd(3));
  const woven = asNode(select(fabric.lessThan(WOVEN_FABRICS), float(1), float(0)), "float");
  const contrast = floatTable(FABRIC_CONTRAST, weaveAt);
  return {
    rise,
    woven,
    thread: weave.g,
    colourGain: float(1).add(woven.mul(contrast).mul(rise.sub(0.5)).mul(2)),
    height: woven.mul(floatTable(FABRIC_RELIEF, weaveAt)).mul(rise),
  };
}

/** The fray at a cut-off trouser leg: the leg's cut edge, the thread colour over it. */
function frayOf(row: RowReader, v: DollVaryings, cut: Cut, roleHere: Int, pointY: Scalar): Scalar {
  const { fray, pick } = DOLL_LOOK;
  const cutY = row(CUTS_AT, v.slot).y;
  const above = pointY.sub(cutY);
  const trousers = cut.pick.equal(pick.PANTS).or(roleHere.equal(ROLE.LEGS));
  const bareLeg = cut.pick.equal(pick.BARE).and(v.region.z.greaterThan(0.5));
  const edge = select(trousers, float(1).sub(smoothstep(0, fray.above, above)), select(bareLeg, float(1).sub(smoothstep(0, fray.below, above.negate())), float(0)));
  return asNode(edge.mul(step(fray.from, cutY)).mul(step(-fray.below, above)).mul(step(above, fray.above)), "float");
}

/**
 * The neckline's edge and the groove under its rib or hem (`dollHem`, `dollOverEdge`, `dollGrooveAt`): the groove's colour gain and height, how far (m) down the cloth from the edge the point is, how much of that way a pixel
 * spans, and the share of the pixel that lies over a scoop's edge (0 for a crew neck).
 */
type Rib = { gain: Scalar; height: Scalar; down: Scalar; spread: Scalar; over: Scalar };

function ribOf(held: HeldValues, scoop: Vec4, v: DollVaryings, cut: Cut, onBody: Scalar, p: Rgb, n: Rgb): Rib {
  const { pick, roundNeck, neckAxisZ, ribGroove, scoopNeck } = DOLL_LOOK;
  const round = neckPowerOf(scoop).equal(roundNeck);
  const outward = n.x.mul(p.x).add(n.z.mul(p.z.sub(neckAxisZ))).div(max(fromNeckAxis(p), 0.001));
  const across = outward.sub(n.y);
  const crewHem = scoop.x.add(fromNeckAxis(p)).sub(p.y).div(sqrt(max(float(2).sub(across.mul(across)), 0.01)));
  const down = asNode(select(round, crewHem, scoopHemOf(scoop, p, n)), "float");
  const ribbed = step(0.5, onBody).mul(select(cut.pick.equal(pick.TOP), float(1), float(0))).mul(step(0.001, scoop.z));
  const off = asNode(down.sub(select(round, scoop.z, float(scoopNeck.hem))), "float");
  const spread = held.hold(asNode(fwidth(off), "float"));
  const over = asNode(select(round, float(0), max(float(0.5).sub(abs(down).div(max(spread, scoopNeck.leastSpan))), 0)).mul(v.region.x), "float");
  const wide = max(ribGroove.half, spread);
  const groove = ribbed.mul(float(ribGroove.half).div(wide)).mul(float(1).sub(smoothstep(0.5, 1, abs(off).div(wide))));
  return { gain: asNode(mix(float(1), float(ribGroove.shade), groove), "float"), height: asNode(groove.mul(ribGroove.sink), "float"), down, spread, over };
}

/** The outfit's decal at the rest point on the body itself: its colour gain, height, and the painted palette role. */
type Decal = { gain: Scalar; height: Scalar; paint: Scalar; colour: Rgb; alpha: Scalar; on: Scalar; onCloth: Scalar };

function decalOf(held: HeldValues, v: DollVaryings, kit: Int, point: Rgb, normal: Rgb, onBody: Scalar, cut: Cut, row: RowReader): Decal {
  const { decalLayers, frontTexels, sideTexels, onBodyMesh, pick } = DOLL_LOOK;
  const layer = asNode(kit.shiftRight(12).bitAnd(15), "int");
  const facing = abs(normal);
  const sideways = facing.x.greaterThanEqual(facing.z);
  const across = select(sideways, point.z.add(DECAL_HALF_Z).div(2 * DECAL_HALF_Z), point.x.add(DECAL_HALF_X).div(2 * DECAL_HALF_X));
  const faceAt = select(sideways, select(normal.x.greaterThan(0), float(DECAL_FACE_AT["+x"]), float(DECAL_FACE_AT["-x"])), select(normal.z.greaterThan(0), float(DECAL_FACE_AT["+z"]), float(DECAL_FACE_AT["-z"])));
  const span = select(sideways, float(sideTexels), float(frontTexels));
  const st = vec2(faceAt.add(clamp(across, 0, 1).mul(span)).div(DECAL_W), point.y.sub(DECAL_Y[0]).div(DECAL_Y[1] - DECAL_Y[0]));
  const inside = step(0, across).mul(step(across, 1)).mul(step(0, st.y)).mul(step(st.y, 1)).mul(step(facing.y, max(facing.x, facing.z)));
  const on = asNode(select(v.role.greaterThanEqual(onBodyMesh).and(layer.lessThan(decalLayers)), float(1), float(0)).mul(inside), "float");
  const layerAt = atMost(layer, decalLayers - 1);
  const decals = texture(DOLL_LOOK.decals);
  const sampled = held.hold(asNode(decals.sample(st).depth(layerAt), "vec4"));
  const texel = decals.load(ivec2(vec2(clamp(st.x, 0, 0.9999), clamp(st.y, 0, 0.9999)).mul(vec2(DECAL_W, DECAL_H)))).depth(layerAt);
  const onCloth = on.mul(step(0.5, onBody)).mul(select(cut.pick.notEqual(pick.BARE), float(1), float(0)));
  return {
    gain: asNode(mix(float(1), sampled.r.mul(BYTE).div(DECAL_FLAT), onCloth), "float"),
    height: onCloth.mul(sampled.g.mul(BYTE).sub(DECAL_FLAT)).mul(DECAL_RAISE_STEP),
    paint: texel.b.mul(BYTE),
    colour: row(int(PALETTE_AT).add(int(texel.b.mul(BYTE).add(0.5))), v.slot).rgb,
    alpha: sampled.a,
    on,
    onCloth,
  };
}

/** The face print's iris warp (`dollEyes`: each iris moves by the slot's eye turn, fading toward the lids, which stay put), and how much of the ink a shut lid leaves. */
function warpedEyes(row: RowReader, slot: Int, uv: Vec2): { uv: Vec2; inked: Scalar } {
  const { eyes } = DOLL_LOOK;
  const off = vec2(abs(uv.x.sub(0.5)).sub(EYE_U).div(eyes.spreadU), uv.y.sub(eyes.v).div(eyes.spreadV));
  const spread = dot(off, off);
  const share = select(spread.greaterThan(eyes.warpEnd), 0, exp(spread.mul(-0.5)));
  const turn = vec2(row(ORBS_AT, slot).w, row(ORBS_AT + 1, slot).w);
  return { uv: uv.sub(share.mul(eyes.shiftPerRad).mul(vec2(turn.x, turn.y.negate()))), inked: float(1).sub(share.mul(row(LIDS_AT, slot).w)) };
}

/** What a pixel spans at a fragment (m): `facing` the eye, `along` the turned face (at most three times that), `turn` of a bandage's turns; and how far along those turns it lies. */
type Pixel = { facing: Scalar; along: Scalar; turn: Scalar; turnAt: Scalar };

function pixelOf(held: HeldValues, point: Rgb): Pixel {
  const facing = held.hold(asNode(abs(positionView.z).mul(length(dFdx(positionView.xy.div(positionView.z)))), "float"));
  const turnAt = wrapTurnAt(point);
  const spans = held.hold(asNode(fwidth(vec3(point.x, point.y, turnAt)), "vec3"));
  return {
    facing,
    along: clamp(max(spans.x, spans.y), facing, facing.mul(3)),
    turn: spans.z,
    turnAt,
  };
}

/** The slot's print over a colour: its picture by the ink's alpha and the vertex's weight, or a face, its paint in the picture's place near the eye; the relief of either, and how much of the point is a wet eye or lip. */
type Print = { colourOver: (skin: Rgb) => Rgb; height: Scalar; wet: Scalar };

function printOf(held: HeldValues, row: RowReader, v: DollVaryings, pixel: Pixel): Print {
  const inset = 0.5 / PRINT_TEXELS;
  const uv = clamp(v.print.xy, inset, 1 - inset);
  const cell = floor(v.print.z.add(0.5));
  const eyeless = cell.lessThan(PRINT_CELL.BADGE - 0.5).and(cell.notEqual(PRINT_CELL.CAP_MAN));
  const warped = warpedEyes(row, v.slot, asNode(uv, "vec2"));
  const inkUv = select(eyeless, warped.uv, uv);
  const ink = held.hold(asNode(texture(printMap()).sample(vec2(inkUv.x, cell.add(inkUv.y).div(PRINT_CELLS))), "vec4"));
  const relief = held.hold(asNode(texture(faceReliefMap()).sample(uv).r, "float"));
  const share = max(v.print.w, 0);
  const weight = ink.a.mul(select(eyeless, warped.inked, 1)).mul(share);
  const isFace = v.print.w.greaterThan(0).and(v.print.z.lessThan(PRINT_CELL.BADGE - 0.5));
  const near = faceNear(pixel.facing);
  const isPainted = isFace.and(near.greaterThan(0));
  const at = asNode(uv.sub(vec2(0.5, PAINT_LOOK.originV)).mul(vec2(PAINT_LOOK.metres[0]!, PAINT_LOOK.metres[1]!)), "vec2");
  const face = paintedFace(row, v.slot, v.word, at, pixel.along);
  const painted = near.mul(share);
  // The paint's relief and wet, read by the finish of every point: in one branch, not one each.
  const reliefWet = held.hold(asNode(select(isPainted, vec2(face.relief, face.wet), vec2(0)), "vec2")).mul(painted);
  const pictured = relief.mul(2).sub(1).mul(FACE_RELIEF).mul(weight).mul(float(1).sub(near)).mul(flag(isFace));
  return {
    colourOver: (skin) => {
      const paint = (bare: Rgb): Rgb => asNode(select(isPainted, face.colourOver(bare), bare), "vec3");
      return asNode(select(isFace, facedColour(skin, ink.rgb, weight, at, pixel.along, v.word, paint, { near, print: share }), mix(skin, ink.rgb, weight)), "vec3");
    },
    height: reliefWet.x.add(pictured),
    wet: reliefWet.y,
  };
}

/** What covers a fragment's own skin, cloth or hair: the painted hair under the lofted hair's edge, the scalp in the parting of a woman's, and a cast or a bandage on a bare forearm. */
type Cover = { hairOn: Scalar; strand: Scalar; hair: Rgb; parted: Scalar; scalp: Rgb; wrapOn: Scalar; wrap: Rgb; sunk: Scalar };

function coverOf(held: HeldValues, row: RowReader, v: DollVaryings, cut: Cut, point: Rgb, pixel: Pixel, rise: Scalar): Cover {
  const { onBodyMesh, pick } = DOLL_LOOK;
  const isScalp = v.role.greaterThanEqual(onBodyMesh).and(point.y.greaterThan(PAINT_LOOK.hair.chin)).and(pixel.facing.lessThan(PAINT_LOOK.gone));
  const woman = flag(marked(int(row(FLAGS_AT, v.slot).x.add(0.5)), BUILD.WOMAN | BUILD.GIRL));
  const line = hairlineAt(point, v.own, woman, pixel.facing);
  const scalp = held.hold(asNode(select(isScalp, vec2(line.on, line.strand), vec2(0)), "vec2"));
  const wrap = wrapAt(point, v.wrapped, v.word, pixel.facing, pixel.turnAt, pixel.turn, rise);
  const bare = flag(cut.pick.equal(pick.BARE));
  const parted = select(v.role.equal(ROLE.LOCKS), partingAt(v.own, pixel.facing), 0);
  const bareScalp = row(PALETTE_AT + ROLE.SKIN, v.slot).rgb.mul(PAINT_LOOK.hair.parting);
  return { hairOn: scalp.x, strand: scalp.y, hair: row(PALETTE_AT + ROLE.LOCKS, v.slot).rgb.mul(scalp.y.mul(0.62).add(0.5)), parted, scalp: bareScalp, wrapOn: wrap.on.mul(bare), wrap: wrap.colour, sunk: wrap.sunk.mul(bare) };
}

/** The skin's subsurface look on a fragment `skinShare` of which is skin: the colour, and the blood tint the lit shade takes. */
function skinOver(colour: Rgb, skinShare: Scalar): { colour: Rgb; blood: Rgb } {
  const { skin } = DOLL_LOOK;
  const sss = followed(SKIN_SSS).mul(followed(RIM_LIGHT)).mul(skinShare);
  const fresnel = sss.mul(float(1).sub(clamp(dot(normalize(normalViewGeometry), positionViewDirection), 0, 1)));
  const sublit = fresnel.mul(fresnel);
  const albedo = max(colour, 0);
  const luma = dot(albedo, vec3(0.2126, 0.7152, 0.0722));
  const blood = vec3(...skin.blood);
  const toned = mix(vec3(1), min(albedo.div(max(luma, 0.0001)), vec3(skin.toneRatioMax)), skin.saturation);
  const deep = albedo.mul(toned).mul(skin.depth).mul(vec3(1).add(blood));
  const lit = mix(albedo, deep, sublit).mul(float(1).add(pow(fresnel, 4).mul(skin.rim)));
  const tint = sublit.mul(blood).mul(skin.shadeTint).mul(mix(float(skin.darkShare), float(1), smoothstep(skin.darkLumaFrom, skin.darkLumaTo, luma)));
  return { colour: asNode(select(sss.greaterThan(0), lit, colour), "vec3"), blood: asNode(select(sss.greaterThan(0), tint, vec3(0)), "vec3") };
}

/** The slot the instance being drawn shows (`SLOT_AT`). */
const drawnSlot = (row: RowReader): Int => asNode(int(row(SLOT_AT, asNode(int(instanceIndex), "int")).w.add(0.5)), "int");

/** Everything the fragment reads of the lit material, built once per node material. */
type DollShading = { shade: (colour: Rgb) => Rgb; height: Scalar; roughness: Scalar; metalness: Scalar; env: Scalar; room: Scalar; blood: () => Rgb; hiddenInFirstPerson: Node<"bool"> };

function dollShading(dolls: THREE.Texture, viewHidden: { value: number }, slot: Int, vertex: { own: Rgb; wrapped: Scalar }): DollShading {
  const base = texture(dolls);
  const load: RowReader = (x, slot) => asNode(base.load(ivec2(x, slot)), "vec4");
  const v = vertexVaryings(load, slot, vertex);
  const held = new HeldValues();
  const row = held.texels(load);
  const point = positionGeometry;
  const normal = normalize(normalGeometry);
  const { colour: cutColour, pick } = cutOf(row, v.slot, point, v.neck, v.region);
  const cut: Cut = { colour: cutColour, pick: held.hold(pick) };
  const onBody = asNode(min(v.region.x.add(v.region.y).add(v.region.z).add(v.region.w), 1), "float");
  const { fabric: woven, roleHere, kit } = fabricOf(v, row, cut);
  const fabric = held.hold(woven);
  const weave = weaveOf(held, fabric, point, asNode(normal, "vec3"));
  const decal = decalOf(held, v, kit, point, asNode(normal, "vec3"), onBody, cut, row);
  const scoop = row(CUTS_AT + 1, v.slot);
  const neckNormal = select(neckPowerOf(scoop).equal(DOLL_LOOK.roundNeck), normal, held.hold(asNode(normalize(cross(dFdx(v.neck), dFdy(v.neck))), "vec3")));
  const rib = ribOf(held, scoop, v, cut, onBody, v.neck, asNode(neckNormal, "vec3"));
  const isCloth = rib.down.greaterThan(0);
  // What the pixel takes of the far side of a scoop's edge: skin's where its middle is cloth, cloth's where it is skin.
  const bleed = select(rib.over.greaterThan(0), row(PALETTE_AT + ROLE.SHIRT, v.slot).rgb.sub(row(PALETTE_AT + ROLE.SKIN, v.slot).rgb).mul(rib.over).mul(select(isCloth, float(-1), float(1))), vec3(0));
  const farFabric = asNode(select(isCloth, int(FABRIC.SKIN), kit.bitAnd(15)), "int");
  const isSkin = (of: Int): Scalar => asNode(select(of.equal(FABRIC.SKIN), float(1), float(0)), "float");
  /** A finish of the fragment's own fabric (`own`), mixed over a scoop's edge with the far side's, from the fabrics' `table`. */
  const acrossEdge = (own: Scalar, table: readonly number[]): Scalar => asNode(mix(own, floatTable(table, farFabric), rib.over), "float");
  const fray = frayOf(row, v, cut, roleHere, point.y).mul(smoothstep(0.45, 0.7, weave.thread));
  const body = mix(v.colour, cut.colour.add(bleed), onBody).mul(knitGain(v, row)).mul(weave.colourGain);
  const frayed = mix(body, vec3(...DOLL_LOOK.fray.thread), fray).mul(rib.gain).mul(decal.gain);
  const painted = select(decal.paint.lessThan(DECAL_NO_PAINT - 0.5), mix(frayed, decal.colour, decal.alpha.mul(decal.on)), frayed);
  const cloth = held.hold(asNode(painted, "vec3"));
  const pixel = pixelOf(held, point);
  const print = printOf(held, row, v, pixel);
  const cover = coverOf(held, row, v, cut, point, pixel, weave.rise);
  const bareSkin = held.hold(asNode(mix(isSkin(fabric), isSkin(farFabric), rib.over), "float"));
  /** A finish of the cloth and skin (`own`) where an eye or a lip is wet, under painted hair, then under a wrap. */
  const covered = (own: Scalar, wet: number, hair: number, wrap?: number): Scalar => {
    const haired = mix(mix(own, wet, print.wet), hair, cover.hairOn);
    return wrap === undefined ? haired : mix(haired, wrap, cover.wrapOn);
  };
  // The blood tint depends on the colour the shade is given, so it is made when the shade is and read after it.
  const tint: { blood: Rgb } = { blood: vec3(0) };
  const shade = (colour: Rgb): Rgb => {
    held.run();
    const dressed = splashed(colour.mul(cloth), point, bareSkin, v.word).toVar();
    const grown = mix(print.colourOver(dressed), cover.hair, cover.hairOn);
    const haired = mix(grown, max(cover.scalp, grown.mul(PAINT_LOOK.hair.partingHair)), cover.parted);
    const skin = skinOver(mix(haired, cover.wrap, cover.wrapOn), covered(bareSkin, 0, 0, 0));
    tint.blood = skin.blood;
    return skin.colour;
  };
  return {
    shade,
    height: mix(weave.height.add(rib.height).add(decal.height).add(print.height), cover.strand.mul(PAINT_LOOK.hair.relief), cover.hairOn).sub(cover.sunk),
    roughness: covered(acrossEdge(asNode(select(floatTable(DOLL_LOOK.roleRoughness, roleHere).greaterThanEqual(0), floatTable(DOLL_LOOK.roleRoughness, roleHere), floatTable(FABRIC_ROUGHNESS, atMost(fabric, FABRIC.NONE))), "float"), FABRIC_ROUGHNESS), PAINT_LOOK.wetRoughness, PAINT_LOOK.hair.roughness, WRAP_ROUGHNESS),
    metalness: floatTable(DOLL_LOOK.roleMetal, roleHere),
    env: covered(acrossEdge(asNode(select(floatTable(DOLL_LOOK.roleEnv, roleHere).greaterThanEqual(0), floatTable(DOLL_LOOK.roleEnv, roleHere), floatTable(FABRIC_ENV, atMost(fabric, FABRIC.NONE))), "float"), FABRIC_ENV), 1, PAINT_LOOK.hair.env),
    room: load(0, v.slot).w,
    blood: () => tint.blood,
    hiddenInFirstPerson: v.slot.equal(int(followed(viewHidden))).and(v.hidden.greaterThan(0.5)),
  };
}

/** `materialSpecular` of the GLSL: a share of 1 stays 1, a cut deepens or fades with the materials strength. */
function specularShare(share: Scalar): Scalar {
  return max(float(1).add(share.sub(1).mul(followed(MATERIAL_STRENGTH))), 0);
}

/** The people's rim light on the fragment (`RIM_FRAGMENT`). */
export function rimLit(): Rgb {
  const edge = pow(clamp(float(1).sub(dot(normalView, positionViewDirection)), 0, 1), RIM.power);
  return asNode(followed(RIM_LIGHT).mul(edge).mul(vec3(...RIM.colour)), "vec3");
}

/** The lit dummy: skinned position and normal, the cloth over the map colour, the fabric's bump, each role's finish, the rim, and the skin's blood tint. */
function dollNodes(node: NodeMaterial, source: THREE.Material): void {
  const inputs = dollInputsOf(source);
  if (inputs === undefined) return;
  const look = carLookOf(node);
  const rank = look.beginPatch();
  const base = texture(inputs.dolls);
  const row: RowReader = (x, slot) => asNode(base.load(ivec2(x, slot)), "vec4");
  const slot = look.once("doll-slot", () => drawnSlot(row));
  const wrapped = look.once("doll-wrapped", () => wrappedShare(row, slot));
  const skinned = look.once("doll-skin", () => skinnedFrom(row, slot, wrapped));
  const shading = look.once("doll-shading", () => dollShading(inputs.dolls, inputs.viewHidden, slot, { own: skinned.own, wrapped }));
  // Last frame's pose is not kept: the stack puts last frame's position at the skinned one, so the velocity pass sees the camera's motion alone on a dummy.
  look.add(look.positions, rank, () => {
    skinned.held.run();
    return skinned.position;
  });
  look.add(look.normalLocals, rank, () => skinned.normal);
  look.add(look.mapColours, rank, shading.shade);
  look.add(look.roughnesses, rank, () => shading.roughness);
  look.add(look.metalnesses, rank, () => shading.metalness);
  look.add(look.normals, rank, (normal) => {
    const slope = vec2(dFdx(shading.height), dFdy(shading.height));
    const steepest = vec2(length(dFdx(positionView)), length(dFdy(positionView))).mul(DOLL_LOOK.bumpSlope);
    const bumped = perturbedNormal(normal, clamp(slope, steepest.negate(), steepest)).toVar();
    // Turned to the eye, as the GLSL's: hair and cloth turned over by their sway keep the normals they had.
    return asNode(bumped.sub(positionViewDirection.mul(min(dot(bumped, positionViewDirection), 0).mul(2))), "vec3");
  });
  look.add(look.lightsEnds, rank, (builder) => {
    builder.context.reflectedLight.directSpecular.addAssign(rimLit());
    builder.context.reflectedLight.indirectSpecular.mulAssign(specularShare(shading.env));
  });
  look.add(look.outputs, rank, (rgb) => roomLit(asNode(rgb.add(max(float(1).sub(length(rgb)), 0).mul(shading.blood())), "vec3"), shading.room));
  node.maskNode = shading.hiddenInFirstPerson.not();
}

/** The skinned position for a pass that applies no instance matrix after it (the shadow pass): an instance that shows nobody, whose matrix has already zeroed `positionLocal`, collapses. */
function shadowPosition(dolls: THREE.Texture): Node<"vec3"> {
  const base = texture(dolls);
  const row: RowReader = (x, slot) => asNode(base.load(ivec2(x, slot)), "vec4");
  const skinned = skinnedFrom(row, drawnSlot(row));
  const hidden = length(positionLocal).equal(0).and(length(positionGeometry).greaterThan(0));
  return Fn(() => {
    skinned.held.run();
    return asNode(select(hidden, vec3(0), skinned.position), "vec3");
  })();
}

/** Gives the dummies' lit, depth and shadow forms their node graphs; called when the WebGPU path boots. */
export function provideDummyNodes(): void {
  DOLL_NODE_PATCH.provide(dollNodes);
  DOLL_DEPTH_NODE_PATCH.provide((node, source) => {
    const inputs = dollInputsOf(source);
    if (inputs !== undefined) node.positionNode = shadowPosition(inputs.dolls);
  });
  DOLL_SHADOW.provide(shadowPosition);
}
