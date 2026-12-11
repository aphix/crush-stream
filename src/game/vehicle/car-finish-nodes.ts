import * as THREE from "three";
import { abs, clamp, clearcoat, dFdx, dFdy, diffuseColor, dot, float, length, max, min, mix, normalGeometry, normalize, positionGeometry, positionView, pow, select, smoothstep, texture, uniform, vec2, vec3, vec4 } from "three/tsl";
import type { Node, NodeMaterial, TextureNode } from "three/webgpu";
import { DETAIL, DETAIL_NODE_PATCH, REST_NORMAL, REST_POSITION, detailUniformsOf } from "./car-detail-map.ts";
import { FINISH, FINISH_NODE_PATCHES, finishOn, paintFinishMap, trimGrainMap } from "./car-finish.ts";
import { carLookOf, geometryVec3, perturbedNormal, type Rgb, type Scalar } from "./car-look-stack.ts";

/** The WebGPU graphs of the car finish (`car-finish.ts`) and the detail map (`car-detail-map.ts`): the paint's relief and the style's shut lines, creases and vents on its normals. */

type Vec2 = Node<"vec2">;
type Vec4 = Node<"vec4">;

/** The car's rest frame (`ensureRestFrame`): each vertex and its normal in the car frame, as the detail map, the scratches and the spray read them. */
export const restPoint = geometryVec3(REST_POSITION);
export const restNormal = geometryVec3(REST_NORMAL);

const LUMA = vec3(0.2126, 0.7152, 0.0722);

/** The weight of each plane is |normal| to a power, normalised (`finishPlaneWeights`). */
function planeWeights(normal: Rgb): Rgb {
  const weights = pow(abs(normal), vec3(FINISH.planeSharpness));
  return weights.div(max(weights.x.add(weights.y).add(weights.z), 0.0001));
}

// --- the finish ----------------------------------------------------------------------------------------------------------

/** `finishTriplanar`: `map` sampled on the three object-space planes at `tile` metres, blended by `w`. */
function triplanar(map: TextureNode, point: Rgb, w: Rgb, tile: number): Rgb {
  const q = point.div(tile);
  return map.sample(q.zy).rgb.mul(w.x).add(map.sample(q.xz).rgb.mul(w.y)).add(map.sample(q.xy).rgb.mul(w.z));
}

/** The heights of the three paint layers (m: waviness, peel, flake) at the object-space point; the trim's grain in the peel's slot. */
function finishHeights(kind: "paint" | "trim", point: Rgb, w: Rgb): Rgb {
  if (kind === "trim") {
    const grain = triplanar(texture(trimGrainMap()), point, w, FINISH.trimTile).r;
    return vec3(0, grain.sub(0.5).mul(FINISH.trimHeight), 0);
  }
  const map = texture(paintFinishMap());
  const wave = triplanar(map, point, w, FINISH.waveTile).r.sub(0.5).mul(FINISH.waveHeight);
  const grain = triplanar(map, point, w, FINISH.grainTile).sub(0.5);
  return vec3(wave, grain.g.mul(FINISH.peelHeight), grain.b.mul(FINISH.flakeHeight));
}

/** How much of each layer survives at this fragment: its fade with the view distance, the peel held to its near share up close, and the dark paint's loss of peel and flake. */
function finishFade(kind: "paint" | "trim"): Rgb {
  const distance = length(positionView);
  if (kind === "trim") return vec3(1).sub(smoothstep(FINISH.trimFadeStart, FINISH.trimFadeEnd, distance));
  const start = vec3(FINISH.paintFadeStart[0], FINISH.paintFadeStart[1], FINISH.paintFadeStart[2]);
  const end = vec3(FINISH.paintFadeEnd[0], FINISH.paintFadeEnd[1], FINISH.paintFadeEnd[2]);
  const nearShare = vec3(1, FINISH.peelNearShare, 1);
  const keep = smoothstep(FINISH.darkLumaFrom, FINISH.darkLumaTo, dot(diffuseColor.rgb, LUMA));
  return vec3(1).sub(smoothstep(start, end, vec3(distance))).mul(mix(nearShare, vec3(1), smoothstep(FINISH.peelNearM, FINISH.peelFullM, distance))).mul(vec3(1, keep, keep));
}

/** The height slopes one pixel right and down, for the coat (waviness and peel) and the base (those and the flake). */
function finishSlopes(kind: "paint" | "trim"): { coat: Vec2; base: Vec2 } {
  const heights = finishHeights(kind, positionGeometry, planeWeights(normalize(normalGeometry)));
  const fade = finishFade(kind);
  const stepX = dFdx(heights).mul(fade);
  const stepY = dFdy(heights).mul(fade);
  const coat = vec2(stepX.x.add(stepX.y), stepY.x.add(stepY.y));
  return { coat, base: coat.add(vec2(stepX.z, stepY.z)) };
}

function finishNodes(kind: "paint" | "trim") {
  return (node: NodeMaterial, source: THREE.Material): void => {
    const look = carLookOf(node);
    const rank = look.beginPatch();
    if (!finishOn(source)) return;
    const slopes = look.once("finish-slopes", () => finishSlopes(kind));
    look.add(look.normals, rank, (normal) => perturbedNormal(normal, slopes.base));
    if (kind === "paint") {
      look.add(look.coatNormals, rank, (normal) => {
        const candyW = look.shared.primer?.().candyW ?? float(0);
        return perturbedNormal(normal, slopes.coat.mul(float(1).sub(min(candyW, 1).mul(FINISH.candyCoatFlatten))));
      });
    }
  };
}

// --- the detail map -----------------------------------------------------------------------------------------------------

/** The style's atlas and tile lookups, read for the material being drawn: three shares one shader between the styles that agree on its key. */
type DetailInputs = { map: TextureNode; tiles: readonly Vec4[]; bounds: readonly Vec4[]; ends: Vec2 };

/** The atlas tiles a car's detail reads: the side, the top, the front end, the rear end and the underside. */
const TILE_SLOTS = 5;

function detailInputs(source: THREE.Material): DetailInputs {
  const state = detailUniformsOf(source);
  if (state === undefined || state.detailMap.value === null) throw new Error("a detail material without its atlas");
  const map = texture(state.detailMap.value);
  const tiles = Array.from({ length: TILE_SLOTS }, () => uniform(new THREE.Vector4()));
  const bounds = Array.from({ length: TILE_SLOTS }, () => uniform(new THREE.Vector4()));
  const ends = uniform(new THREE.Vector2());
  ends.onObjectUpdate(({ material }) => {
    const current = detailUniformsOf(material);
    if (current === undefined || current.detailMap.value === null) return;
    map.value = current.detailMap.value;
    for (let slot = 0; slot < TILE_SLOTS; slot++) {
      tiles[slot]!.value.copy(current.detailTiles.value[slot]!);
      bounds[slot]!.value.copy(current.detailBounds.value[slot]!);
    }
    ends.value.copy(current.detailEnds.value);
  });
  return { map, tiles, bounds, ends };
}

/** One view's tile at `q` (the rest point in its axes): the height (about the middle byte), the cavity, and the height's slope one pixel right (`qx`) and down (`qy`) from the baked slope. */
function detailPlane(map: TextureNode, tile: Vec4, bounds: Vec4, q: Vec2, qx: Vec2, qy: Vec2): Vec4 {
  const at = clamp(tile.xy.add(q.mul(tile.zw)), bounds.xy, bounds.zw);
  const texel = map.sample(at).grad(qx.mul(tile.zw), qy.mul(tile.zw));
  const code = texel.ba.sub(DETAIL.heightZero).mul(DETAIL.codeScale);
  const gradient = code.mul(abs(code)).mul(DETAIL.slopeMax);
  return vec4(texel.r.sub(DETAIL.heightZero), texel.g, dot(gradient, qx), dot(gradient, qy));
}

type DetailFrame = { weights: Rgb; under: Node<"bool">; front: Node<"bool"> };

/** The view tiles at rest point `p` (whose steps one pixel right and down are `px` and `py`), blended by the rest normal's plane weights. */
function detailBlend(inputs: DetailInputs, frame: DetailFrame, p: Rgb, px: Rgb, py: Rgb): Vec4 {
  const { map, tiles, bounds } = inputs;
  const flip = select(p.x.lessThan(0), float(-1), float(1));
  const side = detailPlane(map, tiles[0]!, bounds[0]!, p.zy, px.zy, py.zy);
  const top = detailPlane(map, select(frame.under, tiles[4]!, tiles[1]!), select(frame.under, bounds[4]!, bounds[1]!), vec2(p.z, abs(p.x)), vec2(px.z, flip.mul(px.x)), vec2(py.z, flip.mul(py.x)));
  const end = detailPlane(map, select(frame.front, tiles[2]!, tiles[3]!), select(frame.front, bounds[2]!, bounds[3]!), vec2(abs(p.x), p.y), vec2(flip.mul(px.x), px.y), vec2(flip.mul(py.x), py.y));
  return side.mul(frame.weights.x).add(top.mul(frame.weights.y)).add(end.mul(frame.weights.z));
}

type DetailFetch = { texel: Vec4; fade: Scalar; cavity: Scalar; stepX: Rgb; stepY: Rgb; frame: DetailFrame };

function detailFetch(inputs: DetailInputs): DetailFetch {
  const normal = restNormal;
  const point = restPoint;
  const under = normal.y.lessThan(0);
  const front = normal.z.greaterThanEqual(0);
  const planes = planeWeights(normal);
  const beyondEnd = select(front, point.z.lessThan(inputs.ends.x), point.z.greaterThan(inputs.ends.y));
  const frame = { weights: vec3(planes.x, planes.y, select(beyondEnd, float(0), planes.z)), under, front };
  const stepX = dFdx(point);
  const stepY = dFdy(point);
  const texel = detailBlend(inputs, frame, point, stepX, stepY).toVar();
  const distance = length(positionView);
  const cavity = texel.g.mul(float(1).sub(smoothstep(DETAIL.cavityFadeStart, DETAIL.cavityEnd, distance))).toVar();
  const fade = float(1).sub(smoothstep(DETAIL.bumpFadeStart, DETAIL.bumpEnd, distance));
  return { texel, fade, cavity, stepX, stepY, frame };
}

/** The bend a detail puts on the normal and its change over a pixel: the bumped normals one pixel right and down, from the map there. */
function detailBends(inputs: DetailInputs, fetch: DetailFetch, base: Rgb): { bumped: Rgb; bend: Rgb; variance: Scalar } {
  const { texel, fade, stepX, stepY, frame } = fetch;
  const bumped = perturbedNormal(base, texel.zw.mul(fade));
  const point = restPoint;
  const alongX = perturbedNormal(base, detailBlend(inputs, frame, point.add(stepX), stepX, stepY).zw.mul(fade)).sub(bumped);
  const alongY = perturbedNormal(base, detailBlend(inputs, frame, point.add(stepY), stepX, stepY).zw.mul(fade)).sub(bumped);
  return { bumped, bend: bumped.sub(base), variance: dot(alongX, alongX).add(dot(alongY, alongY)) };
}

function detailNodes(node: NodeMaterial, source: THREE.Material): void {
  const look = carLookOf(node);
  const rank = look.beginPatch();
  if (!finishOn(source)) return;
  const inputs = detailInputs(source);
  const fetch = look.once("detail-fetch", () => detailFetch(inputs));
  const terms: { bend: Rgb | null; variance: Scalar | null; coatBend: Rgb | null } = { bend: null, variance: null, coatBend: null };
  look.shared.detail = () => {
    if (terms.bend === null || terms.variance === null) throw new Error("the detail's bend is asked for before the normals are composed");
    return { bend: terms.bend, coatBend: terms.coatBend ?? vec3(0), variance: terms.variance, cavity: fetch.cavity };
  };
  look.add(look.normals, rank, (normal) => {
    const bends = detailBends(inputs, fetch, normal);
    terms.bend = bends.bend;
    terms.variance = bends.variance;
    return bends.bumped;
  });
  look.add(look.coatNormals, rank, (normal) => {
    const bumped = perturbedNormal(normal, fetch.texel.zw.mul(fetch.fade));
    terms.coatBend = bumped.sub(normal);
    return bumped;
  });
  look.add(look.lateColours, rank, (colour) => colour.mul(float(1).sub(fetch.cavity)));
  look.add(look.materials, rank, () => {
    if (look.coated) clearcoat.assign(clearcoat.mul(float(1).sub(fetch.cavity)));
  });
}

/** Gives the finish and the detail map their node graphs; called when the WebGPU path boots. */
export function provideCarFinishNodes(): void {
  FINISH_NODE_PATCHES.paint.provide(finishNodes("paint"));
  FINISH_NODE_PATCHES.trim.provide(finishNodes("trim"));
  DETAIL_NODE_PATCH.provide(detailNodes);
}
