import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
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

/** What the scene wore when the frame was asked to compile it. */
type Compiled = { sky: boolean; photographs: boolean };

stubBrowser();

/** A WebGPU renderer that draws and compiles nothing. */
function silentRenderer(): WebGPURenderer {
  const silent = {
    setSize() {},
    setPixelRatio() {},
    getDrawingBufferSize: (size: THREE.Vector2) => size.set(64, 64),
    getPixelRatio: () => 1,
    render() {},
    resolveTimestampsAsync: () => Promise.resolve(),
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
  const worn = (): Compiled => ({ sky: engine["scene"].environment === sky, photographs: asphalt.userData[ULTRA_REPEAT] !== undefined });
  const pipeline = { render() {}, setFraction() {}, setPost() {}, reset() {}, dispose() {}, compile: async () => void compiled.push(worn()) };
  const frame = new GpuFrame(() => pipeline);
  let engine: CrashEngine;

  beforeAll(async () => {
    engine = new CrashEngine(element(), new HudStore(), element(), { renderer: silentRenderer(), frame, adapterName: "stub", timed: false, onLost() {}, prefilter: (equirect) => equirect });
    await engine.ready;
    engine["scene"].add(new THREE.Mesh(new THREE.PlaneGeometry(1, 1), asphalt));
    compiled.length = 0;
  });

  // The config restores spies before each row, so the stand-in is made for each, not once.
  beforeEach(() => standInImages(sky));

  afterAll(() => vi.restoreAllMocks());

  it("when Ultra is picked, then it loads, its look is compiled for the renderer, and the tier switches to Ultra", async () => {
    await engine.setFxTier("ultra");
    expect(engine["cine"].tier, "tier").toBe("ultra");
    expect(compiled.some((seen) => seen.sky && seen.photographs), "a compile with the sky and the photographs worn").toBe(true);
    expect(engine["scene"].environment, "environment").toBe(sky);
  });

  it("when another tier is picked, then Ultra is taken off: the surface has its own map and the sky is no longer the environment", async () => {
    await engine.setFxTier("high");
    expect(engine["cine"].tier, "tier").toBe("high");
    expect(engine["scene"].environment, "environment").not.toBe(sky);
    expect(asphalt.map, "the surface's own map").not.toBeInstanceOf(THREE.CompressedTexture);
  });

  it("when the cars move between two upscaled frames, each drawn in a main and a shadow pass, then their lamps and their trim know where the first frame drew them", () => {
    const moved = 2;
    const scene = engine["scene"];
    vi.spyOn(pipeline, "render").mockImplementation(() => {
      scene.updateMatrixWorld();
      for (let pass = 0; pass < 2; pass++) Reflect.apply(scene.onBeforeRender, scene, []);
    });
    frame.setRender(true, 0.5);
    frame.draw(scene, engine["camera"]);
    for (const car of engine["live"]()) car.group.position.x += moved;
    frame.draw(scene, engine["camera"]);
    /** The first seat's x: element 12 of its matrix, which starts the texture. */
    const placeOf = (seats: THREE.DataTexture): number => seats.image.data![12]!;
    for (const [name, draw] of [["lamps", engine["lampBatch"].draw], ["trim", engine["partBatch"].styled]] as const) {
      expect(draw.count, `control: ${name} drawn`).toBeGreaterThan(0);
      expect(placeOf(draw.texture) - placeOf(draw["lastTexture"]()), `${name}: moved since the frame before (m)`).toBeCloseTo(moved, 3);
    }
  });
});
