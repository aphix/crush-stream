import { describe, expect, it } from "vitest";
import * as THREE from "three";
import { reference, uniform, vec4 } from "three/tsl";
import { MaterialReferenceNode, Node, NodeFrame, NodeMaterial, ReferenceNode, type NodeBuilder } from "three/webgpu";
import { element, stubBrowser } from "../engine/engine-headless.test-util.ts";
import { NodePatch, patchMaterial } from "../vehicle/material-seam.ts";
import { ShaderPort, portShader } from "./shader-port.ts";
import { installNodePatches } from "./webgpu-boot.ts";
import { buildAsDrawn, refreshesEveryFrame, refreshOnLaterFrame, shaderRenderer } from "./wgsl-build.test-util.ts";

stubBrowser();

const PORTED = new ShaderPort("observer-test");
PORTED.provide((source) => {
  const material = new NodeMaterial();
  material.colorNode = vec4(reference("value", "float", source.uniforms.level), 0, 0, 1);
  return material;
});

const PATCHED = new NodePatch("observer-test-patch");
PATCHED.provide((node) => {
  node.colorNode = vec4(uniform(0).onFrameUpdate(() => undefined), 0, 0, 1);
});

/** `material` drawn on a quad as the WebGPU path builds it: the game's own material handed to the builder, its node form answered by the seam. */
function drawn(material: THREE.Material): NodeBuilder {
  const renderer = shaderRenderer(element());
  installNodePatches(renderer.library);
  return buildAsDrawn(renderer, new THREE.Mesh(new THREE.PlaneGeometry(), material), material);
}

describe("given a ported GLSL material whose node graph reads its uniform each frame", () => {
  it("when its uniform changes after its first draw, then the next draw is refreshed in full and its node reads the new value", () => {
    const source = portShader(new THREE.ShaderMaterial({ uniforms: { level: { value: 1 } } }), PORTED);
    const builder = drawn(source);
    const frame = Object.assign(new NodeFrame(), { object: new THREE.Mesh(), material: source });
    const references = (Reflect.get(builder, "updateNodes") as Node[]).filter((node) => node instanceof ReferenceNode && !(node instanceof MaterialReferenceNode));
    const reading = (): unknown => {
      frame.renderId++;
      for (const node of references) frame.updateNode(node);
      return Reflect.get(Reflect.get(references[0]!, "node"), "value");
    };
    expect(reading(), "the first draw").toBe(1);
    source.uniforms.level!.value = 5;
    expect(refreshOnLaterFrame(builder), "the next draw's refresh (2 is full)").toBe(THREE.RenderObjectRefreshType.FULL);
    expect(reading(), "the next draw").toBe(5);
  });
});

describe("given a stock material patched with a node that updates every frame", () => {
  it("when it is drawn, then its draw is refreshed in full on every later frame", () => {
    const material = patchMaterial(new THREE.MeshBasicMaterial(), { glsl: () => undefined, key: (previous) => previous(), node: PATCHED });
    const builder = drawn(material);
    expect(refreshOnLaterFrame(builder)).toBe(THREE.RenderObjectRefreshType.FULL);
    expect(refreshOnLaterFrame(builder)).toBe(THREE.RenderObjectRefreshType.FULL);
  });
});

describe("given materials whose node graphs only three's own nodes update", () => {
  it("when a plain lit material and a textured basic material are drawn, then three's own observer decides their refresh (guard)", () => {
    expect(refreshesEveryFrame(drawn(new THREE.MeshStandardMaterial())), "a plain lit material").toBe(false);
    const map = new THREE.DataTexture(new Uint8Array([255, 255, 255, 255]), 1, 1);
    map.needsUpdate = true;
    expect(refreshesEveryFrame(drawn(new THREE.MeshBasicMaterial({ map }))), "a textured basic material, whose texture matrix three updates").toBe(false);
  });
});
