import { describe, expect, it } from "vitest";
import * as THREE from "three";
import { ACTIVITY } from "../ai/civilians/civilian-activity.ts";
import { FRAME_SECONDS, newCrowd, shownResident, stepUntilShown } from "../ai/civilians/civilian-crowd.test-util.ts";
import { buildFixtureMap } from "../ai/civilians/civilian-graph.test-util.ts";
import { AMBULANCE } from "../ai/openworld-traffic/ambulance.ts";
import { detCos, detSin, hypot2 } from "../kernel/physics-core.js";
import { AMBULANCE_BOX } from "../present/service-shells.ts";
import { STRETCHER_STANDS } from "../present/stretcher-art.ts";
import { CAR_STYLES, type CarStyleId } from "../vehicle/car-variants.ts";
import { AmbulanceCrew } from "./ambulance-crew.ts";
import { OpenWorldMedics } from "./engine-openworld-medics.ts";

const MAP = buildFixtureMap();
const YAW = 0.4;
const NOBODY = -1;

/** A car that stands `across` and `along` the ambulance's middle, turned as it is. */
function standing(style: CarStyleId, across: number, along: number) {
  const position = new THREE.Vector3(across * detCos(YAW) + along * detSin(YAW), 0, -across * detSin(YAW) + along * detCos(YAW));
  return { group: { position } as THREE.Group, style: CAR_STYLES[style], stored: false, yaw: YAW };
}

/** Where (x, z) is in the ambulance's frame. */
const inFrame = (x: number, z: number) => ({ across: x * detCos(YAW) - z * detSin(YAW), along: x * detSin(YAW) + z * detCos(YAW) });

/** An ambulance at the origin loads for somebody `across` and `along` it, `up` m up; a sedan stands before it. */
function scene(across: number, along: number, up = 0, isThere = true) {
  const crowd = newCrowd(MAP);
  let seconds = stepUntilShown(crowd);
  const victim = shownResident(crowd);
  const medics = new OpenWorldMedics({ update() {}, dispose() {} });
  const lies = standing("sedan", across, along).group.position;
  const lifts: number[] = [];
  /** The medic whose body a rope keeps at (x, z); -1: none. */
  const roped = { medic: -1, x: 0, z: 0 };
  const crew = new AmbulanceCrew(crowd, medics, null, { lying: (_, out) => isThere && Object.assign(out, { x: lies.x, y: 0.2, z: lies.z }) !== null, lift: (lifted) => void lifts.push(lifted), away: (medic, out) => medic === roped.medic && Object.assign(out, { x: roped.x, y: 1, z: roped.z }) !== null });
  const cars = [standing("pickup", 0, 0), standing("sedan", 0, 5.5)];
  const step = (state: number): void => {
    seconds += FRAME_SECONDS;
    crowd.step(seconds, [], true);
    crowd.poses.shown[victim] = 0;
    crew.step(state, cars, 0, victim, lies.x, lies.z, up, FRAME_SECONDS);
    medics.place(state, FRAME_SECONDS);
  };
  return { crowd, medics, crew, victim, lies, lifts, roped, step };
}

/** Steps `stage` till its crew is back in, `each` after every step: how long that took (s). */
function load(stage: ReturnType<typeof scene>, each: () => void): number {
  let took = 0;
  do {
    stage.step(AMBULANCE.loading);
    each();
    took += FRAME_SECONDS;
  } while (stage.crew.isOut() && took < 90);
  return took;
}

describe("given an ambulance that loads for somebody lying past the car before it", () => {
  // mutation: sed -i 's/^        if (this.keepOff(medic, cars, fromX, fromZ, goalX, spot.z, RUN \* dt) \&\& gap < NEAR_ENOUGH) there++;/        void [cars, fromX, fromZ];/' src/game/engine/ambulance-crew.ts
  // mutation: sed -i 's/^const INSIDE = AMBULANCE_BOX.back + 0.42;/const INSIDE = AMBULANCE_BOX.back + 1.2;/' src/game/engine/ambulance-crew.ts
  it("when its two go to her and come back with her, then neither is ever drawn in the metal of a car: in and out through the back doors alone, the kerb and the lane kept round both cars", () => {
    const stage = scene(0.4, 9.5);
    const { poses } = stage.medics;
    let nearest = Infinity;
    let throughDoors = 0;
    const took = load(stage, () => {
      for (const medic of [0, 1]) {
        if (poses.shown[medic] === 0) continue;
        const { across, along } = inFrame(poses.x[medic]!, poses.z[medic]!);
        nearest = Math.min(nearest, hypot2(poses.x[medic]! - stage.lies.x, poses.z[medic]! - stage.lies.z));
        const inBox = Math.abs(across) < AMBULANCE_BOX.half && along > AMBULANCE_BOX.back && along < 2;
        if (inBox) {
          throughDoors++;
          expect(along, "how far in he is seen (m)").toBeLessThan(AMBULANCE_BOX.back + 0.45);
          expect(Math.abs(across), "off the middle of the doors (m)").toBeLessThan(AMBULANCE_BOX.hinge - 0.3);
          expect(poses.feetY[medic], "his feet, on the floor of it (m)").toBeGreaterThan(0.3);
        }
        const inSedan = Math.abs(across) < CAR_STYLES.sedan.dims.width / 2 && Math.abs(along - 5.5) < CAR_STYLES.sedan.dims.wheelbase / 2 + 0.5;
        expect(inSedan, `medic ${medic} in the sedan at ${across.toFixed(2)}, ${along.toFixed(2)}`).toBe(false);
      }
    });
    expect(nearest, "how near they came to her (m)").toBeLessThan(0.8);
    expect(throughDoors, "control: frames in the doorway").toBeGreaterThan(20);
    expect(took, "how long it took (s)").toBeLessThan(45);
    expect(Array.from(poses.shown), "all in").toEqual([0, 0, 0, 0]);
  });

  // Seen in review, 2026-12-29: whoever walks backward at her head was sent as walking forward, and slid into the stretcher for a guest.
  // mutation: sed -i 's/Math.max(0, metres) \/ dt/Math.abs(metres) \/ dt/' src/game/engine/ambulance-crew.ts
  it("when the two carry her, then neither is told to the guests as going the other way than he goes", () => {
    const stage = scene(0.4, 9.5);
    const { poses } = stage.medics;
    const last = [0, 1].map(() => ({ x: NaN, z: NaN }));
    let backward = 0;
    load(stage, () => {
      for (const [medic, was] of last.entries()) {
        const [x, z, yaw] = [poses.x[medic]!, poses.z[medic]!, poses.yaw[medic]!];
        const ahead = ((x - was.x) * detSin(yaw) + (z - was.z) * detCos(yaw)) / FRAME_SECONDS;
        Object.assign(was, { x, z });
        if (stage.crew.carried[0] === NOBODY || !(Math.abs(ahead) > 0.5)) continue;
        if (ahead < 0) backward++;
        expect(poses.speed[medic]! * Math.sign(ahead), `medic ${medic}, going ${ahead.toFixed(1)} m/s the way he faces`).toBeGreaterThanOrEqual(0);
      }
    });
    expect(backward, "control: frames one of them walks backward").toBeGreaterThan(20);
  });

  // mutation: sed -i 's/^const LAID = AMBULANCE_BOX.back + 0.9;/const LAID = AMBULANCE_BOX.back - 1.5;/' src/game/engine/ambulance-crew.ts
  // mutation: sed -i 's/^const LITTER = { low: STRETCHER_STANDS,/const LITTER = { low: 0.05,/' src/game/engine/ambulance-crew.ts
  // mutation: sed -i 's/^    poses.lying\[patient\] = 1;/    poses.lying[patient] = 0;/' src/game/engine/ambulance-crew.ts
  it("when she is carried, then she goes from where she lay without a jump, laid flat between the two, and in at the back doors head first until all of her is inside, as one record for the guests", () => {
    const stage = scene(0.4, 9.5);
    const { poses } = stage.crowd;
    const { victim } = stage;
    const ways: { across: number; along: number }[] = [];
    let last = { x: stage.lies.x, z: stage.lies.z };
    let yaw = 0;
    load(stage, () => {
      if (stage.crew.carried[0] === NOBODY) return;
      expect([poses.shown[victim], poses.lying[victim]], "drawn, flat").toEqual([1, 1]);
      expect(poses.surfaceY[victim], "the stretcher's wheels, not under the street (m)").toBeGreaterThan(STRETCHER_STANDS - 1e-6);
      const middle = { x: poses.x[victim]!, z: poses.z[victim]! };
      expect(hypot2(middle.x - last.x, middle.z - last.z), "a step of hers (m)").toBeLessThan(0.1);
      last = middle;
      yaw = poses.yaw[victim]!;
      ways.push(inFrame(middle.x, middle.z));
      for (const medic of [0, 1]) if (stage.medics.poses.shown[medic] === 1) expect(stage.medics.poses.activity[medic], "his hands on her").toBe(ACTIVITY.pushPram);
    });
    expect(stage.lifts.join(), "whatever lay for her goes, once").toBe(`${victim}`);
    const end = ways[ways.length - 1]!;
    expect(detCos(yaw - YAW), "her feet to the back").toBeCloseTo(-1, 3);
    expect(end.along - 0.9, "her feet, inside (m behind the middle)").toBeGreaterThan(AMBULANCE_BOX.back - 0.03);
    for (const { across, along } of ways) if (along > AMBULANCE_BOX.back - 0.4 && along < 0 && Math.abs(across) < AMBULANCE_BOX.half) expect(Math.abs(across), "off the middle as her head goes in (m)").toBeLessThan(0.1);
    expect(poses.shown[victim], "gone with it").toBe(0);
  });

  it("when nothing lies there for her any more, then they go and come back and carry nobody", () => {
    const stage = scene(3, 2, 0, false);
    let carried = false;
    load(stage, () => void (carried ||= stage.crew.carried[0] !== NOBODY));
    expect(carried).toBe(false);
    expect(stage.lifts).toHaveLength(0);
  });

  // Seen by Mike, 2026-12-30: the first of the two walked back to the ambulance backwards with nothing in his hands.
  it("when nothing lies there for her any more, then both walk back to the ambulance facing the way they go", () => {
    const stage = scene(0.4, 9.5, 0, false);
    const { poses } = stage.medics;
    const last = [0, 1].map(() => ({ x: Number.NaN, z: Number.NaN }));
    const ahead = [0, 0];
    const backward = [0, 0];
    load(stage, () => {
      for (const medic of [0, 1]) {
        const at = last[medic]!;
        const [dx, dz] = [poses.x[medic]! - at.x, poses.z[medic]! - at.z];
        const step = hypot2(dx, dz);
        if (poses.shown[medic] === 1 && step > 0.01) {
          // Round a car's corner he steps aside: that is neither.
          const along = (dx * detSin(poses.yaw[medic]!) + dz * detCos(poses.yaw[medic]!)) / step;
          if (along > 0.5) ahead[medic]!++;
          else if (along < -0.5) backward[medic]!++;
        }
        Object.assign(at, { x: poses.x[medic], z: poses.z[medic] });
      }
    });
    for (const medic of [0, 1]) {
      expect(ahead[medic], `control: medic ${medic}'s frames on his way`).toBeGreaterThan(100);
      // Getting up from beside her, each still steps to his end of the litter: 0.8 s.
      expect(backward[medic]! * FRAME_SECONDS, `medic ${medic}: how long he goes backwards (s)`).toBeLessThan(1);
    }
  });

  it("when somebody takes the ambulance while they are out, then neither is drawn any more and nobody waits for them", () => {
    const stage = scene(3, 2);
    for (let seconds = 0; seconds < 4; seconds += FRAME_SECONDS) stage.step(AMBULANCE.loading);
    expect(stage.medics.poses.shown[0], "control: out").toBe(1);
    stage.step(AMBULANCE.idle);
    expect(stage.crew.isOut()).toBe(false);
    expect(Array.from(stage.medics.poses.shown)).toEqual([0, 0, 0, 0]);
  });

  // mutation: sed -i 's/^    this.medics.walk = sceneY <= OFF_THE_STREET;/    this.medics.walk = true;/' src/game/engine/ambulance-crew.ts
  it("when she lies on a roof, where no way leads, then they kneel by her up there and the ambulance waits for nobody", () => {
    const stage = scene(3, 2, 9);
    stage.medics.setScene(stage.lies.x, stage.lies.z, 9);
    stage.step(AMBULANCE.loading);
    expect(stage.crew.isOut()).toBe(false);
    expect(Array.from(stage.medics.poses.feetY.subarray(0, 2))).toEqual([9, 9]);
  });
});

describe("given a crew one of whom a rope holds", () => {
  it("when it holds him on his way to her, then he comes no nearer than it lets him and nothing begins without him; loose, he goes on and they bring her in", () => {
    const stage = scene(0.4, 9.5);
    const { poses } = stage.medics;
    while (hypot2(poses.x[1]! - stage.lies.x, poses.z[1]! - stage.lies.z) > 5 || poses.shown[1] === 0) stage.step(AMBULANCE.loading);
    Object.assign(stage.roped, { medic: 1, x: poses.x[1]!, z: poses.z[1]! });
    let farthest = 0;
    for (let frame = 0; frame < 20 / FRAME_SECONDS; frame++) {
      stage.step(AMBULANCE.loading);
      farthest = Math.max(farthest, hypot2(poses.x[1]! - stage.roped.x, poses.z[1]! - stage.roped.z));
    }
    expect(farthest, "how far his place goes from his body (m)").toBeLessThan(0.75);
    expect(stage.lifts.length, "lifted without him").toBe(0);
    stage.roped.medic = -1;
    const took = load(stage, () => {});
    expect(stage.lifts.join(), "lifted once he is there").toBe(String(stage.victim));
    expect(took, "how long the rest took (s)").toBeLessThan(45);
  });

  it("when a rope drags him from the stretcher they carry, then she is set down on it and lies still, and he is waited for a minute at most", () => {
    const stage = scene(0.4, 9.5);
    const { poses } = stage.crowd;
    const { victim } = stage;
    let carried = 0;
    while (carried < 2) {
      stage.step(AMBULANCE.loading);
      if (stage.crew.carried[0] !== NOBODY) carried += FRAME_SECONDS;
    }
    const high = poses.surfaceY[victim]!;
    Object.assign(stage.roped, { medic: 1, x: stage.medics.poses.x[1]! + 4, z: stage.medics.poses.z[1]! });
    for (let frame = 0; frame < 2 / FRAME_SECONDS; frame++) stage.step(AMBULANCE.loading);
    const at = { x: poses.x[victim]!, z: poses.z[victim]!, high: poses.surfaceY[victim]! };
    expect(at.high, "set down (m)").toBeLessThan(high - 0.2);
    for (let frame = 0; frame < 10 / FRAME_SECONDS; frame++) stage.step(AMBULANCE.loading);
    expect(hypot2(poses.x[victim]! - at.x, poses.z[victim]! - at.z), "how far she has gone from there (m)").toBe(0);
    expect([poses.shown[victim], poses.lying[victim]], "she lies there, seen").toEqual([1, 1]);
    const took = load(stage, () => {});
    expect(stage.crew.isOut(), "they are in").toBe(false);
    expect(took, "how long until they were, without him (s)").toBeLessThan(75);
  });
});
