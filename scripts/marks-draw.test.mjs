import * as THREE from "three";
import { afterEach, beforeAll, describe, expect, it } from "vitest";
import { MAT } from "../src/game/kernel/material-ids.ts";
import { applyMarkMap, applySnowTracks, SkidMarks } from "../src/game/present/engine-marks.ts";
import { dressPaving, layBrick } from "../src/game/present/ground-relief.ts";
import { MATERIAL_SNOW, MATERIAL_WET, tagMaterial } from "../src/game/vehicle/material-class.ts";
import { bothHalves } from "./node-gl.mjs";

const SIDE = 96;
/** The ground looked down on (m): its picture's bottom row is at +z. */
const GROUND = 8;
const RUBBER = 0;
const TURF = 2;
const PRESSED = 3;
const FRAMES = 5;
/** @type {Record<string, { renderer: any; gl: any; frame: () => void }>} */
let halves;

beforeAll(async () => void (halves = await bothHalves(SIDE)));
afterEach(() => {
  MATERIAL_SNOW.value = 0;
  MATERIAL_WET.value = 0;
});

/** The brightness of the ground at x 0 and each z of `at`, after `stamps` laid (z from, z to) in `channel` and the shot's focus moved through `focuses`. `vertices`: the gray of its vertices' own colour. */
function drawn({ renderer, gl, frame }, { ground = applyMarkMap, channel = RUBBER, stamps = [], focuses = [0], at, vertices = null }) {
  const material = tagMaterial(new THREE.MeshStandardMaterial({ color: 0x336633, vertexColors: vertices !== null }), MAT.CONCRETE);
  ground(material);
  const last = focuses.at(-1);
  const plane = new THREE.Mesh(new THREE.PlaneGeometry(GROUND, GROUND).rotateX(-Math.PI / 2).translate(0, 0, last), material);
  if (vertices !== null) plane.geometry.setAttribute("color", new THREE.BufferAttribute(new Float32Array(3 * plane.geometry.getAttribute("position").count).fill(vertices), 3));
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
  for (const [wheel, [from, to]] of stamps.entries()) marks["queue"](wheel, 0, from, 0, to, 0.8, channel, 1);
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
    it("when the shot goes 12.5 m along z and comes back, then the mark the window kept is still there and the one it left behind is gone", () => {
      const stamps = [[1, 3], [-4, -2]];
      const at = [2, -3, 0];
      const [kept, left, bare] = drawn(halves[half], { channel: RUBBER, stamps, at });
      expect([kept, left].every((mark) => mark < 0.7 * bare), "control: both are drawn before it goes").toBe(true);
      expect(drawn(halves[half], { channel: RUBBER, stamps, focuses: [0, 12.5, 0], at }), "the one kept, the one left, bare ground").toEqual([kept, bare, bare]);
    });
  });
}

describe("given a ground whose colour several patches lay, drawn by both halves", () => {
  const both = (view) => ["GLSL", "node graphs"].map((half) => drawn(halves[half], view));

  // mutation: sed -i 's/^  node.vertexColors = false;/  void 0;/;s/inked.mul(vertexColor().rgb) : inked/inked : inked/' src/game/present/marks-nodes.ts
  it("when a wheel has torn up the turf of a ground with a colour of its own, dry and in the rain, then both draw one brown", () => {
    for (const wet of [0, 1]) {
      MATERIAL_WET.value = wet;
      const [[glsl, bareGlsl], [nodes, bareNodes]] = both({ channel: TURF, stamps: [[1, 3]], at: [2, -2], vertices: 0.4 });
      expect(Math.abs(bareGlsl - bareNodes), `wet ${wet}: bare ground`).toBeLessThanOrEqual(2);
      expect(Math.abs(glsl - nodes), `wet ${wet}: torn turf ${glsl} and ${nodes}`).toBeLessThanOrEqual(2);
    }
  });

  // mutation: sed -i 's/^  if (laid !== undefined) {/  if (false) {/' src/game/vehicle/material-class-nodes.ts
  it("when it rains on a sidewalk of bricks, then they darken alike in both", () => {
    const bricks = (material) => {
      dressPaving(material);
      layBrick(material);
    };
    const at = [-3, -1.5, 0.2, 1.7, 3];
    const [dryGlsl, dryNodes] = both({ ground: bricks, at });
    MATERIAL_WET.value = 1;
    const [glsl, nodes] = both({ ground: bricks, at });
    for (const k of at.keys()) {
      expect(glsl[k], "darker than dry").toBeLessThan(0.9 * dryGlsl[k]);
      expect(Math.abs(dryGlsl[k] - dryNodes[k]), `dry ${dryGlsl[k]} and ${dryNodes[k]}`).toBeLessThanOrEqual(2);
      expect(Math.abs(glsl[k] - nodes[k]), `wet ${glsl[k]} and ${nodes[k]}`).toBeLessThanOrEqual(2);
    }
  });
});
