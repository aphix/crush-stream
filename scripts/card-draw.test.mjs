import * as THREE from "three";
import { beforeAll, describe, expect, it } from "vitest";
import { ASSET_FIT, ASSET_RECT, makeAssetMaterials } from "../src/game/present/scenery-assets-art.ts";
import { ASSET_FAMILIES } from "../src/game/world/scenery-assets/index.ts";
import { bothHalves } from "./node-gl.mjs";

const SIDE = 32;
let halves;

beforeAll(async () => void (halves = await bothHalves(SIDE)));

const texel = (rgba) => Object.assign(new THREE.DataTexture(new Uint8Array(rgba), 1, 1), { needsUpdate: true });

/** The colour of a scenery picture's card whose relief leans toward its own right, seen from its front or its back: red light from the picture's right as one looks at it, green from its left. */
function seen({ renderer, gl, frame }, back) {
  const material = makeAssetMaterials(false)[ASSET_FAMILIES[0]];
  // Without its picture's file a card has no relief: the tilt stands in, at its full share.
  material.normalScale.set(1, 1);
  Object.assign(material, { map: texel([200, 200, 200, 255]), normalMap: texel([220, 128, 200, 255]) });
  const geometry = new THREE.PlaneGeometry(4, 4);
  const each = (values) => new THREE.BufferAttribute(new Float32Array(Array.from({ length: 4 }, () => values).flat()), values.length);
  geometry.setAttribute(ASSET_RECT, each([0, 0, 1, 1]));
  geometry.setAttribute(ASSET_FIT, each([1, 1]));
  const from = back ? -1 : 1;
  const light = (colour, x) => {
    const lamp = new THREE.DirectionalLight(colour, 3);
    lamp.position.set(x, 0, from);
    return lamp;
  };
  const scene = new THREE.Scene().add(new THREE.Mesh(geometry, material), light(0xff0000, from), light(0x00ff00, -from));
  const camera = new THREE.PerspectiveCamera(30, 1, 0.1, 20);
  camera.position.set(0, 0, 4 * from);
  camera.lookAt(0, 0, 0);
  camera.updateMatrixWorld();
  for (let f = 0; f < 2; f++) {
    frame();
    renderer.render(scene, camera);
  }
  const pixel = new Uint8Array(4);
  gl.bindFramebuffer(gl.FRAMEBUFFER, null);
  gl.readPixels(SIDE / 2, SIDE / 2, 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, pixel);
  return Array.from(pixel.subarray(0, 2));
}

describe("given a plant's card with a relief that leans to one side", () => {
  // mutation: sed -i 's/scale.mul(faceDirection)/scale/' src/game/present/scenery-asset-nodes.ts
  it("when it is seen from its front and from its back, then both renderers light it from the same side", () => {
    for (const back of [false, true]) {
      const [glsl, nodes] = Object.values(halves).map((half) => seen(half, back));
      const name = back ? "back" : "front";
      expect(Math.abs(glsl[0] - glsl[1]), `${name}: control, one side is lit more (${glsl})`).toBeGreaterThan(20);
      for (const k of [0, 1]) expect(Math.abs(glsl[k] - nodes[k]), `${name}: ${glsl} and ${nodes}`).toBeLessThanOrEqual(3);
    }
  });
});
