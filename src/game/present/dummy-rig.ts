import * as THREE from "three";
import { JOINTS, PARTS } from "./ragdoll-body.ts";

/** The dummy's shared vocabulary: colour roles, build and wear bits, the pose row, the fitted body and shell shapes, and the skinning. */

/** Colour roles: each vertex takes its colour from its slot's palette (`DummyMesh.dress`). */
export const ROLE = {
  SHIRT: 0,
  SKIN: 1,
  LEGS: 2,
  HAIR: 3,
  SHOE: 4,
  BRIM: 5,
  BADGE: 6,
  EYES: 7,
  LOCKS: 8,
  MUSTACHE: 9,
  TIE: 10,
  COLLAR: 11,
  ARM: 12,
  BELT: 13,
  BUCKLE: 14,
  SOLE: 15,
  PATCH: 16,
} as const;
export const ROLES = 17;
/**
 * A slot's flags: its build (one of `BUILD`) and the optional bits it wears. A vertex is drawn when its kinds share the slot's
 * build bit and every optional bit its kinds hold is in the slot's flags. `GIRL` is the plain body and clothes the man has, drawn from
 * his shape, under the woman's long hair: every girl under age (`isUnderAge`); a boy under age is a `MAN`.
 */
export const BUILD = { MAN: 1, WOMAN: 2, PORTLY: 4, GIRL: 65536 } as const;
export const WHISKERS = 8;
/** A civilian's cap. */
export const CAPPED = 16;
/** A uniform's duty kit: belt, holster, pouches, badge, shoulder patch. */
export const UNIFORM = 32;
/** Hair with no cap over it. */
export const BARE = 64;
export const SHADES = 128;
export const SHORT_SLEEVES = 256;
export const LONG_SLEEVES = 512;
export const BELTED = 1024;
export const SNEAKERS = 2048;
export const HEELS = 4096;
export const SUITED = 8192;
export const DRESS_SHOES = 16384;
/** The police's own: the shoulder patch (a guard wears the cop's kit without it). */
export const POLICE = 32768;
/** A man's tie under his suit's collar. */
export const TIED = 131072;
/** A cap's peak and badge; a cap without them is a knitted one. */
export const PEAKED = 262144;
/** A cap that is knitted: with no peak below it, it is closed under its own edge. */
export const KNITTED = 524288;
export const OPTIONAL = WHISKERS | CAPPED | PEAKED | KNITTED | TIED | UNIFORM | BARE | SHADES | SHORT_SLEEVES | LONG_SLEEVES | BELTED | SNEAKERS | HEELS | SUITED | DRESS_SHOES | POLICE;
export const EVERY_BUILD = BUILD.MAN | BUILD.WOMAN | BUILD.PORTLY | BUILD.GIRL;

/** Whether a vertex of `kinds` is drawn on a slot with `flags`: `dollShown` in the shader, line for line. */
export function isDrawn(kinds: number, flags: number): boolean {
  return (kinds & flags & EVERY_BUILD) !== 0 && (kinds & OPTIONAL & ~flags) === 0;
}

// The geometry's attributes beside `position` and `normal`, four floats a slot: some GLES drivers count gl_InstanceID against
// the 16 vertex attributes, so the lit program keeps to 14 with it and instancing's 4.
/** (bone a, bone b, b's weight, 1 on the body mesh and 0 on the wear). */
export const BONES_ATTRIBUTE = "bones";
/** (colour role, kinds, and two lanes that each name something soft or loose, `SITE`, and the vertex's share of its lag: `swayWeights`). */
export const KINDS_ATTRIBUTE = "roleKind";
/**
 * The woman's and the portly man's rest positions (xyz, beside the man's `position`) and normals (the man's are `normal`), each w
 * a level push out to where clothes hang (x on the shape, z on the normal): the woman's carry the man's push, which she shares.
 */
export const SHAPE_WOMAN_ATTRIBUTE = "shapeWoman";
export const SHAPE_PORTLY_ATTRIBUTE = "shapePortly";
export const NORMAL_WOMAN_ATTRIBUTE = "normalWoman";
export const NORMAL_PORTLY_ATTRIBUTE = "normalPortly";
/** Added to a vertex's role in the flat role varying when it is the body's own (not a garment shell): only the body takes decals and painted hair. */
export const ON_BODY_MESH = 32;
/** Every vertex's print (u, v, atlas cell, weight; under 0 the weight is the forearm's share of the vertex); the shader declares it by this name. */
export const PRINT_ATTRIBUTE = "print";

/**
 * A slot's row in the pose texture: two texels per bone (translation, rotation), a texel per role colour, the flags (x: flags,
 * y: face row, z and w: the share of `hang` its torso and sleeves, then its trousers, take), the lag of each `SITE` (the first two's w: the eyes' turn in the head, yaw then pitch), the garment cuts, the person texel (`PERSON_AT`) and the face's three (`FACE_AT`).
 */
const BONES = PARTS.length;
export const PALETTE_AT = BONES * 2;
/** The torso texel's w: the light of the room it is in (`room-people.ts`), 0 out of doors, as every new pose of the torso leaves it. */
export const ROOM_LANE = 3;
/** The first role colour's w: in row i the slot that instance i of the draw shows (`DummyMesh.pack`), which need not be whose row it is. */
export const SLOT_AT = PALETTE_AT;
export const FLAGS_AT = PALETTE_AT + ROLES;
export const ORBS_AT = FLAGS_AT + 1;
/** What trails the body (`dummy-jiggle.ts`), a texel each from `ORBS_AT` on: her two orbs, long hair, a jacket's skirt, and the belly with the seat. The first two's w turns the eyes, the hair's is the height of the ground it lies on, the skirt's how far whoever it is lies. */
export const SITE = { LEFT_BUST: 0, RIGHT_BUST: 1, HAIR: 2, HEM: 3, BELLY: 4 } as const;
export const SITES = 5;
export const CUTS_AT = ORBS_AT + SITES;
/** The colour of the locks and, its w, how far shut the lids are (0 to 1, `DummyEyes`): the face's paint reads the texel already. */
export const LIDS_AT = PALETTE_AT + ROLE.LOCKS;
/** Weight, strength, years and the marks word (`writePerson`). */
export const PERSON_AT = CUTS_AT + 2;
/** Brows, lips, nose (0 to 1 each) and beard; the eyes' colour and the freckles; the lips' colour and the make-up. */
export const FACE_AT = PERSON_AT + 1;
export const ROW_TEXELS = FACE_AT + 3;
/** A posed body lies within this distance (m) of its torso's middle: the standing feet are 1.11 m below it, a flung limb no farther. */
export const BODY_REACH_M = 1.3;

/** `PARTS` indices the skinning and the wear name. */
export const TORSO = 0;
export const HEAD = 1;
export const [LEFT_ARM, RIGHT_ARM] = [2, 4];
export const [LEFT_LEG, RIGHT_LEG] = [6, 8];
export const [LEFT_FOOT, RIGHT_FOOT] = [10, 11];

/** Behind the body, a hip-hung garment's blend into the thigh grows from the torso's over this much of |x| (m): the back hangs from the torso and only the sides follow the legs, as the cloth's folds stay shallow. */
export const BACK_FADE_WIDTH = 0.3;

/** Smoothstep from `from` (0) to `to` (1), either way round. */
export function smooth(from: number, to: number, value: number): number {
  const fraction = Math.min(1, Math.max(0, (value - from) / (to - from)));
  return fraction * fraction * (3 - 2 * fraction);
}

/** One baked body on the rig: its arms-down rest and the bones' shares of its skin. */
export type Fit = {
  /** The rest pose (m, x, y, z a vertex): arms and legs straight down on the rig's joints. */
  rest: Float32Array;
  /** 0 torso to 1 arm: the shoulder's blend. */
  shoulderWeight: Float32Array;
  /** 0 upper arm to 1 forearm: the elbow's blend (0 off the arm). */
  elbowWeight: Float32Array;
  /** 0 torso to 1 thigh: the hip's blend. */
  hipWeight: Float32Array;
  /** 0 torso to 1 head: the neck's blend. */
  neckWeight: Float32Array;
  /** The lowest y (m) of the rest arm: its fingertip, from which the wrist is `HAND_LENGTH` up. */
  fingertipY: number;
  /** Where the +x hand's fingers begin to bend (m): how far out their middle line is, and how high. */
  knuckle: readonly [out: number, up: number];
};

/**
 * One cross-section: height, half widths in x and z (to the polygon's corners), the z of its middle, its role, the share of its
 * z half width its face half keeps (default 1), a scale per side on both half widths, and the x offset of its
 * middle from the shell's axis (a strip running across the body as it falls, a lapel); or in place of widths and scales each
 * side's own corner, (x, z) from that middle.
 */
export type Ring = readonly [y: number, halfWidth: number, halfDepth: number, middleZ: number, role: number, frontShare?: number, radii?: readonly number[], across?: number, corners?: readonly (readonly [x: number, z: number])[]];
/**
 * A picture from the print atlas laid flat on a shell: atlas `cell`, centred at `centre` and `size` wide and tall (m) in the
 * plane across the axis it is seen `along` ("z": seen from +z, x right, y up; "x": seen from -x, z right, y up), shown only
 * where the depth toward the viewer (z, or -x) reaches `from` (m), so it never shows through on the shell's far side.
 */
type Print = { cell: number; centre: readonly [number, number]; size: readonly [number, number]; along: "z" | "x"; from?: number };
/** A lofted shell: rings top to bottom around the vertical axis at `x`, riding one `bone` (or, with `shin`, blending from `shin` above the ankle to `bone` below it, as the leg under a shoe does), closed at an end by a pole `top` above the first ring or `bottom` below the last (open when absent). `frontPower` narrows a brim so only the centre of the face half sticks out. */
export type Shell = { x: number; sides: number; kinds: number; bone: number; shin?: number; rings: readonly Ring[]; top?: number; bottom?: number; frontPower?: number; print?: Print;
  /** Keeps every ring and side in the coarse loft: a cuff's few millimetres are its whole look. */
  fine?: boolean;
  /** Drawn on the near body only: the coarse loft leaves it out, since its few millimetres of standing proud are a ring of coarse chords wider than the garment they sit on. */
  nearOnly?: boolean;
  /** The sides (rising) the coarse loft keeps, for a shape its evenly spaced ones miss: hair open over a face. */
  coarseSides?: readonly number[];
  /**
   * Each vertex is skinned across a joint, not to the one `bone`. "hips": between the torso and the thigh of its side by the weight the skin under it has (`hipShare`), so a garment hung over the hips (a jacket's skirt, a holster off the belt) moves with the skin it covers.
   * "neck": between the torso and the head as the neck's skin is (`neckShare`): a collar, and a man's tie and shirt front under it. "hair": the same for long hair (`hairShare`): it turns with the head and its ends stay on the shoulders.
   */
  skinned?: "hips" | "neck" | "hair";
  /** It hangs loose and trails the body, more the lower a vertex is. */
  sways?: "hair" | "hem";
  /** Bands whose top ring is at or under this height (m) are left open at the front (and the back with `ventBack`): a jacket's front opening, so no edge spans the two legs. */
  ventBelow?: number;
  ventBack?: boolean;
  /** Where every corner of every ring stands, for cloth that is no stack of level sections (a lapel); the rings then say their roles alone, and it is a strip: its last side is not joined to its first. */
  places?: readonly (readonly Place[])[];
  /** The only rings the coarse loft keeps, when it is not to choose them by their sections. */
  coarseRings?: readonly number[] };
/** A corner of a shell laid on the skin: where it stands, and the bone the skin under it shares with the torso with that bone's share. */
export type Place = readonly [x: number, y: number, z: number, bone: number, share: number];
/** A vertex's print (u, v, atlas cell, weight): the slot's face row is cell -1, less the v a woman has there; weight 0 shows no print. */
export const NO_PRINT = [0, 0, -1, 0] as const;

/** `print`'s (u, v, cell, weight) at rest point (x, y, z). */
export function printAt(print: Print | undefined, x: number, y: number, z: number): readonly [number, number, number, number] {
  if (print === undefined) return NO_PRINT;
  const [across, depth] = print.along === "z" ? [x, z] : [z, -x];
  return [(across - print.centre[0]) / print.size[0] + 0.5, (y - print.centre[1]) / print.size[1] + 0.5, print.cell, depth >= (print.from ?? -Infinity) ? 1 : 0];
}

/**
 * A garment detail painted into the cloth (pockets, seams, buttons, lapels), in the man's rest metres on the body side it faces:
 * a rounded rectangle x0..x1 by y0..y1 whose width at y0 is `taper` of its width at y1, with its edge, raise, shade and paint.
 */
export type Decal = { face: "+z" | "-z" | "+x" | "-x"; x0: number; x1: number; y0: number; y1: number; round: number; edge: number; raise: number; shade: number; paint: number; taper: number };

const _qa = new THREE.Quaternion();
const _qb = new THREE.Quaternion();
const _pa = new THREE.Vector3();
const _pb = new THREE.Vector3();
const _down = new THREE.Vector3();
const _qm = new THREE.Quaternion();
const _pm = new THREE.Vector3();

/** The shoulder joints (m, rest frame) the arms turn about: the ragdoll's own (`JOINTS`: the -x arm's, then the +x arm's). */
export const SHOULDER_JOINTS = [[JOINTS[1][2], JOINTS[1][3], JOINTS[1][4]], [JOINTS[3][2], JOINTS[3][3], JOINTS[3][4]]] as const;

/**
 * The armpit corrective: raising an arm folds its underarm skin through the chest, since linear skinning pulls a vertex that blends torso and upper arm along the chord of the turn; all of it would swing that skin out into a web under the arm. Such a vertex (never a rigid
 * one: the weights and the parts between joints stay as they are) is drawn partly turned by halfway between the torso and that arm, about the shoulder joint. The share is `ARMPIT_MIX` of the vertex's own blend
 * (4 w (1 - w): nothing where it is wholly one bone), below the shoulder's top, and grows from nothing at `ARMPIT_RAISE_FROM` to all of it at `ARMPIT_RAISE_TO` of a right-angle raise, so a lowered arm and any
 * rigid move of the whole body are untouched exactly. The GLSL in `dummy-shader.ts` is these lines.
 */
export const ARMPIT_MIX = 0.5;
export const ARMPIT_RAISE_FROM = 0.5;
export const ARMPIT_RAISE_TO = 0.7;
/** The blend's share is full under this rest height (m) and gone by the second: the shoulder's top keeps its plain blend. */
export const ARMPIT_TOP_FULL_Y = 1.3;
export const ARMPIT_TOP_GONE_Y = 1.36;

/** `turnShare`'s answer: a decimal handed back by a call V8 does not inline is boxed. */
const _share = new Float64Array(1);

/**
 * Into `_share`, how much of the armpit's halfway turn a vertex of weight `bones[at + 2]` at `rest` takes: more the farther its upper arm (row offset `limb`) is raised off the torso's down, one minus the cosine
 * between their down directions (0 at rest, 1 at a right angle, 2 reversed).
 */
function turnShare(data: Float32Array, torso: number, limb: number, bones: Float32Array, at: number, rest: THREE.Vector3): void {
  _down.set(0, -1, 0).applyQuaternion(_qb.fromArray(data, limb + 4));
  _pb.copy(_down);
  _down.set(0, -1, 0).applyQuaternion(_qa.fromArray(data, torso + 4));
  const w = bones[at + 2]!;
  // `smooth` twice, written out: its arguments would be boxed too.
  const high = Math.min(1, Math.max(0, (rest.y - ARMPIT_TOP_FULL_Y) / (ARMPIT_TOP_GONE_Y - ARMPIT_TOP_FULL_Y)));
  const raised = Math.min(1, Math.max(0, (1 - (_pb.x * _down.x + _pb.y * _down.y + _pb.z * _down.z) - ARMPIT_RAISE_FROM) / (ARMPIT_RAISE_TO - ARMPIT_RAISE_FROM)));
  _share[0] = ARMPIT_MIX * 4 * w * (1 - w) * (1 - high * high * (3 - 2 * high)) * (raised * raised * (3 - 2 * raised));
}

/** Whether a vertex of bones `a` and `b`, weight `w` on `b`, blends the torso and an upper arm: the vertices the armpit's turn moves. */
export function blendsTorsoAndArm(a: number, b: number, w: number): boolean {
  return a === TORSO && (b === LEFT_ARM || b === RIGHT_ARM) && w > 0 && w < 1;
}

/** Rest point `v` moved with `slot`'s bone `bone` alone. */
export function bonePoint(data: Float32Array, slot: number, bone: number, v: THREE.Vector3, out: THREE.Vector3): THREE.Vector3 {
  const at = slot * ROW_TEXELS * 4 + bone * 8;
  return out.copy(v).applyQuaternion(_qa.fromArray(data, at + 4)).add(_pa.fromArray(data, at));
}

/**
 * Rest point `v` posed by `slot`'s bones in the pose rows `data`: each bone's rigid move, blended, and the armpit's halfway turn (`ARMPIT_MIX`). The bones a and b and b's weight are read here from `bones` at `at`:
 * the weight handed over is boxed at every vertex, since V8 does not inline a function this long.
 */
export function skinPoint(data: Float32Array, slot: number, bones: Float32Array, at: number, v: THREE.Vector3, out: THREE.Vector3): THREE.Vector3 {
  const a = bones[at]!;
  const b = bones[at + 1]!;
  const w = bones[at + 2]!;
  const ta = slot * ROW_TEXELS * 4 + a * 8;
  const tb = slot * ROW_TEXELS * 4 + b * 8;
  _pa.copy(v).applyQuaternion(_qa.fromArray(data, ta + 4));
  _pb.copy(v).applyQuaternion(_qb.fromArray(data, tb + 4));
  // `out` may be `v` itself: read what the turn needs of it first.
  const vx = v.x;
  const vy = v.y;
  const vz = v.z;
  out.set(
    (1 - w) * (data[ta]! + _pa.x) + w * (data[tb]! + _pb.x),
    (1 - w) * (data[ta + 1]! + _pa.y) + w * (data[tb + 1]! + _pb.y),
    (1 - w) * (data[ta + 2]! + _pa.z) + w * (data[tb + 2]! + _pb.z),
  );
  if (w <= 0 || w >= 1 || a !== TORSO || (b !== LEFT_ARM && b !== RIGHT_ARM)) return out;
  const torso = slot * ROW_TEXELS * 4;
  const limb = torso + b * 8;
  _pa.set(vx, vy, vz);
  turnShare(data, torso, limb, bones, at, _pa);
  if (_share[0]! > 0) {
    _qa.fromArray(data, torso + 4);
    _qb.fromArray(data, limb + 4);
    if (_qa.dot(_qb) < 0) _qb.set(-_qb.x, -_qb.y, -_qb.z, -_qb.w);
    _qm.set(_qa.x + _qb.x, _qa.y + _qb.y, _qa.z + _qb.z, _qa.w + _qb.w).normalize();
    const joint = SHOULDER_JOINTS[b === LEFT_ARM ? 0 : 1];
    _pm.set(joint[0], joint[1], joint[2]).applyQuaternion(_qa).add(_pb.fromArray(data, torso));
    _pa.set(vx - joint[0], vy - joint[1], vz - joint[2]).applyQuaternion(_qm).add(_pm);
    out.lerp(_pa, _share[0]!);
  }
  return out;
}
