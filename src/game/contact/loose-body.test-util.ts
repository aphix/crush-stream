import * as THREE from "three";
import { must } from "../kernel/must.test-util.ts";
import type { DeformableCar } from "../vehicle/car.ts";
import { PART_SLOTS } from "../vehicle/part-state.ts";
import { FREEWHEEL, launch, makeCar, makeWorld, tickWorld } from "./crash-scenarios.test-util.ts";

/** A popped wheel's leave speed (m/s): 9.43 measured off a 2 × 80 km/h sedan head-on. */
const LEAVE_MPS = 9.4;
/** The height (m) it is let go at, a standing man's chest, and how far (m) its middle is from him. */
const CHEST_M = 1.1;
const GAP_M = 0.5;

/** A sedan parked at (x, z) with its front left wheel (`off` "wheel") or its left door off it; `throwAt` puts that body half a metre from a figure at (x, z), on its way to him at `LEAVE_MPS`. */
export function carWithLoose(x: number, z: number, off: "wheel" | "doorL"): { car: DeformableCar; throwAt: (x: number, z: number) => void } {
  const car = makeCar();
  launch(car, x, z, 0, 0, 0);
  const world = makeWorld([car], false, false, FREEWHEEL);
  const slot = off === "wheel" ? PART_SLOTS : car["parts"].findIndex((part) => part.name === off);
  if (off === "wheel") car["dropWheel"](0, "hubFL");
  else car["detachPart"](car["parts"][slot]!, 0, new THREE.Vector3());
  // The step that measures its shape.
  tickWorld(world);
  const body = car.looseBody(slot);
  must(body !== null, `the ${off} is loose`);
  return {
    car,
    throwAt: (toX, toZ) => {
      body.object.position.set(toX, CHEST_M, toZ + GAP_M).sub(body.shape.centre.clone().applyQuaternion(body.object.quaternion));
      body.velocity.set(0, 0, -LEAVE_MPS);
    },
  };
}
