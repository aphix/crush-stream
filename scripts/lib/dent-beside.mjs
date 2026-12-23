/** A car's end pushed in 5 cm beside its lamps: what `lamp-cover.mjs --dent` reads and its rows pin. */
import * as THREE from "three";
import { DT } from "../../src/game/vehicle/test-support.ts";

/** How far (m) the skin is pushed in, how far (m) inboard of the lamp's seat, and the steps a push may take to get there. */
export const DENT = 0.05;
const BESIDE_LAMP = 0.15;
const PUSH_STEPS = 60;
/** The push: an impact this hard, then this much overlap (m) and closing speed (m/s) a step. */
const PUSH = { impulse: 22, overlap: 0.08, speed: 10 };

function farthestMoved(skin, rest) {
  let moved = 0;
  for (let i = 0; i < rest.length; i += 3) moved = Math.max(moved, (skin[i] - rest[i]) ** 2 + (skin[i + 1] - rest[i + 1]) ** 2 + (skin[i + 2] - rest[i + 2]) ** 2);
  return Math.sqrt(moved);
}

/** Pushes `car`'s `end` in beside its lamp of side 1 until the body's skin has moved `DENT`: how far (m) it did, and in how many steps. */
export function dentBeside(car, end) {
  const skin = car.body.geometry.getAttribute("position").array;
  const rest = skin.slice();
  const seat = car.lamps.find((lamp) => lamp.kind === (end === "front" ? "head" : "tail") && lamp.side === 1).seat.position;
  // At rest: the car's group is not driven here, so a moving car's masses would leave it behind.
  car.spawn(8, 12, 0);
  car.group.updateMatrixWorld(true);
  const hit = car.group.localToWorld(new THREE.Vector3(seat.x - BESIDE_LAMP, seat.y, seat.z));
  const inward = car.forward.clone().multiplyScalar(end === "front" ? -1 : 1);
  car.applyImpact(hit, inward, PUSH.impulse, PUSH.impulse);
  let steps = 0;
  for (; steps < PUSH_STEPS && farthestMoved(skin, rest) < DENT; steps++) {
    car.deform.notifyContact();
    car.deform.feedOverlap(hit, inward, PUSH.overlap, PUSH.speed, DT);
    car.deform.stepStructure(DT);
    car.syncPose(DT);
    car.stepBreakage(DT);
    car.updateSkin();
  }
  return { moved: farthestMoved(skin, rest), steps };
}
