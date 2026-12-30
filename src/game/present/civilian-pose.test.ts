import { afterEach, describe, expect, it } from "vitest";
import * as THREE from "three";
import { SPECIES } from "../ai/civilians/civilian-constants.ts";
import { LOOK } from "../ai/civilians/civilian-crowd-constants.ts";
import { PREFABS } from "../world/catalog.ts";
import { PREFAB } from "../world/constants.ts";
import { FLAT_GROUND, setGround } from "../world/ground.ts";
import type { Placed } from "../world/placements.ts";
import { AnimalArt } from "./animal-art.ts";
import { drawnSoles } from "./animal-figure.test-util.ts";
import { CivilianArt } from "./civilian-art.ts";
import { FIGURE_FLOATS } from "./civilian-art-constants.ts";
import { emptyPoses, FRAME_SECONDS, IN_SIGHT } from "./civilian-art.test-util.ts";
import { DrawnFloor } from "./civilian-pose.ts";
import { PARTS } from "./ragdoll-body.ts";
import { ROAD_LIFT } from "./track-mesh.ts";

const [, SLAB] = PREFABS[PREFAB.sidewalk].size;
/** A road 10 m wide along z in the middle, a sidewalk 4.8 m wide beside it on +x, and flat ground beyond. */
const slab: Placed = { prefab: PREFAB.sidewalk, x: 7.4, y: 0, z: 0, yaw: 0, sx: 2, sy: 1, sz: 4 };
const floor = new DrawnFloor([slab], { halfX: 20, halfZ: 20, streetX: [0], streetZ: [], carriageway: 10 });
const ON = { slab: 7.4, road: 0, grass: 14 } as const;

/** How high feet at `feet` m stand once raised at (x, 0). */
function raised(x: number, feet = 0): number {
  const out = Float32Array.of(feet);
  floor.raise([x], [0], 0, out, 0);
  return out[0]!;
}

afterEach(() => setGround(null));

describe("given a road, a sidewalk drawn proud of it and the flat ground beyond", () => {
  // mutation: sed -i 's/^    for (const placed of drawn) if (placed.prefab === PREFAB.sidewalk) this.laySlab(placed);/    void drawn;/' src/game/present/civilian-pose.ts
  it("when somebody's feet are raised on each, then they stand on what is drawn there, off the table on the ground", () => {
    expect(raised(ON.slab), "sidewalk").toBeCloseTo(SLAB, 5);
    expect(raised(ON.road), "road").toBeCloseTo(ROAD_LIFT, 5);
    expect(raised(ON.grass), "ground").toBe(0);
    expect(raised(400), "off the table").toBe(0);
  });

  // mutation: sed -i 's/^    const right = column - left;/    const right = Math.round(column - left);/' src/game/present/civilian-pose.ts
  it("when she goes up the curb 2 cm at a time, then no move raises her by over 5 mm", () => {
    let most = 0;
    for (let x = 4; x < 6; x += 0.02) most = Math.max(most, Math.abs(raised(x + 0.02) - raised(x)));
    expect(most, "the largest step up (m)").toBeLessThan(0.005);
  });

  // mutation: sed -i 's/ + 2 \* Math.min(0, feet\[to\]!));/);/' src/game/present/civilian-pose.ts
  it("when her feet are on a stoop over it or in a cellar under it, then they stay there", () => {
    expect(raised(ON.slab, 0.9), "on a stoop").toBeCloseTo(0.9, 5);
    expect(raised(ON.slab, -2), "in a cellar").toBeCloseTo(-2, 5);
  });
});

describe("given a person near, a person far, a cat and a dog on the drawn sidewalk", () => {
  const SHIN = 7;
  /** The near person's ankle and the far one's root (y, m), the street drawn (`onto`) or not. */
  function people(onto: DrawnFloor | null): { ankle: number; far: number } {
    const poses = emptyPoses(2);
    poses.x.fill(ON.slab);
    poses.z[1] = 2;
    const art = new CivilianArt(1, 2);
    art.floor = onto;
    art.update(poses, ON.slab, -1, IN_SIGHT, FRAME_SECONDS);
    const shin = PARTS[SHIN]!;
    const ankle = art.dummies[0]!.partPoint(0, SHIN, new THREE.Vector3(shin.c[0], shin.c[1] - shin.h[1], shin.c[2]), new THREE.Vector3()).y;
    return { ankle, far: art.figures.instanceMatrix.array[FIGURE_FLOATS.MATRIX - 3]! };
  }

  // mutation: sed -i 's/^  if (floor !== null) standOnStreet(floor);//' src/game/present/civilian-pose.ts
  it("when the near person is drawn, then her ankle is the slab's height higher than on the flat ground", () => {
    expect(people(floor).ankle - people(null).ankle).toBeCloseTo(SLAB, 3);
  });

  // mutation: sed -i 's/^    this.floor?.raise(poses.x, poses.z, civilian, this.feet, 0);//' src/game/present/civilian-art.ts
  it("when the far person is drawn, then she stands on the slab", () => {
    expect(people(floor).far - people(null).far).toBeCloseTo(SLAB, 5);
  });

  // mutation: sed -i 's/^      this.floor.raise(LIFT_X, LIFT_Z, 0, LIFT_Y, 0);//' src/game/present/animal-art.ts
  it("when the cat and the dog are drawn, then every paw's sole is on the slab within two millimetres", () => {
    setGround(FLAT_GROUND);
    for (const species of [SPECIES.cat, SPECIES.dog]) {
      const poses = emptyPoses(1);
      poses.x[0] = ON.slab;
      poses.look[0] = (species << LOOK.speciesShift) >>> 0;
      // Standing: one that is still sits from the first frame it is seen in, on its haunch.
      poses.speed[0] = 0.06;
      const art = new AnimalArt(1);
      art.floor = floor;
      art.update(poses, 0, 0, IN_SIGHT, FRAME_SECONDS);
      const soles = drawnSoles(art.figuresOf(species), species);
      expect(soles, `species ${species}: paws`).toHaveLength(4);
      for (const { y } of soles) expect(Math.abs(y - SLAB), `species ${species}: a sole off the slab (m)`).toBeLessThan(0.002);
    }
  });
});
