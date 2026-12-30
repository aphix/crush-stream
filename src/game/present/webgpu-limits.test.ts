import { describe, expect, it } from "vitest";
import * as THREE from "three";
import { NodeMaterial, type WebGPURenderer } from "three/webgpu";
import { SIGN } from "../ai/civilians/feed-shown.ts";
import { raiseSign } from "../ai/civilians/feed-signs.ts";
import { createCityState } from "../ai/civilians/society.ts";
import { element, stubBrowser } from "../engine/engine-headless.test-util.ts";
import { MAT } from "../kernel/material-ids.ts";
import { must } from "../kernel/must.test-util.ts";
import { homeFrontages } from "../world/openworld/openworld-facade-solids.ts";
import { layOutLots } from "../world/openworld/openworld-lots.ts";
import { buildOpenWorldMap } from "../world/openworld/openworld-map.ts";
import { HELD } from "../world/openworld/held-items.ts";
import { PLACE_KIND } from "../world/openworld/walk-graph.ts";
import { FacadeBays } from "./facade-bays.ts";
import { buildingPieces } from "./facade-mesh.ts";
import { FACADE_LAYERS, makeFacadeMaterials, type FacadeStyle } from "./facades.ts";
import { FeedSignArt, GLOW_DAY, GLOW_NIGHT } from "./feed-signs/feed-sign-art.ts";
import { HeldArt } from "./held-art.ts";
import { CellDoors } from "./interiors/cell-doors.ts";
import { LeashArt } from "./leash-art.ts";
import { LifeArt } from "./life-art.ts";
import { LitterArt } from "./litter-art.ts";
import { provideNodePatches } from "./node-patches.ts";
import { painted } from "./prefab-pieces.ts";
import { ROOF_WORKS_REACH, RoofWorks } from "./roof-works.ts";
import { ServiceShells } from "./service-shells.ts";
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
function builtIn({ renderer, scene }: Pass, mesh: THREE.Mesh): BuiltShader {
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

const meshesOf = (group: THREE.Object3D): THREE.Mesh[] => {
  const found: THREE.Mesh[] = [];
  group.traverse((child) => {
    if (child instanceof THREE.Mesh) found.push(child);
  });
  return found;
};

/** Signs on the walls of a city whose first home has a banner out, seen from its street. */
function signsUp(): FeedSignArt {
  const map = buildOpenWorldMap(layOutLots());
  const home = map.places.findIndex((place) => place.kind === PLACE_KIND.home && place.doorNode >= 0);
  const state = createCityState(3, map, 60);
  const art = new FeedSignArt(map.places, []);
  raiseSign(state, home, SIGN.welcomeBanner, 10);
  art.update(state, 11, map.places[home]!.x, map.places[home]!.z);
  return art;
}

/** What people hold, lead, push, drop and are buried under, the roofs' furniture, the service cars' bodies and the cells' doors, by name. */
function cityThings(): Record<string, readonly THREE.Mesh[]> {
  const map = buildOpenWorldMap(layOutLots());
  const state = createCityState(3, map, 60);
  // One grave, its funeral long past: a stone, its mound and its plate.
  state.graveCount = 1;
  const [held, life, shells] = [new HeldArt(), new LifeArt(4, map.places), new ServiceShells()];
  held.begin();
  held.add(HELD.litterBag, new THREE.Matrix4());
  held.end();
  life["graves"]!.update(state, 1e6);
  const cells = map.places.find((place) => place.cells !== undefined)?.cells;
  must(cells, "the police station has cells");
  return {
    "what hands hold": meshesOf(held.group),
    leashes: [new LeashArt(1).mesh],
    "prams and graves": meshesOf(life.group),
    litter: [new LitterArt(state.litter, () => false).mesh],
    "roof furniture": [new RoofWorks(map, ROOF_WORKS_REACH.desktop).mesh],
    "service cars' bodies": shells["shells"].flatMap(meshesOf),
    "the cells' doors": [new CellDoors(cells).mesh],
  };
}

describe("given the open world's buildings and the rowhome kit built as node materials", () => {
  for (const [pass, makeRenderer] of PASSES) {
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

  for (const [pass, makeRenderer] of PASSES) {
    it(`when what people hold, lead, drop and are buried under, the roofs' furniture, the service cars, the cells' doors and the signs are built for ${pass}, then each keeps to 16 interstage locations a stage and 16 vertex attributes`, () => {
      const built = passOf(makeRenderer);
      const things = Object.entries({ ...cityThings(), signs: [signsUp().mesh] });
      for (const [what, meshes] of things) {
        expect(meshes.length, `${what}: meshes`).toBeGreaterThan(0);
        for (const mesh of meshes) expectWithinLimits(builtIn(built, mesh), what);
      }
    });
  }

  it("when the signs are built, then their map is read at the packed stream's place on the atlas, they glow in their own colour, more by night, and a screen's light flickers", () => {
    const { vertex, fragment } = builtIn(passOf(() => shaderRenderer(element())), signsUp().mesh);
    expect(vertex, "the map's place comes with the vertex").toMatch(/@location\( ?\d+ ?\) uv : /);
    expect(fragment, "the glow, day to night").toMatch(new RegExp(`mix\\( ${GLOW_DAY}, ${GLOW_NIGHT}, `));
    expect(vertex, "the flicker, weighed by the stream's fourth number").toMatch(/light\.z \* mix\( 1\.0, \w+\.nodeUniform\d+, light\.w \)/);
  });

  it("when a front-sided building is built, then its fragment stage reads no front-facing input: a face seen from behind is never drawn", () => {
    const style = styles[0]!;
    expect(materials[style].side, "side").toBe(THREE.FrontSide);
    expect(builtIn(passOf(() => shaderRenderer(element())), buildingOf(style)).fragment).not.toContain("front_facing");
  });
});
