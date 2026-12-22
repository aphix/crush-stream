import { afterEach, describe, expect, it, vi } from "vitest";
import * as THREE from "three";
import { flatLayers, loadLayers } from "./texture-array.ts";
import { uploadAsThreeDoes } from "./texture-upload.test-util.ts";

const EDGE = 64;
const LAYERS = 3;

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

/** A strip of `LAYERS` pictures of `EDGE` texels as a headless run decodes one: a bitmap that carries its bytes (`pixelsOf` reads them from `data`). */
function stripOf(): ImageBitmap {
  const picture = { data: new Uint8ClampedArray(EDGE * EDGE * LAYERS * 4).fill(128), width: EDGE, height: EDGE * LAYERS, close: () => {} };
  return picture;
}

async function loadedStrip(): Promise<THREE.DataArrayTexture> {
  // Three's loader warns as it is made where the page has none (node); the strip's own load below never calls it.
  vi.stubGlobal("createImageBitmap", async () => stripOf());
  vi.spyOn(THREE.ImageBitmapLoader.prototype, "loadAsync").mockResolvedValue(stripOf());
  return loadLayers({ url: "strip.webp", layers: LAYERS, colorSpace: THREE.SRGBColorSpace, anisotropy: 8 });
}

describe("given a strip of layers loaded as an array texture and made a GPU texture by three's WebGPU path", () => {
  it("when it is uploaded, then the GPU texture has a mip level for every halving down to 1 x 1, each layer is written once and each lower level of each layer is drawn", async () => {
    const uploaded = await uploadAsThreeDoes(await loadedStrip());
    expect(uploaded.width, "width").toBe(EDGE);
    expect(uploaded.height, "height").toBe(EDGE);
    expect(uploaded.layers, "layers").toBe(LAYERS);
    expect(uploaded.mipLevelCount, "mip levels").toBe(Math.log2(EDGE) + 1);
    expect(uploaded.layerWrites, "layers written").toBe(LAYERS);
    expect(uploaded.mipPasses, "mip draws").toBe(Math.log2(EDGE) * LAYERS);
  });

  it("when its sampler is made, then it filters linearly between levels and keeps the anisotropy the strip asked for", async () => {
    const { sampler } = await uploadAsThreeDoes(await loadedStrip());
    expect([sampler?.minFilter, sampler?.magFilter, sampler?.mipmapFilter], "filters").toEqual(["linear", "linear", "linear"]);
    expect(sampler?.maxAnisotropy, "anisotropy").toBe(8);
  });

  it("when the stand-in shown until a strip arrives is uploaded, then it is one texel with no mip chain", async () => {
    const uploaded = await uploadAsThreeDoes(flatLayers([1, 2, 3, 255], THREE.SRGBColorSpace));
    expect(uploaded.mipLevelCount).toBe(1);
  });
});
