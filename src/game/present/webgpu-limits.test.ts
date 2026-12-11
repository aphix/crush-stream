import { describe, expect, it } from "vitest";
import * as THREE from "three";
import { NodeMaterial, type WebGPURenderer } from "three/webgpu";
import { element, stubBrowser } from "../engine/engine-headless.test-util.ts";
import { MAT } from "../kernel/material-ids.ts";
import { must } from "../kernel/must.test-util.ts";
import { homeFrontages } from "../world/openworld/openworld-facade-solids.ts";
import { layOutLots } from "../world/openworld/openworld-lots.ts";
import { FacadeBays } from "./facade-bays.ts";
import { buildingPieces } from "./facade-mesh.ts";
import { FACADE_LAYERS, makeFacadeMaterials, type FacadeStyle } from "./facades.ts";
import { provideNodePatches } from "./node-patches.ts";
import { painted } from "./prefab-pieces.ts";
import { installNodePatches } from "./webgpu-boot.ts";
import { buildShader, interstage, litScene, shaderRenderer, upscalerRenderer, vertexAttributes, type BuiltShader } from "./wgsl-build.test-util.ts";

stubBrowser();
provideNodePatches();

/** WebGPU's default limits: interstage locations a stage passes, and vertex attributes a draw reads. */
const INTERSTAGE_LIMIT = 16;
const VERTEX_ATTRIBUTE_LIMIT = 16;
/** A storey count and an instance count a building is drawn with. */
const STOREYS = 3;
const INSTANCES = 4;

/** The renderers a frame is drawn by: the scene pass alone, and the upscaler's, whose velocity target adds the previous frame's positions. */
const PASSES: readonly (readonly [string, () => WebGPURenderer])[] = [
  ["the scene pass", () => shaderRenderer(element())],
  ["the upscaler's scene pass", () => upscalerRenderer()],
];

type Pass = { renderer: WebGPURenderer; scene: THREE.Scene };

/** A renderer of a pass, and the one scene lit as the game's is that every shader of it is built under (a scene made per build would add its light's shadow to every later build). */
function passOf(makeRenderer: () => WebGPURenderer): Pass {
  const renderer = makeRenderer();
  installNodePatches(renderer.library);
  return { renderer, scene: litScene(renderer) };
}

/** `mesh` built as the WebGPU path builds it. */
function builtIn({ renderer, scene }: Pass, mesh: THREE.InstancedMesh): BuiltShader {
  const node = renderer.library.fromMaterial(mesh.material as THREE.Material);
  must(node instanceof NodeMaterial, "a node material");
  return buildShader(renderer, mesh, node, scene);
}

function expectWithinLimits(shader: BuiltShader, what: string): void {
  const stages = interstage(shader);
  const reading = `${JSON.stringify(stages)} interstage, ${vertexAttributes(shader)} attributes`;
  expect(stages.outputs, `${what}: vertex outputs (${reading})`).toBeLessThanOrEqual(INTERSTAGE_LIMIT);
  expect(stages.inputs, `${what}: fragment inputs (${reading})`).toBeLessThanOrEqual(INTERSTAGE_LIMIT);
  expect(vertexAttributes(shader), `${what}: vertex attributes`).toBeLessThanOrEqual(VERTEX_ATTRIBUTE_LIMIT);
}

const materials = makeFacadeMaterials();
const styles = Object.keys(FACADE_LAYERS) as FacadeStyle[];

/** A building of `style` as the open world draws one: instanced, with an instance colour, receiving the sun's shadow. */
function buildingOf(style: FacadeStyle): THREE.InstancedMesh {
  const mesh = new THREE.InstancedMesh(painted(buildingPieces(style, MAT.BUILDING_WALL, false, STOREYS, false)), materials[style], INSTANCES);
  mesh.instanceColor = new THREE.InstancedBufferAttribute(new Float32Array(INSTANCES * 3), 3);
  mesh.receiveShadow = true;
  return mesh;
}

describe("given the open world's buildings and the rowhome kit built as node materials", () => {
  for (const [pass, makeRenderer] of PASSES) {
    // mutation: sed -i 's/^  const point = varying(positionGeometry.mul(objectScale));/  const point = positionGeometry.mul(objectScale);/' src/game/vehicle/material-class-nodes.ts
    it(`when every facade style is built for ${pass}, then it passes at most 16 interstage locations, takes at most 16 in the fragment stage and reads at most 16 vertex attributes`, () => {
      const built = passOf(makeRenderer);
      for (const style of styles) expectWithinLimits(builtIn(built, buildingOf(style)), style);
    });

    it(`when every piece of the rowhomes' kit is built for ${pass}, then it passes at most 16 interstage locations, takes at most 16 in the fragment stage and reads at most 16 vertex attributes`, () => {
      const lots = layOutLots();
      const kit = new FacadeBays(homeFrontages(lots.places.slice(0, lots.backdropStart)));
      const built = passOf(makeRenderer);
      const meshes = kit.group.children.filter((child): child is THREE.InstancedMesh => child instanceof THREE.InstancedMesh);
      expect(meshes.length, "pieces of the kit").toBeGreaterThan(10);
      for (const mesh of meshes) expectWithinLimits(builtIn(built, mesh), mesh.name);
    });
  }

  // mutation: sed -i 's/frontOnly: source.side === THREE.FrontSide/frontOnly: false/' src/game/vehicle/material-class-nodes.ts
  it("when a front-sided building is built, then its fragment stage reads no front-facing input: a face seen from behind is never drawn", () => {
    const style = styles[0]!;
    expect(materials[style].side, "side").toBe(THREE.FrontSide);
    expect(builtIn(passOf(() => shaderRenderer(element())), buildingOf(style)).fragment).not.toContain("front_facing");
  });
});
