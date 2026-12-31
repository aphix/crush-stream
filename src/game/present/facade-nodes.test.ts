import { TINT_ATTRIBUTE } from "./facade-bay-parts.ts";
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
import { FACADE_BACK_MAX, FACADE_LAYERS, facadeDepth, makeFacadeMaterials, type FacadeStyle } from "./facades.ts";
import { INTERIOR_GLOW_NODE_PATCH, INTERIOR_SOLID_NODE_PATCH } from "./interiors/interior-art.ts";
import { PackedMesh } from "./interiors/interior-pack.ts";
import { glowStream, picture } from "./interiors/room-screens.ts";
import { HELD } from "../world/openworld/held-items.ts";
import { HeldArt, PHONE_NODE_PATCH } from "./held-art.ts";
import { plainMaterials } from "./prefab-materials.test-util.ts";
import { painted } from "./prefab-pieces.ts";
import { ASSET_FIT, ASSET_RECT, assetParts, makeAssetMaterials } from "./scenery-assets-art.ts";
import { ATLAS } from "./scenery-atlas/index.ts";
import { installNodePatches } from "./webgpu-boot.ts";
import { branchedImplicitReads, buildShader, fixedLevelReads, litScene, shaderRenderer, textureReads, uniformBuffers, upscalerRenderer } from "./wgsl-build.test-util.ts";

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

  it("when its source material is made, then the maps it wears for three's shader paths are filtered, not nearest: WebGPU binds no sampler for a nearest one", () => {
    const material = makeFacadeMaterials()[styles[0]!];
    for (const map of [material.map, material.emissiveMap]) {
      must(map, "a map");
      expect(map.minFilter === THREE.NearestFilter && map.magFilter === THREE.NearestFilter, "nearest on both").toBe(false);
    }
  });

  it("when it is made, then it carries the lift for the shadow pass, and building its shader changes nothing three keys that shader by: no version, no property", () => {
    const material = makeFacadeMaterials()[styles[0]!];
    expect(Reflect.get(material, "castShadowPositionNode"), "the lift the shadow pass reads").not.toBeUndefined();
    const [version, properties] = [material.version, Object.keys(material).join()];
    patched(material);
    expect(material.version, "version").toBe(version);
    expect(Object.keys(material).join(), "properties").toBe(properties);
  });

  it("when a facade mesh's depth material is built, then it carries the parapet lift", () => {
    const depth = facadeDepth(makeFacadeMaterials()[styles[0]!]);
    must(depth !== null, "a facade has a depth material");
    const node = new MeshStandardNodeMaterial();
    applyNodePatches(depth, node);
    expect(node.positionNode).not.toBeNull();
  });

  it("when a building is built for the upscaler's scene pass with last frame's data, then last frame's position is lifted by the same parapet lift as the current one; a plain pass keeps no last frame, and the velocity budget drops it", () => {
    const vertexOf = (renderer: WebGPURenderer): string => {
      installNodePatches(renderer.library);
      const mesh = new THREE.InstancedMesh(painted(buildingPieces(styles[0]!, MAT.BUILDING_WALL, false, 3, false)), makeFacadeMaterials()[styles[0]!], 2);
      const node = renderer.library.fromMaterial(mesh.material as THREE.Material);
      must(node instanceof NodeMaterial, "a node material");
      return buildShader(renderer, mesh, node).vertex;
    };
    // A building's six attributes plus its matrices overrun the 16 vertex locations, so the budgeted pass leaves last frame out: only the unbudgeted one carries it.
    const lifted = /positionPrevious = \( positionPrevious \+ (nodeConst\d+) \);/.exec(vertexOf(upscalerRenderer(false)));
    must(lifted, "last frame's position is lifted");
    expect(vertexOf(upscalerRenderer(false)), "by the lift the current position takes").toContain(`positionLocal = ( varyings.positionLocal + ${lifted[1]} );`);
    expect(vertexOf(upscalerRenderer()), "the budgeted pass").not.toContain("positionPrevious");
    expect(vertexOf(shaderRenderer(element())), "a plain pass").not.toContain("positionPrevious");
  });

  it("when a building's vertex stage is written, then a slab's uv is the block's uv in the instance's metres as the GLSL lays it: roof tiles by the scale's x and z, bays by the along-width rounded to whole bays, storeys by the scale's height", () => {
    const renderer = shaderRenderer(element());
    installNodePatches(renderer.library);
    const mesh = new THREE.InstancedMesh(painted(buildingPieces(styles[0]!, MAT.BUILDING_WALL, true, 3, false)), makeFacadeMaterials()[styles[0]!], 2);
    const node = renderer.library.fromMaterial(mesh.material as THREE.Material);
    must(node instanceof NodeMaterial, "a node material");
    const { vertex } = buildShader(renderer, mesh, node);
    expect(vertex, "roof tiles").toMatch(/\( uv \* nodeConst\d+\.xz \)/);
    expect(vertex, "bays").toMatch(/uv\.x \* max\( 1\.0, \( floor\( \( \( nodeVar\d+ \* object\.nodeUniform\d+ \) \+ 0\.5 \) \) \/ object\.nodeUniform\d+ \) \)/);
    expect(vertex, "storeys").toMatch(/step\( 0\.5, uv\.y \) \* max\( 1\.0, floor\( \( \( uv\.y \* nodeConst\d+\.y \) \+ 0\.5 \) \) \)/);
  });

  it("when each style's vertex stage is written, then a home's alone shrinks its piece of wall in the back doorway to the building's own point where the list of open back doors names it, in at most 12 uniform buffers", () => {
    const renderer = shaderRenderer(element());
    installNodePatches(renderer.library);
    const scene = litScene(renderer);
    const materials = makeFacadeMaterials();
    const shrinking = styles.filter((style) => {
      const mesh = new THREE.InstancedMesh(painted(buildingPieces(style, MAT.BUILDING_WALL, false, 3, false)), materials[style], 2);
      const node = renderer.library.fromMaterial(mesh.material as THREE.Material);
      must(node instanceof NodeMaterial, "a node material");
      const { vertex } = buildShader(renderer, mesh, node, scene);
      expect(uniformBuffers(vertex), `${style}: uniform buffers`).toBeLessThanOrEqual(12);
      const inDoorway = /if \( \( surfaceRegion\.z < -0\.5 \) \) \{\s*for \( var i : i32 = 0; i < (\d+); i \+\+ \) \{/.exec(vertex);
      if (inDoorway !== null) expect(Number(inDoorway[1]), `${style}: doors asked`).toBe(FACADE_BACK_MAX);
      return inDoorway !== null;
    });
    expect(shrinking.sort()).toEqual(["rowbrick", "rowpainted"]);
  });

  // mutation: sed -i 's/const storey = (extras.open ? windowStorey() : metres.y.sub(layerOfFace)).toVar();/const storey = windowStorey().toVar();/' src/game/present/facade-nodes.ts
  it("when each style's fragment stage is written, then only an open world house counts its rooms' storeys in metres over the street: a painted one's go by its picture, as in the GLSL", () => {
    const renderer = shaderRenderer(element());
    installNodePatches(renderer.library);
    const scene = litScene(renderer);
    const materials = makeFacadeMaterials();
    const inMetres = styles.filter((style) => {
      const mesh = new THREE.InstancedMesh(painted(buildingPieces(style, MAT.BUILDING_WALL, false, 3, false)), materials[style], 2);
      const node = renderer.library.fromMaterial(mesh.material as THREE.Material);
      must(node instanceof NodeMaterial, "a node material");
      return / - 0\.6\d* \) \/ 3\.0 \)/.test(buildShader(renderer, mesh, node, scene).fragment);
    });
    expect(inMetres.length, "open styles").toBeGreaterThan(0);
    expect(inMetres.join()).toBe(styles.filter((style) => FACADE_LAYERS[style].open === true).join());
  });

  it("when each style's fragment stage is written, then every layered strip is read at the implicit or gradient level, none at a fixed one, and none inside a branch where a quad's lanes could diverge", () => {
    const renderer = shaderRenderer(element());
    installNodePatches(renderer.library);
    const scene = litScene(renderer);
    const materials = makeFacadeMaterials();
    for (const style of styles) {
      const mesh = new THREE.InstancedMesh(painted(buildingPieces(style, MAT.BUILDING_WALL, false, 3, false)), materials[style], 2);
      const node = renderer.library.fromMaterial(mesh.material as THREE.Material);
      must(node instanceof NodeMaterial, "a node material");
      const { fragment } = buildShader(renderer, mesh, node, scene);
      expect(fixedLevelReads(fragment), `${style}: reads at a fixed level`).toBe(0);
      expect(branchedImplicitReads(fragment), `${style}: reads in a branch`).toEqual([]);
      expect(fragment.match(/textureSample(?:Grad)?\(/g)?.length ?? 0, `${style}: layered reads`).toBeGreaterThanOrEqual(3);
    }
  });
});

describe("given a number or a texture that differs from material to material", () => {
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
  it("when the kit material is built, then its colour is tinted by the instance and its glass cut, and its windows light by the shared glow", () => {
    const node = new MeshStandardNodeMaterial();
    KIT_NODE_PATCH.applyTo(node, new THREE.MeshStandardMaterial());
    expect(wraps(node, "setupDiffuseColor"), "colour").toBe(true);
    expect(node.emissiveNode, "glow").not.toBeNull();
  });

  it("when a house's kit is drawn on WebGPU, then its windows take the light of the TV that is on in it, looked up once an instance", () => {
    const node = new MeshStandardNodeMaterial();
    node.emissive.set(0xffffff);
    node.emissiveMap = new THREE.CanvasTexture(element());
    KIT_NODE_PATCH.applyTo(node, new THREE.MeshStandardMaterial());
    const mesh = new THREE.InstancedMesh(new THREE.PlaneGeometry(1, 1), new THREE.MeshStandardMaterial(), 2);
    mesh.geometry.setAttribute(TINT_ATTRIBUTE, new THREE.BufferAttribute(new Float32Array(4), 1));
    const { vertex, fragment } = buildShader(shaderRenderer(element()), mesh, node);
    expect(vertex.match(/textureLoad\(/g)?.length, "the home's share and its channel").toBe(2);
    expect(fragment, "not looked up for every pixel").not.toContain("textureLoad(");
    expect(textureReads(fragment).samplers, "the panes' picture").toBe(1);
    expect(branchedImplicitReads(fragment), "read in a branch, where the panes' bars would blur away").toEqual([]);
  });

  it("when the room surface material is built, then its colour is scaled by the baked light", () => {
    const node = new MeshBasicNodeMaterial();
    INTERIOR_SOLID_NODE_PATCH.applyTo(node, new THREE.MeshBasicMaterial());
    expect(wraps(node, "setupDiffuseColor")).toBe(true);
  });

  it("when the lamp material is built, then its colour follows the shared glow", () => {
    const node = new MeshBasicNodeMaterial();
    INTERIOR_GLOW_NODE_PATCH.applyTo(node, new THREE.MeshBasicMaterial());
    expect(wraps(node, "setupDiffuseColor")).toBe(true);
  });

  it("when a room's TV is built for WebGPU, then the shader reads the screens' atlas once, outside every branch", () => {
    const node = new MeshBasicNodeMaterial();
    INTERIOR_GLOW_NODE_PATCH.applyTo(node, new THREE.MeshBasicMaterial());
    const packed = new PackedMesh("tv", new THREE.MeshBasicMaterial({ vertexColors: true }), 6);
    const tv: [THREE.BufferGeometry, number] = [picture(1, 0.6, 0, 0.3), 0xffffff];
    packed.add([tv], 0, 0, 0, glowStream([tv]));
    const { fragment } = buildShader(shaderRenderer(element()), packed.mesh, node);
    expect(textureReads(fragment).samplers, "the atlas").toBe(1);
    expect(branchedImplicitReads(fragment), "reads in a branch").toEqual([]);
  });

  it("when a room's walls are built for WebGPU, then the shader has the light of the TVs that are on, worked out at the vertex", () => {
    const node = new MeshBasicNodeMaterial();
    INTERIOR_SOLID_NODE_PATCH.applyTo(node, new THREE.MeshBasicMaterial());
    const packed = new PackedMesh("wall", new THREE.MeshBasicMaterial({ vertexColors: true }), 6);
    packed.add([[picture(1, 0.6, 0, 0.3), 0xffffff]], 0, 0, 0);
    const { vertex, fragment } = buildShader(shaderRenderer(element()), packed.mesh, node);
    expect(vertex, "falls off with the distance").toContain("exp(");
    expect(fragment, "not worked out again for every pixel").not.toContain("exp(");
  });

  it("when a phone that is read is built for WebGPU, then the shader reads the screens' atlas once, outside every branch", () => {
    const node = new MeshBasicNodeMaterial();
    node.vertexColors = true;
    PHONE_NODE_PATCH.applyTo(node, new THREE.MeshBasicMaterial());
    const art = new HeldArt();
    art.begin();
    art.add(HELD.screen, new THREE.Matrix4(), 3);
    art.end();
    const phone = art.group.children.find((mesh) => mesh.visible);
    must(phone, "a phone is drawn");
    const { fragment } = buildShader(shaderRenderer(element()), phone, node);
    expect(textureReads(fragment).samplers, "the atlas").toBe(1);
    expect(branchedImplicitReads(fragment), "reads in a branch").toEqual([]);
  });
});

describe("given the scenery assets' materials on the WebGPU path", () => {
  const family = ASSET_FAMILIES.find((name) => ATLAS[name].tiles > 0);
  const REAL = { ...plainMaterials(new THREE.MeshBasicMaterial()), assets: makeAssetMaterials(false) };

  it("when a family's sprite material is built, then the atlas cell sets its colour, the quad is widened and the relief normal is read at the cell", () => {
    const node = patched(makeAssetMaterials(false)[ASSET_FAMILIES[0]]);
    expect(node.colorNode, "atlas colour").not.toBeNull();
    expect(node.positionNode, "widening").not.toBeNull();
    expect(node.normalNode, "relief normal").not.toBeNull();
    expect(node.normalMap, "stock normal map dropped").toBeNull();
  });

  it("when a family's tile material is built, then its colour and normal are read by layer", () => {
    must(family, "a family has tiles");
    const material = assetParts(PREFAB.assetTile, family, REAL)[0]?.material;
    must(material, `${family} has a tile part`);
    const node = patched(material);
    expect(wraps(node, "setupDiffuseColor"), "colour by layer").toBe(true);
    expect(node.normalNode, "normal by layer").not.toBeNull();
  });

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
    const lifted = /varyings\.positionPrevious = \( varyings\.positionPrevious \+ (nodeConst\d+) \);/.exec(vertexOf(upscalerRenderer()));
    must(lifted, "last frame's position is widened");
    expect(vertexOf(upscalerRenderer()), "by the widening the current position takes").toContain(`varyings.positionLocal = ( varyings.positionLocal + ${lifted[1]} );`);
    expect(vertexOf(shaderRenderer(element())), "a plain pass").not.toContain("positionPrevious");
  });
});
