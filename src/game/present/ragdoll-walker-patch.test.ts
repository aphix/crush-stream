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

/** The middles (x and z, m) of the terrain's colliders in the world, each once: every piece of ground is there twice, for the dummies and for the props. */
function places(sys: RagdollSystem): Set<string> {
  const middles = new Set<string>();
  for (const handle of terrain(sys)) {
    const { x, z } = sys["world"]!.getCollider(handle).translation();
    middles.add(`${x},${z}`);
  }
  return middles;
}

/** The walker of `slot` is knocked over: lying he presses on the ground, standing his feet are held up by their locks. */
function fell(sys: RagdollSystem, slot: number): number {
  const { x, y, z } = sys["dolls"][slot]!.bodies[0]!.translation();
  sys.strikeWalker(slot, new THREE.Vector3(x, y, z), new THREE.Vector3(0, 0, 1), 3);
  return slot;
}

/** The most copies of the terrain any one of `parts` presses on at once over a second and a half. */
function mostGroundsUnder(sys: RagdollSystem, parts: readonly Collider[]): number {
  const world = sys["world"]!;
  let most = 0;
  for (let f = 0; f < 1.5 * FRAME_HZ; f++) {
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
    for (let n = 1; n < BODIES; n++) slots.push(stand(sys, n, MIDDLE - 2 + n / 2));
    expect(terrain(sys).size, "terrain in the world, a piece for the dummies and one for the props at each place").toBe(2 * places(sys).size);
    for (const slot of slots) expect(mostGroundsUnder(sys, partsOf(sys, fell(sys, slot))), `copies of the ground under walker ${slot}`).toBe(1);
  });

  it("when two stand 34 m apart and one between them, then the one between stands on one copy of the ground, not on each of theirs", async () => {
    const sys = await infield();
    stand(sys, 0, MIDDLE - 17);
    stand(sys, 1, MIDDLE + 17);
    expect(mostGroundsUnder(sys, partsOf(sys, fell(sys, stand(sys, 2, MIDDLE)))), "copies of the ground under him").toBe(1);
  });

  it("when a crate is knocked over beside one, then he and the crate each lie on one copy of the ground", async () => {
    const sys = await infield(MIDDLE + 3);
    const slot = stand(sys, 0, MIDDLE);
    sys.knockProp(0, -1, 1, 1, 0);
    for (let f = 0; f < FRAME_HZ; f++) sys.update(FRAME, [], true, false, null);
    const crate = sys["props"]["bodies"][0]!;
    crate.wakeUp();
    expect(mostGroundsUnder(sys, partsOf(sys, fell(sys, slot))), "under the walker").toBe(1);
    expect(mostGroundsUnder(sys, sys["props"]["own"][0]!), "under the crate").toBe(1);
  });

  it("when the walker who built the patch leaves, then the patch stays for the others, and goes with the last", async () => {
    const sys = await infield();
    // Both have been out and gone once: their bodies stay in the pool, and are not counted as ground.
    for (const slot of [stand(sys, 0, MIDDLE), stand(sys, 1, MIDDLE + 1)]) sys.stopWalker(slot);
    const bare = sys.stats.colliders;
    const first = stand(sys, 0, MIDDLE);
    const laid = terrain(sys);
    expect(sys.stats.colliders, "the control: ground is laid").toBeGreaterThan(bare);
    const second = stand(sys, 1, MIDDLE + 1);
    sys.stopWalker(first);
    expect([...laid].every((handle) => terrain(sys).has(handle)), "the second still stands on it").toBe(true);
    sys.stopWalker(second);
    expect(terrain(sys).size, "nobody does").toBe(0);
    expect(sys.stats.colliders, "its colliders are out of the world").toBe(bare);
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
    expect(mostGroundsUnder(sys, partsOf(sys, fell(sys, stays))), "under the one who stayed").toBe(1);
  });
});

describe("given a building that stands over a seam of the ground's tiles", () => {
  it("when a walker stands on either side of it, then the world holds it once", async () => {
    const wall = { x: SEAM, z: MIDDLE };
    const sys = await on(new Track(parseTrack(square({ props: [{ prefab: "barrier-block", ...wall, yaw: 0, scale: 1 }] }))));
    const pieces = (): number => {
      let count = 0;
      sys["world"]!.forEachCollider((collider) => {
        const at = collider.translation();
        if (collider.shapeType() !== HEIGHTFIELD && Math.hypot(at.x - wall.x, at.z - wall.z) < 0.01) count++;
      });
      return count;
    };
    // Half a tile west of the seam and more: his ground ends at it.
    stand(sys, 0, SEAM - 8.5);
    const once = pieces();
    expect(once, "the control: the block is there").toBeGreaterThan(0);
    stand(sys, 1, SEAM + 8.5);
    expect(pieces(), "colliders of the block").toBe(once);
  });
});

describe("given bodies that cross the seams between the ground's tiles", () => {
  it("when crates turned five ways slide flat over one at 11 m/s, then each goes on flat: no edge there catches it", async () => {
    const props = [0, 0.2, 0.4, 0.6, 0.78].map((yaw, k) => ({ prefab: "crate" as const, x: SEAM - 3 - 0.13 * k, z: MIDDLE - 6 + 3 * k, yaw, scale: 1 }));
    const sys = await on(new Track(parseTrack(square({ props }))));
    for (let k = 0; k < props.length; k++) sys.knockProp(k, -1, 11, 0, 0);
    const tipped = props.map(() => 0);
    const crates = props.map((_, k) => sys["props"]["bodies"][k]!);
    for (let f = 0; f < 2 * FRAME_HZ; f++) {
      sys.update(FRAME, [], true, false, null);
      for (const [k, crate] of crates.entries()) {
        const turn = crate.rotation();
        tipped[k] = Math.max(tipped[k]!, Math.acos(Math.min(1, 1 - 2 * (turn.x ** 2 + turn.z ** 2))) * (180 / Math.PI));
      }
    }
    for (const [k, crate] of crates.entries()) {
      expect(crate.translation().x, `the control: crate ${k} slid over the seam (m)`).toBeGreaterThan(SEAM + 1);
      expect(tipped[k], `the most crate ${k} tipped (degrees)`).toBeLessThan(10);
    }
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

  it("when a woman is thrown 28 m/s across the infield, then her purse and what falls out of it lie on the ground far behind her: none is ever under it", async () => {
    const sys = await infield();
    sys["spawn"]({ car: -1, p: new THREE.Vector3(20, 1.3, MIDDLE), q: new THREE.Quaternion(), v: new THREE.Vector3(28, 4, 0), w: new THREE.Vector3(), age: 0, cop: false, rides: false, purse: true }, 0);
    const purses = sys["purses"]!;
    const things = purses["bodies"][0]!;
    let deepest = 0;
    let farthest = 0;
    for (let f = 0; f < 6 * FRAME_HZ; f++) {
      sys.update(FRAME, [], true, false, null);
      const her = sys["dolls"][0]!.bodies[0]!.translation();
      for (const [b, thing] of things.entries()) {
        if ((purses["on"][0]! & (1 << b)) === 0) continue;
        const at = thing.translation();
        deepest = Math.max(deepest, activeGround().heightAt(at.x, at.z) - at.y);
        farthest = Math.max(farthest, Math.hypot(at.x - her.x, at.z - her.z));
      }
    }
    expect(farthest, "the control: past the ground laid round her (m)").toBeGreaterThan(8);
    expect(deepest, "the deepest a thing's middle was under the ground (m)").toBeLessThan(0.05);
  });
});

describe("given a wall 28 m behind the player on foot, his camera zoomed out past it", () => {
  it("when the camera's ball is swept back from him, then the wall stops it, and the ground out to the wall goes when he does", async () => {
    const wall = { x: MIDDLE, z: 60 };
    const sys = await on(new Track(parseTrack(square({ props: [{ prefab: "barrier-block", ...wall, yaw: 0, scale: 1 }] }))));
    const eye = { x: MIDDLE, y: 0.4, z: 32.5 };
    sys.startWalker(new THREE.Vector3(eye.x, activeGround().heightAt(eye.x, 32), 32), 0, { cop: false, look: driverLook(0, 0) });
    const sweep = (): number => sys.sightClear(eye.x, eye.y, eye.z, 0, 0, 1, 32, 0.2);
    // The first sweep is seen by the next frame's steps (the camera sweeps every frame): the second is the one measured.
    expect(sweep(), "the control: the wall is past the ground laid round him").toBe(32);
    sys.update(FRAME, [], true, false, null);
    expect(sweep(), "the way clear to the wall (m)").toBeCloseTo(wall.z - 1 - 0.2 - eye.z, 1);
    sys.stopWalker();
    expect(terrain(sys).size, "terrain left in the world").toBe(0);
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
