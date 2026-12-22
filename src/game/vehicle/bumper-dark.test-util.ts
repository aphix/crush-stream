import * as THREE from "three";
import { DeformableCar } from "./car.ts";
import { compileHooks, detailReader } from "./car-detail-map.test-util.ts";
import type { CarStyleId } from "./car-variants.ts";
import { FITTING_ATTRIBUTE, FITTING_TONE } from "./constants.ts";
import { paint } from "./test-support.ts";

/** The face is read this far (m) out to each side, a ray every this far. */
const HALF = 0.62;
const STEP = 0.01;
/** A detail this dark (its cavity, 0..1) reads as an opening. */
const DARK = 0.5;

/** The faces a camera outside draws of `mesh`, in the car's frame. */
function drawnFace(mesh: THREE.Mesh, toCar: THREE.Matrix4): THREE.Mesh {
  const out = new THREE.Mesh(mesh.geometry, new THREE.MeshBasicMaterial({ side: THREE.FrontSide }));
  out.matrixAutoUpdate = false;
  out.matrixWorld.copy(toCar).multiply(mesh.matrixWorld);
  out.userData.of = mesh;
  return out;
}

/**
 * How much (cm²) of the `front` or rear face of an `id` car, over its bumper's height and `HALF` to each side, is drawn dark, seen level from straight ahead: black fittings and black
 * bumpers, and the paint's dark details (`car-detail-map.ts`) where the material there wears them. Lamps, grille and plate are left out: they are parts of their own.
 */
export function darkFace(id: CarStyleId, front: boolean): number {
  const car = new DeformableCar(paint(), new THREE.Scene(), null, id);
  car.group.updateMatrixWorld(true);
  const look = car.lookMeshes();
  const bumper = look.bumpers[front ? 0 : 1]!;
  const toCar = car.group.matrixWorld.clone().invert();
  const faces = [look.body, look.hood, look.trunk, ...look.bumpers].map((mesh) => drawnFace(mesh, toCar));
  const detailed = new Set([look.body, look.hood, look.trunk, ...look.bumpers].filter((mesh) => compileHooks(mesh.material as THREE.Material).uniforms.detailMap !== undefined));
  const read = car.style.details ? detailReader(car.style) : null;
  const { seat, fascia, trim } = car.style.bumpers[front ? "front" : "rear"];
  const heights = fascia.map(([y]) => seat.y + y);
  const [from, to] = [Math.min(...heights), Math.max(...heights)];
  const s = front ? 1 : -1;
  const ray = new THREE.Raycaster();
  let dark = 0;
  for (let y = from + STEP / 2; y < to; y += STEP) {
    for (let x = STEP / 2 - HALF; x < HALF; x += STEP) {
      ray.set(new THREE.Vector3(x, y, s * 5), new THREE.Vector3(0, 0, -s));
      const hit = ray.intersectObjects(faces, false)[0];
      if (!hit || s * hit.point.z < 0) continue;
      const mesh = hit.object.userData.of as THREE.Mesh;
      const tone = mesh.geometry.getAttribute(FITTING_ATTRIBUTE);
      const fitted = tone ? tone.getX(hit.face!.a) : 0;
      if (fitted === FITTING_TONE.black || (mesh === bumper && fitted === 0 && trim === "black")) dark++;
      else if (read && detailed.has(mesh) && fitted === 0 && read(front ? "front" : "rear", x, y).cavity > DARK) dark++;
    }
  }
  return dark * STEP * STEP * 1e4;
}
