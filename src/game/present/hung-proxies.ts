import * as THREE from "three";
import type { Collider, RigidBody, World } from "@dimforge/rapier3d-simd";
import { hypot3 } from "../kernel/physics-core.js";
import type { Rapier } from "../kernel/rapier.ts";
import { MAX_CARS } from "../scenes/fleet.ts";
import type { HungBody } from "../vehicle/car-core.ts";
import { carGroups } from "./ragdoll-config.ts";

/** A solid's ball: its middle (x, y, z in the proxy's frame) and radius. */
export const BALL_FLOATS = 4;

type Solid = { points: Float32Array; collider: Collider | null };
type Fit = { of: HungBody; version: number; solids: Solid[]; balls: Float64Array };

const _turn = new THREE.Quaternion();
const _at = new THREE.Vector3();
const _corner = new THREE.Vector3();

/**
 * The bodies hung on cars (`DeformableCar.hungBody`: a bus's, a rubbish truck's) in the dummies' world: per car the convex solids its drawn vertices stand round, on the car's own proxy beside its
 * leaves. Built when a dummy or prop first comes near them, kept while they keep their shape. A car without such a body holds nothing here.
 */
export class HungProxies {
  private readonly fits: (Fit | null)[] = Array.from({ length: MAX_CARS }, () => null);
  private R: Rapier | null = null;
  private world: World | null = null;

  load(R: Rapier, world: World): void {
    this.R = R;
    this.world = world;
  }

  /** The balls of car `i`'s solids, `BALL_FLOATS` each; null for a car without a body hung on it. */
  balls(i: number): Float64Array | null {
    return this.fits[i]?.balls ?? null;
  }

  /** Car `i` as it is now: another body on it, none, or one that bent or opened a door since. `lift`: the class body the proxy follows, null for the car's own frame, which the hung body stands in. */
  fit(i: number, hung: HungBody | null, lift: THREE.Object3D | null): void {
    const was = this.fits[i]!;
    if (was === null && hung === null) return;
    if (was !== null && was.of === hung && was.version === hung.version) return;
    if (was !== null && was.of !== hung) this.clear(i);
    if (hung === null) return;
    const fit = (this.fits[i] ??= { of: hung, version: -1, solids: hung.solids.map((solid) => ({ points: new Float32Array(solid.length * 3), collider: null })), balls: new Float64Array(hung.solids.length * BALL_FLOATS) });
    fit.version = hung.version;
    for (let k = 0; k < fit.solids.length; k++) this.follow(fit, k, lift);
  }

  isShown(i: number, k: number): boolean {
    return this.fits[i]?.solids[k]?.collider?.isEnabled() === true;
  }

  /** Car `i`'s solid `k` into the world, on the proxy's body. */
  show(i: number, k: number, body: RigidBody): void {
    const solid = this.fits[i]!.solids[k]!;
    if (solid.collider !== null) {
      solid.collider.setEnabled(true);
      // Its body may have been out of the world meanwhile, which took its groups (`disable`).
      solid.collider.setCollisionGroups(carGroups(i));
      return;
    }
    const shape = this.R!.ColliderDesc.convexHull(solid.points);
    // Crushed flat: nothing left to stand on.
    if (shape === null) return;
    solid.collider = this.world!.createCollider(shape.setCollisionGroups(carGroups(i)), body);
  }

  hide(i: number, k: number): void {
    this.fits[i]!.solids[k]!.collider?.setEnabled(false);
  }

  /** All of car `i`'s out of the world, its shapes kept. */
  hideAll(i: number): void {
    const fit = this.fits[i]!;
    if (fit === null) return;
    for (let k = 0; k < fit.solids.length; k++) this.hide(i, k);
  }

  private clear(i: number): void {
    for (const solid of this.fits[i]!.solids) this.forget(solid);
    this.fits[i] = null;
  }

  private forget(solid: Solid): void {
    if (solid.collider !== null) this.world!.removeCollider(solid.collider, false);
    solid.collider = null;
  }

  /** Solid `k` where its drawn vertices are; one that moved is built again when it is next shown. */
  private follow(fit: Fit, k: number, lift: THREE.Object3D | null): void {
    const { of, solids, balls } = fit;
    const { points } = solids[k]!;
    const corners = of.solids[k]!;
    if (lift !== null) _turn.copy(lift.quaternion).invert();
    let moved = false;
    _at.set(0, 0, 0);
    for (let c = 0; c < corners.length; c++) {
      const from = corners[c]! * 3;
      let [x, y, z] = [of.position[from]!, of.position[from + 1]!, of.position[from + 2]!];
      if (lift !== null) ({ x, y, z } = _corner.set(x, y, z).sub(lift.position).applyQuaternion(_turn));
      const o = c * 3;
      moved ||= Math.fround(x) !== points[o] || Math.fround(y) !== points[o + 1] || Math.fround(z) !== points[o + 2];
      points[o] = x;
      points[o + 1] = y;
      points[o + 2] = z;
      _at.x += x / corners.length;
      _at.y += y / corners.length;
      _at.z += z / corners.length;
    }
    if (!moved) return;
    let radius = 0;
    for (let o = 0; o < points.length; o += 3) radius = Math.max(radius, hypot3(points[o]! - _at.x, points[o + 1]! - _at.y, points[o + 2]! - _at.z));
    balls.set([_at.x, _at.y, _at.z, radius], k * BALL_FLOATS);
    this.forget(solids[k]!);
  }
}
