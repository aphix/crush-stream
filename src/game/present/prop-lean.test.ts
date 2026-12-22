import { describe, expect, it } from "vitest";
import * as THREE from "three";
import { stubBrowser } from "../engine/engine-headless.test-util.ts";
import { FRAME_HZ } from "../kernel/constants.ts";
import { PREFAB } from "../world/constants.ts";
import type { Placed } from "../world/placements.ts";
import { ACORN_LAMP } from "../world/street-kit.ts";
import { plainMaterials } from "./prefab-materials.test-util.ts";
import { PropTumble } from "./prop-tumble.ts";

const FRAME = 1 / FRAME_HZ;
/** Where the lamp under test stands: off the origin and turned, so a lean about anything but its own foot shows. */
const LAMP: Placed = { prefab: PREFAB.acornLamp, x: 12, y: 0.15, z: -7, yaw: 0.6, sx: 1, sy: 1, sz: 1 };
const NEIGHBOUR: Placed = { ...LAMP, x: 16 };
const LEAN = 0.39;

/** The two lamps drawn: the meshes in the order they are made (post, head, pool, then whatever a break adds). */
function drawn(): { tumble: PropTumble; meshes: THREE.InstancedMesh[] } {
  const meshes: THREE.InstancedMesh[] = [];
  const tumble = new PropTumble([LAMP, NEIGHBOUR], plainMaterials(new THREE.MeshBasicMaterial()), (mesh) => meshes.push(mesh));
  return { tumble, meshes };
}

/** Where the point `up` m over the foot of the lamp in slot `slot` is drawn in `mesh`. */
function drawnAt(mesh: THREE.InstancedMesh, slot: number, up: number): THREE.Vector3 {
  const matrix = new THREE.Matrix4();
  mesh.getMatrixAt(slot, matrix);
  return new THREE.Vector3(0, up, 0).applyMatrix4(matrix);
}

/** Whether slot `slot` of `mesh` is drawn at any size. */
function shows(mesh: THREE.InstancedMesh, slot: number): boolean {
  const matrix = new THREE.Matrix4();
  mesh.getMatrixAt(slot, matrix);
  return matrix.determinant() !== 0;
}

describe("given two acorn lamps drawn, one of them struck", () => {
  stubBrowser();

  it("when it leans 0.39 rad toward +x, then its foot stays, its head eases there within a quarter second past it by a little and back, and nothing is written after", () => {
    const { tumble, meshes } = drawn();
    const post = meshes[0]!;
    tumble.lean(0, LEAN, 0);
    tumble.frame(FRAME);
    const first = drawnAt(post, 0, ACORN_LAMP.height).x - LAMP.x;
    let farthest = 0;
    for (let f = 0; f < 60; f++) {
      tumble.frame(FRAME);
      farthest = Math.max(farthest, drawnAt(post, 0, ACORN_LAMP.height).x - LAMP.x);
    }
    const rest = ACORN_LAMP.height * Math.sin(LEAN);
    const head = drawnAt(post, 0, ACORN_LAMP.height);
    expect(first, "the head's way in the first frame (m): no jump").toBeLessThan(rest * 0.3);
    expect(farthest, "the head's farthest (m)").toBeGreaterThan(rest * 1.02);
    expect(farthest, "the head's farthest (m)").toBeLessThan(rest * 1.25);
    expect(head.x - LAMP.x, "the head's rest (m)").toBeCloseTo(rest, 5);
    expect(head.z, "the head's rest across (m)").toBeCloseTo(LAMP.z, 5);
    expect(drawnAt(post, 0, 0).distanceTo(new THREE.Vector3(LAMP.x, LAMP.y, LAMP.z)), "the foot moved (m)").toBeLessThan(1e-5);
    const version = post.instanceMatrix.version;
    tumble.frame(FRAME);
    expect(post.instanceMatrix.version, "a still post is written no more").toBe(version);
  });

  it("when it leans, then its glowing head goes with it, its pool of light stays on the ground and the other lamp is as it was", () => {
    const { tumble, meshes } = drawn();
    const [, head, pool] = meshes;
    tumble.lean(0, 0, LEAN);
    for (let f = 0; f < 60; f++) tumble.frame(FRAME);
    expect(drawnAt(head!, 0, ACORN_LAMP.globeCentre).z - LAMP.z, "the globe's way (m)").toBeCloseTo(ACORN_LAMP.globeCentre * Math.sin(LEAN), 4);
    expect(drawnAt(pool!, 0, 1).distanceTo(new THREE.Vector3(LAMP.x, LAMP.y + 1, LAMP.z)), "the pool stays level (m)").toBeLessThan(1e-5);
    expect(drawnAt(meshes[0]!, 1, ACORN_LAMP.height).distanceTo(new THREE.Vector3(NEIGHBOUR.x, NEIGHBOUR.y + ACORN_LAMP.height, NEIGHBOUR.z)), "the other lamp (m)").toBeLessThan(1e-5);
  });

  it("when it is drawn off its foot, then its light and pool are gone with a dark head on it, the other lamp still lit; when the props are reset, then it stands lit again", () => {
    const { tumble, meshes } = drawn();
    const [post, head, pool] = meshes;
    const lying = new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 0, 1), Math.PI / 2);
    tumble.place(0, new THREE.Vector3(20, 0.2, -7), lying);
    const dead = meshes[3]!;
    expect(shows(head!, 0), "its lit head").toBe(false);
    expect(Array.from(post!.userData.knockOf as Int32Array), "what a hook may take: the broken post, not the standing one").toEqual([0, -1]);
    expect(shows(pool!, 0), "its pool").toBe(false);
    expect(drawnAt(dead, 0, ACORN_LAMP.globeCentre).distanceTo(drawnAt(post!, 0, ACORN_LAMP.globeCentre)), "the dark head on its post (m)").toBeLessThan(1e-5);
    expect(drawnAt(post!, 0, ACORN_LAMP.height).distanceTo(drawnAt(post!, 0, 0)), "it lies at its real length (m)").toBeCloseTo(ACORN_LAMP.height, 4);
    expect([shows(head!, 1), shows(pool!, 1), shows(dead, 1)], "the other lamp: lit, its pool, no dark head").toEqual([true, true, false]);
    tumble.reset();
    expect(Array.from(post!.userData.knockOf as Int32Array), "a standing post stays put").toEqual([-1, -1]);
    expect([shows(head!, 0), shows(pool!, 0)], "lit again").toEqual([true, true]);
    expect(drawnAt(post!, 0, ACORN_LAMP.height).distanceTo(new THREE.Vector3(LAMP.x, LAMP.y + ACORN_LAMP.height, LAMP.z)), "standing again (m)").toBeLessThan(1e-5);
  });
});
