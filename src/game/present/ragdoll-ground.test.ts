import { describe, expect, it } from "vitest";
import "../kernel/rapier-node.test-util.ts";
import { loadRapier } from "../kernel/rapier.ts";
import { square } from "../world/track.test-util.ts";
import { parseTrack } from "../world/track-schema.ts";
import { Track } from "../world/track.ts";
import { GroundTiles } from "./ragdoll-ground.ts";

describe("given the dummies' ground on a course, laid in tiles round each body", () => {
  it("when a body that lay there is thrown 1e38 m off, then its tiles go, none is laid out there, and it finds ground again once it is back", async () => {
    const R = await loadRapier();
    const world = new R.World({ x: 0, y: -9.6, z: 0 });
    const tiles = new GroundTiles();
    tiles.load(R, world);
    tiles.lay(new Track(parseTrack(square({}))).ground(), []);
    const hold = { laying: -1, i0: 0, i1: 0, j0: 0, j1: 0 };
    tiles.hold(hold, 60, 60);
    const here = world.colliders.len();
    expect(here, "colliders under the body").toBeGreaterThan(0);
    tiles.hold(hold, 1e38, -1e38);
    expect(world.colliders.len(), "colliders with the body out of the world").toBe(0);
    tiles.hold(hold, 60, 60);
    expect(world.colliders.len(), "colliders once it is back").toBe(here);
    world.free();
  });
});
