import type * as THREE from "three";
import { WebGPURenderer } from "three/webgpu";
import { element, stubBrowser } from "../engine/engine-headless.test-util.ts";

/** What three's WebGPU path made of one texture on a recording device: the GPU texture's size and mip count, the work it did, and the sampler a binding of it got. */
export type Uploaded = { width: number; height: number; layers: number; mipLevelCount: number; layerWrites: number; mipPasses: number; sampler: GPUSamplerDescriptor | null };

/** Three's WebGPU enums, which a browser provides and node does not: the bit values do not matter to the code under test. */
function stubGpuEnums(): void {
  const bits = new Proxy({}, { get: () => 0 });
  for (const name of ["GPUTextureUsage", "GPUBufferUsage", "GPUShaderStage", "GPUColorWrite", "GPUMapMode"]) if (!(name in globalThis)) Reflect.set(globalThis, name, bits);
}

/** `texture` made a GPU texture and given a sampler by three's own WebGPU code (`initTexture`, the backend's `updateSampler`), on a device that records instead of drawing. */
export async function uploadAsThreeDoes(texture: THREE.Texture): Promise<Uploaded> {
  stubBrowser();
  stubGpuEnums();
  const made: GPUTextureDescriptor[] = [];
  const samplers: GPUSamplerDescriptor[] = [];
  const counts = new Map<string, number>();
  const anything = (name: string): unknown =>
    new Proxy(function () {}, {
      get: (_target, key) => (key === "then" ? undefined : anything(`${name}.${String(key)}`)),
      apply: () => {
        counts.set(name, (counts.get(name) ?? 0) + 1);
        return anything(`${name}()`);
      },
    });
  const device = {
    features: new Set<string>(),
    limits: { maxUniformBufferBindingSize: 65536, maxVertexAttributes: 16, maxVertexBuffers: 8 },
    lost: { then: () => {} },
    createTexture: (descriptor: GPUTextureDescriptor) => {
      made.push(descriptor);
      return { ...descriptor, mipLevelCount: descriptor.mipLevelCount ?? 1, depthOrArrayLayers: Array.isArray(descriptor.size) ? 1 : "depthOrArrayLayers" in descriptor.size ? (descriptor.size.depthOrArrayLayers ?? 1) : 1, createView: () => ({}), destroy: () => {} };
    },
    createSampler: (descriptor: GPUSamplerDescriptor) => {
      // three reuses one descriptor and resets it after each sampler: its fields are read now.
      const { minFilter, magFilter, mipmapFilter, maxAnisotropy } = descriptor;
      samplers.push({ minFilter, magFilter, mipmapFilter, maxAnisotropy });
      return {};
    },
  };
  const proxied = new Proxy(device, { get: (target, key) => (key in target ? Reflect.get(target, key) : anything(`device.${String(key)}`)) });
  const renderer = new WebGPURenderer({ canvas: element(), device: proxied });
  await renderer.init();
  renderer.initTexture(texture);
  Reflect.apply(Reflect.get(renderer.backend, "updateSampler"), renderer.backend, [{ texture, textureNode: { isSampleCompare: () => false } }]);
  const gpu = made.at(-1);
  if (gpu === undefined) throw new Error("three made no GPU texture");
  const size = Array.isArray(gpu.size) ? { width: gpu.size[0] ?? 1, height: gpu.size[1] ?? 1, layers: gpu.size[2] ?? 1 } : "width" in gpu.size ? { width: gpu.size.width, height: gpu.size.height ?? 1, layers: gpu.size.depthOrArrayLayers ?? 1 } : { width: 1, height: 1, layers: 1 };
  const passes = [...counts].filter(([name]) => name.endsWith(".draw")).reduce((sum, [, count]) => sum + count, 0);
  const writes = [...counts].filter(([name]) => name.endsWith(".writeTexture")).reduce((sum, [, count]) => sum + count, 0);
  return { ...size, mipLevelCount: gpu.mipLevelCount ?? 1, layerWrites: writes, mipPasses: passes, sampler: samplers.at(-1) ?? null };
}
