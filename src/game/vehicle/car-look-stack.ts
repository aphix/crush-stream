import { abs, attribute, cross, dFdx, dFdy, diffuseColor, dot, faceDirection, Fn, float, materialEmissive, materialMetalness, materialNormal, materialOpacity, materialRoughness, normalLocal, normalize, positionLocal, positionPrevious, positionView, sign, subBuild, uniform, varying, vec2, vec3, vec4 } from "three/tsl";
import { MeshPhysicalNodeMaterial, MeshStandardNodeMaterial, type Node, type NodeBuilder, type NodeMaterial } from "three/webgpu";
import { wantsLastFrame } from "./node-parts.ts";

/**
 * How a car material's stack of patches composes on one node material. The GLSL hooks each splice text after the same three include
 * (a later hook's text lands before an earlier one's), so the stack runs its layers latest patch first within each stage, and the stages in the
 * order the fragment shader reaches them. Layers are only recorded while the patches apply; the node material's own setup calls run them,
 * after every patch has said what it adds, so a layer may read what a patch applied later contributes (the scratches' weight on the primer's colour).
 */

type Value<T extends string> = Node<T>;
export type Rgb = Value<"vec3">;
export type Scalar = Value<"float">;
type Mapper<T> = (value: T) => T;

type Layer<T> = { readonly rank: number; readonly apply: T };

function inOrder<T>(layers: readonly Layer<T>[]): readonly Layer<T>[] {
  return [...layers].sort((a, b) => b.rank - a.rank);
}

function fold<T>(layers: readonly Layer<Mapper<T>>[], start: T): T {
  let value = start;
  for (const layer of inOrder(layers)) value = layer.apply(value);
  return value;
}

/** What a lighting model's `start` is handed. */
type LightingBuilder = { context: { reflectedLight: { directSpecular: Node<"vec3">; indirectSpecular: Node<"vec3">; indirectDiffuse: Node<"vec3"> } } };

export function isLightingBuilder(builder: unknown): builder is LightingBuilder {
  return typeof builder === "object" && builder !== null && "context" in builder && typeof builder.context === "object" && builder.context !== null && "reflectedLight" in builder.context;
}

/** The clear coat terms a physical lighting model keeps (`clearcoatSpecularDirect` and `...Indirect`), read off it when it has them. */
type CoatTerms = { direct: Node<"vec3">; indirect: Node<"vec3"> };

function coatTermsOf(model: object): CoatTerms | null {
  const direct: unknown = "clearcoatSpecularDirect" in model ? model.clearcoatSpecularDirect : null;
  const indirect: unknown = "clearcoatSpecularIndirect" in model ? model.clearcoatSpecularIndirect : null;
  // Null where the material has no clear coat. The type is not asked: three leaves a variable's `nodeType` null until it builds.
  const isTerm = (value: unknown): value is Node<"vec3"> => typeof value === "object" && value !== null && "isNode" in value;
  return isTerm(direct) && isTerm(indirect) ? { direct, indirect } : null;
}

/** What a patch contributes after the lights and the environment are summed (`lights_fragment_end`): the reflected light and the clear coat's terms. */
type LightsEnd = (builder: LightingBuilder, coat: CoatTerms | null) => void;

/** The values patches share through the stack: each is built at most once, the first time a layer asks. */
type Shared = {
  /** The detail map's bend of the normals (`detailBend`, `detailCoatBend`) and its variance over a pixel, and its cavity. Set by the detail patch. */
  detail: (() => { bend: Rgb; coatBend: Rgb; variance: Scalar; cavity: Scalar }) | null;
  /** The scratches' and dents' terms a paint's primer weighs, and a trim shows. Set by the scratch patch. */
  wear: (() => { lines: Rgb; spatter: Node<"vec4">; dent: Scalar; crease: Scalar }) | null;
  /** The primer patch's weights: what the finish, the scratches and the snow read of it (`holds`: the share that is whole paint, no bare or freshly bent metal, no well and no cabin). Set by the primer patch. */
  primer: (() => { candyW: Scalar; creaseW: Scalar; holds: Scalar }) | null;
};

export class CarLook {
  readonly shared: Shared = { detail: null, wear: null, primer: null };
  /** Whether the node material is a physical one drawing a clear coat. */
  coated = false;
  /** The roughness and metalness the layers settle on, before three adds its geometric roughness: what the environment share reads. */
  roughnessFactor: Scalar = materialRoughness;
  metalnessFactor: Scalar = materialMetalness;
  private patches = 0;
  private readonly memos = new Map<string, unknown>();
  readonly positions: Layer<Mapper<Rgb>>[] = [];
  /** Where last frame put the vertex, from its place at rest: from a patch that keeps last frame's data (the seats' matrices). */
  readonly lastPositions: Layer<Mapper<Rgb>>[] = [];
  readonly normalLocals: Layer<Mapper<Rgb>>[] = [];
  readonly opacities: Layer<Mapper<Scalar>>[] = [];
  readonly mapColours: Layer<Mapper<Rgb>>[] = [];
  readonly colours: Layer<Mapper<Rgb>>[] = [];
  readonly lateColours: Layer<Mapper<Rgb>>[] = [];
  readonly roughnesses: Layer<Mapper<Scalar>>[] = [];
  readonly metalnesses: Layer<Mapper<Scalar>>[] = [];
  readonly emissives: Layer<Mapper<Rgb>>[] = [];
  readonly normals: Layer<Mapper<Rgb>>[] = [];
  readonly coatNormals: Layer<Mapper<Rgb>>[] = [];
  readonly materials: Layer<() => void>[] = [];
  readonly lightsEnds: Layer<LightsEnd>[] = [];
  readonly outputs: Layer<Mapper<Rgb>>[] = [];

  /** The rank of the patch whose builder is running now: patches are applied in the order they were made. */
  beginPatch(): number {
    return this.patches++;
  }

  /** The value `key` names, made by `make` the first time. */
  once<T>(key: string, make: () => T): T {
    if (!this.memos.has(key)) this.memos.set(key, make());
    return this.memos.get(key) as T;
  }

  add<T>(layers: Layer<T>[], rank: number, apply: T): void {
    layers.push({ rank, apply });
  }

  /** The node properties the layers set, before three builds the material. A property no patch touches is left as three made it. */
  composeProperties(node: NodeMaterial): void {
    this.coated = node instanceof MeshPhysicalNodeMaterial && node.useClearcoat;
    if (this.opacities.length > 0) node.opacityNode = fold(this.opacities, materialOpacity);
    if (this.normals.length > 0) node.normalNode = fold(this.normals, normalBeforeLayers());
    if (!(node instanceof MeshStandardNodeMaterial)) return;
    this.roughnessFactor = fold(this.roughnesses, materialRoughness);
    this.metalnessFactor = fold(this.metalnesses, materialMetalness);
    if (this.roughnesses.length > 0) node.roughnessNode = this.roughnessFactor;
    if (this.metalnesses.length > 0) node.metalnessNode = this.metalnessFactor;
    if (this.emissives.length > 0) node.emissiveNode = fold(this.emissives, materialEmissive);
    if (node instanceof MeshPhysicalNodeMaterial && this.coatNormals.length > 0) node.clearcoatNormalNode = fold(this.coatNormals, normalBeforeLayers());
  }

  /** Moves the vertex as the layers say, and last frame's position by `lastPositions` or, with none, to the same place: three moves that one by the mesh's own matrices only, so a layer's shift would read as this frame's motion. */
  runPosition(builder: NodeBuilder): void {
    if (this.positions.length > 0) {
      positionLocal.assign(fold(this.positions, positionLocal));
      if (wantsLastFrame(builder)) positionPrevious.assign(this.lastPositions.length > 0 ? fold(this.lastPositions, positionPrevious) : positionLocal);
    }
    if (this.normalLocals.length > 0) normalLocal.assign(fold(this.normalLocals, normalLocal));
  }

  runColour(): void {
    if (this.mapColours.length + this.colours.length + this.lateColours.length === 0) return;
    diffuseColor.rgb.assign(fold(this.lateColours, fold(this.colours, fold(this.mapColours, diffuseColor.rgb))));
  }

  runMaterial(): void {
    for (const layer of inOrder(this.materials)) layer.apply();
  }

  runLightsEnd(builder: LightingBuilder, model: object): void {
    const coat = coatTermsOf(model);
    for (const layer of inOrder(this.lightsEnds)) layer.apply(builder, coat);
  }

  runOutput(rgb: Rgb): Rgb {
    return fold(this.outputs, rgb);
  }
}

/** `node` typed as the `type` node it is: three's typings give some of its own nodes (the output, a sub-build) a broader type than they hold, and a node's type is only known once it builds. */
export function asNode<T extends "float" | "int" | "uint" | "bool" | "vec2" | "vec3" | "vec4">(node: Node, _type: T): Node<T> {
  return node as unknown as Node<T>;
}

/** The view-space normal before any of the stack's layers touch it: what three's own normal setup gives. */
export function normalBeforeLayers(): Rgb {
  return asNode(subBuild(materialNormal, "NORMAL", "vec3"), "vec3");
}

const looks = new WeakMap<NodeMaterial, CarLook>();

/** The stack of `node`, installed on its first use: the wrappers that run its layers in three's setup calls. */
export function carLookOf(node: NodeMaterial): CarLook {
  const known = looks.get(node);
  if (known !== undefined) return known;
  const look = new CarLook();
  looks.set(node, look);
  const stockSetup = node.setup.bind(node);
  node.setup = (builder) => {
    look.composeProperties(node);
    stockSetup(builder);
  };
  const stockPosition = node.setupPosition.bind(node);
  node.setupPosition = (builder) => {
    look.runPosition(builder);
    return stockPosition(builder);
  };
  const stockDiffuse = node.setupDiffuseColor.bind(node);
  node.setupDiffuseColor = (builder) => {
    stockDiffuse(builder);
    look.runColour();
  };
  const stockVariants = node.setupVariants.bind(node);
  node.setupVariants = (builder) => {
    stockVariants(builder);
    look.runMaterial();
  };
  const stockModel = node.setupLightingModel.bind(node);
  node.setupLightingModel = () => {
    const model = stockModel();
    if (model === undefined || model === null) return model;
    const stockStart = model.start.bind(model);
    model.start = (startBuilder) => {
      stockStart(startBuilder);
      if (!isLightingBuilder(startBuilder)) throw new Error("the lighting builder carries no reflected light");
      look.runLightsEnd(startBuilder, model);
    };
    return model;
  };
  const stockOutput = node.setupOutput.bind(node);
  node.setupOutput = (builder, output) => {
    if (look.outputs.length === 0) return stockOutput(builder, output);
    const lit = asNode(output, "vec4");
    return stockOutput(builder, vec4(look.runOutput(lit.rgb), lit.a));
  };
  return look;
}

/**
 * The mesh's attribute `name` as an interpolated varying, or 0 where the geometry has none (an unbound attribute reads 0 in WebGL). That 0 is a variable: a sum of literals round a `smoothstep` has no
 * type for Firefox, which refuses the shader and leaves the mesh undrawn.
 */
export function geometryFloat(name: string): Scalar {
  return Fn((builder) => (builder.geometry.hasAttribute(name) ? varying(attribute(name, "float")) : float(0).toVar()))();
}

export function geometryVec2(name: string): Value<"vec2"> {
  return Fn((builder) => (builder.geometry.hasAttribute(name) ? varying(attribute(name, "vec2")) : vec2(0)))();
}

export function geometryVec3(name: string): Rgb {
  return Fn((builder) => (builder.geometry.hasAttribute(name) ? varying(attribute(name, "vec3")) : vec3(0)))();
}

/** The mesh's attribute `name` as the vertex stage reads it (a value to compute with before interpolating), or 0 where the geometry has none. */
export function vertexFloat(name: string): Scalar {
  return Fn((builder) => (builder.geometry.hasAttribute(name) ? attribute(name, "float") : float(0)))();
}

export function vertexVec4(name: string): Value<"vec4"> {
  return Fn((builder) => (builder.geometry.hasAttribute(name) ? attribute(name, "vec4") : vec4(0)))();
}

/** A uniform that reads `source.value` every frame: the engine's shared knobs (`MATERIAL_STRENGTH`, ...) move without a rebuild. */
export function followed(source: { value: number }): Scalar {
  const follower = uniform(source.value);
  follower.onFrameUpdate(() => {
    follower.value = source.value;
  });
  return follower;
}

/** Mikkelsen's screen-space bump on the view-space `surface`: `slope` is the height's steps over one pixel right and down (three's `perturbNormalArb`, un-normalised surface steps). */
export function perturbedNormal(surface: Rgb, slope: Value<"vec2">): Rgb {
  const stepX = dFdx(positionView);
  const stepY = dFdy(positionView);
  const crossY = cross(stepY, surface);
  const crossX = cross(surface, stepX);
  const determinant = dot(stepX, crossY).mul(faceDirection);
  const gradient = sign(determinant).mul(slope.x.mul(crossY).add(slope.y.mul(crossX)));
  return normalize(abs(determinant).mul(surface).sub(gradient));
}
