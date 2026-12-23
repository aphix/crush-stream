import type * as THREE from "three";
import type MRTNode from "three/src/nodes/core/MRTNode.js";
import type { WebGPURenderer } from "three/webgpu";
import { finishOn } from "../vehicle/car-finish.ts";
import { isDressed } from "./ultra/ultra-patch.ts";

/** three's record of one draw: the object in its material as one pass draws it, with its shader, its buffers and its GPU pipeline. */
type DrawRecord = {
  object: THREE.Object3D;
  material: THREE.Material;
  scene: THREE.Scene;
  camera: THREE.Camera;
  lightsNode: object;
  context: { textures: readonly THREE.Texture[] | null };
  clippingContext: object | null;
  drawRange: object | null;
  group: object | null;
  getChainArray(): object[];
};
/** The records by pass name, each found by its object, material, context and lights. */
type Chains = Record<string, { get(keys: object[]): DrawRecord | undefined }>;
type Get = (object: THREE.Object3D, material: THREE.Material, scene: THREE.Scene, camera: THREE.Camera, lightsNode: object, context: object, clippingContext: object | null, passId?: string) => DrawRecord;
type Updates = { updateForRender(drawn: DrawRecord): void };
/** The parts of three's renderer that make and keep a draw's record. */
type Internals = {
  _objects: { _chainMaps: Chains; _renderObjects: ReadonlySet<DrawRecord>; get: Get };
  _geometries: Updates;
  _nodes: Updates & { getForRenderAsync(drawn: DrawRecord, pause: () => Promise<void>): Promise<unknown> };
  _bindings: Updates;
  _pipelines: { getForRender(drawn: DrawRecord, pending: Promise<unknown>[]): unknown };
  _currentRenderContext: object | null;
};

const PARTS = ["_objects", "_geometries", "_nodes", "_bindings", "_pipelines"];
const isInternals = (renderer: object): renderer is Internals => PARTS.every((part) => Reflect.get(renderer, part) instanceof Object) && Reflect.get(Reflect.get(renderer, PARTS[0]!), "_renderObjects") instanceof Set;

/** Puts on a material the other look a change of FX tier would give it, and returns how to take it off; null for a material that has one look. */
export type OtherLook = (material: THREE.Material) => (() => void) | null;

/** The looks a material can be in: the car finish on or off, Ultra's photographs on or off. */
const LOOKS = 4;

function lookOf(material: THREE.Material): number {
  return (finishOn(material) ? 1 : 0) + (isDressed(material) ? 2 : 0);
}

/** Every object of `scene`, a parked one too (`ParkingScene.traverse`). */
function objectsIn(scene: THREE.Scene): ReadonlySet<THREE.Object3D> {
  const objects = new Set<THREE.Object3D>();
  scene.traverse((object) => objects.add(object));
  return objects;
}

/** Main-thread ms of building before the page gets a frame, as three's own compile takes (`_compileYieldInterval`). */
const STEP_MS = 8;

/** Where a pass of the scene draws: its target, and its outputs when it has more than one. */
type PassTarget = { target: THREE.RenderTarget; mrt: MRTNode | null };
/** A draw's record and the name of the pass it is kept under. */
type Drawn = { record: DrawRecord; pass: string };

/**
 * Keeps a draw's record for every look its material has worn. three keeps one a draw: when the material's program key changes it throws away the shader and the pipeline and builds the new look's in the frame
 * that draws it, and builds the first again on the way back, where its WebGL renderer keeps every program a material has had. A switch of FX tier froze the game for half a second.
 */
export class LookChains {
  private readonly renderer: WebGPURenderer;
  private readonly inner: Internals;
  private readonly chains: readonly Chains[];
  /** Per material, how much of its version `buildOthers` itself added. */
  private readonly flips = new WeakMap<THREE.Material, number>();
  /** Per record, its material's version (less `flips`) when the other look was built beside it. */
  private readonly builtAt = new WeakMap<DrawRecord, number>();

  constructor(renderer: WebGPURenderer) {
    const inner: object = renderer;
    if (!isInternals(inner)) throw new Error("three's renderer no longer keeps its draws' records in _objects");
    this.renderer = renderer;
    this.inner = inner;
    const store = inner._objects;
    const chains = Array.from({ length: LOOKS }, (_, look): Chains => (look === 0 ? store._chainMaps : {}));
    this.chains = chains;
    const get = store.get;
    store.get = (object, material, scene, camera, lightsNode, context, clippingContext, passId) => {
      store._chainMaps = chains[lookOf(material)]!;
      return get.call(store, object, material, scene, camera, lightsNode, context, clippingContext, passId);
    };
    // three's compile gives frames the page between the stages of one shader's build, which reads the live material: a tier switched there would leave a shader half of each look, kept for good.
    const { _nodes: nodes } = inner;
    const build = nodes.getForRenderAsync;
    nodes.getForRenderAsync = (drawn) => build.call(nodes, drawn, () => Promise.resolve());
  }

  /**
   * Builds the record of the `other` look of each draw of `scene` into `into`, while the frames go on drawing the look worn: the look is on only while its records are built, never across an await.
   * A draw whose other look was built already and whose material has not changed since is passed over, and so is one whose object has left the scene:
   * a thrown-away car's draws stay listed while a material they share lives, and building one would send its freed geometry to the GPU again, for good.
   * `step` runs between two stretches of building and says whether to go on. Resolves when the pipelines are ready.
   */
  async buildOthers(scene: THREE.Scene, into: PassTarget, other: OtherLook, step: () => Promise<boolean>): Promise<void> {
    const pending: Promise<unknown>[] = [];
    let since = performance.now();
    let present = objectsIn(scene);
    for (const [material, draws] of this.drawnByMaterial(scene, into.target)) {
      const before = material.version;
      const flipped = this.flips.get(material) ?? 0;
      const missing = draws.filter(({ record }) => present.has(record.object) && this.builtAt.get(record) !== before - flipped && this.nameOf(record) !== undefined);
      const takeOff = missing.length === 0 ? null : other(material);
      if (takeOff === null) continue;
      try {
        for (const drawn of missing) this.build(drawn, into, pending);
      } finally {
        takeOff();
      }
      this.flips.set(material, flipped + material.version - before);
      for (const { record } of missing) this.builtAt.set(record, before - flipped);
      if (performance.now() - since < STEP_MS) continue;
      if (!(await step())) break;
      present = objectsIn(scene);
      since = performance.now();
    }
    await Promise.all(pending);
  }

  /** The draws of `scene` into `target` in the look they wear now, by material. */
  private drawnByMaterial(scene: THREE.Scene, target: THREE.RenderTarget): Map<THREE.Material, Drawn[]> {
    const byMaterial = new Map<THREE.Material, Drawn[]>();
    for (const record of this.inner._objects._renderObjects) {
      if (record.scene !== scene || record.context.textures?.[0] !== target.texture) continue;
      const pass = this.nameOf(record);
      if (pass === undefined) continue;
      const draws = byMaterial.get(record.material);
      if (draws === undefined) byMaterial.set(record.material, [{ record, pass }]);
      else draws.push({ record, pass });
    }
    return byMaterial;
  }

  /** The pass `record` is kept under in the look its material wears; undefined for one let go, or of a look its material has off. */
  private nameOf(record: DrawRecord): string | undefined {
    const keys = record.getChainArray();
    return Object.entries(this.chains[lookOf(record.material)]!).find(([, chain]) => chain.get(keys) === record)?.[0];
  }

  /** The record of `record`'s draw in the look its material wears now, made as three's own compile makes one. What runs before and after a draw (a shadow's render, last frame's matrices) is left out: nothing is drawn. */
  private build({ record: drawn, pass }: Drawn, { target, mrt }: PassTarget, pending: Promise<unknown>[]): void {
    const { renderer, inner } = this;
    const was = { target: renderer.getRenderTarget(), mrt: renderer.getMRT(), context: inner._currentRenderContext };
    renderer.setRenderTarget(target);
    renderer.setMRT(mrt);
    inner._currentRenderContext = drawn.context;
    try {
      const made = inner._objects.get(drawn.object, drawn.material, drawn.scene, drawn.camera, drawn.lightsNode, drawn.context, drawn.clippingContext, pass);
      made.drawRange = drawn.drawRange;
      made.group = drawn.group;
      inner._geometries.updateForRender(made);
      inner._nodes.updateForRender(made);
      inner._bindings.updateForRender(made);
      inner._pipelines.getForRender(made, pending);
    } finally {
      inner._currentRenderContext = was.context;
      renderer.setRenderTarget(was.target);
      renderer.setMRT(was.mrt);
    }
  }
}
