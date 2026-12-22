import { afterEach, describe, expect, it } from "vitest";
import * as THREE from "three";
import type { Collider } from "@dimforge/rapier3d-simd";
import "../kernel/rapier-node.test-util.ts";
import { activeGround, setGround } from "../world/ground.ts";
import { placeProps } from "../world/placements.ts";
import { Track } from "../world/track.ts";
import { parseTrack } from "../world/track-schema.ts";
import { square } from "../world/track.test-util.ts";
import { TRACKS } from "../world/tracks/index.ts";
import { FRAME_HZ } from "../kernel/constants.ts";
import { driverLook } from "./driver-look.ts";
import type { RagdollSystem } from "./engine-ragdoll.ts";
import { loadedRagdolls } from "./ragdoll-throws.test-util.ts";

const FRAME = 1 / FRAME_HZ;
const BODIES = 6;
/** The middle (m, x and z) of a tile of ground on the course's flat infield, and the seam west of it. */
const MIDDLE = 56;
const SEAM = 48;
/** Rapier's `ShapeType.HeightField`. */
const HEIGHTFIELD = 7;
const STILL = new THREE.Vector3();

let system: RagdollSystem | null = null;

afterEach(() => {
  system?.dispose();
  system = null;
});

/** A system on `track` with room for `BODIES` walkers and none out yet. */
async function on(track: Track): Promise<RagdollSystem> {
  const sys = await loadedRagdolls();
  system = sys;
  setGround(track.ground());
  sys.setCourse(track, placeProps(track), null);
  sys.setCapacity(BODIES + 4);
  sys.update(FRAME, [], true, false, null);
  return sys;
}

/** The square course, a crate standing on its infield at each of `crates` (x, m). */
const infield = (...crates: number[]): Promise<RagdollSystem> => on(new Track(parseTrack(square({ props: crates.map((x) => ({ prefab: "crate" as const, x, z: MIDDLE, yaw: 0, scale: 1 })) }))));

/** Walker `n` stands `x` m along the infield, at the ground. */
function stand(sys: RagdollSystem, n: number, x: number): number {
  const at = new THREE.Vector3(x, 0, MIDDLE);
  at.y = activeGround().heightAt(at.x, at.z);
  const slot = sys.startWalker(at, 0, { cop: false, look: driverLook(n, 0) }, sys.freeSlot(4));
  expect(slot, `walker ${n} is placed`).toBeGreaterThanOrEqual(0);
  return slot;
}

/** The colliders of the terrain in the world. */
function terrain(sys: RagdollSystem): Set<number> {
  const handles = new Set<number>();
  sys["world"]!.forEachCollider((collider) => {
    if (collider.shapeType() === HEIGHTFIELD) handles.add(collider.handle);
  });
  return handles;
}

/** The most copies of the terrain any one of `parts` presses on at once over half a second. */
function mostGroundsUnder(sys: RagdollSystem, parts: readonly Collider[]): number {
  const world = sys["world"]!;
  let most = 0;
  for (let f = 0; f < FRAME_HZ / 2; f++) {
    sys.update(FRAME, [], true, false, null);
    for (const part of parts) {
      const near: Collider[] = [];
      world.contactPairsWith(part, (other) => near.push(other));
      let pressed = 0;
      for (const other of near) {
        let points = 0;
        if (other.shapeType() === HEIGHTFIELD) world.contactPair(part, other, (manifold) => (points += manifold.numSolverContacts()));
        if (points > 0) pressed++;
      }
      most = Math.max(most, pressed);
    }
  }
  return most;
}

const partsOf = (sys: RagdollSystem, slot: number): Collider[] => sys["dolls"][slot]!.bodies.map((body) => body.collider(0));

describe("given walkers standing together on a course's ground", () => {
  it("when six stand within a few metres of each other, then the world holds one patch of ground, not six", async () => {
    const sys = await infield();
    const slots = [stand(sys, 0, MIDDLE - 2)];
    const alone = terrain(sys).size;
    for (let n = 1; n < BODIES; n++) slots.push(stand(sys, n, MIDDLE - 2 + n / 2));
    expect(alone, "the control: the first has ground under him").toBeGreaterThan(0);
    expect(terrain(sys).size, "terrain in the world").toBe(alone);
    for (const slot of slots) expect(mostGroundsUnder(sys, partsOf(sys, slot)), `copies of the ground under walker ${slot}`).toBe(1);
  });

  it("when two stand 34 m apart and one between them, then the one between stands on one copy of the ground, not on each of theirs", async () => {
    const sys = await infield();
    stand(sys, 0, MIDDLE - 17);
    stand(sys, 1, MIDDLE + 17);
    expect(mostGroundsUnder(sys, partsOf(sys, stand(sys, 2, MIDDLE))), "copies of the ground under him").toBe(1);
  });

  it("when a crate is knocked over beside one, then he and the crate each lie on one copy of the ground", async () => {
    const sys = await infield(MIDDLE + 3);
    const slot = stand(sys, 0, MIDDLE);
    sys.knockProp(0, -1, 1, 1, 0);
    for (let f = 0; f < FRAME_HZ; f++) sys.update(FRAME, [], true, false, null);
    const crate = sys["props"]["bodies"][0]!;
    crate.wakeUp();
    expect(mostGroundsUnder(sys, partsOf(sys, slot)), "under the walker").toBe(1);
    expect(mostGroundsUnder(sys, sys["props"]["own"][0]!), "under the crate").toBe(1);
  });

  it("when the walker who built the patch leaves, then the patch stays for the others, and goes with the last", async () => {
    const sys = await infield();
    const first = stand(sys, 0, MIDDLE);
    const bare = sys.stats.colliders;
    const laid = terrain(sys);
    const second = stand(sys, 1, MIDDLE + 1);
    sys.stopWalker(first);
    expect([...laid].every((handle) => terrain(sys).has(handle)), "the second still stands on it").toBe(true);
    sys.stopWalker(second);
    expect(terrain(sys).size, "nobody does").toBe(0);
    expect(sys.stats.colliders, "its colliders are out of the world").toBeLessThan(bare);
  });

  it("when one walks far past where the patch reaches, then he is given ground there and the others keep theirs", async () => {
    const sys = await infield();
    const stays = stand(sys, 0, MIDDLE);
    const laid = terrain(sys);
    const goes = stand(sys, 1, MIDDLE + 1);
    sys["dolls"][goes]!.cur[0] = MIDDLE + 72;
    sys.update(FRAME, [], true, false, null);
    const now = terrain(sys);
    expect(now.size, "ground built for him").toBeGreaterThan(laid.size);
    for (const handle of laid) expect(now.has(handle), "the other's is where it was").toBe(true);
    expect(mostGroundsUnder(sys, partsOf(sys, stays)), "under the one who stayed").toBe(1);
  });
});

describe("given a building that stands over a seam of the ground's tiles", () => {
  it("when a walker stands on either side of it, then the world holds it once", async () => {
    const wall = { x: SEAM, z: MIDDLE };
    const sys = await on(new Track(parseTrack(square({ props: [{ prefab: "barrier-block", ...wall, yaw: 0, scale: 1 }] }))));
    const bare = sys.stats.colliders;
    stand(sys, 0, SEAM - 4);
    stand(sys, 1, SEAM + 4);
    expect(sys.stats.colliders, "the control: ground is laid").toBeGreaterThan(bare);
    let copies = 0;
    sys["world"]!.forEachCollider((collider) => {
      const at = collider.translation();
      if (collider.shapeType() !== HEIGHTFIELD && Math.hypot(at.x - wall.x, at.z - wall.z) < 0.01) copies++;
    });
    expect(copies, "colliders of the block").toBe(1);
  });
});

describe("given bodies that cross the seams between the ground's tiles", () => {
  it("when a crate slides flat over one at 11 m/s, then it goes on flat: no edge there catches it", async () => {
    const sys = await infield(SEAM - 3);
    sys.knockProp(0, -1, 11, 0, 0);
    const crate = sys["props"]["bodies"][0]!;
    let tipped = 0;
    for (let f = 0; f < 2 * FRAME_HZ; f++) {
      sys.update(FRAME, [], true, false, null);
      const turn = crate.rotation();
      tipped = Math.max(tipped, Math.acos(Math.min(1, 1 - 2 * (turn.x ** 2 + turn.z ** 2))) * (180 / Math.PI));
    }
    expect(crate.translation().x, "the control: it slid over the seam (m)").toBeGreaterThan(SEAM + 1);
    expect(tipped, "the most it tipped (degrees)").toBeLessThan(10);
  });

  it("when a man is thrown 25 m/s across the infield, then the ground goes with him: no part of him is ever under it", async () => {
    const sys = await infield();
    const from = 26;
    sys["spawn"]({ car: -1, p: new THREE.Vector3(from, 1.3, MIDDLE), q: new THREE.Quaternion(), v: new THREE.Vector3(25, 3, 0), w: new THREE.Vector3(), age: 0, cop: false, rides: false, purse: false }, 0);
    let deepest = 0;
    const { bodies } = sys["dolls"][0]!;
    for (let f = 0; f < 4 * FRAME_HZ; f++) {
      sys.update(FRAME, [], true, false, null);
      for (const body of bodies) {
        const at = body.translation();
        deepest = Math.max(deepest, activeGround().heightAt(at.x, at.z) - at.y);
      }
    }
    expect(bodies[0]!.translation().x - from, "the control: he went over two seams (m)").toBeGreaterThan(24);
    expect(deepest, "the deepest a part's middle was under the ground (m)").toBeLessThan(0.05);
  });
});

describe("given a bridge with a man lying on its deck and another on the road under it", () => {
  it("when both have come to rest, then the terrain under the bridge bears the lower one alone, once, and the deck the upper", async () => {
    const track = new Track(parseTrack(TRACKS.find((json) => parseTrack(json).id === "stunt")!));
    const sys = await on(track);
    const road = activeGround().heightAt(4, 4, 1);
    const deck = activeGround().heightAt(4, 4, 12);
    expect(deck - road, "the control: a real bridge").toBeGreaterThan(8);
    const slots = [road, deck].map((y, slot) => sys.place(new THREE.Vector3(4, y + 1.5, 4), new THREE.Quaternion(), STILL, STILL, Infinity, slot));
    for (let f = 0; f < 2 * FRAME_HZ; f++) sys.update(FRAME, [], true, false, null);
    const [under, over] = slots.map((slot) => sys["dolls"][slot]!.bodies[0]!.translation().y);
    expect(under! - road, "the lower one lies on the road (m over it)").toBeLessThan(1);
    expect(over! - deck, "the upper one lies on the deck (m over it)").toBeGreaterThan(0);
    for (const slot of slots) for (const body of sys["dolls"][slot]!.bodies) body.wakeUp();
    expect(slots.map((slot) => mostGroundsUnder(sys, partsOf(sys, slot))), "copies of the terrain under each").toEqual([1, 0]);
  });
});
