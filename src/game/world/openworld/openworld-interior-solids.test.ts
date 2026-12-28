import { beforeAll, describe, expect, it } from "vitest";
import { detCos, detSin } from "../../kernel/physics-core.js";
import { stubBrowser } from "../../engine/engine-headless.test-util.ts";
import { makePrefabMaterials, prefabParts, raceTextures } from "../../present/prefabs.ts";
import type { PrefabMaterials } from "../../present/prefab-pieces.ts";
import { PREFABS } from "../catalog.ts";
import { PREFAB } from "../constants.ts";
import { BACK_DOOR, SIDE_DOOR_MARK, SIDE_DOORWAY, sideDoorAcross, streetDoorways } from "./interior-kinds.ts";
import { drawnHalf } from "./openworld-facade-solids.ts";
import { openWorldCourse } from "./openworld-course.ts";
import { interiorEnvelope } from "./interior-plan.ts";
import { interiorEnvelopeProps } from "./openworld-interior-solids.ts";
import { layOutLots } from "./openworld-lots.ts";
import { roofsOf } from "./openworld-roofs.ts";

const lots = layOutLots();
const props = openWorldCourse(lots).props!;
const envelope = interiorEnvelopeProps(lots);
/** The street wall on each side of a doorway, its own party walls and the back wall (in two where it has a door): neighbours of another height share none. */
const PIECES_PER_PLACE = 6;
const furnished = lots.places.slice(0, lots.backdropStart).filter((place) => place.interior !== undefined && place.host === undefined);

/** Whether (x, z) lies inside an envelope piece: size [thickness, height, length], its length along z turned by the yaw. */
function walled(x: number, z: number): boolean {
  return envelope.some((prop) => {
    const [thickness, , length] = prop.size!;
    const yaw = prop.yaw ?? 0;
    const dx = x - prop.x;
    const dz = z - prop.z;
    return Math.abs(dx * detCos(yaw) - dz * detSin(yaw)) < thickness / 2 && Math.abs(dx * detSin(yaw) + dz * detCos(yaw)) < length / 2;
  });
}

/** The point `across` m along the place's front from its middle and `deep` m in from its drawn street face. */
function inside(place: (typeof furnished)[number], across: number, deep: number): { x: number; z: number } {
  const front = drawnHalf(place.depth) - deep;
  return { x: place.x + front * detCos(place.yaw) + across * detSin(place.yaw), z: place.z - front * detSin(place.yaw) + across * detCos(place.yaw) };
}

describe("given the open world's course on the real programme", () => {
  let materials: PrefabMaterials;
  beforeAll(() => {
    stubBrowser();
    materials = makePrefabMaterials(raceTextures());
  });

  it("when its buildings are read, then every place with an interior stands in a drawn-only shell and every other building is the solid prop", () => {
    const shells = props.filter((prop) => prop.prefab === PREFAB.buildingShell);
    const solid = props.filter((prop) => prop.prefab === PREFAB.building);
    expect(shells.length, "enterable buildings").toBe(furnished.length);
    for (const place of furnished) expect(shells.some((shell) => Math.abs(shell.x - place.x) < 1e-6 && Math.abs(shell.z - place.z) < 1e-6 && shell.style === `${place.style}${place.sideDoor === true ? SIDE_DOOR_MARK : ""}`), `${place.name} in a shell`).toBe(true);
    expect(solid.length, "solid buildings: the shops with no interior").toBe(lots.buildings.length - furnished.length);
    expect(PREFABS[PREFAB.buildingShell].body, "what a shell is").toBe("none");
    expect(PREFABS[PREFAB.buildingShell].collider.length, "a shell's colliders").toBe(0);
  });

  it("when a shell is drawn, then it is drawn exactly as a building of its style is", () => {
    const [shell] = prefabParts(PREFAB.buildingShell, materials, "coffee");
    const [building] = prefabParts(PREFAB.building, materials, "coffee");
    expect(shell!.geometry.getAttribute("position").count, "vertices").toBe(building!.geometry.getAttribute("position").count);
    expect(shell!.material, "material").toBe(building!.material);
  });

  // mutation: sed -i 's/ || !wall.shell || isStripWall(wall)) continue;/ || !wall.shell) continue;/' src/game/world/openworld/interior-plan.ts
  it("when each building's envelope is laid on its plan, then every piece is one of its outer walls: none stands between them, where it would shut a room off up to the roof", () => {
    /** The outer walls reach no further in from the drawn faces than this (m). */
    const WALLS = 0.4;
    const within: string[] = [];
    for (const place of furnished) {
      const alongX = Math.abs(detCos(place.yaw)) > 0.5;
      const halfX = drawnHalf(alongX ? place.depth : place.width) - WALLS;
      const halfZ = drawnHalf(alongX ? place.width : place.depth) - WALLS;
      const columns = interiorEnvelope(place);
      expect(columns.length, `${place.name}: pieces`).toBeGreaterThanOrEqual(5);
      for (const column of columns) {
        if (column.x1 > place.x - halfX && column.x0 < place.x + halfX && column.z1 > place.z - halfZ && column.z0 < place.z + halfZ) within.push(`${place.name} at ${column.x0.toFixed(2)}..${column.x1.toFixed(2)}, ${column.z0.toFixed(2)}..${column.z1.toFixed(2)}`);
      }
    }
    expect(within.slice(0, 3).join("; "), "pieces inside a building").toBe("");
  });

  it("when the street face of each interior is swept at body width, then it is walled everywhere but in the doorways, which are open for a walker", () => {
    for (const place of furnished) {
      const doors = streetDoorways(place.interior!, place.width).map((opening) => ({ centre: opening.centre, half: opening.width / 2 }));
      if (place.sideDoor === true) doors.push({ centre: sideDoorAcross(place.width), half: SIDE_DOORWAY.width / 2 });
      const wrong: string[] = [];
      for (let across = -drawnHalf(place.width) + 0.1; across < drawnHalf(place.width) - 0.1; across += 0.1) {
        const open = doors.some((door) => Math.abs(across - door.centre) < door.half - 0.02);
        const shut = !doors.some((door) => Math.abs(across - door.centre) < door.half + 0.02);
        const point = inside(place, across, 0.17);
        if (open && walled(point.x, point.z)) wrong.push(`${across.toFixed(1)} walled in a doorway`);
        if (shut && !walled(point.x, point.z)) wrong.push(`${across.toFixed(1)} open in a wall`);
      }
      expect(wrong.slice(0, 3).join("; "), `${place.name} street face`).toBe("");
    }
  });

  it("when the back of each interior is probed, then it is walled at the middle but where a house has its back door, and beside that door; and every envelope piece reaches into the slab of the roof it stands under and not through it", () => {
    const tops = roofsOf(lots).map((roof) => roof.top);
    const loose = envelope.filter((prop) => !tops.some((top) => prop.size![1] < top && prop.size![1] > PREFABS[PREFAB.roofSlab].collider[0]!.y0! * top));
    expect(loose.length, "envelope pieces that end in no roof").toBe(0);
    expect(PREFABS[PREFAB.invisibleWall].body, "what a car meets").toBe("solid");
    for (const place of furnished) {
      const deep = 2 * drawnHalf(place.depth) - 0.17;
      const back = inside(place, BACK_DOOR.centre, deep);
      expect(walled(back.x, back.z), `${place.name} back wall`).toBe(place.backDoor !== true);
      const beside = inside(place, BACK_DOOR.centre + BACK_DOOR.width / 2 + 0.1, deep);
      expect(walled(beside.x, beside.z), `${place.name} back wall beside its door`).toBe(true);
    }
  });

  it("when the envelope of every interior is counted, then a house costs a few pieces (its street wall either side of the door, its party walls and its back wall), not one per wall of every room", () => {
    expect(envelope.length, "envelope pieces").toBeLessThanOrEqual(furnished.length * PIECES_PER_PLACE);
  });
});
