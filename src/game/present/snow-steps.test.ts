import { afterEach, beforeEach, describe, expect, it } from "vitest";
import * as THREE from "three";
import { ACTIVITY } from "../ai/civilians/civilian-activity.ts";
import { SPECIES } from "../ai/civilians/civilian-constants.ts";
import { LOOK, STRIDE_RADIANS_PER_METRE } from "../ai/civilians/civilian-crowd-constants.ts";
import { createCrowdPoses, type CrowdPoses } from "../ai/civilians/crowd-poses.ts";
import { FRAME_HZ } from "../kernel/constants.ts";
import { MATERIAL_SNOW } from "../vehicle/material-class.ts";
import { FLAT_GROUND, setGround } from "../world/ground.ts";
import { AnimalArt } from "./animal-art.ts";
import { ANIMAL_SHAPES } from "./animal-shapes.ts";
import { CivilianArt } from "./civilian-art.ts";
import { IN_SIGHT, sightWhere } from "./civilian-art.test-util.ts";
import { CrowdSteps, DRAWN } from "./snow-steps.ts";
import { FOOTPRINT, FP, KIND } from "./snow-tracks.ts";

/** `walked`: how far (m) whoever laid it had come. */
type Print = { kind: number; x: number; z: number; long: number; side: number; walked: number };
type Art = { update(poses: CrowdPoses, eyeX: number, eyeZ: number, sight: typeof IN_SIGHT, dt: number): void; steps: CrowdSteps | null; dispose(): void };

const PACE = 1.4;
const NOBODY_SEEN = sightWhere(() => false);
const made: Art[] = [];

beforeEach(() => {
  setGround(FLAT_GROUND);
  MATERIAL_SNOW.value = 1;
});
afterEach(() => {
  MATERIAL_SNOW.value = 0;
  for (const art of made.splice(0)) art.dispose();
});

/** Row 0 of `species` walks `metres` along +z at x = 0; the prints `art` leaves. */
function walk(art: Art, metres: number, { species = SPECIES.person as number, sight = IN_SIGHT, feetY = 0, age = 30 } = {}): Print[] {
  made.push(art);
  const prints: Print[] = [];
  const poses = createCrowdPoses(1);
  art.steps = new CrowdSteps(1, { print: (kind) => void prints.push({ kind, x: FOOTPRINT[FP.x]!, z: FOOTPRINT[FP.z]!, long: FOOTPRINT[FP.long]!, side: FOOTPRINT[FP.side]!, walked: poses.z[0]! }) });
  poses.shown[0] = 1;
  poses.look[0] = species << LOOK.speciesShift;
  poses.age[0] = age;
  poses.speed[0] = PACE;
  poses.feetY[0] = feetY;
  for (let z = 0; z < metres; z += PACE / FRAME_HZ) {
    poses.z[0] = z;
    poses.stride[0] = z * STRIDE_RADIANS_PER_METRE;
    art.update(poses, 0, 0, sight, 1 / FRAME_HZ);
  }
  return prints;
}

const TURN = new THREE.Vector3();
/** Where the sole of the dummy's foot `part` is, seen from above. */
const soleOf = (art: CivilianArt, part: number, rest: THREE.Vector3): number => (art.partPoint(0, part, rest, TURN) ? TURN.z : NaN);

describe("given a resident without a body who walks 6 m through snow", () => {
  // mutation: sed -i 's/^    if (this.steps !== null \&\& this.steps.begin()) this.treadSnow(this.steps, poses, count, held);/    void held;/' src/game/present/civilian-art.ts
  // mutation: sed -i 's/^      const right = foot === 0 ? 1 : -1;/      const right = 1;/' src/game/present/snow-steps.ts
  it("when she is drawn as a dummy, as a far figure, or looked away from, then her feet leave prints left and right, a step apart", () => {
    for (const [name, art, sight] of [["a dummy", new CivilianArt(1, 1), IN_SIGHT], ["a figure", new CivilianArt(0, 1), IN_SIGHT], ["unseen", new CivilianArt(1, 1), NOBODY_SEEN]] as const) {
      const prints = walk(art, 6, { sight });
      expect(prints.length, `${name}: prints`).toBeGreaterThanOrEqual(6);
      for (const [at, print] of prints.entries()) {
        expect(print.kind, `${name}: a shoe`).toBe(KIND.shoe);
        expect(print.side, `${name}: print ${at}'s side`).toBe(Math.sign(-print.x));
        if (at === 0) continue;
        expect(print.side, `${name}: the other foot`).toBe(-prints[at - 1]!.side);
        const step = print.z - prints[at - 1]!.z;
        expect(step, `${name}: step ${at} (m)`).toBeGreaterThan(0.6);
        expect(step, `${name}: step ${at} (m)`).toBeLessThan(0.9);
      }
    }
  });

  // mutation: sed -i 's/^    const landed = DRAWN\[DRAWN_AT.stride\]! \/ TURN - 0.25;/    const landed = DRAWN[DRAWN_AT.stride]! \/ TURN;/' src/game/present/snow-steps.ts
  it("when a print is laid, then the dummy's own foot comes to stand on it", () => {
    const art = new CivilianArt(1, 1);
    const stands: number[] = [];
    const seen = new THREE.Vector3(0.09, 0.0, 0.095);
    let last = NaN;
    const update = art.update.bind(art);
    art.update = (...args) => {
      update(...args);
      const z = soleOf(art, 11, seen);
      if (Math.abs(z - last) < 0.002) stands.push(z);
      last = z;
    };
    const lefts = walk(art, 6).filter((print) => print.side === -1).slice(1, -1);
    expect(lefts.length, "left prints").toBeGreaterThan(1);
    for (const print of lefts) expect(Math.min(...stands.map((z) => Math.abs(z - print.z))), `print at ${print.z.toFixed(2)} m to the foot that stood`).toBeLessThan(0.06);
  });

  // mutation: sed -i 's/^      const size = sizeOf(poses, row);/      const size = 1;/' src/game/present/snow-steps.ts
  it("when she is a child, then her prints are shorter than a grown-up's", () => {
    const [child] = walk(new CivilianArt(0, 1), 3, { age: 7 });
    const [grown] = walk(new CivilianArt(0, 1), 3);
    expect(child!.long / grown!.long).toBeLessThan(0.85);
  });

  // mutation: sed -i 's/^    if (feetY - QUERY\[PQ_Y\]! > OFF_GROUND) return;/    void feetY;/' src/game/present/snow-steps.ts
  // mutation: sed -i 's/^    if (MATERIAL_SNOW.value > 0) return !(this.empty = false);/    return true;/' src/game/present/snow-steps.ts
  it("when she walks a floor 0.9 m up, or no snow lies, then she leaves none", () => {
    expect(walk(new CivilianArt(0, 1), 4, { feetY: 0.9 }), "on a floor").toHaveLength(0);
    MATERIAL_SNOW.value = 0;
    expect(walk(new CivilianArt(0, 1), 4), "on bare ground").toHaveLength(0);
  });
});

describe("given somebody without a body who does not walk", () => {
  const [SOLE, BOX] = [String(KIND.shoe), String(KIND.box)];

  /** The kinds of the prints she leaves in `frames` frames, doing `activity`. */
  function atRest(activity: number, frames: number): number[] {
    const kinds: number[] = [];
    const steps = new CrowdSteps(1, { print: (kind) => void kinds.push(kind) });
    const poses = createCrowdPoses(1);
    poses.shown[0] = 1;
    poses.age[0] = 30;
    poses.activity[0] = activity;
    DRAWN.fill(0);
    for (let frame = 0; frame < frames; frame++) if (steps.begin()) steps.person(poses, 0, false);
    return kinds;
  }

  // mutation: sed -i 's/^      this.rest(poses, row);/      this.stop(row);/' src/game/present/snow-steps.ts
  // mutation: sed -i 's/^      const isShin = kneels \&\& foot === 1;/      const isShin = false;/' src/game/present/snow-steps.ts
  // mutation: sed -i 's/^    if (cycles\[first + RESTS\] === activity .*/    void first;/' src/game/present/snow-steps.ts
  it("when she stands, kneels or sits for 100 frames, then she leaves two soles, a sole and a shin, and nothing, each once", () => {
    expect(atRest(ACTIVITY.none, 100).join(), "standing").toBe(`${SOLE},${SOLE}`);
    expect(atRest(ACTIVITY.kneel, 100).join(), "kneeling").toBe(`${SOLE},${BOX}`);
    expect(atRest(ACTIVITY.sitSteps, 100), "sitting").toHaveLength(0);
  });

  // mutation: sed -i 's/^const AGAIN_FRAMES = 2048;/const AGAIN_FRAMES = 1e9;/' src/game/present/snow-steps.ts
  it("when she stands on for 5000 frames, then she has been pressed in again, so the snow does not close under her", () => {
    expect(atRest(ACTIVITY.idle, 5000).length).toBeGreaterThanOrEqual(6);
  });
});

describe("given a dog and a cat who walk 4 m through snow", () => {
  // mutation: sed -i 's/^    this.treadSnow(this.steps, poses, 0, .*/    void 0;/' src/game/present/animal-art.ts
  // mutation: sed -i 's/(paw === 0 || paw === 3 ? 0.25 : -0.25)/0.25/' src/game/present/snow-steps.ts
  it("when seen or not, then each stride leaves four paw prints, two on either side, the diagonal pairs half a stride apart", () => {
    for (const [name, species] of [["dog", SPECIES.dog], ["cat", SPECIES.cat]] as const) {
      const shape = ANIMAL_SHAPES[species]!;
      for (const sight of [IN_SIGHT, NOBODY_SEEN]) {
        const prints = walk(new AnimalArt(1), 4, { species, sight });
        const strides = 4 / shape.stride;
        expect(prints.length, `${name}: prints`).toBeGreaterThanOrEqual(4 * Math.floor(strides) - 4);
        expect(prints.length, `${name}: prints`).toBeLessThanOrEqual(4 * Math.ceil(strides) + 4);
        expect(prints.every((print) => print.kind === KIND.paw), `${name}: paws`).toBe(true);
        const lefts = prints.filter((print) => print.x > 0);
        expect(Math.abs(lefts.length * 2 - prints.length), `${name}: as many on either side`).toBeLessThanOrEqual(2);
        const landings = [...new Set(prints.map((print) => print.walked))];
        for (const landing of landings) expect(prints.filter((print) => print.walked === landing).length, `${name}: paws that land at ${landing.toFixed(2)} m`).toBe(2);
        for (const [at, landing] of landings.slice(1).entries()) expect(landing - landings[at]!, `${name}: from one pair to the other (m)`).toBeCloseTo(shape.stride / 2, 1);
      }
    }
  });
});
