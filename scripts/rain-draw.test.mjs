import * as THREE from "three";
import { beforeAll, describe, expect, it } from "vitest";
import { Rain } from "../src/game/present/rain.ts";
import { RainCover } from "../src/game/present/rain-cover.ts";
import { loadHeadlessGl, NO_CONTEXT } from "./headless-gl.mjs";

const SIDE = 160;
const EYE = 1.6;
/** One flat roof 60 m square and 20 m up, its middle at the origin: the whole block of rain about an eye under its middle is under it (the roof itself is not drawn). */
const ROOF = { x: 0, z: 0, yaw: Math.PI / 2, cos: 0, sin: 1, halfDepth: 30, halfWidth: 30, top: 20 };
const STREET_X = 70;
const FRAME = 1 / 60;
const DAY = { sky: new THREE.Color(0.5, 0.5, 0.5), lamps: 0, beam: null };
const NIGHT = { ...DAY, sky: new THREE.Color(0, 0, 0) };

/** Referenced for the file's life: @kmamal/gl aborts the process when the garbage collector frees a context. */
let context;
let renderer;

beforeAll(async () => {
  const createGL = await loadHeadlessGl();
  context = createGL(SIDE, SIDE, { createWebGL2Context: true, antialias: false, alpha: false });
  if (context === null) throw new Error(`rain-draw: ${NO_CONTEXT}`);
  const canvas = { width: SIDE, height: SIDE, style: {}, addEventListener() {}, removeEventListener() {}, getContext: () => context };
  renderer = new THREE.WebGLRenderer({ canvas, context });
  renderer.setClearColor(0x000000, 1);
});

/** The rain of `amount` drawn for an eye at (x, y, 0) in black air: how many pixels it lights and the draws it took. `stops`: it stopped after its last frame. */
function drawn({ x, y = EYE, amount = 1, light = DAY, placed = [], stops = false }) {
  const cover = new RainCover(100, 100, [ROOF], [], placed);
  const rain = new Rain(cover);
  const scene = new THREE.Scene().add(rain.mesh);
  const camera = new THREE.PerspectiveCamera(60, 1, 0.1, 100);
  camera.position.set(x, y, 0);
  camera.updateMatrixWorld();
  rain.set(amount, 0, 0);
  for (let frame = 0; frame < 2; frame++) rain.frame(camera, FRAME, FRAME, "high", false, 0.007, false, light);
  if (stops) rain.set(0, 0, 0);
  renderer.render(scene, camera);
  const draws = renderer.info.render.calls;
  const pixels = new Uint8Array(4 * SIDE * SIDE);
  context.readPixels(0, 0, SIDE, SIDE, context.RGBA, context.UNSIGNED_BYTE, pixels);
  let lit = 0;
  for (let at = 0; at < pixels.length; at += 4) if (pixels[at] > 8) lit++;
  rain.dispose();
  cover.dispose();
  return { lit, draws };
}

describe("given rain drawn by its own shader on headless GL", () => {
  it("when it falls hard on an open street, then streaks light the picture in one draw, and light rain lights fewer pixels", () => {
    const hard = drawn({ x: STREET_X });
    expect(hard.lit, "pixels lit").toBeGreaterThan(200);
    expect(hard.draws, "draws").toBe(1);
    expect(drawn({ x: STREET_X, amount: 0.3 }).lit, "pixels lit in light rain").toBeLessThan(0.6 * hard.lit);
  });

  // mutation: sed -i 's/  bool gone = at.y < roof || at.y < 0.0 ||/  bool gone = at.y < 0.0 ||/' src/game/present/rain.ts
  it("when the eye is under a roof, on the ground, upstairs or in its cellar, then not one drop is drawn; over the roof it rains", () => {
    for (const y of [EYE, 5, -3]) expect(drawn({ x: 0, y }).lit, `pixels lit with the eye at ${y} m`).toBe(0);
    expect(drawn({ x: 0, y: 26 }).lit, "pixels lit over the roof").toBeGreaterThan(200);
  });

  // mutation: sed -i 's/^    this.mesh.visible = rain > 0;/    this.mesh.visible = true;/' src/game/present/rain.ts
  it("when it stops, then nothing is drawn, with no frame of the rain's asked for", () => {
    expect(drawn({ x: STREET_X, stops: true }), "pixels lit and draws").toEqual({ lit: 0, draws: 0 });
  });

  // mutation: sed -i 's/  vLight = (uSky + uLamp \* lamp + vec3(lit)) \* share;/  vLight = uSky * share;/' src/game/present/rain.ts
  it("when it rains on a black night, then it is seen only by a street lamp that is lit, or in a headlamp's beam", () => {
    const lamp = { prefab: "acorn-lamp", x: STREET_X, y: 0, z: -5, yaw: 0, sx: 1, sy: 1, sz: 1 };
    expect(drawn({ x: STREET_X, light: NIGHT, placed: [lamp] }).lit, "the lamp is off").toBe(0);
    expect(drawn({ x: STREET_X, light: { ...NIGHT, lamps: 1 }, placed: [lamp] }).lit, "the lamp is lit").toBeGreaterThan(50);
    expect(drawn({ x: STREET_X, light: { ...NIGHT, lamps: 1 } }).lit, "no lamp near").toBe(0);
    const beam = { at: new THREE.Vector3(STREET_X, 0.7, 2), along: new THREE.Vector3(0, 0, -1) };
    expect(drawn({ x: STREET_X, light: { ...NIGHT, beam } }).lit, "a car's beam").toBeGreaterThan(50);
  });
});
