import { describe, expect, it } from "vitest";
import * as THREE from "three";
import { stubBrowser } from "../engine/engine-headless.test-util.ts";
import { PREFAB, TRACK_ID } from "../world/constants.ts";
import { placeCourse, type Placed } from "../world/placements.ts";
import { thinScenery } from "../world/scenery.ts";
import { Track } from "../world/track.ts";
import { parseTrack } from "../world/track-schema.ts";
import { TRACKS } from "../world/tracks/index.ts";
import { WorldStage } from "./engine-world.ts";
import { TrackArt } from "./track-art.ts";

/** A phone's and the lower tiers' share of the drawn scenery. */
const PHONE_SHARE = 0.6;

/** What a course's trees come to as drawn: their triangles, and where each that shows stands. */
type Drawn = { triangles: number; trees: number; shown: THREE.Vector3[]; stands: Placed[] };
type Device = "fine" | "plain" | "phone";

function drawTrees(id: string, device: Device): Drawn {
  stubBrowser();
  const track = new Track(TRACKS.find((json) => parseTrack(json).id === id)!);
  const course = placeCourse(track);
  const phone = device === "phone";
  const art = new TrackArt(track, course.placed, new WorldStage(new THREE.Scene()), thinScenery(course.drawn, phone ? PHONE_SHARE : 1, !phone), device === "fine", phone);
  const out: Drawn = { triangles: 0, trees: 0, shown: [], stands: course.placed.filter((p) => p.prefab === PREFAB.grandstand) };
  const at = new THREE.Matrix4();
  art.group.traverse((o) => {
    if (!(o instanceof THREE.InstancedMesh) || o.name !== `prop:${PREFAB.tree}`) return;
    out.trees += o.count;
    out.triangles += (o.count * o.geometry.getAttribute("position").count) / 3;
    for (let slot = 0; slot < o.count; slot++) {
      o.getMatrixAt(slot, at);
      if (at.getMaxScaleOnAxis() > 0) out.shown.push(new THREE.Vector3().setFromMatrixPosition(at));
    }
  });
  art.dispose();
  return out;
}

describe("given the figure eight's woods, drawn on the fine tiers, on a plain one and on a phone", () => {
  // mutation: sed -i 's/^export const BACK_ROWS = 30;/export const BACK_ROWS = 300;/' src/game/world/course-trees.ts
  // mutation: sed -i 's/^const BACK_ROWS_PLAIN = 12;/const BACK_ROWS_PLAIN = 30;/' src/game/present/track-art.ts
  it("when their triangles are counted, then the 1448 trees take 80,000 at most, since only the front rows are drawn whole, a plain tier's fewer, and the phone's 40,000 at most", () => {
    const [fine, plain, phone] = (["fine", "plain", "phone"] as const).map((device) => drawTrees("figure-8", device));
    expect(fine!.trees).toBe(1448);
    expect(fine!.triangles).toBeLessThan(80_000);
    expect(plain!.triangles, "a plain tier's").toBeLessThan(fine!.triangles * 0.9);
    expect(phone!.trees).toBeLessThan(fine!.trees);
    expect(phone!.triangles).toBeLessThan(40_000);
  });
});

describe("given the oval, whose scatter stands three trees in its grandstands", () => {
  // mutation: sed -i 's/tree = { ...tree, scale: 0 };/tree = { ...tree };/' src/game/present/track-art.ts
  it("when it is drawn, then no tree that shows stands in a grandstand, and all but a few do show", () => {
    const { shown, trees, stands } = drawTrees(TRACK_ID.oval, "fine");
    const DEEP = 3.5;
    const LONG = 15;
    expect(stands.length, "grandstands").toBeGreaterThan(0);
    const inStand = shown.filter((tree) =>
      stands.some((stand) => {
        const local = tree.clone().sub(new THREE.Vector3(stand.x, stand.y, stand.z)).applyAxisAngle(THREE.Object3D.DEFAULT_UP, -stand.yaw);
        return Math.abs(local.x) < DEEP && Math.abs(local.z) < LONG;
      }),
    );
    expect(inStand.length, "trees in a stand").toBe(0);
    expect(trees - shown.length, "trees left out").toBe(3);
  });
});
