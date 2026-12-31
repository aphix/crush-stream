import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import * as THREE from "three";
import { ACTIVITY } from "../ai/civilians/civilian-activity.ts";
import { SPECIES } from "../ai/civilians/civilian-constants.ts";
import { CHEST_HEIGHT, LOOK } from "../ai/civilians/civilian-crowd-constants.ts";
import { sizeOf } from "../ai/civilians/crowd-poses.ts";
import { hypot2 } from "../kernel/physics-core.js";
import { BODY_KIND } from "../net/body-codec.ts";
import { planInterior } from "../world/openworld/interior-plan.ts";
import { activeGround } from "../world/ground.ts";
import { FRAME, OnFootRig } from "./engine-onfoot.test-util.ts";
import { personOf } from "./people-index.ts";

const LINK = "#scene=openworld&seed=beef";
const SETTLE_S = 3;
const COP = 0;
/** The cop stands this far (m) from the player along +x, and the ground point the second fire ties him to is this far. */
const COP_AHEAD_M = 6;
const GROUND_AHEAD_M = 3;
/** The house the civilian is hooked in is this far from the player (m): past the 25 m the interiors hand their floors to the physics for. */
const HOUSE_NEAR_M = 30;
const HOUSE_FAR_M = 80;
/** The eye stands this far (m) from the civilian's chest, in her room. */
const EYE_FROM_CHEST_M = 2;

let rig: OnFootRig;

beforeAll(async () => {
  rig = await OnFootRig.boot(LINK);
  rig.run(SETTLE_S);
});
beforeEach(() => {
  rig.engine.pace.reset();
  rig.engine["onFoot"].reset();
  rig.engine["ragdolls"].reset();
  rig.engine["race"].adoptCar(0);
  rig.sit(0);
  rig.run(0.2);
});
afterAll(() => rig.dispose());

/** On foot with the hook in hand. */
function armHook(): void {
  rig.getOut();
  rig.press("Digit0");
  rig.run(FRAME);
}

/** One fire of the real tether director from `eye` at `target`: the view turned there, the fire taken at the frame. */
function fire(eye: THREE.Vector3, target: THREE.Vector3): void {
  const camera = rig.engine["camera"];
  camera.position.copy(eye);
  camera.lookAt(target);
  camera.updateMatrixWorld(true);
  rig.engine.tether.fire();
  rig.engine.tether.frame(FRAME);
}

describe("given the real engine in the open world, the hook in hand and a foot cop in front of the player", () => {
  it("when he fires at the cop and then at the ground beside him, then the cop runs after him on his feet and the cable stops him short; cut loose, he runs on from there, himself again", () => {
    armHook();
    const torso = rig.torso();
    const world = rig.engine["openWorld"];
    const law = world["law"]!;
    const cops = law.copPoses;
    law["scene"].foot.walkers.place(COP, torso.x + COP_AHEAD_M, torso.z);
    rig.run(0.2);
    const from = { x: cops.x[COP]!, z: cops.z[COP]! };
    const ground = activeGround().heightAt(from.x, from.z);
    const eye = new THREE.Vector3(torso.x, ground + CHEST_HEIGHT, torso.z);
    fire(eye, new THREE.Vector3(from.x, ground + CHEST_HEIGHT, from.z));
    expect(rig.engine.tether.hud()?.pending, "the first fire holds him").toBe(true);
    const person = personOf(BODY_KIND.cop, COP, world.peopleCapacity);
    const slot = world["bodies"]!.slotOf(person);
    expect(slot, "a body for him").toBeGreaterThanOrEqual(0);
    fire(eye, new THREE.Vector3(from.x + 1, ground, from.z + GROUND_AHEAD_M));
    const { walkers } = rig.engine["ragdolls"];
    const body = new THREE.Vector3();
    const start = hypot2(from.x - torso.x, from.z - torso.z);
    for (let step = 0; step < 50; step++) {
      rig.run(0.1);
      rig.engine["ragdolls"].torso(slot, body, null);
      expect(walkers[slot]!.state, `on his feet at ${step / 10} s`).toBe("stand");
      expect(hypot2(cops.x[COP]! - body.x, cops.z[COP]! - body.z), "how far his place in the law is from his body (m)").toBeLessThan(0.9);
    }
    expect(rig.engine["ragdolls"].dollRoped(slot), "a cable holds him").toBe(true);
    const held = hypot2(body.x - torso.x, body.z - torso.z);
    expect(held, "he came nearer (m)").toBeLessThan(start - 1);
    expect(held, "and no farther than the cable (m)").toBeGreaterThan(2.5);
    rig.engine.tether.cut();
    for (let frame = 0; frame < 5 / FRAME && world["bodies"]!.has(person); frame++) {
      rig.engine["ragdolls"].torso(slot, body, null);
      rig.run(FRAME);
    }
    expect([world["bodies"]!.has(person), cops.shown[COP]], "himself again").toEqual([false, 1]);
    expect(hypot2(cops.x[COP]! - body.x, cops.z[COP]! - body.z), "from where his body last was (m)").toBeLessThan(0.6);
  });
});

describe("given the real engine in the open world, the hook in hand and a civilian in a rowhome 30 to 80 m from the player", () => {
  it("when he fires at her and then at the ground, then her house's floors are held for the physics before she is stood, and a rope holds her body", () => {
    armHook();
    const torso = rig.torso();
    const world = rig.engine["openWorld"];
    const house = world["map"]!.places.find((place) => place.interior === "rowhome" && place.doorNode >= 0 && hypot2(place.x - torso.x, place.z - torso.z) > HOUSE_NEAR_M && hypot2(place.x - torso.x, place.z - torso.z) < HOUSE_FAR_M);
    expect(house, "a rowhome in range").toBeDefined();
    const poses = world["crowd"]!.poses;
    // A grown-up: the sight line is laid at a grown-up's chest height, and a cat in her place lets it through to the wall behind.
    const isGrown = (resident: number): boolean => poses.look[resident]! >>> LOOK.speciesShift === SPECIES.person && sizeOf(poses, resident) === 1;
    let c = -1;
    for (let resident = 0; resident < poses.count && c < 0; resident++) if (poses.shown[resident] === 1 && isGrown(resident) && world["bodies"]!.slotOf(resident) < 0) c = resident;
    expect(c, "a shown grown-up with no body").toBeGreaterThanOrEqual(0);
    const floor = planInterior(house!).floors[0]!;
    poses.x[c] = house!.x;
    poses.z[c] = house!.z;
    poses.feetY[c] = floor;
    poses.speed[c] = 0;
    // She stands: seated, her chest is below the sight line.
    poses.activity[c] = ACTIVITY.idle;
    const eye = new THREE.Vector3(house!.x - EYE_FROM_CHEST_M, floor + CHEST_HEIGHT, house!.z);
    // A shop near him may be held for the physics as he stands: what counts is what lies under her.
    const floorsUnderHer = (): number => rig.engine["ragdolls"]["boxList"].filter((box) => box.x0 < house!.x && box.x1 > house!.x && box.z0 < house!.z && box.z1 > house!.z).length;
    expect(floorsUnderHer(), "control: her house's floors are not held yet").toBe(0);
    fire(eye, new THREE.Vector3(house!.x, floor + CHEST_HEIGHT, house!.z));
    expect(rig.engine.tether.hud()?.pending, "the first fire holds something").toBe(true);
    const slot = world["bodies"]!.slotOf(c);
    expect(slot, "it is her: a body stands for her").toBeGreaterThanOrEqual(0);
    expect(floorsUnderHer(), "the house's floors are held").toBeGreaterThan(0);
    fire(eye, new THREE.Vector3(house!.x, floor, house!.z - GROUND_AHEAD_M));
    rig.run(0.2);
    expect(rig.engine["ragdolls"].dollRoped(slot), "a rope holds her body").toBe(true);
  });
});
