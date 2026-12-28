import * as THREE from "three";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { detAtan2, detCos, detSin } from "../kernel/physics-core.js";
import { drawnHalf, STOOP } from "../world/openworld/openworld-facade-solids.ts";
import type { Place } from "../world/openworld/walk-graph.ts";
import { OnFootRig } from "./engine-onfoot.test-util.ts";
import { freshCity } from "./openworld-street.test-util.ts";

const LINK = "#scene=openworld&seed=beef";
/** He starts and ends this far (m) out of the back wall, in the yard past the steps, and turns round this far inside it, in the kitchen. */
const YARD_M = STOOP.run + 1.4;
const KITCHEN_M = 1.6;
/** Each way is under 5 m, a third of it steps at half a walking pace. */
const WAY_S = 25;
/** A standing torso's middle is this high over the floor under him, give or take (m). */
const TORSO_UP = [0.9, 1.3] as const;

describe("given the player on foot in the yard of a house with a back door", () => {
  // One engine for the file: a second `CrashEngine` in the same process never resolves `ready`.
  let rig: OnFootRig;
  let home: Place;

  /** The point `out` m out of the back wall on the door's line (negative: inside). */
  function behind(out: number): THREE.Vector3 {
    const back = drawnHalf(home.depth) + out;
    return new THREE.Vector3(home.x - back * detCos(home.yaw), 0, home.z + back * detSin(home.yaw));
  }

  /** He stands with his feet about `floor` m over the yard. */
  function expectStandingAt(floor: number, where: string): void {
    const up = rig.torso().y - floor;
    expect(rig.walker().state, `${where}: on his feet`).toBe("stand");
    expect(up, `${where}: his torso over the floor (m)`).toBeGreaterThan(TORSO_UP[0]);
    expect(up, `${where}: his torso over the floor (m)`).toBeLessThan(TORSO_UP[1]);
  }

  beforeAll(async () => {
    rig = await OnFootRig.boot(LINK);
  });
  beforeEach(() => {
    freshCity(rig);
    home = rig.engine["openWorld"]["map"]!.places.find((place) => place.backDoor === true && place.doorNode >= 0)!;
  });
  afterAll(() => rig.dispose());

  // mutation: sed -i 's/openings: wall.openings.filter/openings: wall.fixed > plan.depth \/ 2 ? [] : wall.openings.filter/' src/game/world/openworld/interior-plan.ts
  it("when he walks at the door and on, then he climbs its steps, is in the kitchen on its floor, and comes out again the same way down to the yard", () => {
    const yard = behind(YARD_M);
    const kitchen = behind(-KITCHEN_M);
    rig.standAt(yard.x, yard.z, detAtan2(kitchen.x - yard.x, kitchen.z - yard.z));
    rig.run(1);
    expectStandingAt(0, "in the yard");
    rig.walkTo(kitchen, 0.5, WAY_S);
    rig.run(0.5);
    expectStandingAt(STOOP.sill, "in the kitchen");
    rig.walkTo(yard, 0.5, WAY_S);
    rig.run(0.5);
    expectStandingAt(0, "in the yard again");
  });
});
