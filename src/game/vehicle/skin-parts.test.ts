import { describe, expect, it } from "vitest";
import * as THREE from "three";
import { runWall } from "../contact/crash-scenarios.test-util.ts";
import { hiddenIn, trianglesOf } from "./bumper-cover.test-util.ts";
import { DeformableCar } from "./car.ts";
import { CAR_STYLE_IDS, CAR_STYLES, type CarStyleId } from "./car-variants.ts";
import { drawnLamp, LAMP_LAYER } from "./part-variants.ts";
import { paint } from "./test-support.ts";

const HITS = {
  "corner light": { approach: "front", kph: 10, overlap: 0.4 },
  "front light": { approach: "front", kph: 10, overlap: 1 },
  "front hard": { approach: "front", kph: 20, overlap: 1 },
  "rear hard": { approach: "rear", kph: 22, overlap: 1 },
} as const;
type Hit = keyof typeof HITS;
const NOSE_HITS = ["corner light", "front hard"] as const;
/** A plate is on the tail: a hit on the nose shifts the bumper it hangs on, one on the tail dents what it stands on. */
const PLATE_HITS = [...NOSE_HITS, "front light", "rear hard"] as const;

/** The most (cm²) of the body's skin that may stand before a part beyond what did as built. */
const OVER_CM2 = 5;
/** A face turned further from the eye than this (cosine) is seen edge-on, where the skin beside a flush lamp rightly hides it. */
const FACING = 0.35;
/** Pixels in from the part's outline a place counts from: a slim lamp has no more to spare. */
const INSIDE = 1;
/** Degrees round a lamp's own way out that it is looked at from. */
const TURNS = [-25, 0, 25];

/** A part that sits on the body, and which of its triangles, by their first vertex, stand clear of the skin. */
interface Part {
  name: string;
  geometry: THREE.BufferGeometry;
  seat: THREE.Object3D;
  keep: (vertex: number) => boolean;
}

const cars = new Map<string, DeformableCar>();

/** `id`'s car after `hit` as it is drawn; null: as built. */
function carAfter(id: CarStyleId, hit: Hit | null): DeformableCar {
  const known = cars.get(`${id} ${hit}`);
  if (known) return known;
  const car = new DeformableCar(paint(), new THREE.Scene(), null, id);
  if (hit !== null) runWall(HITS[hit].kph, HITS[hit].overlap, HITS[hit].approach, { car });
  car.flushDeferredSkin();
  car.updateSkin();
  car.group.updateMatrixWorld(true);
  cars.set(`${id} ${hit}`, car);
  return car;
}

function fitting(car: DeformableCar, end: 0 | 1): Part {
  const seat = car["fittingOf"](end);
  return { name: end === 0 ? "grille" : "plate", geometry: seat.drawn, seat, keep: () => true };
}

function lampsOf(car: DeformableCar): Part[] {
  return car.lamps.map(({ seat, kind, side }) => {
    const { geometry } = drawnLamp(car.style, kind, side);
    const layers = geometry.userData.lampLayers as ArrayLike<number>;
    return { name: `${kind} ${side > 0 ? "r" : "l"}`, geometry, seat, keep: (v) => layers[v] !== LAMP_LAYER.foot };
  });
}

/** `part`'s triangles in the car's frame. */
function placed(car: DeformableCar, { geometry, seat, keep }: Part): number[] {
  seat.updateWorldMatrix(true, false);
  return trianglesOf(geometry, car.group.matrixWorld.clone().invert().multiply(seat.matrixWorld), keep);
}

/** The normals of `triangles`, as long as twice their area. */
function normalsOf(triangles: readonly number[]): THREE.Vector3[] {
  const [a, b, c] = [new THREE.Vector3(), new THREE.Vector3(), new THREE.Vector3()];
  return Array.from({ length: triangles.length / 9 }, (_, t) => {
    a.fromArray(triangles, t * 9);
    b.fromArray(triangles, t * 9 + 3).sub(a);
    c.fromArray(triangles, t * 9 + 6).sub(a);
    return b.clone().cross(c);
  });
}

/** The level ways out of a lamp as built: its faces' mean, and `TURNS` to either side. */
function eyesOn(lamp: readonly number[]): THREE.Vector3[] {
  const out = normalsOf(lamp).reduce((sum, n) => sum.add(n), new THREE.Vector3()).setY(0).normalize();
  return TURNS.map((turn) => out.clone().applyAxisAngle(new THREE.Vector3(0, 1, 0), THREE.MathUtils.degToRad(turn)));
}

/** How much (cm²) of the body's skin stands before `part` on `car` from `toEye`. */
function skinBefore(car: DeformableCar, part: Part, toEye: THREE.Vector3): number {
  const triangles = placed(car, part);
  const seen = normalsOf(triangles).map((n) => n.dot(toEye) >= FACING * n.length() && n.length() > 0);
  const facing = triangles.filter((_, k) => seen[Math.floor(k / 9)]);
  if (facing.length === 0) return 0;
  const body = trianglesOf(car.body.geometry, car.group.matrixWorld.clone().invert().multiply(car.body.matrixWorld));
  return hiddenIn(facing, body, toEye, { overTop: true, inside: INSIDE }).cm2;
}

/** The most (cm²) more skin before `part` than before `built`, from any of `eyes`. */
function moreThanBuilt(car: DeformableCar, part: Part, built: Part, eyes: readonly THREE.Vector3[]): number {
  const clean = carAfter(car.style.id, null);
  return Math.max(...eyes.map((toEye) => skinBefore(car, part, toEye) - skinBefore(clean, built, toEye)));
}

function holdsFitting(id: CarStyleId, end: 0 | 1, hits: readonly Hit[]): void {
  const built = fitting(carAfter(id, null), end);
  for (const hit of hits) {
    const car = carAfter(id, hit);
    expect(car["bumperParts"][end].detached, `the control: ${hit} left the ${id}'s ${built.name} on`).toBe(false);
    const more = moreThanBuilt(car, fitting(car, end), built, [new THREE.Vector3(0, 0, end === 0 ? 1 : -1)]);
    expect(more, `${id} ${built.name}, ${hit}: cm² of skin before it`).toBeLessThanOrEqual(OVER_CM2);
  }
}

describe("given a dented car of each style and the parts that sit on its body's skin", () => {
  for (const id of CAR_STYLE_IDS) {
    it(`when the ${id}'s nose takes a light corner hit and a hard one, then no more than ${OVER_CM2} cm² more skin stands before its grille than as built`, () => {
      holdsFitting(id, 0, NOSE_HITS);
    });

    it(`when the ${id}'s nose takes a light corner hit and a hard one, then no more than ${OVER_CM2} cm² more skin stands before any of its head and tail lamps than as built`, () => {
      const clean = carAfter(id, null);
      const built = lampsOf(clean);
      for (const hit of NOSE_HITS) {
        const car = carAfter(id, hit);
        for (const [k, lamp] of lampsOf(car).entries()) {
          expect(moreThanBuilt(car, lamp, built[k]!, eyesOn(placed(clean, built[k]!))), `${id} lamps, ${hit}: cm² of skin before the ${lamp.name}`).toBeLessThanOrEqual(OVER_CM2);
        }
      }
    });

    if (CAR_STYLES[id].bumpers.rear.plateless) continue;
    it(`when the ${id}'s nose takes light and hard hits and its tail a hard one, then no more than ${OVER_CM2} cm² more skin stands before its number plate than as built`, () => {
      holdsFitting(id, 1, PLATE_HITS);
    });
  }
});
