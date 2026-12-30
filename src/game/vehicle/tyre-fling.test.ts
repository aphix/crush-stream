import { describe, expect, it } from "vitest";
import * as THREE from "three";
import { launch, makeWorld, tickWorld } from "../contact/crash-scenarios.test-util.ts";
import { FINE_HZ, GRAVITY } from "../kernel/constants.ts";
import { armedCar } from "../world/solid-parity.test-util.ts";
import { C_GRIP, C_H, C_PX, C_PY, C_PZ, HIT_SIZE, MU_TYRE } from "../world/surfaces.ts";
import type { DeformableCar } from "./car.ts";
import type { LooseBody } from "./car-core.ts";
import { DT } from "./test-support.ts";
import { newLooseShape, stepLoose } from "./loose-step.ts";

const SLICE = 1 / FINE_HZ;
const PANEL_KG = 12;
const TRUCK_MPS = 3;
const SPIN_MPS = 6;
const REAR_LEFT = 2;

/** A monster truck rolling on the road at `along` m/s, its wheels standing. */
function rolling(along: number): DeformableCar {
  const truck = armedCar("monster");
  launch(truck, 0, 0, 0, 0, along);
  tickWorld(makeWorld([truck], false, false), DT);
  truck.velocity.set(0, 0, along);
  truck.angular.set(0, 0, 0);
  return truck;
}

/** A torn panel lying still under the truck's rear left tyre. */
function panelUnder(truck: DeformableCar): LooseBody {
  const at = REAR_LEFT * HIT_SIZE;
  const object = new THREE.Mesh(new THREE.BoxGeometry(1, 0.04, 0.8));
  object.position.set(truck.wheelHit[at + C_PX]!, truck.wheelHit[at + C_PY]! + truck.wheelHit[at + C_H]! + 0.02, truck.wheelHit[at + C_PZ]!);
  return { object, velocity: new THREE.Vector3(), angular: new THREE.Vector3(), radius: 0.6, shape: newLooseShape() };
}

/** The panel's speed (m/s) along the truck's nose after a tenth of a second under the tyre. */
function thrown(truck: DeformableCar, panel: LooseBody): number {
  for (let slice = 0; slice < FINE_HZ / 10; slice++) stepLoose(panel, SLICE, -1, undefined, undefined, PANEL_KG, [truck]);
  return panel.velocity.z;
}

describe("given a torn panel under a monster truck's tyre", () => {
  const cases = [
    { it: "when the wheel spins in a forward gear, then the panel leaves backward, no faster than the tread runs over the road", along: TRUCK_MPS, spin: SPIN_MPS, lock: 0, least: -SPIN_MPS, most: -SPIN_MPS / 2 },
    { it: "when the wheel spins in reverse, then the panel leaves forward, no faster than the tread", along: -TRUCK_MPS, spin: SPIN_MPS, lock: 0, least: SPIN_MPS / 2, most: SPIN_MPS },
    { it: "when the wheel only rolls, then the panel stays where it lies (guard)", along: TRUCK_MPS, spin: 0, lock: 0, least: -0.05, most: 0.05 },
    { it: "when the wheel is locked, then the panel is taken along, no faster than the truck", along: TRUCK_MPS, spin: 0, lock: 1, least: TRUCK_MPS / 2, most: TRUCK_MPS },
  ];
  for (const c of cases) {
    // mutation: sed -i 's/^  if (mass > 0 \&\& cars !== null) flingUnderTyres(.*/  void flingUnderTyres;/' src/game/vehicle/loose-step.ts
    it(c.it, () => {
      const truck = rolling(c.along);
      truck.drive.spinSpeed = c.spin;
      truck.drive.lock = c.lock;
      const speed = thrown(truck, panelUnder(truck));
      expect(speed, "the panel's speed along the truck's nose").toBeGreaterThanOrEqual(c.least - 1e-6);
      expect(speed, "the panel's speed along the truck's nose").toBeLessThanOrEqual(c.most + 1e-6);
    });
  }

  // mutation: sed -i '/^      if (c !== owner) met?.(owner, c);/d' src/game/vehicle/tyre-fling.ts
  // mutation: sed -i 's/^      if (c !== owner) met/      met/' src/game/vehicle/tyre-fling.ts
  it("when the panel is another car's, then the clip's recorder hears which car's tyre dragged it, and of its own car's tyre it hears nothing", () => {
    const heardOf = (owner: number): string[] => {
      const truck = rolling(TRUCK_MPS);
      const heard: string[] = [];
      stepLoose(panelUnder(truck), SLICE, owner, undefined, (own, by) => heard.push(`${own} by ${by}`), PANEL_KG, [truck]);
      return heard;
    };
    expect(heardOf(1), "car 1's panel under car 0's tyre").toEqual(["1 by 0"]);
    expect(heardOf(0), "car 0's own panel").toEqual([]);
  });

  // mutation: sed -i 's/^  p.velocity.addScaledVector(_slip, j);/&\n  p.velocity.addScaledVector(_slip, j);/' src/game/vehicle/tyre-fling.ts
  it("when the road under the wheel is icy, then the panel takes no more in a slice than the wheel's push there, and the truck's speed is left to its drive", () => {
    const icy = 0.1;
    const truck = rolling(TRUCK_MPS);
    truck.drive.spinSpeed = SPIN_MPS;
    truck.wheelHit[REAR_LEFT * HIT_SIZE + C_GRIP] = icy;
    const panel = panelUnder(truck);
    panel.object.position.y += 0.05;
    stepLoose(panel, SLICE, -1, undefined, undefined, PANEL_KG, [truck]);
    const push = (MU_TYRE * icy * truck.deform.totalMass * GRAVITY * SLICE) / 4;
    expect(-panel.velocity.z * PANEL_KG, "what the panel took (N s)").toBeCloseTo(push, 2);
    expect(truck.velocity.z, "the truck's speed (m/s)").toBe(TRUCK_MPS);
  });
});
