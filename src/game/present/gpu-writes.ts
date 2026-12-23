import type * as THREE from "three";
import type { WebGPURenderer } from "three/webgpu";

/** What three keeps a GPU buffer for: an attribute's own, or the one several interleaved attributes share. */
type Sent = THREE.BufferAttribute | THREE.InterleavedBuffer;

/** three's store of the attribute buffers it made: the version it last sent of one (none until it is made), and the call that makes or sends it. */
type AttributeStore = { get(attribute: Sent): { version?: number }; update(attribute: Sent, type: number): void };

function isAttributeStore(store: unknown): store is AttributeStore {
  return store instanceof Object && typeof Reflect.get(store, "get") === "function" && typeof Reflect.get(store, "update") === "function";
}

/**
 * Sends an attribute's buffer only when its version moved, as WebGL does: three's WebGPU path sends a `DynamicDrawUsage` buffer whole at every render that refreshes its draw, so every dented skin went
 * to the GPU each frame. The game marks every write it makes (`needsUpdate`), or WebGL would not show it either.
 */
export function sendAttributesOnChange(renderer: WebGPURenderer): void {
  const store: unknown = Reflect.get(renderer, "_attributes");
  if (!isAttributeStore(store)) throw new Error("three's renderer has no attribute store");
  const send = store.update.bind(store);
  store.update = (attribute, type) => {
    if (store.get(attribute).version === attribute.version) return;
    send(attribute, type);
  };
}
