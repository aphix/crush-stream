import { beforeAll, describe, expect, it } from "vitest";
import * as THREE from "three";
import { cameraProjectionMatrix, materialColor, modelViewMatrix, screenSize } from "three/tsl";
import { type Node, SpriteNodeMaterial } from "three/webgpu";
import { element, stubBrowser } from "../engine/engine-headless.test-util.ts";
import { FRAME_HZ } from "../kernel/constants.ts";
import { must } from "../kernel/must.test-util.ts";
import type { PointSet } from "../vehicle/point-quads.ts";
import { GlassDotSystem, SparkSystem } from "./engine-fx.ts";
import { FountainSystem } from "./fountain-system.ts";
import { glslProgram, type GlslValue } from "./glsl-run.test-util.ts";
import { type NodeValue, valueOf } from "./node-graph.test-util.ts";
import { provideNodePatches } from "./node-patches.ts";
import { buildShader, litScene, shaderRenderer, textureReads, upscalerRenderer, vertexAttributes } from "./wgsl-build.test-util.ts";

stubBrowser();
beforeAll(provideNodePatches);

const STEP = 1 / FRAME_HZ;
/** The target's height (px) and the projection's vertical scale: a 1080-line picture through a 50 degree lens. */
const LINES = 1080;
const LENS = 1 / Math.tan((25 * Math.PI) / 180);
/** Down the view, from a spark at the wheels to one so far that its sprite is under a pixel. */
const AWAY = [2, 12, 60, 400, 900] as const;
const UP = new THREE.Vector3(0, 1, 0);

type Pool = SparkSystem | GlassDotSystem | FountainSystem;
type PoolName = "crash sparks" | "glass dots" | "fountain sparks";
const NAMES: readonly PoolName[] = ["crash sparks", "glass dots", "fountain sparks"];

/** A pool of each kind, a shower of it thrown at every distance of `AWAY`, `seconds` ago. */
function thrown(name: PoolName, scene: THREE.Scene, gpu: boolean, seconds = 0.2): Pool {
  const at = AWAY.map((away) => new THREE.Vector3(0, 1, -away));
  let pool: Pool;
  if (name === "crash sparks") {
    const sparks = (pool = new SparkSystem(scene, gpu));
    for (const origin of at) sparks.poof(origin, UP, 12, 0);
  } else if (name === "glass dots") {
    const glass = (pool = new GlassDotSystem(scene, gpu));
    for (const origin of at) glass.burst(origin, new THREE.Vector3(), 12);
  } else {
    pool = new FountainSystem(scene, gpu);
    for (const { x, y, z } of at) pool.jet(x, y, z, 0, 0.8);
  }
  for (let t = 0; t < seconds; t += STEP) pool.update(STEP);
  return pool;
}

const pointsOf = (pool: Pool): PointSet => (pool instanceof FountainSystem ? pool["points"] : pool["points"]);
const pointsIn = (scene: THREE.Scene): THREE.Object3D[] => scene.children.filter((child) => child instanceof THREE.Points);

/** The quads in `scene`, and their material. */
function quadsIn(scene: THREE.Scene): { quads: THREE.Mesh; geometry: THREE.InstancedBufferGeometry; material: SpriteNodeMaterial } {
  const quads = scene.children.find((child) => child instanceof THREE.Mesh);
  must(quads instanceof THREE.Mesh, "the scene has quads");
  const { geometry, material } = quads;
  must(geometry instanceof THREE.InstancedBufferGeometry && material instanceof SpriteNodeMaterial, "instanced, on a sprite's node material");
  return { quads, geometry, material };
}

/** three's own two lines on a point's size, and what they work on. */
const SIZE_LINES = ["gl_PointSize = size;", "gl_PointSize *= ( scale / - mvPosition.z );"] as const;
const POINT_SHADER = `#include <common>
void main() {
vec3 vColor = color;
#include <color_vertex>
vec3 transformed = position;
#include <begin_vertex>
vec4 mvPosition = vec4(transformed, 1.0);
vec4 gl_Position = vec4(0.0);
#include <project_vertex>
${SIZE_LINES.join("\n")}
}`;

type Lanes = readonly number[];
const lanes = (value: GlslValue | NodeValue | undefined): Lanes => (Array.isArray(value) ? (value as Lanes) : [Number(value)]);
const apart = (a: Lanes, b: Lanes): number => Math.max(...a.map((lane, at) => Math.abs(lane - b[at]!)));

/** Point `index`'s attributes by name. */
const heldBy = (geometry: THREE.BufferGeometry, index: number): Record<string, Lanes> =>
  Object.fromEntries(Object.entries(geometry.attributes).map(([name, each]) => [name, Array.from({ length: each.itemSize }, (_, lane) => each.getComponent(index, lane))]));

/** The quads' graph at one instance, the camera at the origin looking down -z. */
function readAt(root: Node | null, held: Record<string, Lanes>, clock: number): Lanes {
  must(root, "the quads have the graph");
  return lanes(
    valueOf(root, (node, work) => {
      if (node === materialColor) return [1, 1, 1, 1];
      if (node === screenSize) return [LINES * 1.6, LINES];
      if (node.type === "AttributeNode") {
        const name = String(Reflect.get(node, "_attributeName"));
        return held[name === "pointAt" ? "position" : name];
      }
      if (node.type === "MaterialReferenceNode") return clock;
      if (node.type !== "OperatorNode") return undefined;
      if (Reflect.get(node, "aNode") === modelViewMatrix) return work(Reflect.get(node, "bNode") as Node);
      return Reflect.get(node, "aNode") === cameraProjectionMatrix ? [0, LENS, 0, 0] : undefined;
    }),
  );
}

/** Every point of `pool` in both shaders: the furthest apart they put it, colour it (over the sprite) and, in pixels, size it; how many are drawn, are not in flight, and are as small as a point gets. */
function compared(pool: Pool, scene: THREE.Scene) {
  const { geometry, material: look } = pointsOf(pool);
  const { material } = quadsIn(scene);
  const shader = { uniforms: {} as Record<string, THREE.IUniform>, vertexShader: POINT_SHADER, fragmentShader: "" };
  Reflect.apply(look.onBeforeCompile, look, [shader]);
  const glsl = glslProgram(shader.vertexShader, {});
  const clock = Number(shader.uniforms.uFxTime?.value ?? 0);
  const worst = { place: 0, colour: 0, pixels: 0 };
  const seen = { drawn: 0, notInFlight: 0, smallest: 0 };
  for (let index = 0; index < geometry.drawRange.count; index++) {
    const held = heldBy(geometry, index);
    const point = glsl({ color: [1, 1, 1], ...held, uFxTime: clock, size: look.size, scale: LINES / 2 });
    const [size] = readAt(material.scaleNode, held, look.userData.fxTime);
    if (lanes(point("gl_Position"))[2] === 2) {
      seen.notInFlight++;
      expect(size, "a point the GLSL throws out has a quad of no size").toBe(0);
      continue;
    }
    seen.drawn++;
    const place = lanes(point("transformed"));
    const hue = held.color ?? [1, 1, 1];
    const tint = material.colorNode === null ? [1, 1, 1] : readAt(material.colorNode, held, look.userData.fxTime);
    const pixels = Math.max(1, Number(point("gl_PointSize")));
    seen.smallest += Number(pixels === 1);
    worst.place = Math.max(worst.place, apart(place, readAt(material.positionNode, held, look.userData.fxTime)));
    worst.colour = Math.max(worst.colour, apart(lanes(point("vColor")), hue.map((lane, at) => lane * tint[at]!)));
    // A quad of `size` metres at the point's depth, on the target.
    worst.pixels = Math.max(worst.pixels, Math.abs(pixels - (size! * LENS * LINES) / 2 / -place[2]!));
  }
  return { worst, seen };
}

describe("given the crash sparks, the glass dots and a fountain's sparks, which three's points draw as sized, soft dots on WebGL and WebGPU as single pixels", () => {
  it("when three's shader for points is read, then it sizes a point by the lines these rows run (control)", () => {
    for (const line of SIZE_LINES) expect(THREE.ShaderLib.points.vertexShader).toContain(line);
  });

  for (const name of NAMES) {
    it(`when ${name} fly at 2 to 900 m, then their WebGPU quads stand where the GLSL puts the points, as large on the screen, never under a pixel, and as bright`, () => {
      const scene = new THREE.Scene();
      const { worst, seen } = compared(thrown(name, scene, true), scene);
      expect(seen.drawn, "control: points in flight").toBeGreaterThan(30);
      expect(seen.smallest, "control: points at the least size").toBeGreaterThan(5);
      expect(worst.place, "places apart (m)").toBeLessThan(1e-4);
      expect(worst.colour, "colours apart").toBeLessThan(1e-5);
      expect(worst.pixels, "sizes apart (px)").toBeLessThan(1e-3);
    });

    it(`when ${name} are built for WebGPU, native and for the upscaler, then the sprite is read once over each quad, in at most 16 vertex inputs`, () => {
      const scene = new THREE.Scene();
      thrown(name, scene, true);
      for (const renderer of [shaderRenderer(element()), upscalerRenderer()]) {
        const { quads, material } = quadsIn(scene);
        const built = buildShader(renderer, quads, material, litScene(renderer));
        expect(textureReads(built.fragment), "sprite reads").toEqual({ samplers: 1, loads: 0 });
        expect(vertexAttributes(built), "vertex inputs").toBeLessThanOrEqual(16);
      }
    });

    it(`when ${name} have been thrown, then on WebGPU the scene holds quads alone, one an uploaded point, shown while there are any; on WebGL the points alone`, () => {
      const [gpu, gl] = [new THREE.Scene(), new THREE.Scene()];
      const pool = thrown(name, gpu, true);
      thrown(name, gl, false);
      const { quads, geometry } = quadsIn(gpu);
      const points = pointsOf(pool).geometry;
      expect(pointsIn(gpu), "points on WebGPU").toHaveLength(0);
      expect(points.drawRange.count, "control: some are up").toBeGreaterThan(0);
      expect(geometry.instanceCount, "quads").toBe(points.drawRange.count);
      expect(quads.visible, "shown").toBe(true);
      expect(geometry.getAttribute("pointAt"), "the buffer the pool uploads").toBe(points.getAttribute("position"));
      for (let t = 0; t < 6; t += STEP) pool.update(STEP);
      expect(quads.visible, "shown when all have died").toBe(false);
      expect(pointsIn(gl), "points on WebGL").toHaveLength(1);
      expect(gl.children.some((child) => child instanceof THREE.Mesh), "quads on WebGL").toBe(false);
    });
  }

  it("when a fountain has run past its first sparks' flight, then the slots that have landed have quads of no size and the rest still match", () => {
    const scene = new THREE.Scene();
    const { worst, seen } = compared(thrown("fountain sparks", scene, true, 2.6), scene);
    expect(seen.notInFlight, "control: landed").toBeGreaterThan(10);
    expect(seen.drawn, "control: in flight").toBeGreaterThan(10);
    expect(worst.place, "places apart (m)").toBeLessThan(1e-4);
    expect(worst.colour, "fading colours apart").toBeLessThan(1e-5);
  });

  it("when a ray is shot through the world's origin, where the one quad they are instances of would lie, then it meets nothing", () => {
    const scene = new THREE.Scene();
    thrown("crash sparks", scene, true);
    const { quads } = quadsIn(scene);
    const ray = new THREE.Raycaster(new THREE.Vector3(0.1, 0.2, 5), new THREE.Vector3(0, 0, -1));
    expect(ray.intersectObject(new THREE.Mesh(new THREE.PlaneGeometry(1, 1))), "control: a plain square there is met").toHaveLength(1);
    expect(ray.intersectObject(quads)).toHaveLength(0);
  });

  it("when a pool is made to glow for the bloom, then its quads wear the same colour", () => {
    const scene = new THREE.Scene();
    const sparks = new SparkSystem(scene, true);
    sparks.glow(2.6);
    expect(quadsIn(scene).material.color.r).toBe(2.6);
  });
});
