import * as THREE from "three";
import { MAT } from "../kernel/material-ids.ts";
import { PREFAB } from "../world/constants.ts";
import { LAYOUT } from "../world/openworld/openworld-constants.ts";
import { HYDRANT_ITEM } from "../world/openworld/openworld-fabric-constants.ts";
import type { Placed } from "../world/placements.ts";
import { cyl, painted } from "./prefab-pieces.ts";
import { KIT_COLOUR } from "./prefabs-street.ts";
import { SPOUT, WaterSpray } from "./water-spray.ts";
import { WetPatches } from "./wet-patch.ts";

/** Hydrants whose water or puddle shows at once: a fifth ends the oldest. */
const MOST = 4;
/** The water shoots up in the first (s), stands full until the second and has sunk to nothing by the third. */
const FLOW = { up: 0.5, full: 12, end: 16 } as const;
/** The puddle dries over this long (s) from when the water has ended, drawing in by this share of its width. */
const DRY_SECONDS = 120;
const DRAWN_IN = 0.35;
/** The ground is wet this soon (s) after the break. */
const WET_SECONDS = 3;
/** What stays on the foot: a flange and a finger of broken pipe (m), this many sides round. */
const STUB = { flange: 0.16, flangeTop: 0.03, pipe: 0.07, top: 0.11, sides: 10 } as const;
const UP = new THREE.Vector3(0, 1, 0);

/** The course's broken hydrants: the stub each leaves, and for the last few to break a column of water and the puddle under it. Drawn only: nothing reaches the sim. */
class HydrantWater {
  readonly spray = new WaterSpray(MOST);
  readonly puddles = new WetPatches(MOST);
  readonly stubs: THREE.InstancedMesh;
  /** Whether any water runs or any puddle lies: `frame` has something to do. */
  active = false;
  private readonly hydrants: ReadonlyMap<number, Placed>;
  /** The hydrants off their foot. */
  private readonly broken = new Set<number>();
  /** Per row of `spray` and `puddles`: the hydrant (placement) that has it, -1 for none. */
  private readonly whose = new Int32Array(MOST).fill(-1);

  constructor(hydrants: ReadonlyMap<number, Placed>, material: THREE.Material) {
    this.hydrants = hydrants;
    const stub = painted([[cyl(STUB.flange, STUB.flange, 0, STUB.flangeTop, STUB.sides), KIT_COLOUR.hydrantCap, MAT.DUMPSTER_STEEL], [cyl(STUB.pipe, STUB.pipe, STUB.flangeTop, STUB.top, STUB.sides), KIT_COLOUR.galvanised, MAT.DUMPSTER_STEEL]]);
    this.stubs = new THREE.InstancedMesh(stub, material, hydrants.size);
    this.stubs.count = 0;
    this.stubs.visible = false;
    this.stubs.frustumCulled = false;
  }

  /** Placement `index` has this moment been broken off its foot: a hydrant's water starts. One learned of later has none. */
  burst(index: number): void {
    const hydrant = this.hydrants.get(index);
    if (hydrant === undefined) return;
    const { spouts } = this.spray;
    let row = 0;
    for (let other = 1; other < MOST && this.whose[row]! >= 0; other++) if (this.whose[other]! < 0 || spouts[other * SPOUT.size + SPOUT.age]! > spouts[row * SPOUT.size + SPOUT.age]!) row = other;
    this.whose[row] = index;
    this.active = true;
    const at = row * SPOUT.size;
    spouts[at + SPOUT.x] = hydrant.x;
    spouts[at + SPOUT.y] = hydrant.y + STUB.top;
    spouts[at + SPOUT.z] = hydrant.z;
    spouts[at + SPOUT.flow] = 0;
    spouts[at + SPOUT.age] = 0;
    // A prefab's +x turned by its yaw, less the turn the kit gives a hydrant, is the way to its street.
    const street = hydrant.yaw - HYDRANT_ITEM.turn;
    this.puddles.lay(row, hydrant, Math.cos(street), -Math.sin(street), HYDRANT_ITEM.stripShare * LAYOUT.sidewalkFurniture);
  }

  /** Placement `index` is drawn off its foot (`broken`) or stands again: a hydrant's stub shows or goes. */
  follow(index: number, broken: boolean): void {
    if (!this.hydrants.has(index) || this.broken.has(index) === broken) return;
    if (broken) this.broken.add(index);
    else this.broken.delete(index);
    let shown = 0;
    for (const off of this.broken) {
      const { x, y, z, yaw } = this.hydrants.get(off)!;
      this.stubs.setMatrixAt(shown++, new THREE.Matrix4().compose(new THREE.Vector3(x, y, z), new THREE.Quaternion().setFromAxisAngle(UP, yaw), new THREE.Vector3(1, 1, 1)));
    }
    this.stubs.count = shown;
    this.stubs.visible = shown > 0;
    this.stubs.frustumCulled = shown > 0;
    this.stubs.instanceMatrix.needsUpdate = true;
    this.stubs.computeBoundingSphere();
  }

  /** Once a drawn frame, `dt` s, while `active`; `eye`, `share`, `shade`: `WaterSpray.draw`'s. */
  frame(dt: number, eye: ArrayLike<number>, share: number, shade: number): void {
    const { spouts } = this.spray;
    for (let row = 0; row < MOST; row++) {
      if (this.whose[row]! < 0) continue;
      const age = spouts[row * SPOUT.size + SPOUT.age]! + dt;
      const dried = (age - FLOW.end) / DRY_SECONDS;
      if (dried >= 1) {
        this.end(row);
        continue;
      }
      spouts[row * SPOUT.size + SPOUT.age] = age;
      spouts[row * SPOUT.size + SPOUT.flow] = Math.max(0, Math.min(1, age / FLOW.up, (FLOW.end - age) / (FLOW.end - FLOW.full)));
      if (dried <= 0) this.puddles.set(row, Math.sqrt(age / FLOW.end), Math.min(1, age / WET_SECONDS));
      else this.puddles.set(row, 1 - DRAWN_IN * dried, 1 - dried * dried);
    }
    this.spray.draw(eye, share, shade);
  }

  /** Hydrant `index` is whole again: its water and its puddle are gone. */
  mend(index: number): void {
    const row = this.whose.indexOf(index);
    if (row >= 0) this.end(row);
    // `frame` is not called any more, so the last drops would stay drawn.
    if (!this.active) this.reset();
  }

  /** Every hydrant whole again: no water, no puddle (the stubs go as the props are drawn back). */
  reset(): void {
    for (let row = 0; row < MOST; row++) if (this.whose[row]! >= 0) this.end(row);
    this.spray.mesh.visible = false;
    this.spray.mesh.frustumCulled = false;
  }

  private end(row: number): void {
    this.whose[row] = -1;
    this.spray.spouts[row * SPOUT.size + SPOUT.flow] = 0;
    this.puddles.lift(row);
    this.active = this.whose.some((index) => index >= 0);
  }

  dispose(): void {
    this.spray.dispose();
    this.puddles.dispose();
  }
}

/** A course's hydrants and their water, as its art and its race hold them. */
export type CourseHydrants = HydrantWater;

/** The water of the hydrants among `placed`, their stubs drawn in `material`; null where none stands. */
export function hydrantWaterOf(placed: readonly Placed[], material: THREE.Material): CourseHydrants | null {
  const hydrants = new Map([...placed.entries()].filter(([, prop]) => prop.prefab === PREFAB.hydrant));
  return hydrants.size === 0 ? null : new HydrantWater(hydrants, material);
}
