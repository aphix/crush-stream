import type * as THREE from "three";
import type { Piece } from "../prefab-pieces.ts";
import { bakeCorner, type RoomLight } from "./interior-light.ts";
import { cornersOf, LIGHT_FLOATS } from "./interior-pack.ts";

/** What a corner's light is read from, besides the room: its position and its normal. */
const KEY = 6;
/** Answers held to be shared: a power of two, `SLOT_SHIFT` leaving that many bits of a hash. */
const SLOTS = 4096;
const SLOT_SHIFT = 20;

/**
 * Lights the corners of one room part's pieces a few at a time, so no frame pays for a whole room (up to 30,000 corners). More than half of a part's corners stand where an earlier one does, facing the same way:
 * those take its answer. The table of answers is one slot a hash, the last one kept: a corner that misses is lit afresh, to the same bits.
 */
export class RoomBaker {
  /** Corners the last `step` lit. */
  lit = 0;
  /** Four floats a corner (lamp r, g, b and daylight), piece by piece as `PackedMesh.add` packs them: whole once `step` has said so. Kept for the next part. */
  light = new Float32Array(0);
  private room: RoomLight | null = null;
  private pieces: readonly Piece[] = [];
  private furniture = false;
  /** The piece being lit, the next corner of it, and how many corners the pieces before it have. */
  private piece = 0;
  private corner = 0;
  private before = 0;
  private readonly key = new Float32Array(KEY);
  private readonly keyBits = new Int32Array(this.key.buffer);
  private readonly heldBits = new Int32Array(SLOTS * KEY);
  /** Per slot, where in `light` its answer stands; -1 for none. */
  private readonly heldAt = new Int32Array(SLOTS);

  /** Takes on `pieces` of `room`; `furniture`: they are furnishings. What was under way is given up. */
  begin(room: RoomLight, pieces: readonly Piece[], furniture: boolean): void {
    let corners = 0;
    for (const [geometry] of pieces) corners += cornersOf(geometry);
    if (this.light.length < corners * LIGHT_FLOATS) this.light = new Float32Array(corners * LIGHT_FLOATS);
    this.room = room;
    this.pieces = pieces;
    this.furniture = furniture;
    this.piece = 0;
    this.corner = 0;
    this.before = 0;
    this.heldAt.fill(-1);
  }

  /** Lights at most `corners` more; true once every corner is. */
  step(corners: number): boolean {
    this.lit = 0;
    while (this.piece < this.pieces.length) {
      const geometry = this.pieces[this.piece]![0];
      const count = cornersOf(geometry);
      const to = Math.min(count, this.corner + corners - this.lit);
      this.lightCorners(geometry, to);
      this.lit += to - this.corner;
      this.corner = to;
      if (to < count) return false;
      this.before += count;
      this.piece++;
      this.corner = 0;
    }
    return true;
  }

  /** Lights the current piece's corners from `corner` up to `to`. */
  private lightCorners(geometry: THREE.BufferGeometry, to: number): void {
    if (geometry.getAttribute("normal") === undefined) geometry.computeVertexNormals();
    const position = geometry.getAttribute("position");
    const normal = geometry.getAttribute("normal");
    const index = geometry.index;
    const { key, keyBits, heldBits, heldAt, light, furniture } = this;
    const room = this.room!;
    for (let corner = this.corner; corner < to; corner++) {
      const vertex = index === null ? corner : index.getX(corner);
      key[0] = position.getX(vertex);
      key[1] = position.getY(vertex);
      key[2] = position.getZ(vertex);
      key[3] = normal.getX(vertex);
      key[4] = normal.getY(vertex);
      key[5] = normal.getZ(vertex);
      const at = (this.before + corner) * LIGHT_FLOATS;
      const slot = this.slotOfKey();
      const held = heldAt[slot]!;
      if (held >= 0 && this.holdsKey(slot)) {
        for (let float = 0; float < LIGHT_FLOATS; float++) light[at + float] = light[held + float]!;
        continue;
      }
      bakeCorner(room, key[0]!, key[1]!, key[2]!, key[3]!, key[4]!, key[5]!, furniture, light, at);
      heldAt[slot] = at;
      for (let k = 0; k < KEY; k++) heldBits[slot * KEY + k] = keyBits[k]!;
    }
  }

  private slotOfKey(): number {
    let hash = 0;
    for (let k = 0; k < KEY; k++) {
      hash = Math.imul(hash ^ this.keyBits[k]!, 0x9e3779b1);
      hash ^= hash >>> 15;
    }
    return Math.imul(hash, 0x9e3779b1) >>> SLOT_SHIFT;
  }

  private holdsKey(slot: number): boolean {
    for (let k = 0; k < KEY; k++) if (this.heldBits[slot * KEY + k] !== this.keyBits[k]) return false;
    return true;
  }
}
