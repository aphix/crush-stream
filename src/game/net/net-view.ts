import * as THREE from "three";
import { TELEPORT_M } from "../kernel/constants.ts";
import type { DeformableCar } from "../vehicle/car.ts";
import { EXIT_PANES } from "../vehicle/car-core.ts";
import { carriesWreck } from "./car-pose.ts";
import { MAX_NET_CARS, type CarFrame, type Snapshot } from "./codec.ts";
import { showDrive, showRest } from "./drive-wire.ts";
import { INPUT_STALE_MS } from "./net-constants.ts";
import type { NetGame } from "./net-ports.ts";

const _angles = new THREE.Euler();
const _from = new THREE.Quaternion();
const _to = new THREE.Quaternion();
/** Cars a guest skins and holds off their tyres in one frame, the rest on the next ones: a near wreck takes about 1.6 ms, and a pile-up's sections land together. */
export const SKINS_A_FRAME = 4;
const _waits = new Float64Array(MAX_NET_CARS);

/** Draws the skins that are due (`waitForSkin`), at most `SKINS_A_FRAME`: car `followed` first, then the longest waiting. */
function drawSkinTurns(cars: readonly DeformableCar[], count: number, followed: number): void {
  for (let i = 0; i < count; i++) _waits[i] = cars[i]!.waitForSkin();
  if (followed >= 0 && followed < count && _waits[followed]! > 0) _waits[followed] = Infinity;
  for (let turn = 0; turn < SKINS_A_FRAME; turn++) {
    let next = -1;
    for (let i = 0; i < count; i++) if (_waits[i]! > (next < 0 ? 0 : _waits[next]!)) next = i;
    if (next < 0) return;
    _waits[next] = 0;
    cars[next]!.drawNetSkin();
  }
}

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
 * lands on clean cars). `followed`: the car the camera follows, skinned first. `drives[k]`: how slot k's cars are driven (`readDrive`), shown as of the
 * older of the two snapshots: a lamp is lit or not; once that one is `INPUT_STALE_MS` old, at rest, as the host does with a silent guest's car. Returns the count drawn.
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
  followed = -1,
  drives: readonly Uint8Array[] | null = null,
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
  const driven = drives === null ? null : drives[a >= 0 ? a : b]!;
  const sb = ring[b >= 0 ? b : a]!;
  const u = sa === sb ? 0 : Math.min(1, Math.max(0, (rt - sa.time) / (sb.time - sa.time)));
  const isStale = (rt - sa.time) * 1000 > INPUT_STALE_MS;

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
    if (driven !== null) {
      showDrive(driven, i, car);
      if (isStale) showRest(car);
    }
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
    if (w >= 0) {
      const f = ring[w]!.cars[i]!;
      car.takeNetState(f.deform, f.parts);
      car.deform.adoptHubPlaces();
      applied[i] = ringOrder[w]!;
    }
    car.netFrame(wallDt);
  }
  drawSkinTurns(cars, Math.min(cars.length, sa.count), followed);
  return sa.clearGen;
}
