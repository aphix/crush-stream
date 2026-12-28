import * as THREE from "three";
import { describe, expect, it } from "vitest";
import { layOutLots } from "../../world/openworld/openworld-lots.ts";
import { CellDoors } from "./cell-doors.ts";
import { DOOR_SWING_SECONDS } from "./interior-constants.ts";

const cells = layOutLots().places.find((place) => place.cells !== undefined)!.cells!;
const { hingeX, hingeZ } = cells[0]!.door;
/** The middle of leaf `at` as it is drawn. */
function leafMiddle(doors: CellDoors, at: number): THREE.Vector3 {
  const matrix = new THREE.Matrix4();
  doors.mesh.getMatrixAt(at, matrix);
  return new THREE.Vector3(cells[at]!.door.width / 2, 0, 0).applyMatrix4(matrix);
}

describe("given the barred doors of the holding cells", () => {
  // mutation: sed -i 's/^    return this.cells.filter((_, at) => this.openness\[at\] === 0).map/    return this.cells.map/' src/game/present/interiors/cell-doors.ts
  it("when one is opened and shut again, then it swings into the station's room, and is solid only while it is quite shut", () => {
    const doors = new CellDoors(cells);
    const { shut, openX, openZ } = cells[1]!.door;
    expect(doors.solids().length, "all shut and solid").toBe(cells.length);
    const closed = leafMiddle(doors, 1);
    expect(closed.x, "the shut leaf is in its doorway: x").toBeCloseTo((shut.x0 + shut.x1) / 2, 1);
    expect(closed.z, "the shut leaf is in its doorway: z").toBeCloseTo((shut.z0 + shut.z1) / 2, 1);

    const open = Uint8Array.of(0, 1, 0);
    expect(doors.update(hingeX, hingeZ, DOOR_SWING_SECONDS / 4, open), "the physics hears that it opens").toBe(true);
    expect(doors.solids(), "ajar").not.toContain(shut);
    expect(doors.update(hingeX, hingeZ, DOOR_SWING_SECONDS, open), "nothing new for the physics").toBe(false);
    const swung = leafMiddle(doors, 1).sub(closed);
    expect(swung.x * openX + swung.z * openZ, "into the room (m)").toBeGreaterThan(0.3);

    expect(doors.update(hingeX, hingeZ, DOOR_SWING_SECONDS / 2, null), "half shut").toBe(false);
    expect(doors.update(hingeX, hingeZ, DOOR_SWING_SECONDS, null), "the physics hears that it is shut").toBe(true);
    expect(doors.solids(), "shut").toContain(shut);
    doors.dispose();
  });
});
