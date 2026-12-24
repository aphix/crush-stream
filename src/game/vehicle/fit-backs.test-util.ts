import * as THREE from "three";
import { type Triangles, trianglesOf } from "../kernel/surface-faces.test-util.ts";
import { hollowIn } from "../kernel/surface-view.test-util.ts";
import { makeWheelGeometry, makeWheelGeometryFar } from "./car-materials.ts";
import type { DetachPart } from "./car-core.ts";
import type { DeformableCar } from "./car.ts";
import type { CarStyleId } from "./car-variants.ts";
import { CAR_INSIDES } from "./constants.ts";
import { CoverBatch, insideShape } from "./cover-batch.ts";
import { drawnGeometry } from "./drawn-body.test-util.ts";
import { carInFitState, type FitState } from "./fit-states.test-util.ts";
import { PART_KIND, PartSeat } from "./part-geometry.ts";
import { STYLE_WHEELS } from "./wheel-batch.ts";

/** What a car is torn apart from: as built, or after one of the hard hits. */
export const TORN_FROM: readonly FitState[] = ["built", "corner hard", "rear hard", "side hard"];
/** What a car's parts are read on it in; `stripped`: as built, its lids and doors torn off, so the bumpers are open to the bays. */
export const ON_CAR = ["open", "front light", "front hard", "corner hard", "rear light", "rear hard", "side hard", "beaten", "stripped"] as const satisfies readonly (FitState | "stripped")[];

/** The directions a loose part is looked at from: evenly over the whole sphere. */
const ROUND = 32;
/** The eyes round a car: degrees up from the road, and how many a turn. */
const ELEVATIONS = [5, 30, 60, 85] as const;
const TURN = 8;

const GOLDEN = Math.PI * (3 - Math.sqrt(5));
const sphere = Array.from({ length: ROUND }, (_, k) => {
  const y = 1 - (2 * k + 1) / ROUND;
  const flat = Math.sqrt(1 - y * y);
  return new THREE.Vector3(Math.cos(k * GOLDEN) * flat, y, Math.sin(k * GOLDEN) * flat);
});
const overRoad = ELEVATIONS.flatMap((up) => Array.from({ length: TURN }, (_, k) => new THREE.Vector3().setFromSphericalCoords(1, THREE.MathUtils.degToRad(90 - up), ((k + 0.5) * 2 * Math.PI) / TURN)));

/** How far a part is seen through from its worst eye: the area (cm²), of how much it covers there, where (in the frame it was read in) and from where. */
export interface Hollow {
  style: CarStyleId;
  state: string;
  part: string;
  cm2: number;
  of: number;
  at: readonly number[];
  toEye: readonly number[];
}

/** The triangles drawn under `root`, in `frame`, as they are wound; one drawn from both sides is there both ways. `keep`: false for an object left out with all it carries. */
function drawnUnder(root: THREE.Object3D, frame: THREE.Matrix4, keep: (object: THREE.Object3D) => boolean = () => true): number[] {
  const out: number[] = [];
  const visit = (object: THREE.Object3D): void => {
    if (!object.visible || object.name === "deform-rig" || !keep(object)) return;
    for (const child of object.children) visit(child);
    // A torn seat draws its own mesh, a child.
    const geometry = object instanceof PartSeat && object.loose ? null : drawnGeometry(object);
    if (!geometry?.getAttribute("position")) return;
    const material = object instanceof THREE.Mesh ? (object.material as THREE.Material) : null;
    if (material?.colorWrite === false) return;
    const { start, count } = geometry.drawRange;
    const own = trianglesOf(geometry, frame.clone().multiply(object.matrixWorld)).slice(start * 3, count === Infinity ? undefined : (start + count) * 3);
    for (const v of own) out.push(v);
    if (material?.side !== THREE.DoubleSide) return;
    for (let t = 0; t < own.length; t += 9) out.push(...own.slice(t, t + 3), ...own.slice(t + 6, t + 9), ...own.slice(t + 3, t + 6));
  };
  visit(root);
  return out;
}

/** The insides `batch` draws of `car`'s open bumpers, in `frame`: of those whose own mesh stands under `root`. Every world matrix is current. */
function insidesUnder(root: THREE.Object3D, batch: CoverBatch, car: DeformableCar, frame: THREE.Matrix4): number[] {
  batch.sync([car]);
  const { mesh } = batch["insides"];
  if (!mesh.visible) return [];
  const { attributes, index, drawRange } = mesh.geometry;
  const own = Array.from({ length: CAR_INSIDES }, (_, k) => car.openInside(k)).flatMap((sheet) => {
    for (let up: THREE.Object3D | null = sheet; up; up = up.parent) if (up === root) return [insideShape(sheet!)];
    return [];
  });
  const spans = batch["insides"]["covers"].filter(({ source }) => own.includes(source)).map(({ vertexStart, vertices }) => [vertexStart, vertexStart + vertices] as const);
  const out: number[] = [];
  const p = new THREE.Vector3();
  for (let k = 0; k < drawRange.count; k++) {
    const v = index!.getX(k);
    if (!spans.some(([from, to]) => v >= from && v < to)) continue;
    p.fromBufferAttribute(attributes.position!, v).applyMatrix4(mesh.skeleton.bones[attributes.skinIndex!.getX(v)]!.matrixWorld).applyMatrix4(frame);
    out.push(p.x, p.y, p.z);
  }
  return out;
}

/** The worst of `eyes` on `part` among all that is `drawn`; null for a part nothing is drawn of. */
function worst(part: Triangles, drawn: Triangles, eyes: readonly THREE.Vector3[]): Pick<Hollow, "cm2" | "of" | "at" | "toEye"> | null {
  if (part.length === 0) return null;
  const seen = eyes.map((toEye) => ({ ...hollowIn(part, drawn, toEye), toEye }));
  const { cm2, of, at, toEye } = seen.reduce((most, one) => (one.cm2 > most.cm2 ? one : most));
  return { cm2, of, at: at?.toArray() ?? [], toEye: toEye.toArray() };
}

const isCard = (object: THREE.Object3D): boolean => object instanceof PartSeat && (object.kind === PART_KIND.liningL || object.kind === PART_KIND.liningR);

/** Every part of a `style` car torn off it after `from`, each alone, in its own frame; a door without its card too. */
export function tornBacks(style: CarStyleId, from: FitState): Hollow[] {
  const car = carInFitState(style, from);
  const batch = new CoverBatch(1);
  const out: Hollow[] = [];
  const state = from === "built" ? "torn whole" : `torn, ${from}`;
  for (const part of car["parts"]) {
    // Read as it comes off: of the torn panels a car shows only the last few.
    car["detachPart"](part, 0, new THREE.Vector3());
    const { object, name } = part;
    object.updateMatrixWorld(true);
    const frame = object.matrixWorld.clone().invert();
    const read = (label: string, keep?: (object: THREE.Object3D) => boolean): void => {
      const own = drawnUnder(object, frame, keep);
      const found = worst(own, [...own, ...insidesUnder(object, batch, car, frame)], sphere);
      if (found !== null) out.push({ style, state, part: label, ...found });
    };
    read(name);
    if (part.hinge === "door") read(`${name}, no card`, (o) => !isCard(o));
  }
  batch.dispose();
  car.dispose();
  return out;
}

/** Whether `part` is on `car` and drawn there: a quarter or an arch is only once its hinge opens. */
function onCar(car: DeformableCar, part: DetachPart): boolean {
  if (part.detached) return false;
  for (let up: THREE.Object3D | null = part.object; up; up = up.parent) if (up === car.group) return true;
  return false;
}

/** Every part still on a `style` car in `state`, seen over the road among all else the car draws, in the car's frame. */
export function onCarBacks(style: CarStyleId, state: (typeof ON_CAR)[number]): Hollow[] {
  const car = carInFitState(style, state === "stripped" ? "built" : state);
  if (state === "stripped") for (const part of car["parts"]) if (part.hinge === "door" || part.hinge === "cowl" || part.hinge === "tail") car["detachPart"](part, 0, new THREE.Vector3());
  car.flushDeferredSkin();
  car.updateSkin();
  car.group.updateMatrixWorld(true);
  const frame = car.group.matrixWorld.clone().invert();
  const batch = new CoverBatch(1);
  const drawn = [...drawnUnder(car.group, frame), ...insidesUnder(car.group, batch, car, frame)];
  const wheel = makeWheelGeometry(STYLE_WHEELS[style].design);
  for (const { matrixWorld } of car.wheels) for (const v of trianglesOf(wheel, frame.clone().multiply(matrixWorld))) drawn.push(v);
  const out: Hollow[] = [];
  for (const part of car["parts"]) {
    // A mirror is read with its door.
    if (part.mirror || !onCar(car, part)) continue;
    const found = worst(drawnUnder(part.object, frame), drawn, overRoad);
    if (found !== null) out.push({ style, state: `on, ${state}`, part: part.name, ...found });
  }
  wheel.dispose();
  batch.dispose();
  car.dispose();
  return out;
}

/** `style`'s wheel off its hub, near and far. */
export function wheelBacks(style: CarStyleId): Hollow[] {
  return ([["wheel", makeWheelGeometry(STYLE_WHEELS[style].design)], ["far wheel", makeWheelGeometryFar()]] as const).map(([part, geometry]) => {
    const own = trianglesOf(geometry);
    geometry.dispose();
    return { style, state: "torn whole", part, ...worst(own, own, sphere)! };
  });
}
