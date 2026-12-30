import { describe, expect, test } from "vitest";
import * as THREE from "three";
import "../kernel/rapier-node.test-util.ts";
import { FRAME_HZ } from "../kernel/constants.ts";
import { DeformableCar } from "../vehicle/car.ts";
import { roofAt, sampleSlice } from "../vehicle/car-mesh.ts";
import { seatCount, seatHip } from "../vehicle/car-seats.ts";
import { CAR_STYLE_IDS, CAR_STYLES } from "../vehicle/car-variants.ts";
import { carInState, flattenRoof } from "../vehicle/drawn-body.test-util.ts";
import { driverSeat } from "../vehicle/interior.ts";
import { PART_KIND, partGeometry } from "../vehicle/part-geometry.ts";
import { paint } from "../vehicle/test-support.ts";
import { STYLE_CLASS } from "../vehicle/vehicle-classes.ts";
import { STATURE_OF_AGE } from "../ai/civilians/civilian-ages.ts";
import { driverLook, type DriverLook } from "./driver-look.ts";
import { FIGURE_TIME } from "./dummy-jiggle.ts";
import { BONES_ATTRIBUTE, BUILD, EVERY_BUILD, LEFT_LEG, ORBS_AT, SHAPE_PORTLY_ATTRIBUTE, SHAPE_WOMAN_ATTRIBUTE, SITE } from "./dummy-rig.ts";
import { seatedGeometry } from "./dummy-skin.ts";
import { JOINTS, PARTS } from "./ragdoll-body.ts";
import { RagdollSystem } from "./engine-ragdoll.ts";
import { DummyMesh } from "./ragdoll-mesh.ts";
import { DRIVER_PLACE, SeatedDrivers } from "./seated-drivers.ts";
import { HATCH } from "./service-shells.ts";

const uniform = (_car: number, cop: boolean): boolean => cop;

/** A seated thigh rests on the cushion: the hip joint stands its half-thickness (`PARTS` 0.075) over the top, give or take the foam. */
const SIT_HIGH = { min: 0.05, max: 0.1 } as const;
/** How far (m) a hand may miss its grip on the rim, and the head must stay under the roof line. */
const GRIP_MISS = 0.01;
const HEAD_ROOM = 0.02;
/** The least room (m) between a seated head's highest point (any build, cap or hair) and the drawn roof skin over it. */
const ROOF_CLEAR = 0.03;
/** The most (degrees) a seated driver's gaze may stand off the level. */
const GAZE_OFF = 5;
/** The head's part and bone (`PARTS` row 1). */
const HEAD_BONE = 1;
/** The seated drivers' draw holds every build's figure in its one index: a seated driver's triangle budget. */
const SEATED_TRIANGLES = 2500;

type Style = (typeof CAR_STYLES)[keyof typeof CAR_STYLES];
const seatedCars = new Map<string, { car: DeformableCar; drivers: SeatedDrivers; toCabin: THREE.Matrix4 }>();

/** A car of `style` at rest with its driver drawn seated, and the map from the world into its cabin (car space, class lift off). */
function seated(style: Style) {
  let s = seatedCars.get(style.id);
  if (!s) {
    const car = new DeformableCar(paint(), new THREE.Scene(), null, style.id);
    car.spawn(0, 0, 0);
    car.group.updateMatrixWorld(true);
    const drivers = new SeatedDrivers(() => false);
    drivers.sync([car], (c) => driverLook(1, c), uniform);
    s = { car, drivers, toCabin: car.interior.matrixWorld.clone().invert() };
    seatedCars.set(style.id, s);
  }
  return s;
}

/** Standing point `rest` carried by part `k` of the drawn seated driver (car space). */
function carried(style: Style, k: number, rest: THREE.Vector3): THREE.Vector3 {
  const s = seated(style);
  return s.drivers.mesh.partPoint(0, k, rest, new THREE.Vector3()).applyMatrix4(s.toCabin);
}
const joint = (j: number) => new THREE.Vector3(JOINTS[j]![2], JOINTS[j]![3], JOINTS[j]![4]);

/** The drawn driver's seat of a car of `id`, as a mesh where the car stands it (car space at rest). */
function drawnSeat(id: (typeof CAR_STYLE_IDS)[number]): THREE.Mesh {
  const s = seated(CAR_STYLES[id]);
  const mesh = new THREE.Mesh(partGeometry(PART_KIND.seatFront), new THREE.MeshBasicMaterial({ side: THREE.DoubleSide }));
  mesh.matrixAutoUpdate = false;
  mesh.matrix.copy(s.toCabin).multiply(s.car.partSeats[PART_KIND.seatFront]!.matrixWorld);
  mesh.matrixWorld.copy(mesh.matrix);
  return mesh;
}

describe("given every style's seated driver", () => {
  for (const id of CAR_STYLE_IDS) {
    const style = CAR_STYLES[id];

    test(`when the ${id}'s driver sits, then his hips rest on the drawn cushion over its H-point`, () => {
      // The hip joints ride the torso (the thighs, cut from the seated body, hang from them).
      const hip = carried(style, 0, joint(5).add(joint(7)).multiplyScalar(0.5));
      const ray = new THREE.Raycaster(hip.clone().setY(hip.y + 0.3), new THREE.Vector3(0, -1, 0));
      const hit = ray.intersectObject(drawnSeat(id))[0];
      expect(hit, `no cushion under the ${id}'s hips at ${hip.toArray().join()}`).toBeTruthy();
      const high = hip.y - hit.point.y;
      expect(high >= SIT_HIGH.min && high <= SIT_HIGH.max, `hips ${high.toFixed(3)} m over the cushion`).toBeTruthy();
      expect(hip.distanceTo(driverSeat(style).hip), "hips on the seat's H-point").toBeLessThan(1e-3);
    });

    test(`when the ${id}'s driver sits, then both hands hold the wheel's grips and his head clears the roof`, () => {
      const seat = driverSeat(style);
      for (const [side, fore, elbow] of [[0, 3, 2], [1, 5, 4]] as const) {
        const grip = carried(style, fore, joint(elbow).sub(new THREE.Vector3(0, 0.35, 0)));
        expect(grip.distanceTo(seat.grips[side]), `hand ${side} misses its grip by ${grip.distanceTo(seat.grips[side]).toFixed(3)} m`).toBeLessThan(GRIP_MISS);
      }
      const head = carried(style, 1, new THREE.Vector3(...PARTS[1]!.c).setY(PARTS[1]!.c[1] + PARTS[1]!.h[1]));
      expect(head.y, `crown ${head.y.toFixed(3)} under a roof at ${roofAt(head.z, style).y.toFixed(3)}`).toBeLessThanOrEqual(roofAt(head.z, style).y - HEAD_ROOM);
    });

    test(`when the ${id}'s driver sits, then his face is to the road, not to the roof, and his skull stays on his neck`, () => {
      const at = (rest: THREE.Vector3, k: number) => carried(style, k, rest);
      const middle = new THREE.Vector3(...PARTS[HEAD_BONE]!.c);
      const gaze = at(middle.clone().setZ(1), HEAD_BONE).sub(at(middle, HEAD_BONE));
      expect(Math.abs(THREE.MathUtils.radToDeg(Math.atan2(gaze.y, gaze.z))), "degrees his gaze is off the level").toBeLessThan(GAZE_OFF);
      const base = () => new THREE.Vector3(0, 1.55, 0);
      expect(at(base(), HEAD_BONE).distanceTo(at(base(), 0)), "the skull's base off the neck").toBeLessThan(1e-3);
    });

    test(`when the ${id}'s driver sits, then every build's crown, cap and hair stand at least ${ROOF_CLEAR * 100} cm under the drawn roof's inner face`, () => {
      const s = seated(style);
      const room = headRoom(s.car, s.drivers);
      expect(room.least, `the head at ${room.at} stands ${(room.least * 100).toFixed(1)} cm under the drawn roof`).toBeGreaterThanOrEqual(ROOF_CLEAR);
    });
  }
});

describe("given a seated driver in a crushed car", () => {
  const crushes = [
    { it: "when the sedan is under a load that crushes its roof 0.40 m, then his head stays under its drawn roof", state: "loaded", id: "sedan" },
    { it: "when another car's belly has pressed the sedan's roof flat, 0.15 m lower than its 0.45 m crush took it, then his head stays under its drawn roof", state: "loaded", id: "sedan", crushed: 0.45, pressed: 0.15 },
    { it: "when another car's belly has pressed the SUV's roof flat, 0.15 m lower than its 0.45 m crush took it, then his head stays under its drawn roof", state: "loaded", id: "wagon", crushed: 0.45, pressed: 0.15 },
    { it: "when the pickup is under a load that crushes its roof 0.40 m, then his head stays under its drawn roof", state: "loaded", id: "pickup" },
    { it: "when the monster is under a load that crushes its roof 0.40 m, then his head stays under its drawn roof", state: "loaded", id: "monster" },
    { it: "when the pickup is out of a 50 km/h head-on, then his head stays under its drawn roof", state: "headon", id: "pickup" },
    { it: "when the monster is out of a 50 km/h head-on, then his head stays under its drawn roof", state: "headon", id: "monster" },
  ] as const;
  for (const crushCase of crushes) {
    test(crushCase.it, () => {
      const car = carInState(crushCase.state, crushCase.id, STYLE_CLASS[crushCase.id]);
      if ("pressed" in crushCase) flattenRoof(car, crushCase.crushed, 0, 0, crushCase.pressed);
      car.flushDeferredSkin();
      car.updateSkin();
      // The raycast culls by the geometry's bounds, which the crushed skin's write does not refresh.
      car.body.geometry.computeBoundingSphere();
      car.body.geometry.computeBoundingBox();
      const drivers = new SeatedDrivers(() => false);
      drivers.sync([car], (c) => driverLook(1, c), uniform);
      const room = headRoom(car, drivers);
      expect(room.least, `the head at ${room.at} stands ${(-room.least * 100).toFixed(1)} cm through the crushed roof`).toBeGreaterThanOrEqual(0);
      drivers.dispose();
    });
  }
});

const X_AXIS = new THREE.Vector3(1, 0, 0);
const Y_AXIS = new THREE.Vector3(0, 1, 0);
/** How far (m) a triangle's footprint may stand off the head's and still be kept: far more than any float error in where a ray meets an edge. */
const FOOTPRINT_MARGIN = 0.01;

/**
 * `mesh` cut to the triangles whose footprint, seen along `direction`, overlaps the footprint of `points`: a ray along `direction` from any
 * of them meets no other. Same material and pose, so every ray finds the same first face for a fraction of the triangle tests. A mesh
 * `Raycaster` treats specially (instanced, skinned, morphed, several materials) is returned whole.
 */
function meshNearRays(mesh: THREE.Mesh, points: readonly THREE.Vector3[], direction: THREE.Vector3): THREE.Mesh {
  const { geometry } = mesh;
  if (mesh.constructor !== THREE.Mesh || Array.isArray(mesh.material) || geometry.morphAttributes.position !== undefined) return mesh;
  const across = new THREE.Vector3().crossVectors(direction, Math.abs(direction.x) < 0.9 ? X_AXIS : Y_AXIS).normalize();
  const along = new THREE.Vector3().crossVectors(direction, across);
  const heads = { acrossLo: Infinity, acrossHi: -Infinity, alongLo: Infinity, alongHi: -Infinity };
  for (const p of points) {
    heads.acrossLo = Math.min(heads.acrossLo, p.dot(across));
    heads.acrossHi = Math.max(heads.acrossHi, p.dot(across));
    heads.alongLo = Math.min(heads.alongLo, p.dot(along));
    heads.alongHi = Math.max(heads.alongHi, p.dot(along));
  }
  const { index, drawRange } = geometry;
  const position = geometry.getAttribute("position");
  const corner = new THREE.Vector3();
  const kept: number[] = [];
  const end = Math.min(index ? index.count : position.count, drawRange.start + drawRange.count);
  for (let t = Math.max(0, drawRange.start); t < end; t += 3) {
    const triangle = { acrossLo: Infinity, acrossHi: -Infinity, alongLo: Infinity, alongHi: -Infinity };
    for (let k = 0; k < 3; k++) {
      mesh.getVertexPosition(index ? index.getX(t + k) : t + k, corner).applyMatrix4(mesh.matrixWorld);
      triangle.acrossLo = Math.min(triangle.acrossLo, corner.dot(across));
      triangle.acrossHi = Math.max(triangle.acrossHi, corner.dot(across));
      triangle.alongLo = Math.min(triangle.alongLo, corner.dot(along));
      triangle.alongHi = Math.max(triangle.alongHi, corner.dot(along));
    }
    const overlaps =
      triangle.acrossHi >= heads.acrossLo - FOOTPRINT_MARGIN && triangle.acrossLo <= heads.acrossHi + FOOTPRINT_MARGIN &&
      triangle.alongHi >= heads.alongLo - FOOTPRINT_MARGIN && triangle.alongLo <= heads.alongHi + FOOTPRINT_MARGIN;
    if (overlaps) for (let k = 0; k < 3; k++) kept.push(index ? index.getX(t + k) : t + k);
  }
  const near = new THREE.Mesh(new THREE.BufferGeometry().setAttribute("position", position).setIndex(kept), mesh.material);
  near.matrixWorld.copy(mesh.matrixWorld);
  near.layers.mask = mesh.layers.mask;
  return near;
}

/**
 * The least room (m) between the head in `slot` (every build's, hair and cap too) and the drawn roof's inner face over it along the car's
 * up, and where. A head with no roof skin over it is measured from above against everything the car draws outside its cabin (the
 * glass too): minus how far under the first face met it stands, so a head through the roof counts against it.
 */
function headRoom(car: DeformableCar, drivers: SeatedDrivers, slot = 0): { least: number; at: string; underRoof: number } {
  const heads = headPoints(drivers, slot);
  const e = car.group.matrixWorld.elements;
  const up = new THREE.Vector3(e[4], e[5], e[6]).normalize();
  const down = up.clone().negate();
  const roofSkin = meshNearRays(car.body, heads, up);
  const shell: THREE.Object3D[] = [];
  car.group.traverseVisible((o) => {
    if (o instanceof THREE.Mesh && !car.interior.getObjectById(o.id)) shell.push(meshNearRays(o, heads, up));
  });
  const ray = new THREE.Raycaster();
  let least = Infinity;
  let underRoof = Infinity;
  let at = "";
  for (const v of heads) {
    // Up, the first face met is the headliner's (it faces in).
    ray.set(v, up);
    const over = ray.intersectObject(roofSkin, false)[0];
    ray.set(v.clone().addScaledVector(up, 3), down);
    const room = over ? over.distance : 3 - (ray.intersectObjects(shell, false)[0]?.distance ?? Infinity);
    if (over) underRoof = Math.min(underRoof, room);
    if (room < least) [least, at] = [room, v.toArray().map((x) => x.toFixed(3)).join()];
  }
  return { least, at, underRoof };
}

/** Every point of every build's head, hair and cap in `slot` (world). */
function headPoints(drivers: SeatedDrivers, slot: number): THREE.Vector3[] {
  const geo = seatedGeometry();
  const bones = geo.getAttribute(BONES_ATTRIBUTE);
  const shapes = ["position", SHAPE_WOMAN_ATTRIBUTE, SHAPE_PORTLY_ATTRIBUTE].map((name) => geo.getAttribute(name));
  const heads: THREE.Vector3[] = [];
  const rest = new THREE.Vector3();
  for (let i = 0; i < bones.count; i++) {
    if (bones.getX(i) !== HEAD_BONE) continue;
    for (const shape of shapes) heads.push(drivers.mesh.partPoint(slot, HEAD_BONE, rest.set(shape.getX(i), shape.getY(i), shape.getZ(i)), new THREE.Vector3()));
  }
  return heads;
}

/** The drawn palm of the arm on side `side` (0: his right) of the figure in `slot` (world). */
const palmOf = (drivers: SeatedDrivers, slot: number, side: 0 | 1): THREE.Vector3 => drivers.mesh.partPoint(slot, side === 0 ? 3 : 5, new THREE.Vector3(side === 0 ? -0.24 : 0.24, 0.72, 0), new THREE.Vector3());

/** How deep (m) the outermost points of both arms of the figure in `slot` are in anything the car draws, from in front of his chest: in the seat behind him, and in anything else (a door, the glass, the dash, the seat ahead). */
function armsIn(car: DeformableCar, drivers: SeatedDrivers, slot: number): { seatBack: number; elsewhere: number } {
  const geo = seatedGeometry();
  const bones = geo.getAttribute(BONES_ATTRIBUTE);
  const shapes = ["position", SHAPE_WOMAN_ATTRIBUTE, SHAPE_PORTLY_ATTRIBUTE].map((name) => geo.getAttribute(name));
  const arms: [bone: number, point: THREE.Vector3][] = [];
  const rest = new THREE.Vector3();
  for (let i = 0; i < bones.count; i++) {
    const bone = bones.getX(i);
    if (bone < 2 || bone > 5) continue;
    for (const shape of shapes) arms.push([bone, drivers.mesh.partPoint(slot, bone, rest.set(shape.getX(i), shape.getY(i), shape.getZ(i)), new THREE.Vector3())]);
  }
  const drawn: THREE.Object3D[] = [];
  car.group.traverseVisible((o) => {
    if (o instanceof THREE.Mesh) drawn.push(o);
  });
  const chest = drivers.mesh.partPoint(slot, 0, new THREE.Vector3(0, 1.2, 0.2), new THREE.Vector3());
  const hips = drivers.mesh.partPoint(slot, 0, joint(5).add(joint(7)).multiplyScalar(0.5), new THREE.Vector3());
  const ray = new THREE.Raycaster();
  const deep = { seatBack: 0, elsewhere: 0 };
  for (const bone of [2, 3, 4, 5]) {
    const points = arms.filter(([of]) => of === bone).map(([, point]) => point);
    for (const [across, up, along] of [[1, 0, 0], [-1, 0, 0], [0, 0, 1], [0, 0, -1], [0, -1, 0], [1, 0, 1], [-1, 0, 1], [1, 0, -1], [-1, 0, -1]] as const) {
      const way = new THREE.Vector3(across, up, along);
      const outermost = points.reduce((best, point) => (point.dot(way) > best.dot(way) ? point : best));
      ray.set(chest, outermost.clone().sub(chest).normalize());
      ray.far = outermost.distanceTo(chest);
      const [hit] = ray.intersectObjects(drawn, false);
      if (hit === undefined) continue;
      const where = hit.point.z < hips.z - 0.1 ? "seatBack" : "elsewhere";
      deep[where] = Math.max(deep[where], ray.far - hit.distance);
    }
  }
  return deep;
}

/** How many of the outermost points of the upper head in `slot` (its crown, and up and to the back, the front and the sides) are cut off from between the front heads by something the car draws outside its cabin, its roof, a pane or a pillar: 0 when the head is in the car. His nape may rest on the parcel shelf. */
function headOutside(car: DeformableCar, drivers: SeatedDrivers, slot: number): number {
  const heads = headPoints(drivers, slot);
  const toCabin = car.interior.matrixWorld.clone().invert();
  const between = drivers.mesh.partPoint(0, HEAD_BONE, new THREE.Vector3(...PARTS[HEAD_BONE]!.c), new THREE.Vector3()).applyMatrix4(toCabin).setX(0).applyMatrix4(car.interior.matrixWorld);
  const shell: THREE.Object3D[] = [];
  car.group.traverseVisible((o) => {
    if (o instanceof THREE.Mesh && !car.interior.getObjectById(o.id)) shell.push(o);
  });
  const ray = new THREE.Raycaster();
  let outside = 0;
  for (const [across, along] of [[0, 0], [1, 0], [-1, 0], [0, 1], [0, -1], [1, -1], [-1, -1]] as const) {
    const way = new THREE.Vector3(across, 1, along);
    const outermost = heads.reduce((best, point) => (point.dot(way) > best.dot(way) ? point : best));
    ray.set(between, outermost.clone().sub(between).normalize());
    ray.far = outermost.distanceTo(between);
    if (ray.intersectObjects(shell, false).length > 0) outside++;
  }
  return outside;
}

describe("given the seated driver's drawn figure", () => {
  const index = Array.from(seatedGeometry().index!.array);
  const bones = seatedGeometry().getAttribute(BONES_ATTRIBUTE);

  test("when the figure is drawn, then every build's figure in it fits a seated driver's triangle budget at once", () => {
    expect(index.length / 3, `${index.length / 3} triangles`).toBeLessThanOrEqual(SEATED_TRIANGLES);
  });

  test("when the figure is drawn, then no vertex rides a thigh or a shin: no leg or foot is drawn", () => {
    const legs = index.filter((v) => bones.getX(v) >= LEFT_LEG || bones.getY(v) >= LEFT_LEG);
    expect(legs.length, `${legs.length} corners on the legs`).toBe(0);
  });
});

describe("given the seated drivers' batch and one car", () => {
  test("when the hook's sight line is cast through its driver, then it passes his drawn body", () => {
    const { mesh } = seated(CAR_STYLES.sedan).drivers;
    const chest = mesh.partPoint(0, 0, new THREE.Vector3(...PARTS[0].c), new THREE.Vector3());
    const line = new THREE.Raycaster(chest.clone().setX(chest.x + 3), new THREE.Vector3(-1, 0, 0));
    const onHisBody: THREE.Intersection[] = [];
    DummyMesh.prototype.raycast.call(mesh, line, onHisBody);
    expect(onHisBody.length, "control: the line goes through his body").toBeGreaterThan(0);
    expect(line.intersectObject(mesh), "hits on his body").toHaveLength(0);
  });

  test("when its driver is in, then one slot is drawn; thrown, past the mid cut (his glass cut) or past the far cut, then none", () => {
    const car = new DeformableCar(paint(), new THREE.Scene(), null, "sedan");
    car.spawn(0, 0, 0);
    car.group.updateMatrixWorld(true);
    let glassCut = false;
    const drivers = new SeatedDrivers(() => glassCut);
    const look = (car: number) => driverLook(1, car);
    drivers.sync([car], look, uniform);
    expect(drivers.mesh.count).toBe(1);
    glassCut = true;
    drivers.sync([car], look, uniform);
    expect(drivers.mesh.count, "cut with the glass at mid distance").toBe(0);
    glassCut = false;
    car.driverOut = "windshield";
    drivers.sync([car], look, uniform);
    expect(drivers.mesh.count, "the thrown driver is the ragdoll now").toBe(0);
    car.driverOut = null;
    car.partSeats[PART_KIND.seatFront]!.layers.disable(0);
    drivers.sync([car], look, uniform);
    expect(drivers.mesh.count, "cut with the cabin").toBe(0);
    drivers.dispose();
  });
});

describe("given the seated drivers' batch and cars the open world says are parked", () => {
  test("when the caller names a car empty, then no driver is drawn in it and the other cars' are", () => {
    const cars = [0, 5].map((x) => {
      const car = new DeformableCar(paint(), new THREE.Scene(), null, "sedan");
      car.spawn(x, 0, 0);
      car.group.updateMatrixWorld(true);
      return car;
    });
    const drivers = new SeatedDrivers(() => false);
    const look = (car: number) => driverLook(1, car);
    drivers.sync(cars, look, uniform, -1, (id) => id === 0);
    expect(drivers.mesh.count, "the second car's driver alone").toBe(1);
    drivers.sync(cars, look, uniform, -1, () => false);
    expect(drivers.mesh.count, "nobody parked").toBe(2);
    drivers.sync(cars, look, uniform);
    expect(drivers.mesh.count, "no caller: every driver in").toBe(2);
    drivers.dispose();
  });
});

describe("given the ice cream truck with its driver in it", () => {
  // mutation: sed -i 's/, place === DRIVER_PLACE.hatch ? atHatch(car) : car.interior.matrixWorld);/);/' src/game/present/seated-drivers.ts
  // mutation: sed -i 's/^const TO_KERB = .*$/const TO_KERB = new THREE.Quaternion();/' src/game/present/seated-drivers.ts
  test("when she sells at the hatch, then her head is in its opening, under its top, and both her hands are over the counter; on her way there she is drawn nowhere, and driving she is at the wheel", () => {
    const car = new DeformableCar(paint(), new THREE.Scene(), null, "pickup");
    car.spawn(3, 5, 0.7);
    car.group.updateMatrixWorld(true);
    const drivers = new SeatedDrivers(() => false);
    const toCar = car.group.matrixWorld.clone().invert();
    const at = (place: number, part: number, rest: THREE.Vector3): THREE.Vector3 => {
      const city = { occupantAt: () => -1, isHeldAt: () => false, lookOf: () => driverLook(1, 0), driverPlace: () => place };
      drivers.sync([car], (c) => driverLook(1, c), uniform, -1, null, null, city, new THREE.Vector3(3, 1.5, 5));
      return drivers.mesh.partPoint(0, part, rest.clone(), new THREE.Vector3()).applyMatrix4(toCar);
    };
    const head = at(DRIVER_PLACE.hatch, HEAD_BONE, new THREE.Vector3(...PARTS[HEAD_BONE]!.c));
    expect(head.x, "her head: behind the wall (m)").toBeGreaterThan(-HATCH.side);
    expect(head.x, "and near the hatch, not deep in the box").toBeLessThan(-0.3);
    expect(head.z, "along the car").toBeCloseTo((HATCH.back + HATCH.front) / 2, 1);
    expect(head.y, "over the counter").toBeGreaterThan(HATCH.low + 0.3);
    expect(head.y, "under the hatch's top").toBeLessThan(HATCH.high - 0.05);
    for (const part of [3, 5]) {
      const [x, y, z] = PARTS[part]!.c;
      const hand = at(DRIVER_PLACE.hatch, part, new THREE.Vector3(x, y - 0.17, z));
      expect(hand.x, "a hand is out toward the kerb").toBeLessThan(-HATCH.side + 0.1);
      expect(hand.y, "and over the counter").toBeGreaterThan(HATCH.low);
    }
    at(DRIVER_PLACE.between, 0, new THREE.Vector3());
    expect(drivers.mesh.count, "figures while she climbs through").toBe(0);
    expect(at(DRIVER_PLACE.wheel, HEAD_BONE, new THREE.Vector3(...PARTS[HEAD_BONE]!.c)).z, "driving: her head is in the cab").toBeGreaterThan(-0.6);
    drivers.dispose();
  });
});

describe("given a car of the open world's with one of the city's at its wheel, one beside her and one behind", () => {
  const CHILD = 72;
  /** Who sits in the only car: residents 70, 71 and the child 72, the seat behind the driver empty. */
  const inSeat = [70, 71, -1, CHILD];
  const CHILD_AGE = 4;
  const CHILD_SIZE = STATURE_OF_AGE[CHILD_AGE]!;
  const looks = new Map<number, DriverLook>(inSeat.map((resident) => [resident, { ...driverLook(3, resident), age: resident === CHILD ? CHILD_AGE : 35 }]));
  const city = { occupantAt: (car: number, seat: number) => (car === 0 ? inSeat[seat]! : -1), isHeldAt: () => false, lookOf: (resident: number) => looks.get(resident)! };

  // mutation: sed -i 's/^    if (city !== null \&\& eye !== null) s = this.passengers(s, cars, city, eye);/    void city;/' src/game/present/seated-drivers.ts
  test("when the camera is 20 m off, then all three are drawn, each passenger on her own seat; from 50 m the driver alone, and in a wreck whose driver was thrown the two others", () => {
    const car = new DeformableCar(paint(), new THREE.Scene(), null, "sedan");
    car.spawn(0, 0, 0);
    car.group.updateMatrixWorld(true);
    const drivers = new SeatedDrivers(() => false);
    const from = (metres: number): number => {
      drivers.sync([car], (at) => driverLook(1, at), uniform, -1, null, null, city, new THREE.Vector3(metres, 1.5, 0));
      return drivers.mesh.count;
    };
    expect(from(20), "figures from 20 m").toBe(3);
    const toCabin = car.interior.matrixWorld.clone().invert();
    // The hips say which seat she is on: a child's chest leans back less far from them than a grown-up's.
    const { front, rear } = CAR_STYLES.sedan.seats;
    expect(front[2] - rear![1], "control: the bench is behind the front seats (m)").toBeGreaterThan(0.4);
    // The bench is 5 cm narrower a side than the front row.
    for (const [slot, who, across, along] of [[0, "the driver", front[0], front[2]], [1, "beside her", -front[0], front[2]], [2, "the child on the bench, on the far side", 0.05 - front[0], rear![1]]] as const) {
      const hips = drivers.mesh.partPoint(slot, 0, joint(5).add(joint(7)).multiplyScalar(0.5), new THREE.Vector3()).applyMatrix4(toCabin);
      expect(hips.x, `${who}: across the car (m)`).toBeCloseTo(across, 2);
      expect(hips.z, `${who}: along the car (m)`).toBeCloseTo(along, 2);
    }
    expect(from(50), "figures from 50 m").toBe(1);
    car.driverOut = "windshield";
    expect(from(20), "the driver thrown").toBe(2);
    drivers.dispose();
  });

  // mutation: sed -i 's/^  const build = young ? (look.woman ? BUILD.GIRL : BUILD.MAN) : grownBuild;/  const build = grownBuild;/' src/game/present/dummy-dress.ts
  test("when a woman's look sits behind, then she has a girl's body at 4 and at 17 and a woman's at 18", () => {
    const car = new DeformableCar(paint(), new THREE.Scene(), null, "sedan");
    car.spawn(0, 0, 0);
    car.group.updateMatrixWorld(true);
    const drivers = new SeatedDrivers(() => false);
    const kept = looks.get(CHILD)!;
    for (const [age, build] of [[CHILD_AGE, BUILD.GIRL], [17, BUILD.GIRL], [18, BUILD.WOMAN]] as const) {
      looks.set(CHILD, { ...kept, woman: true, age });
      drivers.sync([car], (at) => driverLook(1, at), uniform, -1, null, null, city, new THREE.Vector3(5, 1.5, 0));
      expect(drivers.mesh["flagsOf"](2) & EVERY_BUILD, `at ${age}`).toBe(build);
    }
    looks.set(CHILD, kept);
    drivers.dispose();
  });

  // mutation: sed -i '/^    this.mesh.sizeAbout(s, _p.x, _p.y, _p.z);/d' src/game/present/seated-drivers.ts
  test("when one of them is a child, then she is drawn as small as she is on foot, sat on a booster on the same cushion, and a grown-up who sits there after her is not", () => {
    const car = new DeformableCar(paint(), new THREE.Scene(), null, "sedan");
    car.spawn(0, 0, 0);
    car.group.updateMatrixWorld(true);
    const drivers = new SeatedDrivers(() => false);
    const sync = (): void => drivers.sync([car], (at) => driverLook(1, at), uniform, -1, null, null, city, new THREE.Vector3(5, 1.5, 0));
    /** The third figure's size, and the height (m) its hip joint is drawn at. */
    const third = (): { size: number; hip: number } => ({ size: drivers.mesh.instanceMatrix.array[2 * 16]!, hip: drivers.mesh.partPoint(2, 0, joint(5), new THREE.Vector3()).y });
    sync();
    const child = third();
    inSeat[3] = 73;
    looks.set(73, driverLook(3, 73));
    sync();
    const grown = third();
    inSeat[3] = CHILD;
    expect(CHILD_SIZE, "control: a four-year-old is far from grown").toBeLessThan(0.7);
    expect(child.size, "the child's size").toBeCloseTo(CHILD_SIZE, 5);
    expect(grown.size, "the grown-up's after her").toBe(1);
    // The hip joint is 7.5 cm over the cushion on a grown-up, her share of that on her, and the booster is 12 cm high.
    const cushion = new THREE.Vector3(0, CAR_STYLES.sedan.seats.rear![0] - 0.075, 0).applyMatrix4(car.interior.matrixWorld).y;
    expect(child.hip - cushion, "her hip is this far over the cushion (m)").toBeCloseTo(CHILD_SIZE * 0.075 + 0.12, 2);
    expect(grown.hip - cushion, "a grown-up's (m)").toBeLessThan(0.08);
    drivers.dispose();
  });
});

describe("given a car of every body with somebody in each seat but the driver's", () => {
  /** `id`'s car at rest with somebody `age` years old in every seat but the driver's, from slot 1 on: residents from `first` + 1 on. */
  const withPassengers = (id: (typeof CAR_STYLE_IDS)[number], age: number, first = 60, { car } = seated(CAR_STYLES[id])): { car: DeformableCar; drivers: SeatedDrivers } => {
    const drivers = new SeatedDrivers(() => false);
    const city = { occupantAt: (_car: number, seat: number) => first + seat, isHeldAt: () => false, lookOf: (resident: number) => ({ ...driverLook(3, resident), age }) };
    drivers.sync([car], (at) => driverLook(1, at), uniform, -1, null, null, city, new THREE.Vector3(3, 1.5, 0));
    expect(drivers.mesh.count, "control: every seat is taken").toBe(seatCount(CAR_STYLES[id]));
    return { car, drivers };
  };
  const GROWN = 35;
  /** A child of four is about 1.05 m tall: on a booster the top of her skull is over the window sill (at least this far, m; her hair comes on top), her eyes are not. */
  const CHILD = 4;
  const SEEN = 0.01;
  /** The most (m) a resting arm sinks into the padding behind it. */
  const PADDING = 0.06;

  // mutation: sed -i 's/Math.max(0, benchPlace(style).over)/benchPlace(style).over/' src/game/present/seated-drivers.ts
  test("when the wagon's roof is pressed down on those on its bench, then they slide down and their hands still rest on their thighs, not in them", () => {
    const crushed = carInState("loaded", "wagon", STYLE_CLASS.wagon);
    flattenRoof(crushed, 0.45, 0, 0, 0.15);
    crushed.updateSkin();
    const { car, drivers } = withPassengers("wagon", GROWN, 60, { ...seated(CAR_STYLES.wagon), car: crushed });
    const toCabin = car.interior.matrixWorld.clone().invert();
    for (let slot = 2; slot < drivers.mesh.count; slot++) {
      const hip = drivers.mesh.partPoint(slot, 0, new THREE.Vector3(JOINTS[5]![2], JOINTS[5]![3], JOINTS[5]![4]), new THREE.Vector3()).applyMatrix4(toCabin);
      expect(seatHip(CAR_STYLES.wagon, slot, { x: 0, y: 0, z: 0 }).y - hip.y, `control: seat ${slot} has slid down (m)`).toBeGreaterThan(0.1);
      for (const side of [0, 1] as const) expect(palmOf(drivers, slot, side).applyMatrix4(toCabin).y - hip.y, `seat ${slot}: a palm over his hip (m)`).toBeGreaterThan(0.07);
    }
    drivers.dispose();
  });

  for (const id of CAR_STYLE_IDS) {
    // mutation: sed -i 's/^    if (isOnBench) drop.down = (this.settled \* slid) \/ size;/    void slid;/' src/game/present/seated-drivers.ts
    // mutation: sed -i 's/bench === null ? -driverSeat(style).recline : -bench.lean;/-driverSeat(style).recline;/' src/game/vehicle/seat-body.ts
    // mutation: sed -i 's/^const BENCH_INBOARD = 0.05;/const BENCH_INBOARD = 0;/' src/game/vehicle/car-seats.ts
    test(`when grown-ups sit in the ${id}, then every build's crown, cap and hair stand at least ${ROOF_CLEAR * 100} cm under the drawn roof's inner face, on the bench too: none through the roof or the back glass`, () => {
      const { car, drivers } = withPassengers(id, GROWN);
      for (let slot = 1; slot < drivers.mesh.count; slot++) {
        expect(headRoom(car, drivers, slot).underRoof, `seat ${slot}: his head under the drawn roof (m)`).toBeGreaterThanOrEqual(ROOF_CLEAR);
        expect(headOutside(car, drivers, slot), `seat ${slot}: points of his head outside the car`).toBe(0);
      }
      drivers.dispose();
    });

    // mutation: sed -i 's/^const restingArms = (who: number): number => (who % 2 === 0 ? ARMS.thighs : ARMS.lap);/const restingArms = (who: number): number => (who < 0 ? ARMS.lap : ARMS.wheel);/' src/game/present/seated-drivers.ts
    // mutation: sed -i 's/^  return at.setY(at.y + sunk);/  return at;/' src/game/present/seated-drivers.ts
    // mutation: sed -i 's/^    const isSunk = slid > 0 \&\& slid > benchPlace(car.style).over \/ 2;/    const isSunk = isOnBench;/' src/game/present/seated-drivers.ts
    // mutation: sed -i 's/^const RESTING_POLE = \[0.8, -1, -0.1\] as const;/const RESTING_POLE = [0, -1, -0.5] as const;/' src/game/present/seated-drivers.ts
    test(`when grown-ups and then children of four sit in the ${id}, then nobody but the driver holds a wheel: each one's hands rest over his own seat, ahead of him, on his thighs or folded, and no arm is in a door, a pane, the dash or the seat ahead`, () => {
      const apart = new Set<string>();
      for (const age of [GROWN, CHILD]) {
        for (const first of [60, 61]) {
          const { car, drivers } = withPassengers(id, age, first);
          const { toCabin } = seated(CAR_STYLES[id]);
          for (let slot = 1; slot < drivers.mesh.count; slot++) {
            const who = `${age} years, seat ${slot}, resident ${first + slot}`;
            const hip = seatHip(CAR_STYLES[id], slot, { x: 0, y: 0, z: 0 });
            const palms = ([0, 1] as const).map((side) => palmOf(drivers, slot, side).applyMatrix4(toCabin));
            for (const palm of palms) {
              // A driver's hands are 0.23 to 0.30 m over his hip.
              expect(palm.y - hip.y, `${who}: a palm over the height of his seat's hip (m)`).toBeGreaterThan(0.07);
              expect(palm.y - hip.y, `${who}: a palm over the height of his seat's hip (m)`).toBeLessThan(0.2);
              expect(palm.z - hip.z, `${who}: a palm ahead of his seat's hip (m)`).toBeGreaterThan(0.1);
              expect(Math.abs(palm.x - hip.x), `${who}: a palm to the side of his middle (m)`).toBeLessThan(0.15);
            }
            apart.add(palms[0]!.distanceTo(palms[1]!) < 0.1 ? "folded" : "on his thighs");
            const { seatBack, elsewhere } = armsIn(car, drivers, slot);
            expect(elsewhere, `${who}: an arm in the car's side, glass, dash or the seat ahead (m)`).toBe(0);
            expect(seatBack, `${who}: an arm in the padding behind him (m)`).toBeLessThan(PADDING);
          }
          drivers.dispose();
        }
      }
      expect(apart.size, "ways to hold the hands").toBe(2);
    });

    // mutation: sed -i 's/^const BOOSTER = { under: 0\.75, high: 0\.12 } as const;/const BOOSTER = { under: 0.75, high: 0 } as const;/' src/game/vehicle/seat-body.ts
    test(`when children of four sit in the ${id}, then the top of each one's head shows over the window sill, and it is under the roof`, () => {
      const { car, drivers } = withPassengers(id, CHILD);
      const { toCabin } = seated(CAR_STYLES[id]);
      const [, height] = PARTS[HEAD_BONE]!.h;
      for (let slot = 1; slot < drivers.mesh.count; slot++) {
        const crown = drivers.mesh.partPoint(slot, HEAD_BONE, new THREE.Vector3(...PARTS[HEAD_BONE]!.c).add(new THREE.Vector3(0, height, 0)), new THREE.Vector3()).applyMatrix4(toCabin);
        expect(crown.y - sampleSlice(crown.z, CAR_STYLES[id].profile).yBelt, `seat ${slot}: her head over the sill (m)`).toBeGreaterThan(SEEN);
        expect(headRoom(car, drivers, slot).underRoof, `seat ${slot}: under the drawn roof (m)`).toBeGreaterThanOrEqual(ROOF_CLEAR);
      }
      drivers.dispose();
    });
  }
});

describe("given a patrol car with somebody under arrest on its bench and somebody free beside the driver", () => {
  // mutation: sed -i 's/city.isHeldAt(c, seat) ? ARMS.cuffed : restingArms(resident)/restingArms(resident)/' src/game/present/seated-drivers.ts
  test("when they are drawn, then her hands are together behind her back, and the other's are ahead of him", () => {
    const { car } = seated(CAR_STYLES.police);
    const drivers = new SeatedDrivers(() => false);
    const inSeat = [-1, 60, -1, 61];
    const city = { occupantAt: (_car: number, seat: number) => inSeat[seat]!, isHeldAt: (_car: number, seat: number) => seat === 3, lookOf: (resident: number) => driverLook(3, resident) };
    drivers.sync([car], (at) => driverLook(1, at), uniform, -1, null, null, city, new THREE.Vector3(3, 1.5, 0));
    /** How far (m) the palms of the figure in `slot` are ahead of its torso's middle line (below 0: behind it). */
    const ahead = (slot: number): number[] => {
      const middle = drivers.mesh.partPoint(slot, 0, new THREE.Vector3(0, 1.1, 0), new THREE.Vector3());
      const forward = drivers.mesh.partPoint(slot, 0, new THREE.Vector3(0, 1.1, 1), new THREE.Vector3()).sub(middle);
      return ([0, 1] as const).map((side) => palmOf(drivers, slot, side).sub(middle).dot(forward));
    };
    for (const palm of ahead(2)) expect(palm, "her palm, ahead of her middle (m)").toBeLessThan(-0.1);
    expect(palmOf(drivers, 2, 0).distanceTo(palmOf(drivers, 2, 1)), "her palms apart (m)").toBeLessThan(0.15);
    for (const palm of ahead(1)) expect(palm, "his palm, ahead of his middle (m)").toBeGreaterThan(0.1);
    drivers.dispose();
  });
});

describe("given the seated drivers' batch and two cars", () => {
  test("when the first car's driver is thrown, then the other's is drawn alone: the draw holds one figure, none for the empty seat", () => {
    const cars = [0, 5].map((x) => {
      const car = new DeformableCar(paint(), new THREE.Scene(), null, "sedan");
      car.spawn(x, 0, 0);
      car.group.updateMatrixWorld(true);
      return car;
    });
    const drivers = new SeatedDrivers(() => false);
    const look = (car: number) => driverLook(1, car);
    drivers.sync(cars, look, uniform);
    expect(drivers.mesh.count).toBe(2);
    cars[0]!.driverOut = "windshield";
    drivers.sync(cars, look, uniform);
    expect(drivers.mesh.count, "the thrown driver's slot is still drawn").toBe(1);
    drivers.dispose();
  });
});

describe("given a long-haired woman at the wheel in a storm", () => {
  // mutation: sed -i '/^    this.mesh.outdoors = false;/d' src/game/present/seated-drivers.ts
  test("when the wind blows at 12 m/s outside, then her hair hangs as it does in still air: the car is round her", () => {
    const car = new DeformableCar(paint(), new THREE.Scene(), null, "sedan");
    car.spawn(0, 0, 0);
    car.group.updateMatrixWorld(true);
    const her: DriverLook = { woman: true, shirt: 0x7b4fa6, pants: 0x2b3d66, hair: 0xb5532a, hat: null, mustache: false };
    /** Where her hair hangs (m off its upright shape, torso's frame) after a second of `wind` m/s, in the drivers' own mesh; `open`: as if she sat outdoors. */
    const hairIn = (wind: number, open = false): THREE.Vector3 => {
      const drivers = new SeatedDrivers(() => false);
      drivers.sync([car], () => her, uniform);
      if (open) drivers.mesh.outdoors = true;
      FIGURE_TIME.eye.copy(car.group.position);
      FIGURE_TIME.wind.set(wind, 0);
      for (let n = 0; n < FRAME_HZ; n++) drivers.mesh.jiggle(1 / FRAME_HZ);
      FIGURE_TIME.wind.set(0, 0);
      const lag = new THREE.Vector3().fromArray(drivers.mesh["rows"], (ORBS_AT + SITE.HAIR) * 4);
      drivers.dispose();
      return lag;
    };
    const still = hairIn(0);
    expect(hairIn(12, true).distanceTo(still), "control: sat outdoors the wind moves it (m)").toBeGreaterThan(0.02);
    expect(hairIn(12).distanceTo(still), "in the car (m)").toBe(0);
  });
});

describe("given the seated drivers' batch and two cars, one of whose players has walked off", () => {
  test("when the first car is named as the one left on foot, then its driver is not drawn and the other's is, and with none named both are", () => {
    const cars = [0, 5].map((x) => {
      const car = new DeformableCar(paint(), new THREE.Scene(), null, "sedan");
      car.spawn(x, 0, 0);
      car.group.updateMatrixWorld(true);
      return car;
    });
    const drivers = new SeatedDrivers(() => false);
    const look = (car: number) => driverLook(1, car);
    drivers.sync(cars, look, uniform, 0);
    expect(drivers.mesh.count, "the other car's driver alone").toBe(1);
    drivers.sync(cars, look, uniform);
    expect(drivers.mesh.count, "both with none named").toBe(2);
    expect(cars[0]!.driverOut, "and nothing is written to the car").toBe(null);
    drivers.dispose();
  });
});

describe("given the seated drivers fed by the ragdoll system's driver looks", () => {
  test("when the seated drivers are redrawn twice with nothing changed, then each car's driver look is the same object, and a new look seed rebuilds it", () => {
    const car = new DeformableCar(paint(), new THREE.Scene(), null, "sedan");
    car.spawn(0, 0, 0);
    car.group.updateMatrixWorld(true);
    const ragdolls = new RagdollSystem(new THREE.Scene(), () => {}, () => {});
    const drivers = new SeatedDrivers(() => false);
    const seen: DriverLook[] = [];
    const look = (c: number) => {
      const l = ragdolls.carDriverLook(c);
      seen.push(l);
      return l;
    };
    const tag = (l: DriverLook) => `${l.woman}/${l.shirt}/${l.hair}`;
    let other = 2;
    while (tag(driverLook(other, 0)) === tag(driverLook(1, 0))) other++;
    ragdolls.lookSeed = 1;
    drivers.sync([car], look, uniform);
    drivers.sync([car], look, uniform);
    expect(seen.length, "each sync asked for the one shown car's look").toBe(2);
    expect(seen[0], "the same look object while nothing changed").toBe(seen[1]);
    expect(tag(seen[0]!), "the look of seed 1").toBe(tag(driverLook(1, 0)));
    ragdolls.lookSeed = other;
    drivers.sync([car], look, uniform);
    expect(seen[2], "a new seed rebuilds the look").not.toBe(seen[0]);
    expect(tag(seen[2]!), "the look of the new seed").toBe(tag(driverLook(other, 0)));
    drivers.dispose();
  });
});
