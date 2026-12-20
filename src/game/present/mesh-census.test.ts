import * as THREE from "three";
import { describe, expect, it } from "vitest";
import { edgeCensus, soupOf } from "./mesh-census.test-util.ts";

const census = (...geometries: THREE.BufferGeometry[]) => edgeCensus(soupOf(geometries));

const invertedBox = (): THREE.BufferGeometry => {
  const flipped = new THREE.BoxGeometry(1, 1, 1).toNonIndexed();
  const position = flipped.getAttribute("position");
  for (let corner = 0; corner < position.count; corner += 3) {
    const keep = [position.getX(corner + 1), position.getY(corner + 1), position.getZ(corner + 1)] as const;
    position.setXYZ(corner + 1, position.getX(corner + 2), position.getY(corner + 2), position.getZ(corner + 2));
    position.setXYZ(corner + 2, ...keep);
  }
  return flipped;
};

describe("given the edge census of a triangle soup", () => {
  it("when it reads a closed box, then nothing is open, flipped, non-manifold or free and the volume is the box's", () => {
    const box = census(new THREE.BoxGeometry(1, 2, 3));
    expect([box.open, box.flipped, box.nonManifold, box.degenerate, box.free.length]).toEqual([0, 0, 0, 0, 0]);
    expect(box.volume).toBeCloseTo(6, 6);
  });

  it("when it reads a lone plane and a box with a face missing, then it counts their rims as open and free", () => {
    const plane = census(new THREE.PlaneGeometry(1, 1));
    expect([plane.open, plane.free.length]).toEqual([4, 4]);
    expect(plane.freeM).toBeCloseTo(4, 6);
    const box = new THREE.BoxGeometry(1, 1, 1);
    const kept = Array.from(box.index!.array).slice(0, 30);
    box.setIndex(kept);
    const lidless = census(box);
    expect(lidless.freeM, "the missing face's rim (m)").toBeCloseTo(4, 6);
  });

  it("when it reads an inside-out box, then the volume is negative and no edge is flipped", () => {
    const inside = census(invertedBox());
    expect(inside.volume).toBeCloseTo(-1, 6);
    expect(inside.flipped).toBe(0);
  });

  it("when it reads two boxes stacked face to face, then the seam between them is no free gap", () => {
    const stacked = census(new THREE.BoxGeometry(1, 1, 1), new THREE.BoxGeometry(1, 1, 1).translate(0, 1, 0));
    expect(stacked.freeM).toBe(0);
  });

  it("when it reads a wall butted into the middle of a floor, then its foot edge is open but no free gap", () => {
    const floor = new THREE.PlaneGeometry(4, 4).rotateX(-Math.PI / 2);
    const wall = new THREE.PlaneGeometry(2, 2).translate(0, 1, 0);
    const read = census(floor, wall);
    const footOnFloor = read.gaps.filter((gap) => gap.from[1] === 0 && gap.to[1] === 0 && Math.abs(gap.from[0]) <= 1 && Math.abs(gap.to[0]) <= 1);
    expect(footOnFloor.length, "the wall's foot is an unmatched edge").toBeGreaterThan(0);
    expect(read.free.filter((gap) => gap.from[1] === 0 && gap.to[1] === 0 && Math.abs(gap.from[0]) <= 1 && Math.abs(gap.to[0]) <= 1).length, "and lies on the floor").toBe(0);
  });

  it("when it reads two quads of a box face split at a T, then the split is no gap", () => {
    const left = new THREE.PlaneGeometry(1, 1).translate(-0.5, 0.5, 0);
    const right = new THREE.PlaneGeometry(1, 1).translate(0.5, 0.5, 0);
    const whole = new THREE.PlaneGeometry(2, 1).translate(0, -0.5, 0);
    const read = census(left, right, whole);
    expect(read.gaps.filter((gap) => gap.from[1] === 0 && gap.to[1] === 0).length, "gaps along the joint").toBe(0);
    expect(read.freeM, "the 2 m by 2 m square's rim (m)").toBeCloseTo(8, 6);
  });
});
