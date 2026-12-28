import type * as THREE from "three";
import { RenderTarget, WebGPUBackend, WebGPURenderer, type NodeFrame } from "three/webgpu";
import { element } from "../engine/engine-headless.test-util.ts";

/** The WebGPU globals three reads off the page; the usage bits are the spec's. */
const PAGE_GLOBALS = {
  GPUBufferUsage: { MAP_READ: 1, MAP_WRITE: 2, COPY_SRC: 4, COPY_DST: 8, INDEX: 16, VERTEX: 32, UNIFORM: 64, STORAGE: 128, INDIRECT: 256, QUERY_RESOLVE: 512 },
  GPUTextureUsage: { COPY_SRC: 1, COPY_DST: 2, TEXTURE_BINDING: 4, STORAGE_BINDING: 8, RENDER_ATTACHMENT: 16 },
  GPURenderBundleEncoder: class {},
};
const TARGET_PIXELS = 8;

type BufferDescriptor = { label?: string; size: number };
type TextureDescriptor = { size: { width: number; height: number; depthOrArrayLayers?: number }; mipLevelCount?: number; format: string };
type Bound = { buffer?: GpuBuffer; offset?: number; size?: number; texture?: GpuTexture };
type BindGroup = { entries: { binding: number; resource: Bound }[] };

class GpuBuffer {
  readonly label: string;
  readonly bytes: Uint8Array<ArrayBuffer>;

  constructor({ label = "", size }: BufferDescriptor) {
    this.label = label;
    this.bytes = new Uint8Array(size);
  }

  getMappedRange(): ArrayBuffer {
    return this.bytes.buffer;
  }

  unmap(): void {}
  destroy(): void {}
}

class GpuTexture {
  readonly width: number;
  readonly height: number;
  readonly depthOrArrayLayers: number;
  readonly mipLevelCount: number;
  readonly format: string;
  texels = "";

  constructor({ size, mipLevelCount = 1, format }: TextureDescriptor) {
    this.width = size.width;
    this.height = size.height;
    this.depthOrArrayLayers = size.depthOrArrayLayers ?? 1;
    this.mipLevelCount = mipLevelCount;
    this.format = format;
  }

  createView(): Bound {
    return { texture: this };
  }

  destroy(): void {}
}

const text = (bytes: Uint8Array): string => Buffer.from(bytes).toString("base64");

/** One render pass's commands: each draw with what was bound when it was made. */
class GpuPass {
  readonly draws: { groups: BindGroup[]; vertices: GpuBuffer[] }[] = [];
  private readonly groups: BindGroup[] = [];
  private readonly vertices: GpuBuffer[] = [];

  setBindGroup(slot: number, group: BindGroup): void {
    this.groups[slot] = group;
  }

  setVertexBuffer(slot: number, buffer: GpuBuffer): void {
    this.vertices[slot] = buffer;
  }

  draw(): void {
    this.draws.push({ groups: [...this.groups], vertices: [...this.vertices] });
  }

  drawIndexed(): void {
    this.draw();
  }

  /** The draws a render bundle recorded (three makes a texture's mip levels in bundles). */
  executeBundles(bundles: readonly GpuPass[]): void {
    for (const bundle of bundles) this.draws.push(...bundle.draws);
  }

  finish(): this {
    return this;
  }

  setPipeline(): void {}
  setIndexBuffer(): void {}
  setViewport(): void {}
  setScissorRect(): void {}
  setStencilReference(): void {}
  end(): void {}
}

/**
 * A GPU that keeps its buffers' and textures' contents and draws nothing: a write lands at once, and a submit reads what each of its draws would read then, as a real queue orders them.
 */
export class GpuStandIn {
  /** Every buffer write since the last `forget`: the buffer's label and the bytes sent. */
  readonly writes: { label: string; bytes: number }[] = [];
  /** Per submitted draw since the last `forget`, everything its uniform buffers, textures and vertex buffers held. */
  readonly drawn: string[] = [];
  readonly features = new Set(["core-features-and-limits"]);
  readonly limits = { maxUniformBufferBindingSize: 65536, maxVertexAttributes: 16, maxVertexBuffers: 8 };
  /** Never settles: this device is never lost. */
  readonly lost = Promise.race([]);
  readonly queue = {
    writeBuffer: (buffer: GpuBuffer, offset: number, data: ArrayBuffer | ArrayBufferView, from = 0, count?: number): void => {
      const unit = data instanceof ArrayBuffer ? 1 : Number(Reflect.get(data, "BYTES_PER_ELEMENT"));
      const all = data instanceof ArrayBuffer ? new Uint8Array(data) : new Uint8Array(data.buffer, data.byteOffset, data.byteLength);
      const sent = all.subarray(from * unit, count === undefined ? undefined : (from + count) * unit);
      if (offset % 4 !== 0 || sent.length % 4 !== 0) throw new Error(`a write of ${sent.length} bytes at ${offset} is not in fours`);
      buffer.bytes.set(sent, offset);
      this.writes.push({ label: buffer.label, bytes: sent.length });
    },
    writeTexture: ({ texture }: { texture: GpuTexture }, data: ArrayBufferView): void => {
      texture.texels = text(new Uint8Array(data.buffer, data.byteOffset, data.byteLength));
    },
    submit: (lists: GpuPass[][]): void => {
      for (const passes of lists) for (const pass of passes) for (const { groups, vertices } of pass.draws) this.drawn.push([...groups.flatMap(({ entries }) => entries.map(({ resource }) => GpuStandIn.held(resource))), ...vertices.map(({ bytes }) => text(bytes))].join("|"));
    },
  };

  private static held({ buffer, offset = 0, size, texture }: Bound): string {
    if (buffer !== undefined) return text(buffer.bytes.subarray(offset, size === undefined ? undefined : offset + size));
    return texture?.texels ?? "";
  }

  /** How often it was destroyed. */
  destroyed = 0;
  destroy(): void {
    this.destroyed++;
  }

  createBuffer(descriptor: BufferDescriptor): GpuBuffer {
    return new GpuBuffer(descriptor);
  }

  createTexture(descriptor: TextureDescriptor): GpuTexture {
    return new GpuTexture(descriptor);
  }

  createBindGroup({ entries }: BindGroup): BindGroup {
    return { entries: [...entries] };
  }

  createCommandEncoder(): object {
    const passes: GpuPass[] = [];
    return {
      beginRenderPass: () => {
        const pass = new GpuPass();
        passes.push(pass);
        return pass;
      },
      finish: () => passes,
    };
  }

  createBindGroupLayout(): object {
    return {};
  }

  createPipelineLayout(): object {
    return {};
  }

  createRenderPipeline(): object {
    return { getBindGroupLayout: () => ({}) };
  }

  createRenderPipelineAsync(): Promise<object> {
    return Promise.resolve(this.createRenderPipeline());
  }

  createRenderBundleEncoder(): GpuPass {
    return new GpuPass();
  }

  createShaderModule(): object {
    return {};
  }

  createSampler(): object {
    return {};
  }

  pushErrorScope(): void {}

  popErrorScope(): Promise<null> {
    return Promise.resolve(null);
  }

  /** Empties the records; the GPU's own contents stay. */
  forget(): void {
    this.writes.length = 0;
    this.drawn.length = 0;
  }

  /** The bytes sent since the last `forget` to buffers whose label holds `name`, one entry a write. */
  sent(name: string): number[] {
    return this.writes.filter(({ label }) => label.includes(name)).map(({ bytes }) => bytes);
  }
}

/** A stand-in device, on a page with the WebGPU globals. */
export function standInDevice(): GpuStandIn {
  Object.assign(globalThis, PAGE_GLOBALS);
  return new GpuStandIn();
}

/** three's own WebGPU renderer on a `GpuStandIn`, drawing into a small target. */
export async function standInRenderer(): Promise<{ renderer: WebGPURenderer; gpu: GpuStandIn }> {
  const gpu = standInDevice();
  const renderer = new WebGPURenderer({ canvas: element(), device: gpu });
  await renderer.init();
  if (!(renderer.backend instanceof WebGPUBackend)) throw new Error("three fell back from the stand-in device");
  // three starts its own frame loop at the first render, on the page's `self`, which node has none of: this one asks for a frame and is never given it.
  Reflect.get(renderer, "_animation").setContext({ requestAnimationFrame: () => 1, cancelAnimationFrame() {} });
  renderer.setRenderTarget(new RenderTarget(TARGET_PIXELS, TARGET_PIXELS));
  return { renderer, gpu };
}

/** Draws the next frame of `scene`: three counts frames in its own animation loop, which a test's page never runs. */
export function drawNextFrame(renderer: WebGPURenderer, scene: THREE.Scene, camera: THREE.Camera): void {
  const nodes: unknown = Reflect.get(renderer, "_nodes");
  const frame: NodeFrame = Reflect.get(Object(nodes), "nodeFrame");
  frame.update();
  renderer.render(scene, camera);
}
