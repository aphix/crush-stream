import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import * as THREE from "three";
import { ACTIVITY } from "../ai/civilians/civilian-activity.ts";
import { SPECIES } from "../ai/civilians/civilian-constants.ts";
import { LOOK } from "../ai/civilians/civilian-crowd-constants.ts";
import { LookRay } from "../ai/civilians/civilian-look.ts";
import { type CrowdPoses, sizeOf } from "../ai/civilians/crowd-poses.ts";
import { must } from "../kernel/must.test-util.ts";
import { hypot2 } from "../kernel/physics-core.js";
import { BODY_KIND } from "../net/body-codec.ts";
import { CivilianArt } from "../present/civilian-art.ts";
import { WALKER_SLOT } from "../present/ragdoll-pool.ts";
import { activeGround } from "../world/ground.ts";
import { planInterior } from "../world/openworld/interior-plan.ts";
import { WEAPONS } from "./engine-onfoot-arms.ts";
import { FRAME, OnFootRig } from "./engine-onfoot.test-util.ts";
import { personOf } from "./people-index.ts";

/** One is shot down, the other is missed. */
const COP = 0;
const OTHER_COP = 1;
const MEDIC = 0;
/** How far (m) from the player the cop and the medic stand, and the muzzle from whom it is aimed at. */
const AHEAD_M = 6;
const FROM_M = 2;
const HOUSE_NEAR_M = 30;
const HOUSE_FAR_M = 80;
/** The parts of a body (`PARTS`) the rows aim at, and a point on each as it stands at rest (m). */
const FOREARM = 3;
const SHINS = [7, 9];
const RIGHT_SHIN = 7;
const HAND_AT = new THREE.Vector3(-0.24, 0.79, 0);
const SHIN_AT = new THREE.Vector3(-0.09, 0.25, 0);

let rig: OnFootRig;
beforeAll(async () => {
  rig = await OnFootRig.boot("#scene=openworld&seed=beef");
  rig.run(3);
});
beforeEach(() => {
  rig.freshAtWheel();
  rig.getOut();
});
afterAll(() => rig.dispose());

const world = () => rig.engine["openWorld"];

/** Where `art` draws the point `rest` of part `part` of row `row` of `poses`, as a shot finds it. */
function drawnPoint(drawer: object, poses: CrowdPoses, row: number, part: number, rest: THREE.Vector3): THREE.Vector3 {
  // The cops' and the medics' look about through an art round theirs.
  const art = "art" in drawer ? drawer.art : drawer;
  must(art instanceof CivilianArt, "the figures");
  art.meets(poses, row, new THREE.Ray(new THREE.Vector3(poses.x[row]!, 50, poses.z[row]!), new THREE.Vector3(0, 1, 0)), 1, { slot: -1, x: 0, y: 0, z: 0, along: Infinity });
  const slot = art.slotOfCivilian(row);
  if (slot >= 0) return art["meshOf"](slot).partPoint(art["indexIn"](slot), part, rest, new THREE.Vector3());
  return art["stand"]!.mesh.partPoint(art["standFor"](poses, row), part, rest, new THREE.Vector3());
}

/** A pistol fired level at `at` from `FROM_M` before row `row` of `poses`, the way she faces; how far (m) it went. */
function shootAt(poses: CrowdPoses, row: number, at: THREE.Vector3): number {
  const yaw = poses.yaw[row]!;
  const ray = Object.assign(new LookRay(), { eyeX: at.x + Math.sin(yaw) * FROM_M, eyeY: at.y, eyeZ: at.z + Math.cos(yaw) * FROM_M, dirX: -Math.sin(yaw), dirY: 0, dirZ: -Math.cos(yaw) });
  return world().shoot(rig.engine["drivenCar"](), ray, WEAPONS.pistol);
}

/** The part of the dummy in pool slot `slot` that moves fastest. */
function fastest(slot: number): number {
  const speeds = rig.engine["ragdolls"]["dolls"][slot]!.bodies.map((body) => new THREE.Vector3().copy(body.linvel()).length());
  return speeds.indexOf(Math.max(...speeds));
}

describe("given a foot cop with no body, six metres off", () => {
  /** Cop `id` stands before the player, drawn. */
  function stands(id: number): CrowdPoses {
    const torso = rig.torso();
    const law = world()["law"]!;
    law["scene"].foot.walkers.place(id, torso.x + AHEAD_M, torso.z);
    rig.run(0.2);
    expect(law.copPoses.shown[id], "control: he is there").toBe(1);
    return law.copPoses;
  }

  it("when he is shot in the shin, then he goes down, and it is the shin of his body that is struck", () => {
    const poses = stands(COP);
    const at = drawnPoint(world()["law"]!.art, poses, COP, RIGHT_SHIN, SHIN_AT);
    const ragdolls = rig.engine["ragdolls"];
    const live = (): number[] => ragdolls["dolls"].flatMap((doll, slot) => (doll.live && slot !== WALKER_SLOT ? [slot] : []));
    const before = live();
    expect(shootAt(poses, COP, at), "how far it went (m)").toBeCloseTo(FROM_M, 0);
    const struck: number[] = [];
    const strikeWalker = ragdolls.strikeWalker.bind(ragdolls);
    ragdolls.strikeWalker = (slot, point, way, speed) => {
      strikeWalker(slot, point, way, speed);
      struck.push(fastest(slot));
    };
    try {
      rig.run(2 * FRAME);
    } finally {
      ragdolls.strikeWalker = strikeWalker;
    }
    expect(poses.shown[COP], "still drawn by the law").toBe(0);
    expect(live().length, "bodies").toBe(before.length + 1);
    expect(struck.length, "blows").toBe(1);
    expect(SHINS, "the part struck").toContain(struck[0]);
  });

  it("when a shot goes past his hand, then he stands", () => {
    const poses = stands(OTHER_COP);
    const at = drawnPoint(world()["law"]!.art, poses, OTHER_COP, FOREARM, HAND_AT);
    const out = hypot2(at.x - poses.x[OTHER_COP]!, at.z - poses.z[OTHER_COP]!);
    at.x += ((at.x - poses.x[OTHER_COP]!) / out) * 0.15;
    at.z += ((at.z - poses.z[OTHER_COP]!) / out) * 0.15;
    expect(shootAt(poses, OTHER_COP, at), "how far it went (m)").toBeGreaterThan(FROM_M + 0.5);
    rig.run(2 * FRAME);
    expect(poses.shown[OTHER_COP]).toBe(1);
  });
});

describe("given one of the ambulance's crew on his feet six metres off", () => {
  it("when he is shot in the hand, then a body stands for him and falls", () => {
    const torso = rig.torso();
    const { poses, art } = world()["medics"]!;
    poses.shown[MEDIC] = 1;
    poses.x[MEDIC] = torso.x + AHEAD_M;
    poses.z[MEDIC] = torso.z;
    poses.feetY[MEDIC] = activeGround().heightAt(poses.x[MEDIC]!, poses.z[MEDIC]!);
    poses.yaw[MEDIC] = 0;
    poses.speed[MEDIC] = 0;
    poses.activity[MEDIC] = ACTIVITY.none;
    shootAt(poses, MEDIC, drawnPoint(art, poses, MEDIC, FOREARM, HAND_AT));
    const slot = world()["bodies"]!.slotOfPerson(personOf(BODY_KIND.medic, MEDIC, world().peopleCapacity));
    expect(slot, "his body").toBeGreaterThanOrEqual(0);
    expect(rig.engine["ragdolls"].walkers[slot]!.state).toBe("down");
  });
});

describe("given a resident in a house 30 to 80 m off, whom the player cannot see", () => {
  it("when a shot goes past her hand, then she stays as she is; when it meets the hand, then she is knocked down", () => {
    const torso = rig.torso();
    const far = (place: { x: number; z: number }): number => hypot2(place.x - torso.x, place.z - torso.z);
    const house = world()["map"]!.places.find((place) => place.interior === "rowhome" && place.doorNode >= 0 && far(place) > HOUSE_NEAR_M && far(place) < HOUSE_FAR_M);
    must(house !== undefined, "a rowhome in range");
    const { poses } = world()["crowd"]!;
    const grown = Array.from({ length: poses.bodies }, (_, c) => c).find((c) => poses.shown[c] === 1 && poses.look[c]! >>> LOOK.speciesShift === SPECIES.person && sizeOf(poses, c) === 1 && world()["bodies"]!.slotOf(c) < 0);
    must(grown !== undefined, "a shown grown-up with no body");
    poses.x[grown] = house.x;
    poses.z[grown] = house.z;
    poses.feetY[grown] = planInterior(house).floors[0]!;
    poses.speed[grown] = 0;
    poses.yaw[grown] = 0;
    poses.activity[grown] = ACTIVITY.idle;
    const at = drawnPoint(world()["art"]!, poses, grown, FOREARM, HAND_AT);
    const past = at.clone().setX(at.x + Math.sign(at.x - house.x) * 0.15);
    shootAt(poses, grown, past);
    expect(poses.shown[grown], "past her hand").toBe(1);
    shootAt(poses, grown, at);
    expect(poses.shown[grown], "in her hand").toBe(0);
  });
});
