import { describe, expect, it } from "vitest";
import * as THREE from "three";
import { FRAME_HZ } from "../kernel/constants.ts";
import { SparkSystem } from "./engine-fx.ts";

const STEP = 1 / FRAME_HZ;
const ORIGIN = new THREE.Vector3(0, 1, 0);
const UP = new THREE.Vector3(0, 1, 0);
const CAMERA = new THREE.PerspectiveCamera();
CAMERA.position.set(0, 1, 6);
/** Corners of a drawn spark, in their order in the buffers. */
const NOSE = 1;
const LEFT = 2;
const TAIL = 3;
const RIGHT = 4;
const CORNERS = 5;

function thrown(count: number): SparkSystem {
  const sparks = new SparkSystem(new THREE.Scene());
  sparks.poof(ORIGIN, UP, count, 0);
  return sparks;
}

const corner = (sparks: SparkSystem, spark: number, which: number): THREE.Vector3 => new THREE.Vector3().fromArray(sparks["corners"], (spark * CORNERS + which) * 3);
const liveSlots = (sparks: SparkSystem): number[] => Array.from(sparks["life"].keys()).filter((slot) => sparks["life"][slot]! > 0);

describe("given a shower of 48 sparks in the air 6 m from the eye", () => {
  // mutation: sed -i 's/const SPARK_HALF = { least: 0.003, most: 0.0065 }/const SPARK_HALF = { least: 0.06, most: 0.06 }/' src/game/present/engine-fx.ts
  it("when it flies, then every spark is a streak under 1.5 cm wide, most over five times as long, its tail behind it on its way", () => {
    const sparks = thrown(48);
    sparks.update(STEP);
    sparks.face(CAMERA);
    const slots = liveSlots(sparks);
    expect(slots, "control: the shower is up").toHaveLength(48);
    let widest = 0;
    let thin = 0;
    let forward = 0;
    for (const [spark, slot] of slots.entries()) {
      const along = corner(sparks, spark, NOSE).sub(corner(sparks, spark, TAIL));
      const wide = corner(sparks, spark, LEFT).distanceTo(corner(sparks, spark, RIGHT));
      widest = Math.max(widest, wide);
      thin += Number(along.length() > 5 * wide);
      forward += Number(along.dot(new THREE.Vector3(sparks["vx"][slot], sparks["vy"][slot], sparks["vz"][slot])) > 0);
    }
    expect(widest, "the widest (m)").toBeLessThan(0.015);
    expect(thin, "long and thin").toBeGreaterThan(24);
    expect(forward, "noses ahead of their tails").toBe(48);
  });

  // mutation: sed -i 's/const WIDEST_SHARE = 0.005;/const WIDEST_SHARE = 1;/' src/game/present/engine-fx.ts
  it("when the eye comes within 0.3 m of a spark, then its streak is under 4 mm wide there", () => {
    const sparks = thrown(1);
    sparks["half"][0] = 0.0065;
    const near = new THREE.PerspectiveCamera();
    near.position.fromArray(sparks["pos"], 0).add(new THREE.Vector3(0, 0, 0.3));
    sparks.update(1e-4);
    sparks.face(near);
    expect(corner(sparks, 0, LEFT).distanceTo(corner(sparks, 0, RIGHT))).toBeLessThan(0.004);
  });
});

describe("given a spark flying level across the view, 12 m from the eye", () => {
  function crossing(heard: number): SparkSystem {
    const sparks = new SparkSystem(new THREE.Scene());
    sparks.poof(ORIGIN, UP, 1, heard);
    sparks["half"][0] = 0.003;
    sparks["vx"][0] = 4;
    sparks["vy"][0] = sparks["vz"][0] = 0;
    return sparks;
  }
  const eyeAt = (x: number, z: number): THREE.PerspectiveCamera => {
    const eye = new THREE.PerspectiveCamera();
    eye.position.set(x, 1, z);
    eye.lookAt(ORIGIN);
    eye.updateMatrixWorld();
    return eye;
  };
  const wide = (sparks: SparkSystem): number => corner(sparks, 0, LEFT).distanceTo(corner(sparks, 0, RIGHT));

  // mutation: sed -i 's/^const HIT_LINES = 1.5;/const HIT_LINES = 1;/' src/game/present/engine-fx.ts
  it("when it comes off a hit, then its streak is one and a half times as wide as a scrape's", () => {
    const [hit, scrape] = [crossing(48), crossing(0)];
    for (const sparks of [hit, scrape]) {
      sparks["pos"].set([0, 1, 0]);
      sparks.face(eyeAt(0, 12));
    }
    expect(wide(hit) / wide(scrape)).toBeCloseTo(1.5, 2);
  });

  // mutation: sed -i 's/^    const eyeZ = camera.position.z - z;/    const eyeZ = 12;/' src/game/present/engine-fx.ts
  it("when time stands still and the eye goes over to above it, then its streak lies square to the eye there too", () => {
    const sparks = crossing(48);
    sparks.face(eyeAt(0, 12));
    const above = new THREE.PerspectiveCamera();
    above.position.set(0, 13, 0.01);
    above.lookAt(ORIGIN);
    sparks.face(above);
    const across = corner(sparks, 0, LEFT).sub(corner(sparks, 0, RIGHT)).normalize();
    expect(Math.abs(across.z), "its width runs along z, seen whole from above").toBeGreaterThan(0.99);
  });
});

describe("given one spark as it burns down", () => {
  /** Its middle's red, green, blue and cover, and its tail's cover, with `left` of its life to go. */
  function burning(left: number) {
    const sparks = thrown(1);
    sparks["bright"][0] = 1;
    sparks["life"][0] = left * sparks["span"][0]!;
    sparks.update(1e-6);
    sparks.face(CAMERA);
    const [red, green, blue, cover] = sparks["hues"];
    return { red: red!, green: green!, blue: blue!, cover: cover!, tail: sparks["hues"][TAIL * 4 + 3]! };
  }

  // mutation: sed -i 's/const COOL = \[0.75, 0.07, 0.01\]/const COOL = [1, 0.7, 0.27]/' src/game/present/engine-fx.ts
  it("when it is young, half burnt and dying, then it is yellow-white, orange and a fading red, its tail clear all along", () => {
    const [young, half, dying] = [burning(0.99), burning(0.5), burning(0.05)];
    expect(young.blue, "blue in its first heat").toBeGreaterThan(60);
    expect(half.green / half.red, "green to red, orange").toBeCloseTo(0.34, 1);
    expect(dying.green / dying.red, "green to red, red").toBeLessThan(0.2);
    expect(dying.cover, "how much of it is left").toBeLessThan(young.cover / 3);
    expect(Math.max(young.tail, half.tail, dying.tail), "the tail's cover").toBe(0);
  });

  // mutation: sed -i 's/^    this.split();$//' src/game/present/engine-fx.ts
  it("when it is one that splits and comes to that point, then three short ones fly off from where it is", () => {
    const sparks = thrown(1);
    sparks["splitAt"][0] = sparks["life"][0]! / 2;
    sparks.update(STEP);
    sparks.face(CAMERA);
    expect(liveSlots(sparks), "before").toHaveLength(1);
    sparks["life"][0] = sparks["splitAt"][0]! - 1e-3;
    const from = new THREE.Vector3().fromArray(sparks["pos"], 0);
    sparks.update(1e-4);
    sparks.face(CAMERA);
    expect(liveSlots(sparks), "after").toHaveLength(4);
    for (let spark = 0; spark < 4; spark++) expect(corner(sparks, spark, NOSE).distanceTo(from), `spark ${spark}'s way from it (m)`).toBeLessThan(0.01);
  });
});
