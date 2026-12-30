import { beforeAll, describe, expect, it } from "vitest";
import * as THREE from "three";
import { NodeMaterial } from "three/webgpu";
import { element, stubBrowser } from "../engine/engine-headless.test-util.ts";
import { must } from "../kernel/must.test-util.ts";
import { type SurfaceId, SURFACES } from "../world/catalog.ts";
import { SURFACE } from "../world/constants.ts";
import { SURFACE_CONSTANTS, tagMaterial } from "../vehicle/material-class.ts";
import { applyMarkMap } from "./engine-marks.ts";
import { provideNodePatches } from "./node-patches.ts";
import { installNodePatches } from "./webgpu-boot.ts";
import { branchedImplicitReads, buildShader, litScene, shaderRenderer } from "./wgsl-build.test-util.ts";

stubBrowser();

beforeAll(provideNodePatches);

/** The fragment stage of a course's ground of `surface`, as the WebGPU path builds it. */
function groundShader(surface: SurfaceId): string {
  const renderer = shaderRenderer(element());
  installNodePatches(renderer.library);
  const material = tagMaterial(new THREE.MeshStandardMaterial({ vertexColors: true }), SURFACES[surface].ribbon);
  applyMarkMap(material);
  const node = renderer.library.fromMaterial(material);
  must(node instanceof NodeMaterial, "a node material");
  return buildShader(renderer, new THREE.Mesh(new THREE.PlaneGeometry(2, 2), material), node, litScene(renderer)).fragment;
}

/** The wave the puddles lie by, a pool every 6 m or so of road: nothing else on the ground is scaled so. */
const POOL_WAVE = "v_positionWorld.xz * vec2<f32>( 0.16 )";

describe("given a course's wet ground built for WebGPU", () => {
  it("when it is asphalt, then water stands on it, and round the water it keeps the sheen its own look gives wet asphalt", () => {
    const shader = groundShader(SURFACE.asphalt);
    expect(shader).toContain(POOL_WAVE);
    expect(shader, "the wet sheen's roughness").toContain(String(SURFACE_CONSTANTS.wetRoughness));
    expect(branchedImplicitReads(shader), "reads in a branch").toEqual([]);
  });

  // mutation: sed -i 's/, lie.sub(shore)).mul(standing)/, lie).mul(standing)/' src/game/present/puddle-nodes.ts
  it("when it is only half wet, then its pools are smaller, not only fainter: the shore rises as the ground's wetness falls", () => {
    const shader = groundShader(SURFACE.asphalt);
    const shore = /smoothstep\( 0\.56, 0\.66, .* - \( \( 1\.0 - (object\.nodeUniform\d+) \) \* 0\.2 \)/.exec(shader);
    must(shore, "the shore's own share of the wetness");
    expect(shader, "the same wetness lets water stand at all").toContain(`( ( ${shore[1]} * `);
  });

  // mutation: sed -i 's/, normalWorldGeometry.y)).mul(holds);/, normalWorldGeometry.y));/' src/game/present/puddle-nodes.ts
  it("when a lawn is painted into its mesh, then no water stands on the triangles that carry the lawn's id", () => {
    const shader = groundShader(SURFACE.concrete);
    const share = /smoothstep\( 0\.97, 0\.995, normalWorldGeometry\.y \) \) \* (nodeVar\d+)/.exec(shader);
    must(share, "a share of the water by what the triangle is");
    const [before] = shader.split(`${share[1]} = 0.0;`);
    expect(before!.slice(before!.lastIndexOf("if (")), "what the ground is asked where it holds none").toContain(` == ${SURFACES[SURFACE.grass].patch} )`);
  });

  it("when it is grass, then no water stands on it", () => {
    expect(groundShader(SURFACE.grass)).not.toContain(POOL_WAVE);
  });
});
