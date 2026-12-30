import * as THREE from "three";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { hypot2 } from "../kernel/physics-core.js";
import { must } from "../kernel/must.test-util.ts";
import { CivilianArt } from "../present/civilian-art.ts";
import { heldGeometry } from "../present/held-art.ts";
import { PARTS } from "../present/ragdoll-body.ts";
import type { DummyMesh } from "../present/ragdoll-mesh.ts";
import { WALKER_SLOT } from "../present/ragdoll-pool.ts";
import { HOVER } from "../present/walker-rocker.ts";
import { HELD } from "../world/openworld/held-items.ts";
import { OnFootRig } from "./engine-onfoot.test-util.ts";

const SIDEWALK_TOP = 0.06;
/** Longer (s) than he stands before his idle figure is drawn in his body's place. */
const STANDS_ABOUT_S = 9;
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

  /** A spot near his car with the street drawn `low` to `high` m over the ground there and half a metre to every side. */
  function spotOf(low: number, high: number): Spot {
    const floor = rig.engine["drawnFloor"];
    must(floor !== null, "the city's drawn street");
    const height = new Float32Array(1);
    const isStreet = (x: number, z: number): boolean => {
      height[0] = 0;
      floor.raise([x], [z], 0, height, 0);
      return height[0] >= low && height[0] <= high;
    };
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
});
