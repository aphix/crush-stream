import * as THREE from "three";
import { MeshStandardNodeMaterial, type WebGPURenderer } from "three/webgpu";
import { beforeAll, describe, expect, it } from "vitest";
import { element, stubBrowser } from "../engine/engine-headless.test-util.ts";
import { must } from "../kernel/must.test-util.ts";
import { applyNodePatches } from "../vehicle/material-seam.ts";
import { BIT_PAINT, TORN_SHAPE } from "./debris-shape.ts";
import { DebrisSystem } from "./engine-fx.ts";
import { provideNodePatches } from "./node-patches.ts";
import { type BuiltShader, buildShader, litScene, shaderRenderer, upscalerRenderer, vertexAttributes } from "./wgsl-build.test-util.ts";

stubBrowser();
beforeAll(provideNodePatches);

const BITS = 180;
const SHAPES = 4;
/** Which of the shapes a bit is stands fourth in its paint. */
const SHAPE_LANE = 3;
const RED = new THREE.Color(0.6, 0.01, 0.02);

function torn(): THREE.InstancedMesh {
  const debris = new DebrisSystem(new THREE.Scene(), BITS);
  debris.burst(new THREE.Vector3(0, 1, 0), new THREE.Vector3(1, 0, 0), BITS, RED);
  return debris["mesh"];
}

describe("given 180 bits torn off a red car", () => {
  // mutation: sed -i 's/const pick = Math.floor(Math.random() \* DEBRIS_KINDS.length);/const pick = 0;/' src/game/present/engine-fx.ts
  it("when they fly, then each is one of the four shapes in the mesh, every shape among them, six triangles a shape", () => {
    const { geometry } = torn();
    const paint = geometry.getAttribute(BIT_PAINT);
    const bits = new Set(Array.from({ length: BITS }, (_, bit) => paint.getComponent(bit, SHAPE_LANE)));
    expect([...bits].sort().join(), "shapes the bits are").toBe("0,1,2,3");
    const shape = geometry.getAttribute(TORN_SHAPE);
    const corners = Array.from(geometry.index!.array);
    for (let which = 0; which < SHAPES; which++) expect(corners.filter((corner) => shape.getX(corner) === which).length / 3, `triangles of shape ${which}`).toBe(6);
    expect(geometry.morphAttributes.position, "no morph targets: WebGPU would not tell the bits apart").toBeUndefined();
  });

  // mutation: sed -i 's/^const PAINTED_SHARE = 0.6;/const PAINTED_SHARE = 0;/' src/game/present/engine-fx.ts
  it("when their outer sides are read, then a third of them or so are the car's red, some bare steel and some black trim", () => {
    const paint = torn().geometry.getAttribute(BIT_PAINT);
    let [red, black] = [0, 0];
    for (let bit = 0; bit < BITS; bit++) {
      red += Number(Math.abs(paint.getX(bit) - RED.r) < 1e-6);
      black += Number(paint.getX(bit) < 0.05);
    }
    expect(red, "red").toBeGreaterThan(BITS / 6);
    expect(red, "red").toBeLessThan(BITS / 2);
    expect(black, "black trim").toBeGreaterThan(BITS / 4);
    expect(BITS - red - black, "bare").toBeGreaterThan(BITS / 20);
  });
});

/** The WGSL of `mesh`'s material as the warm-up builds it: with one bit out. */
function wgslOf(renderer: WebGPURenderer, mesh: THREE.InstancedMesh, material: THREE.Material): BuiltShader {
  const node = new MeshStandardNodeMaterial({ flatShading: true, side: THREE.DoubleSide });
  applyNodePatches(material, node);
  mesh.count = 1;
  return buildShader(renderer, mesh, node, litScene(renderer));
}

describe("given the bits' material on both renderers", () => {
  // mutation: sed -i 's/select(frontFacing, varying(bit.rgb), vec3(...BARE_STEEL))/vec3(...BARE_STEEL)/; s/^    node.positionNode = .*$//' src/game/present/debris-nodes.ts
  it("when WebGPU builds it with a single bit out, as the warm-up does, then each bit still picks its own shape and its outer side its own paint, inside WebGPU's limits", () => {
    const mesh = torn();
    must(mesh.material instanceof THREE.MeshStandardMaterial, "lit");
    for (const renderer of [shaderRenderer(element()), upscalerRenderer()]) {
      const built = wgslOf(renderer, mesh, mesh.material);
      expect(built.vertex, "a corner's shape is held against its bit's").toMatch(/abs\( ?\(? ?tornShape - bitPaint\.w/);
      expect(built.fragment, "a side is picked").toMatch(/isFrontFacing|front_facing/);
      expect(vertexAttributes(built), "vertex attributes").toBeLessThanOrEqual(16);
    }
  });

  // mutation: sed -i 's/ntransformed \*= step(abs/nfloat unused = step(abs/' src/game/present/debris-shape.ts
  it("when WebGL compiles it and its shadow, then both fold away every strip that is not the bit's, and the lit one picks a side", () => {
    const mesh = torn();
    must(mesh.material instanceof THREE.MeshStandardMaterial && mesh.customDepthMaterial !== undefined, "lit, with a shadow of its own");
    for (const [material, lib] of [[mesh.material, THREE.ShaderLib.standard], [mesh.customDepthMaterial, THREE.ShaderLib.depth]] as const) {
      const shader = { vertexShader: lib.vertexShader, fragmentShader: lib.fragmentShader, uniforms: {} };
      Reflect.apply(material.onBeforeCompile, material, [shader, null]);
      expect(shader.vertexShader, `${material.type}: its own shape`).toContain("transformed *= step(abs(tornShape - bitPaint.w), 0.5);");
      expect(shader.fragmentShader.includes("gl_FrontFacing ? vBitPaint : vec3(0.300, 0.315, 0.340)"), `${material.type}: a paint a side`).toBe(material === mesh.material);
    }
  });
});
