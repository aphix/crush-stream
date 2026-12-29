import * as THREE from "three";
import { detAtan2 } from "../kernel/physics-core.js";
import { mulberry32 } from "../world/placements.ts";

/** The bolt (m): how high the clouds are, how far each joint strays, and its width from the top to the ground. */
const TOP = 420;
const STRAY = 17;
const WIDTH = { top: 3.2, foot: 1.4, branch: 1 } as const;
const JOINTS = 22;
/** Branches leave these joints of it, each this many joints long and straying one way. */
const BRANCHES = [5, 9, 14] as const;
const BRANCH_JOINTS = 6;
/** Over white, so it blooms where the tier has bloom. */
const COLOUR = new THREE.Color(3, 3.3, 4.2);

/** One lightning bolt out of the clouds: a jagged ribbon that faces the eye, one draw while it shows and none else. */
export class Bolt {
  readonly mesh: THREE.Mesh<THREE.BufferGeometry, THREE.MeshBasicMaterial>;

  constructor() {
    const random = mulberry32(7);
    const corners: number[] = [];
    const drop = TOP / JOINTS;
    const run = (from: readonly [number, number], joints: number, drift: number, width: (at: number) => number): [number, number][] => {
      const path: [number, number][] = [[...from]];
      for (let joint = 0; joint < joints; joint++) {
        const [x, y] = path[joint]!;
        const next: [number, number] = [x + (2 * random() - 1) * STRAY + drift, y - drop];
        const half = width(joint / joints) / 2;
        corners.push(x - half, y, 0, x + half, y, 0, next[0] + half, next[1], 0, x - half, y, 0, next[0] + half, next[1], 0, next[0] - half, next[1], 0);
        path.push(next);
      }
      return path;
    };
    const trunk = run([0, TOP], JOINTS, 0, (at) => WIDTH.top + (WIDTH.foot - WIDTH.top) * at);
    for (const [index, joint] of BRANCHES.entries()) run(trunk[joint]!, BRANCH_JOINTS, index % 2 === 0 ? STRAY : -STRAY, (at) => WIDTH.branch * (1 - at));
    const geometry = new THREE.BufferGeometry();
    geometry.setAttribute("position", new THREE.BufferAttribute(Float32Array.from(corners), 3));
    this.mesh = new THREE.Mesh(geometry, new THREE.MeshBasicMaterial({ color: COLOUR, transparent: true, opacity: 0, blending: THREE.AdditiveBlending, depthWrite: false, fog: false, side: THREE.DoubleSide, forceSinglePass: true }));
    this.mesh.visible = false;
  }

  /** It strikes the ground at (x, z), seen from `eye`. */
  strike(x: number, z: number, eye: THREE.Vector3): void {
    this.mesh.position.set(x, 0, z);
    this.mesh.rotation.y = detAtan2(eye.x - x, eye.z - z);
  }

  /** How brightly it shows (0 to 1). */
  glow(strength: number): void {
    this.mesh.material.opacity = strength;
    this.mesh.visible = strength > 0;
  }

  dispose(): void {
    this.mesh.geometry.dispose();
    this.mesh.material.dispose();
  }
}
