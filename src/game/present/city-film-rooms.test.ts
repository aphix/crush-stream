import * as THREE from "three";
import { describe, expect, it } from "vitest";
import { newCrowd } from "../ai/civilians/civilian-crowd.test-util.ts";
import { insidePlace } from "../ai/civilians/civilian-look.ts";
import { type AutoWorld, newAutoPose, OpenWorldScan } from "../ai/openworld-auto/auto-scan.ts";
import { SUBJECT } from "../ai/openworld-auto/auto-director.ts";
import { AMBULANCE } from "../ai/openworld-traffic/ambulance.ts";
import { FRAME_HZ } from "../kernel/constants.ts";
import { FURNISHING } from "../world/openworld/interior-kinds.ts";
import { interiorSolids } from "../world/openworld/interior-plan.ts";
import { openWorldCourse } from "../world/openworld/openworld-course.ts";
import { layOutLots } from "../world/openworld/openworld-lots.ts";
import { buildOpenWorldMap } from "../world/openworld/openworld-map.ts";
import { placeProps } from "../world/placements.ts";
import { parseTrack } from "../world/track-schema.ts";
import { Track } from "../world/track.ts";
import { CityFilmCam } from "./city-film-cam.ts";
import { RoomSolids } from "./room-solids.ts";
import { raceSight } from "./spectate-cam.ts";

const LENS_DEG = 50;
const RESIDENTS = 180;
/** Crowd seconds into the city's life at which everybody is looked for. */
const MOMENTS_S = [2, 120, 300, 600];

const lots = layOutLots();
const map = buildOpenWorldMap(lots);
const track = new Track(parseTrack(openWorldCourse(lots)));
const sight = raceSight(track, placeProps(track));
const rooms = new RoomSolids(map);
const roomed = map.places.map((place, index) => ({ place, index })).filter(({ place }) => place.interior !== undefined);

/** What stands in the rooms over the point (x, z), bars and rails left out: they are seen through. */
function standingAt(x: number, z: number): THREE.Box3[] {
  return roomed
    .filter(({ index }) => insidePlace(map, index, x, z))
    .flatMap(({ place }) => interiorSolids(place, undefined, ({ kind }) => FURNISHING[kind].solid && kind !== "bars" && kind !== "rail"))
    .map(({ x0, y0, z0, x1, y1, z1 }) => new THREE.Box3(new THREE.Vector3(x0, y0, z0), new THREE.Vector3(x1, y1, z1)));
}

/** Whether one of `boxes` that does not hold `point` itself is between it and `eye`. */
function isHidden(boxes: readonly THREE.Box3[], eye: THREE.Vector3, point: THREE.Vector3): boolean {
  const away = eye.distanceTo(point);
  const line = new THREE.Ray(eye, point.clone().sub(eye).divideScalar(away));
  const met = new THREE.Vector3();
  return boxes.some((box) => !box.containsPoint(point) && line.intersectBox(box, met) !== null && met.distanceTo(eye) < away);
}

describe("given everybody who is in a building, in three cities at four times of day", () => {
  // mutation: sed -i 's/^    if (this.isHidden(this.spot, pose)) return false;$//' src/game/present/city-film-cam.ts
  it("when the camera cuts to each, then no wall or furniture hides head or chest from it, or it says that nothing shows them, which is seldom", () => {
    const count = { filmed: 0, blind: 0 };
    const hidden: string[] = [];
    for (const seed of [3, 7, 11]) {
      const crowd = newCrowd(map, RESIDENTS, seed);
      const world: AutoWorld = { crowd: () => crowd, cops: () => null, suspectOf: () => null, residentAt: () => -1, isGetaway: () => false, cars: () => [], ambulanceCar: () => -1, ambulanceState: () => AMBULANCE.idle, ambulanceVictim: () => -1, strayedAt: () => false, isPlayerCar: () => false, peerName: () => null };
      const scan = new OpenWorldScan(world, crowd.poses.bodies);
      const pose = newAutoPose();
      for (const seconds of MOMENTS_S) {
        crowd.step(seconds, [], true);
        for (let who = 0; who < crowd.poses.count; who++) {
          if (!scan.poseOf(SUBJECT.civilian, who, pose) || rooms.at(pose.x, pose.y, pose.z).length === 0) continue;
          const cam = new CityFilmCam(who, (x, z, within) => scan.isSomebodyNear(x, z, within), (x, y, z) => rooms.at(x, y, z));
          const camera = new THREE.PerspectiveCamera(LENS_DEG, 16 / 9, 0.1, 400);
          cam.cut(0.3);
          cam.update(camera, pose, sight, 1 / FRAME_HZ, LENS_DEG);
          count[cam.blind ? "blind" : "filmed"]++;
          if (cam.blind) continue;
          const boxes = standingAt(pose.x, pose.z);
          for (const [part, up] of [["head", pose.headUp], ["chest", pose.aimUp]] as const) {
            if (isHidden(boxes, camera.position, new THREE.Vector3(pose.x, pose.y + up, pose.z))) hidden.push(`seed ${seed} at ${seconds} s: ${who}'s ${part}, the ${cam.take} shot`);
          }
        }
      }
    }
    expect(count.filmed, "people filmed in buildings").toBeGreaterThan(200);
    expect(hidden).toHaveLength(0);
    expect(count.blind / count.filmed, "share of people nothing shows").toBeLessThan(0.1);
  });
});
