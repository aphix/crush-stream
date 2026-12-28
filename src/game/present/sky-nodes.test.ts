import { describe, expect, it, vi } from "vitest";
import * as THREE from "three";
import { MeshBasicNodeMaterial, Node, NodeFrame, NodeMaterial, type NodeBuilder } from "three/webgpu";
import { element, stubBrowser } from "../engine/engine-headless.test-util.ts";
import { must } from "../kernel/must.test-util.ts";
import { compileHooks } from "../vehicle/car-detail-map.test-util.ts";
import { backdropMesh, FAR_DEPTH as BACKDROP_FAR_DEPTH } from "./sky-backdrop.ts";
import { FAR_DEPTH, SkyDome } from "./sky-dome.ts";
import { provideNodePatches } from "./node-patches.ts";
import { nodeFormOf } from "./shader-port.ts";
import { installNodePatches } from "./webgpu-boot.ts";
import { branchedImplicitReads, buildAsDrawn, buildShader, hashNumbers, refreshOnLaterFrame, shaderRenderer, textureReads, uniformBuffers, upscalerRenderer, vertexAttributes } from "./wgsl-build.test-util.ts";

stubBrowser();
provideNodePatches();

/** PCG's multiplier (the procedural sky's hash) and the strip's bearing (`atan2` of the view ray): what only the sky's own branches write into the shader. */
const PCG_MULTIPLIER = "747796405u";
const BEARING = "atan2(";
/** The curve of the inverse tone mapping (`untoned-nodes.ts`), which shows the sky as it is where the pipeline tone maps the whole frame. */
const INVERSE_CONSTANT = "0.983729";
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

/** What `builder` holds under `key`, as an array (the builder's types leave its bindings and update list out). */
function listOf(builder: NodeBuilder, key: "getBindings" | "updateNodes"): readonly unknown[] {
  const held: unknown = Reflect.get(builder, key);
  const list: unknown = typeof held === "function" ? Reflect.apply(held, builder, []) : held;
  must(Array.isArray(list), `the builder lists ${key}`);
  return list;
}

/** The object-group uniform buffer of a built draw, as three would upload it after updating its nodes once. */
function objectBuffer(builder: NodeBuilder): Float32Array {
  for (const group of listOf(builder, "getBindings")) {
    const bindings: unknown = typeof group === "object" && group !== null ? Reflect.get(group, "bindings") : null;
    for (const binding of Array.isArray(bindings) ? bindings : []) {
      const node: unknown = Reflect.get(binding, "groupNode");
      if (typeof node !== "object" || node === null || Reflect.get(node, "name") !== "object") continue;
      Reflect.apply(Reflect.get(binding, "update"), binding, []);
      const buffer: unknown = Reflect.get(binding, "buffer");
      if (buffer instanceof Float32Array) return buffer.slice();
    }
  }
  throw new Error("the draw binds no object uniform buffer");
}

/** Whether `buffer` holds `values` as consecutive floats. */
function holds(buffer: Float32Array, values: readonly number[]): boolean {
  for (let at = 0; at + values.length <= buffer.length; at++) if (values.every((value, k) => buffer[at + k] === Math.fround(value))) return true;
  return false;
}

/** The procedural dome drawn through `renderer` as the game does: the builder holds the GLSL material, the library answers its node form. */
function drawnDome(): { dome: SkyDome; builder: NodeBuilder; read: () => Float32Array } {
  const renderer = shaderRenderer(element());
  installNodePatches(renderer.library);
  const dome = new SkyDome();
  dome.setDetail("procedural");
  dome.setProcedural(0.29);
  const builder = buildAsDrawn(renderer, dome.mesh, materialOf(dome.mesh));
  const frame = new NodeFrame();
  frame.renderer = renderer;
  frame.object = dome.mesh;
  frame.camera = new THREE.PerspectiveCamera();
  frame.scene = new THREE.Scene();
  frame.material = materialOf(dome.mesh);
  return {
    dome,
    builder,
    read: () => {
      for (const node of listOf(builder, "updateNodes")) if (node instanceof Node) frame.updateNode(node);
      return objectBuffer(builder);
    },
  };
}

describe("given the sky dome on the WebGPU path", () => {
  it("when its node material is asked for twice, then it is the same one, drawn from inside, writing no depth and taking no fog", () => {
    const { dome, material } = domeNodes();
    expect(nodeFormOf(materialOf(dome.mesh)), "asked again").toBe(material);
    expect(material.side, "side").toBe(THREE.BackSide);
    expect(material.depthWrite, "depth write").toBe(false);
    expect(material.fog, "fog").toBe(false);
  });

  it("when its vertex stage is built, then it reads one attribute, puts the sphere on the far plane's share of w, and binds the render's uniform buffer in the vertex stage and that and its own in the fragment stage", () => {
    const { dome, material } = domeNodes();
    const built = buildShader(shaderRenderer(element()), dome.mesh, material);
    expect(vertexAttributes(built), "attributes").toBe(1);
    expect(built.vertex, "far depth").toContain(String(FAR_DEPTH));
    expect(uniformBuffers(built.vertex), "vertex uniform buffers").toBe(1);
    expect(uniformBuffers(built.fragment), "fragment uniform buffers").toBe(2);
  });

  it("when its fragment stage is built, for the native pass and for the upscaler's, then it can undo the tone mapping of a tier with no post chain: WebGL shows its sky untoned there", () => {
    const { dome, material } = domeNodes();
    expect(buildShader(shaderRenderer(element()), dome.mesh, material).fragment, "native").toContain(INVERSE_CONSTANT);
    expect(buildShader(upscalerRenderer(false), dome.mesh, material).fragment, "upscaled").toContain(INVERSE_CONSTANT);
  });

  it("when its fragment stage is built, then the procedural sky's hash is in it", () => {
    const { dome, material } = domeNodes();
    expect(buildShader(shaderRenderer(element()), dome.mesh, material).fragment).toContain(PCG_MULTIPLIER);
  });

  it("when its fragment stage is built, then it hashes with every number the GLSL does, so the clouds and stars stand in the same places", () => {
    const { dome, material } = domeNodes();
    const drawn = materialOf(dome.mesh);
    must(drawn instanceof THREE.ShaderMaterial, "the dome is drawn by a ShaderMaterial");
    const { all, differing } = hashNumbers(drawn.fragmentShader, buildShader(shaderRenderer(element()), dome.mesh, material).fragment);
    expect(all.length, "numbers in the GLSL's hashes").toBeGreaterThanOrEqual(3);
    expect(differing.join(), "hash numbers that differ").toBe("");
  });

  // mutation: sed -i 's/vec3(...EARTHSHINE)/vec3(0.08)/' src/game/present/sky-nodes.ts
  it("when its fragment stage is built, then the moon is in it with the GLSL's numbers, read at given gradients, and no picture or derivative is read where a quad's pixels part", () => {
    const { dome, material } = domeNodes();
    const drawn = materialOf(dome.mesh);
    must(drawn instanceof THREE.ShaderMaterial, "the dome is drawn by a ShaderMaterial");
    const { fragment } = buildShader(shaderRenderer(element()), dome.mesh, material);
    const numbers = (text: string): Set<number> => new Set(Array.from(text.matchAll(/(?<![\w.])\d+\.\d+/g), ([digits]) => Math.fround(Number(digits))));
    const moon = /vec3 moonSurface[\s\S]*?\n\}/.exec(drawn.fragmentShader)?.[0] ?? "";
    const asked = [...numbers(moon)];
    expect(asked.length, "control: numbers in the GLSL's moon").toBeGreaterThan(8);
    const written = numbers(fragment);
    expect(asked.filter((value) => !written.has(value)).join(), "numbers of the moon the WGSL lacks").toBe("");
    expect(fragment.match(/textureSampleGrad\(/g)?.length, "pictures read at given gradients: the strip and the moon").toBe(2);
    expect(branchedImplicitReads(fragment).join("\n"), "reads and derivatives in a branch that is not the draw's").toBe("");
  });

  it("when its fragment stage is built, then the picture's bearing is in it", () => {
    const { dome, material } = domeNodes();
    expect(buildShader(shaderRenderer(element()), dome.mesh, material).fragment).toContain(BEARING);
  });

  it("when its fragment stage is built before a sky picture is held, then the picture is read through a sampler, as the picture will be: a stand-in with none would shift the shader's bindings under it", () => {
    const { dome, material } = domeNodes();
    const reads = textureReads(buildShader(shaderRenderer(element()), dome.mesh, material).fragment);
    expect(reads.loads, "texels read one by one").toBe(0);
    expect(reads.samplers, "samplers").toBeGreaterThanOrEqual(1);
  });

  it("when its fragment stage is built into the scene pass's colour and velocity targets, then it writes both: a pipeline with two targets and one output is invalid", () => {
    const { dome, material } = domeNodes();
    expect(buildShader(upscalerRenderer(false), dome.mesh, material).fragment).toMatch(/@location\( 1 \) m1 : vec4<f32>/);
  });

  it("when its velocity is built, then it reads no previous position: only the camera's turn moves a point at infinity", () => {
    const { dome, material } = domeNodes();
    expect(buildShader(upscalerRenderer(false), dome.mesh, material).fragment).not.toContain("positionPrevious");
  });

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

describe("given the sky dome as three draws it on the WebGPU path, hour after hour", () => {
  it("when its draw is built from the GLSL material three hands the builder, then it is refreshed on every later frame, so the uniform nodes update", () => {
    const { builder } = drawnDome();
    expect(refreshOnLaterFrame(builder)).toBe(THREE.RenderObjectRefreshType.FULL);
  });

  // mutation: sed -i 's/    fog: number("uFog"),/    fog: number("uFlash"),/' src/game/present/sky-nodes.ts
  it("when the moon turns and the weather covers, lights and fogs the sky, then the buffer uploaded holds each", () => {
    const { dome, read } = drawnDome();
    dome.setMoon(0.25);
    dome.setCover(0.625);
    dome.setFlash(0.375);
    dome.setFog(0.875);
    const material = materialOf(dome.mesh);
    must(material instanceof THREE.ShaderMaterial, "the dome's source is a shader material");
    const buffer = read();
    expect(holds(buffer, (material.uniforms.uMoonLight!.value as THREE.Vector3).toArray()), "the moon's light").toBe(true);
    for (const share of [0.625, 0.375, 0.875]) expect(holds(buffer, [share]), `share ${share}`).toBe(true);
  });

  it("when the hour moves from day to dusk with the sun, then the buffer uploaded holds the dome's live zenith, sun direction and star share, and no longer the day's", () => {
    const { dome, read } = drawnDome();
    const material = materialOf(dome.mesh);
    must(material instanceof THREE.ShaderMaterial, "the dome's source is a shader material");
    const zenith = (): number[] => {
      const colour = material.uniforms.zenith!.value as THREE.Color;
      return [colour.r, colour.g, colour.b];
    };
    dome.setCycle(0, 0);
    dome.setSun(new THREE.Vector3(0.6, 0.8, 0));
    const dayZenith = zenith();
    const day = read();
    expect(holds(day, dayZenith), "the day's zenith").toBe(true);
    expect(holds(day, [0.6, 0.8, 0]), "the sun's direction at noon").toBe(true);
    dome.setCycle(1, 0.75);
    dome.setSun(new THREE.Vector3(0.8, 0.6, 0));
    const duskZenith = zenith();
    const dusk = read();
    expect(holds(dusk, duskZenith), "dusk's zenith").toBe(true);
    expect(holds(dusk, dayZenith), "no longer the day's zenith").toBe(false);
    expect(holds(dusk, [0.8, 0.6, 0]), "the sun's direction at dusk").toBe(true);
    expect(holds(dusk, [0.75]), "the stars' share at dusk").toBe(true);
  });
});

describe("given the sky backdrop on the WebGPU path", () => {
  const library = { fromMaterial: (material: THREE.Material): THREE.Material | null => (material instanceof THREE.MeshBasicMaterial ? new MeshBasicNodeMaterial() : null) };
  installNodePatches(library);

  it("when its node material is built, then its vertex stage puts the panel on the far plane at the backdrop's depth", () => {
    const mesh = backdropMesh(BACKDROP);
    const built = library.fromMaterial(materialOf(mesh));
    must(built instanceof MeshBasicNodeMaterial, "a basic node material");
    expect(built.vertexNode, "vertex node").not.toBeNull();
    expect(buildShader(shaderRenderer(element()), mesh, built).vertex).toContain(String(BACKDROP_FAR_DEPTH));
  });

  it("when WebGL compiles it, then its program key and vertex hook are as they were before the seam (guard)", () => {
    const mesh = backdropMesh(BACKDROP);
    const material = materialOf(mesh);
    expect(material.customProgramCacheKey(), "program key").toBe("sky-backdrop");
    const shader = compileHooks(material);
    expect(shader.vertexShader, "vertex hook").toContain(`gl_Position.z = gl_Position.w * ${BACKDROP_FAR_DEPTH};`);
    expect(shader.vertexShader, "vertex hook").toContain("mat3( viewMatrix ) * transformed");
  });
});
