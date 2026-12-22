import * as THREE from "three";
import { TELEPORT_M } from "../kernel/constants.ts";
import type { DeformableCar } from "../vehicle/car.ts";
import { EXIT_PANES } from "../vehicle/car-core.ts";
import { carriesWreck } from "./car-pose.ts";
import type { CarFrame, Snapshot } from "./codec.ts";
import type { NetGame } from "./net-ports.ts";

const _angles = new THREE.Euler();
const _from = new THREE.Quaternion();
const _to = new THREE.Quaternion();

/** Whether the car was placed (a respawn) between frames `from` and `to`, `gap` s apart: it is over `TELEPORT_M` off where its speed took it (snapshots lost at 60 m/s leave a longer gap than that by driving alone). */
function wasPlaced(from: CarFrame, to: CarFrame, gap: number): boolean {
  const dx = to.x - from.x - from.vx * gap;
  const dy = to.y - from.y - from.vy * gap;
  const dz = to.z - from.z - from.vz * gap;
  return dx * dx + dy * dy + dz * dz > TELEPORT_M * TELEPORT_M;
}

/**
 * Client: every car as of render time `rt` (host clock, s) from the snapshot ring. Poses interpolate
 * between the newest snapshot at or before `rt` and the oldest after it (held at either end; a car placed in between
 * is the later one's whole); each
 * car's newest wreck section at or before `rt` is applied once. `ringOrder[k]` is slot k's receive
 * order (0 = empty); `applied[i]` the receive order of the wreck section car i last took.
 * `drawnGen` is the clear count of the snapshot drawn last (-1: none yet); when the one drawn now differs, the host
 * cleared its scene in between and this one is cleared first (before any pose or wreck, so the new scene's own wreck
 * lands on clean cars). Returns the count drawn.
 */
export function drawSnapshots(
  ring: readonly Snapshot[],
  ringOrder: readonly number[],
  applied: number[],
  cars: readonly DeformableCar[],
  rt: number,
  wallDt: number,
  game: Pick<NetGame, "setVaporized" | "clearScene">,
  drawnGen: number,
): number {
  let a = -1;
  let b = -1;
  for (let k = 0; k < ringOrder.length; k++) {
    if (ringOrder[k] === 0) continue;
    const tk = ring[k]!.time;
    if (tk <= rt) {
      if (a < 0 || tk > ring[a]!.time) a = k;
    } else if (b < 0 || tk < ring[b]!.time) b = k;
  }
  const sa = ring[a >= 0 ? a : b]!;
  const orderA = ringOrder[a >= 0 ? a : b]!;
  const sb = ring[b >= 0 ? b : a]!;
  const u = sa === sb ? 0 : Math.min(1, Math.max(0, (rt - sa.time) / (sb.time - sa.time)));

  const cleared = drawnGen >= 0 && sa.clearGen !== drawnGen;
  if (cleared) game.clearScene();
  for (let i = 0; i < cars.length && i < sa.count; i++) {
    const car = cars[i]!;
    const fb = i < sb.count ? sb.cars[i]! : sa.cars[i]!;
    const fa = wasPlaced(sa.cars[i]!, fb, sb.time - sa.time) ? fb : sa.cars[i]!;
    if (cleared) applied[i] = orderA - 1;
    // A car that is whole on the host is repaired here.
    if (!fa.crashed && !fa.marked && carriesWreck(car)) {
      car.resetVisual();
      applied[i] = orderA;
    }
    _from.setFromEuler(_angles.set(fa.pitch, fa.yaw, fa.roll, "YXZ"));
    _to.setFromEuler(_angles.set(fb.pitch, fb.yaw, fb.roll, "YXZ"));
    car.group.rotation.setFromQuaternion(_from.slerp(_to, u), "YXZ");
    car.pitch = car.group.rotation.x;
    car.yaw = car.group.rotation.y;
    car.roll = car.group.rotation.z;
    car.group.position.set(
      fa.x + (fb.x - fa.x) * u,
      fa.y + (fb.y - fa.y) * u,
      fa.z + (fb.z - fa.z) * u,
    );
    car.velocity.set(
      fa.vx + (fb.vx - fa.vx) * u,
      fa.vy + (fb.vy - fa.vy) * u,
      fa.vz + (fb.vz - fa.vz) * u,
    );
    car.angular.set(0, fa.wy + (fb.wy - fa.wy) * u, 0);
    car.drive.spinSpeed = fa.spin + (fb.spin - fa.spin) * u;
    car.speed = car.velocity.length();
    car.crashed = fa.crashed;
    car.refreshBasis();
    // Fleet disc edge: the falling fake follows the host's pose (stepEdge shrinks it here too); the
    // vaporize burst plays locally. Neither takes mesh updates.
    if (fa.vaporized !== car.vaporized) game.setVaporized(i, fa.vaporized);
    if (car.falling && !fa.falling) car.group.scale.setScalar(1);
    car.falling = fa.falling;
    if (car.sirens !== fa.sirens) car.setSirens(fa.sirens);
    car.driverOut = EXIT_PANES[fa.driverOut] ?? null;

    // The newest wreck section at or before the render time, once.
    let w = -1;
    for (let k = 0; k < ringOrder.length; k++) {
      const s = ring[k];
      if (
        !s ||
        ringOrder[k]! <= (applied[i] ?? 0) ||
        s.time > rt ||
        i >= s.count ||
        !s.cars[i]!.wreck
      )
        continue;
      if (w < 0 || ringOrder[k]! > ringOrder[w]!) w = k;
    }
    if (car.falling || car.vaporized) continue;
    let skinWritten = false;
    if (w >= 0) {
      const f = ring[w]!.cars[i]!;
      skinWritten = car.takeNetState(f.deform, f.parts);
      car.deform.adoptHubPlaces();
      applied[i] = ringOrder[w]!;
    }
    car.netFrame(wallDt, skinWritten);
  }
  return sa.clearGen;
}
