import { describe, expect, it } from "vitest";
import * as THREE from "three";
import { PREFAB } from "../world/constants.ts";
import { placeProps, type Placed } from "../world/placements.ts";
import { Track } from "../world/track.ts";
import { parseTrack } from "../world/track-schema.ts";
import { TRACKS } from "../world/tracks/index.ts";
import { standCrowds } from "./stand-crowd.ts";

/** The grandstand prefab's lowest tread and the underside of its roof (m). */
const FIRST_TREAD = 0.6;
const ROOF = 5.75;
const material = new THREE.MeshBasicMaterial();

const propsOf = (id: string): Placed[] => placeProps(new Track(TRACKS.find((json) => parseTrack(json).id === id)!));

describe("given a course's grandstands", () => {
  // mutation: sed -i 's/^    if (p.prefab !== PREFAB.grandstand) continue;/    if (p.prefab === PREFAB.grandstand) continue;/' src/game/present/stand-crowd.ts
  it("when their crowds are made, then every stand has one standing where it does, and a course without stands has none", () => {
    const placed = propsOf("figure-8");
    const stands = placed.filter((p) => p.prefab === PREFAB.grandstand);
    expect(stands.length, "grandstands").toBeGreaterThan(0);
    const at = new THREE.Matrix4();
    const found = standCrowds(placed, material).flatMap((crowd) =>
      Array.from({ length: crowd.count }, (_, slot) => {
        crowd.getMatrixAt(slot, at);
        return new THREE.Vector3().setFromMatrixPosition(at);
      }),
    );
    expect(found.length, "crowds").toBe(stands.length);
    for (const stand of stands) expect(Math.min(...found.map((spot) => spot.distanceTo(new THREE.Vector3(stand.x, stand.y, stand.z)))), "from a stand to its crowd (m)").toBeLessThan(1e-3);
    expect(standCrowds(placed.filter((p) => p.prefab !== PREFAB.grandstand), material)).toHaveLength(0);
  });

  // mutation: sed -i 's/back: -1.2, up: 0.8 }/back: -1.2, up: 1.4 }/' src/game/present/stand-crowd.ts
  it("when its figures are measured, then none is under the first tread and none reaches through the roof", () => {
    const [crowd] = standCrowds(propsOf("figure-8"), material);
    crowd!.geometry.computeBoundingBox();
    const { min, max } = crowd!.geometry.boundingBox!;
    expect(min.y, "lowest point of a figure (m)").toBeGreaterThanOrEqual(FIRST_TREAD);
    expect(max.y, "highest raised hand (m)").toBeLessThan(ROOF);
  });
});
