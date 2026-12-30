import * as THREE from "three";
import { ADULT_AGE, STATURE_OF_AGE } from "../ai/civilians/civilian-ages.ts";
import { BODY_VERTICES } from "./dummy-bodies.ts";
import { BONES_ATTRIBUTE, BUILD, CAPPED, HEAD, KINDS_ATTRIBUTE, ROLE, SHADES, smooth } from "./dummy-rig.ts";
import { fittedRests, dummyGeometry, joinNormals, normalsInto, seamsOf } from "./dummy-skin.ts";
import { KNIT_PULL } from "./dummy-wear.ts";
import { HALF_VERTICES, YOUNG_APART } from "./dummy-young-bodies.ts";
import { hypot3 } from "../kernel/physics-core.js";
import { once } from "../kernel/scalar.ts";

/** Whoever is under age stands on the man's mesh, each vertex moved to where a child's or a teenager's body has the same skin: read from one texture, since the mesh has no attribute free for it. */

const APART_QUANTUM = 1e-4;
/** The ages (years) the baked bodies are of. Between two a body is a mix of both; past the first or the last it is that one's. */
export const YOUNG_AGES = [3, 8, 14] as const;
/** Whoever is younger than this many years is drawn by them: between the last year under age and the first grown-up one. */
export const UNDER_AGE = ADULT_AGE - 0.5;
/** Texels a vertex takes: for a boy, then for a girl, by age, how far it is moved (and how large the head is to the man's), then its normal there. */
export const YOUNG_TEXELS = 4 * YOUNG_AGES.length;
/** The texture's width in texels, a power of two, and which. */
export const YOUNG_WIDTH_BITS = 10;
export const YOUNG_WIDTH = 1 << YOUNG_WIDTH_BITS;
/** What the clothes over a place on the skin move by is the mean of what this many of its nearest vertices do, the nearer the more. */
const UNDER = 4;
/** Under a cap's rim a girl's hair stands out to its own thickness again over this much (m). */
const PRESS_EASE = 0.02;
/** A child's cap stands this much (m) farther off the head than a man's, at his size: a small child's crown is rounder than its few flat sides. */
const CAP_ROOM = 0.0025;

/** The half body `packed` as offsets (0.1 mm), `from`'s added: x, y and z of each vertex. */
function apartOf(packed: string, from: Int16Array | null): Int16Array {
  const planes = Uint8Array.from(atob(packed), (c) => c.charCodeAt(0));
  const out = new Int16Array(HALF_VERTICES * 3);
  for (let i = 0; i < out.length; i++) {
    const at = (i % 3) * HALF_VERTICES + Math.floor(i / 3);
    out[i] = (planes[at]! | (planes[out.length + at]! << 8)) + (from === null ? 0 : from[i]!);
  }
  return out;
}

/** `half` on both halves of the body (m): the mesh has the x >= 0 half first, then the mirror images of its vertices off the middle, in turn. */
function wholeOf(half: Int16Array, rest: ArrayLike<number>, count: number): Float32Array {
  const out = new Float32Array(count * 3);
  let mirrored = HALF_VERTICES;
  for (let v = 0; v < HALF_VERTICES; v++) {
    for (let k = 0; k < 3; k++) out[v * 3 + k] = half[v * 3 + k]! * APART_QUANTUM;
    if (rest[v * 3] === 0) continue;
    for (let k = 0; k < 3; k++) out[mirrored * 3 + k] = (k === 0 ? -1 : 1) * half[v * 3 + k]! * APART_QUANTUM;
    mirrored++;
  }
  if (mirrored !== BODY_VERTICES) throw new RangeError(`the two halves of a young body have ${mirrored} vertices, the mesh ${BODY_VERTICES}`);
  return out;
}

/** Skin is looked for in bands of height this tall (m), out from the cloth's own until no farther one can hold a nearer place. */
const BAND = 0.03;

/**
 * For each wear vertex somebody under age may show, the `UNDER` vertices nearest it of the skin that rides the same bone, and their shares: a sleeve goes with the arm, not with the ribs beside it.
 * Flat, `UNDER` a vertex of `worn`.
 */
function skinUnder(rest: ArrayLike<number>, worn: readonly number[], boneOf: (v: number) => number): { skins: Uint16Array; shares: Float32Array } {
  const bands = new Map<number, number[]>();
  const keyOf = (bone: number, y: number): number => bone * 1000 + Math.floor(y / BAND);
  for (let s = 0; s < BODY_VERTICES; s++) {
    const key = keyOf(boneOf(s), rest[s * 3 + 1]!);
    const band = bands.get(key);
    if (band === undefined) bands.set(key, [s]);
    else band.push(s);
  }
  const [skins, shares] = [new Uint16Array(worn.length * UNDER), new Float32Array(worn.length * UNDER)];
  const [near, away] = [new Uint16Array(UNDER), new Float64Array(UNDER)];
  for (let w = 0; w < worn.length; w++) {
    const v = worn[w]!;
    const x = rest[v * 3]!;
    const y = rest[v * 3 + 1]!;
    const z = rest[v * 3 + 2]!;
    const middle = keyOf(boneOf(v), y);
    away.fill(Infinity);
    for (let off = 0; off < 100 && ((off - 1) * BAND) ** 2 < away[UNDER - 1]!; off++) {
      for (let side = off === 0 ? 1 : -1; side < 2; side += 2) {
        const band = bands.get(middle + side * off);
        if (band === undefined) continue;
        for (let i = 0; i < band.length; i++) {
          const s = band[i]!;
          const dx = x - rest[s * 3]!;
          const dy = y - rest[s * 3 + 1]!;
          const dz = z - rest[s * 3 + 2]!;
          const far = dx * dx + dy * dy + dz * dz;
          if (far >= away[UNDER - 1]!) continue;
          let at = UNDER - 1;
          for (; at > 0 && away[at - 1]! > far; at--) {
            away[at] = away[at - 1]!;
            near[at] = near[at - 1]!;
          }
          away[at] = far;
          near[at] = s;
        }
      }
    }
    let all = 0;
    for (let k = 0; k < UNDER; k++) all += 1 / (away[k]! + 1e-6);
    for (let k = 0; k < UNDER; k++) {
      skins[w * UNDER + k] = near[k]!;
      shares[w * UNDER + k] = 1 / (away[k]! + 1e-6) / all;
    }
  }
  return { skins, shares };
}

/** By axis, how much larger a head is than the man's (0: as large): the slope of how far its skin is moved (`apart`) over where that is on him. */
function headGrowth(rest: ArrayLike<number>, apart: Float32Array, heads: readonly number[]): readonly [number, number, number] {
  const slope = (k: number): number => {
    let [x, y, xx, xy] = [0, 0, 0, 0];
    for (let i = 0; i < heads.length; i++) {
      const at = rest[heads[i]! * 3 + k]!;
      const by = apart[heads[i]! * 3 + k]!;
      x += at;
      y += by;
      xx += at * at;
      xy += at * by;
    }
    return (xy * heads.length - x * y) / (xx * heads.length - x * x);
  };
  return [slope(0), slope(1), slope(2)];
}

/** The middle of the man's closed eye at rest (m). */
const EYE = [0.0294, 1.6262, 0.0967] as const;
/** The man's temple where the arms of his glasses end, over the ear (m), and how far out (m) the frame goes over from her eyes' width to her temples'. */
const TEMPLE = [0.08, 1.632, 0.01] as const;
const FRAME_TURNS = [0.06, 0.074] as const;

/** The vertex of the skin at `rest` nearest `to`. */
function nearestSkin(rest: ArrayLike<number>, [x, y, z]: readonly [number, number, number]): number {
  const away = (v: number): number => hypot3(rest[v * 3]! - x, rest[v * 3 + 1]! - y, rest[v * 3 + 2]! - z);
  let nearest = 0;
  for (let v = 1; v < BODY_VERTICES; v++) if (away(v) < away(nearest)) nearest = v;
  return nearest;
}

function buildTexture(): THREE.DataTexture {
  const geometry = dummyGeometry();
  const { man: rest, woman: hers } = fittedRests();
  const kinds = geometry.getAttribute(KINDS_ATTRIBUTE);
  const bones = geometry.getAttribute(BONES_ATTRIBUTE);
  const count = kinds.count;
  const isWorn = (v: number): boolean => (kinds.getY(v) & (BUILD.MAN | BUILD.GIRL)) !== 0;
  const worn = Array.from({ length: count - BODY_VERTICES }, (_, w) => BODY_VERTICES + w).filter(isWorn);
  const boneOf = (v: number): number => (bones.getZ(v) < 0.5 ? bones.getX(v) : bones.getY(v));
  const { skins, shares } = skinUnder(rest, worn, boneOf);
  const heads = Array.from({ length: BODY_VERTICES }, (_, v) => v).filter((v) => bones.getX(v) === HEAD && bones.getZ(v) === 0);
  /** How far (m) what is worn on the head stands off the skin under it: it grows as the head does, or a cap would sink into the hair. Beside it what brings a girl's hair, cut to the woman's skull, onto the man's, by as much as the skin under it is moved from one to the other; what presses it onto her head from the cap's rim up; and what lifts the cap off it. */
  const [off, fitted] = [new Float32Array(worn.length * 3), new Float32Array(worn.length * 3)];
  for (let w = 0; w < worn.length; w++) {
    if (boneOf(worn[w]!) !== HEAD) continue;
    for (let k = 0; k < 3; k++) {
      off[w * 3 + k] = rest[worn[w]! * 3 + k]!;
      for (let u = w * UNDER; u < (w + 1) * UNDER; u++) off[w * 3 + k]! -= shares[u]! * rest[skins[u]! * 3 + k]!;
    }
    const v = worn[w]!;
    const isCapped = (kinds.getY(v) & CAPPED) !== 0;
    if (kinds.getX(v) === ROLE.LOCKS) {
      const pressed = isCapped ? smooth(KNIT_PULL.rim - PRESS_EASE, KNIT_PULL.rim, rest[v * 3 + 1]!) : 0;
      const onHead = smooth(0.5, 1, bones.getX(v) === HEAD ? 1 - bones.getZ(v) : bones.getZ(v));
      for (let k = 0; k < 3; k++) {
        for (let u = w * UNDER; u < (w + 1) * UNDER; u++) fitted[w * 3 + k]! += (1 - pressed) * onHead * shares[u]! * (rest[skins[u]! * 3 + k]! - hers[skins[u]! * 3 + k]!);
        fitted[w * 3 + k]! -= pressed * off[w * 3 + k]!;
      }
    } else if (isCapped) {
      const share = CAP_ROOM / hypot3(off[w * 3]!, off[w * 3 + 1]!, off[w * 3 + 2]!);
      for (let k = 0; k < 3; k++) fitted[w * 3 + k] = share * off[w * 3 + k]!;
    }
  }
  const isShades = (v: number): boolean => (kinds.getY(v) & SHADES) !== 0;
  const [eye, temple] = [nearestSkin(rest, EYE), nearestSkin(rest, TEMPLE)];
  const seams = seamsOf(rest, (v) => isWorn(v) && kinds.getX(v) === ROLE.LOCKS, count);
  const triangles = Uint16Array.from(geometry.index!.array.filter((v, i, all) => isWorn(all[i - (i % 3)]!)));
  const boys = [YOUNG_APART.boy3, YOUNG_APART.boy8, YOUNG_APART.boy14].map((packed) => apartOf(packed, null));
  const girls = [YOUNG_APART.girl3, YOUNG_APART.girl8, YOUNG_APART.girl14].map((packed, k) => apartOf(packed, boys[k]!));
  const texels = new Float32Array(YOUNG_WIDTH * Math.ceil((count * YOUNG_TEXELS) / YOUNG_WIDTH) * 4);
  const [at, normals] = [new Float32Array(count * 3), new Float32Array(count * 3)];
  for (const [lane, half] of [...boys, ...girls].entries()) {
    const apart = wholeOf(half, rest, count);
    for (let u = 0; u < skins.length; u++) {
      const v = worn[Math.floor(u / UNDER)]!;
      if (isShades(v)) continue;
      for (let k = 0; k < 3; k++) apart[v * 3 + k]! += shares[u]! * apart[skins[u]! * 3 + k]!;
    }
    const growth = headGrowth(rest, apart, heads);
    // Glasses keep their form, as much larger as her head is, and lie before her eyes; their arms lie along her temples.
    const toTemple = apart[temple * 3]! / rest[temple * 3]!;
    for (const v of worn) {
      if (!isShades(v)) continue;
      const across = rest[v * 3]!;
      for (let k = 1; k < 3; k++) apart[v * 3 + k] = apart[eye * 3 + k]! + growth[k]! * (rest[v * 3 + k]! - rest[eye * 3 + k]!);
      apart[v * 3] = across * (growth[0] + (toTemple - growth[0]) * smooth(...FRAME_TURNS, Math.abs(across)));
    }
    for (let i = 0; i < off.length; i++) if (!isShades(worn[Math.floor(i / 3)]!)) apart[worn[Math.floor(i / 3)]! * 3 + (i % 3)]! += growth[i % 3]! * off[i]! + (1 + growth[i % 3]!) * fitted[i]!;
    const size = 1 + (growth[0] + growth[1] + growth[2]) / 3;
    for (let i = 0; i < at.length; i++) at[i] = rest[i]! + apart[i]!;
    normalsInto(at, triangles, normals);
    joinNormals(normals, seams);
    for (let v = 0; v < count; v++) {
      const long = hypot3(normals[v * 3]!, normals[v * 3 + 1]!, normals[v * 3 + 2]!);
      if (long === 0) continue;
      const texel = (v * YOUNG_TEXELS + 2 * lane) * 4;
      texels[texel + 3] = size;
      for (let k = 0; k < 3; k++) {
        texels[texel + k] = apart[v * 3 + k]!;
        texels[texel + 4 + k] = normals[v * 3 + k]! / long;
      }
    }
  }
  const texture = new THREE.DataTexture(texels, YOUNG_WIDTH, texels.length / 4 / YOUNG_WIDTH, THREE.RGBAFormat, THREE.FloatType);
  texture.needsUpdate = true;
  return texture;
}

/** What the vertices of whoever is under age move by, built on first use and shared by every DummyMesh. */
export const youngTexture = once(buildTexture);

const glsl = (value: number): string => value.toFixed(6);
/** A head has its whole size at the last of `YOUNG_AGES`: from there on it keeps it while the rest of her grows, so it is smaller to her height, drawn in toward its crown (m, the man's rest). What her height is at that age, and what it gains a year from there, both shares of a grown-up's. */
const HEAD_GROWN = YOUNG_AGES[2];
export const HEAD_KEPT = { from: HEAD_GROWN, tall: STATURE_OF_AGE[HEAD_GROWN]!, yearly: (STATURE_OF_AGE[ADULT_AGE - 1]! - STATURE_OF_AGE[HEAD_GROWN]!) / (ADULT_AGE - 1 - HEAD_GROWN), crown: [0, 1.74, 0.03] } as const;
/** How large a head is at `age` to the one of the shape drawn. */
const headKept = (age: number): number => HEAD_KEPT.tall / (HEAD_KEPT.tall + HEAD_KEPT.yearly * Math.max(0, age - HEAD_KEPT.from));

/** The man's lips at rest (m), where his mouth is painted: the mesh's nearest vertex goes with them. */
const LIPS = [0, 1.556, 0.116] as const;

/** How far (m, at a grown-up's size) the lips of a boy, then of a girl, of each whole year under age lie under a grown-up's. */
const LIPS_LOW = once((): Float32Array => {
  const rest = dummyGeometry().getAttribute("position").array;
  let lips = 0;
  const away = (v: number): number => hypot3(rest[v * 3]! - LIPS[0], rest[v * 3 + 1]! - LIPS[1], rest[v * 3 + 2]! - LIPS[2]);
  for (let v = 0; v < BODY_VERTICES; v++) if (away(v) < away(lips)) lips = v;
  const texels = youngTexture().image.data as Float32Array;
  const upAt = (girl: number, k: number): number => texels[(lips * YOUNG_TEXELS + 2 * (girl * YOUNG_AGES.length + k)) * 4 + 1]!;
  return Float32Array.from({ length: 2 * ADULT_AGE }, (_, i) => {
    const [girl, age] = [Math.floor(i / ADULT_AGE), i % ADULT_AGE];
    const k = age > YOUNG_AGES[1] ? 1 : 0;
    const grown = Math.min(1, Math.max(0, (age - YOUNG_AGES[k]!) / (YOUNG_AGES[k + 1]! - YOUNG_AGES[k]!)));
    const y = rest[lips * 3 + 1]! + upAt(girl, k) + grown * (upAt(girl, k + 1) - upAt(girl, k));
    return rest[lips * 3 + 1]! - (HEAD_KEPT.crown[1] + (y - HEAD_KEPT.crown[1]) * headKept(age));
  });
});
/** `LIPS_LOW` of a girl or a boy of `age` (whole years, under age). */
export const lipsLow = (girl: boolean, age: number): number => LIPS_LOW()[(girl ? ADULT_AGE : 0) + Math.max(0, Math.floor(age))]!;

/** `dollYoung`: moves rest point `p` and normal `n` of the man's mesh to the body of a boy or a girl of `age`; how large the head is to the man's. */
export const YOUNG_GLSL = /* glsl */ `
uniform highp sampler2D youngs;
vec4 youngTexel(int lane) { int at = int(abs(bones.w) - 0.5) * ${YOUNG_TEXELS} + lane; return texelFetch(youngs, ivec2(at & ${YOUNG_WIDTH - 1}, at >> ${YOUNG_WIDTH_BITS}), 0); }
float dollYoung(inout vec3 p, inout vec3 n, bool girl, float age, float headShare) {
  bool older = age > ${YOUNG_AGES[1]}.0;
  int lane = (girl ? ${YOUNG_TEXELS / 2} : 0) + (older ? 2 : 0);
  float grown = older ? min((age - ${YOUNG_AGES[1]}.0) / ${YOUNG_AGES[2] - YOUNG_AGES[1]}.0, 1.0) : max((age - ${YOUNG_AGES[0]}.0) / ${YOUNG_AGES[1] - YOUNG_AGES[0]}.0, 0.0);
  vec4 moved = mix(youngTexel(lane), youngTexel(lane + 2), grown);
  p += moved.xyz;
  float kept = mix(1.0, ${glsl(HEAD_KEPT.tall)} / (${glsl(HEAD_KEPT.tall)} + ${glsl(HEAD_KEPT.yearly)} * max(0.0, age - ${HEAD_KEPT.from}.0)), headShare);
  vec3 crown = vec3(${HEAD_KEPT.crown.map(glsl).join(", ")});
  p = crown + (p - crown) * kept;
  n = normalize(mix(youngTexel(lane + 1), youngTexel(lane + 3), grown).xyz);
  return moved.w * kept;
}`;
