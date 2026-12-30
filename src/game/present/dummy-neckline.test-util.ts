import * as THREE from "three";
import { must } from "../kernel/must.test-util.ts";
import { BODY_VERTICES } from "./dummy-bodies.ts";
import { type Figure, posedOf } from "./dummy-posed.test-util.ts";
import { CUTS_AT, KINDS_ATTRIBUTE, NORMAL_WOMAN_ATTRIBUTE, ROLE, ROW_TEXELS, SHAPE_WOMAN_ATTRIBUTE } from "./dummy-rig.ts";
import type { DummyMesh } from "./ragdoll-mesh.ts";

/** The neckline and its rib as the game draws them: the fragment stage's own functions, run over the body's surface round the neck. */

/** The neck's upright axis at rest is x 0, this z (m): inside every section of the neck and of the shoulders beside it. */
const AXIS_Z = -0.04;
/** A crew neck's surface is read within `reach` m of the axis and above `lowest` m (the man's rest), a point every `WALK_STEP` m. */
const CREW_REGION = { reach: 0.2, lowest: 1.3 };
const WALK_STEP = 0.001;
/** Halvings of a `WALK_STEP` that find an edge to a nanometre. */
const EDGE_HALVINGS = 20;

type Texel = { x: number; y: number; z: number; w: number };
/** The fragment stage's neckline height over a rest point, and its distance down the cloth from the neckline, for a slot's scoop texel; and how deep the rib's groove is drawn `off` m from its middle where a pixel spans `spread` m. */
type NeckShader = { point: (scoop: Texel, p: THREE.Vector3, hers: THREE.Vector3) => THREE.Vector3; neckline: (scoop: Texel, p: THREE.Vector3) => number; hem: (scoop: Texel, p: THREE.Vector3, n: THREE.Vector3) => number; groove: (off: number, spread: number) => number; pixel: (scoop: Texel, p: THREE.Vector3, n: THREE.Vector3, span: number) => NeckPixel };
/** A pixel of the torso round the neck: the share of cloth's colour in it (the rest is skin's), and how deep the hem's groove is drawn (0 to 1). */
type NeckPixel = { cloth: number; groove: number };
/** A point of the body's surface: at rest, where its neckline is read, the normal there, and where it is drawn. */
type Sample = { rest: THREE.Vector3; neck: THREE.Vector3; normal: THREE.Vector3; at: THREE.Vector3 };
/** The surface at one bearing round the neck (degrees, 0 at his +x, 90 in front): each triangle's section there, a run of samples. */
type Column = { bearing: number; sections: Sample[][] };
/** The neckline at one bearing: its drawn point (m), how many times the surface turns between skin and cloth there, how far (m) its rib's groove lies from it (Infinity: none there), and how many grooves there are. */
type RingPoint = { bearing: number; at: THREE.Vector3; turns: number; rib: number; grooves: number };

/** The lit program's fragment stage, as compiled over three's standard shader. */
export function litFragment(mesh: DummyMesh): string {
  const { vertexShader, fragmentShader } = THREE.ShaderLib.standard;
  const shader = { uniforms: {}, vertexShader, fragmentShader } as THREE.WebGLProgramParametersWithUniforms;
  mesh.material.onBeforeCompile(shader, {} as THREE.WebGLRenderer);
  return shader.fragmentShader;
}

/** The fragment's neck functions, and its statements that colour a pixel at the neckline and sink its groove. */
const NECK_FUNCTION = /^(?:float|int|vec3) (dollNeckPower|dollScoopHeight|dollScoopSlope|dollNeckPoint|dollNeckline|dollScoopHem|dollHem|dollOverEdge|dollGrooveAt)\(([^)]*)\) \{\n([\s\S]*?)\n\}/gm;
const NECK_STATEMENT = /^(?:float doll(?:Down|HemOff|HemSpan|Over|Ribbed|Groove) = .*|if \(dollOver > 0\.0\) dollCutColour .*)$/gm;

/** Scalar GLSL as JavaScript: its maths reads as it stands once the types are dropped. */
const asScript = (glsl: string): string => glsl.replace(/\b(?:float|int) (?=\w+ =)/g, "let ").replace(/\bint\(/g, "Math.trunc(").replace(/\bfloat\(/g, "Number(");

/** `fragment`'s own neckline, hem and groove functions, and its statements for one pixel (cloth's colour 1, skin's 0). */
export function neckShaderOf(fragment: string): NeckShader {
  const functions = Array.from(fragment.matchAll(NECK_FUNCTION), ([, name, given, body]) => `const ${name} = (${given!.replace(/\b(?:vec[34]|float) /g, "")}) => { ${asScript(body!)} };`);
  const statements = Array.from(fragment.matchAll(NECK_STATEMENT), ([statement]) => asScript(statement));
  const source = `const { abs, max, min, pow, sqrt } = Math;
    const clamp = (value, least, most) => min(max(value, least), most);
    const step = (from, value) => Number(value >= from);
    const mix = (from, to, share) => from + share * (to - from);
    const smoothstep = (from, to, value) => { const t = clamp((value - from) / (to - from), 0, 1); return t * t * (3 - 2 * t); };
    ${functions.join("\n")}
    const pixel = (dollScoop, dollNeckP, dollNeckN, span) => {
      const [vDollSlot, vDollRegion, dollOnBody, dollKit] = [0, { x: 1 }, 1, Math.trunc(dollScoop.w + 0.5)];
      const fwidth = () => span;
      const dollPicked = (slot, pick) => pick;
      const dollPick = Number(dollNeckP.y <= dollNeckline(dollScoop, dollNeckP));
      let dollCutColour = dollPick;
      ${statements.join("\n")}
      return { cloth: dollCutColour, groove: dollGroove };
    };
    return { point: dollNeckPoint, neckline: dollNeckline, hem: dollHem, groove: dollGrooveAt, pixel };`;
  return new Function(source)() as NeckShader;
}

/** Slot `slot`'s scoop texel. */
export function scoopOf({ mesh, slot }: Figure): Texel {
  const [x, y, z, w] = mesh["rows"].subarray((slot * ROW_TEXELS + CUTS_AT + 1) * 4, (slot * ROW_TEXELS + CUTS_AT + 2) * 4);
  return { x: x!, y: y!, z: z!, w: w! };
}

/** Vertices `corners` of `points` (xyz each) blended by `weights`. */
function blended(points: ArrayLike<number>, corners: readonly number[], weights: readonly number[]): THREE.Vector3 {
  const sum = new THREE.Vector3();
  for (const [k, vertex] of corners.entries()) {
    sum.x += weights[k]! * points[vertex * 3]!;
    sum.y += weights[k]! * points[vertex * 3 + 1]!;
    sum.z += weights[k]! * points[vertex * 3 + 2]!;
  }
  return sum;
}

/** The section of triangle `corners` by the upright half plane out from the neck's axis along (cos, sin): its two ends as weights on the corners, or null. */
function sectionEnds(rest: ArrayLike<number>, corners: readonly number[], cos: number, sin: number): readonly [number[], number[]] | null {
  const across = corners.map((v) => (rest[v * 3 + 2]! - AXIS_Z) * cos - rest[v * 3]! * sin);
  const ends: number[][] = [];
  for (let k = 0; k < 3; k++) {
    const next = (k + 1) % 3;
    if (across[k]! < 0 === across[next]! < 0) continue;
    const share = across[k]! / (across[k]! - across[next]!);
    ends.push([0, 1, 2].map((corner) => (corner === k ? 1 - share : corner === next ? share : 0)));
  }
  const [from, to] = ends;
  if (from === undefined || to === undefined) return null;
  const { x, z } = blended(rest, corners, from);
  return x * cos + (z - AXIS_Z) * sin < 0 ? null : [from, to];
}

/** The body's surface round the neck of `figure` as posed, in `region`, a column every `step` degrees. */
export function neckColumns(figure: Figure, step: number, { reach, lowest } = CREW_REGION): Column[] {
  const { geometry } = figure.mesh;
  const { position, index } = posedOf(figure);
  const [rest, normals, kinds] = [geometry.getAttribute("position").array, geometry.getAttribute("normal").array, geometry.getAttribute(KINDS_ATTRIBUTE)];
  const [hers, shader, scoop] = [geometry.getAttribute(SHAPE_WOMAN_ATTRIBUTE), neckShaderOf(litFragment(figure.mesh)), scoopOf(figure)];
  const [necks, facings] = [Float32Array.from(rest), Float32Array.from(normals)];
  for (let v = 0; v < BODY_VERTICES; v++) {
    const [his, her] = [new THREE.Vector3().fromArray(rest, v * 3), new THREE.Vector3().fromBufferAttribute(hers, v)];
    if (shader.point(scoop, his, her) !== her) continue;
    her.toArray(necks, v * 3);
    her.fromBufferAttribute(geometry.getAttribute(NORMAL_WOMAN_ATTRIBUTE), v).toArray(facings, v * 3);
  }
  const takesCut = (v: number) => v < BODY_VERTICES && rest[v * 3 + 1]! > lowest && Math.hypot(rest[v * 3]!, rest[v * 3 + 2]! - AXIS_Z) < reach && (kinds.getX(v) === ROLE.SHIRT || kinds.getX(v) === ROLE.SKIN);
  const triangles: number[][] = [];
  for (let t = 0; t < index.length; t += 3) {
    const corners = [index[t]!, index[t + 1]!, index[t + 2]!];
    if (corners.every(takesCut)) triangles.push(corners);
  }
  return Array.from({ length: 360 / step }, (_, k) => {
    const bearing = k * step;
    const [cos, sin] = [Math.cos((bearing * Math.PI) / 180), Math.sin((bearing * Math.PI) / 180)];
    const sections: Sample[][] = [];
    for (const corners of triangles) {
      const ends = sectionEnds(rest, corners, cos, sin);
      if (ends === null) continue;
      const [from, to] = ends;
      const steps = Math.max(1, Math.ceil(blended(rest, corners, from).distanceTo(blended(rest, corners, to)) / WALK_STEP));
      sections.push(
        Array.from({ length: steps + 1 }, (_step, along) => {
          const weights = from.map((weight, corner) => weight + (along / steps) * (to[corner]! - weight));
          return { rest: blended(rest, corners, weights), neck: blended(necks, corners, weights), normal: blended(facings, corners, weights).normalize(), at: blended(position, corners, weights) };
        }),
      );
    }
    return { bearing, sections };
  });
}

/** Where `value` changes sign along the surface `sections`, as drawn. */
function crossings(sections: readonly Sample[][], value: (sample: Sample) => number): THREE.Vector3[] {
  const found: THREE.Vector3[] = [];
  for (const section of sections) {
    let before = value(section[0]!);
    for (let k = 1; k < section.length; k++) {
      const after = value(section[k]!);
      if (before < 0 !== after < 0) found.push(section[k - 1]!.at.clone().lerp(section[k]!.at, before / (before - after)));
      before = after;
    }
  }
  return found;
}

/** The ring the neckline draws on `columns`, and its rib's groove, by the shader's functions for the scoop texel `scoop`. */
export function neckRing(columns: readonly Column[], shader: NeckShader, scoop: Texel): RingPoint[] {
  return columns.map(({ bearing, sections }) => {
    const edges = crossings(sections, ({ neck }) => shader.neckline(scoop, neck) - neck.y);
    const at = edges[0];
    must(at, `a neckline at bearing ${bearing}`);
    const grooves = crossings(sections, ({ neck, normal }) => shader.hem(scoop, neck, normal) - scoop.z);
    return { bearing, at, turns: edges.length, rib: Math.min(...grooves.map((groove) => groove.distanceTo(at))), grooves: grooves.length };
  });
}

/** The points of `columns` as far down the cloth from the neckline as `down` m (0: on it), each halved down to from the two samples it runs between: across the shoulder's top the neckline's height jumps, so no straight line finds it. */
export function edgeSamples(columns: readonly Column[], shader: NeckShader, scoop: Texel, down = 0): Sample[] {
  const isCloth = ({ neck, normal }: Sample) => (down === 0 ? neck.y <= shader.neckline(scoop, neck) : shader.hem(scoop, neck, normal) >= down);
  const halfway = (a: Sample, b: Sample): Sample => ({ rest: a.rest.clone().lerp(b.rest, 0.5), neck: a.neck.clone().lerp(b.neck, 0.5), normal: a.normal.clone().lerp(b.normal, 0.5).normalize(), at: a.at.clone().lerp(b.at, 0.5) });
  const found: Sample[] = [];
  for (const { sections } of columns) {
    for (const section of sections) {
      for (let k = 1; k < section.length; k++) {
        let [from, to] = [section[k - 1]!, section[k]!];
        if (isCloth(from) === isCloth(to)) continue;
        for (let halving = 0; halving < EDGE_HALVINGS; halving++) {
          const middle = halfway(from, to);
          if (isCloth(middle) === isCloth(from)) from = middle;
          else to = middle;
        }
        found.push(to);
      }
    }
  }
  return found;
}

/** The most (m) a line's `heights`, end to end, rise over the lowest of them on both sides: a peak within it, not its climbing ends. */
export function highestPeak(heights: readonly number[]): number {
  let peak = 0;
  for (const [k, height] of heights.entries()) peak = Math.max(peak, height - Math.max(Math.min(...heights.slice(0, k + 1)), Math.min(...heights.slice(k))));
  return peak;
}

/** The highest cloth (m, as drawn) the neckline leaves on `columns`. */
export function highestCloth(columns: readonly Column[], shader: NeckShader, scoop: Texel): number {
  let highest = -Infinity;
  for (const { sections } of columns) for (const section of sections) for (const { neck, at } of section) if (neck.y <= shader.neckline(scoop, neck)) highest = Math.max(highest, at.y);
  return highest;
}

/** How many times round `ring` its drawn height turns from rising to falling or back, a wobble under `ignored` m not counted: 2 for one dip. */
export function heightReversals(ring: readonly RingPoint[], ignored: number): number {
  const heights = ring.map(({ at }) => at.y);
  const start = heights.indexOf(Math.min(...heights));
  let [way, extreme, count] = [1, heights[start]!, 0];
  for (let k = 1; k <= heights.length; k++) {
    const height = heights[(start + k) % heights.length]!;
    if ((height - extreme) * way > 0) extreme = height;
    else if ((extreme - height) * way > ignored) {
      [way, extreme] = [-way, height];
      count++;
    }
  }
  return count + 1;
}

/** Eyes look at a collar from these degrees over level, a line of sight every `SIGHT_STEP` m up his neck. */
const SIGHT_TILTS = [-10, 0, 10, 25] as const;
const SIGHT_STEP = 0.0015;
const [SIGHT_FROM, SIGHT_TO] = [1.36, 1.54] as const;

/** The most bare skin (m, up his neck) an eye sees between a collar and the cloth under it, over every bearing `step` degrees round `figure` standing at rest, and where. */
export function bareUnderCollar(figure: Figure, step: number): { most: number; bearing: number } {
  const { geometry } = figure.mesh;
  const { position, drawn, index } = posedOf(figure);
  const [rest, kinds, hers] = [geometry.getAttribute("position").array, geometry.getAttribute(KINDS_ATTRIBUTE), geometry.getAttribute(SHAPE_WOMAN_ATTRIBUTE).array];
  const [shader, scoop] = [neckShaderOf(litFragment(figure.mesh)), scoopOf(figure)];
  const seen: number[][] = [];
  for (let t = 0; t < index.length; t += 3) {
    const corners = [index[t]!, index[t + 1]!, index[t + 2]!];
    const isWorn = corners[0]! >= BODY_VERTICES;
    if (corners.some((v) => drawn[v] === 0 || Math.abs(position[v * 3 + 1]! - (SIGHT_FROM + SIGHT_TO) / 2) > 0.16)) continue;
    if (!isWorn || kinds.getX(corners[0]!) === ROLE.COLLAR || kinds.getX(corners[0]!) === ROLE.SHIRT) seen.push(corners);
  }
  const [skinAt, worn] = [new THREE.Vector3(), new THREE.Vector3()];
  const triangles = seen.map((corners) => new THREE.Triangle(...(corners.map((v) => new THREE.Vector3().fromArray(position, v * 3)) as [THREE.Vector3, THREE.Vector3, THREE.Vector3])));
  const [ray, hit, shares] = [new THREE.Ray(), new THREE.Vector3(), new THREE.Vector3()];
  let [most, where] = [0, 0];
  for (let bearing = 0; bearing < 360; bearing += step) {
    const out = new THREE.Vector3(Math.cos((bearing * Math.PI) / 180), 0, Math.sin((bearing * Math.PI) / 180));
    const across = new THREE.Vector3(-out.z, 0, out.x);
    const near = triangles.flatMap((triangle, t) => {
      const sides = [triangle.a, triangle.b, triangle.c].map((corner) => corner.x * across.x + (corner.z - AXIS_Z) * across.z);
      return Math.min(...sides) <= 0 && Math.max(...sides) >= 0 ? [t] : [];
    });
    for (const tilt of SIGHT_TILTS) {
      ray.direction.copy(out).multiplyScalar(-Math.cos((tilt * Math.PI) / 180)).setY(-Math.sin((tilt * Math.PI) / 180));
      let [bare, isOverCloth] = [0, false];
      for (let y = SIGHT_FROM; y < SIGHT_TO; y += SIGHT_STEP) {
        ray.origin.set(0, y, AXIS_Z).addScaledVector(ray.direction, -0.5);
        ray.origin.addScaledVector(out, 0.08);
        let [first, by] = [Infinity, -1];
        for (const t of near) {
          const { a, b, c } = triangles[t]!;
          if (ray.intersectTriangle(a, b, c, false, hit) === null) continue;
          const far = hit.distanceTo(ray.origin);
          if (far < first) [first, by] = [far, t];
        }
        if (by < 0) continue;
        const corners = seen[by]!;
        const isCollar = corners[0]! >= BODY_VERTICES;
        if (!isCollar) {
          ray.at(first, hit);
          triangles[by]!.getBarycoord(hit, shares);
          const weights = shares.toArray();
          skinAt.copy(blended(rest, corners, weights));
          worn.copy(blended(hers, corners, weights));
          const point = shader.point(scoop, skinAt, worn);
          if (point.y <= shader.neckline(scoop, point)) [bare, isOverCloth] = [0, true];
          else if (isOverCloth) bare += SIGHT_STEP;
        } else {
          if (bare > most) [most, where] = [bare, bearing];
          [bare, isOverCloth] = [0, true];
        }
      }
    }
  }
  return { most, bearing: where };
}
