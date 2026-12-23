import { beforeAll, describe, expect, it } from "vitest";
import * as THREE from "three";
import { MeshStandardNodeMaterial, NodeMaterial } from "three/webgpu";
import { element, stubBrowser } from "../engine/engine-headless.test-util.ts";
import { MAT, type MaterialId } from "../kernel/material-ids.ts";
import { must } from "../kernel/must.test-util.ts";
import { compileHooks } from "../vehicle/car-detail-map.test-util.ts";
import { tagMaterial } from "../vehicle/material-class.ts";
import { applyNodePatches } from "../vehicle/material-seam.ts";
import { GROUND_LEVEL } from "../scenes/constants.ts";
import { groundMaterial } from "../scenes/ground-stack.ts";
import { FountainSystem } from "./fountain-system.ts";
import { dressPaving, layBrick } from "./ground-relief.ts";
import { provideNodePatches } from "./node-patches.ts";
import { LeafMaterial, leafDepth, NatureMaterial } from "./nature-look.ts";
import { materialReferenceTo, readFor, valueOf } from "./node-graph.test-util.ts";
import { makePrefabMaterials, raceTextures } from "./prefabs.ts";
import { applyMacro, applyMottle } from "./track-mesh.ts";
import { applyWaterLook } from "./water-look.ts";
import { installNodePatches } from "./webgpu-boot.ts";
import { branchedImplicitReads, buildShader, fixedLevelReads, hashNumbers, litScene, shaderRenderer } from "./wgsl-build.test-util.ts";

stubBrowser();

beforeAll(provideNodePatches);

/** Whether the node material was given a method of its own (a graph wraps the stock one), as the stock class has none of its own. */
const wraps = (node: object, method: string): boolean => Object.hasOwn(node, method);

/** The standard node material three builds from `source`, patched as the WebGPU path patches it. */
function patched(source: THREE.Material): MeshStandardNodeMaterial {
  const node = new MeshStandardNodeMaterial();
  applyNodePatches(source, node);
  return node;
}

const terrain = (id: MaterialId) => tagMaterial(new THREE.MeshStandardMaterial({ vertexColors: true }), id);
/** A terrain material of class `id` without the surface tag, whose own graph also wraps the diffuse colour: a row on it sees only its site's patch. */
function untagged(id: MaterialId): THREE.MeshStandardMaterial {
  const material = new THREE.MeshStandardMaterial({ vertexColors: true });
  material.userData.materialClass = id;
  return material;
}

describe("given the nature and leaf materials on the WebGPU path", () => {
  it("when its node material is built, then the nature look wraps the diffuse colour", () => {
    expect(wraps(patched(new NatureMaterial()), "setupDiffuseColor")).toBe(true);
  });

  it("when the leaf material is built, then the atlas sets its colour, the clumps wrap its diffuse colour and its normal keeps one side for leaves", () => {
    const node = patched(new LeafMaterial(new THREE.Texture()));
    expect(node.colorNode, "colour node: the atlas for leaf fragments").not.toBeNull();
    expect(wraps(node, "setupDiffuseColor"), "clumps").toBe(true);
    expect(wraps(node, "setupNormal"), "normal").toBe(true);
  });

  it("when the leaf shadow depth material is built, then leaf fragments are cut by the atlas's alpha", () => {
    const depth = leafDepth(new LeafMaterial(new THREE.Texture()));
    const node = new NodeMaterial();
    applyNodePatches(depth!, node);
    expect(node.maskNode).not.toBeNull();
  });

  it("when the leaf graph is updated for another leaf material, then it takes that material's colour", () => {
    const first = new LeafMaterial(new THREE.Texture());
    const second = new LeafMaterial(new THREE.Texture());
    second.color.set(0x336699);
    const reference = materialReferenceTo(patched(first).colorNode, "color");
    expect(readFor(reference, second), "the colour drawn").toBe(second.color);
  });

  it("when a leaf card and the bark are seen from behind, then the leaf's normal is turned back to the way it was modelled, and the bark's stays turned to the eye", () => {
    const normal = patched(new LeafMaterial(new THREE.Texture())).setupNormal();
    /** The normal's height at a fragment of class `id`, whose modelled normal is straight up and which three has turned over. */
    const heightOf = (id: MaterialId): unknown => {
      const lanes = valueOf(normal, (node) => {
        if (node.type === "MaterialNode") return [0, -1, 0];
        if (node.type === "FrontFacingNode") return false;
        return "isShaderCallNodeInternal" in node ? id : undefined;
      });
      must(typeof lanes === "object", "a normal has three lanes");
      return lanes[1];
    };
    expect(heightOf(MAT.CONIFER_FOLIAGE), "a leaf").toBe(1);
    expect(heightOf(MAT.TREE_BARK), "bark").toBe(-1);
  });
});

describe("given the materials whose colour comes from hashed noise, built for both renderers", () => {
  it("when their shaders are written, then WebGPU hashes with every number WebGL does, so moss, dust, ground patches, bricks and caustics lie in the same places", () => {
    const mottled = terrain(MAT.GENERIC);
    applyMottle(mottled);
    const strip = terrain(MAT.GENERIC);
    applyMacro(strip);
    const bricks = untagged(MAT.CONCRETE);
    dressPaving(bricks);
    layBrick(bricks);
    const pool = new THREE.MeshStandardMaterial({ vertexColors: true });
    applyWaterLook(pool);
    const renderer = shaderRenderer(element());
    installNodePatches(renderer.library);
    const scene = litScene(renderer);
    for (const [name, material] of Object.entries({ rock: tagMaterial(new NatureMaterial(), MAT.GENERIC), tree: tagMaterial(new LeafMaterial(), MAT.GENERIC), terrain: mottled, strip, bricks, pool })) {
      const node = renderer.library.fromMaterial(material);
      must(node instanceof NodeMaterial, "a node material");
      const { all, differing } = hashNumbers(compileHooks(material).fragmentShader, buildShader(renderer, new THREE.Mesh(new THREE.PlaneGeometry(2, 2), material), node, scene).fragment);
      expect(all.length, `${name}: numbers in the GLSL's hashes`).toBeGreaterThanOrEqual(2);
      expect(differing.join(), `${name}: hash numbers that differ`).toBe("");
    }
  });
});

describe("given the terrain, ground-layer, paving, water and spark materials on the WebGPU path", () => {
  it("when terrain of natural ground and of paved ground is built, then each wraps its diffuse colour", () => {
    const natural = untagged(MAT.GENERIC);
    applyMottle(natural);
    const paved = untagged(MAT.CONCRETE);
    applyMottle(paved);
    expect(wraps(patched(natural), "setupDiffuseColor"), "natural").toBe(true);
    expect(wraps(patched(paved), "setupDiffuseColor"), "paved").toBe(true);
  });

  it("when a natural strip is built, then the macro tint wraps its diffuse colour", () => {
    const strip = untagged(MAT.GENERIC);
    applyMacro(strip);
    expect(wraps(patched(strip), "setupDiffuseColor")).toBe(true);
  });

  it("when an opaque ground layer is built, then its clip position is lifted toward the camera", () => {
    const layer = groundMaterial(terrain(MAT.GENERIC), GROUND_LEVEL.marking);
    expect(wraps(patched(layer), "setupModelViewProjection")).toBe(true);
  });

  it("when a slab is built, then its maps read the ground point and its colour can take the brick bond", () => {
    const slab = terrain(MAT.CONCRETE);
    dressPaving(slab);
    layBrick(slab);
    const node = patched(slab);
    expect(wraps(node, "setup"), "uv").toBe(true);
    expect(wraps(node, "setupDiffuseColor"), "bond").toBe(true);
  });

  it("when a slab's fragment stage is written, then the relief's tangent frame is made from the one uv its map is read with: no frame comes from the mesh's own uv", () => {
    const slab = terrain(MAT.CONCRETE);
    dressPaving(slab);
    const renderer = shaderRenderer(element());
    installNodePatches(renderer.library);
    const node = renderer.library.fromMaterial(slab);
    must(node instanceof NodeMaterial, "a node material");
    // Lit: an unlit build never reads the normal, so its map and frame are not written at all.
    const { fragment } = buildShader(renderer, new THREE.InstancedMesh(new THREE.BoxGeometry(2, 0.1, 4), slab, 2), node, litScene(renderer));
    const read = /textureSample\( \w+, \w+_sampler, \( object\.\w+ \* vec3<f32>\( (nodeVarying\d+)\.xy, 1\.0 \) \)\.xy \)/.exec(fragment);
    must(read, "the map is read with the slab's uv");
    const frames = new Set([...fragment.matchAll(/dpdx\( (nodeVarying\d+)(?:\.xy)? \)/g)].map((match) => match[1]!));
    expect(frames.size, "one uv makes the frame").toBe(1);
    expect(frames.has(read[1]!), "the uv the map is read with").toBe(true);
  });

  it("when the terrain's and the slabs' fragment stages are written, then every texture read is at the implicit or gradient level, none at a fixed one, and none sits in a branch a quad's lanes could split", () => {
    const renderer = shaderRenderer(element());
    installNodePatches(renderer.library);
    const scene = litScene(renderer);
    const textures = raceTextures();
    const natural = tagMaterial(new THREE.MeshStandardMaterial({ vertexColors: true, map: textures.detail }), MAT.GENERIC);
    applyMottle(natural);
    const strip = tagMaterial(new THREE.MeshStandardMaterial({ vertexColors: true, map: textures.detail }), MAT.GENERIC);
    applyMacro(strip);
    const paving = makePrefabMaterials(textures, true).paving;
    must(paving instanceof THREE.MeshStandardMaterial, "paving is a standard material");
    const bricks = paving.clone();
    layBrick(bricks);
    const draws = [
      new THREE.Mesh(new THREE.PlaneGeometry(2, 2), natural),
      new THREE.Mesh(new THREE.PlaneGeometry(2, 2), strip),
      new THREE.InstancedMesh(new THREE.BoxGeometry(2, 0.1, 4), paving, 2),
      new THREE.InstancedMesh(new THREE.BoxGeometry(2, 0.1, 4), bricks, 2),
    ];
    for (const mesh of draws) {
      const node = renderer.library.fromMaterial(mesh.material as THREE.Material);
      must(node instanceof NodeMaterial, "a node material");
      const { fragment } = buildShader(renderer, mesh, node, scene);
      expect(fixedLevelReads(fragment), `${mesh.type}: reads at a fixed level`).toBe(0);
      expect(branchedImplicitReads(fragment), `${mesh.type}: reads in a branch`).toEqual([]);
    }
  });

  it("when a pool is built, then the caustics wrap its colour and the glints join its emissive", () => {
    const pool = new THREE.MeshStandardMaterial({ vertexColors: true });
    applyWaterLook(pool);
    const node = patched(pool);
    expect(wraps(node, "setupDiffuseColor"), "caustics").toBe(true);
    expect(node.emissiveNode, "glints").not.toBeNull();
  });
});

describe("given the node graph of the fountain's sparks, which three shares between materials of one cache key", () => {
  it("when the sparks are built, then their position, colour and cull are set", () => {
    const node = new NodeMaterial();
    applyNodePatches(sparkMaterial(), node);
    expect(node.positionNode, "flight").not.toBeNull();
    expect(node.colorNode, "fade").not.toBeNull();
    expect(node.maskNode, "cull").not.toBeNull();
  });

  it("when it is updated for another fountain's material, then its clock is that material's", () => {
    const first = sparkMaterial();
    const second = sparkMaterial();
    first.userData.fxTime = 1;
    second.userData.fxTime = 7;
    const node = new NodeMaterial();
    applyNodePatches(first, node);
    const clock = materialReferenceTo(node.positionNode, "userData.fxTime");
    expect(readFor(clock, first), "the first").toBe(1);
    expect(readFor(clock, second), "the second, drawn with the first's shader").toBe(7);
  });
});

/** The spark material of a new fountain. */
function sparkMaterial(): THREE.PointsMaterial {
  const scene = new THREE.Scene();
  new FountainSystem(scene, 8);
  const points = scene.children.find((child): child is THREE.Points => child instanceof THREE.Points);
  const material = points?.material;
  if (!(material instanceof THREE.PointsMaterial)) throw new Error("the fountain draws no points");
  return material;
}
