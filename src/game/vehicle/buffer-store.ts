import type * as THREE from "three";

/** What three sends to the GPU by version and range: an attribute with a buffer of its own, or the buffer several interleaved ones share (they carry no version of their own). */
type Sent = THREE.BufferAttribute | THREE.InterleavedBuffer;

/** Each attribute's one reused update range: three's `addUpdateRange` builds a new one per call, so a buffer that moves every frame would allocate every frame. */
const UPLOAD_RANGES = new WeakMap<Sent, { start: number; count: number }>();

/** Uploads `floats` floats of `attr` from `start` at its next draw. A range no draw has sent yet grows to cover both, so a frame that is never drawn loses none of its writes. */
export function uploadRange(attr: Sent, start: number, floats: number): void {
  let range = UPLOAD_RANGES.get(attr);
  if (!range) UPLOAD_RANGES.set(attr, (range = { start: 0, count: 0 }));
  if (attr.updateRanges.length === 1 && attr.updateRanges[0] === range) {
    const end = Math.max(range.start + range.count, start + floats);
    range.start = Math.min(range.start, start);
    range.count = end - range.start;
  } else {
    attr.clearUpdateRanges();
    range.start = start;
    range.count = floats;
    attr.updateRanges[0] = range;
  }
  attr.needsUpdate = true;
}

/** Float `at` of `attr` set to `value` as the buffer stores it (float32); whether that changed it. */
export function storeFloat(attr: Sent, at: number, value: number): boolean {
  const stored = Math.fround(value);
  if (attr.array[at] === stored) return false;
  attr.array[at] = stored;
  return true;
}

/** Instance `i` of `mesh` set to `m` as the buffer stores it; whether that changed it. */
export function storeMatrix(mesh: THREE.InstancedMesh, i: number, m: THREE.Matrix4): boolean {
  const a = mesh.instanceMatrix.array as Float32Array;
  const e = m.elements;
  let changed = false;
  for (let k = 0; k < 16; k++) {
    const v = Math.fround(e[k]!);
    if (a[i * 16 + k] === v) continue;
    a[i * 16 + k] = v;
    changed = true;
  }
  return changed;
}
