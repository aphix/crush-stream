import * as THREE from "three";
import { NodePatch, patchMaterial } from "../vehicle/material-seam.ts";

/** The WebGPU half of the bits' paint (`debris-nodes.ts`). */
export const DEBRIS_NODE_PATCH = new NodePatch("debris-paint");
/** The instance attribute with the color (linear) of the side of a bit that faced out of its car (the other side is bare steel) and, fourth, which of the torn shapes it is. */
export const BIT_PAINT = "bitPaint";
/** The vertex attribute with which torn shape a vertex belongs to. */
export const TORN_SHAPE = "tornShape";
export const BARE_STEEL = [0.3, 0.315, 0.34] as const;

/** Cross rows of a bit's strip, one more than its folds. */
const ROWS = 4;
/**
 * What a hit tears off, each a strip of thin sheet a meter long and as wide, scaled to size by its instance: how wide each row is (the whole width: 1), and which way
 * each of the three pieces between them points (rad). All of them are one mesh, so one draw: a bit shows its own and folds the others away to a point.
 * (No morph targets: WebGPU reads those per instance only where more than one was out as its shader was built, and the warm-up builds with one.)
 */
const TORN = [
  { of: "a chip of trim", widths: [0.8, 1, 0.9, 0.5], turns: [-0.25, 0.1, 0.4] },
  { of: "a bent triangle of sheet", widths: [1, 0.72, 0.38, 0.03], turns: [-0.15, 0, 0.95] },
  { of: "a curled strip", widths: [0.85, 1, 0.95, 0.7], turns: [-1.1, 0.05, 1.2] },
  { of: "a bracket", widths: [1, 1, 1, 0.9], turns: [0, 0, 1.5] },
] as const;

/** Corners of a strip. */
const STRIP = ROWS * 2;

/** Writes a strip's corners into `position` from corner `at`. */
function layStrip({ widths, turns }: (typeof TORN)[number], position: Float32Array, at: number): void {
  let along = -0.5;
  let up = 0;
  for (let row = 0; row < ROWS; row++) {
    position.set([-widths[row]! / 2, up, along, widths[row]! / 2, up, along], (at + row * 2) * 3);
    if (row === ROWS - 1) break;
    along += Math.cos(turns[row]!) / turns.length;
    up += Math.sin(turns[row]!) / turns.length;
  }
}

/** The torn shapes in one mesh, six triangles each, their outer side up. */
export function tornGeometry(): THREE.BufferGeometry {
  const position = new Float32Array(TORN.length * STRIP * 3);
  const shape = new Float32Array(TORN.length * STRIP);
  const index: number[] = [];
  for (const [which, torn] of TORN.entries()) {
    const from = which * STRIP;
    layStrip(torn, position, from);
    shape.fill(which, from, from + STRIP);
    for (let at = from; at < from + STRIP - 2; at += 2) index.push(at, at + 2, at + 1, at + 1, at + 2, at + 3);
  }
  const geometry = new THREE.BufferGeometry().setAttribute("position", new THREE.BufferAttribute(position, 3)).setAttribute(TORN_SHAPE, new THREE.BufferAttribute(shape, 1));
  geometry.setIndex(index);
  // Flat shading reads none, but the WebGPU build asks for them.
  geometry.computeVertexNormals();
  return geometry;
}

/** The vertex shader of `shader` keeps the strip that is the bit's own shape and folds the others away. */
function showOwnShape(shader: { vertexShader: string }): void {
  shader.vertexShader = shader.vertexShader
    .replace("#include <common>", `#include <common>\nattribute vec4 ${BIT_PAINT};\nattribute float ${TORN_SHAPE};`)
    .replace("#include <begin_vertex>", `#include <begin_vertex>\ntransformed *= step(abs(${TORN_SHAPE} - ${BIT_PAINT}.w), 0.5);`);
}

/** The bits' shadow on WebGL: each its own shape. WebGPU casts with the lit material's own graph. */
export function tornDepth(): THREE.MeshDepthMaterial {
  return patchMaterial(new THREE.MeshDepthMaterial(), { glsl: showOwnShape, key: (previous) => `${previous()}|debris-shape`, node: DEBRIS_NODE_PATCH });
}

/** Gives every bit of `material` its own shape, its own paint on its outer side and bare steel on the other. */
export function paintedOutside<T extends THREE.MeshStandardMaterial>(material: T): T {
  return patchMaterial(material, {
    glsl: (shader) => {
      showOwnShape(shader);
      shader.vertexShader = shader.vertexShader
        .replace("#include <common>", "#include <common>\nvarying vec3 vBitPaint;")
        .replace("#include <begin_vertex>", `#include <begin_vertex>\nvBitPaint = ${BIT_PAINT}.rgb;`);
      shader.fragmentShader = shader.fragmentShader
        .replace("#include <common>", "#include <common>\nvarying vec3 vBitPaint;")
        .replace("#include <color_fragment>", `#include <color_fragment>\ndiffuseColor.rgb *= gl_FrontFacing ? vBitPaint : vec3(${BARE_STEEL.map((lane) => lane.toFixed(3)).join(", ")});`);
    },
    key: (previous) => `${previous()}|debris-paint`,
    node: DEBRIS_NODE_PATCH,
  });
}
