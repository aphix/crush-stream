import * as THREE from "three";
import { clamp, max, min, texture, textureSize, uv, vec2, vec3, vec4 } from "three/tsl";
import { Node, type NodeFrame, NodeMaterial, NodeUpdateType, QuadMesh, RendererUtils, RenderTarget, type TextureNode } from "three/webgpu";
import { asNode } from "../vehicle/car-look-stack.ts";
import { POST_LOOK } from "./engine-post.ts";
import type { PostKind } from "./gpu-frame.ts";

/** The brightest a tap may be: one firefly cannot light the chain. */
const TAP_CAP = 24;
/** The threshold's knee, as a share of it. */
const KNEE = 0.1;
/** The tent's taps: across and up in texels of the smaller picture, and weight. */
const TENT = [[-2, 0, 1], [2, 0, 1], [0, -2, 1], [0, 2, 1], [-1, 1, 2], [1, 1, 2], [1, -1, 2], [-1, -1, 2]] as const;
const _size = new THREE.Vector2();

/** `source` read `x` and `y` of its own texels away from the pixel. */
function tapOf(source: TextureNode, x: number, y: number): Node<"vec3"> {
  return source.sample(uv().add(vec2(x, y).div(vec2(asNode(textureSize(source), "vec2"))))).rgb;
}

/** The GLSL chain's `DOWN` (`engine-post.ts`): `source` filtered onto a picture half its size, with `threshold` (its `PREFILTER`) only what is brighter, through a soft knee on the brightest channel. */
export function bloomDown(source: TextureNode, threshold: number | null): Node<"vec4"> {
  const tap = (x: number, y: number): Node<"vec3"> => {
    const colour = min(tapOf(source, x, y), vec3(TAP_CAP));
    if (threshold === null) return colour;
    const brightest = max(colour.r, max(colour.g, colour.b));
    const knee = threshold * KNEE;
    const soft = clamp(brightest.sub(threshold).add(knee), 0, 2 * knee);
    return colour.mul(max(soft.mul(soft).div(4 * knee + 1e-4), brightest.sub(threshold)).div(max(brightest, 1e-4)));
  };
  return vec4(tap(0, 0).mul(4).add(tap(-1, -1)).add(tap(1, 1)).add(tap(1, -1)).add(tap(-1, 1)).mul(0.125), 1);
}

/** The GLSL chain's `UP`: `source` through a tent, for adding `scatter` of it onto the picture twice its size. */
export function bloomUp(source: TextureNode, scatter: number): Node<"vec4"> {
  const [first, ...rest] = TENT.map(([x, y, weight]) => tapOf(source, x, y).mul(weight));
  return vec4(rest.reduce((sum, tap) => sum.add(tap), first!).mul(scatter / 12), 1);
}

function passOf(output: Node<"vec4">): NodeMaterial {
  const material = new NodeMaterial();
  material.name = "bloom";
  material.fragmentNode = output;
  return material;
}

/**
 * WebGL's bloom (`PostFX.render`) on the WebGPU path: `scene` filtered down `mips` pictures from `mip0` of the halving chain, then each added back up onto the next larger, whose first is the glow.
 * three's own `BloomNode` is another filter: its small lamps had a tenth of the brightness and flickered as they moved.
 */
export class BloomChain extends Node<"vec4"> {
  /** The pictures, the largest first. */
  readonly pictures: readonly RenderTarget[];
  private readonly mip0: number;
  private readonly downs: readonly NodeMaterial[];
  /** Each reads a picture, from the second on, and adds it onto the one before it. */
  private readonly ups: readonly NodeMaterial[];
  private readonly glow: TextureNode;
  private readonly quad: QuadMesh;
  private state: RendererUtils.RendererState | null = null;

  constructor(scene: TextureNode, kind: Exclude<PostKind, "none">) {
    super("vec4");
    const { mip0, mips } = POST_LOOK.bloom[kind];
    this.mip0 = mip0;
    this.pictures = Array.from({ length: mips }, () => new RenderTarget(1, 1, { type: THREE.HalfFloatType, depthBuffer: false }));
    const read = this.pictures.map((picture) => texture(picture.texture));
    this.glow = read[0]!;
    this.downs = [scene, ...read.slice(0, -1)].map((source, at) => passOf(bloomDown(source, at === 0 ? POST_LOOK.threshold : null)));
    this.ups = read.slice(1).map((source) => {
      const pass = passOf(bloomUp(source, POST_LOOK.scatter));
      pass.blending = THREE.AdditiveBlending;
      pass.transparent = true;
      return pass;
    });
    this.quad = new QuadMesh(this.downs[0]!);
    this.updateBeforeType = NodeUpdateType.FRAME;
  }

  override setup(): Node {
    return this.glow;
  }

  /** Sizes the pictures for a canvas of `width` by `height` px, as `PostFX.setSize` does. */
  setSize(width: number, height: number): void {
    let [w, h] = [width, height];
    for (let mip = 0; mip < this.mip0 + this.pictures.length; mip++) {
      w = Math.max(1, Math.round(w / 2));
      h = Math.max(1, Math.round(h / 2));
      if (mip >= this.mip0) this.pictures[mip - this.mip0]!.setSize(w, h);
    }
  }

  override updateBefore({ renderer }: NodeFrame): undefined {
    if (renderer === null) return;
    this.state = this.state === null ? RendererUtils.resetRendererState(renderer, RendererUtils.saveRendererState(renderer)) : RendererUtils.resetRendererState(renderer, this.state);
    renderer.getDrawingBufferSize(_size);
    this.setSize(_size.x, _size.y);
    for (let at = 0; at < this.pictures.length; at++) this.draw(renderer, this.downs[at]!, this.pictures[at]!);
    renderer.autoClear = false;
    for (let at = this.pictures.length - 1; at > 0; at--) this.draw(renderer, this.ups[at - 1]!, this.pictures[at - 1]!);
    RendererUtils.restoreRendererState(renderer, this.state);
  }

  private draw(renderer: NonNullable<NodeFrame["renderer"]>, pass: NodeMaterial, onto: RenderTarget): void {
    this.quad.material = pass;
    renderer.setRenderTarget(onto);
    this.quad.render(renderer);
  }

  override dispose(): void {
    super.dispose();
    for (const picture of this.pictures) picture.dispose();
    for (const pass of [...this.downs, ...this.ups]) pass.dispose();
  }
}
