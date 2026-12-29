import { beforeAll, describe, expect, it } from "vitest";
import * as THREE from "three";
import { MeshStandardNodeMaterial, NodeMaterial } from "three/webgpu";
import { element, stubBrowser } from "../engine/engine-headless.test-util.ts";
import { MAT, type MaterialId } from "../kernel/material-ids.ts";
import { must } from "../kernel/must.test-util.ts";
import { compileHooks } from "../vehicle/car-detail-map.test-util.ts";
import { SURFACE_CONSTANTS, tagMaterial } from "../vehicle/material-class.ts";
import { applyNodePatches } from "../vehicle/material-seam.ts";
import { GROUND_LEVEL } from "../scenes/constants.ts";
import { groundMaterial } from "../scenes/ground-stack.ts";
import { applyRoadSnow, applySnowTracks } from "./engine-marks.ts";
import { BRICK, dressPaving, layBrick } from "./ground-relief.ts";
import { provideNodePatches } from "./node-patches.ts";
import { LeafMaterial, leafDepth, NatureMaterial } from "./nature-look.ts";
import { materialReferenceTo, readFor, valueOf } from "./node-graph.test-util.ts";
import { makePrefabMaterials, raceTextures } from "./prefabs.ts";
import { applyMacro, applyMottle } from "./track-mesh.ts";
import { applyWaterLook } from "./water-look.ts";
import { installNodePatches } from "./webgpu-boot.ts";
import { branchedImplicitReads, buildShader, fixedLevelReads, hashNumbers, litScene, shaderRenderer } from "./wgsl-build.test-util.ts";
import { lampOnSnow, lampsOnSnow } from "./snow-lamp.ts";
import { SNOW_RELIEF } from "../vehicle/snow-relief.ts";
import { MATERIAL_SNOW } from "../vehicle/material-class.ts";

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

  // mutation: sed -i 's/    layIceAndSnow(graph, tag, wet, relief(), SNOW_TRACKS.get(node));/    void 0;/; s/^    diffuseColor.rgb.mulAssign(colorFactor);/&\n    layIceAndSnow(graph, tag, wet, relief(), SNOW_TRACKS.get(node));/' src/game/vehicle/material-class-nodes.ts
  it("when snow lies on a sidewalk of bricks, then it is laid over the bricks' own colour, in a branch a frame without snow does not take", () => {
    const renderer = shaderRenderer(element());
    installNodePatches(renderer.library);
    const bricks = tagMaterial(new THREE.MeshStandardMaterial({ vertexColors: true }), MAT.CONCRETE);
    dressPaving(bricks);
    layBrick(bricks);
    const node = renderer.library.fromMaterial(bricks);
    must(node instanceof NodeMaterial, "a node material");
    const { fragment } = buildShader(renderer, new THREE.Mesh(new THREE.BoxGeometry(2, 0.1, 4), bricks), node, litScene(renderer));
    const brick = fragment.lastIndexOf(BRICK.colour.join(", "));
    const branch = /materialSnowK = 0\.0;[^{}]*if \( \( object\.nodeUniform\d+ > 0\.0 \) \) \{/.exec(fragment);
    must(branch, "the branch the snow is laid in");
    const snow = fragment.indexOf(SURFACE_CONSTANTS.snowLook.colour.join(", "));
    expect(brick, "the bricks are laid").toBeGreaterThan(0);
    expect(branch.index, "then the branch").toBeGreaterThan(brick);
    expect(snow, "and in it the snow").toBeGreaterThan(branch.index);
    expect(branchedImplicitReads(fragment), "reads in a branch").toEqual([]);
  });

  // mutation: sed -i 's/^    if (tracks !== undefined) snowed.*/    void 0;/' src/game/vehicle/material-class-nodes.ts
  it("when a trodden sidewalk is built, then the mark map is read for flat snow inside that snow's branch and nowhere before it", () => {
    const renderer = shaderRenderer(element());
    installNodePatches(renderer.library);
    const paving = tagMaterial(new THREE.MeshStandardMaterial({ vertexColors: true }), MAT.CONCRETE);
    dressPaving(paving);
    applySnowTracks(paving);
    const node = renderer.library.fromMaterial(paving);
    must(node instanceof NodeMaterial, "a node material");
    const { fragment } = buildShader(renderer, new THREE.Mesh(new THREE.BoxGeometry(2, 0.1, 4), paving), node, litScene(renderer));
    const branch = /materialSnowK = 0\.0;[^{}]*if \( \( object\.nodeUniform\d+ > 0\.0 \) \) \{[^{}]*\} else \{[^{}]*if \( \( object\.nodeUniform\d+ > 0\.0 \) \) \{([^}]*)\}/.exec(fragment);
    must(branch, "the branch flat snow is laid in, for a tier without its relief");
    expect(branch[1]!.match(/textureSample\(/g)?.length, "reads of the map inside it").toBe(1);
    expect(fragment.slice(0, branch.index).includes("v_positionWorld.xz * object"), "reads of it before").toBe(false);
    expect(branchedImplicitReads(fragment), "reads in a branch the frame does not decide").toEqual([]);
  });

  // mutation: replace `tag.roadSnow ? int(MAT.ASPHALT) : family` by `family` in src/game/vehicle/material-class-nodes.ts
  it("when paint lies on a trodden road, then its graph reads the tracks and takes the road's family for its snow, which a slab's does not", () => {
    const renderer = shaderRenderer(element());
    installNodePatches(renderer.library);
    const built = (snowOf: (material: THREE.MeshStandardMaterial) => void): string => {
      const paint = tagMaterial(new THREE.MeshStandardMaterial({ vertexColors: true }), MAT.PLASTIC);
      snowOf(paint);
      const node = renderer.library.fromMaterial(paint);
      must(node instanceof NodeMaterial, "a node material");
      return buildShader(renderer, new THREE.Mesh(new THREE.BoxGeometry(2, 0.1, 4), paint), node, litScene(renderer)).fragment;
    };
    const paint = built(applyRoadSnow);
    const slab = built(applySnowTracks);
    expect(paint, "unlike a slab's").not.toBe(slab);
    expect(paint.match(/textureSampleGrad\(/g)?.length, "reads of the tracks").toBe(slab.match(/textureSampleGrad\(/g)?.length);
    expect(branchedImplicitReads(paint), "reads in a branch the frame does not decide").toEqual([]);
  });

  // mutation: sed -i 's/  return groundX.mul(right).add(groundY.mul(down)).mul(seen).div(turns.add(float(1).sub(seen)));/  return select(seen.greaterThan(0), groundX.mul(right).add(groundY.mul(down)).div(turns), vec2(0));/' src/game/present/snow-lamp-nodes.ts
  it("when a street lamp's pool is built in the snow, then no screen step or read sits in a branch a quad's lanes could split", () => {
    const renderer = shaderRenderer(element());
    installNodePatches(renderer.library);
    const pool = lampOnSnow(new THREE.MeshBasicMaterial({ map: raceTextures().detail, transparent: true, blending: THREE.AdditiveBlending }));
    MATERIAL_SNOW.value = 1;
    SNOW_RELIEF.value = 2;
    try {
      lampsOnSnow();
      const node = renderer.library.fromMaterial(pool);
      must(node instanceof NodeMaterial, "a node material");
      const { fragment } = buildShader(renderer, new THREE.Mesh(new THREE.PlaneGeometry(9, 9), pool), node, litScene(renderer));
      expect(fragment.includes("snowShade"), "the snow's part is in it").toBe(true);
      expect(fixedLevelReads(fragment), "reads at a fixed level").toBe(0);
      expect(branchedImplicitReads(fragment), "steps and reads in a branch").toEqual([]);
    } finally {
      MATERIAL_SNOW.value = 0;
      SNOW_RELIEF.value = 0;
      lampsOnSnow();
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

