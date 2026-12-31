import { describe, expect, it } from "vitest";
import * as THREE from "three";
import { stubBrowser } from "../engine/engine-headless.test-util.ts";
import { PREFAB } from "../world/constants.ts";
import { OPENWORLD_ID } from "../world/openworld/openworld-constants.ts";
import { placeCourse } from "../world/placements.ts";
import { parseTrack } from "../world/track-schema.ts";
import { Track } from "../world/track.ts";
import { STREET_LAMP_GRID } from "../vehicle/street-lamps.ts";
import { OFF_MENU } from "../world/tracks/index.ts";
import { lampPool, WorldStage } from "./engine-world.ts";
import { TrackArt } from "./track-art.ts";

/** The open world's art, built for a phone or not. */
function cityArt(phone: boolean): TrackArt {
  stubBrowser();
  const track = new Track(OFF_MENU.find((json) => parseTrack(json).id === OPENWORLD_ID)!);
  const course = placeCourse(track);
  return new TrackArt(track, course.placed, new WorldStage(new THREE.Scene()), course.drawn, false, phone);
}

/** Whether the open world's art, built for a phone or not, casts a sun shadow from each prop kind in `kinds`, and from the trees. */
function casts(phone: boolean, kinds: readonly string[]): { furniture: string[]; trees: boolean } {
  const art = cityArt(phone);
  const furniture = new Set<string>();
  let trees = false;
  art.group.traverse((o) => {
    if (!(o instanceof THREE.InstancedMesh) || !o.castShadow) return;
    if (o.name === `prop:${PREFAB.tree}`) trees = true;
    for (const kind of kinds) if (o.name === `prop:${kind}`) furniture.add(kind);
  });
  art.dispose();
  return { furniture: [...furniture].sort(), trees };
}

const FURNITURE = [PREFAB.hydrant, PREFAB.bollard, PREFAB.litterBin, PREFAB.bench, PREFAB.bikeRack, PREFAB.newsBox, PREFAB.parkingMeter, PREFAB.cellarDoor];
/** Large enough for its shade to show: it still casts on a phone. */
const SHADE = [PREFAB.cafeSet, PREFAB.dumpster];

describe("given the open world's course drawn for a phone and for a desktop", () => {
  it("when the art is built, then the desktop's street furniture casts shadows and the phone's casts none, while the trees cast on both", () => {
    const desktop = casts(false, FURNITURE);
    const phone = casts(true, FURNITURE);
    expect(casts(true, SHADE).furniture.join(","), "the cafe set and the dumpster still cast on a phone").toBe("cafe-set,dumpster");
    expect(desktop.furniture.length, "control: the desktop's furniture casts").toBeGreaterThan(5);
    expect(phone.furniture, "the phone's furniture").toEqual([]);
    expect(desktop.trees && phone.trees, "trees cast on both").toBe(true);
  });

  // mutation: sed -i 's/^        if (shared === lampPool \&\& !this.phone .*$//' src/game/present/track-art.ts
  it("when the art is built, then a phone's lamps have their painted pools, and a desktop's have none and light the city by the grid instead", () => {
    const seen = [true, false].map((phone) => {
      const art = cityArt(phone);
      let pools = 0;
      art.group.traverse((o) => void (o instanceof THREE.Mesh && o.material === lampPool && pools++));
      const lit = (STREET_LAMP_GRID.value.image.data as Float32Array).some((number) => number !== 0);
      art.dispose();
      return { pools, lit };
    });
    expect(seen[0]!.pools, "a phone's pools drawn").toBeGreaterThan(0);
    expect(seen[0]!.lit, "a phone's grid").toBe(false);
    expect(seen[1]!.pools, "a desktop's pools drawn").toBe(0);
    expect(seen[1]!.lit, "a desktop's grid").toBe(true);
  });
});
