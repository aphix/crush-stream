import * as THREE from "three";
import { describe, expect, it } from "vitest";
import { ACTIVITY } from "../ai/civilians/civilian-activity.ts";
import { SPECIES } from "../ai/civilians/civilian-constants.ts";
import { createCrowdPoses, type CrowdPoses } from "../ai/civilians/crowd-poses.ts";
import { DogPlacing } from "../ai/civilians/dog-spot.ts";
import { NECK_FLOATS, neckTop } from "./animal-figure.ts";
import { ANIMAL_SHAPES } from "./animal-shapes.ts";
import { CivilianArt } from "./civilian-art.ts";
import { IN_SIGHT, posesAlongStreet } from "./civilian-art.test-util.ts";
import { leashHandOf } from "./hand-grips.ts";
import { LeashArt } from "./leash-art.ts";

/** The leash (m), and her legs as the cord goes round them. */
const LENGTH = 2.1;
const LEGS = { side: 0.2, before: 0.32 };
const HZ = 60;

type Scene = { art: LeashArt; people: CrowdPoses; dogs: DogPlacing };

/** Somebody at the origin who faces +z, her dog on the leash at (x, z), facing as she does. */
function sceneWith(x: number, z: number): Scene {
  const people = createCrowdPoses(1);
  people.shown[0] = 1;
  people.age[0] = 40;
  const dogs = new DogPlacing(1);
  dogs.poses.shown[0] = 1;
  dogs.holder[0] = 0;
  dogs.poses.x[0] = x;
  dogs.poses.z[0] = z;
  return { art: new LeashArt(1), people, dogs };
}

/** `seconds` of frames at `hz`, `each` before every one. */
function run({ art, people, dogs }: Scene, seconds: number, hz = HZ, each: (dt: number) => void = () => {}): void {
  for (let frame = 0; frame < Math.round(seconds * hz); frame++) {
    each(1 / hz);
    art.update(people, dogs, 1 / hz);
  }
}

/** The cord as drawn: the ends of its segments, from the hand on. */
function cordOf(art: LeashArt): THREE.Vector3[] {
  const matrix = new THREE.Matrix4();
  const points: THREE.Vector3[] = [];
  for (let segment = 0; segment < art.mesh.count; segment++) {
    art.mesh.getMatrixAt(segment, matrix);
    if (segment === 0) points.push(new THREE.Vector3(0, 0, -0.5).applyMatrix4(matrix));
    points.push(new THREE.Vector3(0, 0, 0.5).applyMatrix4(matrix));
  }
  return points;
}

const longOf = (cord: readonly THREE.Vector3[]): number => cord.slice(1).reduce((sum, point, at) => sum + point.distanceTo(cord[at]!), 0);

/** How far (m) the cord hangs under the straight line between its ends, at most. */
function sagOf(cord: readonly THREE.Vector3[]): number {
  const [hand, collar] = [cord[0]!, cord.at(-1)!];
  return Math.max(...cord.map((point, at) => hand.y + ((collar.y - hand.y) * at) / (cord.length - 1) - point.y));
}

describe("given somebody with a dog on the leash", () => {
  // mutation: sed -i 's/^const SLACK = 0.12;/const SLACK = 0;/' src/game/present/leash-art.ts
  // mutation: sed -i 's/^const HAND_OVER_HAND = 0.25;/const HAND_OVER_HAND = 9;/' src/game/present/leash-art.ts
  it("when the dog walks a metre ahead, then runs on, then falls back, then the cord hangs, is pulled straight, and hangs lower, never longer than the leash", () => {
    const scene = sceneWith(-0.3, 0.8);
    run(scene, 2);
    const walks = cordOf(scene.art);
    run(scene, 0.35, HZ, (dt) => (scene.dogs.poses.z[0] = scene.dogs.poses.z[0]! + 1.2 * dt));
    const pulls = cordOf(scene.art);
    run(scene, 0.6, HZ, (dt) => (scene.dogs.poses.z[0] = scene.dogs.poses.z[0]! - 1.2 * dt));
    const lags = cordOf(scene.art);
    expect(sagOf(walks), "hangs beside her (m)").toBeGreaterThan(0.15);
    expect(sagOf(pulls), "pulled straight (m)").toBeLessThan(0.1);
    expect(sagOf(lags), "hangs when it falls back (m)").toBeGreaterThan(sagOf(walks) + 0.05);
    for (const cord of [walks, pulls, lags]) expect(longOf(cord), "its length (m)").toBeLessThanOrEqual(LENGTH);
  });

  // mutation: sed -i 's/^const AIR = 2.5;/const AIR = 2500;/' src/game/present/leash-art.ts
  it("when both stop short, then the cord swings on past where it comes to rest", () => {
    const scene = sceneWith(-0.3, 1);
    const walk = (dt: number): void => {
      scene.people.z[0] = scene.people.z[0]! + 1.4 * dt;
      scene.dogs.poses.z[0] = scene.dogs.poses.z[0]! + 1.4 * dt;
    };
    run(scene, 2, HZ, walk);
    let farthest = -Infinity;
    for (let tenth = 0; tenth < 10; tenth++) {
      run(scene, 0.1);
      farthest = Math.max(farthest, cordOf(scene.art)[4]!.z);
    }
    run(scene, 6);
    const still = cordOf(scene.art)[4]!;
    run(scene, 0.1);
    expect(farthest - still.z, "its middle swings on (m)").toBeGreaterThan(0.01);
    expect(cordOf(scene.art)[4]!.distanceTo(still), "and is at rest later (m)").toBeLessThan(0.002);
  });

  // mutation: sed -i 's/^const ROPE_HZ = 120;/const ROPE_HZ = 1;/' src/game/present/leash-art.ts
  it("when it is drawn at 30 and at 240 frames a second, then it hangs alike", () => {
    const sags = [30, 240].map((hz) => {
      const scene = sceneWith(-0.3, 0.8);
      run(scene, 3, hz);
      return sagOf(cordOf(scene.art));
    });
    expect(Math.abs(sags[0]! - sags[1]!), "apart (m)").toBeLessThan(0.02);
  });
});

/** How near `cord` comes to the middle of her legs' oval, between its ends (1: on the oval). */
const clearOf = (cord: readonly THREE.Vector3[]): number => Math.min(...cord.slice(1, -1).map((point) => Math.hypot(point.x / LEGS.side, point.z / LEGS.before)));

describe("given a dog that goes round her", () => {
  // mutation: sed -i 's/^    if (inside < 1 \&\& inside > 0) {/    if (inside < 0) {/' src/game/present/leash-art.ts
  it("when it is on her other side, before her and behind her, then the cord goes round her legs", () => {
    for (const [x, z] of [[0.6, 0], [0.5, 0.5], [0.6, -0.5], [0, -1]] as const) {
      const scene = sceneWith(x, z);
      run(scene, 2);
      expect(clearOf(cordOf(scene.art)), `the dog at (${x}, ${z})`).toBeGreaterThan(0.99);
    }
  });

  // mutation: sed -i 's/^const WOUND_M = 0.7;/const WOUND_M = 7;/' src/game/present/leash-art.ts
  it("when it runs before her and round her to where it was, then she is not wound in the cord, which never touches the ground", () => {
    const scene = sceneWith(-0.6, 0);
    let angle = -Math.PI / 2;
    let lowest = Infinity;
    for (let frame = 0; frame < 2.5 * HZ; frame++) {
      run(scene, 1 / HZ, HZ, (dt) => {
        angle = Math.min(1.3 * Math.PI, angle + 3 * dt);
        scene.dogs.poses.x[0] = 0.6 * Math.sin(angle);
        scene.dogs.poses.z[0] = 0.6 * Math.cos(angle);
      });
      lowest = Math.min(lowest, ...cordOf(scene.art).map((point) => point.y));
    }
    const cord = cordOf(scene.art);
    expect(longOf(cord) - cord[0]!.distanceTo(cord.at(-1)!), "longer than the way to the collar (m)").toBeLessThan(0.7);
    expect(lowest, "its lowest (m)").toBeGreaterThan(0.1);
  });
});

describe("given the crowd's figure of somebody who leads a dog", () => {
  // mutation: sed -i 's/_rest.set(-PALM_OUT, PALM_UP, 0), palm) !== false/_rest.set(PALM_OUT, PALM_UP, 0), palm) !== false/' src/game/present/hand-grips.ts
  it("when the leash is drawn, then it begins in her right palm as she is drawn and ends on the dog's neck", () => {
    const people = posesAlongStreet([5]);
    people.activity[0] = ACTIVITY.leadDog;
    people.activityLeft[0] = 100;
    people.age[0] = 40;
    people.yaw[0] = 0;
    const dogs = new DogPlacing(1);
    dogs.poses.shown[0] = 1;
    dogs.holder[0] = 0;
    dogs.poses.x[0] = people.x[0]! - 0.3;
    dogs.poses.z[0] = people.z[0]! + 0.9;
    const figures = new CivilianArt(1, 1);
    const leashes = new LeashArt(1);
    leashes.hands = (person, palm, hips) => leashHandOf(figures, person, palm, hips);
    for (let frame = 0; frame < 2 * HZ; frame++) {
      people.activityClock[0] = frame / HZ;
      figures.update(people, 0, 0, IN_SIGHT, 1 / HZ);
      leashes.update(people, dogs, 1 / HZ);
    }
    const [palm, hips, neck] = [new THREE.Vector3(), new THREE.Vector3(), new Float32Array(NECK_FLOATS)];
    leashHandOf(figures, 0, palm, hips);
    neckTop(ANIMAL_SHAPES[SPECIES.dog]!, 0, 0, neck, 0);
    const cord = cordOf(leashes);
    expect(palm.x, "her right palm is on -x").toBeLessThan(people.x[0]! - 0.15);
    expect(cord[0]!.x, "begins on her right").toBeLessThan(people.x[0]! - 0.15);
    expect(cord[0]!.distanceTo(palm), "from her palm (m)").toBeLessThan(0.01);
    expect(cord.at(-1)!.distanceTo(new THREE.Vector3(dogs.poses.x[0]!, neck[1]!, dogs.poses.z[0]! + neck[0]!)), "from its neck (m)").toBeLessThan(0.01);
  });
});
