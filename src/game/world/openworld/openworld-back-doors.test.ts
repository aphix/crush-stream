import { describe, expect, it } from "vitest";
import { detCos, detSin } from "../../kernel/physics-core.js";
import { colliderGap, placeProps, propColliders, type PropCollider } from "../placements.ts";
import { parseTrack } from "../track-schema.ts";
import { Track } from "../track.ts";
import { BACK_DOOR, ROWHOME_FLOOR_Y } from "./interior-kinds.ts";
import { DOOR_FACE, interiorDoors, interiorSolids, type InteriorSolid } from "./interior-plan.ts";
import { openWorldCourse } from "./openworld-course.ts";
import { DOOR, drawnHalf, STOOP } from "./openworld-facade-solids.ts";
import { layOutLots } from "./openworld-lots.ts";
import { streetReach } from "./street-reach.test-util.ts";
import type { Place } from "./walk-graph.ts";

/** Every back door of the city: a house has one that works, or its back wall is whole. */

const lots = layOutLots();
const placed = placeProps(new Track(parseTrack(openWorldCourse(lots))));
const solids = propColliders(placed);
const homes = lots.places.slice(0, lots.backdropStart).filter((place) => place.interior === "rowhome");
const withDoor = homes.filter((home) => home.backDoor === true);
const without = homes.filter((home) => home.backDoor !== true);
/** Half a walker's width (m). */
const BODY = 0.3;

/** The point `out` m out of the house's drawn back wall and `across` m from its middle. */
function behind(home: Place, out: number, across: number = BACK_DOOR.centre): { x: number; z: number } {
  const back = drawnHalf(home.depth) + out;
  return { x: home.x - back * detCos(home.yaw) + across * detSin(home.yaw), z: home.z + back * detSin(home.yaw) + across * detCos(home.yaw) };
}

const isSteps = (solid: PropCollider): boolean => placed[solid.index]!.stairs === true || Math.abs(solid.top - STOOP.sill) < 1e-9;

/** The solids of the course within half a walker of a point at chest height over the ground floor, but for steps. */
function metAt(point: { x: number; z: number }): PropCollider[] {
  return solids.filter((solid) => solid.body === "solid" && solid.top > ROWHOME_FLOOR_Y + 1 && solid.base < ROWHOME_FLOOR_Y + 1 && !isSteps(solid) && colliderGap(solid, point.x, point.z) < BODY);
}

/** How high (m) the steps under a point are, 0 where there are none. */
const stepsAt = (point: { x: number; z: number }): number => Math.max(0, ...solids.filter((solid) => isSteps(solid) && colliderGap(solid, point.x, point.z) === 0).map((solid) => solid.top));

/** Whether a solid of the house's inside stands at chest height at a point. */
const roomBlocks = (rooms: readonly InteriorSolid[], { x, z }: { x: number; z: number }): boolean => rooms.some((solid) => x > solid.x0 && x < solid.x1 && z > solid.z0 && z < solid.z1 && solid.y0 < ROWHOME_FLOOR_Y + 1 && solid.y1 > ROWHOME_FLOOR_Y + 1);

describe("given every rowhome of the city that has a back door", () => {
  // mutation: sed -i 's/openings: wall.openings.filter/openings: wall.fixed > plan.depth \/ 2 ? [] : wall.openings.filter/' src/game/world/openworld/interior-plan.ts
  it("when a walker goes from its kitchen straight out through the door to the foot of its steps, then no wall is in his way, inside or out", () => {
    expect(withDoor.length, "houses with a back door").toBeGreaterThan(100);
    const stopped: string[] = [];
    for (const home of withDoor) {
      const rooms = interiorSolids(home);
      for (let out = -1; out < STOOP.run + 0.5; out += 0.1) {
        const point = behind(home, out);
        if (roomBlocks(rooms, point) || metAt(point).length > 0) stopped.push(`${home.name} ${out.toFixed(1)} m out`);
      }
    }
    expect(stopped.slice(0, 3).join("; "), "stopped at").toBe("");
  });

  // mutation: sed -i 's/, ...backFrontages(places).flatMap(stoopSolidsOf)\];/];/' src/game/world/openworld/openworld-facade-solids.ts
  it("when the ground under him is read, then a landing as high as the kitchen's floor stands at the door, with the front stoop's steps down to the yard", () => {
    const wrong: string[] = [];
    for (const home of withDoor) {
      const landing = stepsAt(behind(home, STOOP.landing / 2));
      const flight = stepsAt(behind(home, (STOOP.landing + STOOP.run) / 2));
      if (Math.abs(landing - ROWHOME_FLOOR_Y) > 1e-6 || Math.abs(flight - (STOOP.sill - STOOP.rise)) > 1e-6 || stepsAt(behind(home, STOOP.run + 0.1)) !== 0) wrong.push(`${home.name}: landing ${landing}, flight ${flight}`);
    }
    expect(DOOR.sill, "the front door's sill (m)").toBeCloseTo(ROWHOME_FLOOR_Y, 9);
    expect(wrong.slice(0, 3).join("; "), "steps").toBe("");
  });

  // mutation: sed -i 's/...(ell === 0 ? { backDoor: true } : { wing: detSin(lot.yaw) \* ell > 0 ? 1 : -1 })/backDoor: true/' src/game/world/openworld/openworld-lots.ts
  it("when he walks on from the foot of the steps, then he comes to a street without climbing or jumping anything: no yard is a trap", () => {
    const reach = streetReach(lots.geometry, solids);
    const shutIn = withDoor.filter((home) => {
      const foot = behind(home, STOOP.run + 0.5);
      return !reach(foot.x, foot.z);
    });
    const kitchen = behind(withDoor[0]!, -4);
    expect(reach(kitchen.x, kitchen.z), "control: a room's middle is not on the way").toBe(false);
    expect(shutIn.slice(0, 3).map((home) => home.name).join("; "), "yards with no way out").toBe("");
  });
});

describe("given every rowhome with its own rear wing against the back wall", () => {
  // mutation: sed -i 's/(ground \&\& this.backDoor ? \[BACK_DOOR\] : \[\])/(ground \&\& this.kind === "rowhome" ? [BACK_DOOR] : [])/' src/game/world/openworld/interior-draft.ts
  it("when its back wall is read, then it has no door leaf and no doorway, inside or out, and no steps", () => {
    expect(without.length, "houses with a wing in the way").toBeGreaterThan(50);
    const wrong: string[] = [];
    for (const home of without) {
      if (interiorDoors(home).some((door) => door.face === DOOR_FACE.back)) wrong.push(`${home.name}: a leaf`);
      if (!roomBlocks(interiorSolids(home), behind(home, -0.1))) wrong.push(`${home.name}: a doorway inside`);
      if (metAt(behind(home, -0.1)).length === 0) wrong.push(`${home.name}: a doorway in the wall`);
      if (stepsAt(behind(home, STOOP.landing / 2)) === STOOP.sill) wrong.push(`${home.name}: steps`);
    }
    expect(wrong.slice(0, 3).join("; "), "back walls").toBe("");
  });

  it("when the ground behind that wall is read, then a building stands where the steps would be: that is why it has none (guard)", () => {
    const free = without.filter((home) => metAt(behind(home, 1)).length === 0);
    expect(free.slice(0, 3).map((home) => home.name).join("; "), "houses with room for a back door").toBe("");
  });
});
