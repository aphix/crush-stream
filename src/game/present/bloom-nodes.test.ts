import { describe, expect, it } from "vitest";
import * as THREE from "three";
import { type Node, NodeFrame, type NodeMaterial, QuadMesh } from "three/webgpu";
import { element, stubBrowser } from "../engine/engine-headless.test-util.ts";
import { BloomChain, bloomDown, bloomUp } from "./bloom-nodes.ts";
import { POST_LOOK, PostFX } from "./engine-post.ts";
import { type GlslValue, glslProgram } from "./glsl-run.test-util.ts";
import { type NodeValue, valueOf } from "./node-graph.test-util.ts";
import { buildShader, halfFloats, shaderRenderer } from "./wgsl-build.test-util.ts";

stubBrowser();

type Lanes = readonly number[];
const lanes = (value: GlslValue | NodeValue | undefined): Lanes => value as Lanes;
const SIDE = 32;

/** A smooth wander over 0..1 that never repeats at the places a row asks. */
const wander = (at: number): number => 0.5 + 0.5 * Math.sin(at * 12.9898 + 4.1 * Math.sin(at * 7.233));
/** A picture of dim street and a few lamps far over the threshold, read between its texels as a filtered texture is. */
function streetAt([u, v]: Lanes): Lanes {
  const texel = (x: number, y: number, lane: number): number => {
    const at = Math.min(SIDE - 1, Math.max(0, y)) * SIDE + Math.min(SIDE - 1, Math.max(0, x));
    return wander(at * 3 + lane) * (wander(at) > 0.9 ? 40 : 2.5);
  };
  const [x, y] = [u! * SIDE - 0.5, v! * SIDE - 0.5];
  const [i, j] = [Math.floor(x), Math.floor(y)];
  const row = (of: number, lane: number): number => texel(i, of, lane) * (1 - x + i) + texel(i + 1, of, lane) * (x - i);
  return [...[0, 1, 2].map((lane) => row(j, lane) * (1 - y + j) + row(j + 1, lane) * (y - j)), 1];
}
const PLACES = Array.from({ length: 400 }, (_, at): Lanes => [wander(at), wander(at + 1000)]);

/** The WebGL chain's pass `name` as its driver compiles it, at `place`. */
function onWebGl(name: "downPre" | "down" | "up"): (place: Lanes) => Lanes {
  const material = new PostFX(new THREE.WebGLRenderer({ canvas: element() }), 1)[name];
  const text = material.fragmentShader.replace(/#ifdef PREFILTER([\s\S]*?)#endif/, material.defines?.PREFILTER === undefined ? "" : "$1");
  const run = glslProgram(text, { texture2D: (_map: GlslValue, at: GlslValue) => streetAt(lanes(at)) });
  const uniforms = Object.fromEntries(Object.entries(material.uniforms).map(([key, { value }]) => [key, value]));
  return (place) => lanes(run({ ...uniforms, vUv: place, uTexel: [1 / SIDE, 1 / SIDE], tSrc: 0 })("gl_FragColor"));
}

const onWebGpu = (pass: Node) => (place: Lanes): Lanes =>
  lanes(
    valueOf(pass, (node, work) => {
      if (node.type === "TextureNode") return streetAt(lanes(work(Reflect.get(node, "uvNode") as Node)));
      if (node.type === "TextureSizeNode") return [SIDE, SIDE];
      return node.type === "AttributeNode" ? place : undefined;
    }),
  );

describe("given the bloom's passes on WebGL and on WebGPU, over one picture of a dim street with a few lamps", () => {
  const street = halfFloats();
  const PASSES = [
    // mutation: sed -i 's/^const KNEE = 0.1;/const KNEE = 0.12;/' src/game/present/bloom-nodes.ts
    { it: "the first way down, which keeps what is brighter than the threshold", gl: "downPre", gpu: bloomDown(street, POST_LOOK.threshold) },
    // mutation: sed -i 's/^const TAP_CAP = 24;/const TAP_CAP = 30;/' src/game/present/bloom-nodes.ts
    { it: "every other way down", gl: "down", gpu: bloomDown(street, null) },
    // mutation: sed -i 's/\[-1, 1, 2\], \[1, 1, 2\]/[-1, 1, 1], [1, 1, 2]/' src/game/present/bloom-nodes.ts
    { it: "the way up", gl: "up", gpu: bloomUp(street, POST_LOOK.scatter) },
  ] as const;
  for (const pass of PASSES) {
    it(`when ${pass.it} is worked out at 400 places, then WebGPU's is WebGL's`, () => {
      const [gl, gpu] = [onWebGl(pass.gl), onWebGpu(pass.gpu)];
      const off = PLACES.flatMap((place) => gl(place).map((lane, at) => Math.abs(lane - gpu(place)[at]!)));
      expect(Math.max(...PLACES.map((place) => gl(place)[0]!)), "control: the lamps are in it").toBeGreaterThan(1);
      expect(Math.max(...off), "the furthest apart").toBeLessThan(1e-6);
    });
  }
});

describe("given the bloom of a post tier on a canvas of 1280 by 720", () => {
  /** The draws one frame makes, as "size read from what" for each: a stand-in renderer that notes the target, whether it is wiped, and how the pass lies on it. */
  function drawsOf(kind: "low" | "high") {
    const bloom = new BloomChain(halfFloats(), kind);
    const draws: string[] = [];
    let onto: THREE.RenderTarget | null = null;
    const renderer = {
      autoClear: true,
      getDrawingBufferSize: (size: THREE.Vector2) => size.set(1280, 720),
      setRenderTarget: (target: THREE.RenderTarget | null) => void (onto = target),
      render: (quad: QuadMesh) => void draws.push(`${onto?.width}x${onto?.height} ${renderer.autoClear ? "anew" : "added"}${(quad.material as THREE.Material).blending === THREE.AdditiveBlending ? "+" : ""}`),
    };
    const frame = new NodeFrame();
    const other = shaderRenderer(element());
    Object.setPrototypeOf(renderer, other);
    Reflect.set(frame, "renderer", renderer);
    bloom.updateBefore(frame);
    bloom.dispose();
    return draws.join(", ");
  }

  // mutation: sed -i 's/if (mip >= this.mip0) this.pictures\[mip - this.mip0\]!.setSize(w, h);/if (mip < this.pictures.length) this.pictures[mip]!.setSize(w, h);/' src/game/present/bloom-nodes.ts
  // mutation: sed -i 's/^    renderer.autoClear = false;//' src/game/present/bloom-nodes.ts
  it("when a frame is drawn, then the low tier goes down three pictures from a quarter of the canvas and the high one five from a half, each back up added onto the next larger", () => {
    expect(drawsOf("low")).toBe("320x180 anew, 160x90 anew, 80x45 anew, 160x90 added+, 320x180 added+");
    expect(drawsOf("high")).toBe("640x360 anew, 320x180 anew, 160x90 anew, 80x45 anew, 40x23 anew, 80x45 added+, 160x90 added+, 320x180 added+, 640x360 added+");
  });

  it("when its passes are built for WebGPU, then each reads its picture filtered: five times down, eight up", () => {
    const renderer = shaderRenderer(element());
    const scene = halfFloats();
    // The scene pass's own is filtered.
    scene.value.minFilter = scene.value.magFilter = THREE.LinearFilter;
    const bloom = new BloomChain(scene, "low");
    const readsOf = (passes: readonly NodeMaterial[]): string => passes.map((pass) => buildShader(renderer, new QuadMesh(pass), pass).fragment.match(/textureSample\(/g)?.length).join();
    expect(`${readsOf(bloom["downs"])} down, ${readsOf(bloom["ups"])} up`).toBe("5,5,5 down, 8,8 up");
    bloom.dispose();
  });
});
