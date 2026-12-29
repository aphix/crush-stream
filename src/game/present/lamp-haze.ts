import * as THREE from "three";
import { disposeQuads, pointAttribute, showQuads, standPoints, type PointQuads, type PointSet } from "../vehicle/point-quads.ts";
import { PREFAB } from "../world/constants.ts";
import type { Placed } from "../world/placements.ts";
import { ACORN_LAMP } from "../world/street-kit.ts";
import { lampPool, makePoolTexture } from "./engine-world.ts";

/** How wide (m) the light round a lamp shows in the thickest fog, and how bright. */
const HAZE_SIZE = 5;
const HAZE_OPACITY = 0.5;
/** A broken lamp's ball waits this far (m) under the street. */
const OUT_OF_SIGHT = 1000;

/** The light a street lamp throws into fog: a soft ball round every lamp's globe, one draw for the whole city and none in clear air or by day. */
export class LampHaze {
  readonly points: PointSet;
  private readonly quads: PointQuads | null;
  private readonly scene: THREE.Scene;
  /** Each lamp's place among the globes, by its number among the course's props. */
  private readonly globeOf = new Map<number, number>();

  /** `gpu`: WebGPU draws the page. */
  constructor(scene: THREE.Scene, placed: readonly Placed[], gpu: boolean) {
    this.scene = scene;
    for (const [index, prop] of placed.entries()) if (prop.prefab === PREFAB.acornLamp) this.globeOf.set(index, this.globeOf.size);
    const globes = [...this.globeOf.keys()].flatMap((index) => [placed[index]!.x, placed[index]!.y + ACORN_LAMP.globeCentre, placed[index]!.z]);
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
    // The quads' material is one of its own, with the opacity copied as it was made.
    if (this.quads !== null) this.quads.material.opacity = HAZE_OPACITY * strength;
    if (this.points.visible === strength > 0) return;
    this.points.visible = strength > 0;
    showQuads(this.quads, this.points);
  }

  /** Prop `index` of the course is broken, or stands again: a lamp's light goes with it. */
  follow(index: number, broken: boolean): void {
    const globe = this.globeOf.get(index);
    if (globe === undefined) return;
    const at = this.points.geometry.getAttribute("position");
    const isGone = at.getY(globe) < 0;
    if (isGone === broken) return;
    at.setY(globe, at.getY(globe) + (broken ? -OUT_OF_SIGHT : OUT_OF_SIGHT));
    at.needsUpdate = true;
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
