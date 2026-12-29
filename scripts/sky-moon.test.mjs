import { describe, expect, it } from "vitest";
import * as THREE from "three";
import { createCanvas, loadImage } from "@napi-rs/canvas";
import { fileURLToPath } from "node:url";
import { loadHeadlessGl } from "./headless-gl.mjs";
import { ViewPort } from "./trace-core.mjs";
import { SkyDome } from "../src/game/present/sky-dome.ts";
import { MOON_RADIUS } from "../src/game/present/sky-procedural.ts";

const SIZE = 200;
const FOV_DEG = 40;
/** Pixels a radian at the frame's middle. */
const PX_PER_RAD = SIZE / 2 / Math.tan(THREE.MathUtils.degToRad(FOV_DEG / 2));
const BEARING = Math.atan2(-10, -9);
const MOON_UP = 0.62;
/** A crescent on the sun's side of the evening, and of the morning. */
const WAXING = 0.12;
const WANING = 0.88;
const FULL = 0.5;
/** Brighter than the halo at the limb (about 310, three channels' sum) and darker than the maria (about 385). */
const DISC_LEVEL = 345;

const lightAt = (elevation) => new THREE.Vector3(Math.sin(BEARING) * Math.cos(elevation), Math.sin(elevation), -Math.cos(BEARING) * Math.cos(elevation));
const levelAt = (rgba, at) => rgba[at * 4] + rgba[at * 4 + 1] + rgba[at * 4 + 2];
const differing = (a, b) => a.reduce((count, value, at) => count + (value === b[at] ? 0 : 1), 0);

/** The moon's map as the page's decoder hands it over: upright, its first row the south pole. */
async function moonMap() {
  const image = await loadImage(fileURLToPath(new URL("../public/sky/moon.webp", import.meta.url)));
  const ctx = createCanvas(image.width, image.height).getContext("2d");
  ctx.setTransform(1, 0, 0, -1, 0, image.height);
  ctx.drawImage(image, 0, 0);
  const map = new THREE.DataTexture(new Uint8Array(ctx.getImageData(0, 0, image.width, image.height).data), image.width, image.height);
  return Object.assign(map, { colorSpace: THREE.SRGBColorSpace, minFilter: THREE.LinearMipmapLinearFilter, magFilter: THREE.LinearFilter, generateMipmaps: true, needsUpdate: true });
}

/** Draws the dome alone, its clock stopped and its look aimed at `look` (rad of elevation); `set` works on the dome last. */
async function openSky() {
  const port = new ViewPort({ createGL: await loadHeadlessGl() }, SIZE, SIZE);
  const map = await moonMap();
  return ({ night = 1, light = MOON_UP, look = MOON_UP, turn = FULL, clouds = 0, held = true, set = () => {} } = {}) => {
    const dome = new SkyDome();
    dome.mesh.onBeforeRender = () => {};
    dome.setProcedural(clouds);
    dome.setDetail("procedural");
    if (held) dome.mat.uniforms.uMoonMap.value = map;
    dome.setSun(lightAt(light));
    dome.setMoon(turn);
    dome.setCycle(0, night);
    set(dome);
    const camera = new THREE.PerspectiveCamera(FOV_DEG, 1, 0.1, 10);
    camera.lookAt(lightAt(look));
    return port.draw(new THREE.Scene().add(dome.mesh), camera);
  };
}

const draw = await openSky();

/** The middle of what is brighter than `floor` (three channels' sum), in pixels right of and over the frame's middle. */
function brightMiddle(rgba, floor) {
  let [x, y, count] = [0, 0, 0];
  for (let at = 0; at < SIZE * SIZE; at++) {
    if (levelAt(rgba, at) < floor) continue;
    x += (at % SIZE) + 0.5 - SIZE / 2;
    y += SIZE / 2 - Math.floor(at / SIZE) - 0.5;
    count++;
  }
  return { x: x / count, y: y / count, count };
}

/** The light in the frame's pixels between `from` and `to` moon radii of its middle. */
function lightBetween(rgba, from, to) {
  let sum = 0;
  for (let at = 0; at < SIZE * SIZE; at++) {
    const radii = Math.sqrt(((at % SIZE) + 0.5 - SIZE / 2) ** 2 + (SIZE / 2 - Math.floor(at / SIZE) - 0.5) ** 2) / (PX_PER_RAD * MOON_RADIUS);
    if (radii >= from && radii < to) sum += levelAt(rgba, at);
  }
  return sum;
}

describe("given a clear night drawn on headless GL with the moon's own map", () => {
  // mutation: sed -i 's/dot(d, right), dot(d, cross(right, uSunDir))/dot(d, right), dot(d, cross(right, uSunDir)) - 0.02/' src/game/present/sky-procedural.ts
  it("when the light stands at two heights, then the full moon is drawn on the light's direction to a pixel, as wide as its radius says", () => {
    for (const light of [MOON_UP, MOON_UP - 0.1]) {
      const moon = brightMiddle(draw({ light }), DISC_LEVEL);
      expect(Math.abs(moon.x), `light at ${light}: pixels aside`).toBeLessThan(1);
      expect(Math.abs(moon.y - PX_PER_RAD * Math.tan(light - MOON_UP)), `light at ${light}: pixels above or below`).toBeLessThan(1);
      const area = Math.PI * (PX_PER_RAD * MOON_RADIUS) ** 2;
      expect(moon.count / area, "its area over its radius's").toBeGreaterThan(0.85);
      expect(moon.count / area, "its area over its radius's").toBeLessThan(1.15);
    }
  });

  // mutation: sed -i 's/this.moonLight.set(across \* /this.moonLight.set(-across * /' src/game/present/sky-dome.ts
  it("when it is a young crescent and an old one, then each is lit on the sun's side: right and low in the evening's month, left and low in the morning's", () => {
    const young = brightMiddle(draw({ turn: WAXING }), DISC_LEVEL);
    const old = brightMiddle(draw({ turn: WANING }), DISC_LEVEL);
    expect(young.x, "young: right of the middle").toBeGreaterThan(2);
    expect(old.x, "old: left of the middle").toBeLessThan(-2);
    expect(Math.max(young.y, old.y), "both under the middle").toBeLessThan(0);
  });

  // mutation: sed -i 's/ \* (1.0 - cloud) \* starry \* uStars/ * (1.0 - cloud) * uStars/' src/game/present/sky-procedural.ts
  it("when a full moon is up, then the stars within 8 of its radii have under two thirds of the light they have under a new one", () => {
    const stars = (turn) => {
      const lit = draw({ turn });
      const dark = draw({ turn, set: (dome) => (dome.mat.uniforms.uStars.value = 0) });
      return lightBetween(lit, 1.2, 8) - lightBetween(dark, 1.2, 8);
    };
    const free = stars(0);
    expect(free, "control: there are stars beside a new moon").toBeGreaterThan(50);
    expect(stars(FULL) / free, "the stars' light left by a full moon").toBeLessThan(0.66);
  });
});

describe("given the weather's cover and flash and the day over the same sky", () => {
  // mutation: sed -i 's/      cloud = max(cloud, uOvercast);/      cloud = max(cloud, 0.8 * uOvercast);/' src/game/present/sky-procedural.ts
  it("when the cover is 1, then the sky where the full moon stood is the sky beside it", () => {
    const spread = (cover) => {
      const levels = draw({ clouds: 0.45, set: (dome) => dome.setCover(cover) });
      const middle = levelAt(levels, (SIZE / 2) * SIZE + SIZE / 2);
      return Math.abs(middle - levelAt(levels, (SIZE / 2) * SIZE + SIZE / 2 + Math.round(1.6 * PX_PER_RAD * MOON_RADIUS)));
    };
    expect(spread(0), "control: the disc against the sky beside it").toBeGreaterThan(200);
    expect(spread(1), "under the overcast").toBeLessThan(6);
  });

  // mutation: sed -i 's/^    this.overcast = share;/    this.overcast = Math.max(share, this.overcast);/' src/game/present/sky-dome.ts
  it("when cover, flash and fog are set and then 0 again, then every pixel is the one drawn before", () => {
    const settle = (dome) => {
      dome.setCover(1);
      dome.setCover(0);
      dome.setFlash(0);
      dome.setFog(0);
    };
    const untouched = draw({ clouds: 0.45 });
    expect(differing(draw({ clouds: 0.45, set: settle }), untouched)).toBe(0);
    expect(differing(draw({ clouds: 0.45, set: (dome) => dome.setFlash(0.5) }), untouched), "control: a flash shows").toBeGreaterThan(SIZE * SIZE);
    expect(differing(draw({ clouds: 0.45, set: (dome) => dome.setFog(0.5) }), untouched), "control: a fog shows").toBeGreaterThan(SIZE * SIZE);
  });

  // mutation: sed -i 's/^const MOON_COMES = { from: 0.4,/const MOON_COMES = { from: -0.4,/' src/game/present/day-cycle.ts
  it("when it is day, then neither the moon's map nor its month changes a pixel of the sun's sky", () => {
    const plain = draw({ night: 0, held: false, clouds: 0.45 });
    expect(differing(draw({ night: 0, turn: WAXING, clouds: 0.45 }), plain)).toBe(0);
  });
});
