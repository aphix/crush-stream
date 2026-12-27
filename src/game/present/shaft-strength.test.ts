import { describe, expect, it } from "vitest";
import * as THREE from "three";
import { shaftStrength } from "./shaft-strength.ts";

/** How much of the light of a sun `elevation` degrees over the horizon, in the north, the haze shows a camera that looks `turned` degrees off north. */
function strengthOf({ elevation, turned, intensity = 2.5 }: { elevation: number; turned: number; intensity?: number }): number {
  const sun = new THREE.DirectionalLight(0xffffff, intensity);
  sun.target.position.set(40, 0, 7);
  sun.position.set(40, Math.sin(THREE.MathUtils.degToRad(elevation)) * 100, 7 - Math.cos(THREE.MathUtils.degToRad(elevation)) * 100);
  const camera = new THREE.PerspectiveCamera();
  camera.rotation.y = THREE.MathUtils.degToRad(turned);
  camera.updateMatrixWorld();
  return shaftStrength(sun, camera.matrixWorld);
}

describe("given a camera on the course", () => {
  const testCases = [
    { it: "looks into a sunset's sun, then its shafts are drawn in full", elevation: 12, turned: 0, expected: 1 },
    { it: "has the sunset's sun just outside the picture, then they are still drawn in full", elevation: 12, turned: 50, expected: 1 },
    { it: "has the sunset's sun abeam, then none is drawn", elevation: 12, turned: 95, expected: 0 },
    { it: "has the sunset's sun behind it, then none is drawn", elevation: 12, turned: 180, expected: 0 },
    { it: "looks toward the day's high sun, then none is drawn", elevation: 58, turned: 0, expected: 0 },
    { it: "looks into a light too faint to see in the haze, then none is drawn", elevation: 12, turned: 0, intensity: 0.01, expected: 0 },
  ];
  for (const testCase of testCases) {
    it(`when it ${testCase.it}`, () => {
      expect(strengthOf(testCase)).toBeCloseTo(testCase.expected, 6);
    });
  }
});
