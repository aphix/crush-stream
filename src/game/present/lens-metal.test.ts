import * as THREE from "three";
import { describe, expect, it } from "vitest";
import { DeformableCar } from "../vehicle/car.ts";
import { fillsPicture, nearMetal } from "./lens-metal.ts";

const ROLLED = new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 0, 1), Math.PI / 2);

function car(): DeformableCar {
  const built = new DeformableCar({ body: 0x808080, accent: 0x404040, name: "car" }, new THREE.Scene());
  built.group.position.set(10, 0, 5);
  return built;
}

describe("given a car standing at (10, 5) and an eye beside it at door height", () => {
  const standing = car();
  const side = standing.cage.fields.planBox[1]!;
  const cases = [
    { it: "when the eye is in the cabin, then it is in the metal", out: -0.5, near: true },
    { it: "when the eye is 0.4 m off the door, then it is in the metal", out: 0.4, near: true },
    { it: "when the eye is 0.6 m off the door, then it is clear", out: 0.6, near: false },
  ] as const;

  // mutation: sed -i 's/^export const LENS_CLEAR = 0.5;/export const LENS_CLEAR = 0.1;/' src/game/present/lens-metal.ts
  for (const testCase of cases) {
    it(testCase.it, () => {
      expect(nearMetal([standing], new THREE.Vector3(10 + side + testCase.out, 0.7, 5))).toBe(testCase.near);
    });
  }

  // mutation: sed -i 's/^export const LENS_CLEAR = 0.5;/export const LENS_CLEAR = 0.05;/' src/game/present/lens-metal.ts
  it("when the eye is a meter over the roof, then it is clear, and a hand over it it is not", () => {
    const roof = 2 * standing.frame.half.y;
    expect(nearMetal([standing], new THREE.Vector3(10, roof + 1, 5)), "a meter over").toBe(false);
    expect(nearMetal([standing], new THREE.Vector3(10, roof + 0.2, 5)), "a hand over").toBe(true);
  });

  // mutation: sed -i 's/.applyQuaternion(_turn.copy(car.group.quaternion).conjugate())//' src/game/present/lens-metal.ts
  it("when the car lies on its side, then the eye that was clear beside its door is at its roof", () => {
    const rolled = car();
    const eye = new THREE.Vector3(10 - 1.2, 0, 5);
    expect(nearMetal([rolled], eye.clone().setX(10 - side - 0.6)), "on its wheels: clear").toBe(false);
    rolled.group.quaternion.copy(ROLLED);
    expect(nearMetal([rolled], eye.clone().setX(10 - side - 0.6)), "on its side").toBe(true);
  });

  // mutation: sed -i 's/if (car.vaporized || !car.group.visible) continue;/if (car.vaporized) continue;/' src/game/present/lens-metal.ts
  it("when the car is off the screen, then it has no metal", () => {
    const hidden = car();
    hidden.group.visible = false;
    expect(nearMetal([hidden], new THREE.Vector3(10, 0.7, 5)), "hidden").toBe(false);
    expect(nearMetal([standing], new THREE.Vector3(10, 0.7, 5)), "on screen").toBe(true);
  });

  // mutation: sed -i 's/if (car === except || car.vaporized/if (car.vaporized/' src/game/present/lens-metal.ts
  it("when the eye rides on that car, then its own metal does not count, and another's there does", () => {
    const eye = new THREE.Vector3(10 + side + 0.2, 0.7, 5);
    expect(nearMetal([standing], eye, standing), "its own").toBe(false);
    expect(nearMetal([standing, car()], eye, standing), "another's").toBe(true);
  });
});

describe("given a lens of 50 degrees at chest height that looks along +z", () => {
  const eye = new THREE.Vector3(0, 1.3, 0);
  const aim = new THREE.Vector3(0, 1.3, 10);
  const cases = [
    { it: "when a body flies 1.2 m before it, then it fills the picture", x: 0.3, z: 1.2, fills: true },
    { it: "when a body flies 4 m before it, then it does not", x: 0.3, z: 4, fills: false },
    { it: "when a body flies 1.2 m before it and 2 m aside, then it does not", x: 2, z: 1.2, fills: false },
    { it: "when a body is behind it, then it does not", x: 0.3, z: -1.2, fills: false },
  ] as const;

  // mutation: sed -i 's/^const BODY_TALL = 1.7;/const BODY_TALL = 0;/' src/game/present/lens-metal.ts
  for (const testCase of cases) {
    it(testCase.it, () => {
      expect(fillsPicture(new THREE.Vector3(testCase.x, 1.3, testCase.z), eye, aim, 50)).toBe(testCase.fills);
    });
  }
});
