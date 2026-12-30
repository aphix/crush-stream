import * as THREE from "three";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { CHASE_STEP, RUNG } from "../ai/openworld-crime/chase-ladder.ts";
import { CAR_COP } from "../ai/openworld-crime/crime-constants.ts";
import { COP_MODE } from "../ai/openworld-crime/foot-cops.ts";
import { WALKER_SLOT } from "../present/ragdoll-pool.ts";
import { OnFootRig } from "./engine-onfoot.test-util.ts";
import { freshCity } from "./openworld-street.test-util.ts";

/** How far (m) beside the player the police car stands. */
const BESIDE_M = 7;

describe("given a wanted player who lies in the street, and a police car that has stopped beside him", () => {
  let rig: OnFootRig;
  beforeAll(async () => {
    rig = await OnFootRig.boot("#scene=openworld&seed=beef");
    freshCity(rig);
  });
  afterAll(() => rig.dispose());

  it("when its cop gets out, then nobody is left at the wheel, he arrests the player, and no police car knocks him down", () => {
    const scene = rig.engine["openWorld"]["law"]!["scene"];
    const { cops, ladder, players } = scene.foot;
    const patrol = scene["patrol"]!;
    rig.place(0, 194, -4);
    rig.getOut();
    const lies = new THREE.Vector3();
    rig.engine["ragdolls"].walkerTorso(lies);
    rig.engine["ragdolls"].strikeWalker(WALKER_SLOT, lies, new THREE.Vector3(1, 0.3, 0).normalize(), 3);
    for (let cop = 0; cop < CAR_COP; cop++) cops.knockDown(cop, scene.foot.seconds + 1000);
    ladder.open(RUNG.player, CHASE_STEP.hunt);
    rig.run(0.5);
    const slot = patrol.enlist(lies.x, lies.z, scene.foot.seconds);
    expect(slot, "control: a police car is sent").toBeGreaterThanOrEqual(0);
    const car = patrol.carIndexOf(slot);
    // Out of its space first: a car that swings out of one listens to nobody.
    const { exit } = rig.engine["openWorld"]["traffic"]!["driver"];
    for (let waited = 0; waited < 20 && (waited < 2 || exit.isSwinging(car)); waited += 0.5) rig.run(0.5);
    expect(exit.isSwinging(car), "control: it is out in the lane").toBe(false);
    rig.engine["ragdolls"].walkerTorso(lies);
    rig.place(car, lies.x + BESIDE_M, lies.z);
    let wentDown = false;
    let isLeft = false;
    for (let step = 0; step < 20 && !players[RUNG.player]!["arrested"]; step += 0.1) {
      rig.run(0.1);
      wentDown ||= cops.mode[CAR_COP] === COP_MODE.down;
      isLeft ||= cops.onStreet(CAR_COP) && rig.engine["openWorld"].carIsEmpty(car);
    }
    expect(players[RUNG.player]!["arrested"], "he is arrested").toBe(true);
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
});
