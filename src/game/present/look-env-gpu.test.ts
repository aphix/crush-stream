import { describe, expect, it, vi } from "vitest";
import { createHash } from "node:crypto";
import { readFile } from "node:fs/promises";
import * as THREE from "three";
import { HDRLoader } from "three/addons/loaders/HDRLoader.js";
import { element, stubBrowser } from "../engine/engine-headless.test-util.ts";
import { PageWorker } from "../engine/page-worker.test-util.ts";
import { standInRenderer } from "./gpu-device.test-util.ts";
import { environmentPrefilter, loadHdrEnvGpu } from "./look-env-gpu.ts";
import { STUDIO_ENV_URL } from "./look-env.ts";
import { shaderRenderer } from "./wgsl-build.test-util.ts";

const PUBLIC = new URL("../../../public/", import.meta.url);

stubBrowser();
Object.assign(globalThis, {
  Worker: PageWorker,
  fetch: async (url: string) => new Response(await readFile(new URL(url.slice(1), PUBLIC))),
});

const sha1 = (px: Uint16Array): string => createHash("sha1").update(px).digest("hex");

/** A small equirect as the daylight's are made. */
function equirect(): THREE.DataTexture {
  const texture = new THREE.DataTexture(new Uint16Array(64 * 32 * 4), 64, 32, THREE.RGBAFormat, THREE.HalfFloatType);
  texture.mapping = THREE.EquirectangularReflectionMapping;
  texture.needsUpdate = true;
  return texture;
}

describe("given the WebGPU renderer's prefilter for the outdoor environments", () => {
  it("when the day's and then the night's are prefiltered, then each is a texture of its own and the night's builds no shader", async () => {
    const { renderer } = await standInRenderer();
    const prefilter = environmentPrefilter(renderer);
    const builds = vi.spyOn(Object(renderer.backend), "createNodeBuilder");
    const day = prefilter(equirect());
    expect(builds.mock.calls.length, "control: shaders built for the day's").toBeGreaterThan(0);
    builds.mockClear();
    const night = prefilter(equirect());
    expect(night, "the night's").not.toBe(day);
    expect(builds.mock.calls.length, "shaders built for the night's").toBe(0);
  });
});

/** The file's pixels as `look-env.test.ts` reads them: HDRLoader's rows reversed (it stores them bottom first). */
function uprightPixels(file: Buffer): string {
  const { data, width, height } = new HDRLoader().parse(new Uint8Array(file).buffer);
  if (!(data instanceof Uint16Array) || width === undefined || height === undefined) throw new Error("HDRLoader answered no half-float pixels");
  const stride = width * 4;
  const upright = new Uint16Array(data.length);
  for (let row = 0; row < height; row++) upright.set(data.subarray((height - 1 - row) * stride, (height - row) * stride), row * stride);
  return sha1(upright);
}

/** A generator that writes down what it was asked to prefilter and answers a texture of its own. */
function recordingGenerator(asked: { pixels: string; mapping: number; flipY: boolean; disposed: boolean }[]) {
  const answer = new THREE.Texture();
  return () => ({
    fromEquirectangular(equirect: THREE.Texture) {
      const pixels = equirect instanceof THREE.DataTexture ? equirect.image.data : null;
      asked.push({ pixels: pixels instanceof Uint16Array ? sha1(pixels) : "not half floats", mapping: equirect.mapping, flipY: equirect.flipY, disposed: false });
      return { texture: answer };
    },
    dispose() {
      for (const entry of asked) entry.disposed = true;
    },
  });
}

describe("given the studio environment's RGBE file and a WebGPU renderer", () => {
  it("when the page loads it, then the generator prefilters the file's decoded pixels, rows top first, as an equirectangular reflection map, and answers its texture", async () => {
    const want = uprightPixels(await readFile(new URL(STUDIO_ENV_URL.slice(1), PUBLIC)));
    const asked: { pixels: string; mapping: number; flipY: boolean; disposed: boolean }[] = [];
    const made = recordingGenerator(asked);
    const env = await loadHdrEnvGpu(shaderRenderer(element()), () => true, made);
    expect(env, "an environment came back").toBeInstanceOf(THREE.Texture);
    expect(asked, "one prefilter").toHaveLength(1);
    expect(asked[0]!.pixels, "pixels prefiltered").toBe(want);
    expect(asked[0]!.mapping, "mapping").toBe(THREE.EquirectangularReflectionMapping);
    expect(asked[0]!.flipY, "rows are not flipped on upload").toBe(false);
    expect(asked[0]!.disposed, "the generator is let go").toBe(true);
  });

  it("when the engine is disposed while the file loads, then nothing is prefiltered and no environment comes back", async () => {
    const asked: { pixels: string; mapping: number; flipY: boolean; disposed: boolean }[] = [];
    const env = await loadHdrEnvGpu(shaderRenderer(element()), () => false, recordingGenerator(asked));
    expect(env, "no environment").toBe(null);
    expect(asked, "nothing prefiltered").toHaveLength(0);
  });
});
