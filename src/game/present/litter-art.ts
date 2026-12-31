import * as THREE from "three";
import { BIN_ROOM, LITTER, LITTER_CAP, NO_PIECE, PIECE, PIECE_INTS, type LitterTable } from "../ai/civilians/litter-table.ts";
import { MAT } from "../kernel/material-ids.ts";
import { hypot2 } from "../kernel/physics-core.js";
import { hash01 } from "../kernel/scalar.ts";
import { tagMaterial } from "../vehicle/material-class.ts";
import type { DrawnFloor } from "./civilian-pose.ts";
import { askStreet, LIFTED, POINT } from "./street-lift.ts";
import { activeGround } from "../world/ground.ts";
import { itemOfLitter } from "../world/openworld/held-items.ts";
import { STREET_KIT } from "../world/street-kit.ts";
import { heldGeometry } from "./held-art.ts";
import { box, painted } from "./prefab-pieces.ts";

const NEWSPRINT = 0xd9d5c8;
const NEWSPRINT_FOLD = 0xc4bfb0;
const DOG_BROWN = 0x4a3220;
const CENTIMETRE = 0.01;
/** A piece farther than this (m) from the eye is under a pixel or two high and is not drawn. */
const DRAWN_WITHIN = 45;
/** The eye moves this far (m) before what is near it is asked again. */
const EYE_STEP = 2;

/** How a thing of each kind (`LITTER`) lies: rolled over by this angle (rad) on the ground, its middle this high (m) then, and this high standing on a bench. */
const LIES: Readonly<Record<number, { readonly roll: number; readonly low: number; readonly standing: number }>> = {
  [LITTER.cup]: { roll: Math.PI / 2 - 0.1, low: 0.042, standing: 0.055 },
  [LITTER.can]: { roll: Math.PI / 2, low: 0.033, standing: 0.058 },
  [LITTER.bottle]: { roll: Math.PI / 2, low: 0.03, standing: 0.065 },
  [LITTER.takeaway]: { roll: 0, low: 0.05, standing: 0.05 },
  [LITTER.paper]: { roll: 0, low: 0.004, standing: 0.004 },
  [LITTER.mess]: { roll: 0, low: 0.012, standing: 0.012 },
  [LITTER.soda]: { roll: Math.PI / 2 - 0.04, low: 0.04, standing: 0.075 },
  [LITTER.slice]: { roll: 0, low: 0.052, standing: 0.052 },
  [LITTER.sandwich]: { roll: Math.PI / 2, low: 0.035, standing: 0.085 },
  [LITTER.burger]: { roll: Math.PI / 2, low: 0.032, standing: 0.05 },
  [LITTER.fries]: { roll: Math.PI / 2, low: 0.034, standing: 0.062 },
  [LITTER.hotDog]: { roll: Math.PI / 2, low: 0.028, standing: 0.08 },
  [LITTER.bagel]: { roll: Math.PI / 2, low: 0.04, standing: 0.045 },
  [LITTER.groceries]: { roll: 0, low: 0.5, standing: 0.5 },
  [LITTER.wrapper]: { roll: 0, low: 0.024, standing: 0.024 },
  [LITTER.bat]: { roll: Math.PI / 2, low: 0.034, standing: 0.08 },
  [LITTER.stick]: { roll: Math.PI / 2, low: 0.018, standing: 0.09 },
};

/** A newspaper lying half open: two leaves, one lifted. */
function paperGeometry(): THREE.BufferGeometry {
  return painted([
    [box(0.28, 0.006, 0.38, -0.13, 0, 0), NEWSPRINT, MAT.CARDBOARD],
    [box(0.28, 0.005, 0.37, 0, 0, 0).rotateZ(0.22).translate(0.13, 0.03, 0.01), NEWSPRINT_FOLD, MAT.CARDBOARD],
  ]);
}

/** What a dog left and its person did not bag. */
function messGeometry(): THREE.BufferGeometry {
  return painted([
    [box(0.1, 0.028, 0.045, 0, 0, 0), DOG_BROWN, MAT.SOIL],
    [box(0.06, 0.026, 0.038, 0, 0, 0).rotateY(0.8).translate(0.02, 0.022, 0.01), DOG_BROWN, MAT.SOIL],
  ]);
}

/** The shape of a kind of litter about the middle a hand has it by: what lies in the street is what was held. */
function litterGeometry(kind: keyof typeof LITTER): THREE.BufferGeometry {
  if (kind === "mess") return messGeometry();
  return kind === "paper" ? paperGeometry() : heldGeometry(itemOfLitter(kind));
}

/** What stands out of a bin that is full: a card pail, a sheet and a bottle's neck over its rim. */
function heapGeometry(): THREE.BufferGeometry {
  return painted([
    [box(0.16, 0.12, 0.15, 0.05, 0.05, 0.04).rotateY(0.5), 0xf2efe6, MAT.CARDBOARD],
    [box(0.26, 0.02, 0.2, 0, 0, 0).rotateZ(0.7).translate(-0.12, 0.08, 0.02), NEWSPRINT, MAT.CARDBOARD],
    [box(0.13, 0.17, 0.1, -0.02, 0.06, -0.12), 0x2a2c30, MAT.PLASTIC],
  ]);
}

const _matrix = new THREE.Matrix4();
const _turn = new THREE.Quaternion();
const _euler = new THREE.Euler(0, 0, 0, "YXZ");
const _at = new THREE.Vector3();
const ONE = new THREE.Vector3(1, 1, 1);

/** All the city's litter in one draw (a draw a shown piece, seldom over eight, where the browser lacks `WEBGL_multi_draw`): a batch with an instance for each slot of the table and a heap for each bin, rewritten only when the table changed. */
export class LitterArt {
  readonly mesh: THREE.BatchedMesh;
  private readonly table: LitterTable;
  private readonly shapes: Int32Array;
  private readonly bins: number;
  private version = -1;
  private eyeX = Infinity;
  private eyeZ = Infinity;
  private readonly isLifted: (x: number, z: number) => boolean;

  /** `isLifted`: the piece the table has at (x, z) is in somebody's hand already. */
  constructor(table: LitterTable, isLifted: (x: number, z: number) => boolean) {
    this.table = table;
    this.isLifted = isLifted;
    this.bins = table.bins.length / 2;
    const kinds = Object.keys(LITTER) as (keyof typeof LITTER)[];
    const geometries = [...kinds.map(litterGeometry), heapGeometry()];
    const vertices = geometries.reduce((sum, geometry) => sum + geometry.getAttribute("position").count, 0);
    const material = tagMaterial(new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.8, metalness: 0 }), MAT.CARDBOARD);
    this.mesh = new THREE.BatchedMesh(LITTER_CAP + this.bins, vertices, 0, material);
    this.mesh.name = "city-litter";
    this.mesh.receiveShadow = true;
    this.mesh.sortObjects = false;
    this.mesh.frustumCulled = false;
    this.mesh.raycast = () => {};
    this.shapes = Int32Array.from(geometries, (geometry) => this.mesh.addGeometry(geometry));
    const heap = this.shapes[kinds.length]!;
    for (let slot = 0; slot < LITTER_CAP; slot++) this.mesh.addInstance(this.shapes[0]!);
    const rim = STREET_KIT.litterBin[1];
    for (let bin = 0; bin < this.bins; bin++) {
      const instance = this.mesh.addInstance(heap);
      const x = table.bins[bin * 2]!;
      const z = table.bins[bin * 2 + 1]!;
      this.mesh.setMatrixAt(instance, _matrix.makeRotationY(hash01(bin, 1) * Math.PI * 2).setPosition(x, activeGround().heightAt(x, z) + rim, z));
    }
  }

  /** How high the street is drawn over the ground, set by whoever draws one: a piece lies on it. */
  floor: DrawnFloor | null = null;

  /** A piece was lifted: the next frame looks at every one again. */
  recheck(): void {
    this.eyeX = Infinity;
  }

  /** Once a frame: the changed table's pieces, and which are near enough to the eye to be drawn. */
  update(eyeX: number, eyeZ: number): void {
    const { version } = this.table;
    if (version === this.version && hypot2(eyeX - this.eyeX, eyeZ - this.eyeZ) < EYE_STEP) return;
    if (version !== this.version) this.lay();
    this.version = version;
    this.eyeX = eyeX;
    this.eyeZ = eyeZ;
    const { ints, pieceBase, binBase, bins } = this.table;
    let any = false;
    for (let slot = 0; slot < LITTER_CAP; slot++) {
      const base = pieceBase + slot * PIECE_INTS;
      const x = ints[base + PIECE.x]! * CENTIMETRE;
      const z = ints[base + PIECE.z]! * CENTIMETRE;
      const near = ints[base + PIECE.kind] !== NO_PIECE && hypot2(x - eyeX, z - eyeZ) < DRAWN_WITHIN && !this.isLifted(x, z);
      this.mesh.setVisibleAt(slot, near);
      any ||= near;
    }
    for (let bin = 0; bin < this.bins; bin++) {
      const near = ints[binBase + bin]! >= BIN_ROOM && hypot2(bins[bin * 2]! - eyeX, bins[bin * 2 + 1]! - eyeZ) < DRAWN_WITHIN;
      this.mesh.setVisibleAt(LITTER_CAP + bin, near);
      any ||= near;
    }
    this.mesh.visible = any;
  }

  /** The piece in slot `slot` slides over the ground: it is drawn at (x, z) until the table changes (`lay`). */
  slide(slot: number, x: number, z: number): void {
    this.mesh.getMatrixAt(slot, _matrix);
    // The heap a broom moves comes off the curb.
    const { ints, pieceBase } = this.table;
    const base = pieceBase + slot * PIECE_INTS;
    if (ints[base + PIECE.y] !== 0) this.mesh.setMatrixAt(slot, _matrix.setPosition(x, _matrix.elements[13]!, z));
    else this.mesh.setMatrixAt(slot, _matrix.setPosition(this.onGround(LIES[ints[base + PIECE.kind]!]!.low, x, z)));
  }

  /** Every piece where the table has it, turned its own way by its slot and the tick it fell. */
  private lay(): void {
    const { ints, pieceBase } = this.table;
    for (let slot = 0; slot < LITTER_CAP; slot++) {
      const base = pieceBase + slot * PIECE_INTS;
      const kind = ints[base + PIECE.kind]!;
      if (kind === NO_PIECE) continue;
      const { roll, low, standing } = LIES[kind]!;
      const x = ints[base + PIECE.x]! * CENTIMETRE;
      const z = ints[base + PIECE.z]! * CENTIMETRE;
      const up = ints[base + PIECE.y]! * CENTIMETRE;
      _euler.set(up > 0 ? 0 : roll, hash01(slot, ints[base + PIECE.tick]!) * Math.PI * 2, 0);
      if (up > 0) _at.set(x, activeGround().heightAt(x, z) + up + standing, z);
      else this.onGround(low, x, z);
      this.mesh.setGeometryIdAt(slot, this.shapes[kind]!);
      this.mesh.setMatrixAt(slot, _matrix.compose(_at, _turn.setFromEuler(_euler), ONE));
    }
  }

  /** `_at`: over the street as drawn at (x, z), `low` m up. */
  private onGround(low: number, x: number, z: number): THREE.Vector3 {
    const ground = activeGround().heightAt(x, z);
    POINT[0] = x;
    POINT[1] = ground;
    POINT[2] = z;
    POINT[LIFTED] = 0;
    if (this.floor !== null) askStreet(this.floor);
    return _at.set(x, ground + POINT[LIFTED]! + low, z);
  }

  dispose(): void {
    (this.mesh.material as THREE.Material).dispose();
    this.mesh.dispose();
  }
}
