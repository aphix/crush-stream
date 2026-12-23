import type * as THREE from "three";
import { PMREMGenerator, type WebGPURenderer } from "three/webgpu";
import { equirectOf, loadHdrPixels, STUDIO_ENV_URL } from "./look-env.ts";

/** The part of three's WebGPU PMREM generator the studio environment needs. */
type Prefilter = { fromEquirectangular(equirect: THREE.Texture): { texture: THREE.Texture }; dispose(): void };

/** The renderer's prefilter for the outdoor environments, one generator for them all: a generator of its own for each would build its three shaders again every time. */
export function environmentPrefilter(renderer: WebGPURenderer): (equirect: THREE.Texture) => THREE.Texture {
  const generator = new PMREMGenerator(renderer);
  return (equirect) => generator.fromEquirectangular(equirect).texture;
}

/**
 * The environment file `url` (the studio's unless another is asked, as Ultra's sky) as `loadHdrEnv` makes it for WebGL (same file, same pixels, same equirect), prefiltered by three's WebGPU PMREM generator into
 * a texture `scene.environment` takes. The renderer must be initialised. Null as `loadHdrPixels`; the caller owns the texture and disposes it.
 */
export async function loadHdrEnvGpu(renderer: WebGPURenderer, stillWanted: () => boolean = () => true, makeGenerator: (renderer: WebGPURenderer) => Prefilter = (r) => new PMREMGenerator(r), url: string = STUDIO_ENV_URL): Promise<THREE.Texture | null> {
  const pixels = await loadHdrPixels(url, stillWanted);
  if (pixels === null) return null;
  const equirect = equirectOf(pixels);
  const generator = makeGenerator(renderer);
  try {
    return generator.fromEquirectangular(equirect).texture;
  } finally {
    equirect.dispose();
    generator.dispose();
  }
}
