import { afterAll, beforeAll, describe, expect, it } from "vitest";
import * as THREE from "three";
import { AI_EVERY_SLICE } from "../ai/constants.ts";
import { driverLook } from "../present/driver-look.ts";
import { FADE_SECONDS } from "../present/fade-doors.ts";
import { TRACK_ID } from "../world/constants.ts";
import { FRAME, OnFootRig } from "./engine-onfoot.test-util.ts";

const RULES = { trackId: TRACK_ID.oval, laps: 1, aiCount: 1, police: false, aggression: 0.5, aiDifficulty: AI_EVERY_SLICE, spectate: false, noReset: false };
const GREEN_WITHIN_S = 20;
/** A reset asked for is done by this long (s) after. */
const DONE_WITHIN_S = 5;

describe("given the real engine in a race on the oval, the player at the wheel", () => {
  // One engine for the file: a second `CrashEngine` in the same process never resolves `ready`.
  let rig: OnFootRig;
  const race = () => rig.engine["race"];
  const own = () => rig.cars()[race().self]!;
  const black = (): number => Number(rig.engine["veil"].style.opacity || 0);
  const doors = (): number => rig.engine["fadeDoors"].mesh.count;

  beforeAll(async () => {
    rig = await OnFootRig.boot();
    rig.engine["looping"] = false;
    rig.engine.toggleRace();
    rig.engine.raceCommand({ type: "program", options: RULES });
    rig.engine.raceCommand({ type: "start" });
    for (let t = 0; t < GREEN_WITHIN_S && race().phase !== "racing"; t += FRAME) rig.run(FRAME);
    rig.hold("KeyW", 3);
  });
  afterAll(() => rig.dispose());

  // mutation: sed -i 's/, Math.min(1, 1 - this.jumpIn() \/ FADE_SECONDS), 0);/, 0);/' src/game/engine/engine-scenes.ts
  it("when he asks for a reset, then his screen goes black before his car is moved, is black as it is, and is clear a third of a second after", () => {
    expect([black(), doors()], "control: nothing fades").toEqual([0, 0]);
    const { placements } = own();
    race().requestRespawn();
    let before = 0;
    let passed = 0;
    while (own().placements === placements && passed < DONE_WITHIN_S) {
      before = black();
      rig.run(FRAME);
      passed += FRAME;
    }
    expect(own().placements, "he was put back").toBeGreaterThan(placements);
    expect(before, "black the frame before").toBeGreaterThan(0.8);
    rig.run(FADE_SECONDS / 2);
    expect(black() > 0.2 && black() < 0.8, `half way back: ${black()}`).toBe(true);
    rig.run(FADE_SECONDS);
    expect([black(), doors()], "clear").toEqual([0, 0]);
  });

  // mutation: sed -i 's/if (this.carFades.frame(\(.*\)) this.blink();/this.carFades.frame(\1;/' src/game/engine/engine.ts
  it("when he holds for a reset, which is at once, then the screen is black in the next frame and clears", () => {
    rig.hold("KeyW", 3);
    own().spawnFacing(own().group.position.x + 40, own().group.position.z, 0, 0);
    rig.run(2 * FRAME);
    expect(black()).toBeGreaterThan(0.8);
    rig.run(2 * FADE_SECONDS);
    expect(black()).toBe(0);
  });

  // mutation: sed -i 's/        this.despawn(s, true);/        this.despawn(s);/' src/game/present/ragdoll-step.ts
  it("when the time of a dummy lying by him is up, then he is drawn on behind a door for a third of a second and then is gone", () => {
    const ragdolls = rig.engine["ragdolls"];
    const { x, z } = own().group.position;
    const slot = ragdolls.place(new THREE.Vector3(x + 4, 1, z), new THREE.Quaternion(), new THREE.Vector3(), new THREE.Vector3(), 1, -1, { cop: false, look: driverLook(1, 0) });
    expect(slot, "he lies there").toBeGreaterThanOrEqual(0);
    const doll = ragdolls["dolls"][slot]!;
    for (let t = 0; t < 3 && doll.live; t += FRAME) rig.run(FRAME);
    expect(doll.live).toBe(false);
    rig.run(FRAME);
    expect([doors(), ragdolls.pickMesh.isPosed(slot)], "his door, and he").toEqual([1, true]);
    rig.run(2 * FADE_SECONDS);
    expect([doors(), ragdolls.pickMesh.isPosed(slot)], "gone").toEqual([0, false]);
  });

  // mutation: sed -i 's/ status !== "respawning" ||//' src/game/engine/engine-race.ts
  // mutation: sed -i 's/ || respawnAt < s.time//' src/game/engine/engine-race.ts
  it("when he is out of the race, or his reset is held past its time, as he waits for it, then his screen clears and stays clear", () => {
    const session = race()["session"]!;
    const mine = session.cars.find(({ id }) => id === race().self)!;
    race().requestRespawn();
    for (let t = 0; t < DONE_WITHIN_S && black() < 0.5; t += FRAME) rig.run(FRAME);
    expect([mine.status, black() >= 0.5], "control: he waits, and it goes black").toEqual(["respawning", true]);
    mine.respawnAt = session.time - FRAME;
    expect(race().respawnIn(race().self), "held").toBe(Infinity);
    mine.respawnAt = session.time + FADE_SECONDS / 4;
    mine.status = "dnf";
    expect(race().respawnIn(race().self), "out, its time still ahead").toBe(Infinity);
    rig.run(3 * FADE_SECONDS);
    expect([session.phase, black()], "out").toEqual(["racing", 0]);
    mine.status = "racing";
    mine.respawnAt = null;
  });

  // mutation: sed -i '/this.carFades.isCleared(id)) this.storeTrafficCar/d' src/game/engine/engine.ts
  it("when the city clears a wreck away and does not ask again, as for one at the curb, then it is put away as soon as it has gone and does not come back", () => {
    const id = rig.cars().findIndex((car) => car !== own());
    const wreck = rig.cars()[id]!;
    wreck.disable();
    rig.engine["storeTrafficCar"](wreck, id);
    expect([wreck.stored, wreck.group.visible, wreck.ghost], "control: going").toEqual([false, true, true]);
    rig.run(FADE_SECONDS + 2 * FRAME);
    // The race, not the city, says whether a car of its own is stored: what it is drawn as tells.
    expect([wreck.group.visible, wreck.ghost], "gone").toEqual([false, false]);
    rig.run(2);
    expect(wreck.group.visible, "still").toBe(false);
    rig.engine["standTrafficCar"](wreck, own().group.position.x + 12, own().group.position.z, 0, null);
    rig.run(2 * FADE_SECONDS);
  });

  // mutation: sed -i 's/    if (!atOnce \&\& car.crashed \&\& car.group.visible \&\& this.carFades.clear(id, car)) return;/    void atOnce;/' src/game/engine/engine.ts
  it("when the city clears a wreck away, then it goes as the wreck it is, others passing through it, and is stored once it has gone; a whole car is stored at once", () => {
    const id = rig.cars().findIndex((car) => car !== own());
    const wreck = rig.cars()[id]!;
    const store = () => rig.engine["storeTrafficCar"](wreck, id);
    wreck.disable();
    store();
    expect([wreck.stored, wreck.group.visible, wreck.ghost, wreck.crashed], "going").toEqual([false, true, true, true]);
    rig.run(FADE_SECONDS + 2 * FRAME);
    store();
    expect([wreck.stored, wreck.group.visible, wreck.ghost], "stored").toEqual([true, false, false]);
    rig.engine["standTrafficCar"](wreck, own().group.position.x + 12, own().group.position.z, 0, null);
    store();
    expect([wreck.stored, wreck.group.visible], "whole").toEqual([true, false]);
  });
});
