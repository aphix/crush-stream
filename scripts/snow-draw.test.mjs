import * as THREE from "three";
import { afterEach, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { MAT } from "../src/game/kernel/material-ids.ts";
import { applyMarkMap, applySnowTracks, SkidMarks } from "../src/game/present/engine-marks.ts";
import { MATERIAL_SNOW, tagMaterial } from "../src/game/vehicle/material-class.ts";
import { SNOW_RELIEF } from "../src/game/vehicle/snow-relief.ts";
import { makeGlassMaterial, makePaintMaterial } from "../src/game/vehicle/car-materials.ts";
import { CARRIED_SNOW_ATTRIBUTE, carrySnow, standSnowOn } from "../src/game/vehicle/standing-snow.ts";
import { layRoadSnow } from "../src/game/present/snow-road.ts";
import { OPENWORLD_ID } from "../src/game/world/openworld/openworld-constants.ts";
import { lampOnSnow, lampsOnSnow } from "../src/game/present/snow-lamp.ts";
import { FOOTPRINT, KIND, SHOE } from "../src/game/present/snow-tracks.ts";
import { bothHalves } from "./node-gl.mjs";

const SIDE = 160;
/** What is looked at (m). */
const VIEW = 2.4;
/** Pixels this near (of 255) are the same. */
const NEAR = 6;
/** The share of a picture the two halves may differ in: a slanted read of the map is rounded otherwise in the 2 % a print and a strip take, and at one corner in some hundreds the lattice's hash falls on the edge of its wrap (1 %). */
const ROUNDED = 0.035;
/** @type {Record<string, { renderer: any; gl: any; frame: () => void }>} */
let halves;

beforeAll(async () => void (halves = await bothHalves(SIDE)));
beforeEach(() => layRoadSnow(OPENWORLD_ID));
afterEach(() => {
  MATERIAL_SNOW.value = 0;
  SNOW_RELIEF.value = 0;
  lampsOnSnow();
});

/**
 * A ground of `id` round (x, z) under `snow` of snow, seen from straight above or (`eye`) from beside, a shoe's print and a tyre's strip pressed in it when `pressed`: its pixels.
 * `pool`: the ground is black and in the dark, and a lamp's pool of this material lies on it, its middle 1.5 m toward -x.
 * `round`: the x the marks' windows are round; `along`: instead of the print and the strip across the picture, a tyre's strip runs through it along x.
 * `course`: whose roads they are; `bare`: the ground's own colour; `stands`: the ground is a car's paint, its glass or a stoop's stone, and the snow what stands on it, in `carried` by its vertices. `cracks`: the ground's own occlusion map, under a sky alone. `behind`: the colour of what is seen through it.
 * Red light comes from +x, green from +z, blue from above: a pixel's colour is the snow's normal there, and its brightness what the height does to the light.
 */
function drawn({ renderer, gl, frame }, { id = MAT.CONCRETE, x = 5, z = 5, snow = 1, relief = 1, pressed = true, eye = [0, 6, 0], pool = null, cracks = null, prints = [SHOE_PRINT], course = OPENWORLD_ID, bare = 0x223322, stands = null, carried = false, behind = null, round = x, along = false }) {
  layRoadSnow(course);
  MATERIAL_SNOW.value = snow;
  SNOW_RELIEF.value = relief;
  const thing = stands === null ? null : STANDS[stands](bare);
  if (thing !== null) thing.userData.standing.value = carried ? 0 : snow;
  if (carried) carrySnow(thing);
  const material = thing ?? tagMaterial(new THREE.MeshStandardMaterial({ color: bare }), id);
  if (thing !== null) void 0;
  else if (id === MAT.ASPHALT) applyMarkMap(material);
  else applySnowTracks(material);
  const light = (colour, from) => {
    const lamp = new THREE.DirectionalLight(colour, 3);
    lamp.position.set(...from);
    return lamp;
  };
  const plane = new THREE.PlaneGeometry(12, 12).rotateX(-Math.PI / 2).translate(x, 0, z);
  if (carried) plane.setAttribute(CARRIED_SNOW_ATTRIBUTE, new THREE.BufferAttribute(new Float32Array(4).fill(snow), 1));
  const scene = new THREE.Scene().add(new THREE.Mesh(plane, material));
  if (behind !== null) scene.background = new THREE.Color(behind);
  if (cracks !== null) {
    Object.assign(material, { aoMap: cracks, aoMapIntensity: 1 });
    scene.add(new THREE.HemisphereLight(0xffffff, 0xffffff, 2));
  } else if (pool === null) scene.add(light(0xff0000, [1, 0.6, 0]), light(0x00ff00, [0, 0.6, 1]), light(0x0000ff, [0, 1, 0]));
  else {
    lampsOnSnow();
    scene.add(new THREE.Mesh(new THREE.PlaneGeometry(9, 9).rotateX(-Math.PI / 2).translate(x - 1.5, 0.004, z), pool));
  }
  const camera = new THREE.PerspectiveCamera((2 * Math.atan(VIEW / 2 / Math.hypot(...eye)) * 180) / Math.PI, 1, 0.1, 50);
  camera.up.set(0, 0, -1);
  camera.position.set(x + eye[0], eye[1], z + eye[2]);
  camera.lookAt(x, 0, z);
  camera.updateMatrixWorld();
  const marks = new SkidMarks(1);
  marks.setResolution(256);
  marks.setBounds(-200, -200, 200, 200);
  marks.flush(renderer, 0.001, round, z);
  if (along) {
    marks["fine"].roll(0, x - 1.5, z, x + 1.5, z, true, 1);
    marks["queue"](1, x - 1.5, z, x + 1.5, z, 0.24, 3, 1);
  } else if (pressed) {
    for (const [kind, px, pz, wide, long, deep] of prints) {
      FOOTPRINT.set([x + px, z + pz, 0.6, 0.8, wide, long, deep, 1]);
      marks["fine"].print(kind);
    }
    marks["fine"].roll(0, x + 0.2, z - 1, x + 0.6, z + 1, true, 1);
    marks["queue"](1, x - 0.5, z - 0.2, x - 0.35, z, 0.2, 3, 1);
  }
  for (let f = 0; f < 5; f++) {
    frame();
    marks.flush(renderer, 0.001, round, z);
    renderer.render(scene, camera);
  }
  const pixels = new Uint8Array(4 * SIDE * SIDE);
  gl.bindFramebuffer(gl.FRAMEBUFFER, null);
  gl.readPixels(0, 0, SIDE, SIDE, gl.RGBA, gl.UNSIGNED_BYTE, pixels);
  marks.dispose();
  return pixels;
}

/** The texels of the render target `rt`, read past three: its node renderer reads back over animation frames, of which node has none. */
function texelsOf(renderer, gl, rt) {
  const texture = renderer.isWebGLRenderer ? renderer.properties.get(rt.texture).__webglTexture : renderer.backend.get(rt.texture).textureGPU;
  const bound = gl.getParameter(gl.FRAMEBUFFER_BINDING);
  const framebuffer = gl.createFramebuffer();
  gl.bindFramebuffer(gl.FRAMEBUFFER, framebuffer);
  gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, texture, 0);
  const texels = new Uint8Array(4 * rt.width * rt.height);
  gl.readPixels(0, 0, rt.width, rt.height, gl.RGBA, gl.UNSIGNED_BYTE, texels);
  gl.bindFramebuffer(gl.FRAMEBUFFER, bound);
  gl.deleteFramebuffer(framebuffer);
  return texels;
}

/** The fine window's texels round (5, 5) after 40 fades of falling snow on what was pressed there; the window was round x `away` for most of them. */
function fineTexels({ renderer, gl, frame }, away) {
  MATERIAL_SNOW.value = 1;
  MATERIAL_SNOW.falls = true;
  SNOW_RELIEF.value = 1;
  const marks = new SkidMarks(1);
  marks.setResolution(256);
  marks.setBounds(-200, -200, 200, 200);
  const flush = (seconds, x) => {
    frame();
    marks.flush(renderer, seconds, x, 5);
  };
  flush(0.001, 5);
  for (const [kind, px, pz, wide, long, deep] of PRINTS) {
    FOOTPRINT.set([5 + px, 5 + pz, 0.6, 0.8, wide, long, deep, 1]);
    marks["fine"].print(kind);
  }
  marks["fine"].roll(0, 5.2, 4, 5.6, 6, true, 1);
  marks["queue"](1, 4.5, 4.8, 4.65, 5, 0.2, 3, 1);
  for (let fade = 0; fade < 40; fade++) flush(1, fade > 4 && fade < 30 ? away : 5);
  const texels = texelsOf(renderer, gl, marks["fine"].rt);
  marks.dispose();
  MATERIAL_SNOW.falls = false;
  return texels;
}

/** What snow stands on, by its colour. */
const STANDS = { house: (color) => standSnowOn(new THREE.MeshStandardMaterial({ color }), "house"), paint: (color) => makePaintMaterial(color), glass: () => makeGlassMaterial() };

/** A right shoe, a dog's paw, a limb half sunk and a wheel on its face: kind, middle (m from the picture's), half width and length, how deep. */
const SHOE_PRINT = [KIND.shoe, -0.422, -0.096, SHOE.wide, SHOE.long, 1];
const PRINTS = [SHOE_PRINT, [KIND.paw, -0.3, 0.5, 0.045, 0.045, 1], [KIND.box, -0.7, 0.4, 0.05, 0.14, 0.5], [KIND.round, -0.4, -0.7, 0.33, 0.33, 1]];

/** The share of pixels further apart than `NEAR` in any colour. */
function apart(one, other) {
  let count = 0;
  for (let at = 0; at < one.length; at += 4) if (Math.max(Math.abs(one[at] - other[at]), Math.abs(one[at + 1] - other[at + 1]), Math.abs(one[at + 2] - other[at + 2])) > NEAR) count++;
  return count / (one.length / 4);
}

const FROM_BESIDE = [1.2, 1.4, 2];
const VIEWS = {
  "a sidewalk": {},
  "a sidewalk on Ultra, from beside": { relief: 2, eye: FROM_BESIDE },
  "a paw, a limb and a wheel": { prints: PRINTS },
  "a paw, a limb and a wheel on Ultra, from beside": { prints: PRINTS, relief: 2, eye: FROM_BESIDE },
  "a road's lane": { id: MAT.ASPHALT, x: 0, z: 2.6 },
  "a road's lane on Ultra, from beside": { id: MAT.ASPHALT, x: 0, z: 2.6, relief: 2, eye: FROM_BESIDE },
  "a crossing": { id: MAT.ASPHALT, x: 0, z: 0, pressed: false },
  "a stoop's landing": { stands: "house", pressed: false },
  "a car's roof": { stands: "paint", pressed: false, snow: 0.8 },
  "a driven car's": { stands: "paint", pressed: false, snow: 0.24 },
  "its glass": { stands: "glass", pressed: false, snow: 0.8 },
  "a far car's hood": { stands: "paint", pressed: false, snow: 0.8, carried: true },
  "a far car's glass": { stands: "glass", pressed: false, snow: 0.8, carried: true },
  "a race course's road": { id: MAT.ASPHALT, course: "oval" },
  "thin snow": { snow: 0.45 },
  "a sidewalk with no relief (Low)": { relief: 0 },
};

describe("given snow, a shoe's print and a tyre's strip in it", () => {
  it("when a tyre's track runs out of the fine map's window, then no line shows at its edge: two columns of the picture there are as alike as in the wide map alone, and the tread is sharp inside", () => {
    // High's window round x 5.12 ends at 15.36: the picture's middle, or 2.5 m further out, or as far inside.
    const at = (x) => ({ x, round: 5.12, along: true });
    for (const [half, renderer] of Object.entries(halves)) {
      /** The mean difference (of 255) between the columns either side of column `column`, over the track. */
      const step = (pixels, column) => {
        let sum = 0;
        for (let row = 65; row < 95; row++) for (let colour = 0; colour < 3; colour++) sum += Math.abs(pixels[4 * (row * SIDE + column - 1) + colour] - pixels[4 * (row * SIDE + column) + colour]);
        return sum / 90;
      };
      const roughest = (pixels) => Math.max(...Array.from({ length: SIDE - 20 }, (_, column) => step(pixels, column + 10)));
      const [inside, edge, outside] = [12.86, 15.36, 17.86].map((x) => drawn(renderer, at(x)));
      expect(roughest(inside), `${half}: control, the tread's own steps inside`).toBeGreaterThan(8);
      expect(step(edge, SIDE / 2), `${half}: the step at the edge`).toBeLessThan(Math.max(3, 1.5 * roughest(outside)));
    }
  });

  // mutation: sed -i 's/      this.size\[at + 2\] = f\[FP.deep\]!;/      this.size[at + 2] = 1;/' src/game/present/snow-tracks.ts
  // mutation: sed -i 's/vec4(print \* vSize.z, 1.0, 0.0)/vec4(print, 1.0, 0.0)/' src/game/present/snow-tracks.ts
  it("when a limb lies half sunk in both, then its hollow is another than one pressed to the ground", () => {
    for (const [half, renderer] of Object.entries(halves)) {
      const at = (deep) => drawn(renderer, { prints: [[KIND.box, -0.5, 0, 0.2, 0.3, deep]] });
      expect(apart(at(0.4), at(1)), `${half}: the share that differs`).toBeGreaterThan(0.02);
    }
  });

  // mutation: sed -i 's/const side = vec2(way.y.negate(), way.x).toVar();/const side = vec2(way.y, way.x).toVar();/' src/game/vehicle/snow-relief-nodes.ts
  it("when the GLSL and the node graphs draw it, then every spot has one height and one normal in both", () => {
    for (const [name, view] of Object.entries(VIEWS)) {
      const [glsl, nodes] = Object.values(halves).map((half) => drawn(half, view));
      expect(apart(glsl, nodes), `${name}: the share that differs`).toBeLessThan(ROUNDED);
    }
  });

  // mutation: sed -i 's/vCarriedSnow = \${CARRIED_SNOW_ATTRIBUTE};/vCarriedSnow = 0.0;/' src/game/vehicle/standing-snow.ts
  // mutation: sed -i 's/(byVertex ? geometryFloat(CARRIED_SNOW_ATTRIBUTE) : /(byVertex ? float(0) : /' src/game/vehicle/standing-snow-nodes.ts
  it("when a car's paint and glass are capped, near by its material or far by its vertices, then half of them at least is another picture than bare", () => {
    for (const [half, renderer] of Object.entries(halves)) {
      for (const stands of ["paint", "glass"]) {
        for (const carried of [false, true]) expect(apart(drawn(renderer, { stands, carried, pressed: false, snow: 0.9 }), drawn(renderer, { stands, carried, pressed: false, snow: 0 })), `${half}, ${stands}, carried ${carried}`).toBeGreaterThan(0.5);
      }
    }
  });

  // mutation: sed -i 's/gl_FrontFacing ? standingSnow : 0.0/standingSnow/' src/game/vehicle/standing-snow.ts
  // mutation: sed -i 's/select(frontFacing, standing, float(0))/standing/' src/game/vehicle/standing-snow-nodes.ts
  it("when a snowed pane is looked through from its back, then the view is the one through a bare pane; from its front the snow hides it", () => {
    for (const [half, renderer] of Object.entries(halves)) {
      for (const carried of [false, true]) {
        const hidden = (eye) => apart(...[0.9, 0].map((snow) => drawn(renderer, { stands: "glass", carried, pressed: false, behind: 0xffffff, eye, snow })));
        expect(hidden([0, -6, 0]), `${half}, carried ${carried}: from the driver's side`).toBe(0);
        expect(hidden([0, 6, 0]), `${half}, carried ${carried}: from the street`).toBeGreaterThan(0.5);
      }
    }
  });

  // mutation: sed -i 's/^  packed = here.x;/  packed = 0.0; high = lies.x; slope = lies.yz;/' src/game/vehicle/snow-relief.ts
  it("when what is pressed is taken away, then a sixth of the picture is other snow in both halves", () => {
    for (const [half, renderer] of Object.entries(halves)) {
      const share = apart(drawn(renderer, {}), drawn(renderer, { pressed: false }));
      expect(share, `${half}: the share the print and the strip take`).toBeGreaterThan(0.14);
      expect(share, `${half}: the share the print and the strip take`).toBeLessThan(0.2);
    }
  });

  // mutation: sed -i 's/crown: 0.45, slush: 0.18,/crown: 0.45, slush: -0.1,/' src/game/vehicle/snow-relief.ts
  it("when wheels have worn a lane, a crossing and a race course's road, then slush lies in their tracks: the road shows in a thirtieth of the picture at most", () => {
    for (const [half, renderer] of Object.entries(halves)) {
      const shows = (view) => apart(...[0x000000, 0xffffff].map((bare) => drawn(renderer, { id: MAT.ASPHALT, pressed: false, ...view, bare })));
      for (const [name, view] of Object.entries({ lane: { x: 0, z: 9 }, crossing: { x: 0, z: 0 }, "race course": { course: "oval" } })) expect(shows(view), `${half}, ${name}: the share the road shows in`).toBeLessThan(0.034);
      expect(shows({ x: 0, z: 9, snow: 0 }), `${half}: bare`).toBe(1);
    }
  });

  // mutation: sed -i 's/lean: 9,/lean: 1,/' src/game/vehicle/snow-relief.ts
  it("when bare of prints it is drawn with relief and without, then with it the drifts lean the light and without it a sidewalk is one colour", () => {
    // Red from +x against green from +z: a lean tells them apart, a colour does not.
    const spread = (pixels) => {
      let least = 255;
      let most = -255;
      for (let p = 0; p < pixels.length; p += 4) {
        least = Math.min(least, pixels[p] - pixels[p + 1]);
        most = Math.max(most, pixels[p] - pixels[p + 1]);
      }
      return most - least;
    };
    for (const [half, renderer] of Object.entries(halves)) {
      expect(spread(drawn(renderer, { pressed: false })), `${half}: red less green from side to side, with relief`).toBeGreaterThan(80);
      expect(spread(drawn(renderer, { pressed: false, relief: 0 })), `${half}: and without`).toBeLessThan(20);
    }
  });
});

describe("given prints, a paw, a limb and a strip in falling snow", () => {
  it("when the camera's window leaves them for a while, or its edge runs through them, and it comes back, then the fine map holds them texel for texel as if it had stayed", () => {
    for (const [half, renderer] of Object.entries(halves)) {
      const stayed = fineTexels(renderer, 5);
      let pressed = 0;
      for (let at = 0; at < stayed.length; at += 4) if (stayed[at] > 100) pressed++;
      expect(pressed, `${half}: control, texels pressed deep`).toBeGreaterThan(500);
      for (const away of [15, 40]) {
        const returned = fineTexels(renderer, away);
        let others = 0;
        for (let at = 0; at < stayed.length; at++) if (Math.abs(stayed[at] - returned[at]) > 1) others++;
        expect(others, `${half}, the window round ${away} m: texels that differ`).toBe(0);
      }
    }
  });
});

describe("given a ground whose photograph shades its cracks (Ultra's occlusion map)", () => {
  const cracked = new THREE.DataTexture(new Uint8Array(16).fill(60), 2, 2);
  const smooth = new THREE.DataTexture(new Uint8Array(16).fill(255), 2, 2);
  for (const map of [cracked, smooth]) map.needsUpdate = true;

  // mutation: sed -i 's/"\* aoMapIntensity \* (1.0 - materialSnowK) + 1.0;"/"* aoMapIntensity + 1.0;"/' src/game/vehicle/material-class.ts
  // mutation: sed -i '/^    if (source.aoMap !== null) ambientOcclusion.assign/d' src/game/vehicle/material-class-nodes.ts
  it("when snow covers it, then no crack is shaded through the snow; bare, they all are", () => {
    for (const [name, half] of Object.entries(halves)) {
      for (const relief of [0, 1]) expect(apart(drawn(half, { relief, pressed: false, cracks: cracked }), drawn(half, { relief, pressed: false, cracks: smooth })), `${name}, relief ${relief}: the share shaded through snow`).toBeLessThan(0.02);
      expect(apart(drawn(half, { snow: 0, cracks: cracked }), drawn(half, { snow: 0, cracks: smooth })), `${name}: bare`).toBe(1);
    }
  });
});

describe("given a street lamp's pool of light over that ground", () => {
  const white = new THREE.DataTexture(new Uint8Array(16).fill(255), 2, 2);
  white.needsUpdate = true;
  const poolOf = () => new THREE.MeshBasicMaterial({ color: 0x808080, map: white, transparent: true, blending: THREE.AdditiveBlending });

  // mutation: sed -i 's/^  diffuseColor.rgb \*= mix(1.0, snowLit .*/  diffuseColor.rgb *= 1.0;/' src/game/present/snow-lamp.ts
  // mutation: sed -i 's/const right = off.x.mul(pictureY.y).sub(off.y.mul(pictureY.x));/const right = off.x.mul(pictureY.y).negate();/' src/game/present/snow-lamp-nodes.ts
  it("when snow lies, then the light shows the print, the strip and the drifts, the same in both halves", () => {
    const [glsl, nodes] = Object.values(halves).map((half) => {
      const lit = drawn(half, { pool: lampOnSnow(poolOf()) });
      const bare = drawn(half, { pool: lampOnSnow(poolOf()), pressed: false });
      expect(apart(lit, bare), "the share the print and the strip take").toBeGreaterThan(0.12);
      return lit;
    });
    expect(apart(glsl, nodes), "the share that differs").toBeLessThan(ROUNDED);
  });

  // mutation: sed -i 's/^  const on = MATERIAL_SNOW.value > 0 .*/  const on = true;/' src/game/present/snow-lamp.ts
  it("when no snow lies, or none with relief, then it is the program and the pixels of a pool nobody patched, also after a snowfall", () => {
    for (const [name, half] of Object.entries(halves)) {
      const pool = lampOnSnow(poolOf());
      drawn(half, { pool });
      expect(pool.customProgramCacheKey(), `${name}: its key in the snow`).toContain("snow-lamp");
      for (const bare of [{ snow: 0 }, { relief: 0 }]) {
        const plain = poolOf();
        expect(apart(drawn(half, { ...bare, pool }), drawn(half, { ...bare, pool: plain })), `${name}: pixels that differ`).toBe(0);
        expect(pool.customProgramCacheKey(), `${name}: its key`).not.toContain("snow-lamp");
      }
    }
  });
});
