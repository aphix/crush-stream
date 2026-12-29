import * as THREE from "three";
import { describe, expect, it } from "vitest";
import { FLAT_GROUND } from "../world/ground.ts";
import { FRAME_HZ } from "../kernel/constants.ts";
import { flatSystem } from "./ragdoll-throws.test-util.ts";
import { occluder, sightLine, solid, type Sight } from "./spectate-cam.ts";

const FRAME = 1 / FRAME_HZ;
const SECONDS = 6;
/** A house front 1.5 m beside where he lies, 20 m long, 12 m deep and 10 m high. */
const HOUSE: Sight = { ground: FLAT_GROUND, path: null, wallTop: 0, rim: Infinity, occ: [occluder(7.5, 0, 0, 6, 10, false, 0, 10)] };

/** Of the frames the camera rides with a driver thrown along the house's front: how many have the eye in the house, and how many have it between the eye and him. */
async function rideBeside(solids: (() => Sight) | null): Promise<{ frames: number; within: number; hidden: number }> {
  const sys = await flatSystem();
  const camera = new THREE.PerspectiveCamera(50, 16 / 9, 0.1, 900);
  const seen = { frames: 0, within: 0, hidden: 0 };
  for (const way of [1, -1]) {
    sys.reset();
    sys["spawn"]({ car: 0, p: new THREE.Vector3(0, 1.4, -8 * way), q: new THREE.Quaternion(), v: new THREE.Vector3(0, 2, 9 * way), w: new THREE.Vector3(), age: 0, cop: false, rides: true });
    sys.follow();
    for (let frame = 0; frame < SECONDS * FRAME_HZ; frame++) {
      sys.update(FRAME, [], true, false, null);
      if (sys.frameCamera(camera, FRAME, false, -1, false, 50, () => HOUSE, 0, solids) !== "shot") continue;
      const { x, y, z } = camera.position;
      const look = sys.rideLook!;
      seen.frames++;
      if (solid(HOUSE, x, y, z, 0)) seen.within++;
      if (sightLine(HOUSE, x, y, z, look.x, look.y, look.z) < 0) seen.hidden++;
    }
  }
  sys.dispose();
  return seen;
}

describe("given a driver thrown along a house's front, 1.5 m off it", () => {
  it("when the ride's eye minds no walls, then it is in the house on some frames (the fault)", async () => {
    const { frames, within } = await rideBeside(null);
    expect(frames, "frames ridden").toBeGreaterThan(100);
    expect(within, "frames in the house").toBeGreaterThan(10);
  });

  it("when it minds the course's, then it is never in the house, nor the house before him", async () => {
    const { frames, within, hidden } = await rideBeside(() => HOUSE);
    expect(frames, "frames ridden").toBeGreaterThan(100);
    expect(within, "frames in the house").toBe(0);
    expect(hidden, "frames the house hides him").toBe(0);
  });
});
