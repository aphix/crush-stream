import * as THREE from "three";
import { hiddenIn, trianglesOf } from "./bumper-cover.test-util.ts";
import type { DeformableCar } from "./car.ts";

/** The car's closed panels: the bonnet, the boot lid (hatch, tailgate) and the front doors. */
export const PANELS = ["hood", "trunk", "doorL", "doorR"] as const;
export type PanelId = (typeof PANELS)[number];

/** The eyes on each panel: degrees round from straight ahead of the car, and degrees up. */
const EYES: Record<PanelId, readonly (readonly [azimuth: number, elevation: number])[]> = {
  hood: [[0, 85], [0, 45], [60, 45], [-60, 45], [0, 20]],
  trunk: [[180, 85], [180, 45], [120, 45], [-120, 45], [180, 10]],
  doorL: [[-90, 10], [-90, 40], [-60, 10], [-120, 10]],
  doorR: [[90, 10], [90, 40], [60, 10], [120, 10]],
};
/** A panel's face with body skin this near (m) before it at rest is a skirt or a jamb, never seen. */
const BEFORE = 0.06;
/** A panel swung further than this (rad) stands open. */
const SHUT = 0.02;

const outerFaces = new Map<string, Uint8Array>();

/** `panel`'s mesh on `car`, and the part that swings it. */
function meshOf(car: DeformableCar, panel: PanelId) {
  const { hood, trunk, doors } = car.lookMeshes();
  const mesh = { hood, trunk, doorL: doors[0]!, doorR: doors[1]! }[panel];
  const part = { hood: car["hoodPart"], trunk: car["lidPart"], doorL: car["doorParts"][0]!, doorR: car["doorParts"][1]! }[panel];
  return { mesh, part };
}

/** `car`'s mesh as triangles in the car's frame, 9 numbers each. */
export function panelTriangles(car: DeformableCar, mesh: THREE.Mesh): number[] {
  car.group.updateMatrixWorld(true);
  return trianglesOf(mesh.geometry, car.group.matrixWorld.clone().invert().multiply(mesh.matrixWorld));
}

/** Which of `panel`'s triangles are its outside, read on a car of the style at rest: `readOuter` first, once a style. */
export function readOuter(car: DeformableCar): void {
  const body = panelTriangles(car, car.lookMeshes().body);
  const tris = Array.from({ length: body.length / 9 }, (_, t) => new THREE.Triangle(new THREE.Vector3().fromArray(body, t * 9), new THREE.Vector3().fromArray(body, t * 9 + 3), new THREE.Vector3().fromArray(body, t * 9 + 6)));
  const [face, ray, met, box] = [new THREE.Triangle(), new THREE.Ray(), new THREE.Vector3(), new THREE.Box3()];
  for (const panel of PANELS) {
    const own = panelTriangles(car, meshOf(car, panel).mesh);
    box.setFromArray(own).expandByScalar(BEFORE);
    const near = tris.filter((tri) => box.intersectsTriangle(tri));
    outerFaces.set(
      `${car.style.id} ${panel}`,
      Uint8Array.from({ length: own.length / 9 }, (_, t) => {
        face.a.fromArray(own, t * 9);
        face.b.fromArray(own, t * 9 + 3);
        face.c.fromArray(own, t * 9 + 6);
        face.getMidpoint(ray.origin);
        face.getNormal(ray.direction);
        return near.some((tri) => ray.intersectTriangle(tri.a, tri.b, tri.c, false, met) !== null && met.distanceTo(ray.origin) < BEFORE) ? 0 : 1;
      }),
    );
  }
}

/** How much of `panel`'s outside (cm²) the body's skin stands before, in its worst outside view, that view and the first place; null where the panel is off the car or stands open. */
export function throughPanel(car: DeformableCar, panel: PanelId, inside?: number): { cm2: number; at: string } | null {
  const { mesh, part } = meshOf(car, panel);
  if (part.detached || part.swing!.theta > SHUT) return null;
  const outer = outerFaces.get(`${car.style.id} ${panel}`)!;
  const cover = panelTriangles(car, mesh).filter((_, k) => outer[Math.floor(k / 9)] === 1);
  const body = panelTriangles(car, car.lookMeshes().body);
  const worst = { cm2: 0, at: "" };
  for (const [azimuth, elevation] of EYES[panel]) {
    const [a, e] = [THREE.MathUtils.degToRad(azimuth), THREE.MathUtils.degToRad(elevation)];
    const { cm2, at } = hiddenIn(cover, body, new THREE.Vector3(Math.sin(a) * Math.cos(e), Math.sin(e), Math.cos(a) * Math.cos(e)), { overTop: true, inside });
    if (cm2 > worst.cm2) Object.assign(worst, { cm2, at: `${azimuth}/${elevation} ${at!.toArray().map((v) => v.toFixed(3)).join(",")}` });
  }
  return worst;
}
