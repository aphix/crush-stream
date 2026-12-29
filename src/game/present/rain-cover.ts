import * as THREE from "three";
import { detCos, detSin } from "../kernel/physics-core.js";
import { PREFABS } from "../world/catalog.ts";
import { PREFAB } from "../world/constants.ts";
import type { Placed } from "../world/placements.ts";
import { BAY, bayStackOf, type Frontage } from "../world/openworld/openworld-facade-solids.ts";
import type { Roof } from "../world/openworld/openworld-roofs.ts";

/** Side (m) of one square of the city's picture. */
const CELL = 0.5;
/** The highest top (m) a byte of the picture stands for; the city's highest roof is at 20.3 m. */
export const COVER_REACH = 25.5;
const BYTE = 255;
/** A street lamp lights the rain this far (m) round it. */
const LAMP_REACH = 6;
/** The furniture somebody can shelter under. */
const SHELTERS: readonly string[] = [PREFAB.busShelter, PREFAB.pavilion];

/**
 * The city from above as the rain meets it, one square of `CELL` m a texel: in red the top of the roof over it (none: 0, a share of `COVER_REACH`), in green how brightly the street lamps light the air over it.
 * Every square a roof or a house's bay touches is under it, so no drop falls inside a wall. Drawn once as the city is laid out.
 */
export class RainCover {
  readonly texture: THREE.DataTexture;
  /** The picture's low corner (x, z) in xy, texels a metre in z. */
  readonly rect: THREE.Vector4;
  private readonly texels: Uint8Array;
  private readonly columns: number;
  private readonly rows: number;

  constructor(halfX: number, halfZ: number, roofs: readonly Roof[], houses: readonly Frontage[], placed: readonly Placed[]) {
    this.columns = 2 * Math.ceil(halfX / CELL);
    this.rows = 2 * Math.ceil(halfZ / CELL);
    this.rect = new THREE.Vector4((-this.columns / 2) * CELL, (-this.rows / 2) * CELL, 1 / CELL, 0);
    this.texels = new Uint8Array(2 * this.columns * this.rows);
    for (const roof of roofs) this.shelter(roof.x, roof.z, roof.yaw, roof.halfDepth, roof.halfWidth, roof.top);
    for (const { x, z, yaw, storeys } of houses) {
      const cos = detCos(yaw);
      const sin = detSin(yaw);
      this.shelter(x + (cos * BAY.out) / 2 + sin * BAY.across, z - (sin * BAY.out) / 2 + cos * BAY.across, yaw, BAY.out / 2, BAY.width / 2, bayStackOf(storeys).top);
    }
    for (const prop of placed) {
      if (prop.prefab === PREFAB.acornLamp) this.light(prop.x, prop.z);
      if (!SHELTERS.includes(prop.prefab)) continue;
      const [x, y, z] = PREFABS[prop.prefab].size;
      this.shelter(prop.x, prop.z, prop.yaw, x / 2, z / 2, prop.y + y);
    }
    this.texture = new THREE.DataTexture(this.texels, this.columns, this.rows, THREE.RGFormat);
    this.texture.needsUpdate = true;
  }

  /** The top (m) of the roof over (x, z); 0 under the open sky. */
  topAt(x: number, z: number): number {
    const column = Math.floor((x - this.rect.x) * this.rect.z);
    const row = Math.floor((z - this.rect.y) * this.rect.z);
    if (column < 0 || row < 0 || column >= this.columns || row >= this.rows) return 0;
    return (this.texels[2 * (row * this.columns + column)]! / BYTE) * COVER_REACH;
  }

  dispose(): void {
    this.texture.dispose();
  }

  /** shortcut: the upright box round a roof stands for it, exact while every house faces north or south; turn the box when one stands askew. */
  private shelter(x: number, z: number, yaw: number, halfAlong: number, halfAcross: number, top: number): void {
    const cos = Math.abs(detCos(yaw));
    const sin = Math.abs(detSin(yaw));
    const byte = Math.round((Math.min(top, COVER_REACH) / COVER_REACH) * BYTE);
    this.each(x, z, cos * halfAlong + sin * halfAcross, sin * halfAlong + cos * halfAcross, (at) => void (this.texels[at] = Math.max(this.texels[at]!, byte)));
  }

  private light(x: number, z: number): void {
    this.each(x, z, LAMP_REACH, LAMP_REACH, (at, dx, dz) => {
      const near = Math.max(0, 1 - Math.sqrt(dx * dx + dz * dz) / LAMP_REACH);
      this.texels[at + 1] = Math.max(this.texels[at + 1]!, Math.round(near * near * BYTE));
    });
  }

  /** Every square the box `halfX` by `halfZ` m about (x, z) touches: its first byte and its middle's distance from (x, z). */
  private each(x: number, z: number, halfX: number, halfZ: number, visit: (at: number, dx: number, dz: number) => void): void {
    const cellOf = (value: number, low: number, count: number): number => Math.max(0, Math.min(count - 1, Math.floor((value - low) * this.rect.z)));
    const last = cellOf(x + halfX, this.rect.x, this.columns);
    for (let row = cellOf(z - halfZ, this.rect.y, this.rows); row <= cellOf(z + halfZ, this.rect.y, this.rows); row++) {
      for (let column = cellOf(x - halfX, this.rect.x, this.columns); column <= last; column++) {
        visit(2 * (row * this.columns + column), this.rect.x + (column + 0.5) * CELL - x, this.rect.y + (row + 0.5) * CELL - z);
      }
    }
  }
}
