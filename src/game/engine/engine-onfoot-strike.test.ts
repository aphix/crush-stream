import * as THREE from "three";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { LookRay } from "../ai/civilians/civilian-look.ts";
import { hypot2 } from "../kernel/physics-core.js";
import { driverLook } from "../present/driver-look.ts";
import type { DeformableCar } from "../vehicle/car.ts";
import { HELD } from "../world/openworld/held-items.ts";
import { OnFootRig } from "./engine-onfoot.test-util.ts";
import { WEAPONS } from "./engine-onfoot-arms.ts";
import { blankCarPick } from "./openworld-struck.ts";

const LINK = "#scene=openworld&seed=beef";
/** A swing and the pause after it (s). */
const SWING_S = 1.2;

describe("given the real engine in the open world, its player on foot by a parked car", () => {
  let rig: OnFootRig;
  const PARKED = 1;
  const car = (): DeformableCar => rig.cars()[PARKED]!;

  /** He stands at (x, z) facing `yaw` with thing `held` in his hand. */
  function stand(x: number, z: number, yaw: number, held: number): void {
    const { ragdolls, onFoot } = { ragdolls: rig.engine["ragdolls"], onFoot: rig.engine["onFoot"] };
    ragdolls.stopWalker();
    ragdolls.startWalker(new THREE.Vector3(x, 0, z), yaw, { cop: false, look: driverLook(1, 0) });
    if (held === HELD.none) onFoot.hands.clear();
    else onFoot.hands.take(held);
    rig.run(0.6);
  }

  /** He stands `off` m from the outline of the parked car, by its spot (`right`, `ahead`) m from its middle, looking square at it from its side (`fromSide`) or from ahead. */
  function standBy(right: number, ahead: number, fromSide: boolean, held: number): void {
    const { group } = car();
    const at = new THREE.Vector3(right, 0, ahead).applyQuaternion(group.quaternion).add(group.position);
    const to = new THREE.Vector3(fromSide ? 0 : right, 0, fromSide ? ahead : 0).applyQuaternion(group.quaternion).add(group.position);
    stand(at.x, at.z, Math.atan2(to.x - at.x, to.z - at.z), held);
  }

  function swing(): void {
    const { arms } = rig.engine["onFoot"];
    arms.press();
    arms.release();
    rig.run(SWING_S);
  }

  const paneStates = (): string => car().glassPanes.map(({ name, state }) => `${name} ${state}`).filter((pane) => !pane.endsWith("intact")).join();

  beforeAll(async () => {
    rig = await OnFootRig.boot(LINK);
    rig.run(1);
  }, 120_000);
  beforeEach(() => {
    rig.freshAtWheel();
    rig.getOut();
    const own = rig.torso();
    rig.place(PARKED, own.x + 9, own.z);
    rig.run(0.5);
    // As a drawn frame leaves it: the rig draws none.
    car().group.updateMatrixWorld(true);
  });
  afterAll(() => rig.dispose());

  it("when he swings a golf club or a bat at its side window, then the first blow cracks that pane and the next one breaks it; his fist does neither", () => {
    const side = car().glassPanes.find(({ name }) => name === "doorL")!;
    const middle = car().group.worldToLocal(car().glassWorld(side.name, new THREE.Vector3()));
    const out = Math.sign(middle.x) * (Math.abs(middle.x) + 0.75);
    const seen: string[] = [];
    for (const held of [HELD.none, HELD.golfClub, HELD.bat]) {
      rig.place(PARKED, car().group.position.x, car().group.position.z);
      rig.run(0.3);
      for (let blow = 0; blow < 2; blow++) {
        standBy(out, middle.z, true, held);
        swing();
        seen.push(paneStates());
      }
    }
    expect(seen).toEqual(["", "", "doorL cracked", "doorL shattered", "doorL cracked", "doorL shattered"]);
  });

  it("when he stands at its nose and swings, then the blow goes down to the hood, no pane of it takes it, and the car is no wreck for it", () => {
    const { ragdolls } = { ragdolls: rig.engine["ragdolls"] };
    const heard = vi.spyOn(rig.engine["audioEffects"], "cityHit");
    const box = new THREE.Box3().setFromObject(car().group);
    const half = Math.max(box.max.x - box.min.x, box.max.z - box.min.z) / 2;
    standBy(0, half + 0.45, false, HELD.bat);
    swing();
    expect(heard.mock.calls.map(([a, b]) => `${a} on ${b}`), "a thud of wood on metal").toContain("wood on steel");
    const [, , , , y] = heard.mock.calls.find(([a]) => a === "wood")!;
    expect(y, "m up").toBeLessThan(1.2);
    expect(paneStates(), "its panes").toBe("");
    expect(car().crashed, "crashed").toBe(false);
    expect(ragdolls.walker["stopped"], "his swing stopped there").toBe(true);
    heard.mockRestore();
  });

  it("when somebody stands between him and the car, then the blow is his and not the car's", () => {
    const { x, z } = car().group.position;
    const own = rig.torso();
    const far = hypot2(x - own.x, z - own.z);
    const [dx, dz] = [(x - own.x) / far, (z - own.z) / far];
    const world = rig.engine["openWorld"];
    const panes = vi.spyOn(car(), "shootGlass");
    const gap = 2.2;
    stand(x - gap * dx, z - gap * dz, Math.atan2(dx, dz), HELD.bat);
    const thing = world["touch"].bind(world);
    const slot = rig.engine["ragdolls"].startWalker(new THREE.Vector3(x - (gap - 0.8) * dx, 0, z - (gap - 0.8) * dz), 0, { cop: false, look: driverLook(1, 0) }, 0);
    rig.run(0.5);
    const at = rig.torso();
    const ray = Object.assign(new LookRay(), { eyeX: at.x, eyeY: 1.3, eyeZ: at.z, dirX: dx, dirY: 0, dirZ: dz });
    expect(thing(rig.engine["ownCar"](), ray, 2), "what is first in his way: somebody").toBe(1);
    swing();
    expect(panes, "blows on its panes").not.toHaveBeenCalled();
    rig.engine["ragdolls"].stopWalker(slot);
    panes.mockRestore();
  });

  it("when a club strikes a lamp or a mirror of it, then the lamp is out and the mirror off, and the recorder hears of both", () => {
    const told: number[][] = [];
    const before = car().poked;
    car().poked = (_car, kind, a) => void told.push([kind, a]);
    const lamp = new THREE.Vector3();
    const kind = car().lampWorld(0, lamp, new THREE.Vector3());
    expect(kind, "control: the lamp is whole").not.toBeNull();
    expect(car().strikeFitting(lamp.x, lamp.y, lamp.z), "a blow on the lamp").toBe(true);
    expect(car().lampWorld(0, lamp, new THREE.Vector3()), "the lamp").toBeNull();
    const mirror = car()["mirrorParts"][0]!;
    const middle = new THREE.Box3().setFromObject(mirror.object).getCenter(new THREE.Vector3());
    expect(car().strikeFitting(middle.x, middle.y, middle.z), "a blow on the mirror").toBe(true);
    expect(mirror.detached, "the mirror is off").toBe(true);
    expect(told).toEqual([[3, 0], [3, -1]]);
    const roof = car().group.position;
    expect(car().strikeFitting(roof.x, roof.y + 3, roof.z), "a blow over the car").toBe(false);
    car().poked = before;
  });

  it("when its door is shot and then swung open, then the hole is where it was on the door and went along with it; a swing of the club at the hood leaves a dent, his fist none", () => {
    const door = car().lookMeshes().doors[0]!;
    const middle = new THREE.Box3().setFromObject(door).getCenter(new THREE.Vector3());
    const { position } = car().group;
    const out = new THREE.Vector3(middle.x - position.x, 0, middle.z - position.z).normalize();
    const world = rig.engine["openWorld"];
    const own = rig.engine["ownCar"]();
    const pick = blankCarPick();
    const from = (at: THREE.Vector3): LookRay => Object.assign(new LookRay(), { eyeX: at.x + 1.5 * out.x, eyeY: at.y - 0.1, eyeZ: at.z + 1.5 * out.z, dirX: -out.x, dirY: 0, dirZ: -out.z });
    world.shoot(own, from(middle), WEAPONS.pistol);
    expect(car().hits.count, "holes").toBe(1);
    rig.engine["pickCar"](from(middle), 5, pick);
    const hole = pick.rest.clone();
    expect(car().hits.depthAt(hole.x, hole.y, hole.z), "m deep where it went in").toBeGreaterThan(0.002);
    // The spot on the door and where he shot from, both as the door carries them.
    car().poseNow();
    const onDoor = door.worldToLocal(new THREE.Vector3(pick.x, pick.y, pick.z));
    const eyeByDoor = door.worldToLocal(new THREE.Vector3(pick.x + out.x, pick.y, pick.z + out.z));
    // At once: in a moment that passes, the city's traffic may want the car.
    car().setDoorOpen(-1, 0.9);
    car().poseNow();
    const moved = door.localToWorld(onDoor.clone());
    expect(moved.distanceTo(new THREE.Vector3(pick.x, pick.y, pick.z)), "control: m the door carried that spot").toBeGreaterThan(0.2);
    const eye = door.localToWorld(eyeByDoor);
    const way = moved.clone().sub(eye).normalize();
    rig.engine["pickCar"](Object.assign(new LookRay(), { eyeX: eye.x, eyeY: eye.y, eyeZ: eye.z, dirX: way.x, dirY: way.y, dirZ: way.z }), 5, pick);
    // Its skin hugs the body while it is shut and springs 2 cm out as it opens.
    expect(pick.rest.distanceTo(hole), "m from the hole on the door").toBeLessThan(0.04);
    rig.place(PARKED, position.x, position.z);
    expect(car().hits.count, "a car put back has none").toBe(0);

    const box = new THREE.Box3().setFromObject(car().group);
    const half = Math.max(box.max.x - box.min.x, box.max.z - box.min.z) / 2;
    const dents: number[] = [];
    for (const held of [HELD.none, HELD.golfClub]) {
      standBy(0.3, half + 0.3, false, held);
      swing();
      dents.push(car().hits.count);
    }
    expect(dents, "dents after a fist and a club").toEqual([0, 1]);
    expect(car().crashed, "crashed").toBe(false);
  });

  it("when he swings at a shop's window, or shoots at it, then its pane cracks where it was struck, once for the same spot", () => {
    const world = rig.engine["openWorld"];
    const { panes } = world["golf"]!;
    const { places } = world["map"]!;
    const shop = places.findIndex((place) => place.interior === "store" && place.host === undefined);
    const { yaw } = places[shop]!;
    // Its street window: the lowest of its panes.
    const middles = panes.glazing.middlesOf(shop);
    const [paneX, paneY, paneZ] = middles;
    expect(Math.abs(paneY! - 1.6), "control: m from his chest to the middle of it").toBeLessThan(0.5);
    const spot = (out: number): [number, number] => [paneX! + out * Math.cos(yaw), paneZ! - out * Math.sin(yaw)];
    const own = rig.engine["ownCar"]();
    const cracked = (): number => (panes.tend(world["seconds"]), panes.cracked);
    const [hisX, hisZ] = spot(0.8);
    const blow = { reach: 2.2, speed: 5, weight: 2, every: 1, land: 0.32, of: "steel" } as const;
    for (const [strikes, count] of [[1, 1], [2, 1]] as const) {
      world.punch(own, hisX, 0, hisZ, -Math.cos(yaw), Math.sin(yaw), blow);
      expect(cracked(), `after ${strikes} blows`).toBe(count);
    }
    const [eyeX, eyeZ] = spot(9);
    const shot = Object.assign(new LookRay(), { eyeX, eyeY: 1.95, eyeZ, dirX: -Math.cos(yaw), dirY: 0, dirZ: Math.sin(yaw) });
    world.shoot(own, shot, WEAPONS.pistol);
    expect(cracked(), "and a shot over it").toBe(2);
  });
});
