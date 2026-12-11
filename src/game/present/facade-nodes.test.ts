import { beforeAll, describe, expect, it } from "vitest";
import * as THREE from "three";
import { uniform } from "three/tsl";
import { MeshBasicNodeMaterial, MeshStandardNodeMaterial, NodeFrame } from "three/webgpu";
import { stubBrowser } from "../engine/engine-headless.test-util.ts";
import { must } from "../kernel/must.test-util.ts";
import { PREFAB } from "../world/constants.ts";
import { ASSET_FAMILIES } from "../world/scenery-assets/index.ts";
import { applyNodePatches } from "../vehicle/material-seam.ts";
import { followDraw } from "./draw-nodes.ts";
import { KIT_NODE_PATCH } from "./facade-bays.ts";
import { provideNodePatches } from "./node-patches.ts";
import { FACADE_LAYERS, facadeDepth, makeFacadeMaterials, type FacadeStyle } from "./facades.ts";
import { INTERIOR_GLOW_NODE_PATCH, INTERIOR_SOLID_NODE_PATCH } from "./interiors/interior-art.ts";
import { plainMaterials } from "./prefab-materials.test-util.ts";
import { assetParts, makeAssetMaterials } from "./scenery-assets-art.ts";
import { ATLAS } from "./scenery-atlas/index.ts";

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
});
