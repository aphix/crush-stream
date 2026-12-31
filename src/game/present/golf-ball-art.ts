import * as THREE from "three";
import { MAT } from "../kernel/material-ids.ts";
import { hypot3 } from "../kernel/physics-core.js";
import { tagMaterial } from "../vehicle/material-class.ts";
import { LooseMesh } from "./loose-mesh.ts";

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
  /** The cracked panes: x, y, z each, the way (rad) each looks out, when it was cracked (-Infinity: it is whole), and how many there are. */
  readonly panes: { readonly crackAt: Float64Array; readonly crackYaw: Float64Array; readonly crackedAt: Float64Array; readonly cracked: number };
};

/** A crack is a star this big (m) of so many thin splinters, each this wide (m) at its foot. */
const STAR = { rays: 9, radius: 0.34, wide: 0.018, hole: 0.035, ring: 0.14 } as const;

/** The star of a cracked pane, flat in x and y, looking along +z: uneven rays round a small hole, and a broken ring between them. */
function crackGeometry(): THREE.BufferGeometry {
  const points: number[] = [];
  const at = (turn: number, far: number): [number, number, number] => [Math.cos(turn) * far, Math.sin(turn) * far, 0];
  for (let ray = 0; ray < STAR.rays; ray++) {
    const turn = ((ray + 0.3 * Math.sin(5 * ray)) / STAR.rays) * 2 * Math.PI;
    const next = ((ray + 1 + 0.3 * Math.sin(5 * (ray + 1))) / STAR.rays) * 2 * Math.PI;
    const far = STAR.radius * (0.6 + 0.4 * Math.abs(Math.sin(3 * ray + 1)));
    const half = STAR.wide / STAR.hole / 2;
    points.push(...at(turn - half, STAR.hole), ...at(turn + half, STAR.hole), ...at(turn, far));
    if (ray % 3 !== 2) points.push(...at(turn, STAR.ring), ...at(next, STAR.ring - STAR.wide / 2), ...at(next, STAR.ring + STAR.wide / 2));
  }
  return new THREE.BufferGeometry().setAttribute("position", new THREE.Float32BufferAttribute(points, 3)).setAttribute("normal", new THREE.Float32BufferAttribute(points.map((_, axis) => (axis % 3 === 2 ? 1 : 0)), 3));
}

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

/** The golf balls over the city, in one draw: a ball each, and a streak behind those that fly; and in another the panes they cracked, while there are any. */
export class GolfBallArt {
  readonly mesh: LooseMesh;
  readonly panes: THREE.InstancedMesh;

  constructor(balls: number, tees: number, cracks: number) {
    this.panes = new THREE.InstancedMesh(crackGeometry(), tagMaterial(new THREE.MeshStandardMaterial({ color: 0xeef4f8, emissive: 0x38424a, roughness: 0.4, side: THREE.DoubleSide }), MAT.GENERIC), cracks);
    this.panes.name = "golf-cracks";
    this.panes.frustumCulled = false;
    this.panes.visible = false;
    const material = tagMaterial(new THREE.MeshStandardMaterial({ color: 0xffffff, emissive: 0x555555, roughness: 0.5 }), MAT.GENERIC);
    this.mesh = new LooseMesh(new THREE.IcosahedronGeometry(1, 1), material, 2 * balls + tees + 1);
    this.mesh.name = "golf-balls";
    // They are all over the city: a box round them would be stale each frame.
    this.mesh.frustumCulled = false;
    this.mesh.visible = false;
    this.mesh.count = 0;
  }

  /** Once a frame, seen from (eyeX, eyeY, eyeZ). */
  update(balls: BallsInPlay, eyeX: number, eyeY: number, eyeZ: number): void {
    this.drawCracks(balls);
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

  private drawCracks({ panes: { crackAt, crackYaw, crackedAt, cracked } }: BallsInPlay): void {
    this.panes.visible = cracked > 0;
    if (!this.panes.visible) return;
    let drawn = 0;
    for (let crack = 0; crack < crackedAt.length; crack++) {
      if (crackedAt[crack] === -Infinity) continue;
      _at.set(crackAt[3 * crack]!, crackAt[3 * crack + 1]!, crackAt[3 * crack + 2]!);
      this.panes.setMatrixAt(drawn++, _m.compose(_at, _turn.setFromAxisAngle(UP, crackYaw[crack]!), _size.setScalar(1)));
    }
    this.panes.count = drawn;
    this.panes.instanceMatrix.needsUpdate = true;
  }

  dispose(): void {
    for (const mesh of [this.mesh, this.panes]) {
      mesh.removeFromParent();
      mesh.geometry.dispose();
      (mesh.material as THREE.Material).dispose();
      mesh.dispose();
    }
  }
}
