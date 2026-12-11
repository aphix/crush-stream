import * as THREE from "three";
import { abs, attribute, cameraViewMatrix, clamp, cross, dFdx, dFdy, diffuseColor, dot, Fn, faceDirection, float, floor, fract, int, inverseSqrt, length, materialMetalness, materialNormal, materialRoughness, max, min, mix, normalGeometry, normalize, normalViewGeometry, positionGeometry, positionView, select, sign, smoothstep, sqrt, subBuild, texture, uniform, uniformArray, varying, vec2, vec3, vec4 } from "three/tsl";
import { MeshStandardNodeMaterial, type Node, type NodeMaterial } from "three/webgpu";
import { once } from "../kernel/scalar.ts";
import { MATERIALS, type MaterialFamily } from "../kernel/material-ids.ts";
import { MATERIAL_ATTRIBUTE, MATERIAL_DETAIL, MATERIAL_DETAIL_READY, MATERIAL_GRAIN, MATERIAL_STRENGTH, MATERIAL_TUNE, MATERIAL_WET, SURFACE_CONSTANTS, SURFACE_NODE_PATCH, hasDetail, surfaceTable } from "./material-class.ts";
import { instanceScale } from "./node-parts.ts";

const UP = new THREE.Vector4(0, 1, 0, 0);
/** The lattice hash's constants, those of the GLSL `materialHash`: the scale and offset of the point, and the spread that makes its products cover [0, 1). */
const NOISE_HASH_SCALE = 0.3183099;
const NOISE_HASH_OFFSET = 0.1;
const NOISE_HASH_SPREAD = 17;
/** The tangent normal's z never falls under this (squared), so the frame's normalisation stays finite where the tilt is steep. */
const MIN_TANGENT_Z = 0.05;
/** The least roughness a surface keeps (the GLSL's `clamp` floor): a perfect mirror's highlight is a fireflies source. */
const MIN_ROUGHNESS = 0.04;
/** A vertex's class id is stored as a float: half a unit added before the cast rounds it to the integer it stands for. */
const VERTEX_ID_ROUNDING = 0.5;

/** A uniform that reads `source.value` every frame: the engine's shared knobs (`MATERIAL_WET`, ...) move without a rebuild. */
function followNumber(source: { value: number }) {
  const follower = uniform(source.value);
  follower.onFrameUpdate(() => {
    follower.value = source.value;
  });
  return follower;
}

/** One number per shading family as a uniform array, the node form of the GLSL's `MATERIAL_*` tables. */
const familyTable = (pick: (family: MaterialFamily) => number) => uniformArray<"float">(surfaceTable(pick), "float");

/** The knobs every tagged material shares and the per-family tables, made once the first tagged node material builds. */
const shared = once(() => {
  const detailMap = texture(MATERIAL_DETAIL.value);
  detailMap.onFrameUpdate(() => {
    detailMap.value = MATERIAL_DETAIL.value;
  });
  return {
    wet: followNumber(MATERIAL_WET),
    grain: followNumber(MATERIAL_GRAIN),
    detailReady: followNumber(MATERIAL_DETAIL_READY),
    strength: followNumber(MATERIAL_STRENGTH),
    detailMap,
    familyOfId: uniformArray<"float">(
      MATERIALS.map((row) => row[1]),
      "float",
    ),
    env: familyTable((id) => MATERIAL_TUNE[id].specular),
    direct: familyTable((id) => MATERIAL_TUNE[id].direct),
    relief: familyTable((id) => MATERIAL_TUNE[id].relief),
    slope: familyTable((id) => MATERIAL_TUNE[id].slope),
    freq: familyTable((id) => MATERIAL_TUNE[id].freq),
    detailOn: familyTable((id) => hasDetail(id)),
    tile: familyTable((id) => MATERIAL_TUNE[id].detail.tile),
    normal: familyTable((id) => MATERIAL_TUNE[id].detail.normal),
    luma: familyTable((id) => MATERIAL_TUNE[id].detail.luma),
    rough: familyTable((id) => MATERIAL_TUNE[id].detail.rough),
    tint: familyTable((id) => MATERIAL_TUNE[id].detail.tint),
    smooth: familyTable((id) => MATERIAL_TUNE[id].detail.smooth),
    wetOf: familyTable((id) => MATERIAL_TUNE[id].wet),
    dark: familyTable((id) => MATERIAL_TUNE[id].dark),
  };
});

type FamilyTable = ReturnType<typeof familyTable>;

/** The vertex's registry id as a float that does not change across a triangle (0 where the geometry has none, as an unbound attribute reads in WebGL). */
const vertexClass = Fn((builder) => (builder.geometry.hasAttribute(MATERIAL_ATTRIBUTE) ? varying(attribute(MATERIAL_ATTRIBUTE, "float")).setInterpolation("flat") : float(0)))();

/** The object's own scale: an instance's matrix columns' lengths, else 1. */
const objectScale = Fn((builder) => (builder.object instanceof THREE.InstancedMesh ? instanceScale() : vec3(1)))();

/** Hash of a lattice point, `materialHash` of the GLSL. */
function hash(p: Node<"vec3">): Node<"float"> {
  const q = fract(p.mul(NOISE_HASH_SCALE).add(NOISE_HASH_OFFSET)).mul(NOISE_HASH_SPREAD);
  return fract(q.x.mul(q.y).mul(q.z).mul(q.x.add(q.y).add(q.z)));
}

/** One octave of lattice value noise, `materialNoise` of the GLSL. */
function noise(x: Node<"vec3">): Node<"float"> {
  const cell = floor(x);
  const local = fract(x);
  const f = local.mul(local).mul(float(3).sub(local.mul(2)));
  const corner = (dx: number, dy: number, dz: number) => hash(cell.add(vec3(dx, dy, dz)));
  const along = (dy: number, dz: number) => mix(corner(0, dy, dz), corner(1, dy, dz), f.x);
  return mix(mix(along(0, 0), along(1, 0), f.y), mix(along(0, 1), along(1, 1), f.y), f.z);
}

/** Mikkelsen's screen-space bump, `materialPerturbedNormal` of the GLSL: `slope` is the height's steps over one pixel right and down. */
function perturbedNormal(surface: Node<"vec3">, slope: Node<"vec2">): Node<"vec3"> {
  const stepX = dFdx(positionView);
  const stepY = dFdy(positionView);
  const crossY = cross(stepY, surface);
  const crossX = cross(surface, stepX);
  const determinant = dot(stepX, crossY).mul(faceDirection);
  const gradient = sign(determinant).mul(slope.x.mul(crossY).add(slope.y.mul(crossX)));
  return normalize(abs(determinant).mul(surface).sub(gradient));
}

/** `materialFrame(...) * tangentNormal` of the GLSL: the tangent-space normal in the frame the texture's uv derivatives give. */
function frameNormal(q0: Node<"vec3">, q1: Node<"vec3">, st0: Node<"vec2">, st1: Node<"vec2">, surface: Node<"vec3">, tangentNormal: Node<"vec3">): Node<"vec3"> {
  const q1perp = cross(q1, surface);
  const q0perp = cross(surface, q0);
  const tangent = q1perp.mul(st0.x).add(q0perp.mul(st1.x));
  const bitangent = q1perp.mul(st0.y).add(q0perp.mul(st1.y));
  const determinant = max(dot(tangent, tangent), dot(bitangent, bitangent));
  const scale = select(determinant.equal(0), float(0), inverseSqrt(determinant));
  return tangent.mul(scale).mul(tangentNormal.x).add(bitangent.mul(scale).mul(tangentNormal.y)).add(surface.mul(tangentNormal.z));
}

/** The material's own surface family and how it is tagged, read off the source material. */
type Tag = { family: number; wetShare: number; hasNormalMap: boolean; doubleSided: boolean };

function tagOf(source: THREE.Material): Tag | null {
  const id: unknown = source.userData.materialClass;
  if (typeof id !== "number" || !(source instanceof THREE.MeshStandardMaterial)) return null;
  return { family: MATERIALS[id]![1], wetShare: Number(source.userData.wetShare ?? 1), hasNormalMap: source.normalMap !== null, doubleSided: source.side === THREE.DoubleSide };
}

/** The nodes every output of one tagged material reads: its family, the detail map's texel, the colour tint and the dry roughness. */
function surfaceGraph(tag: Tag) {
  const k = shared();
  const vertexId = int(vertexClass.add(VERTEX_ID_ROUNDING));
  const family = select(vertexId.greaterThan(0), int(k.familyOfId.element(vertexId)), int(tag.family));
  const pick = (table: FamilyTable): Node<"float"> => table.element(family);
  const point = positionGeometry.mul(objectScale);
  const objectAxis = abs(normalGeometry);
  const plane = select(objectAxis.x.greaterThan(max(objectAxis.y, objectAxis.z)), point.zy, select(objectAxis.y.greaterThan(objectAxis.z), point.xz, point.xy));
  const detailUv = plane.div(pick(k.tile));
  const detailDx = dFdx(detailUv);
  const detailDy = dFdy(detailUv);
  const detailOn = k.detailReady.mul(pick(k.detailOn));
  const detail = select(detailOn.greaterThan(0), k.detailMap.sample(detailUv).grad(detailDx, detailDy).rgb, vec3(0.5));
  const blend = detailOn.mul(min(k.strength, 1));
  const tintBlend = tag.hasNormalMap ? blend.mul(SURFACE_CONSTANTS.photographTintShare) : blend;
  const tint = mix(float(1), detail.b.mul(2), min(pick(k.luma).mul(k.strength), 1).mul(detailOn)).mul(mix(float(1), pick(k.tint), tintBlend));
  const dryRoughness = (base: Node<"float">) => clamp(base.mul(mix(float(1), pick(k.smooth), blend)).add(float(0.5).sub(detail.b).mul(2).mul(pick(k.rough)).mul(detailOn).mul(k.strength)), MIN_ROUGHNESS, 1);
  return { k, family, pick, point, detail, detailDx, detailDy, tint, dryRoughness };
}

type SurfaceGraph = ReturnType<typeof surfaceGraph>;

function isVec3(node: Node): node is Node<"vec3"> {
  return node.nodeType === "vec3";
}

/** The view-space normal before the grain: what three's own normal setup gives (`normal` at `normal_fragment_maps` of the GLSL). */
function normalBeforeGrain(): Node<"vec3"> {
  const before = subBuild(materialNormal, "NORMAL", "vec3");
  if (!isVec3(before)) throw new Error("the normal before the grain is not a vec3 node");
  return before;
}

/** How wet this fragment is: the Wet toggle, this material's share, the family's wetness, and how far the surface faces the sky. */
function wetness(graph: SurfaceGraph, tag: Tag): Node<"float"> {
  const skyInView = normalize(cameraViewMatrix.mul(vec4(UP)).xyz);
  const faceUp = smoothstep(SURFACE_CONSTANTS.wetUpFrom, SURFACE_CONSTANTS.wetUpTo, dot(normalize(normalBeforeGrain()), skyInView));
  return graph.k.wet.mul(tag.wetShare).mul(graph.pick(graph.k.wetOf)).mul(faceUp);
}

/** The grain's perturbed normal plus the detail map's tilt (no normal map of its own), or, with one, the family's share of its relief. */
function surfaceNormal(graph: SurfaceGraph, tag: Tag): Node<"vec3"> {
  const { k, pick } = graph;
  const before = normalBeforeGrain();
  if (tag.hasNormalMap) {
    const flat = tag.doubleSided ? normalViewGeometry.mul(faceDirection) : normalViewGeometry;
    return select(graph.family.equal(int(tag.family)), before, normalize(mix(flat, before, pick(k.relief))));
  }
  const freq = pick(k.freq);
  const q0 = dFdx(positionView);
  const q1 = dFdy(positionView);
  const fade = float(1).sub(smoothstep(SURFACE_CONSTANTS.grainFadeFrom, SURFACE_CONSTANTS.grainFadeTo, length(q0).mul(freq)));
  const height = noise(graph.point.mul(freq)).mul(pick(k.slope)).mul(k.strength).div(freq).mul(fade);
  const bumped = perturbedNormal(before, vec2(dFdx(height), dFdy(height)));
  const tilt = graph.detail.rg.mul(2).sub(1).mul(pick(k.normal)).mul(k.strength);
  const tangentNormal = vec3(tilt, sqrt(max(float(1).sub(dot(tilt, tilt)), MIN_TANGENT_Z)));
  const grained = normalize(frameNormal(q0, q1, graph.detailDx, graph.detailDy, bumped, tangentNormal));
  return select(k.grain.greaterThan(0), grained, before);
}

/** What a lighting model's `start` is handed: the builder, whose context holds the reflected light being summed. */
type LightingBuilder = { context: { reflectedLight: { directSpecular: Node<"vec3">; indirectSpecular: Node<"vec3"> } } };

function isLightingBuilder(builder: unknown): builder is LightingBuilder {
  return typeof builder === "object" && builder !== null && "context" in builder && typeof builder.context === "object" && builder.context !== null && "reflectedLight" in builder.context;
}

/** Scales the specular the lights give by the family's shares, after the lights and the environment are in (`lights_fragment_end` of the GLSL). */
function scaleSpecular(builder: unknown, graph: SurfaceGraph, roughness: Node<"float">, wet: Node<"float">): void {
  if (!isLightingBuilder(builder)) throw new Error("the lighting builder carries no reflected light");
  const { k, pick } = graph;
  const share = (kept: Node<"float">) => max(float(1).add(kept.sub(1).mul(k.strength)), 0);
  const glossy = float(1).sub(smoothstep(SURFACE_CONSTANTS.glossFrom, SURFACE_CONSTANTS.glossTo, roughness));
  const envShare = mix(mix(pick(k.env), float(1), glossy), float(1), wet);
  const { reflectedLight } = builder.context;
  reflectedLight.directSpecular.mulAssign(share(pick(k.direct)));
  reflectedLight.indirectSpecular.mulAssign(share(envShare));
}

/**
 * `tagMaterial`'s node-graph form: the same family tables, detail, wet, grain and specular shares as its GLSL, on the node material three builds
 * from a tagged standard material. A tagged material sets no roughness, metalness or normal node of its own, so these replace the material's own.
 */
function tagMaterialNodes(node: NodeMaterial, source: THREE.Material): void {
  const tag = tagOf(source);
  if (tag === null || !(node instanceof MeshStandardNodeMaterial)) return;
  const graph = surfaceGraph(tag);
  const wet = wetness(graph, tag);
  const dryRoughness = graph.dryRoughness(materialRoughness);
  const roughness = mix(dryRoughness, min(dryRoughness, SURFACE_CONSTANTS.wetRoughness), wet);
  const colorFactor = graph.tint.mul(float(1).sub(graph.pick(graph.k.dark).mul(wet)));
  const stockDiffuse = node.setupDiffuseColor.bind(node);
  node.setupDiffuseColor = (builder) => {
    stockDiffuse(builder);
    diffuseColor.rgb.mulAssign(colorFactor);
  };
  node.roughnessNode = roughness;
  node.metalnessNode = materialMetalness.mul(float(1).sub(wet));
  node.normalNode = surfaceNormal(graph, tag);
  const stockModel = node.setupLightingModel.bind(node);
  node.setupLightingModel = () => {
    const model = stockModel();
    const stockStart = model.start.bind(model);
    model.start = (builder) => {
      stockStart(builder);
      scaleSpecular(builder, graph, roughness, wet);
    };
    return model;
  };
}

/** Gives `tagMaterial` its node graph; called when the WebGPU path boots. */
export function provideSurfaceNodes(): void {
  SURFACE_NODE_PATCH.provide(tagMaterialNodes);
}
