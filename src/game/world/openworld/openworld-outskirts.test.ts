import { describe, expect, it } from "vitest";
import { hypot2 } from "../../kernel/physics-core.js";
import { must } from "../../kernel/must.test-util.ts";
import { PREFABS } from "../catalog.ts";
import { PREFAB } from "../constants.ts";
import { openToBeyond, placeBeyond, placeCourse, type Placed } from "../placements.ts";
import { Track } from "../track.ts";
import { openWorldCourse } from "./openworld-course.ts";
import { layOutLots } from "./openworld-lots.ts";

/** A look down a street ends against a house within this far (m) of the last junction. */
const SIGHT = 260;
const STEP = 0.5;

const lots = layOutLots();
const { halfX, halfZ, streetX, streetZ } = lots.geometry;
const track = new Track(openWorldCourse(lots));
const beyond = placeBeyond(track);
const houses = beyond.filter((prop) => prop.prefab === PREFAB.buildingShell);
/** Nobody at the wall stands further (m) than this from what he sees stop him. */
const AT_HAND = 1;

/** How far (m) (x, z) is from what is drawn of `prop`, over the ground. */
function gapTo(prop: Placed, x: number, z: number): number {
  const [wide, , long] = PREFABS[prop.prefab].size;
  const [dx, dz] = [x - prop.x, z - prop.z];
  const across = Math.abs(dx * Math.cos(prop.yaw) - dz * Math.sin(prop.yaw)) - (wide * prop.sx) / 2;
  const along = Math.abs(dx * Math.sin(prop.yaw) + dz * Math.cos(prop.yaw)) - (long * prop.sz) / 2;
  return hypot2(Math.max(0, across), Math.max(0, along));
}

const isHouse = (x: number, z: number): boolean => houses.some((house) => gapTo(house, x, z) === 0);

/** Whether a look from (x, z) along (dx, dz) meets a row of the outskirts. */
function meetsHouses(x: number, z: number, dx: number, dz: number): boolean {
  for (let far = 0; far < SIGHT; far += STEP) if (isHouse(x + dx * far, z + dz * far)) return true;
  return false;
}

describe("given the open world with the city that is drawn round it", () => {
  // mutation: sed -i 's/^  const rows = \[\.\.\.near, \.\.\.closing.rows\];/  const rows = [];/' src/game/world/openworld/openworld-outskirts.ts
  it("when the outskirts are placed, then every piece of them stands past the play area's walls, and houses are among them", () => {
    expect(houses.length, "houses").toBeGreaterThan(lots.outer.length);
    const inside = beyond.filter((prop) => Math.abs(prop.x) < halfX && Math.abs(prop.z) < halfZ);
    expect(inside.map((prop) => `${prop.prefab} at ${prop.x}, ${prop.z}`)).toEqual([]);
  });

  // mutation: sed -i 's/roadClosed(faceToFace, /roadClosed(geometry.carriageway, /' src/game/world/openworld/openworld-outskirts.ts
  it("when somebody goes along the play area's wall, then a house or a barrier stands within a metre of it everywhere", () => {
    const barriers = beyond.filter((prop) => prop.prefab === PREFAB.buildingShell || prop.prefab === PREFAB.barrierBlock || prop.prefab === PREFAB.boards);
    const bare: string[] = [];
    const look = (x: number, z: number): void => {
      if (!barriers.some((prop) => gapTo(prop, x, z) <= AT_HAND)) bare.push(`${x}, ${z}`);
    };
    for (const way of [-1, 1]) {
      for (let x = -halfX; x <= halfX; x += STEP) look(x, way * halfZ);
      for (let z = -halfZ; z <= halfZ; z += STEP) look(way * halfX, z);
    }
    expect(bare).toEqual([]);
  });

  // mutation: sed -i 's/^  const grounds = \[\(.*\), \.\.\.closing.grounds\];/  const grounds = [\1];/' src/game/world/openworld/openworld-outskirts.ts
  it("when a camera asks for walls, then every house past the city is one", () => {
    const { eyeWalls } = track.json.environment;
    expect(houses.filter(({ x, z }) => !eyeWalls.some((wall) => x > wall.x0 && x < wall.x1 && z > wall.z0 && z < wall.z1))).toHaveLength(0);
  });

  // mutation: sed -i 's/^  const rows = \[\.\.\.near, \.\.\.closing.rows\];/  const rows = near;/' src/game/world/openworld/openworld-outskirts.ts
  it("when somebody looks out along any street from the city's last junctions, then the look ends against houses, not on the plain", () => {
    const open: string[] = [];
    for (const way of [-1, 1]) {
      for (const x of streetX) if (!meetsHouses(x, way * halfZ, 0, way)) open.push(`x ${x}, z ${way * halfZ}`);
      for (const z of streetZ) if (!meetsHouses(way * halfX, z, way, 0)) open.push(`x ${way * halfX}, z ${z}`);
    }
    expect(open).toEqual([]);
  });

  // mutation: sed -i 's/\.\.\.this.routes.map((r) => r.path)\];/...this.routes.map((r) => r.path), ...this.beyond];/' src/game/world/track.ts
  it("when the course is read for driving, then none of the streets past it is a road of the course", () => {
    expect(track.beyond.length, "control: streets are drawn past it").toBeGreaterThan(streetX.length + streetZ.length);
    expect(track.paths().filter((path) => track.beyond.includes(path))).toHaveLength(0);
  });

  // mutation: sed -i 's/ : \[prop\]).some(onStreet)/ : []).some(onStreet)/' src/game/world/placements.ts
  it("when a street leaves the city, then the sidewalk it crosses is open there and no plant stands on it, and the rest stays", () => {
    const { drawn } = placeCourse(track);
    const open = openToBeyond(track, drawn);
    const paving = drawn.filter((prop) => prop.prefab === PREFAB.sidewalk);
    const kept = new Set(open);
    const taken = paving.filter((slab) => !kept.has(slab));
    const [street] = track.beyond;
    must(street, "a street past the course");
    expect(taken.some((slab) => hypot2(slab.x - street.x[0]!, slab.z - street.z[0]!) < SIGHT), "a slab taken").toBe(true);
    expect(taken.length / paving.length, "share of the paving taken").toBeLessThan(0.2);
    const plants = drawn.filter((prop) => prop.prefab !== PREFAB.sidewalk && !kept.has(prop));
    expect(plants.length, "tufts and the like on a street that leaves").toBeGreaterThan(0);
    expect(plants.length / drawn.length, "share of the rest taken").toBeLessThan(0.01);
  });
});
