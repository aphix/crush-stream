import * as THREE from "three";
import { beforeAll, describe, expect, it } from "vitest";
import { MAT } from "../src/game/kernel/material-ids.ts";
import { tagMaterial } from "../src/game/vehicle/material-class.ts";
import { STREET_LAMP, STREET_LAMP_GROUND, StreetLamps } from "../src/game/vehicle/street-lamps.ts";
import { loadHeadlessGl, NO_CONTEXT } from "./headless-gl.mjs";

const SIDE = 16;
const HEAD = { x: 20, y: 3.8, z: 30, size: 1 };
const LAMP = 7;

/** Referenced for the file's life: @kmamal/gl aborts the process when the garbage collector frees a context. */
let context;
let renderer;

beforeAll(async () => {
  const createGL = await loadHeadlessGl();
  context = createGL(SIDE, SIDE, { createWebGL2Context: true, antialias: false, alpha: false });
  if (context === null) throw new Error(`street-lamp-draw: ${NO_CONTEXT}`);
  const canvas = { width: SIDE, height: SIDE, style: {}, addEventListener() {}, removeEventListener() {}, getContext: () => context };
  renderer = new THREE.WebGLRenderer({ canvas, context });
  renderer.setClearColor(0x000000, 1);
});

/** The colour (0 to 255) of a grey board at `at` that faces the way `facing`, in a night lit by nothing but one street lamp, `lit` as strongly as given. */
function board(at, facing, { lit = 1, broken = false, head = HEAD } = {}) {
  const lamps = new StreetLamps(new Map([[LAMP, head]]));
  lamps.follow(LAMP, broken);
  STREET_LAMP_GROUND.value.w = lit;
  const material = tagMaterial(new THREE.MeshStandardMaterial({ color: 0x808080, roughness: 1 }), MAT.GENERIC);
  const mesh = new THREE.Mesh(new THREE.PlaneGeometry(0.4, 0.4), material);
  mesh.position.set(...at);
  mesh.lookAt(at[0] + facing[0], at[1] + facing[1], at[2] + facing[2]);
  const camera = new THREE.OrthographicCamera(-0.1, 0.1, 0.1, -0.1, 0.1, 5);
  camera.position.copy(mesh.position).add(new THREE.Vector3(...facing));
  camera.lookAt(mesh.position);
  // three gives a material with no light in its scene no light's equations.
  renderer.render(new THREE.Scene().add(mesh, new THREE.AmbientLight(0xffffff, 0)), camera);
  const pixel = new Uint8Array(4);
  context.readPixels(SIDE / 2, SIDE / 2, 1, 1, context.RGBA, context.UNSIGNED_BYTE, pixel);
  STREET_LAMP_GROUND.value.w = 0;
  lamps.dispose();
  return pixel;
}

const FACING_IT = [[HEAD.x + 3, 1.5, HEAD.z], [-1, 0, 0]];

describe("given one street lamp in a black night, drawn by the lit materials' own shader on headless GL", () => {
  // mutation: sed -i 's/^    RE_Direct(lampLight, .*$//' src/game/vehicle/street-lamps.ts
  it("when a wall beside it is drawn, then the side toward the lamp is lit warm, and several times as bright as the side turned away", () => {
    const toward = board(...FACING_IT);
    const away = board(FACING_IT[0], [1, 0, 0]);
    expect(toward[0], "red of the lit side").toBeGreaterThan(60);
    expect(toward[0], "warmer than white").toBeGreaterThan(1.2 * toward[2]);
    expect(away[0], "red of the far side").toBeLessThan(0.6 * toward[0]);
    expect(away[0], "what the street throws back on it").toBeGreaterThan(5);
  });

  // mutation: sed -i 's/lampFades \* lampFades \/ /1.0 \/ /' src/game/vehicle/street-lamps.ts
  it("when the ground is drawn farther and farther off, then its light falls off, and is gone within the lamp's reach", () => {
    const ground = (far) => board([HEAD.x, 0, HEAD.z + far], [0, 1, 0])[0];
    expect(ground(0), "under it").toBeGreaterThan(ground(4));
    expect(ground(4), "4 m off").toBeGreaterThan(ground(8));
    expect(ground(8), "8 m off").toBeGreaterThan(0);
    expect(ground(STREET_LAMP.reach), "at the end of its reach").toBe(0);
  });

  // mutation: sed -i 's/ + lampHead.xyz - lampSpot) \/ lampHead.w;/ + lampHead.xyz - lampSpot);/' src/game/vehicle/street-lamps.ts
  it("when a lamp twice the size stands there, as a race course's do, then the ground under it is as bright as under the common one, and lit twice as far off", () => {
    const head = { ...HEAD, y: 2 * HEAD.y, size: 2 };
    const ground = (far, options) => board([HEAD.x, 0, HEAD.z + far], [0, 1, 0], options)[0];
    expect(Math.abs(ground(0, { head }) - ground(0)), "under them").toBeLessThanOrEqual(1);
    expect(Math.abs(ground(12, { head }) - ground(6)), "6 m off, and 12 m off the large one").toBeLessThanOrEqual(1);
    expect(ground(12), "control: the common one does not reach 12 m").toBe(0);
  });

  it("when it is day, or the lamp is broken, then it lights nothing", () => {
    expect(board(...FACING_IT, { lit: 0 })[0], "by day").toBe(0);
    expect(board(...FACING_IT, { broken: true })[0], "broken").toBe(0);
    expect(board(...FACING_IT, { lit: 0.5 })[0], "control: at dusk it lights a little").toBeGreaterThan(20);
  });
});
