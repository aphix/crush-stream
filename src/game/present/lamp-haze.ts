import * as THREE from "three";
import { disposeQuads, pointAttribute, showQuads, standPoints, type PointQuads, type PointSet } from "../vehicle/point-quads.ts";
import { PREFAB } from "../world/constants.ts";
import type { Placed } from "../world/placements.ts";
import { ACORN_LAMP } from "../world/street-kit.ts";
import { lampPool, makePoolTexture } from "./engine-world.ts";

/** How wide (m) the light round a lamp shows in the thickest fog, and how bright. */
const HAZE_SIZE = 5;
const HAZE_OPACITY = 0.5;

/** The light a street lamp throws into fog: a soft ball round every lamp's globe, one draw for the whole city and none in clear air or by day. */
export class LampHaze {
  readonly points: PointSet;
  private readonly quads: PointQuads | null;
  private readonly scene: THREE.Scene;

  /** `gpu`: WebGPU draws the page. */
  constructor(scene: THREE.Scene, placed: readonly Placed[], gpu: boolean) {
    this.scene = scene;
    const globes = placed.filter((prop) => prop.prefab === PREFAB.acornLamp).flatMap((lamp) => [lamp.x, lamp.y + ACORN_LAMP.globeCentre, lamp.z]);
    const geometry = new THREE.BufferGeometry();
    geometry.setAttribute("position", pointAttribute(Float32Array.from(globes), 3, gpu));
    geometry.setDrawRange(0, globes.length / 3);
    this.points = new THREE.Points(
      geometry,
      new THREE.PointsMaterial({ size: HAZE_SIZE, map: makePoolTexture(), color: lampPool.color, opacity: 0, transparent: true, blending: THREE.AdditiveBlending, depthWrite: false }),
    );
    this.points.visible = false;
    this.quads = standPoints(scene, this.points, gpu);
  }

  /** How strongly the lamps light the air (0 to 1): the lamps' own light by the thickness of what hangs in it. */
  set(strength: number): void {
    this.points.material.opacity = HAZE_OPACITY * strength;
    if (this.points.visible === strength > 0) return;
    this.points.visible = strength > 0;
    showQuads(this.quads, this.points);
  }

  /** The city is left: out of the scene and freed. */
  dispose(): void {
    this.scene.remove(this.quads ?? this.points);
    disposeQuads(this.quads);
    this.points.geometry.dispose();
    this.points.material.map?.dispose();
    this.points.material.dispose();
  }
}
