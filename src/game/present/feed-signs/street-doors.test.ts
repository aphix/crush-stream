import { createCanvas, loadImage } from "@napi-rs/canvas";
import * as THREE from "three";
import { beforeAll, describe, expect, it } from "vitest";
import { SIGN } from "../../ai/civilians/feed-shown.ts";
import { SIGN_SPOT_COUNT } from "../../ai/civilians/feed-signs.ts";
import { SIGN_SPOT } from "../../ai/civilians/resident-spine.ts";
import { createCityState } from "../../ai/civilians/society.ts";
import { stubBrowser } from "../../engine/engine-headless.test-util.ts";
import { MAT } from "../../kernel/material-ids.ts";
import { must } from "../../kernel/must.test-util.ts";
import { hypot2 } from "../../kernel/physics-core.js";
import { PREFAB } from "../../world/constants.ts";
import { PREFABS } from "../../world/catalog.ts";
import { streetDoorways } from "../../world/openworld/interior-kinds.ts";
import { layOutLots } from "../../world/openworld/openworld-lots.ts";
import { buildOpenWorldMap } from "../../world/openworld/openworld-map.ts";
import { hasOwnDoor, STREET_DOOR } from "../../world/openworld/street-doors.ts";
import type { Place } from "../../world/openworld/walk-graph.ts";
import { buildingPieces } from "../facade-mesh.ts";
import { FACADE, type FacadeStyle } from "../facades.ts";
import { signStands } from "./feed-sign-stands.ts";

stubBrowser();
const lots = layOutLots();
const map = buildOpenWorldMap(lots);
const stands = signStands(map.places, []);
const hosted = map.places.flatMap((place, index) => (place.host === undefined ? [] : [{ place, index, building: map.places[place.host]! }]));
// One with a room of its own has a real doorway cut in the front (`SIDE_DOORWAY`), not a door set on its wall.
const own = hosted.filter(({ place, building }) => hasOwnDoor(place, building) && place.interior === undefined);
/** Metres between the points of a door that are looked at. */
const STEP = 0.1;
/** The glow strip's red marks the picture's glass: a texel over this is a pane. */
const GLASS = 128;

type Picture = { width: number; layers: number; red: (x: number, y: number) => number };
const pictures = new Map<string, Picture>();
const walls = new Map<Place, THREE.Mesh[]>();

beforeAll(async () => {
  for (const building of new Set(own.map((entry) => entry.building))) {
    const style = (Object.keys(FACADE) as FacadeStyle[]).find((name) => name === building.style);
    must(style, `the facade ${building.style}`);
    if (!pictures.has(style)) {
      const image = await loadImage(new URL(`../../../../public/facades/${style}-glow.webp`, import.meta.url).pathname);
      const pen = createCanvas(image.width, image.height).getContext("2d");
      pen.drawImage(image, 0, 0);
      const { data } = pen.getImageData(0, 0, image.width, image.height);
      pictures.set(style, { width: image.width, layers: image.height / image.width, red: (x, y) => data[(y * image.width + x) * 4]! });
    }
    const block = lots.buildings.find((candidate) => candidate.x === building.x && candidate.z === building.z)!;
    const [deep, tall, wide] = PREFABS[PREFAB.building].size;
    walls.set(building, buildingPieces(style, MAT.BUILDING_WALL, false, building.storeys).flatMap(([geometry, , , region]) => {
      if (region === undefined || region[0] < 0) return [];
      const mesh = new THREE.Mesh(geometry);
      mesh.position.set(block.x, 0, block.z);
      mesh.rotation.y = block.yaw;
      mesh.scale.set(block.depth / deep, block.height / tall, block.width / wide);
      mesh.userData.layer = region[0];
      mesh.updateMatrixWorld();
      return [mesh];
    }));
  }
});

/** The door's points (m from its foot: along the wall, up) that lie on glass in the picture of the wall behind a door at (x, z) that faces `yaw`; how many points were on the wall at all. */
function glassBehind(building: Place, x: number, z: number, yaw: number): { glass: number; seen: number } {
  const out = new THREE.Vector3(Math.cos(yaw), 0, -Math.sin(yaw));
  const picture = pictures.get(building.style)!;
  const ray = new THREE.Raycaster();
  let glass = 0;
  let seen = 0;
  for (let along = -STREET_DOOR.half + STEP / 2; along < STREET_DOOR.half; along += STEP) {
    for (let up = STEP / 2; up < STREET_DOOR.top; up += STEP) {
      ray.set(new THREE.Vector3(x - out.z * along, up, z + out.x * along).addScaledVector(out, 1), out.clone().negate());
      const [hit] = ray.intersectObjects(walls.get(building)!, false);
      if (hit?.uv === undefined) continue;
      seen++;
      const texel = (share: number): number => Math.floor((share - Math.floor(share)) * picture.width);
      if (picture.red(texel(hit.uv.x), (hit.object.userData.layer as number) * picture.width + picture.width - 1 - texel(hit.uv.y)) > GLASS) glass++;
    }
  }
  return { glass, seen };
}

describe("given the flats and trades in the shops' buildings that have a street door of their own", () => {
  // mutation: sed -i 's/ \&\& window.y0 < STREET_DOOR.top) spans.push/ \&\& window.y0 < 0) spans.push/' src/game/world/openworld/street-doors.ts
  it("when the picture of the wall behind each door is read, then there is wall behind all of it and no pane of a window, while a door at the end of the coffee shop's front, where one hung before, covers its window", () => {
    expect(own.length, "control: doors read").toBeGreaterThan(10);
    const wrong = own.flatMap(({ place, building }) => {
      const { glass, seen } = glassBehind(building, place.doorX, place.doorZ, place.yaw);
      return glass === 0 && seen === 12 * 24 ? [] : [`${place.name} on ${building.name}: ${glass} of ${seen} points on glass`];
    });
    expect(wrong.join("; ")).toBe("");
    const coffee = own.find(({ building }) => building.interior === "coffee")!.building;
    const end = coffee.width / 2 - 0.75;
    expect(glassBehind(coffee, coffee.doorX + Math.sin(coffee.yaw) * end, coffee.doorZ + Math.cos(coffee.yaw) * end, coffee.yaw).glass, "control: the old spot").toBeGreaterThan(20);
  });

  // mutation: sed -i 's/entrance: \[door, 0, 0\]/entrance: [door + 1, 0, 0]/' src/game/present/feed-signs/feed-sign-stands.ts
  it("when its people come and go, then they do at the foot of the door that is drawn, out of the wall it is in, over a step or two of path with no building on it", () => {
    const { graph } = map;
    for (const { place, index } of own) {
      const stand = stands[index]!;
      const [across, up] = stand.spots.entrance!;
      const x = stand.x + Math.cos(stand.yaw) * across;
      const z = stand.z - Math.sin(stand.yaw) * across;
      expect(up, `${place.name}: the door's foot`).toBe(0);
      expect(hypot2(graph.nodeX[place.doorNode]! - x, graph.nodeZ[place.doorNode]! - z), `${place.name}: from the drawn door to where they go in (m)`).toBeLessThan(0.01);
      expect(Math.sin(stand.yaw) * Math.cos(place.yaw) - Math.cos(stand.yaw) * Math.sin(place.yaw), `${place.name}: it faces out of its wall`).toBeCloseTo(1, 6);
      const next = graph.edgeTo[graph.edgeStart[place.doorNode]!]!;
      for (let share = 0.05; share <= 1; share += 0.05) {
        const atX = x + (graph.nodeX[next]! - x) * share;
        const atZ = z + (graph.nodeZ[next]! - z) * share;
        const within = lots.buildings.find((building) => Math.abs((atX - building.x) * Math.cos(building.yaw) - (atZ - building.z) * Math.sin(building.yaw)) < building.depth / 2 - 0.15 && Math.abs((atX - building.x) * Math.sin(building.yaw) + (atZ - building.z) * Math.cos(building.yaw)) < building.width / 2 - 0.15);
        expect(within, `${place.name}: a building on the way to the sidewalk`).toBeUndefined();
      }
    }
  });

  // mutation: sed -i 's/nearestClear(\[...spans, ...others\]/nearestClear([...spans]/' src/game/world/openworld/street-doors.ts
  it("when the doors of a building are held against each other and against its shop's own doorway, then no two overlap", () => {
    const doors = [...new Map(own.map((entry) => [`${entry.place.doorX},${entry.place.doorZ}`, entry])).values()];
    let pairs = 0;
    for (const { place, building } of doors) {
      for (const other of doors) {
        if (other.building !== building || other.place === place || other.place.yaw !== place.yaw) continue;
        pairs++;
        expect(hypot2(other.place.doorX - place.doorX, other.place.doorZ - place.doorZ), `${place.name} and ${other.place.name}`).toBeGreaterThanOrEqual(2 * STREET_DOOR.half - 0.01);
      }
      if (building.interior === undefined || place.yaw !== building.yaw) continue;
      const across = (place.doorX - building.x) * Math.sin(building.yaw) + (place.doorZ - building.z) * Math.cos(building.yaw);
      for (const doorway of streetDoorways(building.interior, building.width)) expect(Math.abs(doorway.centre - across), `${place.name} beside the shop's doorway`).toBeGreaterThan(STREET_DOOR.half + doorway.width / 2);
    }
    expect(pairs, "control: some wall has two doors").toBeGreaterThan(0);
  });
});

describe("given the flats and trades in a building whose walls have no room for a street door", () => {
  // mutation: sed -i 's/if (own || SIGN_ROWS/if (own || true || SIGN_ROWS/' src/game/ai/civilians/feed-signs.ts
  it("when the city stands, then no door is hung for them and they come and go at the building's own", () => {
    const state = createCityState(3, map, 60);
    const without = hosted.filter(({ place, building }) => !hasOwnDoor(place, building));
    expect(without.length, "control: some have none").toBeGreaterThan(0);
    for (const { place, index, building } of without) {
      expect(state.signOf[index * SIGN_SPOT_COUNT + SIGN_SPOT.entrance], `${place.name}: a door hung on the wall`).toBe(SIGN.none);
      expect(hypot2(place.doorX - building.doorX, place.doorZ - building.doorZ), `${place.name}: from ${building.name}'s door`).toBe(0);
    }
    for (const { place, building } of own) expect(hosted.some(({ place: other, index }) => other.host === place.host && other.doorX === place.doorX && other.doorZ === place.doorZ && state.signOf[index * SIGN_SPOT_COUNT + SIGN_SPOT.entrance] !== SIGN.none), `${place.name} on ${building.name}: its door is drawn`).toBe(true);
  });
});
