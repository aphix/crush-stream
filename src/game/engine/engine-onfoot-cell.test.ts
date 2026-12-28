import * as THREE from "three";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { LookRay } from "../ai/civilians/civilian-look.ts";
import { must } from "../kernel/must.test-util.ts";
import { detAtan2 } from "../kernel/physics-core.js";
import { cellAt } from "../world/openworld/openworld-cells.test-util.ts";
import type { Cell } from "../world/openworld/openworld-cells.ts";
import { CELL_STAY_S } from "./engine-onfoot-cell.ts";
import { WEAPONS } from "./engine-onfoot-arms.ts";
import { OnFootRig } from "./engine-onfoot.test-util.ts";
import { MEDICS } from "./engine-openworld-medics.ts";

/** How often (s) he is looked at while he serves his time. */
const LOOK_S = 0.1;

describe("given the real engine in the open world, its player arrested and set down at the police station's door", () => {
  let rig: OnFootRig;
  let cells: readonly Cell[];
  const station = () => {
    const found = rig.engine["openWorld"]["station"];
    must(found, "the map has cells");
    return found;
  };
  const inCell = (): number => {
    const at = rig.torso();
    return cellAt(cells, at.x, at.z);
  };
  /** Seconds until he is let out, at most `limit`. */
  function untilFree(limit: number): number {
    let waited = 0;
    for (; waited < limit && rig.phase() === "arrested"; waited += LOOK_S) rig.run(LOOK_S);
    return waited;
  }

  beforeAll(async () => {
    rig = await OnFootRig.boot("#scene=openworld&seed=beef");
    rig.run(1);
    cells = station().cells;
  }, 120_000);
  beforeEach(() => {
    rig.freshAtWheel();
    rig.getOut();
    const { law } = rig.engine["openWorld"]["ports"];
    must(law, "the engine gives law ports");
    law.footArrest.busted(0);
    const door = cells[0]!.way[0]!;
    law.footArrest.delivered(door.x, door.z, 0);
    rig.run(0.5);
  });
  afterAll(() => rig.dispose());

  // mutation: sed -i 's/(barred ? this.cellDoors!.solids() : \[\])/[]/' src/game/present/interiors/interior-art.ts
  it("when he walks against the bars and the door for as long as he is held, then he stays in the cell, on its floor", () => {
    const cell = inCell();
    expect(cell, "the cell he is in").toBeGreaterThanOrEqual(0);
    expect(rig.phase(), "held").toBe("arrested");
    const from = rig.torso();
    // Straight at the shut door first: along the bars alone he never tries it.
    const { shut } = cells[cell]!.door;
    rig.engine["view"].turnOrbit(detAtan2((shut.x0 + shut.x1) / 2 - from.x, (shut.z0 + shut.z1) / 2 - from.z) + Math.PI);
    rig.hold("KeyW", 2);
    expect(rig.torso().distanceTo(from), "he walks about in it (m)").toBeGreaterThan(0.2);
    for (const key of ["KeyA", "KeyW", "KeyD", "KeyW"]) rig.hold(key, 0.9);
    expect(rig.phase(), "control: still held").toBe("arrested");
    expect(inCell(), "the cell he is in after it").toBe(cell);
    expect(rig.torso().y, "his torso over the floor (m)").toBeGreaterThan(0.7);
    expect(rig.engine["onFoot"].armed(), "his hands are his own").toBe(false);
  });

  // mutation: in engine.ts `delivered`, `this.openWorld.heldAt(x, z)` for `letGo ? null : this.openWorld.heldAt(x, z)`
  it("when his cop goes down with him at the station's very door, then he is free where he stands, in no cell", () => {
    rig.freshAtWheel();
    rig.getOut();
    const { law } = rig.engine["openWorld"]["ports"];
    must(law, "the engine gives law ports");
    law.footArrest.busted(0);
    const door = cells[0]!.way[0]!;
    law.footArrest.delivered(door.x, door.z, 0, true);
    rig.run(0.5);
    expect(rig.phase(), "his controls").toBe("onFoot");
    expect(inCell(), "the cell he is in").toBe(-1);
  });

  // mutation: sed -i 's/^        if (this.cell.served(wallDt) || !ragdolls.walker.active) flow.released();/        void wallDt;/' src/game/engine/engine-onfoot.ts
  it("when his time is up, then an officer stands at the door, it is open, he walks out through it, and it shuts behind him", () => {
    const cell = inCell();
    expect(untilFree(CELL_STAY_S + 2), "seconds held after the first half").toBeLessThan(CELL_STAY_S + 0.2);
    const { poses } = rig.engine["openWorld"]["medics"]!;
    const officer = cells[cell]!.officerWay.at(-1)!;
    expect(poses.shown[MEDICS.officer], "an officer is there").toBe(1);
    expect(Math.hypot(poses.x[MEDICS.officer]! - officer.x, poses.z[MEDICS.officer]! - officer.z), "at the cell's door (m)").toBeLessThan(0.1);
    rig.run(1);
    expect(station().open[cell], "its door").toBe(1);
    const aisle = cells[cell]!.way[2]!;
    rig.walkTo(new THREE.Vector3(aisle.x, 0, aisle.z), 0.4, 12);
    expect(inCell(), "out of the cells").toBe(-1);
    rig.run(1.5);
    expect(station().open[cell], "its door behind him").toBe(0);
    expect(rig.engine["onFoot"].armed(), "his hands are his own again").toBe(true);
  });

  // mutation: sed -i 's/^      this.cell.ask();/      void e;/' src/game/engine/engine-onfoot.ts
  it("when he asks by the interact control, then he is let out once the officer is there, before his time is up", () => {
    rig.press("KeyE");
    const waited = untilFree(CELL_STAY_S + 2);
    expect(waited, "seconds after he asked").toBeGreaterThan(1.5);
    expect(waited, "seconds after he asked").toBeLessThan(CELL_STAY_S - 1);
  });

  // mutation: sed -i 's/^    let reach = this.toBars(ray, \(.*\));$/    let reach = \1;/' src/game/engine/engine-openworld.ts
  it("when somebody in the station's room shoots, hooks or reaches at a cell, then the bars stop it", () => {
    const { door, floorY } = cells[1]!;
    const ray = new LookRay();
    ray.eyeX = door.hingeX + 0.5 * door.closedX + 2 * door.openX;
    ray.eyeY = floorY + 1.2;
    ray.eyeZ = door.hingeZ + 0.5 * door.closedZ + 2 * door.openZ;
    ray.dirX = -door.openX;
    ray.dirY = 0;
    ray.dirZ = -door.openZ;
    const world = rig.engine["openWorld"];
    expect(world.shoot(0, ray, WEAPONS.pistol), "how far the bullet goes (m)").toBeCloseTo(2, 1);
    expect(world.hookMet(ray, 50, { index: -1, along: Infinity }).along, "how far the hook sees (m)").toBeCloseTo(2, 1);
    const at = (metres: number) => [ray.eyeX + metres * ray.dirX, ray.eyeY, ray.eyeZ + metres * ray.dirZ] as const;
    expect(world.wallBetween(...at(0), ...at(3)), "a wall between the room and the cell").toBe(true);
    expect(world.wallBetween(...at(0), ...at(1.5)), "none in the room").toBe(false);
  });
});
