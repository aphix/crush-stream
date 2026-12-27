import { hypot2 } from "../kernel/physics-core.js";
import { beforeAll, describe, expect, it } from "vitest";
import * as THREE from "three";
import { type CrashWorld, FREEWHEEL, launch, makeWorld, runWall, tickWorld } from "../contact/crash-scenarios.test-util.ts";
import { FINE_HZ, FRAME_HZ } from "../kernel/constants.ts";
import type { DeformableCar } from "./car.ts";
import type { DriveInput } from "./car-drive.ts";
import { LID } from "./constants.ts";
import { buildCar } from "./drawn-body.test-util.ts";
import { PART_KIND, type PartSeat } from "./part-geometry.ts";
import { spreadSagLift, TyreSkin } from "./car-tyre-skin.ts";
import { computeNormalsFast } from "../deform/fast-normals.ts";
import { DEFAULT_CONTOUR_STRENGTH } from "./normal-smooth.ts";
import { firstMismatch } from "../kernel/compare-arrays.test-util.ts";
import { skinKernel } from "../deform/skin-kernel.ts";
import { TyreSagArena } from "../deform/tyre-sag-kernel.ts";
import { assertSameNumbers } from "./test-support.ts";
import { tyreClearance } from "./tyre-clearance.test-util.ts";
import { CLASSES, carClass } from "./vehicle-classes.ts";
import { must } from "../kernel/must.test-util.ts";
import { tyresTop, worstHoldOverRest } from "./skin-stretch.test-util.ts";
import { FLANK_HIT, hiddenTwins, NOSE_HIT, TAIL_HIT, type Twin } from "./hidden-twins.test-util.ts";
import { ROW_KEEP } from "./tyre-carried.ts";
import type { DetachPart } from "./car-core.ts";
import { makeShell } from "./car-panels.ts";
import { allocatedBytes } from "../kernel/alloc-sample.test-util.ts";
import { holdDrift } from "../engine/skin-hold.ts";

/** A car's tear hook, protected on the car: the hit that would tear the part is beside the point. */
type Tearable = { detachPart(p: unknown, impulse: number): void; parts: readonly { name: string }[] };

/** How far (m) the deferred-hold row raises the wheels under the held body: far past the hold's wheel slack. */
const RISE_M = 0.02;

/**
 * A crushed skin's triangles stretched across a front tyre: one corner held over the tyre, every other point of the skin far away and low. The held corner stands on the tyre at
 * its own place, so the plane of each triangle it belongs to dips under the arc between it and the low points: before the hold read triangles, a pickup's tyre stood 42 mm
 * through its drawn skin (the owner's fleet crash, once the cage refit at other steps).
 */
const FRONT_RIGHT_WHEEL = 1;
const CLEARANCE_M = 0.005;
/** The wheel is read at this many turns round the axle: the drawn tyre's points sit at fixed angles, and each takes the tyre's top in turn. */
const SPIN_STEPS = 64;
/** The point held over the tyre, crushed down beside the tyre's front (m, in the car's frame, before the hold), and where the rest of the skin stands (the middle of the car's nose). */
const HELD_POINT = [0.633, 0.4, 1.497] as const;
const FAR_POINT = [0.1, 0.37, 0.9] as const;
/** The far points stand apart (m) in turn: along z so that their fan of triangles from the held point covers the tyre's top, and along x so that none is degenerate. */
const FAR_SPREAD_Z = 0.1;
const FAR_SPREAD_X = 0.013;
const FAR_SPREAD_COUNT = 7;

describe("given a pickup's skin of which one point rests over its front tyre and the rest is far and low", () => {
  it("when the skin is held off the tyres, then every drawn triangle over the tyre keeps 5 mm over its top", () => {
    const car = buildCar("pickup", "truck");
    const mesh = car["body"] as THREE.Mesh;
    const skin = new TyreSkin(car.frame, mesh, car.deform.restSkin, true);
    const lift = CLASSES[carClass(car)].lift;
    car.group.updateMatrixWorld(true);
    skin.hold(car.group, car.wheels, 0, lift, true);
    const over = skin["over"][FRONT_RIGHT_WHEEL]!;
    const held = Array.from(over).findIndex((rest) => !Number.isNaN(rest));
    expect(held, "fixture: a skin point resting over the tyre").toBeGreaterThanOrEqual(0);
    const toMesh = new THREE.Matrix4().multiplyMatrices(car.group.matrixWorld.clone().invert(), mesh.matrixWorld).invert();
    const positions = mesh.geometry.getAttribute("position");
    const place = new THREE.Vector3();
    for (let vertex = 0; vertex < positions.count; vertex++) {
      place.fromArray(vertex === held ? HELD_POINT : FAR_POINT);
      if (vertex !== held) place.set(place.x + FAR_SPREAD_X * (vertex % 5), place.y, place.z + FAR_SPREAD_Z * (vertex % FAR_SPREAD_COUNT));
      place.applyMatrix4(toMesh);
      positions.setXYZ(vertex, place.x, place.y, place.z);
    }
    skin.hold(car.group, car.wheels, 0, lift, true);
    const toCar = new THREE.Matrix4().multiplyMatrices(car.group.matrixWorld.clone().invert(), mesh.matrixWorld);
    const triangles: number[] = [];
    const index = mesh.geometry.index!;
    for (let corner = 0; corner < index.count; corner++) {
      place.fromBufferAttribute(positions, index.getX(corner)).applyMatrix4(toCar);
      triangles.push(place.x, place.y, place.z);
    }
    let clearance = Infinity;
    for (let step = 0; step < SPIN_STEPS; step++) {
      car.wheels[FRONT_RIGHT_WHEEL]!.rotation.x = (step * 2 * Math.PI) / SPIN_STEPS;
      clearance = Math.min(clearance, tyreClearance(car, FRONT_RIGHT_WHEEL, Float32Array.from(triangles)));
    }
    expect(clearance, `${(clearance * 1000).toFixed(1)} mm`).toBeGreaterThanOrEqual(CLEARANCE_M);
  });
});

describe("given a pickup's skin with one point crushed over its front tyre", () => {
  it("when it is held with a skin written or rewritten, then its written skin's serial moves; when only a wheel's move changes the lift, the drawn skin's version moves and the serial stands", () => {
    const car = buildCar("pickup", "truck");
    const mesh = car["body"] as THREE.Mesh;
    const skin = new TyreSkin(car.frame, mesh, car.deform.restSkin, true);
    const lift = CLASSES[carClass(car)].lift;
    car.group.updateMatrixWorld(true);
    expect(skin.unheldSerial(), "before any hold").toBe(-1);
    skin.hold(car.group, car.wheels, 0, lift, true);
    const written = skin.unheldSerial();
    expect(written, "a hold with the skin written").toBeGreaterThanOrEqual(0);
    const toMesh = new THREE.Matrix4().multiplyMatrices(car.group.matrixWorld.clone().invert(), mesh.matrixWorld).invert();
    const positions = mesh.geometry.getAttribute("position") as THREE.BufferAttribute;
    const held = Array.from(skin["over"][FRONT_RIGHT_WHEEL]!).findIndex((rest) => !Number.isNaN(rest));
    expect(held, "fixture: a skin point resting over the tyre").toBeGreaterThanOrEqual(0);
    const place = new THREE.Vector3();
    for (let vertex = 0; vertex < positions.count; vertex++) {
      place.fromArray(vertex === held ? HELD_POINT : FAR_POINT);
      if (vertex !== held) place.set(place.x + FAR_SPREAD_X * (vertex % 5), place.y, place.z + FAR_SPREAD_Z * (vertex % FAR_SPREAD_COUNT));
      place.applyMatrix4(toMesh);
      positions.setXYZ(vertex, place.x, place.y, place.z);
    }
    skin.hold(car.group, car.wheels, 0, lift, true);
    expect(skin.unheldSerial(), "a second skin write").toBeGreaterThan(written);
    const afterWrite = skin.unheldSerial();
    skin.rewritten();
    skin.hold(car.group, car.wheels, 0, lift, false);
    expect(skin.unheldSerial(), "a skin rewritten outside the writer").toBeGreaterThan(afterWrite);
    const settled = skin.unheldSerial();
    const version = positions.version;
    car.wheels[FRONT_RIGHT_WHEEL]!.position.y += 5 * GRID_STEP_M;
    car.group.updateMatrixWorld(true);
    skin.hold(car.group, car.wheels, 0, lift, false);
    expect(positions.version, "the wheel's move relifted the drawn skin").toBeGreaterThan(version);
    expect(skin.unheldSerial(), "the written skin stands").toBe(settled);
  });
});

/** The tyre's sag clearance (`SAG_CLEAR`): a corner the tyre does not carry rises to it over the tyre's surface at its own place and no further. */
const SAG_CLEAR_M = 0.01;
/** Where the deep corner is driven into the tyre's front: this share of the radius ahead of the hub, and this far (m) under it. */
const DEEP_AHEAD = 0.6;
const DEEP_UNDER_M = 0.1;
/** The lone carrier's place (the first row's): this share of the radius ahead of the hub and this far (m) over it, half way up the hold's fade over the hub. */
const CARRIER_AHEAD = 0.55;
const CARRIER_OVER_M = 0.02;
/** Where the points that rested under the tyre's top are driven: under the hub, this share of the radius ahead of it, inside the tread. */
const LOWER_HALF_AHEAD = 0.3;

type Placer = (hub: THREE.Vector3, r: number) => THREE.Vector3;

/** A pickup whose resting point `pick` chooses is placed by `corner` and every other point by `other`, then held off its tyres: how far under its target that point started, and how far over it it ended. */
function loneCorner(pick: (over: Float32Array, index: ArrayLike<number>) => number, corner: Placer, other: (vertex: number, rests: boolean, ...at: Parameters<Placer>) => THREE.Vector3): { under: number; over: number } {
  const car = buildCar("pickup", "truck");
  const mesh = car["body"] as THREE.Mesh;
  const skin = new TyreSkin(car.frame, mesh, car.deform.restSkin, true);
  const lift = CLASSES[carClass(car)].lift;
  car.group.updateMatrixWorld(true);
  skin.hold(car.group, car.wheels, 0, lift, true);
  const over = skin["over"][FRONT_RIGHT_WHEEL]!;
  const held = pick(over, mesh.geometry.index!.array);
  expect(held, "fixture: a skin point resting over the tyre").toBeGreaterThanOrEqual(0);
  const fromCar = new THREE.Matrix4().multiplyMatrices(car.group.matrixWorld.clone().invert(), car.wheels[FRONT_RIGHT_WHEEL]!.matrixWorld);
  const hub = new THREE.Vector3().setFromMatrixPosition(fromCar);
  const r = car.frame.rig.tyre.r;
  const toMesh = new THREE.Matrix4().multiplyMatrices(car.group.matrixWorld.clone().invert(), mesh.matrixWorld).invert();
  const positions = mesh.geometry.getAttribute("position");
  const start = corner(hub, r);
  for (let vertex = 0; vertex < positions.count; vertex++) {
    const place = vertex === held ? start.clone() : other(vertex, !Number.isNaN(over[vertex]!), hub, r);
    positions.setXYZ(vertex, ...place.applyMatrix4(toMesh).toArray());
  }
  skin.hold(car.group, car.wheels, 0, lift, true);
  const drawn = new THREE.Vector3().fromBufferAttribute(positions, held).applyMatrix4(toMesh.clone().invert());
  const target = hub.y + Math.sqrt(r * r - (drawn.z - hub.z) ** 2) + SAG_CLEAR_M;
  return { under: target - start.y, over: drawn.y - target };
}

const firstResting = (over: Float32Array): number => Array.from(over).findIndex((rest) => !Number.isNaN(rest));
const farAndLow = (vertex: number): THREE.Vector3 => new THREE.Vector3(FAR_POINT[0] + FAR_SPREAD_X * (vertex % 5), FAR_POINT[1], FAR_POINT[2] + FAR_SPREAD_Z * (vertex % FAR_SPREAD_COUNT));

describe("given a pickup's skin of which one point is driven deep into its front tyre's front, under the hub, and the rest is far and low", () => {
  it("when the skin is held off the tyres, then that corner rises no higher than the clearance over the tyre's surface at its own place", () => {
    const { under, over } = loneCorner(firstResting, (hub, r) => new THREE.Vector3(hub.x, hub.y - DEEP_UNDER_M, hub.z + DEEP_AHEAD * r), farAndLow);
    expect(under, "fixture: the corner starts deep under its target").toBeGreaterThan(10 * SAG_CLEAR_M);
    expect(over, `${(over * 1000).toFixed(1)} mm over its target`).toBeLessThanOrEqual(0.001);
  });
});

/** The first resting point with a triangle whose other two corners rested off the tyre: a panel the crush can tie to the tyre's lower half. */
function restingBesideUnheld(over: Float32Array, index: ArrayLike<number>): number {
  for (let t = 0; t < index.length; t += 3) {
    for (let k = 0; k < 3; k++) {
      const [v, a, b] = [index[t + k]!, index[t + ((k + 1) % 3)]!, index[t + ((k + 2) % 3)]!];
      if (!Number.isNaN(over[v]!) && Number.isNaN(over[a]!) && Number.isNaN(over[b]!)) return v;
    }
  }
  return -1;
}

describe("given a pickup's skin of which one point is crushed into its front tyre's front just over the hub, the points that rested off the tyre are driven into its lower half, and the rest is high beside it", () => {
  it("when the skin is held off the tyres, then that corner rises no higher than the clearance over the tyre's surface at its own place: a panel tied to the tyre's lower half is not pried over its top", () => {
    const { under, over } = loneCorner(
      restingBesideUnheld,
      (hub, r) => new THREE.Vector3(hub.x, hub.y + CARRIER_OVER_M, hub.z + CARRIER_AHEAD * r),
      (vertex, rests, hub, r) => (rests ? farAndLow(vertex).setY(hub.y + 1) : new THREE.Vector3(hub.x, hub.y - DEEP_UNDER_M, hub.z + LOWER_HALF_AHEAD * r + FAR_SPREAD_X * (vertex % 5))),
    );
    expect(under, "fixture: the corner starts deep under its target").toBeGreaterThan(10 * SAG_CLEAR_M);
    expect(over, `${(over * 1000).toFixed(1)} mm over its target`).toBeLessThanOrEqual(0.001);
  });
});

/** How far (m) ahead of the front hub, at rest, the carried point stands at least, and how far across from it at most: the fender ahead of the tyre. */
const CARRIED_AHEAD = 0.55;
const CARRIED_ACROSS = 0.15;
/** Where the crush leaves it (m, off the hub in the car's frame): inside the tyre, under its top. */
const CARRIED_INTO = [0, 0.3, 0.05] as const;

describe("given a pickup's fender point resting well ahead of its front tyre, which a crush carries back into the tyre", () => {
  it("when the skin is held off the tyres, then the point stands 5 mm out of the tyre, as one that rested over it does", () => {
    const car = buildCar("pickup", "truck");
    const mesh = car["body"] as THREE.Mesh;
    const skin = new TyreSkin(car.frame, mesh, car.deform.restSkin, true);
    const lift = CLASSES[carClass(car)].lift;
    car.group.updateMatrixWorld(true);
    skin.hold(car.group, car.wheels, 0, lift, true);
    const toCar = new THREE.Matrix4().multiplyMatrices(car.group.matrixWorld.clone().invert(), mesh.matrixWorld);
    const hub = car.wheels[FRONT_RIGHT_WHEEL]!.getWorldPosition(new THREE.Vector3()).applyMatrix4(car.group.matrixWorld.clone().invert());
    const positions = mesh.geometry.getAttribute("position");
    const at = new THREE.Vector3();
    const carried = Array.from({ length: positions.count }, (_, v) => v).find((v) => {
      at.fromBufferAttribute(positions, v).applyMatrix4(toCar);
      return Math.abs(at.x - hub.x) < CARRIED_ACROSS && at.z > hub.z + CARRIED_AHEAD && at.y > hub.y && Number.isNaN(skin["over"][FRONT_RIGHT_WHEEL]![v]!);
    });
    must(carried !== undefined, "fixture: a fender point ahead of the front-right hub that does not rest over its tyre");
    at.fromBufferAttribute(positions, carried);
    const into = new THREE.Vector3(hub.x + CARRIED_INTO[0], hub.y + CARRIED_INTO[1], hub.z + CARRIED_INTO[2]).applyMatrix4(toCar.clone().invert());
    const rest = at.clone();
    for (let v = 0; v < positions.count; v++) if (at.fromBufferAttribute(positions, v).distanceTo(rest) < 1e-6) positions.setXYZ(v, into.x, into.y, into.z);
    skin.hold(car.group, car.wheels, 0, lift, true);
    at.fromBufferAttribute(positions, carried).applyMatrix4(toCar);
    const out = hypot2(at.y - hub.y, at.z - hub.z) - car.frame.rig.tyre.r;
    expect(out, `the carried point stands ${(out * 1000).toFixed(1)} mm out of the tyre`).toBeGreaterThanOrEqual(CLEARANCE_M);
  });
});

/** Where the carried point goes next: a centimetre over the hub and this far (m) past the tyre's front, where the hold admits no carried point. */
const PAST_FRONT = 0.01;
/** Farther ahead of the hub (m) than the vertices listed for its tyre stand, how far (m) the wheel drops from under the point (past them too), and the frames it takes to come back up. */
const WELL_PAST_M = 1.2;
const DROPPED_M = 0.9;
const RISING_FRAMES = 30;
/** A wheel or part move (m) under the half millimetre the hold reads it to (`WHEEL_SLACK`), and a wreck's hub seat travel (m) either side of a centimetre gridline. */
const WHEEL_NUDGE = 0.0004;
/** The step (m) the hold reads a wheel's pose to (`WHEEL_STEP`): a wheel moved by it reads one grid value over. */
const GRID_STEP_M = 0.001;
const SEATS_BEFORE = 0.004;
const SEATS_AFTER = 0.006;

/** The pickup, its body skin held once with the fender point carried into the tyre, and `write`, which puts the point at an offset (m) off the hub in the car's frame. */
type CarriedIn = { car: DeformableCar; mesh: THREE.Mesh; lift: number; skin: TyreSkin; write: (off: readonly number[]) => void };

/** The fender point of `skin` a crush carries into the front-right tyre, found over `car` and written as the crush would. */
function carriedIn(): CarriedIn {
  const car = buildCar("pickup", "truck");
  const mesh = car["body"] as THREE.Mesh;
  const lift = CLASSES[carClass(car)].lift;
  car.group.updateMatrixWorld(true);
  const toCar = new THREE.Matrix4().multiplyMatrices(car.group.matrixWorld.clone().invert(), mesh.matrixWorld);
  const hub = car.wheels[FRONT_RIGHT_WHEEL]!.getWorldPosition(new THREE.Vector3()).applyMatrix4(car.group.matrixWorld.clone().invert());
  const positions = mesh.geometry.getAttribute("position");
  const at = new THREE.Vector3();
  const skin = new TyreSkin(car.frame, mesh, car.deform.restSkin, true);
  skin.hold(car.group, car.wheels, 0, lift, true);
  const carried = Array.from({ length: positions.count }, (_, v) => v).find((v) => {
    at.fromBufferAttribute(positions, v).applyMatrix4(toCar);
    return Math.abs(at.x - hub.x) < CARRIED_ACROSS && at.z > hub.z + CARRIED_AHEAD && at.y > hub.y && Number.isNaN(skin["over"][FRONT_RIGHT_WHEEL]![v]!);
  });
  must(carried !== undefined, "fixture: a fender point ahead of the front-right hub that does not rest over its tyre");
  const rest = at.fromBufferAttribute(positions, carried).clone();
  const twins = Array.from({ length: positions.count }, (_, v) => v).filter((v) => at.fromBufferAttribute(positions, v).distanceTo(rest) < 1e-6);
  const write = (off: readonly number[]) => {
    at.set(hub.x + off[0]!, hub.y + off[1]!, hub.z + off[2]!).applyMatrix4(toCar.clone().invert());
    for (const v of twins) positions.setXYZ(v, at.x, at.y, at.z);
  };
  write(CARRIED_INTO);
  skin.hold(car.group, car.wheels, 0, lift, true);
  return { car, mesh, lift, skin, write };
}

type Held = { after: Float32Array[]; once: Float32Array[] };

/** The body skin and the front-right tyre's held set (`over`) as `hold` leaves them from `written`, and as a skin held once, afresh, from the same written skin, wheels and seats leaves them. */
function heldBothWays(fixture: CarriedIn, written: Float32Array, skinWritten: boolean, seats: ArrayLike<number> | null): Held {
  const { car, mesh, lift, skin } = fixture;
  const positions = mesh.geometry.getAttribute("position");
  if (skinWritten) positions.array.set(written);
  skin.hold(car.group, car.wheels, 0, lift, skinWritten, [], false, seats);
  const after = [Float32Array.from(positions.array), skin["over"][FRONT_RIGHT_WHEEL]!.slice()];
  positions.array.set(written);
  const once = new TyreSkin(car.frame, mesh, car.deform.restSkin, true);
  once.hold(car.group, car.wheels, 0, lift, true, [], false, seats);
  return { after, once: [Float32Array.from(positions.array), once["over"][FRONT_RIGHT_WHEEL]!] };
}

/** Both ways drawn alike, and holding alike (NaN: not held). */
function assertHeldAlike(both: Held, label: string): void {
  assertSameNumbers(both.after[0]!, both.once[0]!, `${label}: drawn`);
  assertSameNumbers(both.after[1]!.map((c) => (Number.isNaN(c) ? -1 : c)), both.once[1]!.map((c) => (Number.isNaN(c) ? -1 : c)), `${label}: held set`);
}

describe("given a pickup whose fender point a crush carries into its front tyre, its skin held over its tyres", () => {
  it("when it is held again after the carried point moved on past the tyre, then it is drawn, and holds the same set, as a skin held once from the same skin", () => {
    const moved = carriedIn();
    const positions = moved.mesh.geometry.getAttribute("position");
    positions.array.set(moved.skin["written"]);
    moved.write([0, PAST_FRONT, moved.car.frame.rig.tyre.r * moved.car.wheels[0]!.scale.x + PAST_FRONT]);
    assertHeldAlike(heldBothWays(moved, Float32Array.from(positions.array), true, null), "the point carried in, then past the tyre");
  });

  it(`when the point is crushed well past the tyre, then onto it, then written with the wheel dropped ${DROPPED_M * 100} cm from under it, which comes back up steering, and the skin is reset, then at every frame it is drawn, and holds the same set, as a skin held once from the same skin and wheels`, () => {
    const driven = carriedIn();
    const { car, mesh, skin, write } = driven;
    const positions = mesh.geometry.getAttribute("position");
    const wheel = car.wheels[FRONT_RIGHT_WHEEL]!;
    const y = wheel.position.y;
    const crushedTo = (off: readonly number[]): Float32Array => {
      positions.array.set(skin["written"]);
      write(off);
      return Float32Array.from(positions.array);
    };
    const carriedNow = (): number => skin["carried"].n[FRONT_RIGHT_WHEEL]!;
    assertHeldAlike(heldBothWays(driven, crushedTo([0, PAST_FRONT, WELL_PAST_M]), true, null), "the point well past the tyre");
    expect(carriedNow(), "control: past the tyre it is not carried").toBe(0);
    const onto = crushedTo(CARRIED_INTO);
    assertHeldAlike(heldBothWays(driven, onto, true, null), "the point on the tyre");
    expect(carriedNow(), "control: on the tyre it is").toBeGreaterThan(0);
    for (let f = 0; f <= RISING_FRAMES; f++) {
      wheel.position.y = y - DROPPED_M * (1 - f / RISING_FRAMES);
      wheel.rotation.y = STEER_RAD * Math.sin(0.3 * f);
      assertHeldAlike(heldBothWays(driven, onto, f === 0, null), `frame ${f} of the wheel's way up`);
      if (f === 0) expect(carriedNow(), "control: the dropped wheel carries nothing").toBe(0);
    }
    expect(carriedNow(), "control: back up, the wheel carries it again").toBeGreaterThan(0);
    assertHeldAlike(heldBothWays(driven, car.deform.restSkin, true, null), "the skin reset");
  });

  it("when it is held again after the front-right wheel moved under what the hold reads it to, then it is drawn as a skin held once with the wheel where it stands", () => {
    const nudged = carriedIn();
    const written = Float32Array.from(nudged.skin["written"]);
    nudged.car.wheels[FRONT_RIGHT_WHEEL]!.position.y += WHEEL_NUDGE;
    assertHeldAlike(heldBothWays(nudged, written, false, null), "the front-right wheel nudged up");
  });

  it("when it is held again after the hub seat moved back across a centimetre gridline, then it is drawn as a skin held once with the hub at that seat", () => {
    const seated = carriedIn();
    const seatsAt = (s: number) => Float64Array.from({ length: 8 }, (_, k) => (k === FRONT_RIGHT_WHEEL * 2 + 1 ? s : 0));
    seated.skin.hold(seated.car.group, seated.car.wheels, 0, seated.lift, false, [], false, seatsAt(SEATS_BEFORE));
    assertHeldAlike(heldBothWays(seated, Float32Array.from(seated.skin["written"]), false, seatsAt(SEATS_AFTER)), "the front-right hub seat moved back across a centimetre gridline");
  });

  it("when its skin is rewritten (a held reset) under a wheel that moved a grid step, then it is drawn as it was: held where the last lift read the wheel", () => {
    const { car, mesh, lift, skin } = carriedIn();
    const positions = mesh.geometry.getAttribute("position");
    const before = Float32Array.from(positions.array);
    skin.rewritten();
    car.wheels[FRONT_RIGHT_WHEEL]!.position.y += GRID_STEP_M;
    skin.hold(car.group, car.wheels, 0, lift, false);
    assertSameNumbers(Float32Array.from(positions.array), before, "the rewritten skin held under the nudged wheel");
  });

  it("when it is held again after only a hub seat moved, then the vertices the crush moved are not listed again, and when the skin is written they are", () => {
    const { car, lift, skin } = carriedIn();
    const carried = skin["carried"];
    const moved = carried.moved[FRONT_RIGHT_WHEEL]!;
    expect(carried.movedN[FRONT_RIGHT_WHEEL], "fixture: the crush moved some vertices").toBeGreaterThan(0);
    moved[0] = -1;
    const seats = Float64Array.from({ length: 8 }, (_, k) => (k === FRONT_RIGHT_WHEEL * 2 + 1 ? SEATS_AFTER + SEATS_AFTER : 0));
    skin.hold(car.group, car.wheels, 0, lift, false, [], false, seats);
    expect(moved[0], "a hold that only the seat changed: the list stands").toBe(-1);
    skin.hold(car.group, car.wheels, 0, lift, true, [], false, seats);
    expect(moved[0], "a hold of a written skin lists them again").not.toBe(-1);
  });
});

/** A column's written points stand over the tyre's top at this plan spot: on the hub's line across, this share of the radius ahead of it. */
const COLUMN_AHEAD = 0.1;
/** The lowest written point of the column stands this far (m) over the hub, and each next one its rest rise higher: all inside the tyre, under its top. */
const COLUMN_BASE_M = 0.05;
/** A step of the column rises at least this far (m) at rest, and is steeper than 1 : 1.5 along the skin, so the hold's own drop is the share of the rise it keeps (`ROW_KEEP`). */
const COLUMN_RISE_M = 0.04;
const COLUMN_STEEP = 1.5;
/** Of the written spacing between two column points, the least the drawn skin keeps: the hold's `ROW_KEEP` (0.1), less rounding. */
const COLUMN_KEEPS = 0.09;

/** Three welded points of a crushed fender that stand one over another at one spot inside the tyre, their written spacing their rest rise: their drawn heights (m, car frame, lowest first) after the hold, and their written ones. */
function columnHeld(): { drawn: number[]; written: number[] } {
  const car = buildCar("sedan", "sedan");
  const mesh = car["body"] as THREE.Mesh;
  const lift = CLASSES[carClass(car)].lift;
  car.group.updateMatrixWorld(true);
  const skin = new TyreSkin(car.frame, mesh, car.deform.restSkin, true);
  skin.hold(car.group, car.wheels, 0, lift, true);
  const toCar = new THREE.Matrix4().multiplyMatrices(car.group.matrixWorld.clone().invert(), mesh.matrixWorld);
  const hub = car.wheels[FRONT_RIGHT_WHEEL]!.getWorldPosition(new THREE.Vector3()).applyMatrix4(car.group.matrixWorld.clone().invert());
  const { weld, start, to } = skin["edges"] as { weld: Int32Array; start: Int32Array; to: Int32Array };
  const rep = (skin["neighbours"] as { rep: Int32Array }).rep;
  const over = skin["over"][FRONT_RIGHT_WHEEL]!;
  const rest = car.deform.restSkin;
  const restY = (p: number): number => rest[rep[p]! * 3 + 1]!;
  const steep = (p: number, q: number): boolean => {
    const rise = restY(q) - restY(p);
    return rise >= COLUMN_RISE_M && Math.hypot(rest[rep[q]! * 3]! - rest[rep[p]! * 3]!, rise, rest[rep[q]! * 3 + 2]! - rest[rep[p]! * 3 + 2]!) <= COLUMN_STEEP * rise;
  };
  let chain: number[] | null = null;
  for (let p = 0; p < start.length - 1 && chain === null; p++) {
    for (let e = start[p]!; e < start[p + 1]! && chain === null; e++) {
      const q = to[e]!;
      for (let f = start[q]!; f < start[q + 1]! && chain === null; f++) {
        const r = to[f]!;
        if (steep(p, q) && steep(q, r) && [p, q, r].every((x) => !Number.isNaN(over[rep[x]!]!))) chain = [p, q, r];
      }
    }
  }
  must(chain !== null, "fixture: three welded points over the front-right tyre, one steeply over the next");
  const written = chain.map((p) => COLUMN_BASE_M + restY(p) - restY(chain![0]!));
  const positions = mesh.geometry.getAttribute("position");
  const place = new THREE.Vector3();
  for (const [k, p] of chain.entries()) {
    place.set(hub.x, hub.y + written[k]!, hub.z + COLUMN_AHEAD * car.frame.rig.tyre.r).applyMatrix4(toCar.clone().invert());
    for (let v = 0; v < positions.count; v++) if (weld[v] === p) positions.setXYZ(v, place.x, place.y, place.z);
  }
  skin.hold(car.group, car.wheels, 0, lift, true);
  const drawn = chain.map((p) => place.fromBufferAttribute(positions, rep[p]!).applyMatrix4(toCar).y - hub.y);
  return { drawn, written };
}

describe("given a column of crushed fender points written one over another at one spot inside a sedan's front tyre", () => {
  it("when the skin is held off the tyres, then the column is drawn in its written order, each point at least a tenth of its written spacing over the one below", () => {
    const { drawn, written } = columnHeld();
    for (const k of [1, 2]) {
      const spacing = written[k]! - written[k - 1]!;
      const apart = drawn[k]! - drawn[k - 1]!;
      expect(apart, `point ${k} stands ${(apart * 1000).toFixed(1)} mm over point ${k - 1}, of ${(spacing * 1000).toFixed(0)} mm written`).toBeGreaterThanOrEqual(COLUMN_KEEPS * spacing);
    }
  });
});

/** A bay-wall point's written place is this far (m) under its rest, and the hold lifts it this far (m) over the tyres' top (`tyresTop`, which holds the gap). */
const BAY_WALL_UNDER_M = 0.2;
const BAY_WALL_OVER_TOP_M = 0.11;
/** The edge of the hood beside it rests at least this far (m) over the bay wall's rest, so that a lift of the wall to its neighbour's height less a tenth of the gap would pass. */
const HOOD_ABOVE_WALL_M = 0.25;

/** A sedan's body skin written at rest but for one point, an edge's lower end resting under the tyres' top, written `BAY_WALL_UNDER_M` under its rest, and drawn `BAY_WALL_OVER_TOP_M` over the top; what `worstHoldOverRest` reads of it. */
function liftedBayWall(): number {
  const car = buildCar("sedan", "sedan");
  const skin = new TyreSkin(car.frame, car.body, car.deform.restSkin, true);
  car["bodyTyres"] = skin;
  car.group.updateMatrixWorld(true);
  skin.hold(car.group, car.wheels, 0, CLASSES[carClass(car)].lift, true);
  const top = tyresTop(car);
  const rest = car.deform.restSkin;
  const { start, to, weld } = skin["edges"];
  const { rep } = skin["neighbours"];
  let wall = -1;
  for (let p = 0; p < start.length - 1 && wall < 0; p++) {
    for (let e = start[p]!; e < start[p + 1]! && wall < 0; e++) {
      const gap = rest[rep[to[e]!]! * 3 + 1]! - rest[rep[p]! * 3 + 1]!;
      if (gap >= HOOD_ABOVE_WALL_M && rest[rep[to[e]!]! * 3 + 1]! - ROW_KEEP * gap >= top + BAY_WALL_OVER_TOP_M + 0.01 && rest[rep[p]! * 3 + 1]! <= top - 0.05) wall = p;
    }
  }
  must(wall >= 0, "fixture: a point resting under the tyres' top with a neighbour resting over it by a quarter metre and more");
  const written = skin["written"];
  written.set(rest);
  const drawn = car.body.geometry.getAttribute("position");
  for (let v = 0; v < weld.length; v++) {
    drawn.setXYZ(v, rest[v * 3]!, rest[v * 3 + 1]!, rest[v * 3 + 2]!);
    if (weld[v] !== wall) continue;
    written[v * 3 + 1] = rest[v * 3 + 1]! - BAY_WALL_UNDER_M;
    drawn.setY(v, top + BAY_WALL_OVER_TOP_M);
  }
  return worstHoldOverRest(car).over;
}

describe("given a bay-wall point a crush wrote 20 cm under its rest beside a hood edge resting a quarter metre over it, which the hold lifts 11 cm over the tyres' top", () => {
  it("when the envelope of what the hold may lift is read, then it catches that lift: a neighbour above does not allow it", () => {
    expect(liftedBayWall(), "how far the lifted point stands past what the hold may").toBeGreaterThanOrEqual(BAY_WALL_OVER_TOP_M - 0.01);
  });
});

/** Owner: interior and engine shapes showed through a crushed hatch's bonnet. A corner hit folds the bonnet down onto the dash and the bay (drawn once the bonnet springs open). */
const HOOD_COVER_KPH = [55, 65, 70] as const;
/** The share of the car's width on the wall, from its left: the struck corner folds the bonnet down. */
const HOOD_COVER_OVERLAP = 0.4;
/** A body skin triangle that rests at least this high (m) is the roof over the cabin; under it are the floor and the sills a gone pane shows. */
const ROOF_REST_Y = 1.15;

/** The triangles (car frame, nine numbers each) of `mesh`, those whose rest corners (`rest`, null: all) all stand at least `minY`. */
function carTriangles(car: DeformableCar, mesh: THREE.Mesh, rest: Float32Array | null, minY: number): Float64Array {
  const toCar = new THREE.Matrix4().multiplyMatrices(car.group.matrixWorld.clone().invert(), mesh.matrixWorld);
  const positions = mesh.geometry.getAttribute("position");
  const index = mesh.geometry.index!;
  const out: number[] = [];
  const place = new THREE.Vector3();
  for (let t = 0; t < index.count; t += 3) {
    const corners = [index.getX(t), index.getX(t + 1), index.getX(t + 2)];
    if (rest && corners.some((v) => rest[v * 3 + 1]! < minY)) continue;
    for (const v of corners) {
      place.fromBufferAttribute(positions, v).applyMatrix4(toCar);
      out.push(place.x, place.y, place.z);
    }
  }
  return Float64Array.from(out);
}

/** The highest of `triangles` over plan point (x, z) among those facing up (the paint draws its front faces only), -Infinity where none is over it. */
function skinTopAt(triangles: Float64Array, x: number, z: number): number {
  let top = -Infinity;
  for (let i = 0; i < triangles.length; i += 9) {
    const [ax, ay, az, bx, by, bz, cx, cy, cz] = triangles.subarray(i, i + 9) as unknown as number[];
    if ((bz! - az!) * (cx! - ax!) - (bx! - ax!) * (cz! - az!) <= 0) continue;
    const den = (bz! - cz!) * (ax! - cx!) + (cx! - bx!) * (az! - cz!);
    const l1 = ((bz! - cz!) * (x - cx!) + (cx! - bx!) * (z - cz!)) / den;
    const l2 = ((cz! - az!) * (x - cx!) + (ax! - cx!) * (z - cz!)) / den;
    if (l1 < 0 || l2 < 0 || l1 + l2 > 1) continue;
    top = Math.max(top, l1 * ay! + l2 * by! + (1 - l1 - l2) * cy!);
  }
  return top;
}

describe(`given a hatchback driven into a wall with ${HOOD_COVER_OVERLAP * 100} % of its nose on it, at ${HOOD_COVER_KPH.join(", ")} km/h`, () => {
  for (const kph of HOOD_COVER_KPH) {
    it(`when it has come to rest after the ${kph} km/h hit, then no drawn vertex of its cabin shell or engine bay stands over the drawn bonnet or roof over it`, () => {
      const car = buildCar("hatchback", "hatch");
      runWall(kph, HOOD_COVER_OVERLAP, "front", { car });
      car.updateSkin();
      car.group.updateMatrixWorld(true);
      const hood = car["hood"] as THREE.Mesh;
      const covers = [carTriangles(car, car.body, car.deform.restSkin, ROOF_REST_Y)];
      if (!car["parts"].some((p) => p.detached && p.name === LID.hood)) covers.push(carTriangles(car, hood, null, -Infinity));
      const toCar = new THREE.Matrix4();
      const place = new THREE.Vector3();
      let worst = 0;
      let where = "";
      for (const seat of car.partSeats) {
        if (seat.kind !== PART_KIND.interior && seat.kind !== PART_KIND.engineBay) continue;
        if (seat.showIf && !seat.showIf()) continue;
        toCar.multiplyMatrices(car.group.matrixWorld.clone().invert(), seat.matrixWorld);
        const positions = seat.drawn.getAttribute("position");
        for (let v = 0; v < positions.count; v++) {
          place.fromBufferAttribute(positions, v).applyMatrix4(toCar);
          const top = Math.max(...covers.map((t) => skinTopAt(t, place.x, place.z)));
          if (top === -Infinity) continue;
          const over = place.y - top;
          if (over > worst) [worst, where] = [over, `${seat.kind === PART_KIND.interior ? "cabin shell" : "engine bay"} at (${place.x.toFixed(2)}, ${place.y.toFixed(2)}, ${place.z.toFixed(2)})`];
        }
      }
      expect(worst, `${kph} km/h: the ${where} stands ${(worst * 1000).toFixed(1)} mm over the drawn skin over it`).toBe(0);
    });
  }
});

/** The hold finds its lift again only when the skin is written, a part under it moves or a wheel moves past its slack; between, the drawn skin stands as the full hold drew it to within this (m). */
const DRAWN_SLACK_M = 0.002;
const FRAME = 1 / FRAME_HZ;
const FRAMES = 150;
/** A slalom: the steer swept through a full lock each second, so the front wheels turn under the skin every frame. */
const SLALOM_HZ = 1;
const MESHES = ["body", "hood"] as const;
/** What a pixel covers (m) on a car about 30 m off in a 1080-line view. */
const FAR_M_PER_PX = 0.026;

type Pair = { fast: CrashWorld; full: CrashWorld; fastCar: DeformableCar; fullCar: DeformableCar };

/** Every tyre hold `car` has made from now on finds its lift and redraws whole, every frame, as before the hold kept its lift. */
function forceFullHold(car: DeformableCar): void {
  for (const skin of [car["bodyTyres"], car["hoodTyres"]]) {
    if (!skin || Object.getOwnPropertyDescriptor(skin, "held")?.get) continue;
    const noteWheel = skin["noteWheel"].bind(skin);
    const notePartPoses = skin["notePartPoses"].bind(skin);
    Object.assign(skin, { noteWheel: (w: number, e: ArrayLike<number> | null) => noteWheel(w, e) || true, notePartPoses: (group: THREE.Object3D, under: readonly PartSeat[]) => notePartPoses(group, under) || true });
    for (const flag of ["held", "crushed"]) Object.defineProperty(skin, flag, { get: () => true, set: () => undefined });
  }
}

/** Per mesh, the frames the fast hold left the skin alone where the full one redrew it, and the furthest (m) a drawn point of the two stood apart; `drives` slalom once the car is crashed. */
function compare(p: Pair, drives: readonly DriveInput[] = []): { skipped: Record<(typeof MESHES)[number], number>; apart: number } {
  const skipped = { body: 0, hood: 0 };
  let apart = 0;
  const version = (car: DeformableCar, mesh: (typeof MESHES)[number]): number => {
    const attr = car[mesh].geometry.getAttribute("position");
    must(attr instanceof THREE.BufferAttribute, "the position attribute is not a BufferAttribute");
    return attr.version;
  };
  for (let f = 0; f < FRAMES; f++) {
    for (const d of drives) {
      d.throttle = p.fastCar.crashed ? 0.5 : 0;
      d.steer = p.fastCar.crashed ? Math.sin((2 * Math.PI * SLALOM_HZ * f) / FRAME_HZ) : 0;
    }
    const before = MESHES.map((m) => [version(p.fastCar, m), version(p.fullCar, m)]);
    tickWorld(p.fast, FRAME);
    tickWorld(p.full, FRAME);
    forceFullHold(p.fullCar);
    for (const [k, mesh] of MESHES.entries()) {
      if (version(p.fastCar, mesh) === before[k]![0] && version(p.fullCar, mesh) !== before[k]![1]) skipped[mesh]++;
      const a = p.fastCar[mesh].geometry.getAttribute("position").array;
      const b = p.fullCar[mesh].geometry.getAttribute("position").array;
      for (let i = 0; i < a.length; i++) apart = Math.max(apart, Math.abs(a[i]! - b[i]!));
    }
  }
  expect(p.fastCar["bodyTyres"] && p.fastCar["hoodTyres"], "the car held its skin over its tyres").toBeTruthy();
  return { skipped, apart };
}

describe("given a wreck whose skin is held over its tyres and the parts under its bonnet", () => {
  it(`when a sedan is hit in its flank at 25 km/h and drives on in a slalom, then its drawn body and bonnet stand within ${DRAWN_SLACK_M * 1000} mm of the full hold's every frame, and the hold leaves its clear bonnet alone`, () => {
    const drives: DriveInput[] = [];
    const pair = (): { w: CrashWorld; car: DeformableCar } => {
      const car = buildCar("sedan", "sedan");
      const hitter = buildCar("sedan", "sedan");
      const w = makeWorld([car, hitter], false, false);
      const drive: DriveInput = { throttle: 0.5, steer: 0, brake: 0, ebrake: false, boost: false };
      drives.push(drive);
      w.pedals.set(car, drive);
      w.pedals.set(hitter, FREEWHEEL);
      launch(car, 0, 0, 0, 0, 0);
      launch(hitter, -5, 0, Math.PI / 2, 25 / 3.6, 0);
      return { w, car };
    };
    const [fast, full] = [pair(), pair()];
    const seen = compare({ fast: fast.w, full: full.w, fastCar: fast.car, fullCar: full.car }, drives);
    expect(fast.car.crashed, "the sedan was crashed").toBeTruthy();
    expect(seen.apart, `drawn ${(seen.apart * 1000).toFixed(2)} mm off the full hold`).toBeLessThanOrEqual(DRAWN_SLACK_M);
    expect(seen.skipped.hood, `the bonnet's hold skipped ${seen.skipped.hood} of ${FRAMES} frames`).toBeGreaterThan(FRAMES / 2);
  });

  it(`when the same sedan is drawn at ${FAR_M_PER_PX * 1000} mm a pixel, then its body and bonnet stand within half a pixel of the full hold's every frame, and its body's hold is found again in at most four fifths of the frames it is close up, though its front wheels sweep lock to lock each second`, () => {
    const drives: DriveInput[] = [];
    const pair = (): { w: CrashWorld; car: DeformableCar } => {
      const car = buildCar("sedan", "sedan");
      const hitter = buildCar("sedan", "sedan");
      const w = makeWorld([car, hitter], false, false);
      const drive: DriveInput = { throttle: 0.5, steer: 0, brake: 0, ebrake: false, boost: false };
      drives.push(drive);
      w.pedals.set(car, drive);
      w.pedals.set(hitter, FREEWHEEL);
      launch(car, 0, 0, 0, 0, 0);
      launch(hitter, -5, 0, Math.PI / 2, 25 / 3.6, 0);
      return { w, car };
    };
    const laidAt = (metresPerPixel: number): { apart: number; laid: number } => {
      drives.length = 0;
      const [fast, full] = [pair(), pair()];
      fast.car.setHoldDeferred(false, false, holdDrift(metresPerPixel));
      const seen = compare({ fast: fast.w, full: full.w, fastCar: fast.car, fullCar: full.car }, drives);
      return { apart: seen.apart, laid: FRAMES - seen.skipped.body };
    };
    const [near, far] = [laidAt(0), laidAt(FAR_M_PER_PX)];
    expect(far.apart * 1000, "the furthest a far car's drawn point stands off the full hold's (mm)").toBeLessThanOrEqual((FAR_M_PER_PX * 1000) / 2);
    expect(far.laid, `frames the far body's hold was found again, against ${near.laid} close up`).toBeLessThanOrEqual(near.laid * 0.8);
  });

  it(`when a pickup meets another head-on at 50 km/h, then its drawn body and bonnet stand within ${DRAWN_SLACK_M * 1000} mm of the full hold's every frame through the crush and after`, () => {
    const crushable = (): DeformableCar => {
      const car = buildCar("pickup", "truck");
      car.deform.squash = 0.32;
      car.deform.buckle = 0.45;
      return car;
    };
    const [fastCar, fastOther, fullCar, fullOther] = [crushable(), crushable(), crushable(), crushable()];
    const fast = makeWorld([fastCar, fastOther], false, false);
    const full = makeWorld([fullCar, fullOther], false, false);
    for (const w of [fast, full]) for (const car of w.cars) w.pedals.set(car, FREEWHEEL);
    launch(fastCar, -5, 0, Math.PI / 2, 50 / 3.6, 0);
    launch(fastOther, 5, 0, -Math.PI / 2, -50 / 3.6, 0);
    launch(fullCar, -5, 0, Math.PI / 2, 50 / 3.6, 0);
    launch(fullOther, 5, 0, -Math.PI / 2, -50 / 3.6, 0);
    const seen = compare({ fast, full, fastCar, fullCar });
    expect(seen.apart, `drawn ${(seen.apart * 1000).toFixed(2)} mm off the full hold`).toBeLessThanOrEqual(DRAWN_SLACK_M);
  });
});

/** The wall hit the kernel row crushes a hatchback with: hard enough to fold the bonnet, on the nose's corner so a front tyre sits under the crush. */
const KERNEL_ROW_KPH = 65;
/** How much higher (m) the re-hold row lifts the class body: the points resting over the tyres are found again, and nothing else moves. */
const RELIFT_M = 0.02;
/** Half what that lift moves the held skin (m; measured 60.8 mm): a second hold that kept the first one's skin stands at least this far off. */
const RELIFT_MOVES_M = 0.03;

type HoldOutcome = { lift: Float32Array; positions: Float32Array; normals: Float32Array; held: boolean };
type KernelCalls = { sagPasses: number; raised: number };
type CrushedMesh = { mesh: THREE.Mesh; rest: Float32Array; pushSide: boolean; written: Float32Array; under: readonly PartSeat[] };
type CrushedHatchback = { car: DeformableCar; meshes: CrushedMesh[] };

/** `run` with the kernel's sag passes counted, and every sag pass read over tyres `tyreScale` times the car's (1: as they are). */
function countKernelCalls<T>(tyreScale: number, run: () => T): { calls: KernelCalls; result: T } {
  const calls: KernelCalls = { sagPasses: 0, raised: 0 };
  const realSag = TyreSagArena.prototype.sagPass;
  TyreSagArena.prototype.sagPass = function (this: TyreSagArena, skin, pos, wheel, again, tyre) {
    const raised = realSag.call(this, skin, pos, wheel, again, { r: tyre.r * tyreScale, halfW: tyre.halfW });
    calls.sagPasses++;
    if (raised) calls.raised++;
    return raised;
  };
  try {
    return { calls, result: run() };
  } finally {
    TyreSagArena.prototype.sagPass = realSag;
  }
}

/** A fresh `TyreSkin` over `crushed` holds its written skin over `car`'s tyres at the class lift `lift`, the sag pass in the kernel or, with `inKernel` false, in JS. */
function holdWritten(car: DeformableCar, crushed: CrushedMesh, inKernel: boolean, lift = CLASSES[carClass(car)].lift): HoldOutcome {
  const skin = new TyreSkin(car.frame, crushed.mesh, crushed.rest, crushed.pushSide);
  if (!inKernel) Object.defineProperty(skin, "kernel", { get: () => null });
  const positions = crushed.mesh.geometry.getAttribute("position");
  positions.array.set(crushed.written);
  skin.hold(car.group, car.wheels, 0, lift, true, crushed.under);
  return { lift: skin["lift"].slice(), positions: Float32Array.from(positions.array), normals: Float32Array.from(crushed.mesh.geometry.getAttribute("normal").array), held: skin["held"] };
}

/** The farthest (m) a drawn coordinate of `a` stands from `b`'s. */
function farthestApart(a: Float32Array, b: Float32Array): number {
  let far = 0;
  for (let i = 0; i < a.length; i++) far = Math.max(far, Math.abs(a[i]! - b[i]!));
  return far;
}

/** The frames a remembered hold is played for: a hold each, the skin dented again at one and reset at another (both of the frames in which every wheel moves). */
const PLAYED_FRAMES = 120;
const DENTED_AGAIN_AT = 44;
const RESET_AT = 94;
/** In four frames of this many one wheel moves alone, in the fifth all four do and the front ones turn; every other fifth throws the right ones up. */
const WHEEL_TURNS = 5;
/** How far (m) a wheel bobs and a right one is thrown (past the room its list of near vertices has), how far (rad) the front ones turn, and how far (m) the second dent drives the nose down and back. */
const BOB_M = 0.012;
const THROW_M = 0.08;
const STEER_RAD = 0.4;
const DENT_M = 0.04;
const REAR_LEFT_WHEEL = 2;

/** The wheels of `car` as frame `f` of a drive has them, from the heights `y` they stood at. */
function driveWheels(car: DeformableCar, y: readonly number[], f: number): void {
  const turn = f % WHEEL_TURNS;
  for (const [w, wheel] of car.wheels.entries()) {
    if (turn !== w && turn !== WHEEL_TURNS - 1) continue;
    const thrown = w % 2 === 1 && f % (2 * WHEEL_TURNS) === 2 * WHEEL_TURNS - 1;
    wheel.position.y = y[w]! + BOB_M * Math.sin(1.3 * f + w) + (thrown ? THROW_M : 0);
    if (turn !== w && w < REAR_LEFT_WHEEL) wheel.rotation.y = STEER_RAD * Math.sin(0.3 * f);
  }
}

/** `skin` with its nose (ahead of `z` 1 m) driven `DENT_M` down and back. */
function dentedAgain(skin: Float32Array): Float32Array {
  return skin.map((at, i) => (skin[i - (i % 3) + 2]! > 1 && i % 3 !== 0 ? at - DENT_M : at));
}

/** A second mesh in `mesh`'s place, its positions and normals its own. */
function meshBeside(mesh: THREE.Mesh): THREE.Mesh {
  const geometry = mesh.geometry.clone().setIndex(mesh.geometry.index);
  return Object.create(mesh, { geometry: { value: geometry } });
}

/** `positions` written into `mesh` with the normals its triangles have. */
function writeSkin(mesh: THREE.Mesh, positions: Float32Array): void {
  mesh.geometry.getAttribute("position").array.set(positions);
  computeNormalsFast(mesh.geometry);
}

/** A hatchback crushed by the wall hit and settled, with its body's and bonnet's skins as the writer left them. */
function crushedHatchback(): CrushedHatchback {
  const car = buildCar("hatchback", "hatch");
  runWall(KERNEL_ROW_KPH, HOOD_COVER_OVERLAP, "front", { car });
  // The wall springs the hood and its struts lift it off the tyres: shut back onto its crash pose, it is the crushed bonnet the hold works on.
  car["setSwingOpen"](car["hoodPart"], 0);
  car.updateSkin();
  car.group.updateMatrixWorld(true);
  const underHood = car.partSeats.filter((seat) => seat.kind === PART_KIND.interior || seat.kind === PART_KIND.engineBay);
  return {
    car,
    meshes: [
      { mesh: car.body, rest: car.deform.restSkin, pushSide: true, written: car["bodyTyres"]!["written"].slice(), under: [] },
      { mesh: car["hood"], rest: car["hoodRest"], pushSide: false, written: car["hoodTyres"]!["written"].slice(), under: underHood },
    ],
  };
}

describe(`given a hatchback crushed against a wall at ${KERNEL_ROW_KPH} km/h, its body and bonnet skins as the writer left them`, () => {
  let fixture: CrushedHatchback;
  beforeAll(() => {
    fixture = crushedHatchback();
  });

  const skinCases = [
    { which: 0, label: "body", sagLifts: true },
    { which: 1, label: "bonnet", sagLifts: false },
  ] as const;
  for (const { which, label, sagLifts } of skinCases) {
    it(`when its ${label} is held in JS and in the kernel, then every lift, drawn position and normal is the same bit for bit`, () => {
      expect(skinKernel(), "the test preload loaded the kernel").toBeTruthy();
      const crushed = fixture.meshes[which]!;
      const reference = holdWritten(fixture.car, crushed, false);
      const { calls, result: outcome } = countKernelCalls(1, () => holdWritten(fixture.car, crushed, true));
      expect(calls.sagPasses, `${calls.sagPasses} sag passes ran in the kernel`).toBeGreaterThan(0);
      expect(calls.raised > 0, `${calls.raised} of ${calls.sagPasses} sag passes lifted a corner`).toBe(sagLifts);
      expect(reference.held && reference.lift.some((lift) => lift > 0), "the hold lifted the crushed skin: the row compares a hold that moved something").toBeTruthy();
      assertSameNumbers(outcome.lift, reference.lift, `${label} lift`);
      assertSameNumbers(outcome.positions, reference.positions, `${label} positions`);
      assertSameNumbers(outcome.normals, reference.normals, `${label} normals`);
      expect(outcome.held).toBe(reference.held);
    });
  }

  it("when the kernel reads the body over tyres a fifth larger than the car's, then its lift is not the JS hold's, so the row can fail", () => {
    const crushed = fixture.meshes[0]!;
    const reference = holdWritten(fixture.car, crushed, false);
    const { result: outcome } = countKernelCalls(1.2, () => holdWritten(fixture.car, crushed, true));
    expect(outcome.lift.some((lift, point) => lift !== reference.lift[point]), "a sag pass over larger tyres must not match").toBeTruthy();
  });

  // Blind to the lists of near vertices (`Carried.moved`): the dropped wheel's row holds those.
  for (const { which, label } of skinCases) {
    it(`when its ${label} is held each frame while its wheels bob and steer, it is dented again and then reset, then every drawn vertex and normal is a skin's held for the first time that frame bit for bit`, () => {
      const { car } = fixture;
      const { mesh, rest, pushSide, written, under } = fixture.meshes[which]!;
      const lift = CLASSES[carClass(car)].lift;
      const y = car.wheels.map((wheel) => wheel.position.y);
      const remembers = new TyreSkin(car.frame, mesh, rest, pushSide);
      const { position, normal } = mesh.geometry.attributes;
      const writes = new Map([[0, written], [DENTED_AGAIN_AT, dentedAgain(written)], [RESET_AT, rest]]);
      let skin = written;
      let lifted = 0;
      try {
        for (let f = 0; f < PLAYED_FRAMES; f++) {
          driveWheels(car, y, f);
          const fresh = writes.get(f);
          if (fresh !== undefined) writeSkin(mesh, (skin = fresh));
          if (f === RESET_AT) remembers.rewritten();
          remembers.hold(car.group, car.wheels, 0, lift, fresh !== undefined && f !== RESET_AT, under);
          const once = meshBeside(mesh);
          writeSkin(once, skin);
          new TyreSkin(car.frame, once, rest, pushSide).hold(car.group, car.wheels, 0, lift, true, under);
          computeNormalsFast(once.geometry);
          assertSameNumbers(position!.array, once.geometry.getAttribute("position").array, `frame ${f} positions`);
          assertSameNumbers(normal!.array, once.geometry.getAttribute("normal").array, `frame ${f} normals`);
          if (firstMismatch(position!.array, skin) !== undefined) lifted++;
        }
      } finally {
        for (const [w, wheel] of car.wheels.entries()) {
          wheel.position.y = y[w]!;
          wheel.rotation.y = 0;
        }
      }
      expect(lifted, "control: frames whose hold moved the skin").toBeGreaterThan(PLAYED_FRAMES / 2);
    });
  }

  it(`when its body is held, then held again with the wheels still and the class lift ${RELIFT_M * 100} cm higher, then the drawn skin is a fresh hold's at that lift bit for bit`, () => {
    const crushed = fixture.meshes[0]!;
    const { car } = fixture;
    const lift = CLASSES[carClass(car)].lift;
    const atLift = holdWritten(car, crushed, true);
    const reference = holdWritten(car, crushed, true, lift + RELIFT_M);
    const skin = new TyreSkin(car.frame, crushed.mesh, crushed.rest, crushed.pushSide);
    const positions = crushed.mesh.geometry.getAttribute("position");
    positions.array.set(crushed.written);
    skin.hold(car.group, car.wheels, 0, lift, true, crushed.under);
    skin.hold(car.group, car.wheels, 0, lift + RELIFT_M, false, crushed.under);
    const moved = farthestApart(atLift.positions, reference.positions);
    expect(moved, `the higher lift moves the held skin ${(moved * 1000).toFixed(1)} mm: the row can fail`).toBeGreaterThan(RELIFT_MOVES_M);
    const apart = farthestApart(Float32Array.from(positions.array), reference.positions);
    expect(apart, `the second hold stands ${(apart * 1000).toFixed(2)} mm off a fresh hold at the higher lift`).toBe(0);
  });

  it(`when a wheel rises ${RISE_M * 1000} mm under the held body, then a hold no camera sees waits with the drawn skin as it was, and a car in view lays it that frame`, () => {
    const { car } = fixture;
    const crushed = fixture.meshes[0]!;
    const lift = CLASSES[carClass(car)].lift;
    const afterRise = (hidden: boolean): { owes: boolean; apart: number } => {
      const skin = new TyreSkin(car.frame, crushed.mesh, crushed.rest, crushed.pushSide);
      const positions = crushed.mesh.geometry.getAttribute("position");
      positions.array.set(crushed.written);
      skin.hold(car.group, car.wheels, 0, lift, true, crushed.under);
      const held = Float32Array.from(positions.array);
      for (const wheel of car.wheels) wheel.position.y += RISE_M;
      try {
        skin.hold(car.group, car.wheels, 0, lift, false, crushed.under, hidden);
      } finally {
        for (const wheel of car.wheels) wheel.position.y -= RISE_M;
      }
      return { owes: skin.owes, apart: farthestApart(Float32Array.from(positions.array), held) };
    };
    const hidden = afterRise(true);
    expect(hidden.owes, "the hidden car's hold waits").toBe(true);
    expect(hidden.apart, "and its skin stands as it was").toBe(0);
    const seen = afterRise(false);
    expect(seen.owes, "the car in view lays its hold").toBe(false);
    expect(seen.apart, `and the control moved the skin ${(seen.apart * 1000).toFixed(1)} mm: the row can fail`).toBeGreaterThan(0);
  });

  it(`when a front wheel rises ${RISE_M * 1000} mm under its body and the car draws it round after, then its normals are those of a hold that first made its own; not drawn round, they are still the ones from before the lift`, () => {
    const { car } = fixture;
    const crushed = fixture.meshes[0]!;
    const lift = CLASSES[carClass(car)].lift;
    const { normal } = crushed.mesh.geometry.attributes;
    const wheel = car.wheels[FRONT_RIGHT_WHEEL]!;
    const afterRise = (roundFollows: boolean, drawn: boolean): { before: Float32Array; after: Float32Array } => {
      const skin = new TyreSkin(car.frame, crushed.mesh, crushed.rest, crushed.pushSide);
      writeSkin(crushed.mesh, crushed.written);
      skin.hold(car.group, car.wheels, 0, lift, true, crushed.under);
      skin.drawRound(DEFAULT_CONTOUR_STRENGTH, null);
      const before = Float32Array.from(normal!.array);
      wheel.position.y += RISE_M;
      try {
        skin.roundFollows = roundFollows;
        skin.hold(car.group, car.wheels, 0, lift, false, crushed.under);
      } finally {
        wheel.position.y -= RISE_M;
      }
      if (drawn) skin.drawRound(DEFAULT_CONTOUR_STRENGTH, null);
      return { before, after: Float32Array.from(normal!.array) };
    };
    const [left, made] = [afterRise(true, true), afterRise(false, true)];
    assertSameNumbers(left.after, made.after, "normals drawn round");
    expect(firstMismatch(left.after, left.before), "the control: the first normal the lift turned").toBeDefined();
    const undrawn = afterRise(true, false);
    assertSameNumbers(undrawn.after, undrawn.before, "normals left alone by the hold");
  });

  it("when another car of its style is held between two holds of its bonnet, then the second hold draws it as if the other had not been: the room they share carries nothing over", () => {
    const { car } = fixture;
    const crushed = fixture.meshes[1]!;
    const lift = CLASSES[carClass(car)].lift;
    const other = buildCar("hatchback", "hatch");
    const otherSkin = new TyreSkin(other.frame, other["hood"], other["hoodRest"], false);
    const positions = crushed.mesh.geometry.getAttribute("position");
    const heldTwice = (between: () => void): Float32Array => {
      const skin = new TyreSkin(car.frame, crushed.mesh, crushed.rest, crushed.pushSide);
      positions.array.set(crushed.written);
      skin.hold(car.group, car.wheels, 0, lift, true, crushed.under);
      expect(skin["partFloor"].some((floor) => floor > 0), "fixture: the parts under the bonnet lift it").toBe(true);
      between();
      skin.hold(car.group, car.wheels, 0, lift + RELIFT_M, false, crushed.under);
      return Float32Array.from(positions.array);
    };
    const alone = heldTwice(() => {});
    const shared = heldTwice(() => {
      otherSkin.hold(other.group, other.wheels, 0, lift, true);
      expect(otherSkin["edges"], "control: the two bonnets share their style's tables").toBe(new TyreSkin(car.frame, crushed.mesh, crushed.rest, crushed.pushSide)["edges"]);
    });
    assertSameNumbers(shared, alone, "the bonnet held with another car between");
  });

  it("when its bonnet is held again after the parts under it moved under half a millimetre, then it is drawn as a bonnet held once over the parts where they stand", () => {
    const { car } = fixture;
    const crushed = fixture.meshes[1]!;
    const lift = CLASSES[carClass(car)].lift;
    const positions = crushed.mesh.geometry.getAttribute("position");
    const skin = new TyreSkin(car.frame, crushed.mesh, crushed.rest, crushed.pushSide);
    positions.array.set(crushed.written);
    skin.hold(car.group, car.wheels, 0, lift, true, crushed.under);
    expect(skin["partFloor"].some((floor) => floor > 0), "fixture: the parts under the bonnet lift it").toBe(true);
    for (const seat of crushed.under) seat.position.y += WHEEL_NUDGE;
    try {
      skin.hold(car.group, car.wheels, 0, lift, false, crushed.under);
      const after = Float32Array.from(positions.array);
      positions.array.set(crushed.written);
      new TyreSkin(car.frame, crushed.mesh, crushed.rest, crushed.pushSide).hold(car.group, car.wheels, 0, lift, true, crushed.under);
      assertSameNumbers(after, positions.array, "the bonnet held again against held once");
    } finally {
      for (const seat of crushed.under) seat.position.y -= WHEEL_NUDGE;
    }
  });
});

/** Owner: the wall over a muscle's front right wheel grew and a cone of bare bay wall stood up through the fender, in a Fleet corner hit. This strike crushes that corner's arch and bay. */
const CORNER_HIT_KPH = 40;
/** The striker's heading off the muscle's nose (rad): from ahead and to its right. */
const CORNER_HIT_ANGLE = Math.PI / 4;
/** The point it drives at (m, the muscle's frame: its right front corner, -x, the rig's `hubFL` side) and how far out it starts. */
const CORNER = [-0.7, 2] as const;
const CORNER_RUN_IN_M = 4.5;
/** How far (m) past the envelope a drawn point may stand: the envelope reads the drawn tyre, the hold its own copy of it. */
const OVER_ENVELOPE_SLACK_M = 0.005;

describe(`given a hatchback driven at ${CORNER_HIT_KPH} km/h into a standing muscle car's right front corner, from 45 degrees off its nose`, () => {
  it("when the muscle's skin is held off its tyres through the hit, then no body point stands higher than its rest, the tyres' top or its neighbours ask", () => {
    const car = buildCar("coupe", "muscle");
    const striker = buildCar("hatchback", "hatch");
    launch(car, 0, 0, 0, 0, 0);
    const [vx, vz] = [Math.sin(CORNER_HIT_ANGLE) * (CORNER_HIT_KPH / 3.6), -Math.cos(CORNER_HIT_ANGLE) * (CORNER_HIT_KPH / 3.6)];
    launch(striker, CORNER[0] - Math.sin(CORNER_HIT_ANGLE) * CORNER_RUN_IN_M, CORNER[1] + Math.cos(CORNER_HIT_ANGLE) * CORNER_RUN_IN_M, Math.atan2(vx, vz), vx, vz);
    const world = makeWorld([car, striker], false, false, FREEWHEEL);
    let worst = { over: 0, at: "" };
    for (let f = 0; f < FRAMES; f++) {
      tickWorld(world, FRAME);
      const held = car["bodyTyres"] ? worstHoldOverRest(car) : worst;
      if (held.over > worst.over) worst = held;
    }
    expect(car.crashed, "the muscle's corner crushed").toBe(true);
    expect(worst.over, `${(worst.over * 1000).toFixed(0)} mm over: ${worst.at}`).toBeLessThanOrEqual(OVER_ENVELOPE_SLACK_M);
  });
});

/**
 * Owner's five-car fleet capture, the coupe's cowl: a sag point whose third corner stands on the tyre with no room to rise, over two corners (weights 0.75 and 0.083) whose room to their own
 * targets is within a millimetre of each other. The corner picked to carry the third's share changed with that millimetre, and the other, 0.083 of the point, took 12 times the share (40 mm).
 */
const SPILL_BY_M = 0.0218;
const SPILL_WEIGHTS = [0.75, 0.083, 0.167] as const;
const SPILL_ROOM_M = 0.2137;
/** The room of the second corner is swept this far (m) either side of the first's, in steps this long: a lift moves at most a step of room, as no corner takes more than its room's share. */
const SPILL_SWEEP_M = 0.002;
const SPILL_STEP_M = 0.0001;

function spillOf(roomSecond: number): Float64Array {
  const lift = new Float64Array(3);
  spreadSagLift(SPILL_BY_M, SPILL_WEIGHTS, [1, 1, 1], [SPILL_ROOM_M, roomSecond, 0], [0, 0, 0], [0, 0, 0], lift);
  return lift;
}

describe("given a sag point whose third corner has no room to rise and whose first two corners' room differs by a millimetre", () => {
  it(`when the second corner's room sweeps ${SPILL_SWEEP_M * 1000} mm either side of the first's, then neither corner's lift moves more than twice a ${SPILL_STEP_M * 1000} mm step between steps`, () => {
    let worst = 0;
    let last = spillOf(SPILL_ROOM_M - SPILL_SWEEP_M);
    for (let at = -SPILL_SWEEP_M + SPILL_STEP_M; at <= SPILL_SWEEP_M + SPILL_STEP_M / 2; at += SPILL_STEP_M) {
      const lift = spillOf(SPILL_ROOM_M + at);
      worst = Math.max(worst, Math.abs(lift[0]! - last[0]!), Math.abs(lift[1]! - last[1]!));
      last = lift;
    }
    expect(worst, `a corner's lift moved ${(worst * 1000).toFixed(2)} mm between steps of ${SPILL_STEP_M * 1000} mm of room`).toBeLessThanOrEqual(2 * SPILL_STEP_M);
  });

  it("when the corners are lifted, then the point stands the lift it asked, the third corner's share carried by the other two", () => {
    for (const roomSecond of [SPILL_ROOM_M - SPILL_SWEEP_M, SPILL_ROOM_M, SPILL_ROOM_M + SPILL_SWEEP_M]) {
      const lift = spillOf(roomSecond);
      const point = SPILL_WEIGHTS[0] * lift[0]! + SPILL_WEIGHTS[1] * lift[1]! + SPILL_WEIGHTS[2] * lift[2]!;
      expect(point, `the point stands ${(point * 1000).toFixed(3)} mm of the ${SPILL_BY_M * 1000} mm it asked`).toBeCloseTo(SPILL_BY_M, 12);
      expect(lift[2], "the corner without room is not lifted").toBe(0);
    }
  });
});

/**
 * Owner's five-car fleet capture, the pickup's crushed row at 1019: a sag point nearly all on a corner the tyre holds down (weights 0.87, 0.07 liftable, the third beside the tread and unliftable),
 * no corner with room left. The third rule lifted the 7% corner by the whole shortfall each pass (24 mm a pass); that corner carries too little of the point to be lifted for it.
 */
const SLIVER_BY_M = 0.025;
const NO_ROOM = [0, 0, 0] as const;
const BESIDE_THIRD = [0, 0, 1] as const;

describe("given a sag point with no room under its corners' targets, the third corner unliftable and beside the tread", () => {
  it("when its liftable corner carries 7% of the point (the other 87% under the hub), then that corner is not lifted past its room", () => {
    const lift = new Float64Array(3);
    spreadSagLift(SLIVER_BY_M, [0.07, 0.87, 0.06], [1, 1, 0], NO_ROOM, [1, 0, 0], BESIDE_THIRD, lift);
    expect(lift[0], `the 7% corner is lifted ${(lift[0]! * 1000).toFixed(1)} mm`).toBe(0);
  });

  it("when its liftable corners carry 90% of it, then they are lifted past their room by the shortfall, the point standing the lift it asked", () => {
    const lift = new Float64Array(3);
    spreadSagLift(SLIVER_BY_M, [0.6, 0.3, 0.1], [1, 1, 0], NO_ROOM, [1, 1, 0], BESIDE_THIRD, lift);
    expect(0.6 * lift[0]! + 0.3 * lift[1]!, "the point stands the lift it asked, less its unliftable corner's share").toBeCloseTo(0.9 * SLIVER_BY_M * 0.9, 12);
  });
});

/** Of every this many frames: frame 0 is seen after an off-view hold (the engine's flush), frame 3 is seen at its own hold; the rest are off view. */
const SEEN_EVERY = 7;
const SEEN_AT_FLUSH = 0;
const SEEN_AT_HOLD = 3;

describe("given a sedan wreck driven in a slalom whose tyre holds are deferred while no camera sees it, beside an identical one held every frame", () => {
  it("when it comes into view, then its drawn body and bonnet positions are the twin's bit for bit, and off view they lag it", () => {
    const drives: DriveInput[] = [];
    const wreck = (): { w: CrashWorld; car: DeformableCar } => {
      const car = buildCar("sedan", "sedan");
      const hitter = buildCar("sedan", "sedan");
      const w = makeWorld([car, hitter], false, false);
      const drive: DriveInput = { throttle: 0.5, steer: 0, brake: 0, ebrake: false, boost: false };
      drives.push(drive);
      w.pedals.set(car, drive);
      w.pedals.set(hitter, FREEWHEEL);
      launch(car, 0, 0, 0, 0, 0);
      launch(hitter, ...NOSE_HIT);
      return { w, car };
    };
    const [every, lazy] = [wreck(), wreck()];
    let compared = 0;
    let flushed = 0;
    const lagged = { body: 0, hood: 0 };
    for (let f = 0; f < FRAMES; f++) {
      for (const d of drives) {
        d.throttle = every.car.crashed ? 0.5 : 0;
        d.steer = every.car.crashed ? Math.sin((2 * Math.PI * SLALOM_HZ * f) / FRAME_HZ) : 0;
      }
      const seenAt = f % SEEN_EVERY;
      lazy.car.setHoldDeferred(seenAt !== SEEN_AT_HOLD);
      tickWorld(every.w, FRAME);
      tickWorld(lazy.w, FRAME);
      if (seenAt === SEEN_AT_FLUSH) lazy.car.setHoldDeferred(false);
      if (seenAt === SEEN_AT_FLUSH && lazy.car.holdOwed) flushed++;
      if (seenAt === SEEN_AT_FLUSH) lazy.car.settleHold();
      if (seenAt === SEEN_AT_FLUSH || seenAt === SEEN_AT_HOLD) expect(lazy.car.holdOwed, `frame ${f}: a car in view has no hold owed`).toBe(false);
      const seen = seenAt === SEEN_AT_FLUSH || seenAt === SEEN_AT_HOLD;
      for (const mesh of MESHES) {
        const [a, b] = [lazy.car[mesh].geometry, every.car[mesh].geometry];
        if (!seen) {
          lagged[mesh] += Number(farthestApart(a.getAttribute("position").array as Float32Array, b.getAttribute("position").array as Float32Array) > 0);
          continue;
        }
        assertSameNumbers(a.getAttribute("position").array, b.getAttribute("position").array, `frame ${f} ${mesh} positions`);
        compared++;
      }
    }
    expect(lazy.car.crashed, "the sedan was crashed").toBeTruthy();
    expect(flushed, "frames a hold was owed when the engine's flush came").toBeGreaterThan(0);
    for (const mesh of MESHES) expect(lagged[mesh], `off-view frames the deferred hold left the ${mesh} behind the twin's`).toBeGreaterThan(0);
    expect(compared, "meshes compared").toBeGreaterThan(MESHES.length * 10);
  });

  // What a hidden car's skins give the sim (a torn or hinged shell, a torn bonnet: their loose shapes and starts) must not depend on any camera.
  const positionsOf = (geometry: THREE.BufferGeometry): Float32Array => geometry.getAttribute("position").array as Float32Array;
  /** A side whose quarter panel is shut on both cars, or 0. */
  const shutSide = (lazy: DeformableCar, every: DeformableCar): number => [1, -1].find((s) => !lazy.quarterPanel(s).open && !every.quarterPanel(s).open) ?? 0;
  /** Twins whose hidden car owes its hold over a shut quarter panel, the panel's shell read off each car's skin differing now: a row on them can fail. */
  const owedOverShutPanel = (): { every: DeformableCar; lazy: DeformableCar; side: number } => {
    const twins = hiddenTwins((lazy, every) => {
      const side = shutSide(lazy, every);
      const region = side === 0 ? null : lazy.quarterPanel(side).region;
      if (!lazy.holdOwed || !region) return false;
      return farthestApart(positionsOf(makeShell(region, lazy.body.geometry)), positionsOf(makeShell(region, every.body.geometry))) > 0;
    });
    must(twins, "a frame came with the hidden car's hold owed over a shut quarter panel's skin");
    return { every: twins.every.car, lazy: twins.lazy.car, side: shutSide(twins.lazy.car, twins.every.car) };
  };
  const shellOf = (car: DeformableCar, side: number): Float32Array => positionsOf((car.quarterPanel(side).object as THREE.Mesh).geometry);

  it("when a shut quarter panel is torn off a car no camera sees whose hold is owed, then the shell and its start are the held twin's bit for bit", () => {
    const { every, lazy, side } = owedOverShutPanel();
    for (const car of [every, lazy]) car.ripPanel(side, new THREE.Vector3(side * 3, 1, 0));
    assertSameNumbers(shellOf(lazy, side), shellOf(every, side), "the torn shell");
    assertSameNumbers(lazy.quarterPanel(side).object.position.toArray(), every.quarterPanel(side).object.position.toArray(), "where the shell starts");
  });

  it("when a shut quarter panel first hinges open on a car no camera sees whose hold is owed, then its shell is the held twin's bit for bit", () => {
    const { every, lazy, side } = owedOverShutPanel();
    for (const car of [every, lazy]) car.setPanelOpen(side, 0.3);
    assertSameNumbers(shellOf(lazy, side), shellOf(every, side), "the hinged shell");
  });

  /** How far a panel hangs open (hinge value), and the frames its car's hold must have waited with the skin behind the twin's before it is seen. */
  const HUNG_OPEN = 0.5;
  const WAITED_FRAMES = 5;
  const bodyOf = (car: DeformableCar): Float32Array => positionsOf(car.body.geometry);
  const panelOf = (car: DeformableCar, name: string): DetachPart => car["parts"].find((p) => p.name === name)!;
  const hungShell = (car: DeformableCar, name: string): Float32Array => positionsOf((panelOf(car, name).object as THREE.Mesh).geometry);
  /**
   * Twins with panel `name` hung open on both, the hidden car's hold owed for `WAITED_FRAMES` frames, and with a `drift` a wheel's move let pass besides: its body and its panel's shell stand behind the twin's.
   */
  const owedUnderHungPanel = (drift = 0, name = "quarterR", strike = FLANK_HIT): { every: Twin; lazy: Twin; name: string } => {
    let waited = 0;
    const twins = hiddenTwins((lazy, every) => {
      if (!every.crashed || panelOf(every, name).detached) return false;
      for (const car of [every, lazy]) Object.assign(panelOf(car, name), { hingeMax: 1, fatigue: 0, hingeT: HUNG_OPEN });
      if (lazy.holdOwed && panelOf(lazy, name).open && farthestApart(bodyOf(lazy), bodyOf(every)) > 0) waited++;
      return waited >= WAITED_FRAMES && (drift === 0 || lazy["holdIgnored"] > 0);
    }, strike, false, "sedan", drift);
    must(twins, "a car with a hung panel had its hold wait while no camera saw it");
    twins.every.car["bendOpenShells"]();
    expect(farthestApart(hungShell(twins.lazy.car, name), hungShell(twins.every.car, name)), "control: unseen, the hung panel's shell lies on an older skin (m)").toBeGreaterThan(0);
    return { ...twins, name };
  };
  /** The hung panel and the body of the hidden car once seen, against the twin's, its shell bent on its held skin as it is now. */
  const expectSeenAsHeld = ({ every, lazy, name }: ReturnType<typeof owedUnderHungPanel>): void => {
    // The skin as held, nothing of it sunk under the bonnet or doors: their poses wait too, until `settleParts`.
    for (const { car } of [every, lazy]) car["raiseSkin"]();
    every.car["bendOpenShells"]();
    expect(lazy.car.holdOwed, "a car in view has no hold owed").toBe(false);
    assertSameNumbers(bodyOf(lazy.car), bodyOf(every.car), "the drawn body");
    assertSameNumbers(hungShell(lazy.car, name), hungShell(every.car, name), "the hung panel's shell");
  };

  // mutation: sed -i 's/^    if (owed) this.bendOpenShells();$//' src/game/vehicle/car.ts
  it("when a quarter panel hangs open on a car no camera sees, then its hold waits all the same, and once the camera has moved to it its body and that panel are the held twin's bit for bit", () => {
    const twins = owedUnderHungPanel();
    twins.lazy.car.setHoldDeferred(false);
    twins.lazy.car.settleHold();
    expectSeenAsHeld(twins);
  });

  /** How far (m) a wreck lies sunk toward the road, so that an arch flare hung open reaches it: on its wheels it never does. */
  const SUNK_M = 0.2;

  // mutation: sed -i 's/this.bendShell(p, this.shellFloor(p));$/this.bendShell(p, null);/' src/game/vehicle/car-parts.ts
  it("when an arch flare hangs open on a car no camera sees that lies sunk to the road, then once the camera has moved to it the road holds the flare's lip as the held twin's, bit for bit", () => {
    const twins = owedUnderHungPanel(0, "archFL", NOSE_HIT);
    for (const { car } of [twins.every, twins.lazy]) {
      car.group.position.y -= SUNK_M;
      car.group.updateMatrixWorld(true);
    }
    twins.lazy.car.setHoldDeferred(false);
    twins.lazy.car.settleHold();
    expect(panelOf(twins.lazy.car, "archFL").held, "the road holds the flare").toBe(true);
    expectSeenAsHeld(twins);
  });

  it("when a hung quarter panel is torn off a car no camera sees whose hold is owed, then its shell, start and loose shape are the held twin's bit for bit", () => {
    const { every, lazy, name } = owedUnderHungPanel();
    for (const { car } of [every, lazy]) car["detachPart"](panelOf(car, name), 0);
    const [a, b] = [flight(lazy.car, name), flight(every.car, name)];
    assertSameNumbers(a.drawn, b.drawn, "the torn panel's points");
    assertSameNumbers(a.sim, b.sim, "its start and loose shape");
  });

  /** How far (m) a hidden car's wheels may move under its skin: the engine lets pass up to 8 mm. */
  const HIDDEN_DRIFT_M = 0.005;

  // mutation: sed -i 's/^    if (again) this.bendOpenShells();$//' src/game/vehicle/car.ts
  it("when the camera cuts close to it from behind a solid, a small move of its wheels let pass too, then that panel lies on its skin as it is now: bent on it again, no point moves", () => {
    const { lazy, name } = owedUnderHungPanel(HIDDEN_DRIFT_M);
    const hidden = Float32Array.from(hungShell(lazy.car, name));
    lazy.car.setHoldDeferred(false);
    lazy.car.settleHold();
    const seen = Float32Array.from(hungShell(lazy.car, name));
    expect(farthestApart(seen, hidden), "control: seen, the panel lies on another skin than hidden (m)").toBeGreaterThan(0);
    lazy.car["raiseSkin"]();
    lazy.car["bendOpenShells"]();
    assertSameNumbers(seen, hungShell(lazy.car, name), "the hung panel's shell");
  });

  /** Frames on which only a wheel's move lifts the skin under the hung panel, before the row on them ends. */
  const LIFTED_FRAMES = 5;

  // mutation: sed -i 's/^    return this.bodyTyres.relifts !== relifts;$/    return false;/' src/game/vehicle/car.ts
  it("when a wheel moves under a car in view whose quarter panel hangs open, its skin not written that frame, then the panel lies on the skin as the wheel lifted it: bent on it again, no point moves", () => {
    const name = "quarterR";
    let last: Float32Array | null = null;
    let lifted = 0;
    const twins = hiddenTwins((_lazy, car) => {
      if (!car.crashed || panelOf(car, name).detached) return false;
      Object.assign(panelOf(car, name), { hingeMax: 1, fatigue: 0, hingeT: HUNG_OPEN });
      if (!panelOf(car, name).open) return false;
      const drawn = Float32Array.from(hungShell(car, name));
      car["raiseSkin"]();
      car["bendOpenShells"]();
      const bent = hungShell(car, name);
      if (!car.deform.skinnedThisFrame && last !== null && farthestApart(bent, last) > 0) {
        assertSameNumbers(drawn, bent, `the panel's shell on lifted frame ${lifted}`);
        lifted++;
      }
      last = Float32Array.from(bent);
      return lifted >= LIFTED_FRAMES;
    });
    must(twins, "wheels lifted the skin under the hung panel on frames it was not written");
  });

  // mutation: sed -i 's/^      if (lifted) this.bendOpenShells();$//' src/game/vehicle/car.ts
  it("when it is in view as its next frame is skinned, then its body and that panel are the held twin's bit for bit too", () => {
    const twins = owedUnderHungPanel();
    twins.lazy.car.setHoldDeferred(false);
    for (const { w } of [twins.every, twins.lazy]) tickWorld(w, FRAME);
    expectSeenAsHeld(twins);
  });

  it("when the bonnet is torn off a nose-crushed car no camera sees whose bonnet hold is owed, then it flies as the held twin's bit for bit", () => {
    const hoodOf = (car: DeformableCar): THREE.Mesh => car.lookMeshes().hood;
    const twins = hiddenTwins((lazy, every) => lazy.holdOwed && farthestApart(positionsOf(hoodOf(lazy).geometry), positionsOf(hoodOf(every).geometry)) > 0, NOSE_HIT);
    must(twins, "a frame came with the hidden car's bonnet hold owed and its bonnet skin behind the twin's");
    for (const { car } of [twins.every, twins.lazy]) {
      const torn = car as unknown as Tearable;
      torn.detachPart(torn.parts.find((p) => p.name === LID.hood), 0);
    }
    const [a, b] = [hoodOf(twins.lazy.car), hoodOf(twins.every.car)];
    assertSameNumbers(positionsOf(a.geometry), positionsOf(b.geometry), "the torn bonnet's skin (its loose shape)");
    assertSameNumbers(a.position.toArray(), b.position.toArray(), "where the bonnet starts");
  });

  /** What a torn part flies with: its drawn points, where it starts and the shape the sim measured. */
  const flight = (car: DeformableCar, name: string): { drawn: Float32Array; sim: number[] } => {
    const { shape, object } = car["parts"].find((p) => p.name === name)!;
    return { drawn: positionsOf((object as THREE.Mesh).geometry), sim: [...object.position.toArray(), ...object.quaternion.toArray(), shape.count, shape.plate, ...shape.centre.toArray(), ...shape.half.toArray(), ...shape.points] };
  };
  const skinDeferredTears = [
    { it: "when a quarter panel is torn off a car no camera sees whose skin is owed, then its shell, start and loose shape are the drawn twin's bit for bit", part: "quarterL", strike: FLANK_HIT, style: "sedan", behindM: 0 },
    { it: "when an arch flare is torn off a car no camera sees whose skin is owed, then its shell, start and loose shape are the drawn twin's bit for bit", part: "archFL", strike: NOSE_HIT, style: "sedan", behindM: 0 },
    { it: "when the bonnet is torn off a car no camera sees whose skin is owed, then its skin, start and loose shape are the drawn twin's bit for bit", part: LID.hood, strike: NOSE_HIT, style: "sedan", behindM: 0 },
    { it: "when a hatchback's gate is torn off a car no camera sees whose skin is owed, its glass 3 cm or more behind the drawn twin's, then its skin, start and loose shape, the glass in it, are the drawn twin's bit for bit", part: LID.trunk, strike: TAIL_HIT, style: "hatchback", behindM: 0.03 },
  ] as const;
  for (const testCase of skinDeferredTears) {
    it(testCase.it, () => {
      const drawnOf = (car: DeformableCar): Float32Array => {
        const part = car["parts"].find((p) => p.name === testCase.part)!;
        if (part.name === LID.trunk) return positionsOf(car.glassPanes.find((g) => g.name === "rear")!.mesh.geometry);
        return positionsOf(part.region ? makeShell(part.region, car.body.geometry) : (part.object as THREE.Mesh).geometry);
      };
      const on = (car: DeformableCar): boolean => !car["parts"].find((p) => p.name === testCase.part)!.detached;
      const twins = hiddenTwins((lazy, every) => lazy.deform.skinOwed && on(lazy) && on(every) && farthestApart(drawnOf(lazy), drawnOf(every)) > testCase.behindM, testCase.strike, true, testCase.style);
      must(twins, "no frame came with the hidden car's skin owed and the part's skin behind the twin's");
      const [every, lazy] = [twins.every.car, twins.lazy.car];
      for (const car of [every, lazy]) car["detachPart"](car["parts"].find((p) => p.name === testCase.part)!, 0);
      const [a, b] = [flight(lazy, testCase.part), flight(every, testCase.part)];
      expect(b.sim[7], "points the sim measured").toBeGreaterThan(0);
      assertSameNumbers(a.drawn, b.drawn, "the torn part's points");
      assertSameNumbers(a.sim, b.sim, "its start and loose shape");
    });
  }

  it("when a car no camera sees is reset while its hold is owed and a quarter panel is then torn off, then the shell is the held twin's bit for bit", () => {
    const { every, lazy, side } = owedOverShutPanel();
    for (const car of [every, lazy]) car.resetVisual();
    expect(lazy.holdOwed, "the reset drops the owed hold").toBe(false);
    for (const car of [every, lazy]) car.ripPanel(side, new THREE.Vector3(side * 3, 1, 0));
    assertSameNumbers(shellOf(lazy, side), shellOf(every, side), "the torn shell");
  });
});

/** The wall crash of the draw-rate row: its speed, how far before the wall it starts (m), and the steps it runs (1 s: the parts tear in the first quarter). */
const TEARING_KPH = 80;
const WALL_RUN_IN_M = 6.2;
const TEARING_STEPS = FINE_HZ;

/** Every torn part of a `style` (a sedan or its police car) driven into a wall, its skin drawn once every `drawEvery` steps: the names, and how each lies and the shape it flies as. */
function tornAtDrawRate(drawEvery: number, style: "sedan" | "police"): { names: string; flights: number[] } {
  const car = buildCar(style, "sedan");
  launch(car, WALL_RUN_IN_M, 0, -Math.PI / 2, -TEARING_KPH / 3.6, 0);
  const w = makeWorld([car], true, false, FREEWHEEL);
  const draw = car.updateSkin.bind(car);
  for (let step = 0; step < TEARING_STEPS; step++) {
    car.updateSkin = step % drawEvery === 0 ? draw : () => undefined;
    tickWorld(w, 1 / FINE_HZ);
  }
  const torn = car["parts"].filter((p) => p.detached);
  return { names: torn.map((p) => p.name).join(), flights: torn.flatMap(({ object, shape }) => [...object.position.toArray(), ...object.quaternion.toArray(), ...shape.centre.toArray(), ...shape.points]) };
}

describe(`given a sedan driven into a wall at ${TEARING_KPH} km/h, tearing an arch flare off`, () => {
  it("when the crash is drawn at every step and at every fourth step, then the same parts tear, and each flies as the same shape to the same place", () => {
    const [each, fourth] = [tornAtDrawRate(1, "sedan"), tornAtDrawRate(4, "sedan")];
    expect(each.names, "a panel cut from the body's skin tore").toContain("arch");
    expect(fourth.names, "the parts torn").toBe(each.names);
    assertSameNumbers(fourth.flights, each.flights, "the torn parts' poses and shapes");
  });

  it("when a police car's crash is drawn at every step and at every fourth step, then its front bumper tears with its push bar folded, and flies as the same shape to the same place", () => {
    const [each, fourth] = [tornAtDrawRate(1, "police"), tornAtDrawRate(4, "police")];
    expect(each.names, "the control: the bumper that carries the push bar tore").toContain("bumperF");
    expect(fourth.names, "the parts torn").toBe(each.names);
    assertSameNumbers(fourth.flights, each.flights, "the torn parts' poses and shapes");
  });
});

/** How far (m) a crush carried the front-right hub inboard: past a tyre's width, so no point that rested over the tyre at its rest seat rests over it where it is drawn. */
const HUB_CARRIED_IN_M = 0.5;
/** How far (m) a carried hub's seat moves a frame while the crush goes on, the frames the allocation row holds over, and the most (B) a frame of them may allocate in the over-set's search. */
const SEAT_FRAME_M = 0.002;
const SEAT_FRAMES = 120;
const SEARCH_BYTES_PER_FRAME = 16;

describe("given a pickup wreck whose front-right hub a crush carried 0.5 m inboard", () => {
  it("when the skin is held with that seat, then points held over the tyre at its rest seat are let go and points that were not are held: the set moved with the wheel", () => {
    const car = buildCar("pickup", "truck");
    const skin = new TyreSkin(car.frame, car["body"] as THREE.Mesh, car.deform.restSkin, true);
    const lift = CLASSES[carClass(car)].lift;
    car.group.updateMatrixWorld(true);
    skin.hold(car.group, car.wheels, 0, lift, true);
    const atRest = Float32Array.from(skin["over"][FRONT_RIGHT_WHEEL]!);
    expect(skin["overAtN"][FRONT_RIGHT_WHEEL], "fixture: points rest over the tyre at its rest seat").toBeGreaterThan(0);
    const seats = new Float64Array(8);
    seats[FRONT_RIGHT_WHEEL * 2] = -HUB_CARRIED_IN_M;
    skin.hold(car.group, car.wheels, 0, lift, true, [], false, seats);
    const atSeat = skin["over"][FRONT_RIGHT_WHEEL]!;
    let letGo = 0;
    let found = 0;
    for (let i = 0; i < atSeat.length; i++) {
      if (Number.isNaN(atSeat[i]!) && !Number.isNaN(atRest[i]!)) letGo++;
      if (!Number.isNaN(atSeat[i]!) && Number.isNaN(atRest[i]!)) found++;
    }
    expect(letGo, "points held at the rest seat only").toBeGreaterThan(0);
    expect(found, "points held at the drawn seat only").toBeGreaterThan(0);
  });

  it("when its hub's seat moves 2 mm a frame for 120 frames, then the over-set's search allocates at most 16 B a frame", () => {
    const car = buildCar("pickup", "truck");
    const skin = new TyreSkin(car.frame, car["body"] as THREE.Mesh, car.deform.restSkin, true);
    const lift = CLASSES[carClass(car)].lift;
    car.group.updateMatrixWorld(true);
    const seats = new Float64Array(8);
    const frame = (at: number): void => {
      seats[FRONT_RIGHT_WHEEL * 2] = -at * SEAT_FRAME_M;
      skin.hold(car.group, car.wheels, 0, lift, true, [], false, seats);
    };
    // The buffers grow to the largest over-set the seat's whole travel finds, once: the read starts after that travel has been made.
    for (let at = 0; at < 2 * SEAT_FRAMES; at++) frame(at);
    const bytes = allocatedBytes(
      () => {
        for (let at = 0; at < SEAT_FRAMES; at++) frame(SEAT_FRAMES + at);
      },
      { fn: "findOver", file: "car-tyre-skin.ts" },
    );
    expect(bytes / SEAT_FRAMES, "bytes a frame").toBeLessThanOrEqual(SEARCH_BYTES_PER_FRAME);
  });
});

/** Reads of the neighbour table a point may cost the levelling pass on average: far over what a pass that ends takes. */
const READS_A_POINT = 200;

describe("given a sedan's skin with one point lifted 0.2 m over a tyre and a NaN lift at the point beside it", () => {
  it("when the lifts are levelled, then the pass ends, the NaN stays that one point's, and every other point stands at most a slope of 1 under its neighbours", () => {
    const car = buildCar("sedan", "sedan");
    const skin = new TyreSkin(car.frame, car["body"] as THREE.Mesh, car.deform.restSkin, true);
    const { start, to, rep } = skin["neighbours"];
    // The lifts are the style's room: whatever hold came before left its own there.
    const lift = skin["lift"].fill(0);
    // A pass that never ends must fail here, not hang: every point it takes up reads `start`.
    let reads = 0;
    const counted = new Proxy(start, {
      get: (target, key) => {
        if (++reads > READS_A_POINT * lift.length) throw new Error("the levelling pass does not end");
        return Reflect.get(target, key) as unknown;
      },
    });
    Object.defineProperty(skin, "neighbours", { value: { start: counted, to, rep } });
    const raised = 0;
    const bad = to[start[raised]!]!;
    lift[raised] = 0.2;
    lift[bad] = NaN;
    skin["levelLift"](car.deform.restSkin);
    expect(Array.from(lift).filter((up) => Number.isNaN(up)).length, "NaN lifts").toBe(1);
    expect(lift[bad], "the NaN is where it was").toBeNaN();
    expect(lift[raised], "the raised point keeps its lift (m)").toBeCloseTo(0.2, 6);
    const place = (p: number) => new THREE.Vector3().fromArray(car.deform.restSkin, rep[p]! * 3);
    let short = 0;
    let risen = 0;
    for (let p = 0; p < lift.length; p++) {
      if (p === bad) continue;
      if (p !== raised && lift[p]! > 0) risen++;
      for (let e = start[p]!; e < start[p + 1]!; e++) short = Math.max(short, to[e] === bad ? 0 : lift[p]! - place(p).distanceTo(place(to[e]!)) - lift[to[e]!]!);
    }
    expect(risen, "the control: neighbours the slope raised").toBeGreaterThan(0);
    expect(short, "the most a point stands under its neighbour's slope (m)").toBeLessThan(2e-3);
  });
});
