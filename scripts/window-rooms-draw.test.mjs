import * as THREE from "three";
import { beforeAll, describe, expect, it } from "vitest";
import { WINDOW_ROOM_GLSL } from "../src/game/present/window-rooms.ts";
import { loadHeadlessGl, NO_CONTEXT } from "./headless-gl.mjs";

/** Rooms across the picture, and heights in their storey up it. */
const ROOMS = 256;
const HEIGHTS = 16;
/** A pixel's 255 is this much light. */
const FULL = 5;

/** Referenced for the file's life: @kmamal/gl aborts the process when the garbage collector frees a context. */
let context;
const pixels = new Uint8Array(ROOMS * HEIGHTS * 4);

/** The light (r, g, b) in room `room` at height `row` of its storey. */
const light = (room, row) => [0, 1, 2].map((channel) => (pixels[(row * ROOMS + room) * 4 + channel] / 255) * FULL);

beforeAll(async () => {
  const createGL = await loadHeadlessGl();
  context = createGL(ROOMS, HEIGHTS, { createWebGL2Context: true, antialias: false, alpha: false });
  if (context === null) throw new Error(`window-rooms-draw: ${NO_CONTEXT}`);
  const canvas = { width: ROOMS, height: HEIGHTS, style: {}, addEventListener() {}, removeEventListener() {}, getContext: () => context };
  const renderer = new THREE.WebGLRenderer({ canvas, context });
  const material = new THREE.ShaderMaterial({
    vertexShader: "varying vec2 vAt;\nvoid main() { vAt = uv; gl_Position = vec4(position.xy, 0.0, 1.0); }",
    fragmentShader: `varying vec2 vAt;${WINDOW_ROOM_GLSL}\nvoid main() { gl_FragColor = vec4(windowRoom(vAt.x, vAt.y) / ${FULL}.0, 1.0); }`,
  });
  renderer.render(new THREE.Scene().add(new THREE.Mesh(new THREE.PlaneGeometry(2, 2), material)), new THREE.Camera());
  context.readPixels(0, 0, ROOMS, HEIGHTS, context.RGBA, context.UNSIGNED_BYTE, pixels);
});

describe("given the light behind 256 rooms' windows, drawn on headless GL", () => {
  const rooms = Array.from({ length: ROOMS }, (_, room) => room);

  // mutation: sed -i 's/^  strength: \[0.22, 0.85\],/  strength: [0.85, 0.85],/' src/game/present/window-rooms.ts
  it("when the amber rooms are compared low in the window, under every blind, then the brightest is at least twice the dimmest", () => {
    const amber = rooms.map((room) => light(room, 1)).filter(([r, , b]) => b < 1.2 * r).map(([r]) => r);
    expect(amber.length, "amber rooms").toBeGreaterThan(ROOMS / 2);
    expect(Math.max(...amber) / Math.min(...amber)).toBeGreaterThan(2);
  });

  // mutation: sed -i 's/^  lampsTo: \[0.6, 0.93\],/  lampsTo: [1, 1],/' src/game/present/window-rooms.ts
  it("when their lamps are counted, then most are amber, some white and a few blue", () => {
    const blue = rooms.map((room) => light(room, 1)).map(([r, , b]) => b / r);
    const share = (from, to) => blue.filter((ratio) => ratio >= from && ratio < to).length / ROOMS;
    expect(share(0, 1.5), "amber").toBeGreaterThan(0.5);
    expect(share(1.5, 6), "white").toBeGreaterThan(0.2);
    expect(share(6, Infinity), "blue").toBeGreaterThan(0.02);
    expect(share(6, Infinity), "blue").toBeLessThan(0.15);
  });

  // mutation: sed -i 's/^  blind: \[0.4, 1.3\],/  blind: [2, 3],/' src/game/present/window-rooms.ts
  it("when a room is read from its floor to its ceiling, then some have a blind that darkens the upper part, and the rest are brighter the higher up", () => {
    const drawn = rooms.filter((room) => light(room, HEIGHTS - 1)[1] < light(room, 0)[1]).length / ROOMS;
    expect(drawn, "rooms with a blind down").toBeGreaterThan(0.3);
    expect(drawn, "rooms with a blind down").toBeLessThan(0.9);
  });
});
