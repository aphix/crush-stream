import { describe, expect, it, vi } from "vitest";
import * as THREE from "three";
import { MeshBasicNodeMaterial, NodeMaterial } from "three/webgpu";
import { element, stubBrowser } from "../engine/engine-headless.test-util.ts";
import { must } from "../kernel/must.test-util.ts";
import { compileHooks } from "../vehicle/car-detail-map.test-util.ts";
import { backdropMesh, FAR_DEPTH as BACKDROP_FAR_DEPTH } from "./sky-backdrop.ts";
import { FAR_DEPTH, SkyDome } from "./sky-dome.ts";
import { provideNodePatches } from "./node-patches.ts";
import { nodeFormOf } from "./shader-port.ts";
import { installNodePatches } from "./webgpu-boot.ts";
import { buildShader, shaderRenderer, textureReads, uniformBuffers, upscalerRenderer, vertexAttributes } from "./wgsl-build.test-util.ts";

stubBrowser();
provideNodePatches();

/** PCG's multiplier (the procedural sky's hash) and the strip's bearing (`atan2` of the view ray): what only the sky's own branches write into the shader. */
const PCG_MULTIPLIER = "747796405u";
const BEARING = "atan2(";
const BACKDROP = { kind: "mushroom-cloud", bearing: 90, secret: false } as const;

/** The one material of a mesh the sky's classes make. */
function materialOf(mesh: THREE.Mesh): THREE.Material {
  const material = mesh.material;
  must(!Array.isArray(material), "one material");
  return material;
}

function domeNodes(): { dome: SkyDome; material: NodeMaterial } {
  const dome = new SkyDome();
  const material = nodeFormOf(materialOf(dome.mesh));
  must(material instanceof NodeMaterial, "the dome has a node form");
  return { dome, material };
}

describe("given the sky dome on the WebGPU path", () => {
  // mutation: sed -i 's/  material.depthWrite = false;/  material.depthWrite = true;/' src/game/present/sky-nodes.ts
  it("when its node material is asked for twice, then it is the same one, drawn from inside, writing no depth and taking no fog", () => {
    const { dome, material } = domeNodes();
    expect(nodeFormOf(materialOf(dome.mesh)), "asked again").toBe(material);
    expect(material.side, "side").toBe(THREE.BackSide);
    expect(material.depthWrite, "depth write").toBe(false);
    expect(material.fog, "fog").toBe(false);
  });

  // mutation: sed -i 's/  material.vertexNode = atInfinity(FAR_DEPTH);/  material.vertexNode = atInfinity(1);/' src/game/present/sky-nodes.ts
  it("when its vertex stage is built, then it reads one attribute, puts the sphere on the far plane's share of w, and binds one uniform buffer a stage", () => {
    const { dome, material } = domeNodes();
    const built = buildShader(shaderRenderer(element()), dome.mesh, material);
    expect(vertexAttributes(built), "attributes").toBe(1);
    expect(built.vertex, "far depth").toContain(String(FAR_DEPTH));
    expect(uniformBuffers(built.vertex), "vertex uniform buffers").toBe(1);
    expect(uniformBuffers(built.fragment), "fragment uniform buffers").toBe(1);
  });

  // mutation: sed -i 's/    sky.assign(proceduralSky(u, d, el));/    sky.assign(gradient(u, el));/' src/game/present/sky-nodes.ts
  it("when its fragment stage is built, then the procedural sky's hash is in it", () => {
    const { dome, material } = domeNodes();
    expect(buildShader(shaderRenderer(element()), dome.mesh, material).fragment).toContain(PCG_MULTIPLIER);
  });

  // mutation: sed -i 's/      sky.assign(strip(u, map, d, el));/      sky.assign(gradient(u, el));/' src/game/present/sky-nodes.ts
  it("when its fragment stage is built, then the picture's bearing is in it", () => {
    const { dome, material } = domeNodes();
    expect(buildShader(shaderRenderer(element()), dome.mesh, material).fragment).toContain(BEARING);
  });

  // mutation: sed -i '/^  placeholder.m[a-z]*Filter = /s/Linear/Nearest/' src/game/present/sky-nodes.ts
  it("when its fragment stage is built before a sky picture is held, then the picture is read through a sampler, as the picture will be: a stand-in with none would shift the shader's bindings under it", () => {
    const { dome, material } = domeNodes();
    const reads = textureReads(buildShader(shaderRenderer(element()), dome.mesh, material).fragment);
    expect(reads.loads, "texels read one by one").toBe(0);
    expect(reads.samplers, "samplers").toBeGreaterThanOrEqual(1);
  });

  // mutation: sed -i 's/  material.colorNode = fragment();/  material.fragmentNode = fragment();/' src/game/present/sky-nodes.ts
  it("when its fragment stage is built into the scene pass's colour and velocity targets, then it writes both: a pipeline with two targets and one output is invalid", () => {
    const { dome, material } = domeNodes();
    expect(buildShader(upscalerRenderer(false), dome.mesh, material).fragment).toMatch(/@location\( 1 \) m1 : vec4<f32>/);
  });

  // mutation: sed -i 's/    if (builder.object.name === SKY_DOME_NAME) return this.turnOnly();//' src/game/present/velocity-nodes.ts
  it("when its velocity is built, then it reads no previous position: only the camera's turn moves a point at infinity", () => {
    const { dome, material } = domeNodes();
    expect(buildShader(upscalerRenderer(false), dome.mesh, material).fragment).not.toContain("positionPrevious");
  });

  // mutation: sed -i '/^    const ported = nodeFormOf(material);/,/^    if (ported !== null) return ported;/d' src/game/present/webgpu-boot.ts
  it("when the seam is asked for the dome's material, then it answers the node form, with no warning that it draws nothing", () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    const library = { fromMaterial: (_material: THREE.Material): THREE.Material | null => null };
    installNodePatches(library);
    const dome = new SkyDome();
    const answered = library.fromMaterial(materialOf(dome.mesh));
    expect(answered, "the node form").toBe(nodeFormOf(materialOf(dome.mesh)));
    expect(warn.mock.calls.filter(([text]) => String(text).includes("ShaderMaterial")), "warnings").toHaveLength(0);
    warn.mockRestore();
  });
});

describe("given the sky backdrop on the WebGPU path", () => {
  const library = { fromMaterial: (material: THREE.Material): THREE.Material | null => (material instanceof THREE.MeshBasicMaterial ? new MeshBasicNodeMaterial() : null) };
  installNodePatches(library);

  // mutation: sed -i 's/    node.vertexNode = atInfinity(BACKDROP_FAR_DEPTH);/    node.vertexNode = atInfinity(1);/' src/game/present/sky-nodes.ts
  it("when its node material is built, then its vertex stage puts the panel on the far plane at the backdrop's depth", () => {
    const mesh = backdropMesh(BACKDROP);
    const built = library.fromMaterial(materialOf(mesh));
    must(built instanceof MeshBasicNodeMaterial, "a basic node material");
    expect(built.vertexNode, "vertex node").not.toBeNull();
    expect(buildShader(shaderRenderer(element()), mesh, built).vertex).toContain(String(BACKDROP_FAR_DEPTH));
  });

  // mutation: sed -i 's/    key: () => "sky-backdrop",/    key: () => "sky",/' src/game/present/sky-backdrop.ts
  it("when WebGL compiles it, then its program key and vertex hook are as they were before the seam (guard)", () => {
    const mesh = backdropMesh(BACKDROP);
    const material = materialOf(mesh);
    expect(material.customProgramCacheKey(), "program key").toBe("sky-backdrop");
    const shader = compileHooks(material);
    expect(shader.vertexShader, "vertex hook").toContain(`gl_Position.z = gl_Position.w * ${BACKDROP_FAR_DEPTH};`);
    expect(shader.vertexShader, "vertex hook").toContain("mat3( viewMatrix ) * transformed");
  });
});
