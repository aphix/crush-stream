import { describe, expect, it } from "vitest";
import * as THREE from "three";
import { stubBrowser } from "../engine/engine-headless.test-util.ts";
import { PREFAB } from "../world/constants.ts";
import type { Placed } from "../world/placements.ts";
import { LampHaze } from "./lamp-haze.ts";
import { plainMaterials } from "./prefab-materials.test-util.ts";
import { prefabParts } from "./prefabs.ts";
import { providePointQuads } from "./point-quad-nodes.ts";

stubBrowser();
providePointQuads();
const at = (prefab: Placed["prefab"], x: number): Placed => ({ prefab, x, y: 0, z: 0, yaw: 0, sx: 1, sy: 1, sz: 1 });
/** Two street lamps, a bench between them. */
const PLACED = [at(PREFAB.acornLamp, 0), at(PREFAB.bench, 5), at(PREFAB.acornLamp, 10)];

describe("given two street lamps in thick fog", () => {
  // mutation: sed -i '/^    if (this.quads !== null) this.quads.material.opacity = /d' src/game/present/lamp-haze.ts
  it.each([["WebGL", false], ["WebGPU", true]] as const)("when %s draws them, then what is drawn is as bright as the fog has it, and hidden in clear air", (_, gpu) => {
    const scene = new THREE.Scene();
    const haze = new LampHaze(scene, PLACED, gpu);
    const drawn = scene.children.at(-1) as THREE.Mesh<THREE.BufferGeometry, THREE.Material>;
    expect(drawn === (haze.points as THREE.Object3D), "the points themselves are in the scene").toBe(!gpu);
    haze.set(1);
    expect(drawn.visible, "in fog").toBe(true);
    expect(drawn.material.opacity, "its strength in fog").toBeCloseTo(0.5, 6);
    haze.set(0);
    expect(drawn.visible, "in clear air").toBe(false);
  });

  // mutation: sed -i 's/^    if (globe === undefined) return;/    if (globe !== 9) return;/' src/game/present/lamp-haze.ts
  it("when one is broken, then its light is out of sight and the other's is not; when it stands again, then it shines where it did", () => {
    const haze = new LampHaze(new THREE.Scene(), PLACED, false);
    const globes = haze.points.geometry.getAttribute("position");
    const height = globes.getY(1);
    haze.follow(1, true);
    haze.follow(2, true);
    haze.follow(2, true);
    expect(globes.getY(1), "the broken one's height (m)").toBeLessThan(-100);
    expect(globes.getY(0), "the other's").toBe(height);
    haze.follow(2, false);
    expect(globes.getY(1), "standing again").toBeCloseTo(height, 3);
  });

  it("when the power is cut at one, which breaks and is mended meanwhile, then it lights no fog until the power is back", () => {
    const haze = new LampHaze(new THREE.Scene(), PLACED, false);
    const globes = haze.points.geometry.getAttribute("position");
    const height = globes.getY(1);
    haze.darken((x) => x > 5);
    haze.follow(2, true);
    haze.follow(2, false);
    expect(globes.getY(1), "without power").toBeLessThan(-100);
    expect(globes.getY(0), "the other").toBe(height);
    haze.darken(() => false);
    expect(globes.getY(1), "with power again").toBeCloseTo(height, 3);
  });
});

describe("given a race course's lamp set down at twice its size", () => {
  // mutation: sed -i 's/      return \[x, y + sy \* (prefab/      return [x, y + (prefab/' src/game/present/lamp-haze.ts
  it("when the air is thick, then its light hangs at its head, as the prefab draws it", () => {
    const haze = new LampHaze(new THREE.Scene(), [{ ...at(PREFAB.lamp, 0), sx: 2, sy: 2, sz: 2 }], false);
    const head = prefabParts(PREFAB.lamp, plainMaterials(new THREE.MeshBasicMaterial())).find((part) => part.light === "head")!;
    head.geometry.computeBoundingBox();
    expect(haze.points.geometry.getAttribute("position").getY(0)).toBeCloseTo(head.geometry.boundingBox!.getCenter(new THREE.Vector3()).y * 2, 1);
  });
});
