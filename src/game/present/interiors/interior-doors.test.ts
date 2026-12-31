import * as THREE from "three";
import { describe, expect, it } from "vitest";
import { hypot2 } from "../../kernel/physics-core.js";
import { mulberry32 } from "../../world/placements.ts";
import { BACK_DOOR } from "../../world/openworld/interior-kinds.ts";
import { DOOR_FACE, interiorDoors, type DoorLeaf } from "../../world/openworld/interior-plan.ts";
import { layOutLots } from "../../world/openworld/openworld-lots.ts";
import { DOOR_RANGE, DOOR_REACH, DOOR_SWING_SECONDS } from "./interior-constants.ts";
import { DoorSet, type DoorOpeners } from "./interior-doors.ts";
import { FRAME_HZ } from "../../kernel/constants.ts";
import { EFFECT } from "../effect-synth.ts";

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
    const [mesh, frame] = ["door-leaves", "door-frames"].map((name) => doors.group.getObjectByName(name));
    if (!(mesh instanceof THREE.InstancedMesh) || !(frame instanceof THREE.InstancedMesh)) throw new Error("no leaves or no frames drawn");
    expect([mesh.count, frame.count], "a street leaf and a back leaf, and the frame's three boxes").toEqual([2, 3]);
    const matrix = new THREE.Matrix4();
    /** Box `at` of `mesh`'s bounds: across the back door from its middle, up from its floor and out of its wall (m). */
    const boundsOf = (mesh: THREE.InstancedMesh, at: number): THREE.Box3 => {
      mesh.getMatrixAt(at, matrix);
      const bounds = new THREE.Box3();
      for (const corner of [0, 1, 2, 3, 4, 5, 6, 7]) {
        const point = new THREE.Vector3((corner & 1) - 0.5, ((corner >> 1) & 1) - 0.5, (corner >> 2) - 0.5).applyMatrix4(matrix);
        bounds.expandByPoint(new THREE.Vector3((point.x - back.x) * back.closedX + (point.z - back.z) * back.closedZ, point.y - back.floorY, -(point.x - back.x) * back.openX - (point.z - back.z) * back.openZ));
      }
      return bounds;
    };
    const leaf = boundsOf(mesh, leaves.indexOf(back));
    const [left, right, over] = [0, 1, 2].map((at) => boundsOf(frame, at)) as [THREE.Box3, THREE.Box3, THREE.Box3];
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

/** What is heard of a door at (0, 0), locked or not, as the player walks to each `stops` in turn (m from it) and stands there for a second. */
function heardAt(stops: readonly number[], locked: boolean, eyeX = 0): number[] {
  const doors = new DoorSet([leafAt(0, 0)]);
  doors.setLocked(0, locked);
  const heard: number[] = [];
  const walker = { x: 0, z: 0 };
  const openers: DoorOpeners = { poses: null, walker, others: [], closed: null, sounds: { cityEffect: (kind) => void heard.push(kind) } };
  for (const stop of stops) {
    walker.z = stop;
    for (let frame = 0; frame < FRAME_HZ; frame++) doors.update(eyeX, 0, 1 / FRAME_HZ, openers);
  }
  doors.dispose();
  return heard;
}

describe("given the door of a house or a shop, and the player on foot", () => {
  it("when he goes in and on, then its latch is heard once and, behind him, the door falling shut", () => {
    expect(heardAt([5, 0.5], false).join(), "as he comes").toBe(`${EFFECT.latch}`);
    expect(heardAt([5, 0.5, 0.2, 5], false).join(), "once he is past").toBe(`${EFFECT.latch},${EFFECT.doorShut}`);
  });

  it("when it is locked, then he is heard to try its handle once each time he comes up to it, and not as he walks by", () => {
    expect(heardAt([5, 0.5, 0.4], true).join(), "up against it").toBe(`${EFFECT.rattle}`);
    expect(heardAt([5, 0.5, 5, 0.5], true), "and back again").toHaveLength(2);
    expect(heardAt([5, 1, 5], true), "past it on the sidewalk").toHaveLength(0);
  });

  it("when it is out of the range doors move in, then nothing of it is heard", () => {
    expect(heardAt([5, 0.5, 5], false, DOOR_RANGE + 1)).toHaveLength(0);
  });
});

describe("given the doors of a school", () => {
  // mutation: sed -i 's/^      metal: face === DOOR_FACE.street \&\& METAL_DOORS.includes(plan.kind),/      metal: false,/' src/game/world/openworld/interior-plan.ts
  it("when they are drawn, then each street door has a frame of three boxes on its glass front", () => {
    const leaves = interiorDoors(layOutLots().places.find((place) => place.interior === "school")!);
    const street = leaves.filter((leaf) => leaf.face === DOOR_FACE.street);
    const doors = new DoorSet(leaves);
    const frame = doors.group.getObjectByName("door-frames");
    if (!(frame instanceof THREE.InstancedMesh)) throw new Error("no frames drawn");
    expect(street.length, "street doors").toBeGreaterThan(0);
    expect(frame.count).toBe(3 * leaves.length);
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
