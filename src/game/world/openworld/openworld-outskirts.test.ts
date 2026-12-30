import { describe, expect, it } from "vitest";
import { hypot2 } from "../../kernel/physics-core.js";
import { must } from "../../kernel/must.test-util.ts";
import { PREFAB } from "../constants.ts";
import { openToBeyond, placeBeyond, placeCourse } from "../placements.ts";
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
const { eyeWalls } = track.json.environment;

const isHouse = (x: number, z: number): boolean => eyeWalls.some((wall) => x >= wall.x0 && x <= wall.x1 && z >= wall.z0 && z <= wall.z1);

/** Whether a look from (x, z) along (dx, dz) meets a row of the outskirts. */
function meetsHouses(x: number, z: number, dx: number, dz: number): boolean {
  for (let far = 0; far < SIGHT; far += STEP) if (isHouse(x + dx * far, z + dz * far)) return true;
  return false;
}

describe("given the open world with the city that is drawn round it", () => {
  // mutation: sed -i 's/^  const rows = \[\.\.\.outer.flatMap((plan) => \[rowOfFace(plan, "north"), rowOfFace(plan, "south")\]), \.\.\.closing.rows\];/  const rows = [];/' src/game/world/openworld/openworld-outskirts.ts
  it("when the outskirts are placed, then every piece of them stands past the play area's walls, and houses are among them", () => {
    expect(beyond.filter((prop) => prop.prefab === PREFAB.buildingShell).length, "houses").toBeGreaterThan(lots.outer.length);
    const inside = beyond.filter((prop) => Math.abs(prop.x) < halfX && Math.abs(prop.z) < halfZ);
    expect(inside.map((prop) => `${prop.prefab} at ${prop.x}, ${prop.z}`)).toEqual([]);
  });

  // mutation: sed -i 's/^  const grounds = \[\(.*\), \.\.\.closing.grounds\];/  const grounds = [\1];/' src/game/world/openworld/openworld-outskirts.ts
  it("when somebody looks out along any street from the city's last junctions, then the look ends against houses, not on the plain", () => {
    const open: string[] = [];
    for (const way of [-1, 1]) {
      for (const x of streetX) if (!meetsHouses(x, way * halfZ, 0, way)) open.push(`x ${x}, z ${way * halfZ}`);
      for (const z of streetZ) if (!meetsHouses(way * halfX, z, way, 0)) open.push(`x ${way * halfX}, z ${z}`);
    }
    expect(open).toEqual([]);
  });

  it("when the course is read for driving, then none of the streets past it is a road of the course", () => {
    expect(track.beyond.length, "control: streets are drawn past it").toBeGreaterThan(streetX.length + streetZ.length);
    expect(track.paths().filter((path) => track.beyond.includes(path))).toHaveLength(0);
  });

  // mutation: sed -i 's/!slabPoints(prop).some(onStreet)/true/' src/game/world/placements.ts
  it("when a street leaves the city, then the sidewalk it crosses is open there and the rest of the paving stays", () => {
    const { drawn } = placeCourse(track);
    const open = openToBeyond(track, drawn);
    const paving = drawn.filter((prop) => prop.prefab === PREFAB.sidewalk);
    const kept = new Set(open);
    const taken = paving.filter((slab) => !kept.has(slab));
    const [street] = track.beyond;
    must(street, "a street past the course");
    expect(taken.some((slab) => hypot2(slab.x - street.x[0]!, slab.z - street.z[0]!) < SIGHT), "a slab taken").toBe(true);
    expect(taken.length / paving.length, "share of the paving taken").toBeLessThan(0.2);
    expect(open.length, "nothing but paving is taken").toBe(drawn.length - taken.length);
  });
});
