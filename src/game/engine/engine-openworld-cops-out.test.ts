import * as THREE from "three";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { CHASE_STEP, RUNG } from "../ai/openworld-crime/chase-ladder.ts";
import { CAR_COP } from "../ai/openworld-crime/crime-constants.ts";
import { COP_MODE } from "../ai/openworld-crime/foot-cops.ts";
import { WALKER_SLOT } from "../present/ragdoll-pool.ts";
import { DRIVER_SIDE } from "../vehicle/constants.ts";
import { doorSpot } from "./onfoot-doors.ts";
import { OnFootRig } from "./engine-onfoot.test-util.ts";
import { freshCity, policeCarFor } from "./openworld-street.test-util.ts";

/** How far (m) beside the player the police car stands. */
const BESIDE_M = 7;

describe("given a wanted player on foot in the open world and a police car that has stopped beside him", () => {
  let rig: OnFootRig;
  beforeAll(async () => {
    rig = await OnFootRig.boot("#scene=openworld&seed=beef");
  });
  beforeEach(() => freshCity(rig));
  afterAll(() => rig.dispose());

  it("when he lies in the street and its cop gets out, then nobody is left at the wheel, he arrests the player, and no police car knocks him down", () => {
    const scene = rig.engine["openWorld"]["law"]!["scene"];
    const { cops, ladder, players } = scene.foot;
    rig.place(0, 194, -4);
    rig.getOut();
    const lies = new THREE.Vector3();
    rig.engine["ragdolls"].walkerTorso(lies);
    rig.engine["ragdolls"].strikeWalker(WALKER_SLOT, lies, new THREE.Vector3(1, 0.3, 0).normalize(), 3);
    ladder.open(RUNG.player, CHASE_STEP.hunt);
    rig.run(0.5);
    const car = policeCarFor(rig, lies.x, lies.z);
    rig.engine["ragdolls"].walkerTorso(lies);
    rig.place(car, lies.x + BESIDE_M, lies.z);
    let wentDown = false;
    let isLeft = false;
    for (let step = 0; step < 20 && !players[RUNG.player]!.isArrested; step += 0.1) {
      rig.run(0.1);
      wentDown ||= cops.mode[CAR_COP] === COP_MODE.down;
      isLeft ||= cops.onStreet(CAR_COP) && rig.engine["openWorld"].carIsEmpty(car);
    }
    expect(players[RUNG.player]!.isArrested, "he is arrested").toBe(true);
    expect(wentDown, "the cop was run down").toBe(false);
    expect(isLeft, "his seat was empty while he was out").toBe(true);

    const { x, z } = scene.foot.walkers;
    const hit = rig.cars()[car]!;
    // Too near to brake for him.
    rig.place(car, x[CAR_COP]!, z[CAR_COP]! - 2.6);
    hit.velocity.set(0, 0, 8);
    let nearest = Infinity;
    for (let step = 0; step < 1; step += 0.1) {
      rig.run(0.1);
      nearest = Math.min(nearest, Math.hypot(hit.group.position.x - x[CAR_COP]!, hit.group.position.z - z[CAR_COP]!));
    }
    expect(nearest, "control: the car was on him (m)").toBeLessThan(2.5);
    expect(cops.mode[CAR_COP], "a police car that rolls into him does not knock him down").not.toBe(COP_MODE.down);
  });

  it("when he gets in beside the cop and does nothing, then the cop gets out, comes round to his door on his feet and arrests him there", () => {
    const { cops, ladder, players, walkers } = rig.engine["openWorld"]["law"]!["scene"].foot;
    rig.place(0, 194, -4);
    rig.getOut();
    const him = new THREE.Vector3();
    const door = new THREE.Vector3();
    rig.engine["ragdolls"].walkerTorso(him);
    const index = policeCarFor(rig, him.x, him.z);
    const car = rig.cars()[index]!;
    rig.engine["ragdolls"].walkerTorso(him);
    // The car stands with its passenger's door right by him.
    rig.place(index, him.x, him.z);
    doorSpot(car, door, -DRIVER_SIDE);
    rig.place(index, 2 * him.x - door.x, 2 * him.z - door.z);
    rig.press("Enter");
    ladder.open(RUNG.player, CHASE_STEP.hunt);
    rig.run(1);
    expect(rig.engine["desk"].table.carOf(0), "control: he sits in the police car").toBe(index);
    let wentDown = false;
    for (let step = 0; step < 25 && !players[RUNG.player]!.isArrested; step += 0.1) {
      rig.run(0.1);
      wentDown ||= cops.mode[CAR_COP] === COP_MODE.down;
    }
    expect(players[RUNG.player]!.isArrested, "he is arrested").toBe(true);
    expect(wentDown, "the cop was run down").toBe(false);
    doorSpot(car, door, -DRIVER_SIDE);
    expect(Math.hypot(walkers.x[CAR_COP]! - door.x, walkers.z[CAR_COP]! - door.z), "the cop, from his door (m)").toBeLessThan(2);
    rig.run(1);
    expect(rig.engine["desk"].table.carOf(0), "he is out of the car").toBe(-1);
  });
});
