import * as THREE from "three";
import { abs, ambientOcclusion, attribute, cameraViewMatrix, cameraWorldMatrix, clamp, cross, dFdx, dFdy, diffuseColor, dot, Fn, faceDirection, float, If, int, inverseSqrt, length, materialMetalness, materialRoughness, max, min, mix, normalGeometry, normalize, normalViewGeometry, positionGeometry, positionView, property, select, sign, smoothstep, sqrt, step, texture, uniform, uniformArray, varying, vec2, vec3, vec4 } from "three/tsl";
import { MeshStandardNodeMaterial, type Node, type NodeBuilder, type NodeMaterial } from "three/webgpu";
import { once } from "../kernel/scalar.ts";
import { MAT, MATERIALS, type MaterialFamily } from "../kernel/material-ids.ts";
import { GRASS_IDS, MATERIAL_ATTRIBUTE, MATERIAL_DETAIL, MATERIAL_DETAIL_READY, MATERIAL_GRAIN, MATERIAL_ICE, MATERIAL_SNOW, MATERIAL_STRENGTH, MATERIAL_TUNE, MATERIAL_WET, SURFACE_CONSTANTS, SURFACE_NODE_PATCH, hasDetail, surfaceTable } from "./material-class.ts";
import { instanceScale, isOneOf, latticeNoise, materialProperty } from "./node-parts.ts";
import { SNOW_RELIEF, SNOW_SHADE } from "./snow-relief.ts";
import { snowColour, snowNormal, snowShade, snowSurface, snowTone, type SnowTracks } from "./snow-relief-nodes.ts";
import { isLightingBuilder, normalBeforeLayers } from "./car-look-stack.ts";

const UP = new THREE.Vector4(0, 1, 0, 0);
/** The tangent normal's z never falls under this (squared), so the frame's normalisation stays finite where the tilt is steep. */
const MIN_TANGENT_Z = 0.05;
/** The least roughness a surface keeps (the GLSL's `clamp` floor): a perfect mirror's highlight is a fireflies source. */
const MIN_ROUGHNESS = 0.04;
/** A vertex's class id is stored as a float: half a unit added before the cast rounds it to the integer it stands for. */
const VERTEX_ID_ROUNDING = 0.5;

/** A uniform that reads `source.value` every frame: the engine's shared knobs (`MATERIAL_WET`, ...) move without a rebuild. */
export function followNumber(source: { value: number }) {
  const follower = uniform(source.value);
  follower.onFrameUpdate(() => {
    follower.value = source.value;
  });
  return follower;
}

/** One number per shading family for each column: the node form of the GLSL's `MATERIAL_*` tables. */
const TABLES = {
  env: (id) => MATERIAL_TUNE[id].specular,
  direct: (id) => MATERIAL_TUNE[id].direct,
  relief: (id) => MATERIAL_TUNE[id].relief,
  slope: (id) => MATERIAL_TUNE[id].slope,
  freq: (id) => MATERIAL_TUNE[id].freq,
  detailOn: (id) => hasDetail(id),
  tile: (id) => MATERIAL_TUNE[id].detail.tile,
  normal: (id) => MATERIAL_TUNE[id].detail.normal,
  luma: (id) => MATERIAL_TUNE[id].detail.luma,
  rough: (id) => MATERIAL_TUNE[id].detail.rough,
  tint: (id) => MATERIAL_TUNE[id].detail.tint,
  smooth: (id) => MATERIAL_TUNE[id].detail.smooth,
  wetOf: (id) => MATERIAL_TUNE[id].wet,
  dark: (id) => MATERIAL_TUNE[id].dark,
  snowOf: (id) => MATERIAL_TUNE[id].snow,
} as const satisfies Record<string, (family: MaterialFamily) => number>;

type Column = keyof typeof TABLES;
const COLUMNS = Object.keys(TABLES) as Column[];
const LANES = ["x", "y", "z", "w"] as const;
/** A vec4 holds four columns, so a family's row is this many vec4s. */
const SLOTS_PER_FAMILY = Math.ceil(COLUMNS.length / LANES.length);
const FAMILY_COUNT = surfaceTable(() => 0).length;
/** The id-to-family numbers are packed four to a vec4, after the family rows. */
const ID_SLOT_START = FAMILY_COUNT * SLOTS_PER_FAMILY;

/** Every family table and the id-to-family table as the rows of ONE uniform buffer: a binding each would pass WebGPU's 12 uniform buffers a stage. */
function packedRows(): THREE.Vector4[] {
  const rows: THREE.Vector4[] = [];
  for (let family = 0; family < FAMILY_COUNT; family++) {
    const values = COLUMNS.map((column) => TABLES[column](family as MaterialFamily));
    for (let slot = 0; slot < SLOTS_PER_FAMILY; slot++) rows.push(new THREE.Vector4(values[slot * 4] ?? 0, values[slot * 4 + 1] ?? 0, values[slot * 4 + 2] ?? 0, values[slot * 4 + 3] ?? 0));
  }
  for (let first = 0; first < MATERIALS.length; first += LANES.length) {
    rows.push(new THREE.Vector4(MATERIALS[first]![1], MATERIALS[first + 1]?.[1] ?? 0, MATERIALS[first + 2]?.[1] ?? 0, MATERIALS[first + 3]?.[1] ?? 0));
  }
  return rows;
}

/** The knobs every tagged material shares and the packed family tables, made once the first tagged node material builds. */
const shared = once(() => {
  const detailMap = texture(MATERIAL_DETAIL.value);
  detailMap.onFrameUpdate(() => {
    detailMap.value = MATERIAL_DETAIL.value;
  });
  return {
    wet: followNumber(MATERIAL_WET),
    ice: followNumber(MATERIAL_ICE),
    snow: followNumber(MATERIAL_SNOW),
    snowRelief: followNumber(SNOW_RELIEF),
    grain: followNumber(MATERIAL_GRAIN),
    detailReady: followNumber(MATERIAL_DETAIL_READY),
    strength: followNumber(MATERIAL_STRENGTH),
    detailMap,
    tables: uniformArray<"vec4">(packedRows(), "vec4"),
  };
});

/** The family of registry id `id`, read from the packed buffer. */
function familyOfId(id: Node<"int">): Node<"float"> {
  const row = shared().tables.element(id.shiftRight(2).add(ID_SLOT_START));
  const lane = id.bitAnd(3);
  return select(lane.equal(0), row.x, select(lane.equal(1), row.y, select(lane.equal(2), row.z, row.w)));
}

/** The vertex's registry id as a float that does not change across a triangle (0 where the geometry has none, as an unbound attribute reads in WebGL). */
export const vertexClass = Fn((builder) => (builder.geometry.hasAttribute(MATERIAL_ATTRIBUTE) ? varying(attribute(MATERIAL_ATTRIBUTE, "float")).setInterpolation("flat") : float(0)))();

/** The object's own scale: an instance's matrix columns' lengths, else 1. */
const objectScale = Fn((builder) => (builder.object instanceof THREE.InstancedMesh ? instanceScale() : vec3(1)))();

/** Mikkelsen's screen-space bump, `materialPerturbedNormal` of the GLSL: `slope` is the height's steps over one pixel right and down. A front-side-only surface is never seen from behind, so it leaves out the fragment's facing (a built-in input beside the 16 interstage variables). */
function perturbedNormal(surface: Node<"vec3">, slope: Node<"vec2">, frontOnly: boolean): Node<"vec3"> {
  const stepX = dFdx(positionView);
  const stepY = dFdy(positionView);
  const crossY = cross(stepY, surface);
  const crossX = cross(surface, stepX);
  const unfaced = dot(stepX, crossY);
  const determinant = frontOnly ? unfaced : unfaced.mul(faceDirection);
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

/** How the source material is tagged, read off it: what three's cache key keeps apart (a normal map, the sides, whether its snow is a road's or buries it). Its family and wetness are read per material at draw time. */
type Tag = { hasNormalMap: boolean; doubleSided: boolean; frontOnly: boolean; roadSnow: boolean; buried: boolean };

function tagOf(source: THREE.Material): Tag | null {
  const id: unknown = source.userData.materialClass;
  if (typeof id !== "number" || !(source instanceof THREE.MeshStandardMaterial)) return null;
  return { hasNormalMap: source.normalMap !== null, doubleSided: source.side === THREE.DoubleSide, frontOnly: source.side === THREE.FrontSide, roadSnow: source.userData.roadSnow === true, buried: source.userData.snowBuries === true };
}

/** The nodes every output of one tagged material reads: its family, the detail map's texel, the colour tint and the dry roughness. */
function surfaceGraph(tag: Tag) {
  const k = shared();
  const vertexId = int(vertexClass.add(VERTEX_ID_ROUNDING));
  // Read through the material being drawn: three shares one compiled shader between materials whose cache keys match, so nothing per material is baked in.
  const ownFamily = int(familyOfId(int(materialProperty("userData.materialClass", "float"))));
  const family = select(vertexId.greaterThan(0), int(familyOfId(vertexId)), ownFamily);
  const wetShare = materialProperty("userData.wetShare", "float");
  const sheenShare = select(isOneOf(vertexId, GRASS_IDS), float(SURFACE_CONSTANTS.grassSheen), float(1));
  const pickOf = (of: Node<"int">, column: Column): Node<"float"> => {
    const at = COLUMNS.indexOf(column);
    return k.tables.element(of.mul(SLOTS_PER_FAMILY).add(Math.floor(at / LANES.length)))[LANES[at % LANES.length]!];
  };
  const pick = (column: Column): Node<"float"> => pickOf(family, column);
  const snowFamily = tag.roadSnow ? int(MAT.ASPHALT) : family;
  const snowShare = pickOf(snowFamily, "snowOf");
  // One varying, not the position and the instance matrix's four columns: the interstage limit is 16 locations.
  const point = varying(positionGeometry.mul(objectScale));
  const objectAxis = abs(normalGeometry);
  const plane = select(objectAxis.x.greaterThan(max(objectAxis.y, objectAxis.z)), point.zy, select(objectAxis.y.greaterThan(objectAxis.z), point.xz, point.xy));
  const detailUv = plane.div(pick("tile"));
  const detailDx = dFdx(detailUv);
  const detailDy = dFdy(detailUv);
  const detailOn = k.detailReady.mul(pick("detailOn"));
  // Read for every fragment and weighed, never branched: a read in non-uniform flow has no defined mip level.
  const detail = mix(vec3(0.5), k.detailMap.sample(detailUv).grad(detailDx, detailDy).rgb, step(1e-4, detailOn));
  const blend = detailOn.mul(min(k.strength, 1));
  const tintBlend = tag.hasNormalMap ? blend.mul(SURFACE_CONSTANTS.photographTintShare) : blend;
  const tint = mix(float(1), detail.b.mul(2), min(pick("luma").mul(k.strength), 1).mul(detailOn)).mul(mix(float(1), pick("tint"), tintBlend));
  const dryRoughness = (base: Node<"float">) => clamp(base.mul(mix(float(1), pick("smooth"), blend)).add(float(0.5).sub(detail.b).mul(2).mul(pick("rough")).mul(detailOn).mul(k.strength)), MIN_ROUGHNESS, 1);
  return { k, family, ownFamily, snowFamily, snowShare, wetShare, sheenShare, pick, point, detail, detailDx, detailDy, tint, dryRoughness };
}

type SurfaceGraph = ReturnType<typeof surfaceGraph>;

/** The view-space normal before the grain: what three's own normal setup gives (`normal` at `normal_fragment_maps` of the GLSL). */
function normalBeforeGrain(): Node<"vec3"> {
  return normalBeforeLayers();
}

/** The surface's own normal in view space, with no map's relief. */
function plainNormal({ doubleSided }: Tag): Node<"vec3"> {
  return doubleSided ? normalViewGeometry.mul(faceDirection) : normalViewGeometry;
}

/** The way the snow on it lies (view space): as its own normal, or level where it is deeper than the thing is high. */
function snowBed(tag: Tag): Node<"vec3"> {
  return tag.buried ? normalize(cameraViewMatrix.mul(vec4(UP)).xyz) : plainNormal(tag);
}

/** How far a surface of this normal faces the sky: what rain and snow reach. */
function facesSky(normal: Node<"vec3">): Node<"float"> {
  const skyInView = normalize(cameraViewMatrix.mul(vec4(UP)).xyz);
  return smoothstep(SURFACE_CONSTANTS.wetUpFrom, SURFACE_CONSTANTS.wetUpTo, dot(normalize(normal), skyInView));
}

/** How wet this fragment is: the Wet toggle, this material's share, the family's wetness, and how far the surface faces the sky. */
function wetness(graph: SurfaceGraph): Node<"float"> {
  return graph.k.wet.mul(graph.wetShare).mul(graph.pick("wetOf")).mul(facesSky(normalBeforeGrain()));
}

/** How deep the snow on this fragment is (0 to 1), by the surface's own normal: a photograph's bumps speckle it. */
function snowDepth({ k, snowShare, wetShare }: SurfaceGraph, normal: Node<"vec3">): Node<"float"> {
  return k.snow.mul(wetShare).mul(snowShare).mul(facesSky(normal));
}

/** How much of this fragment is snow, once `layIceAndSnow` has worked it out. */
const snowed = property("float", "materialSnowK");

/** What is pressed into the snow of a ground, by its node material; asked only while snow lies. */
export const SNOW_TRACKS = new WeakMap<NodeMaterial, SnowTracks>();

/** `snowSurface` of one material: made at the first ask, which may be the normal's or the colour's. */
function reliefOf(graph: SurfaceGraph, tag: Tag, tracks: SnowTracks | undefined): Node<"vec4"> {
  const { k, snowFamily, snowShare } = graph;
  const onRoad = snowFamily.equal(MAT.ASPHALT);
  const depth = snowDepth(graph, snowBed(tag));
  const world = cameraWorldMatrix.mul(vec4(positionView, 1)).xyz.toVar();
  return snowSurface(world, depth.div(select(onRoad, snowShare, float(1))), onRoad, k.snow, k.snowRelief, tracks).toVar();
}

/** The ice's pale tint, then the snow, over the colour every patch has settled on; thin snow lies in drifts. Nothing of the snow runs while none lies. */
function layIceAndSnow(graph: SurfaceGraph, tag: Tag, wet: Node<"float">, relief: Node<"vec4">, tracks: SnowTracks | undefined): void {
  const { k } = graph;
  const { iceColour, icePales, snowLook, snowDrifts } = SURFACE_CONSTANTS;
  diffuseColor.rgb.assign(mix(diffuseColor.rgb, vec3(...iceColour), k.ice.mul(wet).mul(icePales)));
  snowed.assign(0);
  // Taken outside the branch: three keeps the normal in a variable, which everything after reads whether snow lies or not.
  const normal = snowBed(tag).toVar();
  const lies = relief.toVar();
  If(k.snowRelief.greaterThan(0), () => {
    snowed.assign(lies.z);
  }).ElseIf(k.snow.greaterThan(0), () => {
    const world = cameraWorldMatrix.mul(vec4(positionView, 1)).xyz.toVar();
    const drift = latticeNoise(world.mul(snowDrifts.fine)).mul(snowDrifts.fineShare).add(latticeNoise(world.mul(snowDrifts.broad)).mul(snowDrifts.broadShare)).mul(1 - snowDrifts.edge).toVar();
    snowed.assign(smoothstep(drift, drift.add(snowDrifts.edge), snowDepth(graph, normal)));
    if (tracks !== undefined) snowed.mulAssign(float(1).sub(tracks.trodden().mul(snowLook.trodden)));
  });
  diffuseColor.rgb.assign(mix(diffuseColor.rgb, select(k.snowRelief.greaterThan(0), snowColour(lies.w), vec3(...snowLook.colour)), snowed).mul(snowShade));
}

/** The normal a patch reads from a map in its own way, by its node material: snow lies over it as over three's own. */
const MAP_NORMALS = new WeakMap<NodeMaterial, Node<"vec3">>();
/** By tagged node material, what other patches lay over its colour before its class tints and wets that. */
const LAID_COLOURS = new WeakMap<NodeMaterial, ((builder: NodeBuilder) => void)[]>();

/** `lay` changes `diffuseColor` as the map's colour, under the tint and the wet of the material's class if it is tagged, whichever patch came first. */
export function layMapColour(node: NodeMaterial, lay: (builder: NodeBuilder) => void): void {
  const laid = LAID_COLOURS.get(node);
  if (laid !== undefined) {
    laid.push(lay);
    return;
  }
  const stock = node.setupDiffuseColor.bind(node);
  node.setupDiffuseColor = (builder) => {
    stock(builder);
    lay(builder);
  };
}

/** `node`'s relief is `normal` (view space), under whatever its class and the snow make of it if its material is tagged, whichever patch came first. */
export function layMapNormal(node: NodeMaterial, normal: Node<"vec3">): void {
  MAP_NORMALS.set(node, normal);
  if (!LAID_COLOURS.has(node)) node.normalNode = normal;
}

/** The grain's perturbed normal plus the detail map's tilt (no normal map of its own), or, with one, the family's share of its relief. */
function surfaceNormal(graph: SurfaceGraph, tag: Tag, before: Node<"vec3">): Node<"vec3"> {
  const { k, pick } = graph;
  if (tag.hasNormalMap) {
    return select(graph.family.equal(graph.ownFamily), before, normalize(mix(plainNormal(tag), before, pick("relief"))));
  }
  const freq = pick("freq");
  const q0 = dFdx(positionView);
  const q1 = dFdy(positionView);
  const fade = float(1).sub(smoothstep(SURFACE_CONSTANTS.grainFadeFrom, SURFACE_CONSTANTS.grainFadeTo, length(q0).mul(freq)));
  const height = latticeNoise(graph.point.mul(freq)).mul(pick("slope")).mul(k.strength).div(freq).mul(fade);
  const bumped = perturbedNormal(before, vec2(dFdx(height), dFdy(height)), tag.frontOnly);
  const tilt = graph.detail.rg.mul(2).sub(1).mul(pick("normal")).mul(k.strength);
  const tangentNormal = vec3(tilt, sqrt(max(float(1).sub(dot(tilt, tilt)), MIN_TANGENT_Z)));
  const grained = normalize(frameNormal(q0, q1, graph.detailDx, graph.detailDy, bumped, tangentNormal));
  return select(k.grain.greaterThan(0), grained, before);
}

/** `shaped` under the snow's own relief, or without that with its grain filled by the snow on it, as deep as it lies: the drifts are not asked, since a normal may be wanted before the colour is. */
function snowedNormal(graph: SurfaceGraph, tag: Tag, shaped: Node<"vec3">, relief: Node<"vec4">): Node<"vec3"> {
  const normal = snowBed(tag).toVar();
  const bare = shaped.toVar();
  const { snow, snowRelief } = graph.k;
  const lies = relief.toVar();
  // Weighed, not chosen by the pixel: the grain's screen steps may sit in no branch a quad's lanes could split.
  const filled = snowDepth(graph, normal).mul(SURFACE_CONSTANTS.snowLook.fills).mul(step(snowRelief, 0));
  return select(snow.greaterThan(0), normalize(mix(mix(bare, normal, filled), snowNormal(normalize(normal), lies.xy), lies.z)), bare);
}

/** Scales the specular the lights give by the family's shares, after the lights and the environment are in (`lights_fragment_end` of the GLSL). */
function scaleSpecular(builder: unknown, graph: SurfaceGraph, roughness: Node<"float">, wet: Node<"float">): void {
  if (!isLightingBuilder(builder)) throw new Error("the lighting builder carries no reflected light");
  const { k, pick } = graph;
  const share = (kept: Node<"float">) => max(float(1).add(kept.sub(1).mul(k.strength)), 0);
  const glossy = float(1).sub(smoothstep(SURFACE_CONSTANTS.glossFrom, SURFACE_CONSTANTS.glossTo, roughness));
  const envShare = mix(mix(pick("env"), float(1), glossy), float(1), wet);
  const { reflectedLight } = builder.context;
  reflectedLight.directSpecular.mulAssign(share(pick("direct")));
  reflectedLight.indirectSpecular.mulAssign(share(envShare).mul(float(1).sub(snowed.mul(SURFACE_CONSTANTS.snowLook.dulls))));
}

/**
 * `tagMaterial`'s node-graph form: the same family tables, detail, wet, grain and specular shares as its GLSL, on the node material three builds
 * from a tagged standard material. A tagged material sets no roughness, metalness or normal node of its own, so these replace the material's own.
 */
function tagMaterialNodes(node: NodeMaterial, source: THREE.Material): void {
  const tag = tagOf(source);
  if (tag === null || !(node instanceof MeshStandardNodeMaterial) || !(source instanceof THREE.MeshStandardMaterial)) return;
  const graph = surfaceGraph(tag);
  const wet = wetness(graph);
  const sheen = wet.mul(graph.sheenShare);
  const dryRoughness = graph.dryRoughness(materialRoughness);
  const { snowLook } = SURFACE_CONSTANTS;
  const bareRoughness = mix(dryRoughness, min(dryRoughness, mix(float(SURFACE_CONSTANTS.wetRoughness), float(SURFACE_CONSTANTS.iceRoughness), graph.k.ice)), sheen);
  // The tracks' keeper may come after this patch: asked for when the graph is built.
  const relief = once(() => reliefOf(graph, tag, SNOW_TRACKS.get(node)));
  const roughness = mix(bareRoughness, mix(float(snowLook.roughness), float(SNOW_SHADE.packedRoughness), Fn(() => max(snowTone.x, relief().w))()), snowed);
  const colorFactor = graph.tint.mul(float(1).sub(graph.pick("dark").mul(wet)));
  const stockDiffuse = node.setupDiffuseColor.bind(node);
  const laid: ((builder: NodeBuilder) => void)[] = [];
  LAID_COLOURS.set(node, laid);
  node.setupDiffuseColor = (builder) => {
    stockDiffuse(builder);
    for (const lay of laid) lay(builder);
    diffuseColor.rgb.mulAssign(colorFactor);
  };
  // Not with the colour: a patch made later may still replace that (the sidewalk's bricks).
  const stockVariants = node.setupVariants.bind(node);
  node.setupVariants = (builder) => {
    layIceAndSnow(graph, tag, wet, relief(), SNOW_TRACKS.get(node));
    // A photograph's occlusion is of the ground's own cracks, and three has taken it by now: snow over them fills them.
    if (source.aoMap !== null) ambientOcclusion.assign(mix(ambientOcclusion, float(1), snowed));
    stockVariants(builder);
  };
  node.roughnessNode = roughness;
  node.metalnessNode = materialMetalness.mul(float(1).sub(wet)).mul(float(1).sub(snowed));
  // A map's own normal may be laid after this patch too; it is read before anything is chosen by the pixel.
  node.normalNode = Fn(() => snowedNormal(graph, tag, surfaceNormal(graph, tag, (MAP_NORMALS.get(node) ?? normalBeforeGrain()).toVar()), relief()))();
  const stockModel = node.setupLightingModel.bind(node);
  node.setupLightingModel = () => {
    const model = stockModel();
    const stockStart = model.start.bind(model);
    model.start = (builder) => {
      stockStart(builder);
      scaleSpecular(builder, graph, roughness, sheen);
    };
    return model;
  };
}

/** Gives `tagMaterial` its node graph; called when the WebGPU path boots. */
export function provideSurfaceNodes(): void {
  SURFACE_NODE_PATCH.provide(tagMaterialNodes);
}
