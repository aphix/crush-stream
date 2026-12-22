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

/** Per style and panel: its outside faces, the car they were read on, and what already laps over it there by each inset (cm², an eye each). */
const atRest = new Map<string, { outer: Uint8Array; car: DeformableCar; laps: Map<number | undefined, number[]> }>();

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

/** A skin triangle under this (m²) is no face anyone sees turn. */
const FACE_MIN_M2 = 1e-4;

/** Of the skin triangles that show at one corner and are sunk under a panel at another: how far (degrees) the one turned most is turned by it, how deep (m) the deepest corner is sunk, and where. */
export function skinTurned(car: DeformableCar): { turned: number; deep: number; at: string; read: number } {
  const [sink, ties] = [car["sink"], car["ties"]];
  const drawn = car.body.geometry.getAttribute("position").array;
  const hidden = new Set<number>();
  for (const rows of ties.rows) for (const at of rows.hidden) for (let v = at / 3; v >= 0; v = ties.nextCopy[v]!) hidden.add(v);
  const sunk = Float32Array.from(drawn);
  sink.raise();
  const own = Float32Array.from(drawn);
  sink.lay(false);
  const index = car.body.geometry.getIndex()!.array;
  const corner = (from: Float32Array, v: number): THREE.Vector3 => new THREE.Vector3().fromArray(from, v * 3);
  const worst = { turned: 0, deep: 0, at: "", read: 0 };
  for (let t = 0; t < index.length; t += 3) {
    const corners = [index[t]!, index[t + 1]!, index[t + 2]!] as const;
    if (corners.every((v) => hidden.has(v)) || !corners.some((v) => corner(own, v).distanceTo(corner(sunk, v)) > 0)) continue;
    const [before, after] = [own, sunk].map((from) => new THREE.Triangle(corner(from, corners[0]), corner(from, corners[1]), corner(from, corners[2]))) as [THREE.Triangle, THREE.Triangle];
    if (before.getArea() < FACE_MIN_M2) continue;
    worst.read++;
    worst.deep = Math.max(worst.deep, ...corners.map((v) => corner(own, v).distanceTo(corner(sunk, v))));
    const turned = THREE.MathUtils.radToDeg(before.getNormal(new THREE.Vector3()).angleTo(after.getNormal(new THREE.Vector3())));
    if (turned > worst.turned) Object.assign(worst, { turned, at: before.getMidpoint(new THREE.Vector3()).toArray().map((v) => v.toFixed(3)).join(",") });
  }
  return worst;
}

/** Reads each panel of `car`, whole and at rest, for `throughPanel`: once a style, before any of its dented cars. */
export function readAtRest(car: DeformableCar): void {
  const body = panelTriangles(car, car.lookMeshes().body);
  const tris = Array.from({ length: body.length / 9 }, (_, t) => new THREE.Triangle(new THREE.Vector3().fromArray(body, t * 9), new THREE.Vector3().fromArray(body, t * 9 + 3), new THREE.Vector3().fromArray(body, t * 9 + 6)));
  const [face, ray, met, box] = [new THREE.Triangle(), new THREE.Ray(), new THREE.Vector3(), new THREE.Box3()];
  for (const panel of PANELS) {
    const own = panelTriangles(car, meshOf(car, panel).mesh);
    box.setFromArray(own).expandByScalar(BEFORE);
    const near = tris.filter((tri) => box.intersectsTriangle(tri));
    const outer = Uint8Array.from({ length: own.length / 9 }, (_, t) => {
      face.a.fromArray(own, t * 9);
      face.b.fromArray(own, t * 9 + 3);
      face.c.fromArray(own, t * 9 + 6);
      face.getMidpoint(ray.origin);
      face.getNormal(ray.direction);
      return near.some((tri) => ray.intersectTriangle(tri.a, tri.b, tri.c, false, met) !== null && met.distanceTo(ray.origin) < BEFORE) ? 0 : 1;
    });
    atRest.set(`${car.style.id} ${panel}`, { outer, car, laps: new Map() });
  }
}

/** How much (cm²) of `panel`'s outside the body's skin stands before on `car`, from each of its eyes, and where first. */
function standsBefore(car: DeformableCar, panel: PanelId, outer: Uint8Array, inside: number | undefined) {
  const cover = panelTriangles(car, meshOf(car, panel).mesh).filter((_, k) => outer[Math.floor(k / 9)] === 1);
  const body = panelTriangles(car, car.lookMeshes().body);
  return EYES[panel].map(([azimuth, elevation]) => {
    const [a, e] = [THREE.MathUtils.degToRad(azimuth), THREE.MathUtils.degToRad(elevation)];
    return hiddenIn(cover, body, new THREE.Vector3(Math.sin(a) * Math.cos(e), Math.sin(e), Math.cos(a) * Math.cos(e)), { overTop: true, ...(inside === undefined ? {} : { inside }) });
  });
}

/** How much more of `panel`'s outside (cm²) the body's skin stands before than on the car as built (a cowl laps over a hood by design), from the worst eye, and where; null where the panel is off the car or stands open. */
export function throughPanel(car: DeformableCar, panel: PanelId, inside?: number): { cm2: number; at: string } | null {
  const { part } = meshOf(car, panel);
  // A door jammed ajar by its hinge's crush stands open with its latch shut (`posePart`).
  if (part.detached || Math.max(part.swing!.theta, part.hinge === "door" ? part.hingeT * part.swing!.spec.jam : 0) > SHUT) return null;
  const rest = atRest.get(`${car.style.id} ${panel}`)!;
  if (!rest.laps.has(inside)) rest.laps.set(inside, standsBefore(rest.car, panel, rest.outer, inside).map((r) => r.cm2));
  const laps = rest.laps.get(inside)!;
  const worst = { cm2: 0, at: "" };
  for (const [k, { cm2, at }] of standsBefore(car, panel, rest.outer, inside).entries()) {
    if (cm2 - laps[k]! > worst.cm2) Object.assign(worst, { cm2: cm2 - laps[k]!, at: `${EYES[panel][k]!.join("/")} ${at!.toArray().map((v) => v.toFixed(3)).join(",")}` });
  }
  return worst;
}
