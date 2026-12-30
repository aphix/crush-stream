import * as THREE from "three";
import { materialOpacity, positionView } from "three/tsl";
import { MeshBasicNodeMaterial } from "three/webgpu";
import { beforeAll, describe, expect, it } from "vitest";
import { element, stubBrowser } from "../engine/engine-headless.test-util.ts";
import { FRAME_HZ } from "../kernel/constants.ts";
import { must } from "../kernel/must.test-util.ts";
import { applyNodePatches } from "../vehicle/material-seam.ts";
import { TireSmokeSystem } from "./engine-fx.ts";
import { valueOf } from "./node-graph.test-util.ts";
import { provideNodePatches } from "./node-patches.ts";
import { buildShader, interstage, shaderRenderer, upscalerRenderer, vertexAttributes } from "./wgsl-build.test-util.ts";

stubBrowser();
beforeAll(provideNodePatches);

const LENS_DEG = 50;
const ASPECT = 16 / 9;
/** The picture is read at this many points across and down. */
const ACROSS = 48;
const DOWN = 27;
const STILL = new THREE.Vector3();
/** A head-on in the city has over 400 puffs in the air 1.2 s after the hit (measured): this many bursts of this many, one every `BURST_STEPS` display frames. */
const BURSTS = 15;
const PUFFS = 28;
const BURST_STEPS = 5;
const LOOSE = new THREE.Matrix4();
const at = new THREE.Vector3();

type Smoke = { name: string; system: TireSmokeSystem };
const SMOKES: readonly Smoke[] = [
  { name: "crash smoke", system: new TireSmokeSystem(new THREE.Scene()) },
  { name: "tire smoke and dust", system: new TireSmokeSystem(new THREE.Scene(), 360) },
];

function materialOf(system: TireSmokeSystem): THREE.MeshBasicMaterial {
  const { material } = system["mesh"];
  must(material instanceof THREE.MeshBasicMaterial, "the puffs' material");
  return material;
}

/** How thick WebGL draws a puff `depth` m from the eye (1: as thrown), worked out from the vertex shader it compiles. */
function webglShare(system: TireSmokeSystem, depth: number): number {
  const shader = { vertexShader: THREE.ShaderLib.basic.vertexShader, fragmentShader: "", uniforms: {} };
  Reflect.apply(materialOf(system).onBeforeCompile, materialOf(system), [shader, null]);
  const written = /#include <project_vertex>\s*vColor\.a \*= puffFade \* smoothstep\(([\d.]+), ([\d.]+), -mvPosition\.z\);/.exec(shader.vertexShader);
  must(written, "the fade, after the corner's place in the view");
  return THREE.MathUtils.smoothstep(depth, Number(written[1]), Number(written[2]));
}

/** The same for WebGPU, worked out from the node graph. */
function webgpuShare(system: TireSmokeSystem, depth: number): number {
  const node = new MeshBasicNodeMaterial();
  applyNodePatches(materialOf(system), node);
  must(node.opacityNode, "the puffs' opacity");
  return Number(valueOf(node.opacityNode, (asked) => (asked === positionView ? [0, 0, -depth] : asked === materialOpacity || asked.type === "AttributeNode" ? 1 : undefined)));
}

const RENDERERS = [
  { renderer: "WebGL", share: webglShare },
  { renderer: "WebGPU", share: webgpuShare },
] as const;

/** The share of the picture gray with smoke, from an eye `off` m from it and level with it: every puff a disc as thick at its middle as `thickness` gives for its depth, thinning to nothing at its rim. */
function grayShare(system: TireSmokeSystem, off: number, thickness: (depth: number) => number): number {
  const { count, instanceMatrix } = system["mesh"];
  const up = Math.tan(THREE.MathUtils.degToRad(LENS_DEG) / 2);
  const clear = new Float64Array(ACROSS * DOWN).fill(1);
  for (let puff = 0; puff < count; puff++) {
    LOOSE.fromArray(instanceMatrix.array, puff * 16);
    at.setFromMatrixPosition(LOOSE);
    const depth = off - at.z;
    const radius = LOOSE.getMaxScaleOnAxis() / 2;
    const thick = depth > 0.1 ? thickness(depth) : 0;
    if (thick === 0) continue;
    for (let point = 0; point < clear.length; point++) {
      const x = (((point % ACROSS) + 0.5) / (ACROSS / 2) - 1) * up * ASPECT * depth - at.x;
      const y = ((Math.floor(point / ACROSS) + 0.5) / (DOWN / 2) - 1) * up * depth - (at.y - 1);
      clear[point]! *= 1 - thick * Math.max(0, 1 - Math.sqrt(x * x + y * y) / radius);
    }
  }
  return 1 - clear.reduce((sum, light) => sum + light, 0) / clear.length;
}

/** A crash's smoke 1.2 s after the hit, over the road at the origin. */
function plume(): TireSmokeSystem {
  const system = new TireSmokeSystem(new THREE.Scene());
  const camera = new THREE.PerspectiveCamera(LENS_DEG, ASPECT);
  for (let burst = 0; burst < BURSTS; burst++) {
    system.plume(new THREE.Vector3(0, 0.3, 0), STILL, PUFFS);
    for (let step = 0; step < BURST_STEPS; step++) system.update(1 / FRAME_HZ);
    system.face(camera);
  }
  return system;
}

for (const { renderer, share } of RENDERERS) {
  describe(`given smoke and dust drawn by ${renderer}`, () => {
    // mutation: sed -i 's/{ gone: 2.5, whole: 4 }/{ gone: 0.1, whole: 0.2 }/' src/game/present/smoke-fade.ts
    it("when a puff is nearer the eye than 2.5 m, then it is not seen, and from 4 m on it is as thick as it was thrown", () => {
      for (const { name, system } of SMOKES) {
        expect([0.3, 1, 2, 2.5].map((depth) => share(system, depth)), `${name}, near`).toEqual([0, 0, 0, 0]);
        expect(share(system, 3.25), `${name}, half way`).toBeCloseTo(0.5, 6);
        expect([4, 8, 60].map((depth) => share(system, depth)), `${name}, far`).toEqual([1, 1, 1]);
      }
    });

    // mutation: sed -i 's/{ gone: 2.5, whole: 4 }/{ gone: 0.5, whole: 1 }/' src/game/present/smoke-fade.ts
    it("when the eye stands 1.5 m from a crash's plume, which would gray over a third of the picture, then it grays under a twentieth", () => {
      const system = plume();
      expect(grayShare(system, 1.5, () => 1), "control: not faded").toBeGreaterThan(1 / 3);
      expect(grayShare(system, 1.5, (depth) => share(system, depth)), "faded").toBeLessThan(0.05);
      expect(grayShare(system, 6, (depth) => share(system, depth)), "6 m off: as before").toBeCloseTo(grayShare(system, 6, () => 1), 6);
    });
  });
}

describe("given the smoke on the WebGPU path", () => {
  // mutation: sed -i 's/SMOKE_FADE.whole, positionView.z.negate()/SMOKE_FADE.whole, positionView.z/' src/game/present/smoke-nodes.ts
  it("when its shader is built for the native pass and the upscaler's, then the fade is worked out a corner from the view's own depth, inside WebGPU's limits", () => {
    for (const renderer of [shaderRenderer(element()), upscalerRenderer()]) {
      const system = plume();
      const node = new MeshBasicNodeMaterial({ map: materialOf(system).map, transparent: true });
      applyNodePatches(materialOf(system), node);
      const built = buildShader(renderer, system["mesh"], node);
      expect(built.vertex, "the fade in the vertex stage").toMatch(/smoothstep\( 2\.5, 4\.0, \( ?- ?[^)]*\.z ?\) \)/);
      expect(built.vertex, "each puff's own thickness, in the vertex stage").toContain("puffFade");
      expect(built.fragment, "none in the fragment stage").not.toContain("smoothstep");
      expect(vertexAttributes(built), "vertex attributes").toBeLessThanOrEqual(16);
      expect(interstage(built).outputs, "varyings").toBeLessThanOrEqual(16);
    }
  });
});
