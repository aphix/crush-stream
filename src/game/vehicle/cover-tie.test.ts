import * as THREE from "three";
import { describe, expect, it } from "vitest";
import { shellGrid } from "./car-bumper-shell.ts";
import { CAR_STYLE_IDS, CAR_STYLES } from "./car-variants.ts";
import { poseTied, tieToFaces } from "./cover-tie.ts";

/** A lens stands this far (m) over its cover in these rows. */
const PROUD = 0.004;

/** `count` points `PROUD` over the middles of the cover's larger faces, far from any place of its grid. */
function lensOver(places: Float64Array, faces: Int32Array): number[] {
  const at: number[] = [];
  const [tri, middle, n] = [new THREE.Triangle(), new THREE.Vector3(), new THREE.Vector3()];
  for (let f = 0; f < faces.length; f += 3) {
    tri.a.fromArray(places, faces[f]! * 3);
    tri.b.fromArray(places, faces[f + 1]! * 3);
    tri.c.fromArray(places, faces[f + 2]! * 3);
    if (tri.getArea() < 1e-3) continue;
    tri.getMidpoint(middle).addScaledVector(tri.getNormal(n), PROUD);
    at.push(middle.x, middle.y, middle.z);
  }
  return at;
}

/** The first floats of every vertex in `at`. */
const allOf = (at: readonly number[]): number[] => at.flatMap((_, i) => (i % 3 === 0 ? [i] : []));

describe("given points standing over the middles of a bumper cover's faces", () => {
  for (const id of CAR_STYLE_IDS) {
    for (const front of [true, false]) {
      const end = front ? "front" : "rear";
      it(`when the ${id}'s ${end} cover stands as built, then each is posed where it was built; when the cover is pushed in and turned, then each goes with it`, () => {
        const { places, faces } = shellGrid(front, CAR_STYLES[id]);
        const built = lensOver(places, faces);
        expect(built.length, "points read").toBeGreaterThan(30);
        const tie = tieToFaces(built, allOf(built), places, faces);
        const posed = new Float32Array(built.length);
        const farthest = (want: readonly number[]): number => want.reduce((most, w, i) => Math.max(most, Math.abs(w - posed[i]!)), 0);
        poseTied(tie, places, posed);
        expect(farthest(built), "off its built place (m)").toBeLessThan(1e-5);
        const move = new THREE.Matrix4().makeRotationY(0.3).setPosition(0.05, -0.02, front ? -0.2 : 0.2);
        const moved = (from: ArrayLike<number>): number[] => {
          const out: number[] = [];
          const p = new THREE.Vector3();
          for (let i = 0; i < from.length; i += 3) p.fromArray(from, i).applyMatrix4(move).toArray(out, i);
          return out;
        };
        poseTied(tie, moved(places), posed);
        expect(farthest(moved(built)), "off its place on the moved cover (m)").toBeLessThan(1e-5);
      });
    }
  }
});

describe("given a square cover of two faces with a point over the middle of one", () => {
  const places = [0, 0, 0, 1, 0, 0, 1, 1, 0, 0, 1, 0];
  const faces = [0, 1, 2, 0, 2, 3];
  const over = [0.7, 0.3, PROUD];

  it("when that face's far corner is pushed in 30 cm, then the point goes in with the face and keeps its height over it", () => {
    const dented = [...places];
    dented[5] = -0.3;
    const posed = new Float32Array(3);
    poseTied(tieToFaces(over, [0], places, faces), dented, posed);
    const face = new THREE.Triangle(new THREE.Vector3(0, 0, 0), new THREE.Vector3(1, 0, -0.3), new THREE.Vector3(1, 1, 0));
    expect(posed[2], "went in (m)").toBeLessThan(-0.1);
    expect(face.getPlane(new THREE.Plane()).distanceToPoint(new THREE.Vector3().fromArray(posed)), "over its face (m)").toBeCloseTo(PROUD, 6);
  });

  it("when two vertices stand at one point over the faces' shared edge, then they stay together however the faces bend", () => {
    const twins = [0.5, 0.5, PROUD, 0.5, 0.5, PROUD];
    const dented = [...places];
    dented[5] = -0.3;
    dented[11] = 0.1;
    const posed = new Float32Array(6);
    poseTied(tieToFaces(twins, [0, 3], places, faces), dented, posed);
    expect(Array.from(posed.subarray(0, 3)).every((value, k) => value === posed[3 + k]), "the twins at one point").toBe(true);
  });

  it("when the face is crushed to a line, then the point is still a number", () => {
    const flat = [0, 0, 0, 1, 0, 0, 0.5, 0, 0, 0, 1, 0];
    const posed = new Float32Array(3);
    poseTied(tieToFaces(over, [0], places, faces), flat, posed);
    expect(posed.every(Number.isFinite), `posed at ${posed.join(", ")}`).toBe(true);
  });
});
