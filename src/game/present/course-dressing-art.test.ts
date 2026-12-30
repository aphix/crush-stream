import { beforeAll, describe, expect, it } from "vitest";
import * as THREE from "three";
import { stubBrowser } from "../engine/engine-headless.test-util.ts";
import { PREFAB } from "../world/constants.ts";
import { placeCourse } from "../world/placements.ts";
import { thinScenery } from "../world/scenery.ts";
import { Track } from "../world/track.ts";
import { parseTrack } from "../world/track-schema.ts";
import { TRACKS } from "../world/tracks/index.ts";
import { WorldStage } from "./engine-world.ts";
import { TrackArt } from "./track-art.ts";

/** A phone's and the lower tiers' share of the drawn scenery. */
const PHONE_SHARE = 0.6;

/** What the figure eight's trees come to, drawn for a phone or for a desktop. */
type Drawn = { treeTriangles: number; trees: number };

function drawFigureEight(phone: boolean): Drawn {
  stubBrowser();
  const track = new Track(TRACKS.find((json) => parseTrack(json).id === "figure-8")!);
  const course = placeCourse(track);
  const art = new TrackArt(track, course.placed, new WorldStage(new THREE.Scene()), thinScenery(course.drawn, phone ? PHONE_SHARE : 1, !phone), false, phone);
  const out: Drawn = { treeTriangles: 0, trees: 0 };
  art.group.traverse((o) => {
    if (!(o instanceof THREE.InstancedMesh) || o.name !== `prop:${PREFAB.tree}`) return;
    out.trees += o.count;
    out.treeTriangles += (o.count * o.geometry.getAttribute("position").count) / 3;
  });
  art.dispose();
  return out;
}

describe("given the figure eight's woods, drawn for a desktop and for a phone", () => {
  let desktop: Drawn;
  let phone: Drawn;
  beforeAll(() => {
    desktop = drawFigureEight(false);
    phone = drawFigureEight(true);
  });

  // mutation: sed -i 's/^const BACK_ROWS = 30;/const BACK_ROWS = 300;/' src/game/present/track-art.ts
  it("when their triangles are counted, then the desktop's 1448 trees take 80,000 at most, since only the front rows are drawn whole, and the phone's 40,000", () => {
    expect(desktop.trees).toBe(1448);
    expect(desktop.treeTriangles).toBeLessThan(80_000);
    expect(phone.trees).toBeLessThan(desktop.trees);
    expect(phone.treeTriangles).toBeLessThan(40_000);
  });
});
