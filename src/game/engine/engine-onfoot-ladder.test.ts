import * as THREE from "three";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { detAtan2, hypot2 } from "../kernel/physics-core.js";
import { driverLook } from "../present/driver-look.ts";
import { layOutLots } from "../world/openworld/openworld-lots.ts";
import { LADDER, roofsOf } from "../world/openworld/openworld-roofs.ts";
import { wayDown, wayPoint, type WayUp } from "../world/openworld/openworld-ways-up.ts";
import { WAY } from "../world/openworld/walk-graph.ts";
import { TORSO_ABOVE_FEET } from "./body-follow.ts";
import { FRAME, OnFootRig } from "./engine-onfoot.test-util.ts";

const LINK = "#scene=openworld&seed=beef";
/** His feet are on a floor within this much (m) of it, his torso swaying as he stands. */
const ON_FLOOR = 0.2;
/** He walks this far (m) in from where a ladder lets him off. */
const INWARD_M = 1.5;
/** Longer (s) than the highest ladder takes. */
const CLIMB_S = 20;
const lots = layOutLots();
const roofs = roofsOf(lots);
/** The first `count` ways of `kind`. */
const waysOf = (kind: number, count: number): WayUp[] => lots.ways.filter((way) => way.kind === kind).slice(0, count);

describe("given the real engine in the open world, its player on foot at the ladders", () => {
  let rig: OnFootRig;
  const feet = (): number => rig.torso().y - TORSO_ABOVE_FEET;
  const prompt = (): string => rig.engine["onFoot"].hud()?.act?.text ?? "";

  /** He is out of his car and stands at (x, z) on the floor `y` m up, facing `yaw`. */
  function standAt(x: number, y: number, z: number, yaw: number): void {
    if (rig.phase() !== "onFoot") rig.getOut();
    const ragdolls = rig.engine["ragdolls"];
    ragdolls.stopWalker();
    ragdolls.startWalker(new THREE.Vector3(x, y, z), yaw, { cop: false, look: driverLook(1, 0) });
    rig.run(0.4);
  }

  /** He takes hold by the interact control and holds `key` until he is off the ladder. */
  function climb(key: "KeyW" | "KeyS"): void {
    const offered = prompt();
    rig.press("KeyE");
    rig.run(FRAME);
    expect(rig.walker().state, `he has taken hold (offered "${offered}", his feet ${feet().toFixed(2)} m up)`).toBe("climb");
    rig.engine["keys"].add(key);
    for (let at = 0; at < CLIMB_S && rig.walker().state === "climb"; at += 0.1) rig.run(0.1);
    rig.engine["keys"].delete(key);
    rig.run(0.5);
  }

  const atFoot = (way: WayUp): void => {
    const foot = wayPoint(way, 0, LADDER.climber + 0.25);
    standAt(foot.x, 0, foot.z, detAtan2(-way.outX, -way.outZ));
  };

  beforeAll(async () => {
    rig = await OnFootRig.boot(LINK);
    rig.run(1);
  }, 120_000);
  beforeEach(() => rig.freshAtWheel());
  afterAll(() => rig.dispose());

  // mutation: sed -i 's/^    this\.add(way\.topX, way\.top, way\.topZ);/    this.add(way.topX, way.foot, way.topZ);/' src/game/engine/engine-onfoot-climb.ts
  it("when he climbs a wall ladder and two fire escapes from the street, then he stands on each roof, walks about on it, and climbs down to the street again", () => {
    for (const way of [...waysOf(WAY.ladder, 1), ...waysOf(WAY.escape, 2)]) {
      const name = lots.places[way.place]!.name;
      atFoot(way);
      expect(prompt(), `${name}: the prompt at its foot`).toContain("Climb");
      climb("KeyW");
      expect(rig.walker().state, `${name}: on his feet`).toBe("stand");
      expect(Math.abs(feet() - way.top), `${name}: his feet on its roof`).toBeLessThan(ON_FLOOR);
      rig.walkTo(new THREE.Vector3(way.topX - way.outX * INWARD_M, 0, way.topZ - way.outZ * INWARD_M), 0.4, 6);
      rig.run(0.3);
      expect(Math.abs(feet() - way.top), `${name}: still on it farther in`).toBeLessThan(ON_FLOOR);
      standAt(way.topX, way.top, way.topZ, detAtan2(way.outX, way.outZ));
      climb("KeyS");
      expect(rig.walker().state, `${name}: on his feet below`).toBe("stand");
      expect(feet(), `${name}: his feet on the street`).toBeLessThan(ON_FLOOR);
    }
  });

  // mutation: sed -i 's/^  return Math\.abs(own - ground) < OFF_THE_GROUND ? ground : own;/  return ground;/' src/game/engine/engine-onfoot-hands.ts
  it("when he goes down a hatch from a roof, then he stands in the top room, and up again on the roof", () => {
    const way = waysOf(WAY.hatch, 1)[0]!;
    standAt(way.topX, way.top, way.topZ, detAtan2(-way.outX, -way.outZ));
    climb("KeyS");
    expect(rig.walker().state, "on his feet in the room").toBe("stand");
    expect(Math.abs(feet() - way.foot), "his feet on its floor").toBeLessThan(ON_FLOOR);
    climb("KeyW");
    expect(Math.abs(feet() - way.top), "his feet on the roof").toBeLessThan(ON_FLOOR);
  });

  // mutation: sed -i 's/^      this.host.ragdolls.walker.fall(0, 0);/      this.host.ragdolls.walker.stepOff();/' src/game/engine/engine-onfoot-interact.ts
  it("when he lets go half way up, then he drops as a thing does, upright and no faster, and is down on the street in the end", () => {
    const way = waysOf(WAY.ladder, 1)[0]!;
    atFoot(way);
    rig.press("KeyE");
    rig.run(FRAME);
    expect(rig.walker().state, "he has taken hold").toBe("climb");
    rig.hold("KeyW", 3.5);
    const from = feet();
    expect(from, "well up it").toBeGreaterThan(2.5);
    rig.press("KeyE");
    rig.run(0.3);
    expect(rig.walker().state, "in the air, not flung down").toBe("leap");
    expect(from - feet(), "how far he has dropped in 0.3 s (m): half of g t squared").toBeGreaterThan(0.2);
    expect(from - feet(), "and not yanked to the street").toBeLessThan(0.9);
    rig.run(3);
    expect(rig.torso().y, "on the street").toBeLessThan(1.2);
  });

  // mutation: sed -i 's/^  \[PREFAB.roofSlab\]: { body: "solid"/  [PREFAB.roofSlab]: { body: "none"/' src/game/world/catalog.ts
  it("when he stands and then goes limp on roofs all over the city, then he is still on each of them", () => {
    for (let at = 0; at < roofs.length; at += Math.floor(roofs.length / 12)) {
      const roof = roofs[at]!;
      standAt(roof.x, roof.top, roof.z, 0);
      expect(Math.abs(feet() - roof.top), `roof ${at}: his feet on it`).toBeLessThan(ON_FLOOR);
      rig.walker().drop();
      rig.run(1.2);
      expect(rig.torso().y, `roof ${at}: lying on it`).toBeGreaterThan(roof.top);
    }
  });

  // mutation: sed -i 's/      const feet = place.y - TORSO_ABOVE_FEET;/      const feet = 0;/' src/game/engine/engine-openworld-law.ts
  it("when he is on a roof, then the law is told how high he stands, and has the cops in the street wait where he has to come down", () => {
    const way = waysOf(WAY.ladder, 1)[0]!;
    standAt(way.topX, way.top, way.topZ, 0);
    const law = rig.engine["openWorld"]["law"]!;
    const told = vi.spyOn(law["scene"], "setFoot");
    rig.run(2 * FRAME);
    const own = told.mock.calls.find((call) => call[0] === true)!;
    told.mockRestore();
    const foot = { x: 0, z: 0 };
    wayDown(lots, way.topX, way.topZ, foot);
    expect(Math.abs(own[7]! - way.top), "how high it has his feet (m from the roof)").toBeLessThan(ON_FLOOR);
    const { street } = law["scene"].foot.players[rig.engine["openWorld"]["ports"].ownActor()]!;
    expect(hypot2(street.x - foot.x, street.z - foot.z), "where the street waits for him (m from the foot)").toBeLessThan(0.01);
  });

  // mutation: sed -i 's/^    const holding = walker.state === "climb" \&\& this.climb.step(dt, -1, 0, false);/    const holding = walker.state === "climb" \&\& this.climb.step(dt, 0, 0, false);/' src/game/engine/engine-onfoot-interact.ts
  it("when he is arrested on a roof, then he climbs down the ladder by himself whatever he presses; down a hatch he comes out at the house's door", () => {
    const law = rig.engine["openWorld"]["ports"].law!.footArrest;
    for (const kind of [WAY.ladder, WAY.hatch]) {
      rig.freshAtWheel();
      const way = waysOf(kind, 1)[0]!;
      standAt(way.topX, way.top, way.topZ, 0);
      law.busted(0);
      rig.engine["keys"].add("KeyW");
      law.climbsDown(lots.ways.indexOf(way));
      rig.run(1);
      expect(rig.walker().state, `way of kind ${kind}: on the rungs`).toBe("climb");
      for (let at = 0; at < CLIMB_S && rig.walker().state === "climb"; at += 0.1) rig.run(0.1);
      rig.engine["keys"].delete("KeyW");
      rig.run(0.5);
      expect(Math.abs(feet() - way.foot), `way of kind ${kind}: his feet from its floor (m)`).toBeLessThan(ON_FLOOR);
      expect(rig.phase(), `way of kind ${kind}: in custody still`).toBe("arrested");
      if (kind !== WAY.hatch) continue;
      const door = lots.places[way.place]!;
      law.goesIn();
      rig.run(FRAME);
      law.led(door.doorX, door.doorZ);
      rig.run(0.5);
      expect(hypot2(rig.torso().x - door.doorX, rig.torso().z - door.doorZ), "at the house's door (m)").toBeLessThan(1.5);
      expect(feet(), "on its stoop or the street").toBeLessThan(1.5);
    }
  });
});
