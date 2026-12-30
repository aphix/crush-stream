import * as THREE from "three";
import { MAT } from "../kernel/material-ids.ts";
import { hypot3 } from "../kernel/physics-core.js";
import { tagMaterial } from "../vehicle/material-class.ts";

/** What is drawn of the golf balls: each one's place, its speed and what it does (0: there is none, 1: it flies), those on the mats (x, y, z each) and how many there are in all. */
type BallsInPlay = {
  readonly x: Float64Array;
  readonly y: Float64Array;
  readonly z: Float64Array;
  readonly vx: Float64Array;
  readonly vy: Float64Array;
  readonly vz: Float64Array;
  readonly state: Uint8Array;
  readonly teed: Uint8Array;
  readonly tees: Float64Array;
  readonly shown: number;
};

/** A ball is drawn this big (m, its radius), twice a real one's, and bigger the farther off it is (m a m), up to the last: a real one is lost to the eye at fifty metres. */
const RADIUS = 0.04;
const FAR_GROWS = 0.0015;
const RADIUS_MOST = 0.15;
/** The streak behind a flying ball: as long as it flew in this time (s), up to so many metres, and this share of the ball's thickness. */
const STREAK_SECONDS = 0.07;
const STREAK_MOST = 2.6;
const STREAK_THIN = 0.55;
const FLIES = 1;

const UP = new THREE.Vector3(0, 1, 0);
const _way = new THREE.Vector3();
const _turn = new THREE.Quaternion();
const _level = new THREE.Quaternion();
const _at = new THREE.Vector3();
const _size = new THREE.Vector3();
const _m = new THREE.Matrix4();

/** The golf balls over the city, in one draw: a ball each, and a streak behind those that fly. */
export class GolfBallArt {
  readonly mesh: THREE.InstancedMesh;

  constructor(balls: number, tees: number) {
    const material = tagMaterial(new THREE.MeshStandardMaterial({ color: 0xffffff, emissive: 0x555555, roughness: 0.5 }), MAT.GENERIC);
    this.mesh = new THREE.InstancedMesh(new THREE.IcosahedronGeometry(1, 1), material, 2 * balls + tees);
    this.mesh.name = "golf-balls";
    // They are all over the city: a box round them would be stale each frame.
    this.mesh.frustumCulled = false;
    this.mesh.visible = false;
    this.mesh.count = 0;
  }

  /** Once a frame, seen from (eyeX, eyeY, eyeZ). */
  update(balls: BallsInPlay, eyeX: number, eyeY: number, eyeZ: number): void {
    this.mesh.visible = balls.shown > 0;
    if (!this.mesh.visible) return;
    let drawn = 0;
    for (let tee = 0; tee < balls.teed.length; tee++) {
      if (balls.teed[tee] === 0) continue;
      _at.set(balls.tees[3 * tee]!, balls.tees[3 * tee + 1]!, balls.tees[3 * tee + 2]!);
      this.mesh.setMatrixAt(drawn++, _m.compose(_at, _level, _size.setScalar(RADIUS)));
    }
    for (let ball = 0; ball < balls.state.length; ball++) {
      if (balls.state[ball] === 0) continue;
      _at.set(balls.x[ball]!, balls.y[ball]!, balls.z[ball]!);
      const radius = Math.min(RADIUS_MOST, Math.max(RADIUS, FAR_GROWS * hypot3(_at.x - eyeX, _at.y - eyeY, _at.z - eyeZ)));
      _at.y += radius;
      this.mesh.setMatrixAt(drawn++, _m.compose(_at, _level, _size.setScalar(radius)));
      if (balls.state[ball] !== FLIES) continue;
      _way.set(balls.vx[ball]!, balls.vy[ball]!, balls.vz[ball]!);
      const speed = _way.length();
      const half = Math.min(STREAK_MOST, speed * STREAK_SECONDS) / 2;
      if (half <= radius) continue;
      _way.multiplyScalar(1 / speed);
      _turn.setFromUnitVectors(UP, _way);
      _at.addScaledVector(_way, -half);
      this.mesh.setMatrixAt(drawn++, _m.compose(_at, _turn, _size.set(radius * STREAK_THIN, half, radius * STREAK_THIN)));
    }
    this.mesh.count = drawn;
    this.mesh.instanceMatrix.needsUpdate = true;
  }

  dispose(): void {
    this.mesh.removeFromParent();
    this.mesh.geometry.dispose();
    (this.mesh.material as THREE.Material).dispose();
    this.mesh.dispose();
  }
}
