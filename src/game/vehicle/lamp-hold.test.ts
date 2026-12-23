import { describe, expect, it } from "vitest";
import * as THREE from "three";
import { DeformableCar } from "./car.ts";
import { CAR_STYLE_IDS } from "./car-variants.ts";
import { poseLampHeld } from "./lamp-hold.ts";
import { paint } from "./test-support.ts";

/** Off the place it should stand at, a lamp may be this far (m) and turned this far (rad): the skin's own single precision. */
const PLACE_M = 1e-4;
const TURN_RAD = 1e-3;

describe("given each style's head and tail lamps, each held to the body's skin all over its lens", () => {
  for (const id of CAR_STYLE_IDS) {
    const car = new DeformableCar(paint(), new THREE.Scene(), null, id);
    const skin = car.body.geometry.getAttribute("position").array;
    const [at, turn, scale] = [new THREE.Vector3(), new THREE.Quaternion(), new THREE.Vector3()];

    it(`when the whole skin under the ${id}'s is turned 30 degrees and shifted, then every lamp goes the same way with it`, () => {
      const move = new THREE.Matrix4().compose(new THREE.Vector3(0.2, -0.1, 0.3), new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(1, 2, -1).normalize(), Math.PI / 6), new THREE.Vector3(1, 1, 1));
      const moved = new THREE.BufferAttribute(Float32Array.from(skin), 3).applyMatrix4(move).array;
      for (const { hold, kind, side } of car.lamps) {
        const [wasAt, wasTurned] = [new THREE.Vector3(), new THREE.Quaternion()];
        poseLampHeld(hold, skin, wasAt, wasTurned);
        const [to, turned] = [new THREE.Vector3(), new THREE.Quaternion()];
        move.clone().multiply(new THREE.Matrix4().compose(wasAt, wasTurned, new THREE.Vector3(1, 1, 1))).decompose(to, turned, scale);
        poseLampHeld(hold, moved, at, turn);
        expect(at.distanceTo(to), `${id} ${kind} ${side}: off where the skin went (m)`).toBeLessThan(PLACE_M);
        expect(turn.angleTo(turned), `${id} ${kind} ${side}: turned off the skin's turn (rad)`).toBeLessThan(TURN_RAD);
      }
    });
  }
});
