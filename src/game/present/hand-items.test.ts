import { describe, expect, it } from "vitest";
import * as THREE from "three";
import { FRAME_HZ } from "../kernel/constants.ts";
import { activeGround } from "../world/ground.ts";
import { Cups } from "./hand-items.ts";

const FRAME = 1 / FRAME_HZ;
const HAND = new THREE.Vector3(3, 1.1, -2);

/** Where dropped cup `slot` is drawn and how upright it stands (1 upright, 0 on its side). */
function cupAt(cups: Cups, slot: number): { at: THREE.Vector3; upright: number } {
  const matrix = new THREE.Matrix4();
  cups.dropped.getMatrixAt(slot, matrix);
  return { at: new THREE.Vector3().setFromMatrixPosition(matrix), upright: new THREE.Vector3().setFromMatrixColumn(matrix, 1).y };
}

function run(cups: Cups, seconds: number): void {
  for (let frame = 0; frame < seconds / FRAME; frame++) cups.update(FRAME);
}

describe("given a cup he lets go of", () => {
  it("when a second has passed, then it lies on its side on the ground under his hand; a tenth of a second in it was still falling", () => {
    const cups = new Cups();
    cups.drop(HAND);
    run(cups, 0.1);
    const ground = activeGround().heightAt(HAND.x, HAND.z, HAND.y);
    expect(cupAt(cups, 0).at.y, "0.1 s in (m)").toBeGreaterThan(ground + 0.9);
    run(cups, 0.9);
    const { at, upright } = cupAt(cups, 0);
    expect(at.y - ground, "its middle over the ground: its rim's radius (m)").toBeCloseTo(0.042, 3);
    expect(Math.abs(upright), "how upright").toBeLessThan(0.01);
    expect(at.x, "under his hand (x)").toBe(HAND.x);
    expect(at.z, "under his hand (z)").toBe(HAND.z);
  });

  it("when he drops ten, then the last eight lie about, and leaving the scene clears them", () => {
    const cups = new Cups();
    for (let dropped = 0; dropped < 10; dropped++) {
      cups.drop(new THREE.Vector3(dropped, 1, 0));
      run(cups, 1);
    }
    const lying = Array.from({ length: cups.dropped.count }, (_, slot) => cupAt(cups, slot).at.x).sort((a, b) => a - b);
    expect(lying).toEqual([2, 3, 4, 5, 6, 7, 8, 9]);
    cups.clear();
    expect(cups.dropped.count, "after the scene is left").toBe(0);
  });
});
