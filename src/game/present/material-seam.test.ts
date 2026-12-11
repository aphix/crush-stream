import { beforeAll, describe, expect, it, vi } from "vitest";
import * as THREE from "three";
import { MaterialReferenceNode, MeshStandardNodeMaterial, NodeFrame, NodeMaterial, PointsNodeMaterial, TextureNode, type Node } from "three/webgpu";
import { element, stubBrowser } from "../engine/engine-headless.test-util.ts";
import { MAT } from "../kernel/material-ids.ts";
import { must } from "../kernel/must.test-util.ts";
import { compileHooks } from "../vehicle/car-detail-map.test-util.ts";
import { tagMaterial } from "../vehicle/material-class.ts";
import { applyNodePatches, NodePatch, patchMaterial } from "../vehicle/material-seam.ts";
import { CardboardBoxes } from "./cardboard-art.ts";
import { provideNodePatches } from "./node-patches.ts";
import { installNodePatches } from "./webgpu-boot.ts";
import { buildShader, shaderRenderer } from "./wgsl-build.test-util.ts";

stubBrowser();

beforeAll(provideNodePatches);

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

/** Every node reachable from `root`, once each. */
function nodesUnder(root: Node | null): Node[] {
  const seen = new Set<Node>();
  const visit = (node: Node): void => {
    if (seen.has(node)) return;
    seen.add(node);
    for (const child of node.getChildren()) visit(child);
  };
  if (root !== null) visit(root);
  return [...seen];
}

/** The value `reference` holds once three has updated it for a render object that wears `material`. */
function readFor(reference: MaterialReferenceNode, material: THREE.Material): unknown {
  const frame = new NodeFrame();
  frame.material = material;
  reference.updateReference(frame);
  reference.update(frame);
  return reference.node !== null && "value" in reference.node ? reference.node.value : undefined;
}

function materialReferenceTo(root: Node | null, property: string): MaterialReferenceNode {
  const found = nodesUnder(root).find((node) => node instanceof MaterialReferenceNode && node.property === property);
  must(found instanceof MaterialReferenceNode, `the graph reads ${property} through a material reference`);
  return found;
}

describe("given the node graph built for one tagged material, which three shares between materials of the same cache key", () => {
  // mutation: sed -i 's/const ownFamily = int(familyOfId(int(materialProperty("userData.materialClass", "float"))));/const ownFamily = int(0);/' src/game/vehicle/material-class-nodes.ts
  it("when it is updated for a material of another class, then its family input is that material's class", () => {
    const stone = tagMaterial(new THREE.MeshStandardMaterial(), MAT.STONE, 0.2);
    const wood = tagMaterial(new THREE.MeshStandardMaterial(), MAT.WOOD, 0.9);
    expect(stone.userData.materialClass, "control: the two classes differ").not.toBe(wood.userData.materialClass);
    const node = new MeshStandardNodeMaterial();
    applyNodePatches(stone, node);
    const family = materialReferenceTo(node.roughnessNode, "userData.materialClass");
    expect(readFor(family, stone), "stone").toBe(stone.userData.materialClass);
    expect(readFor(family, wood), "wood, drawn with stone's shader").toBe(wood.userData.materialClass);
  });

  // mutation: sed -i 's/const wetShare = materialProperty("userData.wetShare", "float");/const wetShare = float(1);/' src/game/vehicle/material-class-nodes.ts
  it("when it is updated for a material of another wetness, then its wetness input is that material's share", () => {
    const dry = tagMaterial(new THREE.MeshStandardMaterial(), MAT.STONE, 0.2);
    const wet = tagMaterial(new THREE.MeshStandardMaterial(), MAT.STONE, 0.9);
    const node = new MeshStandardNodeMaterial();
    applyNodePatches(dry, node);
    const share = materialReferenceTo(node.roughnessNode, "userData.wetShare");
    expect(readFor(share, dry), "the first").toBe(0.2);
    expect(readFor(share, wet), "the second, drawn with the first's shader").toBe(0.9);
  });

  it("when its buffers are counted, then every family table is in one uniform buffer", () => {
    const node = new MeshStandardNodeMaterial();
    applyNodePatches(tagMaterial(new THREE.MeshStandardMaterial(), MAT.STONE), node);
    const buffers = [node.roughnessNode, node.metalnessNode, node.normalNode].flatMap((root) => nodesUnder(root).filter((candidate) => "isBufferNode" in candidate));
    expect(new Set(buffers).size, "uniform buffers (WebGPU allows 12 a stage, and the lights, shadows and object groups take their own)").toBe(1);
  });
});

describe("given the node graph built for one cardboard material, which three shares between materials of the same cache key", () => {
  // mutation: sed -i '/^  sample.onObjectUpdate(({ material }) => {/,/^  });/d' src/game/present/cardboard-nodes.ts
  it("when it is updated for another material, then it samples that material's map and takes its colour", () => {
    const first = cardboardMaterial();
    const second = cardboardMaterial();
    second.map = new THREE.Texture();
    second.color.set(0x336699);
    const node = new MeshStandardNodeMaterial();
    applyNodePatches(first, node);
    const sample = nodesUnder(node.colorNode).find((candidate) => candidate instanceof TextureNode);
    must(sample instanceof TextureNode, "the colour reads a texture");
    const frame = new NodeFrame();
    frame.material = second;
    sample.update(frame);
    expect(sample.value, "the texture drawn").toBe(second.map);
    expect(readFor(materialReferenceTo(node.colorNode, "color"), second), "the colour drawn").toBe(second.color);
  });
});

describe("given the seam installed on a node library", () => {
  const stockLibrary = (): Parameters<typeof installNodePatches>[0] => ({ fromMaterial: (material) => (material instanceof THREE.MeshStandardMaterial ? new MeshStandardNodeMaterial() : null) });

  // mutation: sed -i '/^      applyNodePatches(material, built);/d' src/game/present/webgpu-boot.ts
  it("when it builds a node material for a tagged material, then the node material wears the tag's graph", () => {
    const library = stockLibrary();
    installNodePatches(library);
    const built = library.fromMaterial(tagMaterial(new THREE.MeshStandardMaterial(), MAT.CONCRETE));
    must(built instanceof MeshStandardNodeMaterial, "a standard node material");
    expect(built.roughnessNode, "roughness node").not.toBeNull();
  });

  // mutation: sed -i 's/    if (built === null) return discardingNodeMaterial(material);/    if (built === null) return built;/' src/game/present/webgpu-boot.ts
  it("when it is asked for a ShaderMaterial, then it gets a node material that discards every fragment, and says so once", () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    const library = stockLibrary();
    installNodePatches(library);
    const sky = new THREE.ShaderMaterial();
    sky.name = "seam-test-sky";
    for (let draw = 0; draw < 2; draw++) {
      const built = library.fromMaterial(sky);
      must(built instanceof NodeMaterial, "a node material");
      expect(built.maskNode, "mask node").not.toBeNull();
    }
    expect(warn.mock.calls.filter(([text]) => String(text).includes("seam-test-sky")), "warnings").toHaveLength(1);
    warn.mockRestore();
  });

  // mutation: sed -i 's/      if (hasUnportedHook(material)) notYetOnWebGpu/      if (false) notYetOnWebGpu/' src/game/present/webgpu-boot.ts
  it("when it builds node materials for a material with a raw GLSL hook and for one only a patch site hooked, then it says so of the raw hook alone", () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    const library = stockLibrary();
    installNodePatches(library);
    const raw = new THREE.MeshStandardMaterial();
    raw.name = "seam-test-raw";
    raw.onBeforeCompile = () => {};
    const patched = tagMaterial(new THREE.MeshStandardMaterial(), MAT.CONCRETE);
    patched.name = "seam-test-patched";
    const rawUnderPatch = tagMaterial(new THREE.MeshStandardMaterial(), MAT.CONCRETE);
    rawUnderPatch.name = "seam-test-raw-under-patch";
    rawUnderPatch.onBeforeCompile = () => {};
    const rawBeforePatch = new THREE.MeshStandardMaterial();
    rawBeforePatch.name = "seam-test-raw-before-patch";
    rawBeforePatch.onBeforeCompile = () => {};
    tagMaterial(rawBeforePatch, MAT.CONCRETE);
    for (const material of [raw, patched, rawUnderPatch, rawBeforePatch]) library.fromMaterial(material);
    const said = warn.mock.calls.map(([text]) => String(text)).filter((text) => text.includes("seam-test-"));
    expect(said.some((text) => text.includes('"seam-test-raw"')), "a raw hook").toBe(true);
    expect(said.some((text) => text.includes('"seam-test-patched"')), "a patch site's hook").toBe(false);
    expect(said.some((text) => text.includes('"seam-test-raw-under-patch"')), "a raw hook set after a patch").toBe(true);
    expect(said.some((text) => text.includes('"seam-test-raw-before-patch"')), "a raw hook a patch chained").toBe(true);
    warn.mockRestore();
  });

  // mutation: sed -i '/^      if (built instanceof PointsNodeMaterial) built.colorNode/d' src/game/present/webgpu-boot.ts
  it("when a points material with a sprite map is built, then its shader asks for no uv the geometry lacks: a point is one pixel there", () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    const library = { fromMaterial: (material: THREE.Material): THREE.Material | null => (material instanceof THREE.PointsMaterial ? Object.assign(new PointsNodeMaterial(), { map: material.map }) : null) };
    installNodePatches(library);
    const sprite = new THREE.PointsMaterial({ map: new THREE.Texture() });
    const geometry = new THREE.BufferGeometry();
    geometry.setAttribute("position", new THREE.BufferAttribute(new Float32Array(3), 3));
    const built = library.fromMaterial(sprite);
    must(built instanceof NodeMaterial, "a node material");
    buildShader(shaderRenderer(element()), new THREE.Points(geometry, sprite), built);
    expect(warn.mock.calls.filter(([text]) => String(text).includes('"uv"')), "uv warnings").toHaveLength(0);
    warn.mockRestore();
  });
});
