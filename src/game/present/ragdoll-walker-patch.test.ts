import { afterEach, describe, expect, it } from "vitest";
import * as THREE from "three";
import "../kernel/rapier-node.test-util.ts";
import { activeGround, setGround } from "../world/ground.ts";
import { placeProps } from "../world/placements.ts";
import { Track } from "../world/track.ts";
import { parseTrack } from "../world/track-schema.ts";
import { square } from "../world/track.test-util.ts";
import { FRAME_HZ } from "../kernel/constants.ts";
import { driverLook } from "./driver-look.ts";
import type { RagdollSystem } from "./engine-ragdoll.ts";
import { loadedRagdolls } from "./ragdoll-throws.test-util.ts";
import { WALKER_FOLLOW } from "./ragdoll-ground.ts";

const FRAME = 1 / FRAME_HZ;
const BODIES = 6;

let system: RagdollSystem | null = null;

afterEach(() => {
  system?.dispose();
  system = null;
});

/** A system on the square course with room for `BODIES` walkers and none out yet. */
async function onCourse(): Promise<RagdollSystem> {
  const sys = await loadedRagdolls();
  system = sys;
  const track = new Track(parseTrack(square()));
  setGround(track.ground());
  sys.setCourse(track, placeProps(track), null);
  sys.setCapacity(BODIES + 4);
  sys.update(FRAME, [], true, false, null);
  return sys;
}

/** Walker `n` stands `x` m along the course, at the ground. */
function stand(sys: RagdollSystem, n: number, x: number): number {
  const at = new THREE.Vector3(x, 0, 0);
  at.y = activeGround().heightAt(at.x, at.z);
  const slot = sys.startWalker(at, 0, { cop: false, look: driverLook(n, 0) }, sys.freeSlot(4));
  expect(slot, `walker ${n} is placed`).toBeGreaterThanOrEqual(0);
  return slot;
}

describe("given walkers standing together on a course's ground", () => {
  it("when six stand within a few metres of each other, then the world holds one patch of ground, not six", async () => {
    const sys = await onCourse();
    const slots: number[] = [];
    for (let n = 0; n < BODIES; n++) slots.push(stand(sys, n, n));
    expect(sys["patches"].length, "patches in the world").toBe(1);
    for (const slot of slots) expect(sys["dolls"][slot]!.patch, `walker in slot ${slot} stands on it`).toBe(sys["patches"][0]);
  });

  it("when the walker who built the patch leaves, then the patch stays for the others, and goes with the last", async () => {
    const sys = await onCourse();
    const first = stand(sys, 0, 0);
    const bare = sys.stats.colliders;
    const second = stand(sys, 1, 1);
    sys.stopWalker(first);
    expect(sys["patches"].length, "the second still stands on it").toBe(1);
    sys.stopWalker(second);
    expect(sys["patches"].length, "nobody does").toBe(0);
    expect(sys.stats.colliders, "its colliders are out of the world").toBeLessThan(bare);
  });

  it("when one walks far past where the patch reaches, then he is given ground there and the others keep theirs", async () => {
    const sys = await onCourse();
    const stays = stand(sys, 0, 0);
    const goes = stand(sys, 1, 1);
    const shared = sys.stats.colliders;
    sys["dolls"][goes]!.cur[0] = 3 * WALKER_FOLLOW;
    sys.update(FRAME, [], true, false, null);
    expect(sys["patches"].length, "patches in the world").toBe(2);
    expect(sys["dolls"][goes]!.patch, "his own patch now").not.toBe(sys["dolls"][stays]!.patch);
    expect(sys.stats.colliders, "ground built for him").toBeGreaterThan(shared);
    expect(sys["groundAt"][goes * 2], "his patch is centred where he is").toBeCloseTo(3 * WALKER_FOLLOW, 6);
    expect(sys["groundAt"][stays * 2], "the other's is where it was").toBe(0);
  });
});
