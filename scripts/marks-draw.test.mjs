import * as THREE from "three";
import { afterEach, beforeAll, describe, expect, it } from "vitest";
import { MAT } from "../src/game/kernel/material-ids.ts";
import { applyMarkMap, applySnowTracks, SkidMarks } from "../src/game/present/engine-marks.ts";
import { MATERIAL_SNOW, tagMaterial } from "../src/game/vehicle/material-class.ts";
import { loadHeadlessGl, NO_CONTEXT } from "./headless-gl.mjs";
import { nodeRenderer } from "./node-gl.mjs";

const SIDE = 96;
/** The ground looked down on (m): its picture's bottom row is at +z. */
const GROUND = 8;
const RUBBER = 0;
const PRESSED = 3;
const FRAMES = 5;
/** @type {Record<string, { renderer: any; gl: any; frame: () => void }>} */
const halves = {};

beforeAll(async () => {
  halves["node graphs"] = await nodeRenderer(SIDE);
  const gl = (await loadHeadlessGl())(SIDE, SIDE, { createWebGL2Context: true, antialias: false, alpha: false });
  if (gl === null) throw new Error(`marks-draw: ${NO_CONTEXT}`);
  const canvas = { width: SIDE, height: SIDE, style: {}, addEventListener() {}, removeEventListener() {}, getContext: () => gl };
  halves.GLSL = { renderer: new THREE.WebGLRenderer({ canvas, context: gl }), gl, frame: () => {} };
});
afterEach(() => void (MATERIAL_SNOW.value = 0));

/** The brightness of the ground at x 0 and each z of `at`, after `stamps` laid (z from, z to) in `channel` and the shot's focus moved through `focuses`. */
function drawn({ renderer, gl, frame }, { ground = applyMarkMap, channel, stamps, focuses = [0], at }) {
  const material = tagMaterial(new THREE.MeshStandardMaterial({ color: 0x336633 }), MAT.CONCRETE);
  ground(material);
  const last = focuses.at(-1);
  const plane = new THREE.Mesh(new THREE.PlaneGeometry(GROUND, GROUND).rotateX(-Math.PI / 2).translate(0, 0, last), material);
  const scene = new THREE.Scene().add(plane, new THREE.HemisphereLight(0xffffff, 0xffffff, 3));
  const camera = new THREE.OrthographicCamera(-GROUND / 2, GROUND / 2, GROUND / 2, -GROUND / 2, 0.1, 20);
  camera.up.set(0, 0, -1);
  camera.position.set(0, 6, last);
  camera.lookAt(0, 0, last);
  camera.updateMatrixWorld();
  const marks = new SkidMarks(1);
  marks.setResolution(256);
  marks.setBounds(-200, -200, 200, 200);
  marks.flush(renderer, 0.001, 0, 0);
  for (const [from, to] of stamps) marks["queue"](0, 0, from, 0, to, 0.8, channel, 1);
  for (const focus of focuses) {
    for (let f = 0; f < FRAMES; f++) {
      frame();
      marks.flush(renderer, 0.001, 0, focus);
      renderer.render(scene, camera);
    }
  }
  const pixels = new Uint8Array(4 * SIDE);
  gl.bindFramebuffer(gl.FRAMEBUFFER, null);
  gl.readPixels(SIDE / 2, 0, 1, SIDE, gl.RGBA, gl.UNSIGNED_BYTE, pixels);
  marks.dispose();
  return at.map((z) => pixels[4 * Math.floor(((last + GROUND / 2 - z) / GROUND) * SIDE) + 1]);
}

for (const half of ["GLSL", "node graphs"]) {
  describe(`given marks laid from z 1 to z 3 and the ground drawn by its ${half}`, () => {
    // mutation: sed -i 's/clip.y.negate(), 0, 1);/clip.y, 0, 1);/' src/game/present/marks-nodes.ts
    it("when a tire slides there, or rolls there through snow on a road or a sidewalk, then the ground is dark there and nowhere else", () => {
      const at = [2, -2, 0, 3.6];
      for (const [name, snow, laid] of [
        ["rubber on a road", 0, { channel: RUBBER }],
        ["a track in a road's snow", 1, { channel: PRESSED }],
        ["a track in a sidewalk's", 1, { channel: PRESSED, ground: applySnowTracks }],
      ]) {
        MATERIAL_SNOW.value = snow;
        const [there, across, before, beyond] = drawn(halves[half], { ...laid, stamps: [[1, 3]], at });
        expect(there, `${name}: where it lies`).toBeLessThan(0.7 * across);
        expect([before, beyond], `${name}: before it and beyond`).toEqual([across, across]);
      }
    });

    // mutation: sed -i 's/rt.scissor.set(x, y, w, h);/rt.scissor.set(x, rt.height - y - h, w, h);/' src/game/present/engine-marks.ts
    it("when the shot goes on 10 m along z and more is laid, then what lies behind it is still there", () => {
      const [first] = drawn(halves[half], { channel: RUBBER, stamps: [[1, 3]], at: [2] });
      expect(drawn(halves[half], { channel: RUBBER, stamps: [[1, 3]], focuses: [0, 5, 10, 0], at: [2] })[0], "the mark after the window went and came back").toBe(first);
    });
  });
}
