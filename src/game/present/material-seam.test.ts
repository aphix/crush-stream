import { beforeAll, describe, expect, it, vi } from "vitest";
import * as THREE from "three";
import { MeshStandardNodeMaterial, NodeMaterial } from "three/webgpu";
import { stubBrowser } from "../engine/engine-headless.test-util.ts";
import { MAT } from "../kernel/material-ids.ts";
import { must } from "../kernel/must.test-util.ts";
import { compileHooks } from "../vehicle/car-detail-map.test-util.ts";
import { provideSurfaceNodes } from "../vehicle/material-class-nodes.ts";
import { tagMaterial } from "../vehicle/material-class.ts";
import { applyNodePatches, NodePatch, patchMaterial } from "../vehicle/material-seam.ts";
import { CardboardBoxes } from "./cardboard-art.ts";
import { provideCardboardNodes } from "./cardboard-nodes.ts";

stubBrowser();

beforeAll(() => {
  provideSurfaceNodes();
  provideCardboardNodes();
});

/** The cardboard box pile's one material: kraft map, tiled per metre, then tagged as cardboard. */
function cardboardMaterial(): THREE.MeshStandardMaterial {
  const material = new CardboardBoxes(1).mesh.material;
  must(material instanceof THREE.MeshStandardMaterial, "the cardboard pile wears a standard material");
  return material;
}

describe("given a standard material tagged as concrete", () => {
  it("when WebGL compiles it, then the program carries the surface uniforms and its own key", () => {
    const material = tagMaterial(new THREE.MeshStandardMaterial({ color: 0x884422, roughness: 0.7 }), MAT.CONCRETE);
    const shader = compileHooks(material);
    expect(shader.uniforms.materialId, "the family uniform").toBeDefined();
    expect(shader.fragmentShader, "the family tables in the fragment shader").toContain("MATERIAL_ENV");
    expect(material.customProgramCacheKey().endsWith("|surf"), `program key ${material.customProgramCacheKey()}`).toBe(true);
  });

  it("when WebGPU builds its node material, then the surface graph sets that material's roughness, metalness and normal", () => {
    const material = tagMaterial(new THREE.MeshStandardMaterial({ color: 0x884422, roughness: 0.7 }), MAT.CONCRETE);
    const node = new MeshStandardNodeMaterial();
    applyNodePatches(material, node);
    expect(node.roughnessNode, "roughness node").not.toBeNull();
    expect(node.metalnessNode, "metalness node").not.toBeNull();
    expect(node.normalNode, "normal node").not.toBeNull();
  });

  it("when WebGPU builds the node material of a material nobody patched, then it is left as three made it", () => {
    const node = new MeshStandardNodeMaterial();
    applyNodePatches(new THREE.MeshStandardMaterial(), node);
    expect(node.roughnessNode, "roughness node").toBeNull();
    expect(node.normalNode, "normal node").toBeNull();
    expect(node.colorNode, "colour node").toBeNull();
  });
});

describe("given the cardboard box pile's material, tiled per metre and then tagged", () => {
  it("when WebGL compiles it, then both patches' GLSL is in the program, the tiling first, and the key chains them", () => {
    const material = cardboardMaterial();
    const shader = compileHooks(material);
    expect(shader.vertexShader, "the tiling's face metres").toContain("faceMetres");
    expect(shader.vertexShader, "the surface class's vertex attribute").toContain("vMaterialAttribute");
    expect(material.customProgramCacheKey(), "program key").toBe("cardboard-tiled-1|surf");
  });

  it("when WebGPU builds its node material, then the tiling sets its colour node and the surface graph its roughness", () => {
    const material = cardboardMaterial();
    const node = new MeshStandardNodeMaterial();
    applyNodePatches(material, node);
    expect(node.colorNode, "colour node: the map tiled per metre").not.toBeNull();
    expect(node.roughnessNode, "roughness node: the surface graph").not.toBeNull();
  });
});

describe("given a patch site whose node graph has not been provided", () => {
  it("when WebGPU builds two materials patched there, then it says so once and leaves both as three made them", () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    const missing = new NodePatch("not-yet-ported");
    const patched = [0, 1].map(() => patchMaterial(new THREE.MeshStandardMaterial(), { glsl: () => {}, key: (previous) => previous(), node: missing }));
    for (const material of patched) {
      const node = new NodeMaterial();
      applyNodePatches(material, node);
      expect(node.colorNode, "colour node").toBeNull();
    }
    expect(warn, "warnings").toHaveBeenCalledTimes(1);
    warn.mockRestore();
  });
});
