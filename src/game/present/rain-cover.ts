import * as THREE from "three";
import { detCos, detSin } from "../kernel/physics-core.js";
import { PREFABS } from "../world/catalog.ts";
import { PREFAB } from "../world/constants.ts";
import type { Ground } from "../world/ground.ts";
import type { Placed } from "../world/placements.ts";
import { CELL, type Track } from "../world/track.ts";
import { BAY, bayStackOf, type Frontage } from "../world/openworld/openworld-facade-solids.ts";
import type { Roof } from "../world/openworld/openworld-roofs.ts";
import { TUNNEL_SHELL, TUNNEL_SIDE } from "./track-mesh.ts";

/** Side (m) of one square of the city's picture. */
const CITY_CELL = 0.5;
/** The highest top (m) a byte of the city's picture stands for; its highest roof is at 20.3 m. */
const COVER_REACH = 25.5;
const BYTE = 255;
/** A course of more squares than this is drawn in squares of twice the side: its picture is 4 MB at most. */
const MOST_SQUARES = 1e6;
/** A lamp of its own size lights the rain this far (m) round it. */
const LAMP_REACH = 6;
/** Squares whose top is this far (m) over a lamp's foot are over its light. */
const OVER_LAMP = 4;
/** The furniture somebody can shelter under. */
const SHELTERS: readonly string[] = [PREFAB.busShelter, PREFAB.pavilion];

/** A place seen from above: over each square of `cell` m the top (m) of what the rain falls on, and how brightly lamps light the air over it (0 to 1). */
class CoverPlan {
  readonly minX: number;
  readonly minZ: number;
  readonly cell: number;
  readonly columns: number;
  readonly rows: number;
  readonly tops: Float32Array;
  readonly lamps: Float32Array;

  constructor(minX: number, minZ: number, columns: number, rows: number, cell: number) {
    this.minX = minX;
    this.minZ = minZ;
    this.cell = cell;
    this.columns = columns;
    this.rows = rows;
    this.tops = new Float32Array(columns * rows);
    this.lamps = new Float32Array(columns * rows);
  }

  /** shortcut: the upright box round a roof stands for it, exact while every house faces north or south; turn the box when one stands askew. */
  shelter(x: number, z: number, yaw: number, halfAlong: number, halfAcross: number, top: number): void {
    const cos = Math.abs(detCos(yaw));
    const sin = Math.abs(detSin(yaw));
    this.each(x, z, cos * halfAlong + sin * halfAcross, sin * halfAlong + cos * halfAcross, (at) => void (this.tops[at] = Math.max(this.tops[at]!, top)));
  }

  /** The course's lamps and what one can stand under. */
  furnish(placed: readonly Placed[]): void {
    for (const prop of placed) {
      if (prop.prefab === PREFAB.acornLamp || prop.prefab === PREFAB.lamp) this.light(prop);
      if (!SHELTERS.includes(prop.prefab)) continue;
      const [x, y, z] = PREFABS[prop.prefab].size;
      this.shelter(prop.x, prop.z, prop.yaw, (x * prop.sx) / 2, (z * prop.sz) / 2, prop.y + y * prop.sy);
    }
  }

  private light({ x, y, z, sy }: Placed): void {
    const reach = LAMP_REACH * sy;
    this.each(x, z, reach, reach, (at, dx, dz) => {
      if (this.tops[at]! > y + OVER_LAMP * sy) return;
      const near = Math.max(0, 1 - Math.sqrt(dx * dx + dz * dz) / reach);
      this.lamps[at] = Math.max(this.lamps[at]!, near * near);
    });
  }

  /** Every square the box `halfX` by `halfZ` m about (x, z) touches: its place and its middle's distance from (x, z). */
  private each(x: number, z: number, halfX: number, halfZ: number, visit: (at: number, dx: number, dz: number) => void): void {
    const { cell, minX, minZ, columns, rows } = this;
    const cellOf = (value: number, low: number, count: number): number => Math.max(0, Math.min(count - 1, Math.floor((value - low) / cell)));
    const last = cellOf(x + halfX, minX, columns);
    for (let row = cellOf(z - halfZ, minZ, rows); row <= cellOf(z + halfZ, minZ, rows); row++) {
      for (let column = cellOf(x - halfX, minX, columns); column <= last; column++) visit(row * columns + column, minX + (column + 0.5) * cell - x, minZ + (row + 0.5) * cell - z);
    }
  }
}

/**
 * A place from above as the rain meets it, a texel a square: in red the top it falls on, in green how brightly the lamps light the air over it. Drawn once as the weather comes.
 * The city's is in bytes over a flat street at 0; a course's, hills and all, in half floats.
 */
export class RainCover {
  readonly texture: THREE.DataTexture;
  /** The picture's low corner (x, z) in xy, texels a metre in z, the metres a red of 1 stands for in w. */
  readonly rect: THREE.Vector4;
  private readonly texels: Uint8Array | Uint16Array;
  private readonly columns: number;
  private readonly rows: number;

  constructor(plan: CoverPlan, isFlat: boolean) {
    const { columns, rows, tops, lamps } = plan;
    this.columns = columns;
    this.rows = rows;
    this.rect = new THREE.Vector4(plan.minX, plan.minZ, 1 / plan.cell, isFlat ? COVER_REACH : 1);
    this.texels = isFlat ? new Uint8Array(2 * tops.length) : new Uint16Array(2 * tops.length);
    for (let at = 0; at < tops.length; at++) {
      this.texels[2 * at] = isFlat ? Math.round((Math.min(tops[at]!, COVER_REACH) / COVER_REACH) * BYTE) : THREE.DataUtils.toHalfFloat(tops[at]!);
      this.texels[2 * at + 1] = isFlat ? Math.round(lamps[at]! * BYTE) : THREE.DataUtils.toHalfFloat(lamps[at]!);
    }
    this.texture = new THREE.DataTexture(this.texels, columns, rows, THREE.RGFormat, isFlat ? THREE.UnsignedByteType : THREE.HalfFloatType);
    this.texture.needsUpdate = true;
  }

  /** The top (m) the rain falls on over (x, z); 0 past the picture. */
  topAt(x: number, z: number): number {
    const column = Math.floor((x - this.rect.x) * this.rect.z);
    const row = Math.floor((z - this.rect.y) * this.rect.z);
    if (column < 0 || row < 0 || column >= this.columns || row >= this.rows) return 0;
    const top = this.texels[2 * (row * this.columns + column)]!;
    return this.texels instanceof Uint8Array ? (top / BYTE) * COVER_REACH : THREE.DataUtils.fromHalfFloat(top);
  }

  dispose(): void {
    this.texture.dispose();
  }
}

/** The city's: every square a roof or a house's bay touches is under it, so no drop falls inside a wall. */
export function cityCover(halfX: number, halfZ: number, roofs: readonly Roof[], houses: readonly Frontage[], placed: readonly Placed[]): RainCover {
  const columns = 2 * Math.ceil(halfX / CITY_CELL);
  const rows = 2 * Math.ceil(halfZ / CITY_CELL);
  const plan = new CoverPlan((-columns / 2) * CITY_CELL, (-rows / 2) * CITY_CELL, columns, rows, CITY_CELL);
  for (const roof of roofs) plan.shelter(roof.x, roof.z, roof.yaw, roof.halfDepth, roof.halfWidth, roof.top);
  for (const { x, z, yaw, storeys } of houses) {
    const cos = detCos(yaw);
    const sin = detSin(yaw);
    plan.shelter(x + (cos * BAY.out) / 2 + sin * BAY.across, z - (sin * BAY.out) / 2 + cos * BAY.across, yaw, BAY.out / 2, BAY.width / 2, bayStackOf(storeys).top);
  }
  plan.furnish(placed);
  return new RainCover(plan, true);
}

/** A race course's: its ground, its bridges' decks, and the tunnels' roofs over their floors. */
export function courseCover(track: Track, placed: readonly Placed[]): RainCover {
  const ground = track.ground();
  const { nx, nz, roofed } = ground;
  const { drawn } = ground.terrainCells;
  const step = nx * nz > MOST_SQUARES ? 2 : 1;
  const plan = new CoverPlan(ground.minX - CELL / 2, ground.minZ - CELL / 2, Math.ceil(nx / step), Math.ceil(nz / step), CELL * step);
  for (let row = 0; row < plan.rows; row++) {
    for (let column = 0; column < plan.columns; column++) {
      const node = row * step * nx + column * step;
      plan.tops[row * plan.columns + column] = drawn[node]! + (roofed.length > 0 && roofed[node] === 1 ? TUNNEL_SIDE + TUNNEL_SHELL : 0);
    }
  }
  const { path } = track;
  for (let k = 0; k < path.count; k++) {
    if (path.deck[k] !== 1) continue;
    for (let across = -path.half[k]! - path.runR[k]!; across <= path.half[k]! + path.runL[k]!; across += CELL / 2) {
      const x = path.x[k]! + path.tz[k]! * across;
      const z = path.z[k]! - path.tx[k]! * across;
      plan.shelter(x, z, 0, 0, 0, ground.heightAt(x, z));
    }
  }
  plan.furnish(placed);
  return new RainCover(plan, false);
}

/** An open ground's (the derby's), `half` m to every side of its middle. */
export function openCover(ground: Ground, half: number): RainCover {
  const plan = new CoverPlan(-half, -half, 2 * half, 2 * half, 1);
  for (let row = 0; row < plan.rows; row++) for (let column = 0; column < plan.columns; column++) plan.tops[row * plan.columns + column] = Math.max(0, ground.heightAt(column + 0.5 - half, row + 0.5 - half));
  return new RainCover(plan, false);
}
