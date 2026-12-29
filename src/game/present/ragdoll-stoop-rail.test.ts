import { afterEach, beforeEach, describe, expect, it } from "vitest";
import * as THREE from "three";
import "../kernel/rapier-node.test-util.ts";
import { FRAME_HZ } from "../kernel/constants.ts";
import { setGround } from "../world/ground.ts";
import { DOOR, facadeSolidsOf, type Frontage, STOOP, STOOP_RAIL } from "../world/openworld/openworld-facade-solids.ts";
import { placeProps, propColliders, solidsOf } from "../world/placements.ts";
import { armSolids } from "../world/surfaces.ts";
import { square } from "../world/track.test-util.ts";
import { parseTrack } from "../world/track-schema.ts";
import { Track } from "../world/track.ts";
import { driverLook } from "./driver-look.ts";
import { RagdollSystem } from "./engine-ragdoll.ts";
import { WALKER_SLOT } from "./ragdoll-pool.ts";
import { WALK_SPEED } from "./walker-locomotion.ts";

const FRAME = 1 / FRAME_HZ;
/** A rowhome in the square course's infield, its front to +x: out from it is +x, across it +z. */
const house: Frontage = { x: 60, z: 60, yaw: 0, depth: 10, style: "federal", storeys: 3, variant: 0 };
const middle = house.z + DOOR.across;
/** The railing's inner face, across from the stoop's middle (m). */
const RAIL = STOOP.width / 2 - STOOP_RAIL.inset - STOOP_RAIL.postHalf;

let sys: RagdollSystem;

beforeEach(async () => {
  const track = new Track(parseTrack(square({ props: facadeSolidsOf(house) })));
  const placed = placeProps(track);
  sys = new RagdollSystem(new THREE.Scene(), () => {}, () => {});
  await sys.preload();
  setGround(track.ground());
  armSolids(solidsOf([], propColliders(placed)));
  sys.setCourse(track, placed, null);
});

afterEach(() => {
  sys.dispose();
  setGround(null);
  armSolids(null);
});

/** He goes along `yaw` for `seconds` from the frame he is stood up at (`x`, `y`, `z`): where his chest's middle ends. */
function walks(x: number, y: number, z: number, yaw: number, seconds: number): THREE.Vector3 {
  sys.startWalker(new THREE.Vector3(x, y, z), yaw, { cop: false, look: driverLook(1, 0) });
  for (let f = 0; f < seconds * FRAME_HZ; f++) {
    sys.walker.heading = yaw;
    sys.walker.command = WALK_SPEED;
    sys.walker.ask();
    sys.update(FRAME, [], true, false, null);
  }
  const { x: atX, y: atY, z: atZ } = sys["dolls"][WALKER_SLOT]!.bodies[0]!.translation();
  return new THREE.Vector3(atX, atY, atZ);
}

describe("given a rowhome's front stoop with its iron railings", () => {
  // mutation: sed -i '/^  for (const flight of flightsOf(solid.filter((c) => placed\[c.index\]!.style === RAILED_FLIGHT), placed)) railSolids(flight, out);/d' src/game/present/ragdoll-solids.ts
  it("when he walks at one from the middle of the landing, then he stops before it, on the landing", () => {
    for (const side of [1, -1]) {
      const at = walks(house.x + STOOP.landing / 2, STOOP.sill, middle, side > 0 ? 0 : Math.PI, 2);
      const across = (at.z - middle) * side;
      expect(across, `side ${side}: control, he went toward it (m)`).toBeGreaterThan(0.2);
      expect(across, `side ${side}: his chest's middle, across (m)`).toBeLessThan(RAIL - 0.1);
      expect(at.y, `side ${side}: his chest's height (m)`).toBeGreaterThan(STOOP.sill + 0.9);
      sys.stopWalker();
    }
  });

  // mutation: sed -i 's/^    const across = side \* (flight.halfWidth - inset);/    const across = 0;/' src/game/present/ragdoll-solids.ts
  it("when he walks up it from the street, then nothing stops him between the railings", () => {
    const at = walks(house.x + STOOP.run + 1, 0, middle, -Math.PI / 2, 3.2);
    expect(at.y, "his chest's height at the top (m)").toBeGreaterThan(STOOP.sill + 0.9);
  });
});
