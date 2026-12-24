import type * as THREE from "three";

type Attribute = THREE.BufferAttribute | THREE.InterleavedBufferAttribute;

/** What an attribute's `version` does not tell of its writes. */
export interface AttributeWrites {
  /** How many of its versions were a blend between two frames shown and the last write put back (`PoseBlend`): the same numbers again. */
  putBacks: number;
  /** How often it was found to hold what would be written to it, and was left alone: to that blend it stood so until then. */
  keeps: number;
}

const noted = new WeakMap<Attribute, AttributeWrites>();

export function writesOf(attr: Attribute): AttributeWrites {
  let writes = noted.get(attr);
  if (writes === undefined) noted.set(attr, (writes = { putBacks: 0, keeps: 0 }));
  return writes;
}

/** `attr`'s version less its put-backs: while no blend is on show it moves only with a write. */
export function writtenVersion(attr: THREE.BufferAttribute): number {
  return attr.version - writesOf(attr).putBacks;
}
