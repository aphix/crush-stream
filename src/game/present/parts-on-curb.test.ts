import * as THREE from "three";
import { afterEach, describe, expect, it } from "vitest";
import { carWithLoose } from "../contact/loose-body.test-util.ts";
import { must } from "../kernel/must.test-util.ts";
import type { DeformableCar } from "../vehicle/car.ts";
import type { LooseBody } from "../vehicle/car-core.ts";
import { LOOSE_BODIES } from "../vehicle/part-state.ts";
import { PREFABS } from "../world/catalog.ts";
import { PREFAB } from "../world/constants.ts";
import { setGround } from "../world/ground.ts";
import { DrawnFloor } from "./civilian-pose.ts";
import { PartsOnCurb } from "./parts-on-curb.ts";
import { ROAD_LIFT } from "./track-mesh.ts";

const [, SLAB] = PREFABS[PREFAB.sidewalk].size;
/** A road 10 m wide along z, a sidewalk from its edge at x = 5 to x = 9.8, and flat ground beyond. */
const CURB = 5;
const slab = { prefab: PREFAB.sidewalk, x: 7.4, y: 0, z: 0, yaw: 0, sx: 2, sy: 1, sz: 4 };
const floor = new DrawnFloor([slab], { halfX: 20, halfZ: 20, streetX: [0], streetZ: [], carriageway: 2 * CURB });
const ON = { slab: 7.4, road: 0, grass: 14 } as const;

const corners = ({ shape, object }: LooseBody): THREE.Vector3[] =>
  Array.from({ length: shape.count }, (_, k) => new THREE.Vector3().fromArray(shape.points, 3 * k).add(shape.centre).applyQuaternion(object.quaternion).add(object.position));
const lowest = (body: LooseBody): number => Math.min(...corners(body).map(({ y }) => y));

/** A car's door or wheel lying on the flat ground, its middle over (x, 0), `up` m over it. */
function lying(off: "doorL" | "wheel", x: number, up = 0): { cars: DeformableCar[]; body: LooseBody } {
  const { car } = carWithLoose(-15, 0, off);
  const body = Array.from({ length: LOOSE_BODIES }, (_, b) => car.looseBody(b)).find((loose) => loose !== null);
  must(body !== undefined && body !== null, "loose");
  // Flat on its broad side.
  body.object.rotation.set(0, 0, Math.PI / 2);
  const { object, shape } = body;
  object.position.set(x, 0, 0).sub(shape.centre.clone().applyQuaternion(object.quaternion));
  object.position.y += up - lowest(body);
  return { cars: [car], body };
}

afterEach(() => setGround(null));

describe("given a torn door or a popped wheel lying where the sim has the ground, under a sidewalk drawn proud of it", () => {
  // mutation: sed -i 's/^    object.position.y += _lift\[0\]!;/    void object;/' src/game/present/parts-on-curb.ts
  it("when the picture borrows it, then it lies on what is drawn there: the sidewalk's top, the road's, the bare ground", () => {
    for (const off of ["doorL", "wheel"] as const) {
      for (const [x, top] of [[ON.slab, SLAB], [ON.road, ROAD_LIFT], [ON.grass, 0]] as const) {
        const { cars, body } = lying(off, x);
        const parts = new PartsOnCurb();
        parts.lend(cars, floor);
        expect(lowest(body), `${off} at x ${x}`).toBeCloseTo(top, 4);
      }
    }
  });

  // mutation: sed -i 's/^const EDGE = 0.125;/const EDGE = 0;/' src/game/present/parts-on-curb.ts
  it("when it lies across the curb, then no point of it over the sidewalk is under the sidewalk's top", () => {
    for (let x = CURB - 0.7; x <= CURB + 0.7; x += 0.05) {
      const { cars, body } = lying("doorL", x);
      new PartsOnCurb().lend(cars, floor);
      const sunk = corners(body).filter((point) => point.x > CURB && point.y < SLAB - 1e-4);
      expect(sunk.length, `points in the slab, its middle at x ${x.toFixed(2)}`).toBe(0);
    }
  });

  // mutation: sed -i 's/_up\[0\]! - stood);/0.06);/' src/game/present/parts-on-curb.ts
  it("when it comes down from the air over the sidewalk, then it stays where it flies until it is at the sidewalk's top", () => {
    for (const up of [1, 0.3, SLAB + 0.001]) {
      const { cars, body } = lying("doorL", ON.slab, up);
      new PartsOnCurb().lend(cars, floor);
      expect(lowest(body), `${up} m up`).toBeCloseTo(up, 9);
    }
  });
});

describe("given a door the picture has borrowed", () => {
  // mutation: sed -i 's/^      object.position.y = this.heights\[k\]!;/      object.position.y -= 0.06;/' src/game/present/parts-on-curb.ts
  it("when it is given back, then it is where the sim had it, to the bit, its matrix too, frame after frame", () => {
    const { cars, body } = lying("doorL", ON.slab, 0.0123);
    const own = body.object.position.y;
    const parts = new PartsOnCurb();
    for (let frame = 0; frame < 100; frame++) {
      parts.lend(cars, floor);
      body.object.updateMatrixWorld(true);
      expect(body.object.position.y, "borrowed").toBeGreaterThan(own);
      parts.takeBack();
      expect(body.object.position.y, "given back").toBe(own);
      expect(body.object.matrixWorld.elements[13], "its matrix").toBe(own);
    }
  });

  // mutation: sed -i '/^    if (floor === null) return;/d' src/game/present/parts-on-curb.ts
  it("when the scene has no drawn sidewalks (a race, the derby), then no car is asked for its parts", () => {
    const { cars } = lying("doorL", ON.slab);
    let asked = 0;
    const own = cars[0]!.looseBody.bind(cars[0]!);
    cars[0]!.looseBody = (b) => (asked++, own(b));
    new PartsOnCurb().lend(cars, null);
    expect(asked).toBe(0);
    new PartsOnCurb().lend(cars, floor);
    expect(asked, "control: in the city it is").toBe(LOOSE_BODIES);
  });
});
