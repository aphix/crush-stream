import * as THREE from "three";
import { mergeGeometries } from "three/addons/utils/BufferGeometryUtils.js";
import { detAtan2, detCos, detSin, hypot2 } from "../../kernel/physics-core.js";
import type { InteriorSolid } from "../../world/openworld/interior-plan.ts";
import type { Cell, CellDoor } from "../../world/openworld/openworld-cells.ts";
import { DOOR_SWING_SECONDS, INTERIOR_NEAR } from "./interior-constants.ts";

/** A leaf's bars, rails and lock (m), and how far it swings (rad): a little short of square, clear of the bars it hinges on. */
const LEAF = { bar: 0.03, gap: 0.12, crossbar: 0.06, crossbarHeights: [0, 0.95], lock: 0.16, swing: 0.47 * Math.PI } as const;
/** The bars' steel under the cells' own lamps: they are baked into the room, which a leaf that moves is not. */
const LEAF_COLOUR = 0x5f676c;

const _matrix = new THREE.Matrix4();
const _position = new THREE.Vector3();
const _rotation = new THREE.Quaternion();
const _scale = new THREE.Vector3(1, 1, 1);
const _up = new THREE.Vector3(0, 1, 0);

/** A barred leaf from its hinge's foot along +x. */
function leafGeometry({ width, height }: CellDoor): THREE.BufferGeometry {
  const { bar, gap, crossbar, crossbarHeights, lock } = LEAF;
  const parts: THREE.BufferGeometry[] = [];
  const box = (w: number, h: number, d: number, x: number, y: number): void => void parts.push(new THREE.BoxGeometry(w, h, d).translate(x, y + h / 2, 0));
  const gaps = Math.round(width / gap);
  for (let at = 0; at <= gaps; at++) box(bar, height, bar, bar / 2 + (at / gaps) * (width - bar), 0);
  for (const up of [...crossbarHeights, height - crossbar]) box(width, crossbar, crossbar, width / 2, up);
  box(lock, lock, 1.4 * crossbar, width - lock / 2, crossbarHeights[1] - lock / 3);
  const merged = mergeGeometries(parts);
  for (const part of parts) part.dispose();
  return merged;
}

/** The holding cells' barred doors in one draw: each swings into the station's room while its cell's door is to stand open, and is solid only when it is quite shut. */
export class CellDoors {
  readonly mesh: THREE.InstancedMesh;
  private readonly cells: readonly Cell[];
  private readonly openness: Float32Array;

  constructor(cells: readonly Cell[]) {
    this.cells = cells;
    this.openness = new Float32Array(cells.length);
    this.mesh = new THREE.InstancedMesh(leafGeometry(cells[0]!.door), new THREE.MeshBasicMaterial({ color: LEAF_COLOUR }), cells.length);
    this.mesh.name = "cell-doors";
    for (let at = 0; at < cells.length; at++) this.place(at);
    this.mesh.computeBoundingSphere();
    // A leaf swings out of the sphere of the shut ones.
    this.mesh.boundingSphere!.radius += cells[0]!.door.width;
  }

  /** `open`: 1 for each cell whose door is to stand open (null: all shut). True when a door has become solid or is so no more. */
  update(eyeX: number, eyeZ: number, dt: number, open: Uint8Array | null): boolean {
    const { hingeX, hingeZ } = this.cells[0]!.door;
    this.mesh.visible = hypot2(hingeX - eyeX, hingeZ - eyeZ) <= INTERIOR_NEAR;
    const step = dt / DOOR_SWING_SECONDS;
    let changed = false;
    for (let at = 0; at < this.cells.length; at++) {
      const was = this.openness[at]!;
      const next = open !== null && open[at] === 1 ? Math.min(1, was + step) : Math.max(0, was - step);
      if (next === was) continue;
      this.openness[at] = next;
      this.place(at);
      this.mesh.instanceMatrix.needsUpdate = true;
      if ((was === 0) !== (next === 0)) changed = true;
    }
    return changed;
  }

  /** The shut doors, for the physics. */
  solids(): InteriorSolid[] {
    return this.cells.filter((_, at) => this.openness[at] === 0).map((cell) => cell.door.shut);
  }

  dispose(): void {
    this.mesh.geometry.dispose();
    const { material } = this.mesh;
    if (!Array.isArray(material)) material.dispose();
    this.mesh.dispose();
    this.mesh.removeFromParent();
  }

  private place(at: number): void {
    const { door, floorY } = this.cells[at]!;
    const angle = this.openness[at]! * LEAF.swing;
    const alongX = door.closedX * detCos(angle) + door.openX * detSin(angle);
    const alongZ = door.closedZ * detCos(angle) + door.openZ * detSin(angle);
    _rotation.setFromAxisAngle(_up, detAtan2(-alongZ, alongX));
    this.mesh.setMatrixAt(at, _matrix.compose(_position.set(door.hingeX, floorY, door.hingeZ), _rotation, _scale));
  }
}
