import { beforeAll, describe, expect, it } from "vitest";
import * as THREE from "three";
import { float, vec3 } from "three/tsl";
import { MeshPhysicalNodeMaterial, MeshStandardNodeMaterial, type Node, NodeMaterial, TextureNode } from "three/webgpu";
import { firstMismatch } from "../kernel/compare-arrays.test-util.ts";
import { FRAME_HZ } from "../kernel/constants.ts";
import { MAT } from "../kernel/material-ids.ts";
import { must } from "../kernel/must.test-util.ts";
import "../kernel/rapier-node.test-util.ts";
import { element, stubBrowser } from "../engine/engine-headless.test-util.ts";
import { NO_CAR_PICK } from "../match/look-data.ts";
import { wearCarLook } from "../present/car-look.ts";
import { provideNodePatches } from "../present/node-patches.ts";
import { applyScratch, PaintScratches, SCRATCH_NODE_PATCHES } from "../present/paint-scratch.ts";
import { scraped, wearOf } from "../present/paint-scratch.test-util.ts";
import { SPRAY_NODE_PATCH, SprayBitmap } from "../present/spray.ts";
import { installNodePatches } from "../present/webgpu-boot.ts";
import { type NodeValue, valueOf } from "../present/node-graph.test-util.ts";
import { buildShader, hashNumbers, litScene, shaderRenderer, textureReads, upscalerRenderer, writesTo } from "../present/wgsl-build.test-util.ts";
import { fleetClass, fleetStyle } from "../scenes/fleet.ts";
import { compileHooks } from "./car-detail-map.test-util.ts";
import { DETAIL_NODE_PATCH } from "./car-detail-map.ts";
import { applyCarFinish, FINISH_NODE_PATCHES } from "./car-finish.ts";
import { carLookOf, type Rgb } from "./car-look-stack.ts";
import { CAP_NODE_PATCH, CRACK_LINE, FITTINGS_NODE_PATCH, GLASS_INSIDE, GLASS_NODE_PATCH, glassMaterial, makeWheelMaterial, PRIMER_NODE_PATCH, trimMaterial, WHEEL_NODE_PATCH } from "./car-materials.ts";
import { carTone } from "./car-tones.ts";
import { DeformableCar } from "./car.ts";
import { FITTING_TONE } from "./constants.ts";
import { FULL_POOL, LampLights } from "./lamp-lights.ts";
import { applyNodePatches, type NodePatch } from "./material-seam.ts";
import { PART_KIND } from "./part-geometry.ts";
import { partBatchGeometries } from "./part-variants.ts";
import { SEAT_NODE_PATCH, SEAT_TEXTURE_WIDTH, SeatDraw } from "./seat-draw.ts";
import { CAR_SPRAY } from "./spray-box.ts";
import { paint as testPaint } from "./test-support.ts";
import { assignClass } from "./vehicle-classes.ts";

stubBrowser();

/** What one patch recorded on the node material's stack, by layer list. */
type Counts = Record<string, number>;

/** The layers `patch` adds to a fresh node material when it is applied for `source`, by list, and the shared terms it sets. */
function layersOf(patch: NodePatch, source: THREE.Material, physical = true): { layers: Counts; shared: string[] } {
  const node = physical ? new MeshPhysicalNodeMaterial() : new MeshStandardNodeMaterial();
  patch.applyTo(node, source);
  const look = carLookOf(node);
  const layers: Counts = {};
  for (const [key, value] of Object.entries(look)) if (Array.isArray(value) && value.length > 0) layers[key] = value.length;
  return { layers, shared: Object.entries(look.shared).filter(([, term]) => term !== null).map(([key]) => key) };
}

/** The normal three gives a vertex before any patch bends it. */
const REST_NORMAL = [0, 0, 1] as const;

/** What `graph` works out to at a vertex whose fitting tone is `tone`. */
function atFitting(graph: Node, tone: number): NodeValue {
  return valueOf(graph, (node) => {
    // The fitting attribute: the one attribute the graph reads, through a call the builder resolves.
    if (node.type === "Node") return tone;
    return node.type === "MaterialNode" ? REST_NORMAL : undefined;
  });
}

/** A vertex of fitting tone `tone` as `material`'s fittings patch draws it on WebGPU: linear red, green and blue, roughness, metalness. */
function fittingOnWebGpu(material: THREE.Material, tone: number): number[] {
  const node = new MeshStandardNodeMaterial();
  FITTINGS_NODE_PATCH.applyTo(node, material);
  const { colours, roughnesses, metalnesses } = carLookOf(node);
  const graphs = [colours[0]!.apply(vec3(1)), roughnesses[0]!.apply(float(1)), metalnesses[0]!.apply(float(1))];
  return graphs.flatMap((graph) => atFitting(graph, tone)).map(Number);
}

/** How solid `material`'s pane is on WebGPU at a vertex of glass tone `tone`, seen from its front or its back, `line` of a crack there. */
function solidOnWebGpu(material: THREE.MeshStandardMaterial, tone: readonly [number, number], front: boolean, line = 0): number {
  const node = new MeshStandardNodeMaterial();
  GLASS_NODE_PATCH.applyTo(node, material);
  const [layer] = carLookOf(node).opacities;
  must(layer, "the glass sets its opacity");
  return Number(valueOf(layer.apply(float(material.opacity)), (part) => (part.type === "FrontFacingNode" ? front : part.type === "TextureNode" ? [1, 1, 1, line] : part.type === "Node" ? tone : undefined)));
}

/** The same on WebGL, from the lines `material`'s shader works it out in, and how strong it draws a reflection of 1, the sun's and the sky's: [solid, sun, sky]. */
function paneOnWebGl(material: THREE.MeshStandardMaterial, tone: readonly [number, number], front: boolean, line = 0): number[] {
  const { fragmentShader } = compileHooks(material);
  const between = (from: string, to: string): string => {
    const at = fragmentShader.indexOf(from);
    must(at >= 0, `the pane's shader has "${from}"`);
    return fragmentShader.slice(at, fragmentShader.indexOf(to, at));
  };
  const lines = `${between("float privacy =", "#include <color_fragment>")}\n${between("#include <lights_fragment_end>", "#include <aomap_fragment>")}`.replace(/#include.*/g, "").replace(/^diffuseColor\.rgb.*$/gm, "").replaceAll("float ", "let ");
  const drawn = (material.map === null ? lines.replace(/#ifdef USE_MAP[^#]*#endif/g, "") : lines).replace(/#\w+.*/g, "");
  const pane: unknown = new Function(
    "vGlassTone", "gl_FrontFacing", "diffuseColor", "reflectedLight", "standingK", "min", "max", "mix", "texture2D", "map", "vMapUv",
    `${drawn}; return [diffuseColor.a, reflectedLight.directSpecular * diffuseColor.a, reflectedLight.indirectSpecular * diffuseColor.a];`,
  )({ x: tone[0], y: tone[1] }, front, { a: material.opacity }, { directSpecular: 1, indirectSpecular: 1 }, { x: 0 }, Math.min, Math.max, (a: number, b: number, k: number) => a + (b - a) * k, () => ({ a: line }), null, null);
  must(Array.isArray(pane), "what the pane draws");
  return pane.map(Number);
}

/** The same as `material`'s GLSL draws it on WebGL. */
function fittingOnWebGl(material: THREE.Material, tone: number): number[] {
  const { fragmentShader } = compileHooks(material);
  return ["diffuseColor.rgb", "roughnessFactor", "metalnessFactor"].flatMap((target) => {
    const start = `if (vFitting > ${FITTING_TONE.black - 0.5}) ${target} = `;
    const line = fragmentShader.split("\n").find((text) => text.startsWith(start));
    must(line, `the fittings' ${target}`);
    const value: unknown = new Function("vFitting", "abs", "vec3", `return ${line.slice(start.length)}`)(tone, Math.abs, (...rgb: number[]) => rgb);
    return Array.isArray(value) ? value.map(Number) : [Number(value)];
  });
}

let paint: THREE.Material;
let bumper: THREE.Material;
let seats: SeatDraw;

beforeAll(() => {
  provideNodePatches();
  const car = new DeformableCar({ body: 0x808080, accent: 0, name: "a" }, new THREE.Scene(), null, fleetStyle(0));
  assignClass(car, fleetClass(0));
  car.spawnFacing(0, 0, 0, 0);
  wearCarLook(car, { ...NO_CAR_PICK, body: 0x2244cc }, null);
  applyCarFinish(car.group, true);
  scraped(car, Array.from({ length: 20 }, (_, i) => [0.3 + 0.02 * (i % 37), -2 + 0.02 * i] as const));
  applyScratch(car);
  new PaintScratches().frame([car], 1 / FRAME_HZ);
  const meshes = car.lookMeshes();
  paint = meshes.bodyPaint;
  bumper = meshes.bumpers[0]!.material as THREE.Material;
  seats = new SeatDraw([new THREE.BoxGeometry(1, 1, 1)], trimMaterial(0xffffff, "satin"), 4, "tint");
});

describe("given a car's body paint, patched for the shared highlight cap, primer, finish, detail map and scratches", () => {
  it("when WebGPU builds its node material, then the highlight cap adds its material, lights-end and output layers", () => {
    const { layers } = layersOf(CAP_NODE_PATCH, paint);
    expect([layers.materials, layers.lightsEnds, layers.outputs], "material, lights end, output").toEqual([1, 1, 1]);
  });

  it("when WebGPU builds its node material, then the primer adds its colour, roughness and metalness layers and the weights the finish and the scratches read", () => {
    const { layers, shared } = layersOf(PRIMER_NODE_PATCH, paint);
    expect([layers.colours, layers.roughnesses, layers.metalnesses], "colour, roughness, metalness").toEqual([1, 1, 1]);
    expect(shared, "the primer's weights").toContain("primer");
  });

  it("when WebGPU builds its node material, then the paint finish bends the normal and the clear coat's", () => {
    const { layers } = layersOf(FINISH_NODE_PATCHES.paint, paint);
    expect([layers.normals, layers.coatNormals], "normal, clear coat normal").toEqual([1, 1]);
  });

  it("when WebGPU builds its node material, then the detail map bends both normals, tints the colour late and shares its cavity", () => {
    const { layers, shared } = layersOf(DETAIL_NODE_PATCH, paint);
    expect([layers.normals, layers.coatNormals, layers.lateColours], "normal, clear coat normal, late colour").toEqual([1, 1, 1]);
    expect(shared, "the detail's terms").toContain("detail");
  });

  it("when WebGPU builds its node material, then the scratches bend both normals and share their wear terms", () => {
    const { layers, shared } = layersOf(SCRATCH_NODE_PATCHES.paint, paint);
    expect([layers.normals, layers.coatNormals], "normal, clear coat normal").toEqual([1, 1]);
    expect(shared, "the wear terms").toContain("wear");
  });

  /** The paint's fragment stage as WebGPU draws it in a lit scene. */
  function litPaint(): string {
    const renderer = shaderRenderer(element());
    installNodePatches(renderer.library);
    const node = renderer.library.fromMaterial(paint);
    must(node instanceof NodeMaterial, "a node material");
    return buildShader(renderer, new THREE.Mesh(new THREE.BoxGeometry(1, 1, 1), paint), node, litScene(renderer)).fragment;
  }

  it("when its shader is written, then the candy film tints both of the clear coat's reflections, the lights' and the sky's", () => {
    const fragment = litPaint();
    for (const term of ["clearcoatSpecularDirect", "clearcoatSpecularIndirect"]) expect(fragment.includes(`${term} = ( ${term} * `), `${term} is tinted`).toBe(true);
  });

  it("when its shader is written for a panel with no primer of its own (a sedan's boot lid), then no smoothstep is made of literals alone, which Firefox refuses", () => {
    const steps = litPaint().match(/smoothstep\([^()]*\)/g) ?? [];
    expect(steps.length, "control: smoothsteps the shader has").toBeGreaterThan(0);
    expect(steps.filter((step) => /^smoothstep\([-\d.,\s]*\)$/.test(step)).join(), "of literals alone").toBe("");
  });

  it("when its shader is written, then WebGPU hashes with every number WebGL does, so a car's scratches and bare panels' tints lie in the same places", () => {
    const { all, differing } = hashNumbers(compileHooks(paint).fragmentShader, litPaint());
    expect(all.length, "numbers in the GLSL's hashes").toBeGreaterThanOrEqual(4);
    expect(differing.join(), "hash numbers that differ").toBe("");
  });

  it("when a sprayed copy of it is built, then the spray adds its colour layer", () => {
    const { layers } = layersOf(SPRAY_NODE_PATCH, paint);
    expect(layers.colours, "colour").toBe(1);
  });
});

describe("given a car painted a colour, undamaged and unsprayed, and one of its style scraped and sprayed, which share one paint shader", () => {
  /** WebGPU's default limit of samplers a stage. */
  const SAMPLER_LIMIT = 16;

  /** How a car's body paint reads its textures when its shader is built around that car. */
  function paintReads(worn: boolean): { samplers: number; loads: number; mask: number } {
    const car = new DeformableCar({ body: 0x808080, accent: 0, name: "a" }, new THREE.Scene(), null, fleetStyle(0));
    assignClass(car, fleetClass(0));
    car.spawnFacing(0, 0, 0, 0);
    wearCarLook(car, { ...NO_CAR_PICK, body: 0x2244cc }, worn ? new SprayBitmap(CAR_SPRAY) : null);
    applyCarFinish(car.group, true);
    if (worn) scraped(car, Array.from({ length: 20 }, (_, i) => [0.3 + 0.02 * i, -2 + 0.02 * i] as const));
    applyScratch(car);
    new PaintScratches().frame([car], 1 / FRAME_HZ);
    const { body, bodyPaint } = car.lookMeshes();
    const renderer = shaderRenderer(element());
    installNodePatches(renderer.library);
    const node = renderer.library.fromMaterial(bodyPaint);
    must(node instanceof NodeMaterial, "a node material");
    const { fragment } = buildShader(renderer, new THREE.Mesh(body.geometry, bodyPaint), node);
    return { ...textureReads(fragment), mask: wearOf(bodyPaint).image.width };
  }

  it("when the shader is built around the one or the other, then it reads the wear, the spray and the spray's depth the same way: whichever car is drawn first, scratches, dents and sprays are filtered and the depth is a texture of its own", () => {
    const [bare, worn] = [paintReads(false), paintReads(true)];
    expect(bare.mask, "control: the bare car has no mask").toBe(1);
    expect(worn.mask, "control: the scraped car has one").toBeGreaterThan(1);
    expect(bare.samplers, "textures read filtered").toBe(worn.samplers);
    expect(bare.loads, "reads texel by texel").toBe(worn.loads);
    expect(worn.samplers, "samplers of the paint").toBeLessThanOrEqual(SAMPLER_LIMIT);
  });
});

describe("given a bumper trim and the car-look materials built on it", () => {
  it("when WebGPU builds the trim's node material, then the finish's grain bends its normal", () => {
    expect(layersOf(FINISH_NODE_PATCHES.trim, bumper).layers.normals, "normal").toBe(1);
  });

  it("when WebGPU builds the shared trim's node material, then the scratches set its colour, roughness and metalness", () => {
    const { layers, shared } = layersOf(SCRATCH_NODE_PATCHES.trim, bumper);
    expect([layers.colours, layers.roughnesses, layers.metalnesses], "colour, roughness, metalness").toEqual([1, 1, 1]);
    expect(shared, "the wear terms").toContain("wear");
  });

  it("when WebGPU builds a car's own copy of a trim, then its own wear sets its colour, roughness and metalness", () => {
    const { layers } = layersOf(SCRATCH_NODE_PATCHES.ownTrim, bumper);
    expect([layers.colours, layers.roughnesses, layers.metalnesses], "colour, roughness, metalness").toEqual([2, 2, 2]);
  });
});

describe("given the car's wheel, fittings, glass and seat-drawn materials", () => {
  it("when WebGPU builds the wheel's node material, then the loaded foot moves its vertices and the smear sets its colour, roughness and metalness", () => {
    const { layers } = layersOf(WHEEL_NODE_PATCH, makeWheelMaterial());
    expect([layers.positions, layers.colours, layers.roughnesses, layers.metalnesses], "position, colour, roughness, metalness").toEqual([1, 1, 1, 1]);
  });

  it("when WebGPU builds a fitted trim's node material, then a fitting vertex sets its colour, roughness and metalness", () => {
    const { layers } = layersOf(FITTINGS_NODE_PATCH, trimMaterial(0xffffff, "chrome"));
    expect([layers.colours, layers.roughnesses, layers.metalnesses], "colour, roughness, metalness").toEqual([1, 1, 1]);
  });

  for (const [name, id] of [["red", MAT.LAMP_LENS_RED], ["amber", MAT.LAMP_LENS_AMBER], ["clear", MAT.LAMP_LENS_CLEAR], ["dark", MAT.LAMP_HOUSING_DARK], ["cavity", MAT.LAMP_CAVITY]] as const) {
    it(`when a bumper's mesh draws a ${name} lamp vertex, then WebGPU gives it that lamp's own colour, roughness and metalness`, () => {
      const [hex, rough, metal] = carTone(id);
      expect(firstMismatch(fittingOnWebGpu(trimMaterial(0xffffff), FITTING_TONE[name]), [...new THREE.Color(hex).toArray(), rough, metal]), `the ${name} lamp`).toBeUndefined();
    });
  }

  it("when a bumper's mesh draws a vertex of any fitting tone, then WebGPU's colour, roughness and metalness are the ones WebGL's shader gives", () => {
    for (const tone of Object.values(FITTING_TONE)) expect(firstMismatch(fittingOnWebGpu(trimMaterial(0xffffff), tone), fittingOnWebGl(trimMaterial(0xffffff), tone)), `tone ${tone}`).toBeUndefined();
  });

  it("when the finish and the wear have bent the normal of a bumper's trim, then a lamp's vertex has the smooth one back, and chrome, black and the trim itself keep the bent one", () => {
    const node = new MeshStandardNodeMaterial();
    applyNodePatches(bumper, node);
    // Layers run from the latest patch to the first: the least rank has the last word.
    const normals = [...carLookOf(node).normals].sort((a, b) => a.rank - b.rank);
    expect(normals.length, "control: the finish bends it too").toBeGreaterThan(1);
    const bent = [0.6, 0, 0.8] as const;
    for (const tone of [0, ...Object.values(FITTING_TONE)]) {
      const drawn = atFitting(normals[0]!.apply(vec3(...bent)), tone) as readonly number[];
      expect(firstMismatch(drawn, tone > FITTING_TONE.chrome ? REST_NORMAL : bent, 1e-9), `tone ${tone}`).toBeUndefined();
    }
  });

  // mutation: sed -i 's/if (!gl_FrontFacing) diffuseColor.a = /if (false) diffuseColor.a = /' src/game/vehicle/car-materials.ts
  // mutation: sed -i 's/max(1.0, glassSolid \/ diffuseColor.a)/1.0/' src/game/vehicle/car-materials.ts
  it("when a pane is seen from its back, the inside of the car, then a whole one clears to a sixth and a privacy one to under a half, frit stays, its front is as built, a cracked one is the same but for its lines, all but solid from both sides, both renderers agree, and what it reflects is as strong as from the street", () => {
    const [clear, privacy, frit] = [[0, 0], [0, 1], [1, 0]] as const;
    const whole = glassMaterial("fresh");
    const cracked = glassMaterial("cracked");
    const wanted = [
      [whole, clear, true, whole.opacity], [whole, clear, false, GLASS_INSIDE.clear], [whole, privacy, false, GLASS_INSIDE.privacy],
      [whole, frit, false, whole.opacity], [cracked, clear, true, whole.opacity], [cracked, clear, false, GLASS_INSIDE.clear],
    ] as const;
    for (const [material, tone, front, solid] of wanted) {
      const what = `${material === whole ? "whole" : "cracked"} glass, tone ${tone.join()}, ${front ? "front" : "back"}`;
      const [drawn, sun, sky] = paneOnWebGl(material, tone, front);
      expect(drawn, `${what}, WebGL`).toBeCloseTo(solid, 6);
      const [, street] = paneOnWebGl(material, tone, true);
      for (const [name, light] of [["sun", sun], ["sky", sky]] as const) expect(light, `${what}, WebGL: the ${name} in it`).toBeCloseTo(street!, 6);
      expect(solidOnWebGpu(material, tone, front), `${what}, WebGPU`).toBeCloseTo(solid, 6);
    }
    for (const front of [true, false]) {
      expect(paneOnWebGl(cracked, clear, front, 1)[0], `a line of a crack, ${front ? "front" : "back"}, WebGL`).toBeCloseTo(CRACK_LINE.solid, 6);
      expect(solidOnWebGpu(cracked, clear, front, 1), `a line of a crack, ${front ? "front" : "back"}, WebGPU`).toBeCloseTo(CRACK_LINE.solid, 6);
    }
    expect(GLASS_INSIDE.clear >= 0.12 && GLASS_INSIDE.clear <= 0.2, "a whole pane from the seat").toBe(true);
  });

  it("when WebGPU builds the glass's node material, then its tones set opacity, colour and roughness", () => {
    const { layers } = layersOf(GLASS_NODE_PATCH, glassMaterial("cracked"));
    expect([layers.opacities, layers.mapColours, layers.roughnesses], "opacity, colour, roughness").toEqual([1, 1, 1]);
    expect(layersOf(GLASS_NODE_PATCH, glassMaterial("fresh")).layers.lightsEnds, "a whole pane keeps its reflection from inside").toBe(1);
  });

  it("when WebGPU builds a seat draw's node material, then each vertex is placed by its seat's matrix and its normal turned with it", () => {
    const { layers } = layersOf(SEAT_NODE_PATCH, seats.mesh.material as THREE.Material);
    expect([layers.positions, layers.normalLocals, layers.mapColours], "position, normal, tint").toEqual([1, 1, 1]);
  });
});

describe("given the seat draw in the upscaler's scene pass", () => {
  const POINT = [0.3, -0.4, 0.5] as const;

  function tinted(): { draw: SeatDraw; material: THREE.Material; node: MeshPhysicalNodeMaterial } {
    const mirrors = partBatchGeometries(PART_KIND.mirrorL);
    must(mirrors, "the mirrors have a style's variants");
    const draw = new SeatDraw(mirrors, trimMaterial(0xffffff, "satin"), 4, "tint");
    const material = draw.mesh.material as THREE.Material;
    const node = new MeshPhysicalNodeMaterial();
    applyNodePatches(material, node);
    return { draw, material, node };
  }

  /** Where the graph `layer` puts `POINT` of the seat in row `row`. */
  function placedBy(layer: (point: Rgb) => Rgb, row: number): THREE.Vector3 {
    const value = valueOf(layer(vec3(...POINT)), (node, read) => {
      // The seat's row: the one attribute the graph reads, through a call the builder resolves.
      if (node.type === "Node") return row;
      if (!(node instanceof TextureNode)) return undefined;
      const [x, y] = read(node.uvNode!) as readonly number[];
      const at = (Math.trunc(y!) * SEAT_TEXTURE_WIDTH + x!) * 4;
      must(node.value instanceof THREE.DataTexture && node.value.image.data instanceof Float32Array, "a seat texture of floats");
      return Array.from(node.value.image.data.subarray(at, at + 4));
    });
    return new THREE.Vector3().fromArray(value as readonly number[]);
  }

  it("when the second of two seats turned and moved since the frame before, then the graph puts its vertices where that frame drew them, and the still seat's where they are", () => {
    const { draw, node } = tinted();
    const [still, moving] = [new THREE.Matrix4().makeTranslation(-2, 1, 0), new THREE.Matrix4().makeTranslation(5, 1, 2)];
    const before = moving.clone();
    for (const frame of [1, 2]) {
      if (frame === 2) moving.makeRotationY(0.3).setPosition(6, 1, 4);
      draw.begin(frame);
      for (const matrix of [still, moving]) draw.put(0, matrix, new THREE.Color());
      draw.end();
    }
    const { positions, lastPositions } = carLookOf(node);
    const off = (layer: (point: Rgb) => Rgb, row: number, matrix: THREE.Matrix4): number => placedBy(layer, row).distanceTo(new THREE.Vector3(...POINT).applyMatrix4(matrix));
    expect(off(positions[0]!.apply, 1, moving), "the moved seat now (m off)").toBeLessThan(1e-5);
    expect(off(lastPositions[0]!.apply, 1, before), "the moved seat last frame (m off)").toBeLessThan(1e-5);
    expect(off(lastPositions[0]!.apply, 0, still), "the still seat last frame (m off)").toBeLessThan(1e-5);
  });

  it("when the scene pass is built native and then for the upscaler, then only the upscaler's reads last frame's seats", () => {
    const { draw, material, node } = tinted();
    buildShader(shaderRenderer(element()), draw.mesh, node);
    expect(draw["motion"], "last frame's rows after the native build").toBeNull();
    const upscaled = new MeshPhysicalNodeMaterial();
    applyNodePatches(material, upscaled);
    const { vertex } = buildShader(upscalerRenderer(), draw.mesh, upscaled);
    expect(draw["motion"], "last frame's rows after the upscaler's").not.toBeNull();
    const before = writesTo(vertex, "positionPrevious");
    expect(before, "written at rest, then placed").toHaveLength(2);
    expect(before[1], "placed by its own matrix").not.toBe("varyings.positionLocal");
  });
});

describe("given the lamp glow of a lit car", () => {
  /** A lone hatchback at night, seen from ahead, and the lamp lights drawing its glow. */
  function glowAt(gpu: boolean): { scene: THREE.Scene; lights: LampLights } {
    const scene = new THREE.Scene();
    const lit = new DeformableCar(testPaint(), scene, null, "hatchback");
    lit.spawnFacing(0, 10, 0, 0);
    lit.group.updateMatrixWorld(true);
    const camera = new THREE.PerspectiveCamera(50, 16 / 9, 0.1, 200);
    camera.position.set(0, 1.5, 18);
    camera.lookAt(lit.group.position);
    const lights = new LampLights(scene, 12, FULL_POOL, gpu);
    lights.update([lit], camera, lit);
    return { scene, lights };
  }

  const quadsIn = (scene: THREE.Scene) => scene.children.find((child): child is THREE.Mesh => child instanceof THREE.Mesh && child.geometry instanceof THREE.InstancedBufferGeometry);

  it("when it is drawn on WebGPU, then a quad stands for each of the one-pixel points, placed and coloured by the glow's own buffers, and the points are not in the scene", () => {
    const { scene, lights } = glowAt(true);
    const quads = quadsIn(scene);
    must(quads !== undefined && quads.geometry instanceof THREE.InstancedBufferGeometry, "quads are in the scene");
    const count = lights.glow.geometry.drawRange.count;
    expect(count, "control: the car's lamps glow").toBeGreaterThan(0);
    expect(quads.geometry.instanceCount, "one a glow").toBe(count);
    expect(lights.glow.parent, "the points' place").toBe(null);
    const built = buildShader(shaderRenderer(element()), quads, quads.material as NodeMaterial);
    expect(built.vertex, "each quad placed by its glow").toMatch(/modelViewMatrix \* vec4<f32>\( pointAt, 1\.0 \)/);
    expect(built.vertex, "and coloured by it").toMatch(/varyings\.\w+ = (?:vec4<f32>\( )?color\b/);
  });

  it("when it is drawn on WebGL, then the points are the draw and no quads are added (guard)", () => {
    const { scene, lights } = glowAt(false);
    expect(quadsIn(scene), "quads").toBe(undefined);
    expect(lights.glow.parent, "the points' place").toBe(scene);
  });
});
