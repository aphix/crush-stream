import * as THREE from "three";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { LookRay } from "../ai/civilians/civilian-look.ts";
import { LITTER, LITTER_CAP, PIECE, PIECE_INTS } from "../ai/civilians/litter-table.ts";
import { hypot2 } from "../kernel/physics-core.js";
import { must } from "../kernel/must.test-util.ts";
import { CivilianArt } from "../present/civilian-art.ts";
import { driverLook } from "../present/driver-look.ts";
import { heldGeometry } from "../present/held-art.ts";
import { PARTS } from "../present/ragdoll-body.ts";
import type { DummyMesh } from "../present/ragdoll-mesh.ts";
import { WALKER_SLOT } from "../present/ragdoll-pool.ts";
import { ROAD_LIFT } from "../present/track-mesh.ts";
import { HOVER } from "../present/walker-rocker.ts";
import { PREFABS } from "../world/catalog.ts";
import { PREFAB } from "../world/constants.ts";
import { HELD } from "../world/openworld/held-items.ts";
import { OnFootRig } from "./engine-onfoot.test-util.ts";

const SIDEWALK_TOP = 0.06;
/** Longer (s) than he stands before his idle figure is drawn in his body's place. */
const STANDS_ABOUT_S = 9;
/** What the city is told of is in its rows within this long (s). */
const HEARD_WITHIN_S = 12;
/** The upper arms, left and right, among the rig's parts: thin, and close to the torso. */
const UPPER_ARMS = [2, 4] as const;
/** The feet are the rig's last two parts. */
const FEET = [PARTS.length - 2, PARTS.length - 1] as const;
type Spot = { x: number; z: number };

/** The mean height (m) of the middles of slot `s`'s feet in `mesh`, as drawn. */
function feetOf(mesh: DummyMesh, s: number): number {
  const at = new THREE.Vector3();
  let sum = 0;
  for (const foot of FEET) {
    mesh.partPose(s, foot, at, new THREE.Quaternion());
    sum += at.y / 2;
  }
  return sum;
}

describe("given the player on foot in the city", () => {
  // One engine for the file: a second `CrashEngine` in the same process never resolves `ready`.
  let rig: OnFootRig;
  let sidewalk: Spot;
  let road: Spot;

  /** How high (m) over the ground the street is drawn at (x, z). */
  function streetAt(x: number, z: number): number {
    const floor = rig.engine["drawnFloor"];
    must(floor !== null, "the city's drawn street");
    const height = new Float32Array(1);
    floor.raise([x], [z], 0, height, 0);
    return height[0]!;
  }

  /** A spot near his car with the street drawn `low` to `high` m over the ground there and half a metre to every side. */
  function spotOf(low: number, high: number): Spot {
    const isStreet = (x: number, z: number): boolean => streetAt(x, z) >= low && streetAt(x, z) <= high;
    const { x, z } = rig.cars()[0]!.group.position;
    for (let out = 3; out < 40; out += 0.5) {
      for (const [dx, dz] of [[out, 0], [-out, 0], [0, out], [0, -out]] as const) {
        if ([[0, 0], [0.5, 0], [-0.5, 0], [0, 0.5], [0, -0.5]].every(([a, b]) => isStreet(x + dx + a!, z + dz + b!))) return { x: x + dx, z: z + dz };
      }
    }
    throw new Error(`no street ${low} to ${high} m high near`);
  }

  /** He stands at `at`, just got out of his car. */
  function standsAt({ x, z }: Spot): void {
    rig.freshAtWheel();
    rig.getOut();
    rig.standAt(x, z, 0);
    rig.run(2);
  }

  beforeAll(async () => {
    rig = await OnFootRig.boot("#scene=openworld&seed=beef");
    sidewalk = spotOf(SIDEWALK_TOP - 1e-3, 1);
    road = spotOf(1e-3, SIDEWALK_TOP / 2);
  });
  afterAll(() => rig.dispose());

  it("when his idle figure takes his body's place, on the sidewalk or on the road, then it stands as high as his body did: he does not hop", () => {
    const hops = [sidewalk, road].map((at) => {
      standsAt(at);
      const body = feetOf(rig.engine["ragdolls"].pickMesh, WALKER_SLOT);
      rig.run(STANDS_ABOUT_S);
      expect(rig.engine["onFoot"].interact.figure(), "control: his figure is drawn").not.toBeNull();
      const art = rig.engine["openWorld"]["playersArt"];
      must(art instanceof CivilianArt, "the players' figures");
      const slot = art.slotOfCivilian(rig.engine["ownCar"]());
      expect(slot, "control: posed").toBeGreaterThanOrEqual(0);
      return feetOf(art["meshOf"](slot), art["indexIn"](slot)) - body;
    });
    // What the two poses differ by themselves, wherever he stands.
    for (const hop of hops) expect(Math.abs(hop), "the figure's feet over the body's (m)").toBeLessThan(0.01);
    expect(hops[0]! - hops[1]!, "more on the sidewalk than on the road").toBeCloseTo(0, 2);
  });

  it("when he looks through his own eyes, then the camera is as much higher on the sidewalk as his head is drawn", () => {
    const eyeOverTorso = (at: Spot): number => {
      standsAt(at);
      for (let press = 0; press < 3 && rig.engine["onFoot"].footView !== "first"; press++) rig.engine["onFoot"].cycleView();
      rig.run(2);
      expect(rig.engine["onFoot"].footView, "control").toBe("first");
      return rig.engine["camera"].position.y - rig.torso().y;
    };
    expect(eyeOverTorso(sidewalk) - eyeOverTorso(road)).toBeCloseTo(SIDEWALK_TOP - HOVER, 2);
  });

  it("when he lets a can fall, then it comes to lie on the sidewalk's top, and on the road's", () => {
    const { things, heldArt } = { things: rig.engine["things"], heldArt: rig.engine["heldArt"] };
    /** How high the can's lowest is drawn once it has come to rest. */
    const lies = (at: Spot): number => {
      things.clear();
      things.fly(0, HELD.can, new THREE.Vector3(at.x, 1, at.z), new THREE.Vector3());
      let seen = NaN;
      const add = heldArt.add.bind(heldArt);
      heldArt.add = (id, matrix) => {
        const [x, y, z] = matrix.elements.slice(12, 15);
        if (id === HELD.can && hypot2(x! - at.x, z! - at.z) < 1) seen = y!;
        add(id, matrix);
      };
      rig.run(1);
      heldArt.add = add;
      return seen - heldGeometry(HELD.can).boundingBox!.max.z;
    };
    expect(lies(sidewalk), "on the sidewalk").toBeCloseTo(SIDEWALK_TOP, 2);
    expect(lies(road), "on the road").toBeLessThan(SIDEWALK_TOP / 2);
  });

  it("when a can he left lying is one of the city's litter, then it lies on the sidewalk's top, as another does on the road's", () => {
    const world = rig.engine["openWorld"];
    const { litter } = world["crowd"]!.state;
    const batch = rig.engine["scene"].getObjectByName("city-litter");
    must(batch instanceof THREE.BatchedMesh, "the city's litter");
    const heights = [sidewalk, road].map(({ x, z }) => {
      const pieces = Array.from({ length: LITTER_CAP }, (_, k) => litter.pieceBase + k * PIECE_INTS);
      const isHis = (base: number): boolean => litter.ints[base + PIECE.kind] === LITTER.can && hypot2(litter.ints[base + PIECE.x]! / 100 - x, litter.ints[base + PIECE.z]! / 100 - z) < 0.05;
      world.littered(HELD.can, x, 0, z);
      for (let waited = 0; waited < HEARD_WITHIN_S && !pieces.some(isHis); waited++) rig.run(1);
      // The brain runs in this thread here: its worker would send the table, and its version go up.
      litter.version++;
      rig.run(1);
      const slot = pieces.findIndex(isHis);
      expect(slot, "control: the city has it").toBeGreaterThanOrEqual(0);
      return batch.getMatrixAt(slot, new THREE.Matrix4()).elements[13]!;
    });
    expect(heights[0]! - heights[1]!).toBeCloseTo(SIDEWALK_TOP - ROAD_LIFT, 3);
  });

  it("when a litter bin on the sidewalk is knocked over, then no corner of it is drawn under the street as it lies", () => {
    const race = rig.engine["race"];
    const { x, z } = rig.cars()[0]!.group.position;
    const nearest = race.props
      .map((prop, index) => ({ prop, index, far: hypot2(prop.x - x, prop.z - z) }))
      .filter(({ prop }) => prop.prefab === PREFAB.litterBin && streetAt(prop.x, prop.z) > 0.055)
      .sort((a, b) => a.far - b.far)[0];
    must(nearest !== undefined, "a litter bin on a sidewalk");
    const { prop, index } = nearest;
    // Along the sidewalk, as fast as a car would send it.
    rig.engine["ragdolls"].knockProp(index, -1, 5, 2, 0);
    rig.run(4);
    const tumble = race["art"]!.props;
    const drawn = tumble["meshes"][tumble["cell"][index]!]![0]!;
    const matrix = new THREE.Matrix4();
    drawn.getMatrixAt(tumble["slot"][index]!, matrix);
    const [w, h, d] = PREFABS[prop.prefab].size;
    const corners = Array.from({ length: 8 }, (_, k) => new THREE.Vector3(((k & 1) - 0.5) * w, ((k >> 1) & 1) * h, ((k >> 2) - 0.5) * d).applyMatrix4(matrix));
    const lowest = corners.reduce((low, corner) => (corner.y < low.y ? corner : low));
    expect(hypot2(matrix.elements[12]! - prop.x, matrix.elements[14]! - prop.z), "control: it left its spot (m)").toBeGreaterThan(0.1);
    expect(streetAt(lowest.x, lowest.z), "control: it lies on the sidewalk").toBeGreaterThan(0.055);
    expect(lowest.y - streetAt(lowest.x, lowest.z), "its lowest corner over the street as drawn (m)").toBeGreaterThan(-0.02);
  });

  it("when somebody lies on the sidewalk and is shot in the arm from above, then it is his arm that is hit, not his chest", () => {
    const { engine } = rig;
    const ragdolls = engine["ragdolls"];
    // On his back, his arms by his sides.
    const slot = ragdolls.place(new THREE.Vector3(sidewalk.x, 0.4, sidewalk.z), new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(1, 0, 0), -Math.PI / 2), new THREE.Vector3(), new THREE.Vector3(), 30, -1, { cop: false, look: driverLook(1, 0) });
    expect(slot, "control: he lies there").toBeGreaterThanOrEqual(0);
    rig.run(3);
    expect(ragdolls.pickMesh.raised(slot), "control: he is drawn up on it (m)").toBeGreaterThan(0.04);
    const { bodies } = ragdolls["dolls"][slot]!;
    for (const arm of UPPER_ARMS) {
      const at = new THREE.Vector3();
      ragdolls.pickMesh.partPose(slot, arm, at, new THREE.Quaternion());
      const ray = Object.assign(new LookRay(), { eyeX: at.x, eyeY: at.y + 1, eyeZ: at.z, dirX: 0, dirY: -1, dirZ: 0 });
      const met = { slot: -1, x: 0, y: 0, z: 0, along: Infinity };
      engine["pickDoll"](engine["ownCar"](), ray, 5, met);
      expect(met.slot, "control: the shot meets him").toBe(slot);
      const before = bodies.map((body) => body.linvel().y);
      engine["strikeDoll"](met.slot, met.x, met.y, met.z, ray, 6);
      expect(bodies.findIndex((body, k) => before[k]! - body.linvel().y > 3), "the part that was hit").toBe(arm);
    }
  });
});
