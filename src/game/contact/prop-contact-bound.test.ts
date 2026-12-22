import * as THREE from "three";
import { describe, expect, it, vi } from "vitest";
import { solidsOf, type PropCollider } from "../world/placements.ts";
import { makeCar } from "../vehicle/ground-probe.test-util.ts";
import { VEHICLE_CLASS_IDS } from "../vehicle/vehicle-classes.ts";
import { cageLift, centreY } from "../vehicle/car-cage-rig.ts";
import { propContact, type PropHits } from "./prop-contact.ts";
import { FINE_HZ } from "../kernel/constants.ts";
import type { DeformableCar } from "../vehicle/car.ts";

/** [yaw, pitch, roll] in degrees: level, nose down, on its side, on its roof, tumbling. */
const POSES = [
  [0, 0, 0],
  [37, 0, 0],
  [90, 25, 0],
  [0, 0, 90],
  [123, 0, 180],
  [61, -50, 70],
] as const;
const RAD = Math.PI / 180;
const NO_HITS: PropHits = { knock: () => {}, fx: () => {}, wall: () => {} };

function pose(car: ReturnType<typeof makeCar>, [yaw, pitch, roll]: readonly [number, number, number]): void {
  car.spawnFacing(0, 0, yaw * RAD, 0);
  car.group.quaternion.setFromEuler(new THREE.Euler(pitch * RAD, yaw * RAD, roll * RAD, "YXZ"));
  car.group.updateMatrixWorld(true);
  car.refreshBasis();
}

/**
 * The radii (m) `propContact` asks the prism query for `car`: first the bound's, then, once a prism is in it, the measured reach's (both
 * plus the same door margin). The one prism stands at the car's middle, far above any body, so it is found and never touched.
 */
function queriedRadii(car: ReturnType<typeof makeCar>): number[] {
  const pos = car.group.position;
  const high: PropCollider = { index: 0, prefab: "lamp", body: "solid", x: pos.x, z: pos.z, yaw: 0, kind: "circle", r: 0.1, hx: 0.1, hz: 0.1, mass: 0, base: 100, top: 101, ends: 3 };
  const solids = solidsOf([], [high]);
  const near = vi.spyOn(solids, "prismsNear");
  propContact(car, 0, solids, new Uint8Array(0), NO_HITS, 1 / FINE_HZ);
  return near.mock.calls.map((c) => c[2]);
}

describe("given each class of car posed level, pitched, on its side, on its roof and tumbling", () => {
  for (const cls of VEHICLE_CLASS_IDS) {
    it(`when the ${cls}'s footprint is measured, then the bound the prism query is asked first never falls short of its reach`, () => {
      const car = makeCar(cls);
      for (const p of POSES) {
        pose(car, p);
        const [bound, reach = NaN] = queriedRadii(car);
        expect(bound, `${cls} at ${p.join("/")}`).toBeGreaterThanOrEqual(reach);
      }
    });
  }
});

/** The height (m) at which the sparks start when a sedan, its origin at `y` and rolled `roll` degrees, runs its flank into a wall `wallHeight` m tall standing on `road`. */
function sparkHeight(road: number, y: number, roll: number, wallHeight = 4.4): number {
  const car = makeCar("sedan");
  pose(car, [0, 0, roll]);
  car.group.position.y = y;
  car.group.updateMatrixWorld(true);
  car.velocity.set(-3, 0, 0);
  const face = car.cage.fields.planBox[0]! + 0.03;
  const wall: PropCollider = { index: 0, prefab: null, body: "solid", x: face - 0.2, z: 0, yaw: 0, kind: "box", r: 20, hx: 0.2, hz: 20, mass: 0, base: road, top: road + wallHeight, ends: 3 };
  let height = NaN;
  const hits: PropHits = { knock: () => {}, fx: (at) => void (height = at.y), wall: () => {} };
  propContact(car, 0, solidsOf([], [wall]), new Uint8Array(1), hits, 1 / FINE_HZ);
  return height;
}

describe("given a sedan running its flank into a wall at 3 m/s", () => {
  const roads = [
    { it: "when the road is flat ground, then the hit sparks 0.5 m up", road: 0, expectedHeight: 0.5 },
    { it: "when the road is 10 m up, then the hit sparks 0.5 m over that road", road: 10, expectedHeight: 10.5 },
  ] as const;
  for (const { it: title, road, expectedHeight } of roads) {
    it(title, () => expect(sparkHeight(road, road, 0), "the sparks' height (m)").toBeCloseTo(expectedHeight, 6));
  }

  it("when it hops into a 0.8 m wall with its origin 0.45 m up, then the hit sparks on the wall, not in the air over it", () => {
    const height = sparkHeight(0, 0.45, 0, 0.8);
    expect(height, "over the car's origin").toBeGreaterThan(0.45);
    expect(height, "under the wall's top").toBeLessThan(0.8);
  });

  it("when it lies on its roof with its origin 1.4 m up, then the hit sparks at its body, between the road and its origin", () => {
    const height = sparkHeight(0, 1.4, 180);
    expect(height, "over the road").toBeGreaterThan(0.2);
    expect(height, "under the origin, its highest part").toBeLessThan(1.2);
  });
});

describe("given a wreck with one of its masses flung 5 m out of the body", () => {
  it("when the footprint is measured, then the bound reaches that mass too", () => {
    const car = makeCar("sedan");
    pose(car, POSES[1]);
    car.deform.armMasses(car.group, car.velocity, car.angular);
    const flung = car.deform.masses.find((m) => !m.hub)!;
    flung.world.x += 5;
    const [bound, reach = NaN] = queriedRadii(car);
    expect(reach).toBeGreaterThan(5);
    expect(bound).toBeGreaterThanOrEqual(reach);
  });
});

/** How far (rad) a climbing car's nose is up, its speed (m/s) at the wall, and how far (m) its drawn body is still short of it. */
const NOSE_UP = 20 * RAD;
const CLIMB_MPS = 25;
const SHORT_OF = 0.12;
/** How deep (m) in a solid by its footprint a whole car was bounced off it (`wallBounce`'s `WALL_HOLD`). */
const BOUNCED_AT = 0.4;

describe("given a whole car of each class nose up 20 degrees, driving at a wall its drawn body is still 12 cm short of", () => {
  it("when it is met, then the wall leaves its speed and its place alone: a monster's untilted plan box, over 0.4 m in the wall, bounces nothing", () => {
    for (const cls of VEHICLE_CLASS_IDS) {
      const car = makeCar(cls);
      car.spawnFacing(0, 0, 0, 0);
      car.group.rotation.set(-NOSE_UP, 0, 0, "YXZ");
      car.group.updateMatrixWorld(true);
      car.refreshBasis();
      car.velocity.set(0, 0, CLIMB_MPS);
      const { pos, planBox } = car.cage.fields;
      const lift = cageLift(car);
      let nose = -Infinity;
      for (let k = 0; k < car.cage.style.vertexCount; k++) nose = Math.max(nose, new THREE.Vector3(pos[k * 3]!, pos[k * 3 + 1]! + lift, pos[k * 3 + 2]!).applyMatrix4(car.group.matrixWorld).z);
      const face = nose + SHORT_OF;
      if (cls === "monster") expect(planBox[3]! - face, "control: how deep the untilted plan box stands in the wall (m)").toBeGreaterThan(BOUNCED_AT);
      const wall: PropCollider = { index: 0, prefab: null, body: "solid", x: 0, z: face + 0.5, yaw: 0, kind: "box", r: 8.1, hx: 8, hz: 0.5, mass: 0, base: -3, top: 12, ends: 3 };
      propContact(car, 0, solidsOf([], [wall]), new Uint8Array(1), NO_HITS, 1 / FINE_HZ);
      expect(car.velocity.z, `${cls}: its speed at the wall`).toBe(CLIMB_MPS);
      expect(car.group.position.z, `${cls}: its place`).toBe(0);
      expect(car.crashed, `${cls}: a crash started`).toBe(false);
    }
  });
});

/** How far (m) the parts of the wreck's right flank stand in from its drawn skin. */
const FLANK_HOLLOW = 0.15;

describe("given a wreck at rest between two slabs, its right flank's parts pushed in from its skin: a mass of its left flank 1 cm in the one, only its drawn right flank in the other", () => {
  /** The car and the two slabs: `held` has masses on its face, `bare` none. */
  function between(): { car: DeformableCar; held: PropCollider; bare: PropCollider } {
    const car = makeCar("sedan");
    pose(car, POSES[0]);
    car.crashed = true;
    car.deform.armMasses(car.group, car.velocity, car.angular);
    const masses = car.deform.masses.filter((m) => m.dynamic && !m.hub);
    const drawnRight = car.group.position.x + car.cage.fields.planBox[1]!;
    for (const m of masses) m.world.x = Math.min(m.world.x, drawnRight - FLANK_HOLLOW - m.radius * 0.5);
    const left = Math.min(...masses.map((m) => m.world.x - m.radius * 0.5));
    const right = Math.max(...masses.map((m) => m.world.x + m.radius * 0.5));
    expect(drawnRight - right, "control: how far the drawn flank stands past the masses (m)").toBeGreaterThan(0.05);
    const slab = (index: number, x: number): PropCollider => ({ index, prefab: null, body: "solid", x, z: 0, yaw: 0, kind: "box", r: 3.1, hx: 0.5, hz: 3, mass: 0, base: 0, top: 3, ends: 3 });
    return { car, held: slab(0, left + 0.01 - 0.5), bare: slab(1, (right + drawnRight) / 2 + 0.5) };
  }

  /** How many masses the wreck counts on a face after one pass over `pick`'s slabs in their order. */
  function counted(pick: (held: PropCollider, bare: PropCollider) => PropCollider[]): number {
    const { car, held, bare } = between();
    car.deform.faceContacts = 0;
    propContact(car, 0, solidsOf([], pick(held, bare)), new Uint8Array(2), NO_HITS, 1 / FINE_HZ);
    return car.deform.faceContacts;
  }

  it("when it meets them in either order, then it counts the masses on the first slab both times", () => {
    expect(counted((_held, bare) => [bare]), "control: the second slab alone holds none").toBe(0);
    expect(counted((held) => [held]), "control: the first slab alone holds some").toBeGreaterThan(0);
    expect(counted((held, bare) => [held, bare]), "the holding slab listed first").toBeGreaterThan(0);
    expect(counted((held, bare) => [bare, held]), "the holding slab listed last").toBeGreaterThan(0);
  });
});

/** How deep (m) the car's left-most corner stands in the first wall, and how far right of the car's middle the second one stands: the first wall's push carries the car past it. */
const PUSHED = 0.3;
const SECOND_AT = 0.1;

describe("given a level sedan at rest, yawed 45 degrees to two long walls, a corner 0.3 m in the first and the second, a thin one, 0.1 m right of its middle", () => {
  it("when it meets both in one slice, then the second pushes it on to the right, where the first has put its centre, not back through the first", () => {
    const car = makeCar("sedan");
    // Square to the walls the car's own flank axis would clear the second one by its footprint's middle; at 45 degrees only the wall's axis can win.
    pose(car, [45, 0, 0]);
    const plan = car.cage.fields.planBox;
    const corner = (plan[0]! + plan[2]!) * Math.SQRT1_2;
    const wall = (index: number, x: number, hx: number): PropCollider => ({ index, prefab: null, body: "solid", x, z: 0, yaw: 0, kind: "box", r: 20, hx, hz: 20, mass: 0, base: 0, top: 4.4, ends: 3 });
    const met: { id: number; nx: number }[] = [];
    const hits: PropHits = { knock: () => {}, fx: () => {}, wall: (id, _car, _closing, _x, _z, nx) => void met.push({ id, nx }) };
    propContact(car, 0, solidsOf([], [wall(0, corner + PUSHED - 0.5, 0.5), wall(1, SECOND_AT, 0.04)]), new Uint8Array(2), hits, 1 / FINE_HZ);
    expect(met.map((m) => m.id), "control: the first wall is met first").toEqual([0, 1]);
    expect(met[0]!.nx, "control: the first wall pushes right").toBe(1);
    expect(met[1]!.nx, "the second pushes right too").toBe(1);
  });
});

describe("given an intact sedan leaning 30 degrees, yawed 45 degrees to a long thin wall that stands between its origin and its centre of mass", () => {
  it("when it is met, then the wall pushes it to the side its centre of mass is on, not its origin", () => {
    const car = makeCar("sedan");
    pose(car, [45, 0, -30]);
    const up = new THREE.Vector3(0, 1, 0).applyQuaternion(car.group.quaternion);
    const com = up.x * centreY(car);
    // Origin at x 0, centre of mass at `com`: the wall's midplane halfway, its length (hz) far past the footprint so only the wall's own axis can win.
    expect(Math.abs(com), "the lean puts the centre of mass off the origin in plan").toBeGreaterThan(0.1);
    const wall: PropCollider = { index: 0, prefab: null, body: "solid", x: com / 2, z: 0, yaw: 0, kind: "box", r: 20, hx: 0.04, hz: 20, mass: 0, base: 0, top: 4.4, ends: 3 };
    let nx = NaN;
    const hits: PropHits = { knock: () => {}, fx: () => {}, wall: (_i, _car, _closing, _x, _z, hitNx) => (nx = hitNx) };
    propContact(car, 0, solidsOf([], [wall]), new Uint8Array(1), hits, 1 / FINE_HZ);
    expect(nx, "the wall's push points to the centre of mass's side").toBe(Math.sign(com));
  });
});
