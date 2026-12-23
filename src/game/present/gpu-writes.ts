import type * as THREE from "three";
import { UniformArrayNode, type WebGPURenderer } from "three/webgpu";
import { once } from "../kernel/scalar.ts";

/** What three keeps a GPU buffer for: an attribute's own, or the one several interleaved attributes share. */
type Sent = THREE.BufferAttribute | THREE.InterleavedBuffer;

/** three's store of the attribute buffers it made: the version it last sent of one (none until it is made), and the call that makes or sends it. */
type AttributeStore = { get(attribute: Sent): { version?: number }; update(attribute: Sent, type: number): void };

/** Whether `owner` keeps a record per thing (`get`) and sends one by its method `send`. */
function keepsAndSends(owner: unknown, send: string): boolean {
  return owner instanceof Object && ["get", send].every((name) => typeof Reflect.get(owner, name) === "function");
}

const isAttributeStore = (store: unknown): store is AttributeStore => keepsAndSends(store, "update");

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

/** How many times the numbers of uniform array `node` have changed; undefined for a node that is not one, or was never filled. */
function tableRevision(node: object): number | undefined {
  return tables.get(node)?.revision;
}

/** The method of a `UniformArrayNode` that fills its numbers from its rows. */
const FILL = "updateBuffer";

/** three fills a uniform array's numbers in one place, once a render: they are compared there, not at each of the draws that read them. */
const watchTables = once((): true => {
  const proto: object = Reflect.get(UniformArrayNode, "prototype");
  const fill: unknown = Reflect.get(proto, FILL);
  if (typeof fill !== "function") throw new Error(`three's UniformArrayNode no longer has ${FILL}`);
  Reflect.set(proto, FILL, function (this: { value: ArrayLike<number> }): void {
    fill.call(this);
    noteTable(this, this.value);
  });
  return true;
});

/** A uniform buffer of one draw: its node when it is one array's buffer, none when it is a group of single uniforms, whose changed ones three lists in `updateRanges`, in the buffer's order. */
type UniformBinding = { nodeUniform?: object; updateRanges: { start: number; count: number }[] };
/** The backend's record of each binding, where the table revision its GPU buffer holds is kept (it goes when the buffer does), and the call that sends it. */
type UniformBackend = { get(binding: UniformBinding): { tableRevision?: number }; updateBinding(binding: UniformBinding): void };

const isUniformBackend = (backend: unknown): backend is UniformBackend => keepsAndSends(backend, "updateBinding");

/** The changed uniforms of a group become one range, first to last: a moved car's two matrices, and a frame's camera values, were a queue write each. What lies between is what the buffer already holds. */
function joinRanges(ranges: { start: number; count: number }[]): void {
  if (ranges.length < 2) return;
  const first = ranges[0]!;
  const last = ranges[ranges.length - 1]!;
  first.count = last.start + last.count - first.start;
  ranges.length = 1;
}

/**
 * Sends a draw's uniforms in as few queue writes as they need. A uniform array (a packed table of a shader) goes to a draw's buffer only when its numbers changed since that buffer had them: three sends every one at
 * every refresh of its draw, though most are constants. A group of single uniforms goes in one write (`joinRanges`).
 */
export function sendUniformsOnChange(renderer: WebGPURenderer): void {
  watchTables();
  const backend: unknown = renderer.backend;
  if (!isUniformBackend(backend)) throw new Error("three's backend no longer sends its uniform buffers by updateBinding");
  const send = backend.updateBinding.bind(backend);
  backend.updateBinding = (binding) => {
    const { nodeUniform } = binding;
    const revision = nodeUniform === undefined ? undefined : tableRevision(nodeUniform);
    if (revision !== undefined) {
      const held = backend.get(binding);
      if (held.tableRevision === revision) return;
      held.tableRevision = revision;
    }
    if (nodeUniform === undefined) joinRanges(binding.updateRanges);
    send(binding);
  };
}
