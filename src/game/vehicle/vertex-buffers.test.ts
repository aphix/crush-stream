import { describe, expect, it } from "vitest";
import * as THREE from "three";
import { interleaveAttributes } from "./vertex-buffers.ts";

/** A triangle of three attributes: positions, uvs and a one-float weight. */
function triangle(): THREE.BufferGeometry {
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute("position", new THREE.BufferAttribute(Float32Array.of(0, 1, 2, 3, 4, 5, 6, 7, 8), 3));
  geometry.setAttribute("uv", new THREE.BufferAttribute(Float32Array.of(0.1, 0.2, 0.3, 0.4, 0.5, 0.6), 2));
  geometry.setAttribute("weight", new THREE.BufferAttribute(Float32Array.of(9, 10, 11), 1));
  return geometry;
}

describe("given a geometry of three attributes", () => {
  // mutation: sed -i 's/    offset += source.itemSize;/    offset += 0;/' src/game/vehicle/vertex-buffers.ts
  it("when two of them are interleaved, then they read back as before through the same names and share one buffer, and the third stays its own", () => {
    const geometry = triangle();
    interleaveAttributes(geometry, ["position", "weight"]);
    const position = geometry.getAttribute("position");
    const weight = geometry.getAttribute("weight");
    expect([position.getX(1), position.getY(1), position.getZ(1), weight.getX(2)]).toEqual([3, 4, 5, 11]);
    expect(position instanceof THREE.InterleavedBufferAttribute && weight instanceof THREE.InterleavedBufferAttribute && position.data === weight.data, "one buffer").toBe(true);
    expect(geometry.getAttribute("uv") instanceof THREE.InterleavedBufferAttribute, "the other attribute").toBe(false);
  });

  // mutation: sed -i 's/names: readonly string\[\] = Object.keys(geo.attributes)/names: readonly string[] = []/' src/game/vehicle/vertex-buffers.ts
  it("when none are named, then all of them are interleaved into one buffer", () => {
    const geometry = triangle();
    interleaveAttributes(geometry);
    const datas = new Set(Object.values(geometry.attributes).map((attribute) => (attribute instanceof THREE.InterleavedBufferAttribute ? attribute.data : attribute)));
    expect(datas.size).toBe(1);
    expect(geometry.getAttribute("uv").getY(2)).toBeCloseTo(0.6, 6);
  });
});
