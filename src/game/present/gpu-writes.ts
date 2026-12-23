import type * as THREE from "three";
import { UniformArrayNode, type WebGPURenderer } from "three/webgpu";
import { once } from "../kernel/scalar.ts";

/** What three keeps a GPU buffer for: an attribute's own, or the one several interleaved attributes share. */
type Sent = THREE.BufferAttribute | THREE.InterleavedBuffer;

/** three's store of the attribute buffers it made: the version it last sent of one (none until it is made), and the call that makes or sends it. */
type AttributeStore = { get(attribute: Sent): { version?: number }; update(attribute: Sent, type: number): void };

function hasMethods(owner: unknown, ...names: string[]): owner is object {
  return owner instanceof Object && names.every((name) => typeof Reflect.get(owner, name) === "function");
}

const isAttributeStore = (store: unknown): store is AttributeStore => hasMethods(store, "get", "update");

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

/** A uniform array's numbers as last written, and how many times they have changed. */
type Table = { readonly last: Float64Array; revision: number };

const tables = new WeakMap<object, Table>();

/** Notes the numbers a uniform array was just filled with. */
function noteTable(node: object, values: ArrayLike<number>): void {
  const table = tables.get(node);
  if (table === undefined || table.last.length !== values.length) {
    tables.set(node, { last: Float64Array.from(values), revision: (table?.revision ?? 0) + 1 });
    return;
  }
  const { last } = table;
  let changed = false;
  for (let at = 0; at < last.length; at++) {
    if (Object.is(last[at], values[at])) continue;
    last[at] = values[at]!;
    changed = true;
  }
  if (changed) table.revision++;
}

/** three fills a uniform array's numbers in one place, once a render: they are compared there, not at each of the draws that read them. */
const watchTables = once((): true => {
  const proto: object = Reflect.get(UniformArrayNode, "prototype");
  const fill: unknown = Reflect.get(proto, "updateBuffer");
  if (typeof fill !== "function") throw new Error("three's UniformArrayNode no longer has updateBuffer");
  Reflect.set(proto, "updateBuffer", function (this: { value: ArrayLike<number> }): void {
    fill.call(this);
    noteTable(this, this.value);
  });
  return true;
});

/** A uniform buffer of one draw: its node when it is one array's buffer, none when it is a group of single uniforms (three compares those itself). */
type UniformBinding = { nodeUniform?: object };
/** The backend's record of each binding, where the table revision its GPU buffer holds is kept (it goes when the buffer does), and the call that sends it. */
type UniformBackend = { get(binding: UniformBinding): { tableRevision?: number }; updateBinding(binding: UniformBinding): void };

const isUniformBackend = (backend: unknown): backend is UniformBackend => hasMethods(backend, "get", "updateBinding");

/** Sends a uniform array (a packed table of a shader) to a draw's buffer only when its numbers changed since that buffer had them: three sends every one at every refresh of its draw, though most are constants. */
export function sendTablesOnChange(renderer: WebGPURenderer): void {
  watchTables();
  const backend: unknown = renderer.backend;
  if (!isUniformBackend(backend)) throw new Error("three's backend no longer sends its uniform buffers by updateBinding");
  const send = backend.updateBinding.bind(backend);
  backend.updateBinding = (binding) => {
    const revision = binding.nodeUniform === undefined ? undefined : tables.get(binding.nodeUniform)?.revision;
    if (revision !== undefined) {
      const held = backend.get(binding);
      if (held.tableRevision === revision) return;
      held.tableRevision = revision;
    }
    send(binding);
  };
}
