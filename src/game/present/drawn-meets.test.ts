import { describe, expect, it } from "vitest";
import * as THREE from "three";
import { ACTIVITY, ACTIVITY_OPEN_ENDED } from "../ai/civilians/civilian-activity.ts";
import { SPECIES } from "../ai/civilians/civilian-constants.ts";
import { CAT_COAT, LOOK } from "../ai/civilians/civilian-crowd-constants.ts";
import { createCrowdPoses, type CrowdPoses } from "../ai/civilians/crowd-poses.ts";
import { AnimalArt } from "./animal-art.ts";
import { drawnVertices } from "./animal-figure.test-util.ts";
import { PART } from "./animal-figure.ts";
import { CivilianArt } from "./civilian-art.ts";
import { emptyPoses, FRAME_SECONDS, IN_SIGHT, sightWhere } from "./civilian-art.test-util.ts";
import { PARTS } from "./ragdoll-body.ts";
import type { DummyMesh, MeshHit } from "./ragdoll-mesh.ts";

/** Parts of a body (`PARTS`) and a point on each as it stands at rest (m). */
const HEAD = 1;
const RIGHT_FOREARM = 3;
const LEFT_SHIN = 9;
const RIGHT_SHIN = 7;
const HAND_AT = new THREE.Vector3(-0.24, 0.79, 0);
const ANKLE_AT = new THREE.Vector3(-0.09, 0.14, 0);
/** The shot comes from this far (m) in front, and may go this far. */
const FROM_M = 6;
const REACH_M = 12;
/** A shot this far (m) past a hand's middle goes by it. */
const PAST_HAND_M = 0.14;
const SETTLE_FRAMES = 300;

const blankHit = (): MeshHit => ({ slot: -1, x: 0, y: 0, z: 0, along: Infinity });

/** A level ray along `way` through `at`, from `FROM_M` off. */
function through(at: THREE.Vector3, way: THREE.Vector3): THREE.Ray {
  return new THREE.Ray(at.clone().addScaledVector(way, -FROM_M), way.clone());
}

/** One grown man or woman (or a child) at (`x`, 3), facing +x, as `pose` has her; drawn for a while when `isSeen`. The dummy that shows how she is posed, and whether a ray meets her. */
function person(x: number, isSeen: boolean, pose: (poses: CrowdPoses) => void) {
  const poses = emptyPoses(1);
  poses.x[0] = x;
  poses.z[0] = 3;
  poses.yaw[0] = Math.PI / 2;
  poses.age[0] = 34;
  pose(poses);
  const art = new CivilianArt(12, 1);
  for (let frame = 0; frame < SETTLE_FRAMES; frame++) art.update(poses, 0, 0, isSeen ? IN_SIGHT : sightWhere(() => false), FRAME_SECONDS);
  const hit = blankHit();
  const meets = (ray: THREE.Ray): boolean => art.meets(poses, 0, ray, REACH_M, hit);
  meets(new THREE.Ray(new THREE.Vector3(x, 1, 0), new THREE.Vector3(0, 0, 1)));
  const slot = art.slotOfCivilian(0);
  const mesh: DummyMesh = slot >= 0 ? art["meshOf"](slot) : art["stand"]!.mesh;
  // The first of the stand-ins is the only person's here.
  const s = slot >= 0 ? art["indexIn"](slot) : 0;
  const partAt = (part: number, rest: THREE.Vector3): THREE.Vector3 => mesh.partPoint(s, part, rest, new THREE.Vector3());
  return { meets, hit, partAt, slot };
}

const restOf = (part: number): THREE.Vector3 => new THREE.Vector3().fromArray(PARTS[part]!.c);

const CASES: readonly { who: string; x: number; isSeen: boolean; hasDummy: boolean; stands: boolean; pose: (poses: CrowdPoses) => void }[] = [
  { who: "somebody standing 5 m off", x: 5, isSeen: true, hasDummy: true, stands: true, pose: () => {} },
  { who: "somebody standing 90 m off, drawn as a figure", x: 90, isSeen: true, hasDummy: false, stands: true, pose: () => {} },
  { who: "somebody indoors whom nobody sees from here", x: 5, isSeen: false, hasDummy: false, stands: true, pose: () => {} },
  { who: "a child of 7", x: 5, isSeen: true, hasDummy: true, stands: true, pose: (poses) => void (poses.age[0] = 7) },
  {
    who: "somebody sitting on a step", x: 5, isSeen: true, hasDummy: true, stands: false,
    pose: (poses) => {
      poses.activity[0] = ACTIVITY.sitSteps;
      poses.activityClock[0] = 5;
      poses.activityLeft[0] = ACTIVITY_OPEN_ENDED;
    },
  },
];

describe.each(CASES)("given $who, facing the one who shoots", ({ x, isSeen, hasDummy, stands, pose }) => {
  const { meets, hit, partAt, slot } = person(x, isSeen, pose);
  const ahead = new THREE.Vector3(-1, 0, 0);

  it("when a ray goes through an ankle, a hand or the head as drawn, then it meets her there", () => {
    expect(slot >= 0, "control: drawn by a dummy").toBe(hasDummy);
    for (const [name, part, rest] of [["ankle", RIGHT_SHIN, ANKLE_AT], ["hand", RIGHT_FOREARM, HAND_AT], ["head", HEAD, restOf(HEAD)]] as const) {
      const at = partAt(part, rest);
      expect(meets(through(at, ahead)), name).toBe(true);
      expect(new THREE.Vector3(hit.x, hit.y, hit.z).distanceTo(at), `the point met, from the middle of the ${name} (m)`).toBeLessThan(0.25);
    }
  });

  it.runIf(stands)("when it goes just past the hand or between the shins, then it meets nothing", () => {
    const hand = partAt(RIGHT_FOREARM, HAND_AT);
    const head = partAt(HEAD, restOf(HEAD));
    const out = Math.sign(hand.z - head.z) * PAST_HAND_M;
    expect(meets(through(hand.setZ(hand.z + out), ahead)), "past the hand").toBe(false);
    const between = partAt(RIGHT_SHIN, ANKLE_AT).add(partAt(LEFT_SHIN, ANKLE_AT.clone().setX(-ANKLE_AT.x))).multiplyScalar(0.5);
    expect(meets(through(between, ahead)), "between the shins").toBe(false);
  });

  it("when what is hit is farther than the ray may go, then it meets nothing", () => {
    const at = partAt(0, restOf(0));
    const ray = through(at, new THREE.Vector3(0, -1, 0));
    expect(meets(ray), "control: within reach").toBe(true);
    const short = new THREE.Ray(ray.origin.clone().setY(at.y + REACH_M + 1), ray.direction);
    expect(meets(short)).toBe(false);
  });
});

describe("given somebody laid flat on the ground, her head along +x", () => {
  const { meets } = person(90, true, (poses) => void (poses.lying[0] = 1));
  const down = new THREE.Vector3(0, -1, 0);

  it("when a ray comes down on her head, then it meets her, and one level at a standing one's chest goes over her", () => {
    expect(meets(through(new THREE.Vector3(90 + PARTS[HEAD]!.c[1], 0.1, 3), down)), "on her head").toBe(true);
    expect(meets(through(new THREE.Vector3(90, 1.2, 3), new THREE.Vector3(-1, 0, 0))), "over her").toBe(false);
  });
});

describe.each([
  { name: "dog", species: SPECIES.dog, lying: 0 },
  { name: "dog that lies", species: SPECIES.dog, lying: 1 },
  { name: "cat", species: SPECIES.cat, lying: 0 },
])("given a $name seen from the side", ({ species, lying }) => {
  const poses = createCrowdPoses(1);
  poses.shown[0] = 1;
  poses.look[0] = ((species << LOOK.speciesShift) | CAT_COAT.orange) >>> 0;
  poses.age[0] = 5;
  poses.x[0] = 4;
  poses.z[0] = -2;
  poses.yaw[0] = 0;
  // It walks on the spot, so that it neither sits nor lies down of itself.
  poses.speed[0] = lying === 1 ? 0 : 0.3;
  poses.lying[0] = lying;
  const art = new AnimalArt(1);
  for (let frame = 0; frame < SETTLE_FRAMES; frame++) art.update(poses, 0, 0, IN_SIGHT, FRAME_SECONDS);
  const hit = blankHit();
  const side = new THREE.Vector3(1, 0, 0);
  const points: { part: number; at: THREE.Vector3 }[] = [];
  drawnVertices(art.figuresOf(species), species, (part, _role, _vertex, at) => void points.push({ part, at: at.clone() }));

  it("when a ray goes through the middle of its trunk, its head or any leg as drawn, or halfway from there to the leg's ends, then it meets it", () => {
    for (const [name, part] of Object.entries(PART)) {
      if (part === PART.tail) continue;
      const box = new THREE.Box3().setFromPoints(points.filter((point) => point.part === part).map(({ at }) => at));
      const middle = box.getCenter(new THREE.Vector3());
      const shots = part >= PART.frontLeft ? [middle, middle.clone().lerp(box.min, 0.5), middle.clone().lerp(box.max, 0.5)] : [middle];
      for (const at of shots) expect(art.meets(poses, 0, through(at, side), REACH_M, hit), `${name} at ${at.y.toFixed(2)}, ${at.z.toFixed(2)}`).toBe(true);
    }
  });

  it("when a ray goes over its back, before its nose or under its belly between the legs, then it meets nothing", () => {
    const box = new THREE.Box3().setFromPoints(points.map(({ at }) => at));
    const middle = box.getCenter(new THREE.Vector3());
    expect(art.meets(poses, 0, through(middle.clone().setY(box.max.y + 0.05), side), REACH_M, hit), "over it").toBe(false);
    expect(art.meets(poses, 0, through(middle.clone().setZ(box.max.z + 0.1), side), REACH_M, hit), "before its nose").toBe(false);
    if (lying === 1) return;
    const legs = points.filter(({ part }) => part >= PART.frontLeft);
    const legMiddle = new THREE.Box3().setFromPoints(legs.map(({ at }) => at)).getCenter(new THREE.Vector3());
    expect(art.meets(poses, 0, through(legMiddle.setY(0.06), side), REACH_M, hit), "between the legs").toBe(false);
  });
});
