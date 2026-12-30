import * as THREE from "three";
import { hypot2, hypot3 } from "../kernel/physics-core.js";
import { clamp } from "../kernel/scalar.ts";
import { SURFACE } from "../world/constants.ts";
import { SURFACE_IDS, SURFACES } from "../world/catalog.ts";
import { MATERIAL_ATTRIBUTE } from "../vehicle/material-class.ts";
import { MAT, type MaterialId } from "../kernel/material-ids.ts";
import { blankSegment, segmentAt, type TrackPath } from "../world/track.ts";
import { NodePatch, patchMaterial } from "../vehicle/material-seam.ts";

/** The WebGPU halves of the terrain mottle and the natural strips' macro tint (`present/ground-nodes.ts`). */
export const MOTTLE_NODE_PATCH = new NodePatch("terrain-mottle");
export const MACRO_NODE_PATCH = new NodePatch("terrain-macro");

/** Track art building blocks: sizes, colours, the `Mesher` vertex list, path sampling and the `RoadIndex` every piece shares. */

/** Terrain: 8 m blocks, split into 2 m cells near roads and wherever the ground is not flat. */
export const BLOCK = 8;
/** A block stays one quad when no cell height is further than this (m) from its corners' bilinear. */
export const FLAT_TOL = 0.06;
export const SKIRT_RADIUS = 900;
/** Lifts over the ground (m); `ground-stack.ts` orders overlapping layers by draw order, not by these. */
export const ROAD_LIFT = 0.015;
export const MARK_LIFT = 0.045;
export const KERB_LIFT = 0.06;
/** Kerbs go on the inside of turns tighter than this radius (m). */
const KERB_RADIUS = 60;
export const KERB_CURV = 1 / KERB_RADIUS;
/** A kerb takes the strongest curvature within this many samples (≈ m), so spline ripple never gaps it. */
export const KERB_FILL = 6;
/** Shadow depth materials for the instanced props (`forDraw`): three's own one draws the plain casters. */
export const DEPTH_INSTANCED = new THREE.MeshDepthMaterial();
export const DEPTH_INSTANCED_COLOR = new THREE.MeshDepthMaterial();
export type DrawKind = "plain" | "instanced" | "instancedColour";
/**
 * Props and structures draw per square cell this wide (m), each culled by its own bounds in the view and the sun's shadow box. 512 against
 * 256 on the Mall at 4x CPU: a fifth fewer draw calls, 0.5 ms less render CPU, 5 % more triangles, the same GPU ms.
 */
const DRAW_CELL = 512;
/** A draw cell's key packs its x index over this many z indices (a course spans far fewer). */
const CELL_KEY_SPAN = 65536;

/** The draw cell of `side` m holding (x, z), as one number. */
export function drawCell(x: number, z: number, side = DRAW_CELL): number {
  return Math.floor(x / side + 0.5) * CELL_KEY_SPAN + Math.floor(z / side + 0.5);
}
export const KERB_WIDTH = 1.1;
/** Start / finish chequer depth (m), centred on s = 0; lines stop short of it. */
export const CHEQUER = 2;
export const GANTRY_BEAM = 6.6;
export const DECK_THICK = 1.0;
/** Deck slab reach beyond the wall line (m): the wall's 0.6 m foot plus a lip. */
export const DECK_LIP = 0.75;
export const PILLAR_EVERY = 12;
export const PILLAR_R = 0.5;
/** Tunnel: inner face this far (m) outside the wall line, side height and shell thickness (m). */
export const TUNNEL_GAP = 0.8;
export const TUNNEL_SIDE = 4.4;
export const TUNNEL_SHELL = 0.7;
export const TUNNEL_LIGHT_EVERY = 10;
export const ARCH_STEPS = 6;

export const WHITE = 0xe8e6e0;
export const RED = 0xc8261c;
export const BLACK = 0x15161a;
export const CONCRETE = 0xc4bfb3;
export const CONCRETE_DARK = 0x9e998e;
export const DECK_COL = 0xb7b1a4;
export const TUNNEL_IN = 0x34353a;
export const TUNNEL_TILE = 0x6c6d70;
export const TUNNEL_LIGHT = 0xfff0c8;

/** Start-light colours (linear RGB): red, yellow, green; lit × LIGHT_ON (HDR, so bloom catches it), unlit × LIGHT_OFF. */
export const LIGHT_RGB: readonly (readonly [number, number, number])[] = [
  [1, 0.06, 0.03],
  [1, 0.72, 0.04],
  [0.12, 1, 0.25],
];
export const LIGHT_ON = 3;
export const LIGHT_OFF = 0.03;

export const PAVED = [SURFACE_IDS.indexOf("asphalt"), SURFACE_IDS.indexOf("concrete")];

/** Growing vertex list (position, normal, linear colour, uv) with triangle indices. */
export class Mesher {
  readonly pos: number[] = [];
  readonly nrm: number[] = [];
  readonly col: number[] = [];
  readonly uv: number[] = [];
  readonly idx: number[] = [];
  /** Per vertex material id (`MATERIAL_ATTRIBUTE`), kept only by a classed mesher: a mesh of mixed materials under one shared `Material`. */
  readonly cls: number[] | null;
  /** The id a vertex takes when `v` is not given one (0 on a mesher whose every vertex names its own). */
  private readonly fill: MaterialId;
  private readonly c = new THREE.Color();
  /** The colour `c` holds, so a run of vertices in one colour converts it once. */
  private hex = -1;

  /** `classed`: the default vertex id (0 = none, every vertex names its own); `false` keeps no per-vertex id. */
  constructor(classed: MaterialId | false = false) {
    this.cls = classed === false ? null : [];
    this.fill = classed === false ? MAT.GENERIC : classed;
  }

  v(x: number, y: number, z: number, hex: number, u = 0, w = 0, shade = 1, materialClass: MaterialId = this.fill): number {
    if (hex !== this.hex) {
      this.c.setHex(hex);
      this.hex = hex;
    }
    this.pos.push(x, y, z);
    this.nrm.push(0, 1, 0);
    this.col.push(this.c.r * shade, this.c.g * shade, this.c.b * shade);
    this.uv.push(u, w);
    this.cls?.push(materialClass);
    return this.pos.length / 3 - 1;
  }

  normal(i: number, x: number, y: number, z: number): void {
    const l = hypot3(x, y, z) || 1;
    this.nrm[i * 3] = x / l;
    this.nrm[i * 3 + 1] = y / l;
    this.nrm[i * 3 + 2] = z / l;
  }

  /** Quad a→b at one section, c→d at the next; front faces up when b is left of a and c is ahead of a. */
  quad(a: number, b: number, c: number, d: number): void {
    this.idx.push(a, c, b, b, c, d);
  }

  get empty(): boolean {
    return this.idx.length === 0;
  }

  /** `smooth`: recompute normals from the triangles (shared vertices blend); otherwise keep the set ones. */
  geometry(smooth: boolean): THREE.BufferGeometry {
    const g = this.part(0, this.pos.length / 3, 0, this.idx.length);
    if (smooth) g.computeVertexNormals();
    return g;
  }

  /** The triangles as one geometry per draw cell their middle falls in (`drawCell`; normals as set), each with its bounds. */
  cellGeometries(): THREE.BufferGeometry[] {
    const p = this.pos;
    const idx = this.idx;
    const byCell = new Map<number, number[]>();
    for (let t = 0; t < idx.length; t += 3) {
      const a = idx[t]! * 3;
      const b = idx[t + 1]! * 3;
      const c = idx[t + 2]! * 3;
      const key = drawCell((p[a]! + p[b]! + p[c]!) / 3, (p[a + 2]! + p[b + 2]! + p[c + 2]!) / 3);
      let tris = byCell.get(key);
      if (!tris) byCell.set(key, (tris = []));
      tris.push(t);
    }
    const owner = new Int32Array(p.length / 3).fill(-1);
    const at = new Int32Array(p.length / 3);
    const out: THREE.BufferGeometry[] = [];
    for (const tris of byCell.values()) {
      const m = new Mesher(this.cls ? this.fill : false);
      for (const t of tris) {
        for (let k = t; k < t + 3; k++) {
          const v = idx[k]!;
          if (owner[v] !== out.length) {
            owner[v] = out.length;
            at[v] = m.pos.length / 3;
            m.pos.push(p[v * 3]!, p[v * 3 + 1]!, p[v * 3 + 2]!);
            m.nrm.push(this.nrm[v * 3]!, this.nrm[v * 3 + 1]!, this.nrm[v * 3 + 2]!);
            m.col.push(this.col[v * 3]!, this.col[v * 3 + 1]!, this.col[v * 3 + 2]!);
            m.uv.push(this.uv[v * 2]!, this.uv[v * 2 + 1]!);
            if (this.cls) m.cls!.push(this.cls[v]!);
          }
          m.idx.push(at[v]!);
        }
      }
      out.push(m.geometry(false));
    }
    return out;
  }

  /**
   * Vertices [v0, v1) and the triangle indices [i0, i1), which use only those vertices, as a geometry of their own
   * (normals as set), its bounds already read (three culls by them; a `BatchedMesh` takes them as given).
   */
  part(v0: number, v1: number, i0: number, i1: number): THREE.BufferGeometry {
    const g = new THREE.BufferGeometry();
    g.setAttribute("position", new THREE.Float32BufferAttribute(this.pos.slice(v0 * 3, v1 * 3), 3));
    g.setAttribute("normal", new THREE.Float32BufferAttribute(this.nrm.slice(v0 * 3, v1 * 3), 3));
    g.setAttribute("color", new THREE.Float32BufferAttribute(this.col.slice(v0 * 3, v1 * 3), 3));
    g.setAttribute("uv", new THREE.Float32BufferAttribute(this.uv.slice(v0 * 2, v1 * 2), 2));
    if (this.cls) g.setAttribute(MATERIAL_ATTRIBUTE, new THREE.Float32BufferAttribute(this.cls.slice(v0, v1), 1));
    g.setIndex(this.idx.slice(i0, i1).map((i) => i - v0));
    g.computeBoundingSphere();
    return g;
  }
}

/** The colour surface `index` is drawn in on a course whose asphalt is `asphalt`. */
export function surfaceHex(index: number, asphalt: number): number {
  const id = SURFACE_IDS[index]!;
  return id === SURFACE.asphalt ? asphalt : SURFACES[id].color;
}

/** Texture family of a surface: asphalt, concrete, or natural ground. */
export function texClass(index: number): "asphalt" | "concrete" | "detail" {
  const id = SURFACE_IDS[index]!;
  return id === "asphalt" ? "asphalt" : id === "concrete" ? "concrete" : "detail";
}

/** The id of a terrain cell of `surface` on a course whose terrain is `terrain`: the terrain is one material whose painted cells (a lawn on a paved plaza's terrain) keep their own look. */
export function cellMaterial(surface: number, terrain: number): MaterialId {
  const row = SURFACES[SURFACE_IDS[surface]!];
  return surface === terrain ? row.terrain : row.patch;
}

/** Deterministic 0..1 per (i, salt). */
export function hash01(i: number, salt: number): number {
  let x = Math.imul(i ^ Math.imul(salt + 1, 0x9e3779b9), 0x85ebca6b);
  x ^= x >>> 13;
  x = Math.imul(x, 0xc2b2ae35);
  x ^= x >>> 16;
  return (x >>> 0) / 4294967296;
}

const MOTTLE_SALT = 3;
/** The lattice hashes' salts: the GLSL mottle's and macro tint's, and the node graphs read the same. */
export const MOTTLE_HASH_SALT = Math.imul(MOTTLE_SALT + 1, 0x9e3779b9) >>> 0;
export const MACRO_HASH_SALT = Math.imul(MOTTLE_SALT + 2, 0x9e3779b9) >>> 0;
/** The terrain mottle's darkest colour factor and its span: a patch of terrain is drawn at `MOTTLE_LO` to `MOTTLE_LO + MOTTLE_SPAN` of its surface colour. */
export const MOTTLE_LO = 0.9;
export const MOTTLE_SPAN = 0.2;
/**
 * A road strip of the same surface as the terrain round it (dirt on dirt) is the same colour and texture as the ground, so 720 m of Razor Shelf's
 * dirt cut read as open desert: it is drawn a half span under the darkest mottle. Natural strips take the ground's wide-scale tint too (`applyMacro`), so
 * the strip keeps that margin against the ground beside it in every tint cell.
 */
export const ROAD_ON_TERRAIN_SHADE = MOTTLE_LO - MOTTLE_SPAN / 2;

/** `hash01`'s integer hash on the block lattice, and the colour factor (`MOTTLE_LO` to `MOTTLE_LO + MOTTLE_SPAN`) it makes: noise on `BLOCK`-metre lattice points, bilinear between. */
const MOTTLE_GLSL = /* glsl */ `
float mottleHash(int a, int b) {
  uint x = uint(a * 7919 + b) ^ ${MOTTLE_HASH_SALT}u;
  x *= 0x85ebca6bu;
  x ^= x >> 13u;
  x *= 0xc2b2ae35u;
  x ^= x >> 16u;
  return float(x) / 4294967296.0;
}
float mottle(vec2 xz) {
  vec2 g = xz / ${BLOCK.toFixed(4)};
  vec2 c = floor(g);
  vec2 f = g - c;
  int i = int(c.x);
  int j = int(c.y);
  float a = mix(mottleHash(i, j), mottleHash(i + 1, j), f.x);
  float b = mix(mottleHash(i, j + 1), mottleHash(i + 1, j + 1), f.x);
  return ${MOTTLE_LO.toFixed(4)} + ${MOTTLE_SPAN.toFixed(4)} * mix(a, b, f.y);
}`;

/** Wide-scale ground tint: two octaves of smooth value noise over world xz, so a plain is cells of lighter and darker, warmer and cooler ground instead of one 12 m tile repeating. */
export const MACRO_CELL = 160;
export const MACRO_CELL_FINE = 70;
/** Brightness swing about 1 (±22 % at the extremes), and the warm/cool shift of red and blue (±9 % / ∓11 %). */
export const MACRO_BRIGHT = 0.22;
export const MACRO_HUE = 0.09;
/** The green channel moves a fifth as far as red does, blue a fifth farther, the other way. */
export const MACRO_GREEN_HUE = MACRO_HUE * 0.2;
export const MACRO_BLUE_HUE = MACRO_HUE * 1.2;
/** A pit floor at `PIT_DEPTH` m under the base ground (y 0) is drawn `PIT_DARK` darker, easing in with depth so a trench reads from above. */
export const PIT_DARK = 0.35;
export const PIT_DEPTH = 12;

/** One hash makes both fields (x: brightness, y: warmth), 16 bits each. */
const MACRO_GLSL = /* glsl */ `
vec2 macroHash(int a, int b) {
  uint x = uint(a * 7919 + b) ^ ${MACRO_HASH_SALT}u;
  x *= 0x85ebca6bu;
  x ^= x >> 13u;
  x *= 0xc2b2ae35u;
  x ^= x >> 16u;
  return vec2(float(x >> 16u), float(x & 65535u)) / 65536.0;
}
vec2 macroOctave(vec2 xz, float cell, int salt) {
  vec2 g = xz / cell;
  vec2 c = floor(g);
  vec2 f = g - c;
  f = f * f * (3.0 - 2.0 * f);
  int i = int(c.x) + salt;
  int j = int(c.y);
  vec2 a = mix(macroHash(i, j), macroHash(i + 1, j), f.x);
  vec2 b = mix(macroHash(i, j + 1), macroHash(i + 1, j + 1), f.x);
  return mix(a, b, f.y);
}
vec3 macroTint(vec2 xz) {
  vec2 n = 0.65 * macroOctave(xz, ${MACRO_CELL.toFixed(1)}, 0) + 0.35 * macroOctave(xz, ${MACRO_CELL_FINE.toFixed(1)}, 4099);
  vec2 s = smoothstep(0.25, 0.75, n) * 2.0 - 1.0;
  return (1.0 + ${MACRO_BRIGHT.toFixed(4)} * s.x) * vec3(1.0 + ${MACRO_HUE.toFixed(4)} * s.y, 1.0 + ${MACRO_GREEN_HUE.toFixed(4)} * s.y, 1.0 - ${MACRO_BLUE_HUE.toFixed(4)} * s.y);
}
float pitShade(float y) {
  return 1.0 - ${PIT_DARK.toFixed(4)} * smoothstep(0.0, ${PIT_DEPTH.toFixed(1)}, -y);
}`;

export const PAVED_MATERIALS = SURFACE_IDS.filter((id) => SURFACES[id].paved).map((id) => SURFACES[id].ribbon);

/**
 * Low-frequency colour mottling of a terrain material, drawn per pixel from the mesh's own xz (a lattice vertex per 8 m was
 * what held a flat stretch of ground to a quad per block): its mesh carries none. Natural ground also takes the wide-scale
 * `macroTint`; every terrain darkens in a pit.
 */
export function applyMottle(material: THREE.MeshStandardMaterial): void {
  const natural = !PAVED_MATERIALS.includes(material.userData.materialClass as MaterialId);
  const tint = natural ? "macroTint(vMottlePos.xz)" : "vec3(1.0)";
  patchMaterial(material, {
    glsl: (shader) => {
      shader.vertexShader = shader.vertexShader
        .replace("#include <common>", "#include <common>\nvarying vec3 vMottlePos;")
        .replace("#include <begin_vertex>", "#include <begin_vertex>\nvMottlePos = transformed;");
      shader.fragmentShader = shader.fragmentShader
        .replace("#include <common>", `#include <common>\nvarying vec3 vMottlePos;${MOTTLE_GLSL}${MACRO_GLSL}`)
        .replace("#include <color_fragment>", `#include <color_fragment>\ndiffuseColor.rgb *= mottle(vMottlePos.xz) * pitShade(vMottlePos.y) * ${tint};`);
    },
    key: (previous) => `${previous()}|mottle${natural ? "-macro" : ""}`,
    node: MOTTLE_NODE_PATCH,
  });
  material.needsUpdate = true;
}

/** A natural-surface road or run-off strip takes the ground's wide-scale `macroTint` (no mottle, no pit shade), so it darkens and warms with the terrain beside it; paved strips keep one colour. */
export function applyMacro(material: THREE.MeshStandardMaterial): void {
  if (PAVED_MATERIALS.includes(material.userData.materialClass as MaterialId)) return;
  patchMaterial(material, {
    glsl: (shader) => {
      shader.vertexShader = shader.vertexShader
        .replace("#include <common>", "#include <common>\nvarying vec3 vMacroPos;")
        .replace("#include <begin_vertex>", "#include <begin_vertex>\nvMacroPos = transformed;");
      shader.fragmentShader = shader.fragmentShader
        .replace("#include <common>", `#include <common>\nvarying vec3 vMacroPos;${MACRO_GLSL}`)
        .replace("#include <color_fragment>", "#include <color_fragment>\ndiffuseColor.rgb *= macroTint(vMacroPos.xz);");
    },
    key: (previous) => `${previous()}|macro`,
    node: MACRO_NODE_PATCH,
  });
  material.needsUpdate = true;
}

/** Sample index at arc length s (wrapped on a loop, clamped on an open path). */
export function sampleAt(p: TrackPath, s: number): number {
  const segs = p.closed ? p.count : p.count - 1;
  const k = Math.floor((s / p.length) * segs);
  return p.closed ? ((k % p.count) + p.count) % p.count : clamp(k, 0, p.count - 1);
}

const IDX_CELL = 8;

/** Path segments by 8 m cell: which road covers a point, and whether a point lies on another road. */
export class RoadIndex {
  private readonly cells = new Map<number, number[]>();
  private readonly seg = blankSegment();
  private readonly paths: readonly TrackPath[];

  constructor(paths: readonly TrackPath[]) {
    this.paths = paths;
    for (const [pi, p] of paths.entries()) {
      const segs = p.closed ? p.count : p.count - 1;
      for (let k = 0; k < segs; k++) {
        const b = (k + 1) % p.count;
        const r = p.half[k]! + Math.max(p.runL[k]!, p.runR[k]!) + 3;
        const i0 = Math.floor((Math.min(p.x[k]!, p.x[b]!) - r) / IDX_CELL);
        const i1 = Math.floor((Math.max(p.x[k]!, p.x[b]!) + r) / IDX_CELL);
        const j0 = Math.floor((Math.min(p.z[k]!, p.z[b]!) - r) / IDX_CELL);
        const j1 = Math.floor((Math.max(p.z[k]!, p.z[b]!) + r) / IDX_CELL);
        for (let j = j0; j <= j1; j++) {
          for (let i = i0; i <= i1; i++) {
            const key = (i + 4096) * 8192 + (j + 4096);
            const list = this.cells.get(key);
            if (list) list.push(pi * 65536 + k);
            else this.cells.set(key, [pi * 65536 + k]);
          }
        }
      }
    }
  }

  private list(x: number, z: number): number[] | undefined {
    return this.cells.get((Math.floor(x / IDX_CELL) + 4096) * 8192 + (Math.floor(z / IDX_CELL) + 4096));
  }

  /**
   * Index of a path whose ribbon (bridge spans excluded) covers (x, z) at least `inset` m inside its
   * edge (negative: within that pad outside it), −1 when none. Open ends are cut square like the ribbon.
   */
  coveredBy(x: number, z: number, inset: number): number {
    const list = this.list(x, z);
    if (!list) return -1;
    for (const e of list) {
      const pi = e >>> 16;
      const k = e & 0xffff;
      const p = this.paths[pi]!;
      if (p.deck[k]) continue;
      const { ex, ez, len2, f } = segmentAt(p, k, x, z, this.seg);
      if (f < (!p.closed && k === 0 ? 0 : -0.1) || f > (!p.closed && k === p.count - 2 ? 1 : 1.1)) continue;
      const lat = ((x - p.x[k]!) * ez - (z - p.z[k]!) * ex) / Math.sqrt(len2);
      if (Math.abs(lat) <= p.half[k]! + (lat > 0 ? p.runL[k]! : p.runR[k]!) - inset) return pi;
    }
    return -1;
  }

  /** True when (x, z) at height y lies on the road or runoff (+ `pad`) of a path other than `self`, on that path's level. */
  onOther(self: number, x: number, z: number, y: number, pad: number): boolean {
    const list = this.list(x, z);
    if (!list) return false;
    for (const e of list) {
      const pi = e >>> 16;
      if (pi === self) continue;
      const k = e & 0xffff;
      const p = this.paths[pi]!;
      const { b, ex, ez, len2, f: along } = segmentAt(p, k, x, z, this.seg);
      const f = clamp(along, 0, 1);
      if (Math.abs(p.y[k]! + (p.y[b]! - p.y[k]!) * f - y) > 2.5) continue;
      const dx = x - p.x[k]! - ex * f;
      const dz = z - p.z[k]! - ez * f;
      const lat = (dx * ez - dz * ex) / Math.sqrt(len2);
      if (hypot2(dx, dz) <= p.half[k]! + (lat > 0 ? p.runL[k]! : p.runR[k]!) + pad) return true;
    }
    return false;
  }
}
