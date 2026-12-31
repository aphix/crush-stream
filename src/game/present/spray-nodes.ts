import * as THREE from "three";
import { abs, clamp, dFdx, dFdy, float, floor, fract, instanceIndex, int, ivec2, length, max, mix, mod, normalGeometry, positionGeometry, select, smoothstep, texture, textureSize, uniform, vec2, vec3, vec4 } from "three/tsl";
import type { Node, NodeMaterial, TextureNode } from "three/webgpu";
import { SPRAY_FINE_STEPS, SPRAY_PART_RANGE } from "../match/look-data.ts";
import { restNormal, restPoint } from "../vehicle/car-finish-nodes.ts";
import { asNode, carLookOf, type Rgb, type Scalar } from "../vehicle/car-look-stack.ts";
import { latticeHash } from "../vehicle/node-parts.ts";
import { SLOT_AT } from "./dummy-rig.ts";
import { SPRAY_DROPS, sprayStateOf, SPRAY_NODE_PATCH, type SprayState } from "./spray.ts";

/** The WebGPU graph of the spray (`spray.ts`): the face mapping of a rest point onto the bitmap, the depth test that hides paint under a cover, and the bitmap's paint over the colour. */

type Vec2 = Node<"vec2">;
type Vec4 = Node<"vec4">;

/** The faces' order in the layout: the car's left, right, roof, nose and tail (`SPRAY_FACE`). */
const FACE_SLOTS = 5;
const BYTE = 255;
const COVER_STEPS = 254;

/** A fragment's place on the bitmap (`sprayFace`): its st, its depth along its face's axis (0..1) and that axis' span (m); st.x < 0 off the box's painted faces, on the roof's underside, or with no rest normal. */
export function sprayFaceAt(point: Rgb, normal: Rgb, min: Rgb, span: Rgb, faces: readonly Vec4[]): Vec4 {
  const a = abs(normal);
  const t = clamp(point.sub(min).div(span), 0, 1);
  const sideDominant = a.x.greaterThanEqual(a.y).and(a.x.greaterThanEqual(a.z));
  const roofDominant = a.y.greaterThanEqual(a.z);
  const leftSide = normal.x.lessThan(0);
  const noseSide = normal.z.greaterThan(0);
  const face = select(sideDominant, select(leftSide, faces[0]!, faces[1]!), select(roofDominant, faces[2]!, select(noseSide, faces[3]!, faces[4]!)));
  const uv = select(sideDominant, t.zy, select(roofDominant, t.zx, t.xy));
  const depth = select(sideDominant, select(leftSide, float(1).sub(t.x), t.x), select(roofDominant, t.y, select(noseSide, t.z, float(1).sub(t.z))));
  const axis = select(sideDominant, span.x, select(roofDominant, span.y, span.z));
  const roofUnder = sideDominant.not().and(roofDominant).and(normal.y.lessThan(0));
  const painted = a.x.add(a.y).add(a.z).greaterThanEqual(0.5).and(roofUnder.not());
  return select(painted, vec4(face.xy.add(uv.mul(face.zw)), depth, axis), vec4(-1));
}

type SprayInputs = {
  map: TextureNode;
  rows: Scalar;
  window: Vec4;
  min: Rgb;
  span: Rgb;
  faces: readonly Vec4[];
  depth: { map: TextureNode; band: Scalar } | null;
  torn: Vec4 | null;
};

function narrow<T>(value: unknown, guard: (candidate: unknown) => candidate is T): T | undefined {
  return guard(value) ? value : undefined;
}

const isVector3 = (value: unknown): value is THREE.Vector3 => value instanceof THREE.Vector3;
const isVector4 = (value: unknown): value is THREE.Vector4 => value instanceof THREE.Vector4;
const isTexture = (value: unknown): value is THREE.Texture => value instanceof THREE.Texture;
const isNumber = (value: unknown): value is number => typeof value === "number";

/** The graph's uniforms for the spray of the material being drawn, refreshed per render object: three shares one shader between the materials that agree on its key. */
function sprayInputs(state: SprayState): SprayInputs {
  const { uniforms } = state;
  const initial = narrow(uniforms.sprayMap?.value, isTexture);
  if (initial === undefined) throw new Error("a spray material without its bitmap");
  const map = texture(initial);
  const rows = uniform(1);
  const window = uniform(new THREE.Vector4(0, 0, 1, 1));
  const min = uniform(new THREE.Vector3());
  const span = uniform(new THREE.Vector3());
  const faces = Array.from({ length: FACE_SLOTS }, () => uniform(new THREE.Vector4()));
  const depthMap = narrow(uniforms.sprayDepth?.value, isTexture);
  const depth = depthMap === undefined ? null : { map: texture(depthMap), band: uniform(0) };
  const torn = uniforms.sprayTorn === undefined ? null : uniform(new THREE.Vector4());
  rows.onObjectUpdate(({ material }) => {
    const current = sprayStateOf(material)?.uniforms;
    if (current === undefined) return;
    map.value = narrow(current.sprayMap?.value, isTexture) ?? map.value;
    rows.value = narrow(current.sprayRows?.value, isNumber) ?? rows.value;
    window.value.copy(narrow(current.sprayWindow?.value, isVector4) ?? window.value);
    min.value.copy(narrow(current.sprayMin?.value, isVector3) ?? min.value);
    span.value.copy(narrow(current.spraySpan?.value, isVector3) ?? span.value);
    const rects = current.sprayFaces?.value;
    if (Array.isArray(rects)) for (let slot = 0; slot < FACE_SLOTS; slot++) if (isVector4(rects[slot])) faces[slot]!.value.copy(rects[slot]);
    if (depth !== null) {
      depth.map.value = narrow(current.sprayDepth?.value, isTexture) ?? depth.map.value;
      depth.band.value = narrow(current.sprayBand?.value, isNumber) ?? depth.band.value;
    }
    if (torn !== null) torn.value.copy(narrow(current.sprayTorn?.value, isVector4) ?? torn.value);
  });
  return { map, rows, window, min, span, faces, depth, torn };
}

/** Whether the cover over this texel hides the paint (`sprayTexel`'s depth test): under the cover's outermost surface by more than the band, and, for a car, only under a cover it has lost. */
function hiddenByCover(inputs: SprayInputs, face: Vec4): Node<"bool"> {
  if (inputs.depth === null) return float(0).greaterThan(1);
  const cover = inputs.depth.map.sample(face.xy);
  const code = floor(cover.r.mul(BYTE).add(0.5));
  const coverByte = floor(cover.g.mul(BYTE).add(0.5));
  const part = mod(coverByte, SPRAY_PART_RANGE);
  const fine = inputs.torn === null ? float(0) : floor(coverByte.div(SPRAY_PART_RANGE)).div(SPRAY_FINE_STEPS).sub(0.5).div(COVER_STEPS);
  const under = code.sub(1).div(COVER_STEPS).add(fine).sub(face.z);
  const hidden = code.greaterThan(0).and(under.greaterThan(inputs.depth.band.div(face.w)));
  if (inputs.torn === null) return hidden;
  const torn = inputs.torn;
  const lost = select(part.equal(1), torn.x, select(part.equal(2), torn.y, select(part.equal(3), torn.z, select(part.equal(4), torn.w, float(0)))));
  return hidden.and(lost.greaterThan(0.5));
}

/** `sprayNoise` of the GLSL: smooth noise over the plane, another for each `layer`. */
function sprayNoise(p: Vec2, layer: number): Scalar {
  const cell = floor(p).toVar();
  const part = fract(p);
  const f = part.mul(part).mul(part.mul(-2).add(3)).toVar();
  const corner = (x: number, y: number): Scalar => latticeHash(vec3(cell.add(vec2(x, y)), layer));
  return mix(mix(corner(0, 0), corner(1, 0), f.x), mix(corner(0, 1), corner(1, 1), f.x), f.y);
}

/** `sprayDrops` of the GLSL: the spray read as droplets at the bitmap's `uv`. */
function sprayDrops(map: TextureNode, uv: Vec2): Vec4 {
  const size = vec2(asNode(textureSize(map), "vec2")).toVar();
  const cells = uv.mul(size).mul(SPRAY_DROPS.cells).toVar();
  const at = uv.mul(size).sub(0.5).add(vec2(sprayNoise(cells, 1), sprayNoise(cells, 2)).sub(0.5).mul(2 * SPRAY_DROPS.reach)).toVar();
  const texel = floor(at).toVar();
  return map.sample(texel.add(0.5).add(smoothstep(SPRAY_DROPS.soft, 1 - SPRAY_DROPS.soft, at.sub(texel))).div(size)).level(int(0));
}

/** `sprayTexel` of the GLSL: the premultiplied spray over this fragment, none off the painted faces, past the atlas's rows, or under a cover. */
function sprayTexel(state: SprayState, inputs: SprayInputs): Vec4 {
  const point = state.restFrame ? restPoint : positionGeometry;
  const normal = state.restFrame ? restNormal : normalGeometry;
  // An integer varying is flat in WGSL, so a fragment reads its own instance's slot.
  const row = state.slots === null ? float(0) : floor(texture(state.slots).load(ivec2(SLOT_AT, int(instanceIndex))).w.add(0.5));
  const face = sprayFaceAt(point, normal, inputs.min, inputs.span, inputs.faces);
  const uv = vec2(face.x, row.add(face.y).div(inputs.rows)).sub(inputs.window.xy).div(inputs.window.zw).toVar();
  // Kept in a variable here, outside the branches below: a screen derivative in one is undefined.
  const near = float(1).sub(smoothstep(SPRAY_DROPS.whole, SPRAY_DROPS.gone, max(length(dFdx(point)), length(dFdy(point))))).toVar();
  const sample = mix(inputs.map.sample(uv), select(near.greaterThan(0), sprayDrops(inputs.map, uv), vec4(0)), near);
  const past = uv.x.lessThan(0).or(uv.y.lessThan(0)).or(uv.x.greaterThan(1)).or(uv.y.greaterThan(1));
  const off = face.x.lessThan(0).or(past).or(row.greaterThan(inputs.rows.sub(0.5))).or(hiddenByCover(inputs, face));
  return select(off, vec4(0), sample);
}

function sprayNodes(node: NodeMaterial, source: THREE.Material): void {
  const look = carLookOf(node);
  const rank = look.beginPatch();
  const state = sprayStateOf(source);
  if (state === undefined) return;
  const inputs = sprayInputs(state);
  look.add(look.colours, rank, (colour) => {
    const spray = sprayTexel(state, inputs);
    return colour.mul(float(1).sub(spray.a)).add(spray.rgb);
  });
}

/** Gives the spray its node graph; called when the WebGPU path boots. */
export function provideSprayNodes(): void {
  SPRAY_NODE_PATCH.provide(sprayNodes);
}
