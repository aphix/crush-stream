import { afterEach, beforeEach, describe, expect, it } from "vitest";
import * as THREE from "three";
import "../kernel/rapier-node.test-util.ts";
import { FRAME_HZ } from "../kernel/constants.ts";
import { PREFAB } from "../world/constants.ts";
import { setGround } from "../world/ground.ts";
import { placeProps } from "../world/placements.ts";
import { ACORN_LAMP } from "../world/street-kit.ts";
import { square } from "../world/track.test-util.ts";
import { parseTrack } from "../world/track-schema.ts";
import { Track } from "../world/track.ts";
import { driverLook } from "./driver-look.ts";
import { RagdollSystem } from "./engine-ragdoll.ts";

const FRAME = 1 / FRAME_HZ;
/** Where the lamp stands in the square course's infield, and the speed (m/s, along +x) and lift it leaves a car at. */
const SPOT = { x: 60, z: 60 } as const;
const SPEED = 13;
const LIFT = 2.3;
/** A sedan's bumper, and a car's come down on the lamp off a ramp (m over the foot). */
const BUMPER = 0.5;
const HIGH = 3.4;

/** The lamp's middle and the way its head points from it. */
type Pose = { at: THREE.Vector3; up: THREE.Vector3 };

let sys: RagdollSystem;

/** The dummies' world on the square course with one acorn lamp, a man standing 2 m from it so the ground and solids round it are in the world. */
beforeEach(async () => {
  const track = new Track(parseTrack(square({ props: [{ prefab: PREFAB.acornLamp, x: SPOT.x, z: SPOT.z, yaw: 0, scale: 1 }] })));
  sys = new RagdollSystem(new THREE.Scene(), () => {}, () => {});
  await sys.preload();
  setGround(track.ground());
  sys.setCourse(track, placeProps(track), null);
  sys.startWalker(new THREE.Vector3(SPOT.x - 2, track.ground().heightAt(SPOT.x - 2, SPOT.z), SPOT.z), 0, { cop: false, look: driverLook(0, 0) });
  sys.update(FRAME, [], true, false, null);
});

afterEach(() => {
  sys.dispose();
  setGround(null);
});

function poseOf(): Pose {
  const body = sys["props"]["bodies"][0]!;
  const at = body.translation();
  const turn = body.rotation();
  return { at: new THREE.Vector3(at.x, at.y, at.z), up: new THREE.Vector3(0, 1, 0).applyQuaternion(new THREE.Quaternion(turn.x, turn.y, turn.z, turn.w)) };
}

function run(seconds: number): void {
  for (let f = 0; f < Math.round(seconds * FRAME_HZ); f++) sys.update(FRAME, [], true, false, null);
}

/** The fixed colliders (no body of their own) standing on the lamp's spot. */
function solidsOnSpot(): number {
  let count = 0;
  sys["world"]!.forEachCollider((collider) => {
    const at = collider.translation();
    if (collider.parent() === null && Math.hypot(at.x - SPOT.x, at.z - SPOT.z) < 0.01) count++;
  });
  return count;
}

describe("given a lamp post beside a man on foot", () => {
  it("when it stands, then it is one of the course's solids with no body of its own; when it breaks, then nothing solid is left on its spot", () => {
    expect(sys["props"]["bodies"][0], "its own body").toBeNull();
    expect(solidsOnSpot(), "solids on its spot").toBe(5);
    sys.knockProp(0, -1, SPEED, LIFT, 0, BUMPER);
    expect(solidsOnSpot(), "solids on its spot once broken").toBe(0);
    run(2);
    expect(solidsOnSpot(), "and two seconds later").toBe(0);
  });

  it("when a bumper hits it low, then its foot goes ahead of its head; when it is hit near its head, then the head goes ahead", () => {
    sys.knockProp(0, -1, SPEED, LIFT, 0, BUMPER);
    run(0.2);
    expect(poseOf().up.x, "low: the head's lead along the hit").toBeLessThan(-0.2);
    sys.reset();
    run(FRAME);
    sys.knockProp(0, -1, SPEED, LIFT, 0, HIGH);
    run(0.2);
    expect(poseOf().up.x, "high: the head's lead along the hit").toBeGreaterThan(0.1);
  });

  it("when it broke from a lean, then it leaves from its foot at that lean", () => {
    sys.knockProp(0, -1, 0, 0, 0, -1, 0.3, 0);
    const { at, up } = poseOf();
    const foot = at.clone().addScaledVector(up, -ACORN_LAMP.height / 2);
    expect(Math.hypot(foot.x - SPOT.x, foot.z - SPOT.z), "its foot from its spot (m)").toBeLessThan(0.01);
    expect(Math.asin(up.x), "its lean (rad)").toBeCloseTo(0.3, 3);
  });

  it("when it is broken with no hit known, then it topples and comes to rest lying on the ground within its own length of its spot", () => {
    sys.knockProp(0, -1, 0, 0, 0);
    run(8);
    const { at, up } = poseOf();
    expect(Math.abs(up.y), "how upright it lies").toBeLessThan(0.15);
    expect(at.y, "its middle over the ground (m)").toBeLessThan(0.5);
    expect(Math.hypot(at.x - SPOT.x, at.z - SPOT.z), "its middle from its spot (m)").toBeLessThan(ACORN_LAMP.height);
    expect(sys["props"].asleep(), "at rest").toBe(true);
  });

  it("when the run starts over, then its body is gone and it is a solid again", () => {
    sys.knockProp(0, -1, SPEED, LIFT, 0, BUMPER);
    run(1);
    sys.reset();
    expect(sys["props"]["bodies"][0], "its own body").toBeNull();
    sys.startWalker(new THREE.Vector3(SPOT.x - 2, 0, SPOT.z), 0, { cop: false, look: driverLook(0, 0) });
    run(FRAME);
    expect(solidsOnSpot(), "solids on its spot").toBe(5);
  });
});
