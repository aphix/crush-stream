import { beforeAll, describe, expect, it } from "vitest";
import * as THREE from "three";
import { MeshPhysicalNodeMaterial, MeshStandardNodeMaterial, NodeMaterialObserver } from "three/webgpu";
import { FRAME_HZ } from "../kernel/constants.ts";
import "../kernel/rapier-node.test-util.ts";
import { stubBrowser } from "../engine/engine-headless.test-util.ts";
import { NO_CAR_PICK } from "../match/look-data.ts";
import { wearCarLook } from "../present/car-look.ts";
import { provideNodePatches } from "../present/node-patches.ts";
import { applyScratch, PaintScratches, SCRATCH_NODE_PATCHES } from "../present/paint-scratch.ts";
import { scraped } from "../present/paint-scratch.test-util.ts";
import { SPRAY_NODE_PATCH } from "../present/spray.ts";
import { fleetClass, fleetStyle } from "../scenes/fleet.ts";
import { DETAIL_NODE_PATCH } from "./car-detail-map.ts";
import { applyCarFinish, FINISH_NODE_PATCHES } from "./car-finish.ts";
import { carLookOf } from "./car-look-stack.ts";
import { CAP_NODE_PATCH, FITTINGS_NODE_PATCH, GLASS_NODE_PATCH, glassMaterial, makeWheelMaterial, PRIMER_NODE_PATCH, trimMaterial, WHEEL_NODE_PATCH } from "./car-materials.ts";
import { DeformableCar } from "./car.ts";
import { type NodePatch } from "./material-seam.ts";
import { SEAT_NODE_PATCH, SeatDraw } from "./seat-draw.ts";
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

/** The little of a node builder the observer reads: the material, an empty context and the drawn object. */
function fakeBuilder(material: THREE.Material): ConstructorParameters<typeof NodeMaterialObserver>[0] {
  return { material, context: {}, object: new THREE.Mesh() } as never;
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
  // mutation: sed -i '/^  CAP_NODE_PATCH.provide(capNodes);/d' src/game/vehicle/car-nodes.ts
  it("when WebGPU builds its node material, then the highlight cap adds its material, lights-end and output layers", () => {
    const { layers } = layersOf(CAP_NODE_PATCH, paint);
    expect([layers.materials, layers.lightsEnds, layers.outputs], "material, lights end, output").toEqual([1, 1, 1]);
  });

  // mutation: sed -i '/^  PRIMER_NODE_PATCH.provide(primerNodes);/d' src/game/vehicle/car-nodes.ts
  it("when WebGPU builds its node material, then the primer adds its colour, roughness and metalness layers and the weights the finish and the scratches read", () => {
    const { layers, shared } = layersOf(PRIMER_NODE_PATCH, paint);
    expect([layers.colours, layers.roughnesses, layers.metalnesses], "colour, roughness, metalness").toEqual([1, 1, 1]);
    expect(shared, "the primer's weights").toContain("primer");
  });

  // mutation: sed -i '/^  FINISH_NODE_PATCHES.paint.provide(finishNodes("paint"));/d' src/game/vehicle/car-finish-nodes.ts
  it("when WebGPU builds its node material, then the paint finish bends the normal and the clear coat's", () => {
    const { layers } = layersOf(FINISH_NODE_PATCHES.paint, paint);
    expect([layers.normals, layers.coatNormals], "normal, clear coat normal").toEqual([1, 1]);
  });

  // mutation: sed -i '/^  DETAIL_NODE_PATCH.provide(detailNodes);/d' src/game/vehicle/car-finish-nodes.ts
  it("when WebGPU builds its node material, then the detail map bends both normals, tints the colour late and shares its cavity", () => {
    const { layers, shared } = layersOf(DETAIL_NODE_PATCH, paint);
    expect([layers.normals, layers.coatNormals, layers.lateColours], "normal, clear coat normal, late colour").toEqual([1, 1, 1]);
    expect(shared, "the detail's terms").toContain("detail");
  });

  // mutation: sed -i '/^  SCRATCH_NODE_PATCHES.paint.provide(paintScratchNodes);/d' src/game/present/paint-scratch-nodes.ts
  it("when WebGPU builds its node material, then the scratches bend both normals and share their wear terms", () => {
    const { layers, shared } = layersOf(SCRATCH_NODE_PATCHES.paint, paint);
    expect([layers.normals, layers.coatNormals], "normal, clear coat normal").toEqual([1, 1]);
    expect(shared, "the wear terms").toContain("wear");
  });

  // mutation: sed -i '/^  SPRAY_NODE_PATCH.provide(sprayNodes);/d' src/game/present/spray-nodes.ts
  it("when a sprayed copy of it is built, then the spray adds its colour layer", () => {
    const { layers } = layersOf(SPRAY_NODE_PATCH, paint);
    expect(layers.colours, "colour").toBe(1);
  });
});

describe("given a bumper trim and the car-look materials built on it", () => {
  // mutation: sed -i '/^  FINISH_NODE_PATCHES.trim.provide(finishNodes("trim"));/d' src/game/vehicle/car-finish-nodes.ts
  it("when WebGPU builds the trim's node material, then the finish's grain bends its normal", () => {
    expect(layersOf(FINISH_NODE_PATCHES.trim, bumper).layers.normals, "normal").toBe(1);
  });

  // mutation: sed -i '/^  SCRATCH_NODE_PATCHES.trim.provide(trimScratchNodes);/d' src/game/present/paint-scratch-nodes.ts
  it("when WebGPU builds the shared trim's node material, then the scratches set its colour, roughness and metalness", () => {
    const { layers, shared } = layersOf(SCRATCH_NODE_PATCHES.trim, bumper);
    expect([layers.colours, layers.roughnesses, layers.metalnesses], "colour, roughness, metalness").toEqual([1, 1, 1]);
    expect(shared, "the wear terms").toContain("wear");
  });

  // mutation: sed -i '/^  SCRATCH_NODE_PATCHES.ownTrim.provide(ownTrimNodes);/d' src/game/present/paint-scratch-nodes.ts
  it("when WebGPU builds a car's own copy of a trim, then its own wear sets its colour, roughness and metalness", () => {
    const { layers } = layersOf(SCRATCH_NODE_PATCHES.ownTrim, bumper);
    expect([layers.colours, layers.roughnesses, layers.metalnesses], "colour, roughness, metalness").toEqual([2, 2, 2]);
  });
});

describe("given the car's wheel, fittings, glass and seat-drawn materials", () => {
  // mutation: sed -i '/^  WHEEL_NODE_PATCH.provide(wheelNodes);/d' src/game/vehicle/car-nodes.ts
  it("when WebGPU builds the wheel's node material, then the loaded foot moves its vertices and the smear sets its colour, roughness and metalness", () => {
    const { layers } = layersOf(WHEEL_NODE_PATCH, makeWheelMaterial());
    expect([layers.positions, layers.colours, layers.roughnesses, layers.metalnesses], "position, colour, roughness, metalness").toEqual([1, 1, 1, 1]);
  });

  // mutation: sed -i '/^  FITTINGS_NODE_PATCH.provide(fittingNodes);/d' src/game/vehicle/car-nodes.ts
  it("when WebGPU builds a fitted trim's node material, then a fitting vertex sets its colour, roughness and metalness", () => {
    const { layers } = layersOf(FITTINGS_NODE_PATCH, trimMaterial(0xffffff, "chrome"));
    expect([layers.colours, layers.roughnesses, layers.metalnesses], "colour, roughness, metalness").toEqual([1, 1, 1]);
  });

  // mutation: sed -i '/^  GLASS_NODE_PATCH.provide(glassNodes);/d' src/game/vehicle/car-nodes.ts
  it("when WebGPU builds the glass's node material, then its tones set opacity, colour and roughness", () => {
    const { layers } = layersOf(GLASS_NODE_PATCH, glassMaterial("cracked"));
    expect([layers.opacities, layers.mapColours, layers.roughnesses], "opacity, colour, roughness").toEqual([1, 1, 1]);
  });

  // mutation: sed -i '/^  SEAT_NODE_PATCH.provide(seatNodes);/d' src/game/vehicle/seat-nodes.ts
  it("when WebGPU builds a seat draw's node material, then each vertex is placed by its seat's matrix and its normal turned with it", () => {
    const { layers } = layersOf(SEAT_NODE_PATCH, seats.mesh.material as THREE.Material);
    expect([layers.positions, layers.normalLocals, layers.mapColours], "position, normal, tint").toEqual([1, 1, 1]);
  });

  // mutation: sed -i '/^    observer.hasNode = true;/d' src/game/vehicle/seat-nodes.ts
  it("when WebGPU builds a seat draw's node material, then its observer refreshes the bindings every frame, so the seat texture's matrices upload", () => {
    const node = new MeshStandardNodeMaterial();
    expect(new NodeMaterialObserver(fakeBuilder(node)).hasNode, "control: a plain node material is not refreshed every frame").toBe(false);
    SEAT_NODE_PATCH.applyTo(node, seats.mesh.material as THREE.Material);
    expect(node.setupObserver(fakeBuilder(node)).hasNode, "the seat draw's").toBe(true);
  });
});
