import type * as THREE from "three";
import { PARTY_WALL, SHELL_WALL, type InteriorPlan } from "../../world/openworld/interior-kinds.ts";
import { soupOf } from "../mesh-census.test-util.ts";
import { coplanarOverlaps } from "../mesh-coplanar.test-util.ts";
import { buildShell, detailSteps } from "./interior-build.ts";

/** A room's furnishing with every step of it made. */
export function buildDetail(plan: InteriorPlan) {
  const steps = detailSteps(plan);
  for (;;) {
    const step = steps.next();
    if (step.done === true) return step.value;
  }
}

/** A piece smaller than this (m) in any dimension is a plate or a rod, not a solid that hides what lies inside it. */
const SOLID_MIN_M = 0.02;
/** How far (m) a fight's middle is moved along its face's normal to ask what stands there. */
const PROBE_M = 0.01;

type Box = readonly [number, number, number, number, number, number];

/** Each piece's bounds when it is a solid, else null. */
function solidBoxes(geometries: readonly THREE.BufferGeometry[]): (Box | null)[] {
  return geometries.map((geometry) => {
    geometry.computeBoundingBox();
    const { min, max } = geometry.boundingBox!;
    return Math.min(max.x - min.x, max.y - min.y, max.z - min.z) >= SOLID_MIN_M ? [min.x, min.y, min.z, max.x, max.y, max.z] : null;
  });
}

/** The index of the piece each triangle of the soup of `geometries` belongs to. */
function ownersOf(geometries: readonly THREE.BufferGeometry[]): number[] {
  const owner: number[] = [];
  for (const [piece, geometry] of geometries.entries()) {
    const corners = geometry.index === null ? geometry.getAttribute("position").count : geometry.index.count;
    for (let at = 0; at < corners / 3; at++) owner.push(piece);
  }
  return owner;
}

/** The unit normal of triangle `t` of a soup. */
function normalOf(soup: Float32Array, t: number): [number, number, number] {
  const o = t * 9;
  const ux = soup[o + 3]! - soup[o]!;
  const uy = soup[o + 4]! - soup[o + 1]!;
  const uz = soup[o + 5]! - soup[o + 2]!;
  const vx = soup[o + 6]! - soup[o]!;
  const vy = soup[o + 7]! - soup[o + 1]!;
  const vz = soup[o + 8]! - soup[o + 2]!;
  const nx = uy * vz - uz * vy;
  const ny = uz * vx - ux * vz;
  const nz = ux * vy - uy * vx;
  const length = Math.sqrt(nx * nx + ny * ny + nz * nz);
  return [nx / length, ny / length, nz / length];
}

const insideBox = (box: Box, p: readonly number[]): boolean => p[0]! > box[0] && p[0]! < box[3] && p[1]! > box[1] && p[1]! < box[4] && p[2]! > box[2] && p[2]! < box[5];

/**
 * The area (m²) of every overlap of two same-facing coplanar faces of different paint, between a piece of the room's furnishings or detail and any piece, that looks into the room: its face's middle,
 * moved a centimetre out along its normal, lies inside the room's walls over the ground floor and inside no other solid piece. Two such faces fight for the depth buffer.
 */
export function roomFightArea(plan: InteriorPlan): number {
  const shell = buildShell(plan).solid;
  const pieces = [...shell, ...buildDetail(plan).solid];
  const geometries = pieces.map((piece) => piece[0]);
  const soup = soupOf(geometries);
  const owner = ownersOf(geometries);
  const boxes = solidBoxes(geometries);
  const halfDepth = plan.depth / 2 - SHELL_WALL;
  const halfWidth = plan.width / 2 - PARTY_WALL;
  let area = 0;
  for (const fight of coplanarOverlaps(soup)) {
    const a = owner[fight.a]!;
    const b = owner[fight.b]!;
    if (!fight.same || pieces[a]![1] === pieces[b]![1] || (a < shell.length && b < shell.length)) continue;
    const n = normalOf(soup, fight.a);
    const probe = [0, 1, 2].map((k) => fight.at[k]! + n[k]! * PROBE_M);
    if (Math.abs(probe[0]!) >= halfDepth || Math.abs(probe[2]!) >= halfWidth || probe[1]! <= plan.floors[0]!) continue;
    if (boxes.some((box, piece) => piece !== a && piece !== b && box !== null && insideBox(box, probe))) continue;
    area += fight.areaM2;
  }
  return area;
}
