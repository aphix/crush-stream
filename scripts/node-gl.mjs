import * as THREE from "three";
import { loadHeadlessGl, NO_CONTEXT } from "./headless-gl.mjs";

/** three's node renderer (the page's WebGPU path) on headless GL, for rows that draw a node graph instead of reading its text: its WebGL2 back end runs the same graphs. */

/** Contexts made: @kmamal/gl aborts the process when the garbage collector frees one. */
const kept = [];

/** A context `side` pixels square. */
async function contextOf(side) {
  const gl = (await loadHeadlessGl())(side, side, { createWebGL2Context: true, antialias: false, alpha: false });
  if (gl === null) throw new Error(`node-gl: ${NO_CONTEXT}`);
  kept.push(gl);
  return gl;
}

/** Both of the game's renderers, `side` pixels square: its GLSL's and its node graphs', each as `nodeRenderer` gives one. */
export async function bothHalves(side) {
  const nodes = await nodeRenderer(side);
  const gl = await contextOf(side);
  const canvas = { width: side, height: side, style: {}, addEventListener() {}, removeEventListener() {}, getContext: () => gl };
  return { GLSL: { renderer: new THREE.WebGLRenderer({ canvas, context: gl }), gl, frame: () => {} }, "node graphs": nodes };
}

/** `{ renderer, gl, frame }` drawing `side` pixels square with the game's node patches installed; `frame()` once before each drawn frame, as the page's animation loop does. */
export async function nodeRenderer(side) {
  Object.assign(globalThis, { self: globalThis, requestAnimationFrame: () => 0, cancelAnimationFrame: () => {}, ImageBitmap: globalThis.ImageBitmap ?? class {} });
  const { element, stubBrowser } = await import("../src/game/engine/engine-headless.test-util.ts");
  stubBrowser();
  const { WebGPURenderer } = await import("three/webgpu");
  const { provideNodePatches } = await import("../src/game/present/node-patches.ts");
  const { installNodePatches } = await import("../src/game/present/webgpu-boot.ts");
  const gl = await contextOf(side);
  const canvas = Object.assign(element(), { width: side, height: side, style: {}, getContext: () => gl, addEventListener() {}, removeEventListener() {} });
  const renderer = new WebGPURenderer({ canvas, context: gl, forceWebGL: true, antialias: false, alpha: false });
  await renderer.init();
  renderer.setSize(side, side, false);
  provideNodePatches();
  installNodePatches(renderer.library);
  return { renderer, gl, frame: () => renderer._nodes.nodeFrame.update() };
}
