import { detCos, detSin } from "../kernel/physics-core.js";
import * as THREE from "three";
import { createCrowdPoses, type CrowdPoses } from "../ai/civilians/crowd-poses.ts";
import { FRAME_HZ } from "../kernel/constants.ts";
import { mulberry32 } from "../world/placements.ts";
import type { CrowdSight } from "./civilian-art.ts";
import { SightField } from "./openworld-sight.ts";
import { LOOK } from "../ai/civilians/civilian-crowd-constants.ts";

const LOOK_STEP = 0x9e3779b1;
/** The look word's two species bits (person 0, cat 1, dog 2). */
const SPECIES_BITS = 3;

/** A sight field that sees what stands where `sees` says. */
export function sightWhere(sees: (x: number, z: number) => boolean): CrowdSight {
  const probe = { x: 0, z: 0, radius: 0, yaw: 0, halfDepth: 0, halfWidth: 0, top: 0, under: Infinity, feet: 0 };
  return { probe, seenAtProbe: () => sees(probe.x, probe.z) };
}

/** A sight field that sees everyone, and the length of the frame (s) the art is told passed. */
export const IN_SIGHT: CrowdSight = new SightField([], 0);
export const FRAME_SECONDS = 1 / FRAME_HZ;

/** A crowd of `count` shown civilians at the origin, standing still, each in its own look (every one a person: the species bits are cleared). */
export function emptyPoses(count: number): CrowdPoses {
  const poses = createCrowdPoses(count);
  poses.shown.fill(1);
  for (let civilian = 0; civilian < count; civilian++) poses.look[civilian] = Math.imul(civilian + 1, LOOK_STEP) & ~(SPECIES_BITS << LOOK.speciesShift);
  return poses;
}

/** Civilians standing down the x axis at `distances` (m), the eye at the origin. */
export function posesAlongStreet(distances: readonly number[]): CrowdPoses {
  const poses = emptyPoses(distances.length);
  for (const [civilian, distance] of distances.entries()) poses.x[civilian] = distance;
  return poses;
}

/** `count` civilians scattered over a disc of `radius` (m) round the origin, walking, from seed `seed`. */
export function posesScattered(count: number, radius: number, seed: number): CrowdPoses {
  const poses = emptyPoses(count);
  const random = mulberry32(seed);
  for (let civilian = 0; civilian < count; civilian++) {
    const angle = random() * Math.PI * 2;
    const distance = Math.sqrt(random()) * radius;
    poses.x[civilian] = detCos(angle) * distance;
    poses.z[civilian] = detSin(angle) * distance;
    poses.yaw[civilian] = random() * Math.PI * 2;
    poses.stride[civilian] = random() * Math.PI * 2;
    poses.speed[civilian] = 1;
  }
  return poses;
}

/** Draws a renderer would issue for everything visible under `root`: each visible mesh, an instanced one only with instances. */
export function drawCalls(root: THREE.Object3D): number {
  let calls = 0;
  root.traverseVisible((object) => {
    if (object instanceof THREE.InstancedMesh ? object.count > 0 : object instanceof THREE.Mesh) calls++;
  });
  return calls;
}
