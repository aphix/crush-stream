import * as THREE from "three";
import { NodePatch, patchMaterial } from "../vehicle/material-seam.ts";

/** The WebGPU half of the bits' paint (`debris-nodes.ts`). */
export const DEBRIS_NODE_PATCH = new NodePatch("debris-paint");
/** The instance attribute with the color (linear) of the side of a bit that faced out of its car; the other side is bare steel. */
export const BIT_PAINT = "bitPaint";
export const BARE_STEEL = [0.3, 0.315, 0.34] as const;

/** Cross rows of a bit's strip, one more than its folds. */
const ROWS = 4;
/**
 * What a hit tears off, each a strip of thin sheet a meter long and as wide, scaled to size by its instance: how wide each row is (the whole width: 1), and which way
 * each of the three pieces between them points (rad). The first is the mesh, the others its morph targets, so all of them are one draw.
 */
const TORN = [
  { of: "a chip of trim", widths: [0.8, 1, 0.9, 0.5], turns: [-0.25, 0.1, 0.4] },
  { of: "a bent triangle of sheet", widths: [1, 0.72, 0.38, 0.03], turns: [-0.15, 0, 0.95] },
  { of: "a curled strip", widths: [0.85, 1, 0.95, 0.7], turns: [-1.1, 0.05, 1.2] },
  { of: "a bracket", widths: [1, 1, 1, 0.9], turns: [0, 0, 1.5] },
] as const;

function strip({ widths, turns }: (typeof TORN)[number]): THREE.BufferAttribute {
  const position = new Float32Array(ROWS * 2 * 3);
  let along = -0.5;
  let up = 0;
  for (let row = 0; row < ROWS; row++) {
    position.set([-widths[row]! / 2, up, along, widths[row]! / 2, up, along], row * 6);
    if (row === ROWS - 1) break;
    along += Math.cos(turns[row]!) / turns.length;
    up += Math.sin(turns[row]!) / turns.length;
  }
  return new THREE.BufferAttribute(position, 3);
}

/** The torn shapes as one mesh: six triangles, their outer side up. */
export function tornGeometry(): THREE.BufferGeometry {
  const [first, ...others] = TORN.map(strip);
  const geometry = new THREE.BufferGeometry().setAttribute("position", first!);
  geometry.morphAttributes.position = others;
  geometry.setIndex([0, 2, 4].flatMap((at) => [at, at + 2, at + 1, at + 1, at + 2, at + 3]));
  // Flat shading reads none, but the WebGPU build asks for them.
  geometry.computeVertexNormals();
  return geometry;
}

/** Gives every bit of `material` its own paint on its outer side and bare steel on the other. */
export function paintedOutside<T extends THREE.MeshStandardMaterial>(material: T): T {
  return patchMaterial(material, {
    glsl: (shader) => {
      shader.vertexShader = shader.vertexShader
        .replace("#include <common>", `#include <common>\nattribute vec3 ${BIT_PAINT};\nvarying vec3 vBitPaint;`)
        .replace("#include <begin_vertex>", `#include <begin_vertex>\nvBitPaint = ${BIT_PAINT};`);
      shader.fragmentShader = shader.fragmentShader
        .replace("#include <common>", "#include <common>\nvarying vec3 vBitPaint;")
        .replace("#include <color_fragment>", `#include <color_fragment>\ndiffuseColor.rgb *= gl_FrontFacing ? vBitPaint : vec3(${BARE_STEEL.map((lane) => lane.toFixed(3)).join(", ")});`);
    },
    key: (previous) => `${previous()}|debris-paint`,
    node: DEBRIS_NODE_PATCH,
  });
}
