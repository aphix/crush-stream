import * as THREE from "three";
import { ACTIVITY } from "../ai/civilians/civilian-activity.ts";
import { chestY, type LookRay } from "../ai/civilians/civilian-look.ts";
import { type CrowdPoses, isPerson, sizeOf } from "../ai/civilians/crowd-poses.ts";
import { BODY_REACH_M } from "../present/dummy-rig.ts";
import type { MeshHit } from "../present/ragdoll-mesh.ts";

/** Who draws people, or animals, and so knows where a ray meets one of them (`CivilianArt.meets`, `AnimalArt.meets`); art that draws no bodies leaves it, and a chest is asked instead. */
export type DrawnPeople = {
  meets?(poses: CrowdPoses, row: number, ray: THREE.Ray, reach: number, out: MeshHit): boolean;
};

/** Somebody laid flat or asleep lies this much farther (m) from the chest she would have standing where her row is. */
const LIES_FARTHER = 1;

const _ray = new THREE.Ray();
const _hit: MeshHit = { slot: -1, x: 0, y: 0, z: 0, along: Infinity };

/**
 * Whom a ray meets first among those the crowd, the law and the ambulance draw, and where on them: `aim` it, `ask` each table, read the answer. A wide circle about each chest finds who is worth asking; whoever draws
 * her then says whether the ray touches her, from her soles to her hands, or goes between her legs. Whoever is asleep in a bed is not met: her row is not `shown`.
 */
export class DrawnMet {
  /** Who (`people-index`; -1: nobody), how far along the ray (m; the reach when nobody), and the world point. */
  person = -1;
  along = Infinity;
  x = 0;
  y = 0;
  z = 0;
  private readonly ray = new THREE.Ray();
  /** The rows of the table being asked that the ray passes near, and the least (m) along it each can be met. */
  private readonly near: number[] = [];
  private readonly from: number[] = [];

  aim(ray: LookRay, reach: number): void {
    this.person = -1;
    this.along = reach;
    this.ray.origin.set(ray.eyeX, ray.eyeY, ray.eyeZ);
    this.ray.direction.set(ray.dirX, ray.dirY, ray.dirZ);
  }

  /** The first `count` rows of `poses`, whose first is person `first`; none that `skip` marks. `people` and `animals` draw them; one that cannot say is met within `radius` m of her chest, as much less as she is smaller. */
  ask(first: number, poses: CrowdPoses, count: number, skip: Uint8Array | null, people: DrawnPeople | null, animals: DrawnPeople | null, radius: number): void {
    const { origin, direction } = this.ray;
    let left = 0;
    for (let row = 0; row < count; row++) {
      if (poses.shown[row] === 0 || (skip !== null && skip[row] === 1)) continue;
      const px = poses.x[row]! - origin.x;
      const pz = poses.z[row]! - origin.z;
      const level = px * direction.x + pz * direction.z;
      // Nobody reaches farther than this from the line, or from where it ends: most rows need no more than that.
      const far = this.along + FARTHEST;
      if (px * px + pz * pz > far * far) continue;
      const py = chestY(poses, row) - origin.y;
      const toChest = level + py * direction.y;
      const nearest = Math.max(0, Math.min(this.along, toChest));
      const gapX = px - nearest * direction.x;
      const gapY = py - nearest * direction.y;
      const gapZ = pz - nearest * direction.z;
      const gap = gapX * gapX + gapY * gapY + gapZ * gapZ;
      const size = sizeOf(poses, row);
      const wide = (BODY_REACH_M + (poses.lying[row] === 1 || poses.activity[row] === ACTIVITY.asleep ? LIES_FARTHER : 0)) * size;
      if (gap > wide * wide) continue;
      const drawer = isPerson(poses, row) ? people : animals;
      if (drawer?.meets === undefined) {
        if (toChest <= 0 || toChest >= this.along || gap > radius * size * radius * size) continue;
        this.take(first + row, toChest);
        continue;
      }
      this.near[left] = row;
      this.from[left++] = toChest - wide;
    }
    // The nearest first: her whole figure is posed to say where she is met, and nobody behind the one it meets needs that.
    while (left > 0) {
      let next = 0;
      for (let at = 1; at < left; at++) if (this.from[at]! < this.from[next]!) next = at;
      if (this.from[next]! >= this.along) return;
      const row = this.near[next]!;
      this.near[next] = this.near[--left]!;
      this.from[next] = this.from[left]!;
      const drawer = isPerson(poses, row) ? people : animals;
      // Whoever draws her may ask through the ray it is given.
      if (drawer!.meets!(poses, row, _ray.copy(this.ray), this.along, _hit) && _hit.along < this.along) this.take(first + row, _hit.along);
    }
  }

  /** Person `person` is met `along` m down the ray. */
  private take(person: number, along: number): void {
    this.person = person;
    this.along = along;
    this.x = this.ray.origin.x + along * this.ray.direction.x;
    this.y = this.ray.origin.y + along * this.ray.direction.y;
    this.z = this.ray.origin.z + along * this.ray.direction.z;
  }

  /** The ray is taken to meet person `person` at (x, y, z) when it passes within `slack` m of that point before it meets anybody and before `reach`. */
  takeNear(person: number, x: number, y: number, z: number, slack: number, reach: number): void {
    const { origin, direction } = this.ray;
    const dx = x - origin.x;
    const dy = y - origin.y;
    const dz = z - origin.z;
    const along = dx * direction.x + dy * direction.y + dz * direction.z;
    if (along <= 0 || along >= Math.min(this.along, reach) || dx * dx + dy * dy + dz * dz - along * along > slack * slack) return;
    this.take(person, along);
  }
}

/** The farthest (m) anybody reaches from her row's spot: a lying grown-up's head. */
const FARTHEST = BODY_REACH_M + LIES_FARTHER;
