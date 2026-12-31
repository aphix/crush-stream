import * as THREE from "three";
import { afterEach, describe, expect, it } from "vitest";
import "../kernel/rapier-node.test-util.ts";
import { LITTER, LitterTable, PIECE } from "../ai/civilians/litter-table.ts";
import { FRAME_HZ } from "../kernel/constants.ts";
import { PREFABS } from "../world/catalog.ts";
import { PREFAB } from "../world/constants.ts";
import { setGround } from "../world/ground.ts";
import type { Placed } from "../world/placements.ts";
import { DrawnFloor } from "./civilian-pose.ts";
import { driverLook } from "./driver-look.ts";
import type { RagdollSystem } from "./engine-ragdoll.ts";
import { LitterArt } from "./litter-art.ts";
import { plainMaterials } from "./prefab-materials.test-util.ts";
import { PropTumble } from "./prop-tumble.ts";
import { PARTS } from "./ragdoll-body.ts";
import { flatSystem } from "./ragdoll-throws.test-util.ts";
import { WALKER_SLOT } from "./ragdoll-pool.ts";
import { setDrawnStreet } from "./street-lift.ts";
import { ROAD_LIFT } from "./track-mesh.ts";
import { HOVER } from "./walker-rocker.ts";

const [, SLAB] = PREFABS[PREFAB.sidewalk].size;
/** A road 10 m wide along z, a sidewalk 4.8 m wide from its edge at x = 5, and flat ground beyond. */
const slab: Placed = { prefab: PREFAB.sidewalk, x: 7.4, y: 0, z: 0, yaw: 0, sx: 2, sy: 1, sz: 4 };
const floor = new DrawnFloor([slab], { halfX: 20, halfZ: 20, streetX: [0], streetZ: [], carriageway: 10 });
const ON = { slab: 7.4, road: 0, grass: 60 } as const;

let system: RagdollSystem | null = null;
afterEach(() => {
  system?.dispose();
  system = null;
  setGround(null);
  setDrawnStreet(null);
});

/** Somebody on his feet at x, after a second. */
async function standing(x: number): Promise<RagdollSystem> {
  const sys = (system = await flatSystem());
  sys.drawnFloor = floor;
  sys.startWalker(new THREE.Vector3(x, 0, 0), 0, { cop: false, look: driverLook(0, 0) });
  run(sys, 1);
  return sys;
}

function run(sys: RagdollSystem, seconds: number): void {
  for (let f = 0; f < Math.round(seconds * FRAME_HZ); f++) sys.update(1 / FRAME_HZ, [], true, true, null);
}

/** The lowest corner of `parts` of the walker as drawn. */
function lowest(sys: RagdollSystem, parts = PARTS.map((_, k) => k)): number {
  const [at, turn, half] = [new THREE.Vector3(), new THREE.Quaternion(), new THREE.Vector3()];
  let low = Infinity;
  for (const k of parts) {
    sys.pickMesh.partPose(WALKER_SLOT, k, at, turn);
    sys.pickMesh.partHalf(WALKER_SLOT, k, half);
    for (let corner = 0; corner < 8; corner++) low = Math.min(low, new THREE.Vector3(corner & 1 ? half.x : -half.x, corner & 2 ? half.y : -half.y, corner & 4 ? half.z : -half.z).applyQuaternion(turn).add(at).y);
  }
  return low;
}

describe("given somebody with a body of his own in the city's street", () => {
  it("when he stands on the sidewalk, then his soles, held over the ground, are drawn on its top; on the road, on the road's; on the grass, on the ground", async () => {
    const onSlab = await standing(ON.slab);
    expect(onSlab.pickMesh.raised(WALKER_SLOT), "on the sidewalk").toBeCloseTo(SLAB - HOVER, 4);
    onSlab.dispose();
    const onRoad = await standing(ON.road);
    expect(onRoad.pickMesh.raised(WALKER_SLOT), "on the road").toBeCloseTo(ROAD_LIFT - HOVER, 4);
    onRoad.dispose();
    const onGrass = await standing(ON.grass);
    expect(onGrass.pickMesh.raised(WALKER_SLOT), "on the grass").toBeCloseTo(-HOVER, 4);
  });

  it("when he is on a floor a tread or more over the street, then he is drawn with his soles on that floor", async () => {
    const sys = await standing(ON.slab);
    sys.walker.floor.level = 0.18;
    const torso = sys["dolls"][WALKER_SLOT]!;
    torso.cur[1] = torso.cur[1]! + 0.18;
    sys["draw"](WALKER_SLOT, torso);
    expect(sys.pickMesh.raised(WALKER_SLOT)).toBeCloseTo(-HOVER, 4);
  });

  it("when he is knocked down on the sidewalk, then nothing of him is drawn under its top as he lies, and he never jumps by over 2 cm on his way there", async () => {
    const sys = await standing(ON.slab);
    sys.strikeWalker(WALKER_SLOT, new THREE.Vector3(ON.slab, 1.2, 0), new THREE.Vector3(0, 0.2, 1).normalize(), 4);
    let was = sys.pickMesh.raised(WALKER_SLOT);
    let jump = 0;
    for (let f = 0; f < 3 * FRAME_HZ; f++) {
      run(sys, 1 / FRAME_HZ);
      const now = sys.pickMesh.raised(WALKER_SLOT);
      jump = Math.max(jump, Math.abs(now - was));
      was = now;
    }
    expect(sys.walker.state, "control: he is down").not.toBe("stand");
    expect(lowest(sys), "his lowest corner as drawn").toBeGreaterThan(SLAB - 0.02);
    expect(jump, "the most his picture moved against his body in a frame (m)").toBeLessThan(0.02);
  });

  it("when what is drawn of him is asked for, then his hand, and where a ray meets him, are as much higher; his body in the ragdolls' world is not", async () => {
    const sys = await standing(ON.slab);
    const mesh = sys.pickMesh;
    const up = mesh.raised(WALKER_SLOT);
    expect(up, "control: he is drawn up").toBeGreaterThan(0.01);
    const hand = (): number => mesh.partPoint(WALKER_SLOT, 3, new THREE.Vector3(), new THREE.Vector3()).y;
    const ray = new THREE.Raycaster(new THREE.Vector3(ON.slab, 3, 0), new THREE.Vector3(0, -1, 0));
    const crown = (): number => ray.intersectObject(mesh, false)[0]!.point.y;
    const drawn = [hand(), crown()];
    const own = sys["dolls"][WALKER_SLOT]!.bodies[0]!.translation().y;
    mesh.lift(WALKER_SLOT, 0);
    expect(drawn[0]! - hand(), "his hand").toBeCloseTo(up, 5);
    expect(drawn[1]! - crown(), "the crown of his head").toBeCloseTo(up, 5);
    expect(sys["dolls"][WALKER_SLOT]!.bodies[0]!.translation().y, "his body").toBe(own);
  });
});

describe("given a litter bin that stands on the sidewalk, its foot on the ground under the slab", () => {
  const bin: Placed = { prefab: PREFAB.litterBin, x: ON.slab, y: 0, z: 0, yaw: 0, sx: 1, sy: 1, sz: 1 };
  const [, height, depth] = PREFABS[PREFAB.litterBin].size;
  const UPRIGHT = new THREE.Quaternion();
  const LYING = new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(1, 0, 0), Math.PI / 2);

  /** The bin drawn with its foot at `base`, turned `q`: how much higher (m) than that it is. */
  function raisedBy(base: THREE.Vector3, q: THREE.Quaternion): number {
    const tumble = new PropTumble([bin], plainMaterials(new THREE.MeshBasicMaterial()), () => {});
    tumble.standOn(floor);
    tumble.place(0, base, q);
    return tumble["meshes"][0]![0]!.instanceMatrix.array[13]! - base.y;
  }

  it("when it is knocked, then it comes up to the sidewalk's top as it leaves its spot, not at the knock", () => {
    const at = (z: number): number => raisedBy(new THREE.Vector3(ON.slab, 0, z), UPRIGHT);
    expect(at(0), "on its spot").toBe(0);
    expect(at(0.05), "5 cm off it").toBeCloseTo(SLAB / 5, 4);
    expect(at(0.5), "half a metre off it").toBeCloseTo(SLAB, 4);
  });

  it("when it lies, there or on the road, then it lies on what is drawn there; in the air it is where it flies", () => {
    expect(raisedBy(new THREE.Vector3(ON.slab, depth / 2, -height / 2), LYING), "on the sidewalk").toBeCloseTo(SLAB, 4);
    expect(raisedBy(new THREE.Vector3(ON.road, depth / 2, -height / 2), LYING), "on the road").toBeLessThan(SLAB / 2);
    expect(raisedBy(new THREE.Vector3(ON.slab, 1, 0), LYING), "a metre up").toBe(0);
  });
});

describe("given a bicycle at its rack on the sidewalk", () => {
  it("when it stands there, and as it is knocked, then its wheels are on the slab, not in it; a bolted bin's foot stays in", () => {
    const at = (prefab: Placed["prefab"], x: number): Placed => ({ prefab, x, y: 0, z: 0, yaw: 0, sx: 1, sy: 1, sz: 1 });
    /** How high the foot of a `prefab` at `x` is drawn (m): on its spot, and at the knock. */
    const footOf = (prefab: Placed["prefab"], x: number): { stands: number; knocked: number } => {
      const tumble = new PropTumble([at(prefab, x)], plainMaterials(new THREE.MeshBasicMaterial()), () => {});
      const foot = (): number => tumble["meshes"][0]![0]!.instanceMatrix.array[13]!;
      tumble.standOn(floor);
      const stands = foot();
      tumble.place(0, new THREE.Vector3(x, 0, 0), new THREE.Quaternion());
      return { stands, knocked: foot() };
    };
    const bicycle = footOf(PREFAB.bikeRack, ON.slab);
    expect(bicycle.stands, "it stands").toBeCloseTo(SLAB, 4);
    expect(bicycle.knocked, "at the knock").toBeCloseTo(SLAB, 4);
    expect(footOf(PREFAB.litterBin, ON.slab).stands, "control: a bin").toBe(0);
  });
});

describe("given cans the city's people dropped", () => {
  /** Where a can `up` cm over the ground at `x` is drawn (y, m); `slidTo`: a broom has it there by now. */
  function canAt(x: number, up = 0, slidTo = x): number {
    const table = new LitterTable(new Float32Array(0), new Float32Array(0));
    table.ints[table.pieceBase + PIECE.kind] = LITTER.can;
    table.ints[table.pieceBase + PIECE.x] = x * 100;
    table.ints[table.pieceBase + PIECE.y] = up;
    table.version = 1;
    const art = new LitterArt(table, () => false);
    setDrawnStreet(floor);
    art.update(x, 0);
    if (slidTo !== x) art.slide(0, slidTo, 0);
    const matrix = new THREE.Matrix4();
    art.mesh.getMatrixAt(0, matrix);
    return matrix.elements[13]!;
  }
  const bare = canAt(14);

  it("when one lies on the sidewalk, then it is as much higher as the sidewalk's top; swept onto the road it comes down; one on a bench stays there", () => {
    expect(canAt(ON.slab) - bare, "on the sidewalk").toBeCloseTo(SLAB, 5);
    expect(canAt(ON.slab, 0, ON.road), "swept onto the road").toBeCloseTo(canAt(ON.road), 5);
    expect(canAt(ON.slab, 45), "on a bench").toBeCloseTo(canAt(14, 45), 5);
  });
});
