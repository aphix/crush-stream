import { describe, expect, it } from "vitest";
import * as THREE from "three";
import { detAcos, hypot2 } from "../kernel/physics-core.js";
import { makeGreenhouseFrame } from "./car-greenhouse-mesh.ts";
import { carFrame } from "./car-rig.ts";
import { makeChassisGeometry } from "./car-chassis-mesh.ts";
import { CAR_STYLE_IDS, CAR_STYLES, drawnStyle } from "./car-variants.ts";
import { lipPath } from "./car-well-mesh.ts";

/** A squared arch lip's joints turn less than this (degrees): its twelve arc stations share a half turn, 15° each when even. */
const LIP_JOINT_MAX_DEGREES = 20;

/** The turn (degrees) at each joint of the polyline `points` ([z, y]). */
function jointTurns(points: readonly (readonly [number, number])[]): number[] {
  const turns: number[] = [];
  for (let i = 1; i + 1 < points.length; i++) {
    const [az, ay] = [points[i]![0] - points[i - 1]![0], points[i]![1] - points[i - 1]![1]];
    const [bz, by] = [points[i + 1]![0] - points[i]![0], points[i + 1]![1] - points[i]![1]];
    turns.push((detAcos(Math.max(-1, Math.min(1, (az * bz + ay * by) / (hypot2(az, ay) * hypot2(bz, by))))) * 180) / Math.PI);
  }
  return turns;
}

/** How many of `geometry`'s triangles are wound against the mean of their corners' normals, and how many it has. */
function opposedTriangles(geometry: THREE.BufferGeometry): { triangles: number; opposed: number } {
  const position = geometry.getAttribute("position");
  const normal = geometry.getAttribute("normal");
  const index = geometry.getIndex()!;
  const corners = [new THREE.Vector3(), new THREE.Vector3(), new THREE.Vector3()];
  const [mean, n] = [new THREE.Vector3(), new THREE.Vector3()];
  let opposed = 0;
  for (let t = 0; t < index.count; t += 3) {
    mean.set(0, 0, 0);
    for (let c = 0; c < 3; c++) {
      corners[c]!.fromBufferAttribute(position, index.getX(t + c));
      mean.add(n.fromBufferAttribute(normal, index.getX(t + c)));
    }
    if (corners[1]!.sub(corners[0]!).cross(corners[2]!.sub(corners[0]!)).dot(mean) < 0) opposed++;
  }
  return { triangles: index.count / 3, opposed };
}

/** The drawn body's tub points: ring points 0, 1, n - 2, n - 1 of its loft, the wall tops' copies and the end walls' copies (appended after the loft in that order, the door cut's skin copies between). */
function tubPoints(body: THREE.BufferGeometry): Uint8Array {
  const { ring, slices } = body.userData.loft as { ring: number; slices: number };
  const { wallTops, shutCopies, endWallCopies } = body.userData as { wallTops: number; shutCopies: number; endWallCopies: number };
  const tub = new Uint8Array(body.getAttribute("position").count);
  for (let s = 0; s < slices; s++) for (const i of [0, 1, ring - 2, ring - 1]) tub[s * ring + i] = 1;
  tub.fill(1, ring * slices, ring * slices + wallTops);
  tub.fill(1, ring * slices + wallTops + shutCopies, ring * slices + wallTops + shutCopies + endWallCopies);
  return tub;
}

describe("given each body style's drawn body, its tubs ending in walls that fold back on their floors", () => {
  for (const id of CAR_STYLE_IDS) {
    it(`when the ${id}'s body is built, then no tub triangle is wound more than 90° from its corners' normals: an end wall shades by its own face, not the floor's far side`, () => {
      const body = makeChassisGeometry(drawnStyle(CAR_STYLES[id]));
      const tub = tubPoints(body);
      const index = body.getIndex()!;
      const position = body.getAttribute("position");
      const normal = body.getAttribute("normal");
      const corners = [new THREE.Vector3(), new THREE.Vector3(), new THREE.Vector3()];
      const [mean, n] = [new THREE.Vector3(), new THREE.Vector3()];
      let tubTriangles = 0;
      let opposed = 0;
      for (let t = 0; t < index.count; t += 3) {
        if (tub[index.getX(t)] === 0 || tub[index.getX(t + 1)] === 0 || tub[index.getX(t + 2)] === 0) continue;
        tubTriangles++;
        mean.set(0, 0, 0);
        for (let c = 0; c < 3; c++) {
          corners[c]!.fromBufferAttribute(position, index.getX(t + c));
          mean.add(n.fromBufferAttribute(normal, index.getX(t + c)));
        }
        if (corners[1]!.sub(corners[0]!).cross(corners[2]!.sub(corners[0]!)).dot(mean) < 0) opposed++;
      }
      expect(tubTriangles, "tub triangles").toBeGreaterThan(50);
      expect(opposed, "tub triangles wound against their normals").toBe(0);
    });
  }
});

describe("given the trucks' squared wheel-arch lips", () => {
  for (const id of ["pickup", "monster"] as const) {
    it(`when the ${id}'s lip is walked round each opening, then no joint turns ${LIP_JOINT_MAX_DEGREES}° or more: its corners are rounded by the stations its flats do not need`, () => {
      const style = CAR_STYLES[id];
      let joints = 0;
      let sharpest = 0;
      for (const [, wy, wz] of carFrame(style).wheels) {
        const turns = jointTurns(lipPath(style, wy, wz, style.arch.lip?.square === true).map(([z, y]) => [z, y] as const));
        joints += turns.length;
        sharpest = Math.max(sharpest, ...turns);
      }
      expect(joints, "joints walked").toBeGreaterThan(40);
      expect(sharpest, "sharpest joint (degrees)").toBeLessThan(LIP_JOINT_MAX_DEGREES);
    });
  }
});

describe("given the wagon's and the monster's drawn A-post sail panels", () => {
  it("when they are built, then no triangle of one is wound against its corners' normals: its closed ends and thin edge walls shade by their own faces", () => {
    let triangles = 0;
    let opposed = 0;
    for (const id of ["wagon", "monster"] as const) {
      for (const part of makeGreenhouseFrame(drawnStyle(CAR_STYLES[id]), "drawn")) {
        if (part.name !== "sail") continue;
        const counted = opposedTriangles(part);
        triangles += counted.triangles;
        opposed += counted.opposed;
      }
    }
    expect(triangles, "sail triangles built").toBeGreaterThan(90);
    expect(opposed, "triangles wound against their normals").toBe(0);
  });
});
