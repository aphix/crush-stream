import * as THREE from "three";
import { MeshStandardNodeMaterial } from "three/webgpu";
import { beforeAll, describe, expect, it } from "vitest";
import { element, stubBrowser } from "../engine/engine-headless.test-util.ts";
import { must } from "../kernel/must.test-util.ts";
import { applyNodePatches } from "../vehicle/material-seam.ts";
import { BIT_PAINT } from "./debris-shape.ts";
import { DebrisSystem } from "./engine-fx.ts";
import { provideNodePatches } from "./node-patches.ts";
import { buildShader, litScene, shaderRenderer, upscalerRenderer, vertexAttributes } from "./wgsl-build.test-util.ts";

stubBrowser();
beforeAll(provideNodePatches);

const BITS = 180;
const SHAPES = 4;
const RED = new THREE.Color(0.6, 0.01, 0.02);

function torn(): DebrisSystem {
  const debris = new DebrisSystem(new THREE.Scene(), BITS);
  debris.burst(new THREE.Vector3(0, 1, 0), new THREE.Vector3(1, 0, 0), BITS, RED);
  return debris;
}

describe("given 180 bits torn off a red car", () => {
  // mutation: sed -i 's/const pick = Math.floor(Math.random() \* DEBRIS_KINDS.length);/const pick = 0;/' src/game/present/engine-fx.ts
  it("when they fly, then each is one of four shapes, every shape among them, in one mesh of six triangles a bit", () => {
    const debris = torn();
    const seen = new Set<number>();
    for (let bit = 0; bit < BITS; bit++) {
      const weights = debris["weights"].subarray(bit * SHAPES, (bit + 1) * SHAPES);
      expect(weights.reduce((sum, weight) => sum + weight, 0), `bit ${bit}, its shapes' weights`).toBe(1);
      seen.add(weights.indexOf(1));
    }
    expect(seen.size, "shapes seen").toBe(SHAPES);
    const { geometry } = debris["mesh"];
    expect(geometry.index!.count / 3, "triangles a bit").toBe(6);
    expect(geometry.morphAttributes.position, "shapes besides the mesh's own").toHaveLength(SHAPES - 1);
  });

  // mutation: sed -i 's/^const PAINTED_SHARE = 0.6;/const PAINTED_SHARE = 0;/' src/game/present/engine-fx.ts
  it("when their outer sides are read, then a third of them or so are the car's red, some bare steel and some black trim", () => {
    const paint = torn()["mesh"].geometry.getAttribute(BIT_PAINT);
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

describe("given the bits' material on both renderers", () => {
  // mutation: sed -i 's/select(frontFacing, varying(attribute(BIT_PAINT, "vec3")), vec3(...BARE_STEEL))/vec3(...BARE_STEEL)/' src/game/present/debris-nodes.ts
  it("when their shaders are built, then the side facing out reads the bit's own paint and the other the steel, inside WebGPU's limits", () => {
    const { mesh } = { mesh: torn()["mesh"] };
    const { material } = mesh;
    must(material instanceof THREE.MeshStandardMaterial, "lit");
    const shader = { vertexShader: THREE.ShaderLib.standard.vertexShader, fragmentShader: THREE.ShaderLib.standard.fragmentShader, uniforms: {} };
    Reflect.apply(material.onBeforeCompile, material, [shader, null]);
    expect(shader.vertexShader, "WebGL passes the paint on").toContain("vBitPaint = bitPaint;");
    expect(shader.fragmentShader, "WebGL picks a side").toContain("diffuseColor.rgb *= gl_FrontFacing ? vBitPaint : vec3(0.300, 0.315, 0.340);");
    for (const renderer of [shaderRenderer(element()), upscalerRenderer()]) {
      const node = new MeshStandardNodeMaterial({ flatShading: true, side: THREE.DoubleSide });
      applyNodePatches(material, node);
      const built = buildShader(renderer, mesh, node, litScene(renderer));
      expect(built.vertex, "WebGPU passes the paint on").toContain("bitPaint");
      expect(built.fragment, "WebGPU picks a side").toMatch(/isFrontFacing|front_facing/);
      expect(vertexAttributes(built), "vertex attributes").toBeLessThanOrEqual(16);
    }
  });
});
