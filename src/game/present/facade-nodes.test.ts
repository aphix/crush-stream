import { beforeAll, describe, expect, it } from "vitest";
import * as THREE from "three";
import { uniform } from "three/tsl";
import { MeshBasicNodeMaterial, MeshStandardNodeMaterial, NodeFrame, NodeMaterial, type WebGPURenderer } from "three/webgpu";
import { element, stubBrowser } from "../engine/engine-headless.test-util.ts";
import { MAT } from "../kernel/material-ids.ts";
import { must } from "../kernel/must.test-util.ts";
import { PREFAB } from "../world/constants.ts";
import { ASSET_FAMILIES } from "../world/scenery-assets/index.ts";
import { applyNodePatches } from "../vehicle/material-seam.ts";
import { followDraw } from "./draw-nodes.ts";
import { KIT_NODE_PATCH } from "./facade-bays.ts";
import { buildingPieces } from "./facade-mesh.ts";
import { provideNodePatches } from "./node-patches.ts";
import { FACADE_LAYERS, facadeDepth, makeFacadeMaterials, type FacadeStyle } from "./facades.ts";
import { INTERIOR_GLOW_NODE_PATCH, INTERIOR_SOLID_NODE_PATCH } from "./interiors/interior-art.ts";
import { plainMaterials } from "./prefab-materials.test-util.ts";
import { painted } from "./prefab-pieces.ts";
import { ASSET_FIT, ASSET_RECT, assetParts, makeAssetMaterials } from "./scenery-assets-art.ts";
import { ATLAS } from "./scenery-atlas/index.ts";
import { installNodePatches } from "./webgpu-boot.ts";
import { buildShader, shaderRenderer, textureReads, upscalerRenderer } from "./wgsl-build.test-util.ts";

stubBrowser();

beforeAll(provideNodePatches);

/** Whether the node material was given a method of its own (a graph wraps the stock one). */
const wraps = (node: object, method: string): boolean => Object.hasOwn(node, method);

/** The standard node material three builds from `source`, patched as the WebGPU path patches it. */
function patched(source: THREE.Material): MeshStandardNodeMaterial {
  const node = new MeshStandardNodeMaterial();
  applyNodePatches(source, node);
  return node;
}

const styles = Object.keys(FACADE_LAYERS) as FacadeStyle[];

describe("given each building style's material on the WebGPU path", () => {
  // mutation: sed -i '/^  FACADE_NODE_PATCH.provide(facadeNodes);/d' src/game/present/facade-nodes.ts
  it("when its node material is built, then the layered maps replace the stock ones, the parapet is lifted and the colour and glow wrap the stock setup", () => {
    const materials = makeFacadeMaterials();
    for (const style of styles) {
      const node = patched(materials[style]);
      expect(node.positionNode, `${style}: parapet lift`).not.toBeNull();
      expect(node.map, `${style}: stock colour map dropped`).toBeNull();
      expect(node.emissiveMap, `${style}: stock glow map dropped`).toBeNull();
      expect(node.normalMap, `${style}: stock normal map dropped`).toBeNull();
      expect(node.normalNode, `${style}: layered normal`).not.toBeNull();
      expect(wraps(node, "setupDiffuseColor"), `${style}: colour`).toBe(true);
    }
  });

  // mutation: sed -i '/^  tex.m[a-z]*Filter = /s/Linear/Nearest/' src/game/present/facades.ts
  it("when its source material is made, then the maps it wears for three's shader paths are filtered, not nearest: WebGPU binds no sampler for a nearest one", () => {
    const material = makeFacadeMaterials()[styles[0]!];
    for (const map of [material.map, material.emissiveMap]) {
      must(map, "a map");
      expect(map.minFilter === THREE.NearestFilter && map.magFilter === THREE.NearestFilter, "nearest on both").toBe(false);
    }
  });

  // mutation: sed -i 's/^  Object.assign(source, { castShadowPositionNode: liftedPosition });/  void source;/' src/game/present/facade-nodes.ts
  it("when it is built twice, then the source carries the lift for the shadow pass and its version moved once, for three's shadow cache to read it", () => {
    const material = makeFacadeMaterials()[styles[0]!];
    const before = material.version;
    patched(material);
    expect(Reflect.get(material, "castShadowPositionNode"), "the lift the shadow pass reads").not.toBeUndefined();
    expect(material.version, "bumped once").toBe(before + 1);
    patched(material);
    expect(material.version, "not again").toBe(before + 1);
  });

  // mutation: sed -i '/^  FACADE_DEPTH_NODE_PATCH.provide(depthNodes);/d' src/game/present/facade-nodes.ts
  it("when a facade mesh's depth material is built, then it carries the parapet lift", () => {
    const depth = facadeDepth(makeFacadeMaterials()[styles[0]!]);
    must(depth !== null, "a facade has a depth material");
    const node = new MeshStandardNodeMaterial();
    applyNodePatches(depth, node);
    expect(node.positionNode).not.toBeNull();
  });

  // mutation: sed -i '/^  carryToPrevious(builder, roofLift);/d' src/game/present/facade-nodes.ts
  it("when a building is built for the upscaler's scene pass, then last frame's position is lifted by the same parapet lift as the current one, and a plain pass keeps no last frame", () => {
    const vertexOf = (renderer: WebGPURenderer): string => {
      installNodePatches(renderer.library);
      const mesh = new THREE.InstancedMesh(painted(buildingPieces(styles[0]!, MAT.BUILDING_WALL, false, 3, false)), makeFacadeMaterials()[styles[0]!], 2);
      const node = renderer.library.fromMaterial(mesh.material as THREE.Material);
      must(node instanceof NodeMaterial, "a node material");
      return buildShader(renderer, mesh, node).vertex;
    };
    const lifted = /varyings\.positionPrevious = \( varyings\.positionPrevious \+ (nodeConst\d+) \);/.exec(vertexOf(upscalerRenderer()));
    must(lifted, "last frame's position is lifted");
    expect(vertexOf(upscalerRenderer()), "by the lift the current position takes").toContain(`varyings.positionLocal = ( varyings.positionLocal + ${lifted[1]} );`);
    expect(vertexOf(shaderRenderer(element())), "a plain pass").not.toContain("positionPrevious");
  });
});

describe("given a number or a texture that differs from material to material", () => {
  // mutation: sed -i 's/    if (next !== undefined) node.value = next;/    if (next !== undefined) node.value = node.value;/' src/game/present/draw-nodes.ts
  it("when it is updated for another material, then it takes that material's value and keeps its own for one it does not know", () => {
    const read = (material: THREE.Material): number | undefined => (typeof material.userData.reach === "number" ? material.userData.reach : undefined);
    const reach = followDraw(uniform(0), read);
    const frame = new NodeFrame();
    const first = new THREE.MeshBasicMaterial();
    first.userData.reach = 3;
    const second = new THREE.MeshBasicMaterial();
    second.userData.reach = 7;
    frame.material = first;
    reach.update(frame);
    expect(reach.value, "the first").toBe(3);
    frame.material = second;
    reach.update(frame);
    expect(reach.value, "the second, drawn with the first's shader").toBe(7);
    frame.material = new THREE.MeshBasicMaterial();
    reach.update(frame);
    expect(reach.value, "a material it does not know").toBe(7);
  });
});

describe("given the rowhomes' kit material and the rooms' materials on the WebGPU path", () => {
  // mutation: sed -i '/^  KIT_NODE_PATCH.provide(kitNodes);/d' src/game/present/facade-nodes.ts
  it("when the kit material is built, then its colour is tinted by the instance and its glass cut, and its windows light by the shared glow", () => {
    const node = new MeshStandardNodeMaterial();
    KIT_NODE_PATCH.applyTo(node, new THREE.MeshStandardMaterial());
    expect(wraps(node, "setupDiffuseColor"), "colour").toBe(true);
    expect(node.emissiveNode, "glow").not.toBeNull();
  });

  // mutation: sed -i '/^  INTERIOR_SOLID_NODE_PATCH.provide(solidNodes);/d' src/game/present/interiors/interior-nodes.ts
  it("when the room surface material is built, then its colour is scaled by the baked light", () => {
    const node = new MeshBasicNodeMaterial();
    INTERIOR_SOLID_NODE_PATCH.applyTo(node, new THREE.MeshBasicMaterial());
    expect(wraps(node, "setupDiffuseColor")).toBe(true);
  });

  // mutation: sed -i '/^  INTERIOR_GLOW_NODE_PATCH.provide(glowNodes);/d' src/game/present/interiors/interior-nodes.ts
  it("when the lamp material is built, then its colour follows the shared glow", () => {
    const node = new MeshBasicNodeMaterial();
    INTERIOR_GLOW_NODE_PATCH.applyTo(node, new THREE.MeshBasicMaterial());
    expect(wraps(node, "setupDiffuseColor")).toBe(true);
  });
});

describe("given the scenery assets' materials on the WebGPU path", () => {
  const family = ASSET_FAMILIES.find((name) => ATLAS[name].tiles > 0);
  const REAL = { ...plainMaterials(new THREE.MeshBasicMaterial()), assets: makeAssetMaterials(false) };

  // mutation: sed -i '/^  SPRITE_NODE_PATCH.provide(spriteNodes);/d' src/game/present/scenery-asset-nodes.ts
  it("when a family's sprite material is built, then the atlas cell sets its colour, the quad is widened and the relief normal is read at the cell", () => {
    const node = patched(makeAssetMaterials(false)[ASSET_FAMILIES[0]]);
    expect(node.colorNode, "atlas colour").not.toBeNull();
    expect(node.positionNode, "widening").not.toBeNull();
    expect(node.normalNode, "relief normal").not.toBeNull();
    expect(node.normalMap, "stock normal map dropped").toBeNull();
  });

  // mutation: sed -i '/^  TILE_NODE_PATCH.provide(tileNodes);/d' src/game/present/scenery-asset-nodes.ts
  it("when a family's tile material is built, then its colour and normal are read by layer", () => {
    must(family, "a family has tiles");
    const material = assetParts(PREFAB.assetTile, family, REAL)[0]?.material;
    must(material, `${family} has a tile part`);
    const node = patched(material);
    expect(wraps(node, "setupDiffuseColor"), "colour by layer").toBe(true);
    expect(node.normalNode, "normal by layer").not.toBeNull();
  });

  // mutation: sed -i '/^  texture.m[a-z]*Filter = /s/Linear/Nearest/' src/game/present/scenery-assets-art.ts
  it("when a family's sprite is built before its atlas has loaded, then its colour and relief are read through samplers, as the atlas will be: no texel is read one by one, since a stand-in with no sampler would leave the shader built around it without the atlas's", () => {
    const renderer = shaderRenderer(element());
    installNodePatches(renderer.library);
    const part = assetParts(PREFAB.assetCross, ASSET_FAMILIES[0], REAL)[0];
    must(part, "the cross has a part");
    const geometry = part.geometry.clone();
    geometry.setAttribute(ASSET_RECT, new THREE.InstancedBufferAttribute(new Float32Array(4), 4));
    geometry.setAttribute(ASSET_FIT, new THREE.InstancedBufferAttribute(new Float32Array(2), 2));
    const node = renderer.library.fromMaterial(part.material);
    must(node instanceof NodeMaterial, "a node material");
    const reads = textureReads(buildShader(renderer, new THREE.InstancedMesh(geometry, part.material, 1), node).fragment);
    expect(reads.loads, "texels read one by one").toBe(0);
    expect(reads.samplers, "samplers").toBeGreaterThanOrEqual(2);
  });

  // mutation: sed -i '/^    carryToPrevious(builder, widening);/d' src/game/present/scenery-asset-nodes.ts
  it("when a family's sprite is built for the upscaler's scene pass, then last frame's position is widened as the current one is, and a plain pass keeps no last frame", () => {
    const vertexOf = (renderer: WebGPURenderer): string => {
      installNodePatches(renderer.library);
      const part = assetParts(PREFAB.assetCross, ASSET_FAMILIES[0], REAL)[0];
      must(part, "the cross has a part");
      const geometry = part.geometry.clone();
      geometry.setAttribute(ASSET_RECT, new THREE.InstancedBufferAttribute(new Float32Array(4), 4));
      geometry.setAttribute(ASSET_FIT, new THREE.InstancedBufferAttribute(new Float32Array(2), 2));
      const node = renderer.library.fromMaterial(part.material);
      must(node instanceof NodeMaterial, "a node material");
      return buildShader(renderer, new THREE.InstancedMesh(geometry, part.material, 1), node).vertex;
    };
    expect(vertexOf(upscalerRenderer()), "the upscaler's scene pass").toMatch(/varyings\.positionPrevious = \( varyings\.positionPrevious \+ nodeConst\d+ \);/);
    expect(vertexOf(shaderRenderer(element())), "a plain pass").not.toContain("positionPrevious");
  });
});
