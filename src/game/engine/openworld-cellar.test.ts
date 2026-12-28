import * as THREE from "three";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { groundUnder } from "../ai/civilians/crowd-knocks.ts";
import { emptyPoses } from "../present/civilian-art.test-util.ts";
import { activeGround, setGround } from "../world/ground.ts";
import { openWorldCourse } from "../world/openworld/openworld-course.ts";
import { layOutLots } from "../world/openworld/openworld-lots.ts";
import { STAIR_ENDS } from "../world/openworld/walk-graph.ts";
import { Track } from "../world/track.ts";
import { TORSO_ABOVE_FEET } from "./body-follow.ts";
import { feetUnder } from "./engine-onfoot-hands.ts";

const lots = layOutLots();
const club = lots.places.find((place) => place.interior === "club")!;
const floor = club.stair![STAIR_ENDS.roomY]!;
/** The middle of the dance floor, and of the garage over it. */
const { x, z } = club;

describe("given the club in the cellar under the garage", () => {
  beforeAll(() => setGround(new Track(openWorldCourse(lots)).ground()));
  afterAll(() => setGround(null));

  // mutation: sed -i 's/return Math.max(activeGround().heightAt(x, z, feet), feet);/return Math.max(activeGround().heightAt(x, z), feet);/' src/game/ai/civilians/crowd-knocks.ts
  it("when somebody is felled down there, then she is thrown from the club's floor; somebody in the garage from the garage's", () => {
    const poses = emptyPoses(1);
    poses.feetY[0] = floor;
    expect(floor, "control: the club's floor (m)").toBeLessThan(-3);
    expect(groundUnder(poses, 0, x, z), "in the club").toBeCloseTo(floor, 2);
    poses.feetY[0] = 0;
    expect(groundUnder(poses, 0, x, z), "in the garage").toBeCloseTo(0, 2);
  });

  // mutation: sed -i 's/return Math.abs(own - ground) < OFF_THE_GROUND ? ground : own;/return own - ground < OFF_THE_GROUND ? ground : own;/' src/game/engine/engine-onfoot-hands.ts
  it("when the player stands down there, then his hands reach things on that floor; in the garage, on that one", () => {
    expect(feetUnder(new THREE.Vector3(x, floor + TORSO_ABOVE_FEET, z)), "in the club").toBeCloseTo(floor, 2);
    expect(feetUnder(new THREE.Vector3(x, TORSO_ABOVE_FEET, z)), "in the garage").toBeCloseTo(0, 2);
  });

  it("when an eye in the club looks down, then the ground it meets is under it, not the garage's floor over it", () => {
    expect(activeGround().heightAt(x, z, floor + 1.6), "under an eye in the club").toBeLessThanOrEqual(floor);
    expect(activeGround().heightAt(x, z, 1.6), "under an eye in the garage").toBeCloseTo(0, 2);
  });
});
