import * as THREE from "three";

/**
 * `geo`'s attributes `names` (all of them by default) in one interleaved buffer, read through the same names and accessors:
 * WebGPU gives every buffer a vertex slot and allows eight, so a geometry of nine attributes needs some of them joined. Plain float attributes only.
 */
export function interleaveAttributes(geo: THREE.BufferGeometry, names: readonly string[] = Object.keys(geo.attributes)): void {
  const sources = names.map((name) => {
    const attribute = geo.getAttribute(name);
    if (!(attribute instanceof THREE.BufferAttribute) || !(attribute.array instanceof Float32Array)) throw new Error(`attribute ${name} is not a plain float attribute`);
    return attribute;
  });
  const stride = sources.reduce((sum, attribute) => sum + attribute.itemSize, 0);
  const buffer = new THREE.InterleavedBuffer(new Float32Array(stride * sources[0]!.count), stride);
  let offset = 0;
  for (let at = 0; at < names.length; at++) {
    const source = sources[at]!;
    for (let vertex = 0; vertex < source.count; vertex++) {
      for (let item = 0; item < source.itemSize; item++) buffer.array[vertex * stride + offset + item] = source.array[vertex * source.itemSize + item]!;
    }
    geo.setAttribute(names[at]!, new THREE.InterleavedBufferAttribute(buffer, source.itemSize, offset, source.normalized));
    offset += source.itemSize;
  }
}
