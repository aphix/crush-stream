import * as THREE from "three";
import { uploadRange } from "../vehicle/buffer-store.ts";
import { NodePatch, patchMaterial } from "../vehicle/material-seam.ts";

/** The WebGPU half of the doors' screen (`fade-nodes.ts`). */
export const FADE_NODE_PATCH = new NodePatch("fade-doors");
/** Interleaved gradient noise on the fragment's pixel: `fract(scale * fract(dot(pixel, weights)))`. */
export const FADE_NOISE = { scale: 52.9829189, weights: [0.06711056, 0.00583715] } as const;
/** A thing is gone, or there, in this long (s). */
export const FADE_SECONDS = 1 / 3;
/** Things that may fade at once; one more comes or goes at once. */
const DOORS = 32;
/** After the ground, the buildings and the sky (`sky-dome.ts`, 2e9), before whatever may fade. */
const DOOR_ORDER = 3e9;
const FADING_ORDER = 4e9;

/**
 * A thing fades behind a door: a box round it that draws nothing but its depth, on a share of its pixels (a screen door). The world is already
 * drawn behind it, and cars, people and props are drawn after it, so on those pixels the thing is hidden and the street shows. Nothing is
 * blended or sorted, no shader of any car or person knows of it, and with nothing fading there is no draw. What is seen through glass or by
 * added light (skid marks, lamp pools) is missing behind a door too, for the third of a second it stands.
 */
export class FadeDoors {
  readonly mesh: THREE.InstancedMesh;
  /** What may fade: drawn after the doors while one stands. */
  private readonly fading: () => readonly THREE.Object3D[];
  private readonly moved: THREE.Object3D[] = [];
  private isOrdered = false;
  private readonly matrix = new THREE.Matrix4();
  private readonly centre = new THREE.Vector3();

  constructor(fading: () => readonly THREE.Object3D[]) {
    this.fading = fading;
    const material = patchMaterial(new THREE.MeshBasicMaterial({ colorWrite: false }), {
      glsl: (shader) => {
        shader.fragmentShader = shader.fragmentShader.replace(
          "#include <color_fragment>",
          `#include <color_fragment>\nif (fract(${FADE_NOISE.scale} * fract(dot(floor(gl_FragCoord.xy), vec2(${FADE_NOISE.weights.join(", ")})))) >= vColor.r) discard;`,
        );
      },
      key: (previous) => `${previous()}|fade-door`,
      node: FADE_NODE_PATCH,
    });
    this.mesh = new THREE.InstancedMesh(new THREE.BoxGeometry(1, 1, 1), material, DOORS);
    this.mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    // The instance's red is the share of the door that is shut.
    this.mesh.setColorAt(0, new THREE.Color(0, 0, 0));
    this.mesh.instanceColor!.setUsage(THREE.DynamicDrawUsage);
    this.mesh.frustumCulled = false;
    this.mesh.renderOrder = DOOR_ORDER;
    this.mesh.visible = false;
    this.mesh.count = 0;
  }

  begin(): void {
    this.mesh.count = 0;
  }

  /** A door `shut` (0 open to 1) round the box of `size` (m) standing on the thing's own floor at `at`, turned as it is. */
  add(at: THREE.Vector3, turn: THREE.Quaternion, size: THREE.Vector3, shut: number): void {
    const { mesh, matrix, centre } = this;
    if (mesh.count === DOORS || shut <= 0) return;
    centre.set(0, size.y / 2, 0).applyQuaternion(turn).add(at);
    matrix.compose(centre, turn, size);
    matrix.toArray(mesh.instanceMatrix.array, mesh.count * 16);
    mesh.instanceColor!.array[mesh.count * 3] = shut;
    mesh.count++;
  }

  end(): void {
    const { mesh } = this;
    const isShown = mesh.count > 0;
    mesh.visible = isShown;
    if (isShown !== this.isOrdered) this.order(isShown);
    if (!isShown) return;
    uploadRange(mesh.instanceMatrix, 0, mesh.count * 16);
    uploadRange(mesh.instanceColor!, 0, mesh.count * 3);
  }

  /** What may fade is drawn after the doors (`isLate`), or in its own place again. Walks it all, so only as the first door goes up and the last comes down. */
  private order(isLate: boolean): void {
    this.isOrdered = isLate;
    if (isLate) {
      for (const root of this.fading()) {
        root.traverse((o) => {
          if (o.renderOrder !== 0 || (o as THREE.Group).isGroup) return;
          o.renderOrder = FADING_ORDER;
          this.moved.push(o);
        });
      }
      return;
    }
    for (const o of this.moved) o.renderOrder = 0;
    this.moved.length = 0;
  }

  dispose(): void {
    this.mesh.geometry.dispose();
    (this.mesh.material as THREE.Material).dispose();
    this.mesh.dispose();
  }
}
