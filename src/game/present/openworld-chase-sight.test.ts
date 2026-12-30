import * as THREE from "three";
import { describe, expect, it } from "vitest";
import type { DeformableCar } from "../vehicle/car.ts";
import { PLATFORM_CAMERA } from "../vehicle/car-styles/platform.ts";
import { CAR_STYLES } from "../vehicle/car-variants.ts";
import { GROUND_PAINT_PREFABS, PREFABS } from "../world/catalog.ts";
import { PREFAB } from "../world/constants.ts";
import { openWorldCourse } from "../world/openworld/openworld-course.ts";
import { ownRoomShell, planInterior } from "../world/openworld/interior-plan.ts";
import { layOutLots } from "../world/openworld/openworld-lots.ts";
import { AISLE_STRIDE, SEAT_STRIDE, type Place } from "../world/openworld/walk-graph.ts";
import { placeProps } from "../world/placements.ts";
import { SCENERY_ASSETS } from "../world/scenery-assets/index.ts";
import { ROAD_DECAL_ASSET } from "../world/scenery-assets/types.ts";
import { parseTrack } from "../world/track-schema.ts";
import { Track } from "../world/track.ts";
import { EyeClear } from "./eye-clear.ts";
import { inside } from "./sight-scratch.test-util.ts";
import { ChaseSolids } from "./chase-solids.ts";
import { CityFilmCam } from "./city-film-cam.ts";
import { ShotCam } from "./shot-cam.ts";
import { camUsable, CINE, occluder, raceSight, type Sight, solid, SpotSearch } from "./spectate-cam.ts";
import { canopyOf, treeOf } from "./street-trees.ts";

import { detCos, detSin } from "../kernel/physics-core.js";
/** A car at rest stands its origin a little over the road (tyre squash and suspension): over the top of the 1 m box a crossing's paint once made, under the chase line's first sample through it. */
const CAR_REST_Y = 0.1;
/** Height (m) over a crossing's paint asked about: a car's bumper, well under any chase line. */
const OVER_PAINT_M = 0.5;
/** A drawn building's front stands this far (m) from the car in the companion row: on the sidewalk's clear path, short of the trees and lamps. */
const FROM_FRONT_M = 2;
/** The rig's eye counts as moved when it ends this far (m) from where the rig put it. */
const MOVED_M = 1;
/** Nobody stands with a wall this near (m) his middle. */
const AT_WALL = 0.05;

const track = new Track(parseTrack(openWorldCourse(layOutLots())));
const placed = placeProps(track);
const sight = raceSight(track, placed);
const chase = (CAR_STYLES.sedan.camera ?? PLATFORM_CAMERA).third;
const crosswalk = ROAD_DECAL_ASSET.crosswalk;
const crossings = placed.filter((prop) => GROUND_PAINT_PREFABS.has(prop.prefab) && prop.asset !== undefined && SCENERY_ASSETS[prop.asset]!.id === crosswalk);

/** The sedan's chase view of a car at (x, z) facing `yaw` (0 faces +z): its aim point and the rig's eye behind and over it. */
function chaseOf(x: number, z: number, yaw: number) {
  const subject = new THREE.Vector3(x, CAR_REST_Y + chase.aimUp, z);
  const eye = new THREE.Vector3(x - detSin(yaw) * chase.dist, CAR_REST_Y + chase.height, z - detCos(yaw) * chase.dist);
  return { subject, eye, rigEye: eye.clone() };
}

/** (x, z) at a chest's height (m). */
const at3 = ([x, z]: readonly [number, number]): [number, number, number] => [x, 1.3, z];

/** A search with one spot, `at`, from which `target` must be seen. */
class OneSpot extends SpotSearch<null> {
  readonly at = new THREE.Vector3();
  readonly target = new THREE.Vector3();
  protected open(): number {
    return 1;
  }
  protected spotAt(): boolean {
    this.spot.copy(this.at);
    return true;
  }
  protected places(): number {
    this.target.toArray(this.lines.points);
    return 1;
  }
}

describe("given the open world's course, its crossings painted on the road", () => {
  it("when the solids the cameras keep clear of are read, then no crossing's paint stands up as one", () => {
    const standing = crossings.filter((prop) => solid(sight, prop.x, prop.y + OVER_PAINT_M, prop.z, 0));
    expect(crossings.length, "crossings painted on the course").toBeGreaterThan(0);
    expect(standing.map((prop) => `${prop.x.toFixed(1)},${prop.z.toFixed(1)}`), "crossings a solid stands over").toEqual([]);
  });

  // mutation: replace ` || inLeaves(s, eye, target, leafless)` by nothing in src/game/present/spectate-cam.ts
  it("when a still camera is offered a spot in any lump of a street tree's leaves, then it is refused; the same spot with the leaves away is often good, and past the leaves it may look", () => {
    const bare = { ...sight, leaves: undefined };
    const at = new THREE.Vector3();
    const still = new THREE.Vector3();
    let spots = 0;
    let goodBare = 0;
    let past = 0;
    for (const prop of placed) {
      const tree = treeOf(prop);
      if (tree === null) continue;
      const yaw = prop.yaw + tree.yaw;
      for (const [x, y, z] of canopyOf(tree.kind)) {
        const eye = new THREE.Vector3(prop.x + (x * detCos(yaw) + z * detSin(yaw)) * tree.scale, prop.y + y * tree.scale, prop.z + (z * detCos(yaw) - x * detSin(yaw)) * tree.scale);
        at.set(eye.x + 6, prop.y + 1, eye.z + 2);
        spots++;
        expect(camUsable(sight, eye, at, still, 0), `in the leaves of the ${tree.kind} at ${prop.x.toFixed(0)},${prop.z.toFixed(0)}`).toBe(false);
        if (camUsable(bare, eye, at, still, 0)) goodBare++;
        // Well over the tree and looking down through it.
        eye.set(eye.x, prop.y + 24, eye.z);
        if (camUsable(bare, eye, at, still, 0) && camUsable(sight, eye, at, still, 0)) past++;
      }
    }
    expect(spots, "lumps of leaves").toBeGreaterThan(300);
    expect(goodBare / spots, "share good without leaves").toBeGreaterThan(0.2);
    expect(past, "spots that look past leaves").toBeGreaterThan(50);
  });

  // Seen in the film of 2026-12-29: the high shot of a crash in the rain stood eight seconds with a tree's crown before the cars.
  // mutation: sed -i 's/car.velocity, SHOT_AHEAD, Infinity)/car.velocity, SHOT_AHEAD)/' src/game/present/shot-cam.ts
  // mutation: sed -i 's/vel, horizon, Infinity) \&\& _lines/vel, horizon) \&\& _lines/' src/game/present/spectate-cam.ts
  it("when a high shot of a car beside any street tree is found, or a crash cut is offered a line through its leaves, then no crown stands between the lens and the car", () => {
    const leaves = sight.leaves!;
    const bare = { ...sight, leaves: undefined };
    const still = new THREE.Vector3();
    const cam = new ShotCam();
    const [eye, at] = [new THREE.Vector3(), new THREE.Vector3()];
    let [found, through, hidden] = [0, 0, 0];
    for (let lump = 0; lump < leaves.length; lump += 5) {
      const [x, y, z] = [leaves[lump]!, leaves[lump + 1]!, leaves[lump + 2]!];
      const car = { group: { position: at.set(x + 3, 0, z + 3).clone() }, velocity: still } as unknown as DeformableCar;
      const shot = { kind: "high" as const, mount: 0, angle: lump, seed: 1 };
      cam.frame(shot, car, sight, x + 3, z + 3, []);
      at.set(x + 3, CINE.aimUp, z + 3);
      if (cam.found) found++;
      if (cam.found && !camUsable(sight, cam["highEye"], at, still, 0)) hidden++;
      // The same slope down through the lump's middle to a car on the ground.
      eye.set(x + 12, y + 4, z);
      at.set(x - 3 * (y - 1), 1, z);
      if (!camUsable(bare, eye, at, still, 0)) continue;
      through++;
      if (camUsable(sight, eye, at, still, 0)) hidden++;
    }
    expect(found, "control: high shots found").toBeGreaterThan(100);
    expect(through, "control: lines through leaves, good without them").toBeGreaterThan(50);
    expect(hidden, "shots with leaves before the car").toBe(0);
  });

  // Seen in review, 2026-12-29: the Auto camera and the trackside ones search their spots another way, which never asked about leaves.
  // mutation: sed -i 's/^      if (inLeaves(s, this.spot, .*) continue;$//' src/game/present/spectate-cam.ts
  it("when a search for a spot is offered the middle of any street tree's leaves, then it takes none; with the leaves away it takes many", () => {
    const bare = { ...sight, leaves: undefined };
    const search = new OneSpot(0.5);
    const leaves = sight.leaves!;
    const taken = (s: Sight): number => {
      let count = 0;
      for (let at = 0; at < leaves.length; at += 5) {
        search.at.set(leaves[at]!, leaves[at + 1]!, leaves[at + 2]!);
        search.target.set(search.at.x + 6, 1, search.at.z + 2);
        if (search.pick(s, null) === "found") count++;
      }
      return count;
    };
    expect(taken(bare), "spots taken without leaves").toBeGreaterThan(50);
    expect(taken(sight), "spots taken in the leaves").toBe(0);
  });

  // mutation: sed -i 's/^      s.leaves = course.leaves;$//' src/game/present/chase-solids.ts
  // mutation: sed -i 's/^    around.leaves = sight.leaves;$//' src/game/present/city-film-cam.ts
  it("when the Auto camera looks round its subject, then the street trees' leaves are among what it sees", () => {
    const spots = new CityFilmCam(1, () => false)["spots"];
    spots["look"]({ x: 0, y: 0, z: 0, aimUp: 1, car: null } as Parameters<(typeof spots)["begin"]>[0], new ChaseSolids(() => {}).frame(sight, false, null, null));
    expect(spots["around"].leaves).toBe(sight.leaves);
  });

  it("when the player's car stands on a crossing, then the chase eye keeps the chase view's distance and does not close on the cab", () => {
    // The spawn stood on a crossing until it moved off the zebra; the car now stands on the crossing nearest the spawn, facing the spawn's way.
    const start = track.survival!.start;
    const far = (prop: { x: number; z: number }): number => (prop.x - start.x) ** 2 + (prop.z - start.z) ** 2;
    const at = crossings.reduce((best, prop) => (far(prop) < far(best) ? prop : best));
    const under = crossings.filter((prop) => inside(occluder(prop.x, prop.z, prop.yaw, (PREFABS[prop.prefab].size[0] * prop.sx) / 2, (PREFABS[prop.prefab].size[2] * prop.sz) / 2, false, -1, 1), at.x, 0, at.z, 0));
    expect(under.length, "crossings painted under the car").toBeGreaterThan(0);
    const { subject, eye, rigEye } = chaseOf(at.x, at.z, start.yaw);
    new EyeClear().apply(sight, [], subject, eye, Infinity);
    expect(eye.distanceTo(subject), "the eye's distance from the car's aim point").toBeCloseTo(rigEye.distanceTo(subject), 6);
  });

  // mutation: sed -i 's/^    size.hollow = p.prefab === PREFAB.buildingShell;$//' src/game/present/spectate-cam.ts
  // mutation: sed -i 's/^    if (this.isCutShort()) {$/    if (false) {/' src/game/present/eye-clear.ts
  it("when somebody stands a foot from any wall of any house one can walk into, facing any way, then the eye is in the room with them, no wall between, and not in their face", () => {
    const houses = placed.filter((prop) => prop.prefab === PREFAB.buildingShell);
    // The walls the houses are built of: thin, and as tall as a storey.
    const walls = sight.occ.filter((o) => !o.circle && Math.min(o.hx, o.hz) < 0.5 && o.y1 - o.y0 > 3);
    const step = new THREE.Vector3();
    let behind = 0;
    let shots = 0;
    let inWalls = 0;
    let nearest = Infinity;
    for (const house of houses) {
      const [width, , depth] = PREFABS[house.prefab].size;
      const about = walls.filter((o) => (o.x - house.x) ** 2 + (o.z - house.z) ** 2 < 20 ** 2);
      for (const [side, front] of [[-1, 0], [1, 0], [0, -1], [0, 1]] as const) {
        const across = side * ((width * house.sx) / 2 - 0.6);
        const along = front * ((depth * house.sz) / 2 - 0.9);
        const subject = new THREE.Vector3(house.x + across * detCos(house.yaw) + along * detSin(house.yaw), 1.3, house.z - across * detSin(house.yaw) + along * detCos(house.yaw));
        // Where a wall between two rooms meets this one, or two walls have a hand's width between them, nobody stands.
        if (about.some((o) => inside(o, subject.x, subject.y, subject.z, AT_WALL))) {
          inWalls++;
          continue;
        }
        for (let facing = 0; facing < 8; facing++) {
          const yaw = (facing * Math.PI) / 4 + 0.2;
          const eye = new THREE.Vector3(subject.x - detSin(yaw) * 3.6, 1.9, subject.z - detCos(yaw) * 3.6);
          new EyeClear().apply(sight, [], subject, eye, Infinity);
          nearest = Math.min(nearest, eye.distanceTo(subject));
          shots++;
          for (let part = 0.02; part < 1; part += 0.02) {
            step.lerpVectors(subject, eye, part);
            if (!about.some((o) => inside(o, step.x, step.y, step.z, 0))) continue;
            behind++;
            break;
          }
        }
      }
    }
    expect(shots, "control: shots").toBeGreaterThan(1000);
    expect(inWalls / houses.length, "control: spots a house that are in a wall, of four").toBeLessThan(0.2);
    expect(behind / shots, "share of shots through a wall").toBeLessThan(0.01);
    expect(nearest, "metres from the nearest eye to its subject").toBeGreaterThan(1);
  });

  /** The shots of whoever stands at `spots` (x, z of each) on `floor`, facing eight ways: how many there are, how many look through one of the rooms' `walls`, and how near (m) the nearest eye is. */
  function shotsOf(spots: readonly (readonly [number, number])[], floor: number, walls: readonly THREE.Box3[]): { shots: number; behind: number; nearest: number } {
    const seen = { shots: 0, behind: 0, nearest: Infinity };
    const met = new THREE.Vector3();
    for (const [x, z] of spots) {
      const subject = new THREE.Vector3(x, floor + 1.3, z);
      for (let facing = 0; facing < 8; facing++) {
        const yaw = (facing * Math.PI) / 4 + 0.2;
        const eye = new THREE.Vector3(x - detSin(yaw) * 3.6, floor + 1.9, z - detCos(yaw) * 3.6);
        new EyeClear().apply(sight, [], subject, eye, Infinity);
        const away = eye.distanceTo(subject);
        const line = new THREE.Ray(subject, eye.clone().sub(subject).divideScalar(away));
        seen.shots++;
        seen.nearest = Math.min(seen.nearest, away);
        if (walls.some((wall) => line.intersectBox(wall, met) !== null && met.distanceTo(subject) < away)) seen.behind++;
      }
    }
    return seen;
  }
  const lots = layOutLots();
  const wallsOf = (room: Place): THREE.Box3[] => ownRoomShell(room, lots.places[room.host!]!).map(({ x0, y0, z0, x1, y1, z1 }) => new THREE.Box3(new THREE.Vector3(x0, y0, z0), new THREE.Vector3(x1, y1, z1)));
  const ownRooms = lots.places.filter((place) => place.host !== undefined && place.interior !== undefined);

  // mutation: sed -i '/^  for (const { x0, z0, x1, z1, y0, y1 } of track.json.environment.eyeWalls) /d' src/game/present/spectate-cam.ts
  it("when somebody is on any seat or spot of a room of its own (the club, the parlor, the card room, the shelter), facing any way, then no wall, floor or ceiling is between them and the eye, and it is not in their face", () => {
    expect(ownRooms.map((room) => room.interior).sort().join(" "), "control: the rooms").toBe("cards club parlor shelter");
    for (const room of ownRooms) {
      const spots: [number, number][] = [];
      for (let at = 0; at < (room.seats?.length ?? 0); at += SEAT_STRIDE) spots.push([room.seats![at]!, room.seats![at + 1]!]);
      for (let at = 0; at < (room.standSpots?.length ?? 0); at += 2) spots.push([room.standSpots![at]!, room.standSpots![at + 1]!]);
      for (const node of room.standRoom ?? []) spots.push([room.aisle![node * AISLE_STRIDE]!, room.aisle![node * AISLE_STRIDE + 1]!]);
      const plan = planInterior(room);
      const { shots, behind, nearest } = shotsOf(spots, plan.floors[plan.room]!, wallsOf(room));
      // The card room and the shelter have seats and spots alone, no floor to stand about on.
      expect(shots, `${room.name}: control: shots`).toBeGreaterThan((room.standRoom?.length ?? 0) > 0 ? 300 : 60);
      expect(behind, `${room.name}: shots through a wall`).toBe(0);
      expect(nearest, `${room.name}: metres from the nearest eye to its subject`).toBeGreaterThan(1);
    }
  });

  // mutation: sed -i 's/(z1 - z0) \/ 2, false, y0, y1));/(z1 - z0) \/ 2, false, -100, 100));/' src/game/present/spectate-cam.ts
  it("when somebody is on any spot of the shop over the club or under the parlor, then the eye keeps its distance there as in any shop, and does not look through the walls round the stair", () => {
    for (const room of ownRooms) {
      const { name, aisle } = lots.places[room.host!]!;
      const spots = Array.from({ length: aisle!.length / AISLE_STRIDE }, (_, node) => [aisle![node * AISLE_STRIDE]!, aisle![node * AISLE_STRIDE + 1]!] as const);
      const { shots, behind, nearest } = shotsOf(spots, 0, wallsOf(room));
      expect(shots, `${name}: control: shots`).toBeGreaterThan(1000);
      expect(behind, `${name}: shots through a wall`).toBe(0);
      expect(nearest, `${name}: metres from the nearest eye to its subject`).toBeGreaterThan(3.6);
    }
  });

  // mutation: sed -i 's/^  \[PREFAB.busShelter\]: postSpec(STREET_KIT.busShelter, MAT.GANTRY_STEEL, shelterPlan(), /  [PREFAB.busShelter]: postSpec(STREET_KIT.busShelter, MAT.GANTRY_STEEL, [], /' src/game/world/catalog.ts
  it("when somebody stands in the bus shelter or just behind it, facing any way, then no glass, bench or roof is between them and the eye, and the shelter's own middle is open to it", () => {
    const shelter = placed.find((prop) => prop.prefab === PREFAB.busShelter)!;
    const pieces = sight.occ.filter((o) => (o.x - shelter.x) ** 2 + (o.z - shelter.z) ** 2 < 2.5 ** 2 && o.y1 - o.y0 < 2.45);
    const at = (ahead: number, across: number): [number, number] => [shelter.x + ahead * detCos(shelter.yaw) + across * detSin(shelter.yaw), shelter.z - ahead * detSin(shelter.yaw) + across * detCos(shelter.yaw)];
    const step = new THREE.Vector3();
    let shots = 0;
    let behind = 0;
    for (const [x, z] of [at(0.2, 0), at(0.2, 1.2), at(0.2, -1.2), at(-1, 0), at(-1, 1.5)]) {
      const subject = new THREE.Vector3(x, 1.3, z);
      for (let facing = 0; facing < 16; facing++) {
        const yaw = (facing * Math.PI) / 8 + 0.1;
        const eye = new THREE.Vector3(x - detSin(yaw) * 3.6, 1.9, z - detCos(yaw) * 3.6);
        new EyeClear().apply(sight, [], subject, eye, Infinity);
        shots++;
        for (let part = 0.02; part < 1; part += 0.005) {
          step.lerpVectors(subject, eye, part);
          if (!pieces.some((o) => inside(o, step.x, step.y, step.z, 0))) continue;
          behind++;
          break;
        }
      }
    }
    expect(pieces.length, "the shelter's pieces the cameras know").toBeGreaterThanOrEqual(5);
    expect(solid(sight, ...at3(at(-0.5, 0)), 0), "its glass").toBe(true);
    expect(solid(sight, ...at3(at(0.3, 0)), 0), "its middle").toBe(false);
    expect(behind, `of ${shots} shots, through it`).toBe(0);
  });

  it("when a drawn building stands on the chase line, then the eye still moves off the rig's spot inside it", () => {
    const building = placed.find((prop) => prop.prefab === PREFAB.buildingShell || prop.prefab === PREFAB.building)!;
    const halfDepth = (PREFABS[building.prefab].size[0] * building.sx) / 2;
    const frontX = detCos(building.yaw);
    const frontZ = -detSin(building.yaw);
    const carX = building.x + frontX * (halfDepth + FROM_FRONT_M);
    const carZ = building.z + frontZ * (halfDepth + FROM_FRONT_M);
    const subject = new THREE.Vector3(carX, CAR_REST_Y + chase.aimUp, carZ);
    const eye = new THREE.Vector3(building.x, CAR_REST_Y + chase.height, building.z);
    const rigEye = eye.clone();
    new EyeClear().apply(sight, [], subject, eye, Infinity);
    expect(eye.distanceTo(rigEye), "metres the eye moved off the rig's spot inside the building").toBeGreaterThan(MOVED_M);
  });
});
