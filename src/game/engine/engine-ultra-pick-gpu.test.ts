import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import * as THREE from "three";
import type { WebGPURenderer } from "three/webgpu";
import "../kernel/rapier-node.test-util.ts";
import { HudStore } from "../hud/hud-store.ts";
import { GpuFrame } from "../present/gpu-frame.ts";
import { tagSurface } from "../present/ultra/surface-tag.ts";
import { Ultra } from "../present/ultra/ultra.ts";
import { ULTRA_REPEAT } from "../present/ultra/ultra-patch.ts";
import { shaderRenderer } from "../present/wgsl-build.test-util.ts";
import { CrashEngine } from "./engine.ts";
import { element, stubBrowser } from "./engine-headless.test-util.ts";

/** What the scene wore when the renderer was asked to compile it. */
type Compiled = { sky: boolean; photographs: boolean };

stubBrowser();

/** A WebGPU renderer that draws and compiles nothing, and says what the scene wore at each compile. */
function silentRenderer(compiled: Compiled[], seen: () => Compiled): WebGPURenderer {
  const silent = {
    setSize() {},
    setPixelRatio() {},
    getDrawingBufferSize: (size: THREE.Vector2) => size.set(64, 64),
    getPixelRatio: () => 1,
    render() {},
    resolveTimestampsAsync: () => Promise.resolve(),
    compileAsync: async () => void compiled.push(seen()),
  };
  return Object.assign(shaderRenderer(element()), silent);
}

/** Images stood in for by empty compressed textures, and the sky by a bare one: the pick's code runs, its downloads do not. */
function standInImages(sky: THREE.Texture): void {
  const photo = () => new THREE.CompressedTexture([], 4, 4);
  const set = () => ({ diff: photo(), nor: photo(), arm: photo(), gain: new THREE.Color(1, 1, 1) });
  vi.spyOn(Ultra, "create").mockImplementation(async (host) => Reflect.construct(Ultra, [host, sky, { asphalt: set(), concrete: set(), ground: set() }]));
}

describe("given a page drawing with WebGPU, and Ultra's images stood in for by textures that load at once", () => {
  const sky = new THREE.Texture();
  const compiled: Compiled[] = [];
  const asphalt = new THREE.MeshStandardMaterial({ map: tagSurface(new THREE.CanvasTexture(element()), "asphalt", 4) });
  let engine: CrashEngine;

  beforeAll(async () => {
    standInImages(sky);
    const worn = (): Compiled => ({ sky: engine["scene"].environment === sky, photographs: asphalt.userData[ULTRA_REPEAT] !== undefined });
    const frame = new GpuFrame(() => ({ render() {}, setFraction() {}, dispose() {} }));
    engine = new CrashEngine(element(), new HudStore(), element(), { renderer: silentRenderer(compiled, worn), frame, adapterName: "stub", onLost() {} });
    await engine.ready;
    engine["scene"].add(new THREE.Mesh(new THREE.PlaneGeometry(1, 1), asphalt));
    compiled.length = 0;
  });

  afterAll(() => vi.restoreAllMocks());

  // mutation: sed -i 's/^    this.ultraLoad ??= fetchUltra(/    if (this.webgpu !== null) return Promise.resolve(false);\n    this.ultraLoad ??= fetchUltra(/' src/game/engine/engine-input.ts
  it("when Ultra is picked, then it loads, its look is compiled for the renderer, and the tier switches to Ultra", async () => {
    await engine.setFxTier("ultra");
    expect(engine["cine"].tier, "tier").toBe("ultra");
    expect(compiled.some((seen) => seen.sky && seen.photographs), "a compile with the sky and the photographs worn").toBe(true);
    expect(engine["scene"].environment, "environment").toBe(sky);
  });

  // mutation: sed -i 's/^    scene.environment = this.envUnder;/    scene.environment = this.env;/' src/game/present/ultra/ultra.ts
  it("when another tier is picked, then Ultra is taken off: the surface has its own map and the sky is no longer the environment", async () => {
    await engine.setFxTier("high");
    expect(engine["cine"].tier, "tier").toBe("high");
    expect(engine["scene"].environment, "environment").not.toBe(sky);
    expect(asphalt.map, "the surface's own map").not.toBeInstanceOf(THREE.CompressedTexture);
  });
});
