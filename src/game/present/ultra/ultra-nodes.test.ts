import { afterEach, beforeAll, describe, expect, it } from "vitest";
import * as THREE from "three";
import { element, stubBrowser } from "../../engine/engine-headless.test-util.ts";
import { must } from "../../kernel/must.test-util.ts";
import { dressPaving } from "../ground-relief.ts";
import { provideNodePatches } from "../node-patches.ts";
import { installNodePatches } from "../webgpu-boot.ts";
import { buildShader, shaderRenderer } from "../wgsl-build.test-util.ts";
import { tagSurface } from "./surface-tag.ts";
import { Ultra } from "./ultra.ts";
import { patchUltraSurface, ULTRA_REPEAT, ULTRA_SAVED } from "./ultra-patch.ts";

stubBrowser();

beforeAll(provideNodePatches);

/** A one-texel linear-filtered texture: the stand-in a map slot holds. */
function texel(): THREE.DataTexture {
  const texture = new THREE.DataTexture(new Uint8Array(4), 1, 1);
  texture.minFilter = texture.magFilter = THREE.LinearFilter;
  return texture;
}

/** A surface that has the four photographs' slots filled, dressed (tiling `repeat`) or not, on a sidewalk slab's ground uv or not. */
function surface(dressed: boolean, repeat: number, paving = false): THREE.MeshStandardMaterial {
  const material = new THREE.MeshStandardMaterial({ map: texel(), normalMap: texel(), aoMap: texel(), roughnessMap: texel() });
  if (paving) dressPaving(material);
  if (dressed) {
    material.userData[ULTRA_SAVED] = {};
    material.userData[ULTRA_REPEAT] = repeat;
  }
  patchUltraSurface(material);
  return material;
}

/** The fragment shader the WebGPU renderer builds for `material`. */
function fragmentOf(material: THREE.MeshStandardMaterial): string {
  const renderer = shaderRenderer(element());
  installNodePatches(renderer.library);
  const node = renderer.library.fromMaterial(material);
  must(node !== null, "the material has a node form");
  return buildShader(renderer, new THREE.Mesh(new THREE.PlaneGeometry(1, 1), material), node).fragment;
}

/** How many texture reads in `wgsl` have their uv multiplied by a uniform vec2 (the tiling). */
function tiledReads(wgsl: string): number {
  return wgsl.split("\n").filter((line) => line.includes("textureSample") && /\* vec2<f32>\( object\.nodeUniform\d+ \) \)/.test(line)).length;
}

describe("given a surface Ultra dresses, on the WebGPU path", () => {
  // mutation: sed -i '/^  if (!isDressed(source)) return;/d' src/game/present/ultra/ultra-nodes.ts
  it("when it is built undressed, then no texture read is tiled, and dressed, then all three (colour, normals, occlusion and roughness share one) are", () => {
    expect(tiledReads(fragmentOf(surface(false, 1.5))), "undressed").toBe(0);
    expect(tiledReads(fragmentOf(surface(true, 1.5))), "dressed").toBe(3);
  });

  // mutation: sed -i 's/"vec2").mul(repeat);/"vec2");/' src/game/present/ultra/ultra-nodes.ts
  it("when a sidewalk slab is dressed, then the tiling multiplies the ground point its own graph maps the photographs by", () => {
    const wgsl = fragmentOf(surface(true, 1.5, true));
    expect(tiledReads(wgsl), "tiled reads").toBe(3);
    expect(wgsl, "over the slab's ground uv").toMatch(/nodeVarying\d+\.xy \* vec2<f32>\( object\.nodeUniform\d+ \)/);
  });

  // mutation: sed -i 's/materialProperty(`userData.[^`]*`, "float")/Number(source.userData[ULTRA_REPEAT])/' src/game/present/ultra/ultra-nodes.ts
  it("when two dressed surfaces tile differently, then they build one shader, each reading its own tiling", () => {
    expect(fragmentOf(surface(true, 3))).toBe(fragmentOf(surface(true, 1.5)));
  });

  // mutation: sed -i 's/(isDressed(material) ? `${previous()}|ultra-surface` : previous())/previous()/' src/game/present/ultra/ultra-patch.ts
  it("when its program key is read dressed and undressed, then only the dressed one carries the Ultra mark, so the two never share a shader", () => {
    const material = surface(true, 1.5);
    expect(material.customProgramCacheKey(), "dressed").toContain("|ultra-surface");
    delete material.userData[ULTRA_SAVED];
    expect(material.customProgramCacheKey(), "undressed").not.toContain("|ultra-surface");
  });
});

describe("given Ultra on a WebGPU renderer and an asphalt surface 4 m to a UV unit", () => {
  const photo = () => new THREE.CompressedTexture([], 4, 4);
  const set = () => ({ diff: photo(), nor: photo(), arm: photo(), gain: new THREE.Color(1, 1, 1) });
  const sets = { asphalt: set(), concrete: set(), ground: set() };
  const sky = new THREE.Texture();
  const scene = new THREE.Scene();
  const sun = new THREE.DirectionalLight();
  const host = { renderer: shaderRenderer(element()), scene, stage: { sun, envGain: 1, envIntensity: 1, setUltraShadow() {} }, queueWarm() {}, alive: () => true, phone: false };
  const made: unknown = Reflect.construct(Ultra, [host, sky, sets]);
  must(made instanceof Ultra, "an Ultra was made");
  const ultra = made;
  const plain = tagSurface(new THREE.CanvasTexture(element()), "asphalt", 4);
  const material = new THREE.MeshStandardMaterial({ map: plain });
  scene.add(new THREE.Mesh(new THREE.PlaneGeometry(1, 1), material));
  afterEach(() => ultra.wear(false));

  // mutation: sed -i '/^    if (this.gpu) return { diff: set.diff, nor: set.nor, arm: set.arm, repeat };/d' src/game/present/ultra/ultra.ts
  it("when Ultra is worn, then the surface reads the set's own photographs (one GPU texture each, no clone) and the sky is the environment", () => {
    ultra.wear(true);
    expect(material.map, "colour").toBe(sets.asphalt.diff);
    expect(material.normalMap, "normals").toBe(sets.asphalt.nor);
    expect(material.aoMap, "occlusion").toBe(sets.asphalt.arm);
    expect(material.roughnessMap, "roughness").toBe(sets.asphalt.arm);
    expect(scene.environment, "environment").toBe(sky);
  });

  // mutation: sed -i '/^      m.userData\[ULTRA_REPEAT\] = t.repeat;/d' src/game/present/ultra/ultra.ts
  it("when it is worn, then the surface tiles its graph 4 m over the photograph's 2.08 m and has the Ultra program key", () => {
    ultra.wear(true);
    expect(material.userData[ULTRA_REPEAT], "tiles to a UV unit").toBeCloseTo(4 / 2.08, 6);
    expect(material.customProgramCacheKey(), "program").toContain("|ultra-surface");
  });

  it("when it is taken off, then the surface has its procedural map back and no Ultra key", () => {
    ultra.wear(true);
    ultra.wear(false);
    expect(material.map, "colour").toBe(plain);
    expect(material.normalMap, "normals").toBe(null);
    expect(scene.environment, "environment").toBe(null);
    expect(material.customProgramCacheKey(), "program").not.toContain("|ultra-surface");
  });
});
