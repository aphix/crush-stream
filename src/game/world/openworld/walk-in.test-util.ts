import { detCos, detSin, hypot2 } from "../../kernel/physics-core.js";
import type { Ground } from "../ground.ts";
import { interiorEnvelope, interiorSolids, type InteriorSolid } from "./interior-plan.ts";
import type { Place } from "./walk-graph.ts";

/** Half as wide as the player's walker is between two walls, the highest step he takes, and how far apart the points are that his way is looked for on (m). */
const WALKER_HALF = 0.29;
const WALKER_STEP = 0.35;
const GRID = 0.1;
/** A solid lower than this over his feet he steps on, and one higher than this he passes under (m). */
const STEP = 0.4;
const TALL = 1.8;
/** He starts this far (m) out of a door, in the street. */
const OUT = 0.6;

/** All that is solid of `building` and of the `rooms` of their own in it; the envelope's columns reach under the ground, which is sunk over a cellar. */
export function solidsIn(building: Place, rooms: readonly Place[]): InteriorSolid[] {
  return [...interiorEnvelope(building).map((column) => ({ ...column, y0: -Infinity, y1: Infinity })), ...interiorSolids(building), ...rooms.flatMap((room) => interiorSolids(room))];
}

/** Everywhere the player's walker gets to from the street before the door at (doorX, doorZ) of `building`, over `ground` and among `solids`: his points with the height he stands at, no more than a step outside the walls. */
export function wayFrom(building: Place, ground: Ground, solids: readonly InteriorSolid[], doorX: number, doorZ: number): { x: number; y: number; z: number }[] {
  const x = doorX + OUT * detCos(building.yaw);
  const z = doorZ - OUT * detSin(building.yaw);
  const alongX = Math.abs(detCos(building.yaw)) > 0.5;
  const halfX = (alongX ? building.depth : building.width) / 2;
  const halfZ = (alongX ? building.width : building.depth) / 2;
  const reached = [{ x, y: ground.heightAt(x, z, 0.5), z }];
  const seen = new Set<string>();
  for (const at of reached) {
    for (const [stepX, stepZ] of [[GRID, 0], [-GRID, 0], [0, GRID], [0, -GRID]] as const) {
      const [px, pz] = [at.x + stepX, at.z + stepZ];
      if (Math.abs(px - building.x) > halfX + 1 || Math.abs(pz - building.z) > halfZ + 1) continue;
      const tops = solids.filter((solid) => px > solid.x0 && px < solid.x1 && pz > solid.z0 && pz < solid.z1 && solid.y1 <= at.y + WALKER_STEP).map((solid) => solid.y1);
      const y = Math.max(ground.heightAt(px, pz, at.y), ...tops);
      const key = `${Math.round((px - x) / GRID)} ${Math.round((pz - z) / GRID)} ${Math.round(y)}`;
      if (y < at.y - WALKER_STEP || seen.has(key)) continue;
      seen.add(key);
      const isShut = solids.some((solid) => solid.y1 > y + STEP && solid.y0 < y + TALL && hypot2(Math.max(solid.x0 - px, 0, px - solid.x1), Math.max(solid.z0 - pz, 0, pz - solid.z1)) < WALKER_HALF);
      if (!isShut) reached.push({ x: px, y, z: pz });
    }
  }
  return reached;
}
