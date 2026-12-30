import { describe, expect, it } from "vitest";
import * as THREE from "three";
import { FRAME_HZ } from "../kernel/constants.ts";
import { must } from "../kernel/must.test-util.ts";
import type { Placed } from "../world/placements.ts";
import { PREFABS } from "../world/catalog.ts";
import { PREFAB } from "../world/constants.ts";
import { DrawnFloor } from "./civilian-pose.ts";
import { GlassDotSystem, TireSmokeSystem, WHEEL_PUFF } from "./engine-fx.ts";

const STEP = 1 / FRAME_HZ;
const ORIGIN = new THREE.Vector3(0, 1, 0);
const STILL = new THREE.Vector3();
const CAMERA = new THREE.PerspectiveCamera();
/** A sidewalk slab 24 m by 26 m under the origin: wider than flakes fly. */
const SLAB: Placed = { prefab: PREFAB.sidewalk, x: 0, y: 0, z: 0, yaw: 0, sx: 10, sy: 1, sz: 8 };

/** The cover (0 to 255) of the puffs' picture at (x, y), both -1 to 1 across it. */
function coverAt(): (x: number, y: number) => number {
  const { material } = new TireSmokeSystem(new THREE.Scene())["mesh"];
  must(material instanceof THREE.MeshBasicMaterial && material.map instanceof THREE.DataTexture, "a painted picture");
  const { data, width, height } = material.map.image;
  must(data instanceof Uint8Array, "its texels");
  const texel = (along: number, across: number): number => Math.min(across - 1, Math.floor(((along + 1) / 2) * across));
  return (x, y) => data[(texel(y, height) * width + texel(x, width)) * 4 + 3]!;
}

describe("given the picture every puff of smoke and dust is drawn with", () => {
  // mutation: sed -i 's/const body = 1 - THREE.MathUtils.smoothstep(\(.*\), 0, 1);/const body = THREE.MathUtils.smoothstep(\1, 0, 0.5);/' src/game/present/engine-fx.ts
  it("when its cover is read outward from the middle in 32 directions, then the middle covers more than any place half way out and ring after ring covers less: no hole, no ring", () => {
    const cover = coverAt();
    const ring = (radius: number): number[] => Array.from({ length: 32 }, (_, k) => cover(radius * Math.cos((k * Math.PI) / 16), radius * Math.sin((k * Math.PI) / 16)));
    const mean = (covers: number[]): number => covers.reduce((sum, each) => sum + each, 0) / covers.length;
    const middle = cover(0, 0);
    expect(middle, "control: the middle is seen").toBeGreaterThan(180);
    for (const radius of [0.2, 0.3, 0.4, 0.5]) expect(middle, `the middle against the densest place at ${radius} of the radius`).toBeGreaterThanOrEqual(Math.max(...ring(radius)));
    const rings = [0.05, 0.2, 0.35, 0.5, 0.65, 0.8, 0.95].map((radius) => mean(ring(radius)));
    for (const [k, each] of rings.entries()) if (k > 0) expect(each, `ring ${k} against the one inside it`).toBeLessThan(rings[k - 1]!);
  });

  // mutation: sed -i 's/255 \* (1 - 0.14 \* gap)/255 * (1 - 0.9 * gap)/' src/game/present/engine-fx.ts
  it("when it is read, then its gray hardly changes from middle to rim and its cover alone falls, to nothing at the edge: no bright dot in a dark ring", () => {
    const { material } = new TireSmokeSystem(new THREE.Scene())["mesh"];
    must(material instanceof THREE.MeshBasicMaterial && material.map instanceof THREE.DataTexture, "a painted picture");
    const { data, width, height } = material.map.image;
    must(data instanceof Uint8Array, "its texels");
    let [darkest, palest, edge] = [255, 0, 0];
    for (let at = 0; at < width * height; at++) {
      const [gray, cover] = [data[at * 4]!, data[at * 4 + 3]!];
      const [x, y] = [at % width, Math.floor(at / width)];
      if (cover > 8) [darkest, palest] = [Math.min(darkest, gray), Math.max(palest, gray)];
      if (x === 0 || y === 0 || x === width - 1 || y === height - 1) edge = Math.max(edge, cover);
    }
    expect(darkest / palest, "its darkest gray to its palest").toBeGreaterThan(0.78);
    expect(edge, "cover at the edge").toBe(0);
    expect(data[(Math.floor(height / 2) * width + width / 2) * 4 + 3], "control: cover in the middle").toBeGreaterThan(100);
  });
});

describe("given a pool of smoke", () => {
  // mutation: sed -i 's/ \* left \* Math.sqrt(left);/;/' src/game/present/engine-fx.ts
  it("when a puff lives out its life, then it is thickest early and thins all the way to under a hundredth in its last frame", () => {
    const smoke = new TireSmokeSystem(new THREE.Scene());
    smoke.plume(ORIGIN, STILL, 1);
    const cover: number[] = [];
    while (smoke["anyAlive"]) {
      smoke.update(STEP);
      smoke.face(CAMERA);
      if (smoke["mesh"].count > 0) cover.push(smoke["fades"][0]!);
    }
    const thickest = Math.max(...cover);
    expect(cover.length, "control: frames it was drawn").toBeGreaterThan(100);
    expect(cover.indexOf(thickest), "its thickest frame").toBeLessThan(cover.length / 5);
    expect(cover.at(-1)! / thickest, "what is left at the end").toBeLessThan(0.01);
  });

  // mutation: sed -i 's/      if (this.life\[k\]! <= 0) return k;/      return k;/' src/game/present/engine-fx.ts
  it("when it is asked for four times what it holds, then no living puff is taken for a new one and new ones still come", () => {
    const smoke = new TireSmokeSystem(new THREE.Scene(), 60);
    let [cutShort, bornLate] = [0, 0];
    for (let frame = 0; frame < 5 * FRAME_HZ; frame++) {
      const before = Float32Array.from(smoke["life"]);
      // As burning engines do, which puff on and on; a crash's one burst is never thinned.
      if (frame % 4 === 0) smoke.plume(ORIGIN, STILL, 6, 0.1);
      for (const [slot, life] of smoke["life"].entries()) {
        if (life === before[slot]) continue;
        if (before[slot]! > 0) cutShort++;
        else if (frame > 4 * FRAME_HZ) bornLate++;
      }
      smoke.update(STEP);
      smoke.face(CAMERA);
    }
    expect(cutShort, "puffs cut short").toBe(0);
    expect(bornLate, "control: puffs born in the last second").toBeGreaterThan(5);
  });

  // mutation: sed -i 's/^const SHADE_POWER = 3;/const SHADE_POWER = 1;/' src/game/present/engine-fx.ts
  it("when the scene's shade falls to 0.4 for the night, then its light falls to under a tenth, as the unlit road's does", () => {
    const smoke = new TireSmokeSystem(new THREE.Scene());
    smoke.plume(ORIGIN, STILL, 1);
    smoke.update(STEP);
    smoke.face(CAMERA);
    const byDay = smoke["colours"][0]!;
    smoke.shade = 0.4;
    smoke.update(STEP);
    smoke.face(CAMERA);
    expect(byDay, "control: it has a colour").toBeGreaterThan(0);
    expect(smoke["colours"][0]! / byDay).toBeLessThan(0.1);
  });

  // mutation: sed -i 's/^const WISPS_MOST = 5;/const WISPS_MOST = 1;/' src/game/present/engine-fx.ts
  it("when a dead engine smokes at 15 m/s, then its puffs run into one another along its way: 0.6 m apart on average", () => {
    const smoke = new TireSmokeSystem(new THREE.Scene());
    const every = 0.14;
    const speed = new THREE.Vector3(15, 0, 0);
    for (let puff = 0; puff < 10; puff++) smoke.wisp(new THREE.Vector3(15 * every * puff, 1, 0), speed, every);
    const strewn = Array.from(smoke["life"].keys()).filter((slot) => smoke["life"][slot]! > 0).map((slot) => smoke["px"][slot]!);
    expect((Math.max(...strewn) - Math.min(...strewn)) / strewn.length, "the mean gap (m)").toBeLessThan(0.6);
    expect(strewn.length, "control: puffs up").toBeGreaterThan(20);
  });
});

describe("given a phone's pool of 120 puffs", () => {
  // mutation: sed -i 's/(FULLEST \* this.room)/(FULLEST * this.n)/' src/game/present/engine-fx.ts
  it("when its wheels ask for five times that, then about 120 at most are in the air", () => {
    const smoke = new TireSmokeSystem(new THREE.Scene(), 360);
    smoke.room = 120;
    let most = 0;
    for (let step = 0; step < 6 / STEP; step++) {
      smoke.emitAt(ORIGIN, STILL, 7, WHEEL_PUFF.dust, null, 1, 0);
      smoke.update(STEP);
      if (step > 3 / STEP) most = Math.max(most, smoke["life"].filter((life) => life > 0).length);
    }
    expect(most, "control: it is in use").toBeGreaterThan(40);
    expect(most).toBeLessThanOrEqual(120);
  });
});

describe("given a pane that bursts a metre over the ground", () => {
  // mutation: sed -i 's/^const FLIGHT_S = 5;/const FLIGHT_S = 2.4;/' src/game/present/engine-fx.ts
  it("when the car it bursts from goes 17 m/s, then nearly every flake still comes to lie on the ground, once it has slid out", () => {
    const glass = new GlassDotSystem(new THREE.Scene());
    glass.burst(ORIGIN, new THREE.Vector3(17, 0, 0), 40);
    const lain = new Set<number>();
    for (let t = 0; t < 6; t += STEP) {
      glass.update(STEP);
      for (let slot = 0; slot < 40; slot++) if (glass["lying"][slot] === 1) lain.add(slot);
    }
    expect(lain.size, "of 40").toBeGreaterThan(36);
  });

  // mutation: sed -i 's/quick \* quick;$/1;/' src/game/present/engine-fx.ts
  it("when ten panes burst from a car at 17 m/s, then a quarter of the glass or more lies within 8 m of the place and some of it past 14 m: a carpet from the wreck on", () => {
    const glass = new GlassDotSystem(new THREE.Scene());
    for (let pane = 0; pane < 10; pane++) glass.burst(ORIGIN, new THREE.Vector3(17, 0, 0), 40);
    for (let t = 0; t < 6; t += STEP) glass.update(STEP);
    const along = Array.from({ length: 400 }, (_, slot) => glass["pos"][slot * 3]!);
    expect(along.filter((x) => x < 8).length, "within 8 m").toBeGreaterThan(100);
    expect(along.filter((x) => x > 14).length, "past 14 m").toBeGreaterThan(20);
  });

  // mutation: sed -i 's/^    if (this.floor === null) return up;/    return up;/' src/game/present/engine-fx.ts
  it("when it bursts over a city's sidewalk, whose slab is drawn over the flat ground, then its flakes lie on the slab and not under it", () => {
    const glass = new GlassDotSystem(new THREE.Scene());
    glass.floor = new DrawnFloor([SLAB], { halfX: 20, halfZ: 20, streetX: [], streetZ: [], carriageway: 8 });
    glass.burst(ORIGIN, STILL, 40);
    for (let t = 0; t < 3; t += STEP) glass.update(STEP);
    const top = PREFABS[PREFAB.sidewalk].size[1];
    const heights = Array.from(glass["life"].keys())
      .filter((slot) => glass["life"][slot]! > 0)
      .map((slot) => glass["matrices"][slot * 16 + 13]!);
    expect(heights.length, "control: flakes on the slab").toBeGreaterThan(30);
    expect(Math.min(...heights), "the lowest (m)").toBeGreaterThan(top + 0.005);
    expect(Math.max(...heights), "the highest (m)").toBeLessThan(top + 0.02);
  });

  // mutation: sed -i 's/^const GLASS_LIES_S = 7;/const GLASS_LIES_S = 0;/' src/game/present/engine-fx.ts
  it("when its flakes come down, then most lie on the ground 3 s later and send nothing to the GPU, and 12 s later all are gone", () => {
    const glass = new GlassDotSystem(new THREE.Scene());
    glass.burst(ORIGIN, STILL, 40);
    for (let t = 0; t < 3; t += STEP) glass.update(STEP);
    const lying = Array.from(glass["life"].keys()).filter((slot) => glass["life"][slot]! > 0);
    expect(lying.length, "flakes left").toBeGreaterThan(30);
    expect(Math.max(...lying.map((slot) => glass["pos"][slot * 3 + 1]!)), "the highest of them (m)").toBeLessThan(0.05);
    const { version } = glass["mesh"].instanceMatrix;
    glass.update(STEP);
    expect(glass["mesh"].instanceMatrix.version, "uploads while they lie").toBe(version);
    for (let t = 0; t < 12; t += STEP) glass.update(STEP);
    expect(glass["mesh"].visible, "12 s on").toBe(false);
  });

  // mutation: sed -i 's/^const FLAKE_SHADE = \[0.38, 0.45, 0.43\]/const FLAKE_SHADE = [1, 1, 1]/' src/game/present/engine-fx.ts
  it("when it is drawn, then its flakes are lit and cover what is behind them, each its own shade and all darker than snow", () => {
    const glass = new GlassDotSystem(new THREE.Scene());
    glass.burst(ORIGIN, STILL, 40);
    const { material, instanceColor } = glass["mesh"];
    must(material instanceof THREE.MeshStandardMaterial && instanceColor !== null, "lit, with a shade each");
    expect(material.blending, "not added to the picture").toBe(THREE.NormalBlending);
    const greens = Array.from({ length: 40 }, (_, flake) => instanceColor.getY(flake));
    expect(Math.max(...greens), "the palest").toBeLessThan(0.7);
    expect(Math.max(...greens) - Math.min(...greens), "from the darkest to the palest").toBeGreaterThan(0.1);
  });
});
