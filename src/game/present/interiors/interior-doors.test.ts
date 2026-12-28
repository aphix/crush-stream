import * as THREE from "three";
import { describe, expect, it } from "vitest";
import { hypot2 } from "../../kernel/physics-core.js";
import { mulberry32 } from "../../world/placements.ts";
import { BACK_DOOR } from "../../world/openworld/interior-kinds.ts";
import { DOOR_FACE, interiorDoors, type DoorLeaf } from "../../world/openworld/interior-plan.ts";
import { layOutLots } from "../../world/openworld/openworld-lots.ts";
import { DOOR_RANGE, DOOR_REACH, DOOR_SWING_SECONDS } from "./interior-constants.ts";
import { DoorSet, type DoorOpeners } from "./interior-doors.ts";

const LEAVES = 400;
const SPAN = 220;
const PEOPLE = 90;

/** A leaf standing at (x, z), its hinge and swing as a plain door's. */
const leafAt = (x: number, z: number): DoorLeaf => ({ hingeX: x, hingeZ: z, floorY: 0, closedX: 1, closedZ: 0, openX: 0, openZ: 1, width: 1, height: 2, x, z, face: DOOR_FACE.street, boxX: x, boxZ: z, vestibule: { x0: x, x1: x, z0: z, z1: z, y0: 0, y1: 0 } });

describe("given the doors of a house with a back door", () => {
  // mutation: sed -i 's/^    for (const \[at, leaf\] of framed.entries()) this.placeFrame/    for (const [at, leaf] of [].entries()) this.placeFrame/' src/game/present/interiors/interior-doors.ts
  it("when they are drawn, then the back one stands shut just outside its wall in a frame of three boxes that closes the gaps round it, and the street one has none", () => {
    const home = layOutLots().places.find((place) => place.backDoor === true)!;
    const leaves = interiorDoors(home);
    const back = leaves.find((leaf) => leaf.face === DOOR_FACE.back)!;
    const doors = new DoorSet(leaves);
    const mesh = doors.group.getObjectByName("door-leaves");
    if (!(mesh instanceof THREE.InstancedMesh)) throw new Error("no leaves drawn");
    expect(mesh.count, "a street leaf, a back leaf and the frame's three boxes").toBe(5);
    const matrix = new THREE.Matrix4();
    /** The box `at`'s bounds: across the back door from its middle, up from its floor and out of its wall (m). */
    const boundsOf = (at: number): THREE.Box3 => {
      mesh.getMatrixAt(at, matrix);
      const bounds = new THREE.Box3();
      for (const corner of [0, 1, 2, 3, 4, 5, 6, 7]) {
        const point = new THREE.Vector3((corner & 1) - 0.5, ((corner >> 1) & 1) - 0.5, (corner >> 2) - 0.5).applyMatrix4(matrix);
        bounds.expandByPoint(new THREE.Vector3((point.x - back.x) * back.closedX + (point.z - back.z) * back.closedZ, point.y - back.floorY, -(point.x - back.x) * back.openX - (point.z - back.z) * back.openZ));
      }
      return bounds;
    };
    const leaf = boundsOf(leaves.indexOf(back));
    const [left, right, over] = [2, 3, 4].map(boundsOf) as [THREE.Box3, THREE.Box3, THREE.Box3];
    expect(leaf.min.z, "the leaf stands clear of the wall (m)").toBeGreaterThan(0);
    expect(left.max.x, "the left jamb meets the leaf (m)").toBeCloseTo(leaf.min.x, 5);
    expect(left.min.x, "and reaches past the doorway (m)").toBeLessThan(-BACK_DOOR.width / 2);
    expect(right.min.x, "the right jamb meets it (m)").toBeCloseTo(leaf.max.x, 5);
    expect(right.max.x, "and reaches past the doorway (m)").toBeGreaterThan(BACK_DOOR.width / 2);
    expect(over.min.y, "the lintel meets its top (m)").toBeCloseTo(leaf.max.y, 5);
    expect(over.max.y, "and reaches over the doorway (m)").toBeGreaterThan(BACK_DOOR.top);
    doors.dispose();
  });
});

describe("given doors over a city, and people, figures and a walker standing about it", () => {
  it("when the doors swing for a whole swing's time, then exactly the doors in range with someone within reach of them stand open", () => {
    const random = mulberry32(5);
    const leaves = Array.from({ length: LEAVES }, () => leafAt((random() - 0.5) * SPAN, (random() - 0.5) * SPAN));
    // A third of the people and figures stand at a door, within a hair of its reach, the rest anywhere.
    const spot = (): [number, number] => {
      if (random() < 0.33) {
        const leaf = leaves[Math.floor(random() * LEAVES)]!;
        const angle = random() * 2 * Math.PI;
        const away = DOOR_REACH * (0.9 + 0.2 * random());
        return [leaf.x + away * Math.cos(angle), leaf.z + away * Math.sin(angle)];
      }
      return [(random() - 0.5) * SPAN, (random() - 0.5) * SPAN];
    };
    const people = Array.from({ length: PEOPLE }, spot);
    const figures = Array.from({ length: 6 }, spot);
    const [walkerX, walkerZ] = spot();
    const set = (points: [number, number][]) => ({ count: points.length, x: Float64Array.from(points, (p) => p[0]), z: Float64Array.from(points, (p) => p[1]), shown: new Uint8Array(points.length).fill(1), look: new Uint32Array(points.length) });
    const openers: DoorOpeners = { poses: set(people), walker: { x: walkerX, z: walkerZ }, others: [set(figures)], closed: null };
    const doors = new DoorSet(leaves);
    doors.update(0, 0, DOOR_SWING_SECONDS * 2, openers);
    const everyone = [...people, ...figures, [walkerX, walkerZ]];
    let open = 0;
    for (let door = 0; door < LEAVES; door++) {
      const leaf = leaves[door]!;
      const expected = hypot2(leaf.x, leaf.z) <= DOOR_RANGE && everyone.some(([x, z]) => hypot2(x! - leaf.x, z! - leaf.z) <= DOOR_REACH);
      expect(doors.isOpen(door), `door ${door}`).toBe(expected);
      if (expected) open++;
    }
    expect(open, "doors open").toBeGreaterThan(10);
  });
});
