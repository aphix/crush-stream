import * as THREE from "three";
import { faceGap } from "./bumper-cover.test-util.ts";
import type { DeformableCar } from "./car.ts";

/** A face smaller than this (m²) tells no height over it: a sliver's normal swings with every dent. */
const SMALL = 1e-5;
/** The body's faces that look out of the car's end by at least this (cosine) are its nose or tail; an inner panel's do not. */
const LOOKS_OUT = 0.3;

/** What one corner of a bumper's rigid fitting (the front one's grille, the rear one's plate) stands on as built: the nearest face of its bumper's cover, of the body's nose or tail or, behind the car, of the boot lid, and how far (m) over that face's plane. */
export interface Stand {
  corner: THREE.Vector3;
  on: "cover" | "body" | "lid";
  face: readonly [number, number, number];
  height: number;
}

/** A drawn surface: its vertices, in the frame `matrix` takes into the car's. */
interface Surface {
  positions: ArrayLike<number>;
  matrix: THREE.Matrix4;
}

const faceOf = ({ positions, matrix }: Surface, [a, b, c]: Stand["face"]): THREE.Triangle => {
  const at = (v: number): THREE.Vector3 => new THREE.Vector3().fromArray(positions, v * 3).applyMatrix4(matrix);
  return new THREE.Triangle(at(a), at(b), at(c));
};
const heightOver = (tri: THREE.Triangle, p: THREE.Vector3): number => p.clone().sub(tri.a).dot(tri.getNormal(new THREE.Vector3()));

/** The boot lid as it stands (in the world once torn off, where its plate is read too), and `car`'s `front` or rear cover, at the pose it was laid in (how the whole bumper hangs or flaps off that is no matter of its fitting's), and its body with nothing sunk. */
function surfacesOf(car: DeformableCar, front: boolean): Record<Stand["on"], Surface> {
  const i = front ? 0 : 1;
  car.flushDeferredSkin();
  car.updateSkin();
  let body: Float32Array = new Float32Array(0);
  car.readSkins(({ geometry }) => {
    body = Float32Array.from(geometry.getAttribute("position").array);
  });
  const lid = car["trunk"];
  lid.updateMatrix();
  return { lid: { positions: lid.geometry.getAttribute("position").array, matrix: lid.matrix }, cover: { positions: car["bumperMeshes"][i]!.geometry.getAttribute("position").array, matrix: car["coverPoses"][i]! }, body: { positions: body, matrix: new THREE.Matrix4() } };
}

/** The frame `car`'s `front` or rear fitting hangs in: the boot lid's or its bumper's. */
function hangsIn(car: DeformableCar, front: boolean, { lid, cover }: Record<Stand["on"], Surface>): THREE.Matrix4 {
  return car["fittingOf"](front ? 0 : 1).parent === car["trunk"] ? lid.matrix : cover.matrix;
}

/** What the four corners of `built`'s `front` or rear fitting stand on; none for a bumper that draws no fitting. */
export function standsOf(built: DeformableCar, front: boolean): Stand[] {
  const i = front ? 0 : 1;
  const fitting = built["fittingOf"](i);
  const drawn = fitting.drawn.getAttribute("position") as THREE.BufferAttribute;
  if (drawn.count === 0) return [];
  const surfaces = surfacesOf(built, front);
  const onCover = new Set(Array.from(built["coverRides"][i]!.points, (v) => v / 3));
  const candidates: Pick<Stand, "on" | "face">[] = [];
  for (const [on, geometry] of [["cover", built["bumperMeshes"][i]!.geometry], ["body", built.body.geometry], ...(front ? [] : [["lid", built["trunk"].geometry] as const])] as const) {
    const index = geometry.getIndex()!;
    for (let t = 0; t < index.count; t += 3) {
      const face = [index.getX(t), index.getX(t + 1), index.getX(t + 2)] as const;
      if (on === "cover" && !face.every((v) => onCover.has(v))) continue;
      const tri = faceOf(surfaces[on], face);
      if (tri.getArea() >= SMALL && tri.getNormal(new THREE.Vector3()).z * (front ? 1 : -1) > LOOKS_OUT) candidates.push({ on, face });
    }
  }
  const { min, max } = new THREE.Box3().setFromBufferAttribute(drawn);
  const matrix = hangsIn(built, front, surfaces).clone().multiply(fitting.matrix);
  return [0, 1, 2, 3].map((k) => {
    const corner = new THREE.Vector3(k & 1 ? max.x : min.x, k & 2 ? max.y : min.y, (min.z + max.z) / 2);
    const p = corner.clone().applyMatrix4(matrix);
    const gaps = candidates.map(({ on, face }) => faceGap(faceOf(surfaces[on], face), p, new THREE.Vector3()));
    const { on, face } = candidates[gaps.indexOf(Math.min(...gaps))]!;
    return { corner, on, face, height: heightOver(faceOf(surfaces[on], face), p) };
  });
}

/** How much further (m) over what it stands on each corner of `car`'s `front` or rear fitting is than built (under 0: sunk toward it), each over the one face it stood on then. `matrix`: the fitting in the frame it hangs in, as drawn unless given. */
export function movedOff(car: DeformableCar, front: boolean, stands: readonly Stand[], matrix?: THREE.Matrix4): number[] {
  const surfaces = surfacesOf(car, front);
  const toCar = hangsIn(car, front, surfaces).clone().multiply(matrix ?? car["fittingOf"](front ? 0 : 1).matrix);
  return stands.map(({ corner, on, face, height }) => heightOver(faceOf(surfaces[on], face), corner.clone().applyMatrix4(toCar)) - height);
}
