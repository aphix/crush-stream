import type * as THREE from "three";

/** Of an attribute, how many of its versions were a blend between two frames shown and the last write put back (`PoseBlend`): the same numbers again. */
const putBacks = new WeakMap<THREE.BufferAttribute, number>();

/** `attr` holds its last write again after `versions` of its versions. */
export function notePutBack(attr: THREE.BufferAttribute, versions: number): void {
  putBacks.set(attr, (putBacks.get(attr) ?? 0) + versions);
}

/** `attr`'s version less its put-backs: while no blend is on show it moves only with a write. */
export function writtenVersion(attr: THREE.BufferAttribute): number {
  return attr.version - (putBacks.get(attr) ?? 0);
}
