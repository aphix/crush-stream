import * as THREE from "three";
import { mergeGeometries } from "three/addons/utils/BufferGeometryUtils.js";
import { withTone } from "./car-fittings-mesh.ts";
import { FITTING_ATTRIBUTE } from "./constants.ts";

/** The lamps in a bumper's one mesh: its last vertices, from `from` on, and its last triangles, from index `start` on. `cut`: not drawn now (the car is far off). */
interface LampRange {
  from: number;
  start: number;
  cut: boolean;
}

/** The lamps drawn in bumper mesh `geometry` (`withLamps`), or undefined on one without. */
export const lampRange = (geometry: THREE.BufferGeometry): LampRange | undefined => geometry.userData.lamps as LampRange | undefined;

/** `bumper` with `lamps` (its bumper lamps in its own space, each vertex a `FITTING_TONE`) as its last vertices and triangles: they bend and tear off with it. Every vertex names its lamp layer in `userData.lampLayers` (0: no lamp). */
export function withLamps(bumper: THREE.BufferGeometry, lamps: THREE.BufferGeometry): THREE.BufferGeometry {
  if (!bumper.hasAttribute(FITTING_ATTRIBUTE)) withTone(bumper, FITTING_ATTRIBUTE, 0);
  const range: LampRange = { from: bumper.getAttribute("position").count, start: bumper.getIndex()!.count, cut: false };
  const out = mergeGeometries([bumper, lamps], false);
  if (!out) throw new Error("Failed to merge the lamps into their bumper");
  const lampLayers = new Uint8Array(range.from + lamps.getAttribute("position").count);
  lampLayers.set(lamps.userData.lampLayers as number[], range.from);
  out.userData = { ...bumper.userData, lamps: range, lampLayers };
  return out;
}

/** The indices of `geometry` (indexed) without its lamps': what covers the car, casts its shadow and takes its paint. */
export function coverIndex(geometry: THREE.BufferGeometry): THREE.TypedArray {
  const { array } = geometry.getIndex()!;
  const lamps = lampRange(geometry);
  return lamps ? array.subarray(0, lamps.start) : array;
}

/** The box of bumper mesh `geometry` without its lamps. */
export function coverBox(geometry: THREE.BufferGeometry): THREE.Box3 {
  const position = geometry.getAttribute("position") as THREE.BufferAttribute;
  const count = lampRange(geometry)?.from ?? position.count;
  const box = new THREE.Box3();
  const p = new THREE.Vector3();
  for (let v = 0; v < count; v++) box.expandByPoint(p.fromBufferAttribute(position, v));
  return box;
}

/** Bumper mesh `mesh`'s lamps drawn or not: they stand last in its index, so leaving them out is a shorter draw range. */
export function showLamps(mesh: THREE.Mesh, on: boolean): void {
  const lamps = lampRange(mesh.geometry);
  if (!lamps) return;
  lamps.cut = !on;
  mesh.geometry.setDrawRange(0, on ? Infinity : lamps.start);
}

const leaveOut: THREE.Object3D["onBeforeShadow"] = (_renderer, _object, _camera, _shadowCamera, geometry) => {
  geometry.setDrawRange(0, lampRange(geometry)!.start);
};
const putBack: THREE.Object3D["onAfterShadow"] = (_renderer, _object, _camera, _shadowCamera, geometry) => {
  if (!lampRange(geometry)!.cut) geometry.setDrawRange(0, Infinity);
};

/** Leaves bumper mesh `mesh`'s lamps out of the shadow pass: they lie on a cover that casts their shadow. */
export function castWithoutLamps(mesh: THREE.Mesh): void {
  if (!lampRange(mesh.geometry)) return;
  mesh.onBeforeShadow = leaveOut;
  mesh.onAfterShadow = putBack;
}
