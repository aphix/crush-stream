import { afterEach, describe, expect, it } from "vitest";
import * as THREE from "three";
import "../kernel/rapier-node.test-util.ts";
import { driverLook } from "./driver-look.ts";
import type { RagdollSystem } from "./engine-ragdoll.ts";
import { WALKER_SLOT } from "./ragdoll-pool.ts";
import { flatSystem, loadedRagdolls } from "./ragdoll-throws.test-util.ts";
import { activeGround, setGround } from "../world/ground.ts";
import { Track } from "../world/track.ts";
import { parseTrack } from "../world/track-schema.ts";
import { square } from "../world/track.test-util.ts";
import { FRAME_HZ } from "../kernel/constants.ts";

const FRAME = 1 / FRAME_HZ;
const WALKER = WALKER_SLOT;

let system: RagdollSystem | null = null;

afterEach(() => {
  system?.dispose();
  system = null;
});

/** A system with the player's walker standing at the origin, the run's world named `mode` before he starts. */
async function standing(mode: "inline" | "remote" | null): Promise<RagdollSystem> {
  const sys = await flatSystem();
  system = sys;
  sys["mode"] = mode;
  expect(sys.startWalker(new THREE.Vector3(0, 0, 0), 0, { cop: false, look: driverLook(0, 0) }), "the walker is placed").toBeGreaterThanOrEqual(0);
  return sys;
}

describe("given the player's walker starting where the run's dummies were in the worker's world (a track's)", () => {
  it("when he starts, then the run is in this thread's world, where he is stepped, and not the worker's", async () => {
    const sys = await standing("remote");
    expect(sys["mode"]).toBe("inline");
    expect(sys.walker.active).toBe(true);
  });
});

describe("given the player's walker standing where the ground beneath him was built", () => {
  // His ground is laid from 48 to 80 m: 10 m on he has 7 m of it left ahead, less than is laid round a body afresh (8) and more than he must have (6).
  const START = 63;
  const cases: readonly { it: string; movedM: number; expectedSame: boolean }[] = [
    { it: "when he has walked 10 m from it, then the ground stays where it was built", movedM: 10, expectedSame: true },
    { it: "when he has walked 30 m from it, then the ground is built again round him there", movedM: 30, expectedSame: false },
  ];
  for (const testCase of cases) {
    it(testCase.it, async () => {
      const sys = await loadedRagdolls();
      system = sys;
      const track = new Track(parseTrack(square()));
      setGround(track.ground());
      sys.setCourse(track, [], null);
      sys.startWalker(new THREE.Vector3(START, activeGround().heightAt(START, START), START), 0, { cop: false, look: driverLook(0, 0) });
      const world = sys["world"]!;
      const built = new Set<number>();
      world.forEachCollider((collider) => built.add(collider.handle));
      const x = START + testCase.movedM;
      sys["dolls"][WALKER]!.cur[0] = x;
      sys.update(FRAME, [], true, false, null);
      let added = 0;
      world.forEachCollider((collider) => {
        if (!built.has(collider.handle)) added++;
      });
      expect(added === 0, `${added} colliders were built`).toBe(testCase.expectedSame);
      // Off the ground's 2 m grid: a ray down through one of its points may miss every triangle that meets there.
      for (const [dx, dz] of [[-5.7, -5.3], [-5.7, 5.3], [5.7, -5.3], [5.7, 5.3]] as const) {
        const down = new (sys["R"]!.Ray)({ x: x + dx, y: 3, z: START + dz }, { x: 0, y: -1, z: 0 });
        expect(world.castRay(down, 6, true), `ground at ${dx}, ${dz} m from him`).not.toBeNull();
      }
    });
  }
});
