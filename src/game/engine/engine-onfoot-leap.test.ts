import * as THREE from "three";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { detCos, detSin, hypot2 } from "../kernel/physics-core.js";
import { DOING } from "../net/body-codec.ts";
import { LEAP } from "../present/walker-leap-moves.ts";
import { FOOT_TOUCH, PAD_BUTTON } from "../vehicle/gamepad.ts";
import { PREFAB } from "../world/constants.ts";
import { activeGround } from "../world/ground.ts";
import { FRAME, OnFootRig } from "./engine-onfoot.test-util.ts";

const LINK = "#scene=openworld&seed=beef";
/** He stands this far (m) from the middle of a bench 0.6 m deep. */
const BEFORE_BENCH = 0.95;
/** Longer than any leap here takes (s). */
const LEAP_S = 1.6;
/** The car that meets him: its speed (m/s), how far off (m) it starts, and how near (m) it is when he jumps: he is at the top of his jump then. */
const CAR_MPS = 9;
const CAR_FROM = 9;
const JUMPS_AT = 5;

// One engine for the file: a second `CrashEngine` in the same process never resolves `ready`.
let rig: OnFootRig;

/** What this machine tells the others he does. */
const says = (): number => rig.engine["openWorld"]["players"]!["saysDoing"][rig.engine["seat"].carIndex]!;

/** The poll after a touch or a pad button has gone down. */
function press(button: number, finger: boolean): void {
  if (finger) rig.engine.touch.held = 1 << button;
  else rig.engine.touch.tapped = 1 << button;
  rig.engine["pollInput"](FRAME);
  rig.engine.touch.held = 0;
}

/** He stands on the road before his car's nose, facing away from it. */
function onRoad(): { x: number; z: number; yaw: number } {
  const car = rig.cars()[0]!.group;
  const ahead = car.getWorldDirection(new THREE.Vector3());
  const yaw = Math.atan2(ahead.x, ahead.z);
  const spot = { x: car.position.x + 5 * detSin(yaw), z: car.position.z + 5 * detCos(yaw), yaw };
  rig.getOut();
  rig.standAt(spot.x, spot.z, yaw);
  return spot;
}

/** He stands before a street bench still on its spot, facing it: which prop it is, where, and the way over it. */
function beforeBench(): { index: number; x: number; z: number; yaw: number } {
  const heightAt = (x: number, z: number): number => activeGround().heightAt(x, z);
  for (const [index, { prefab, x, z, yaw: turned }] of rig.engine["onFoot"]["host"].props().entries()) {
    if (prefab !== PREFAB.bench || rig.engine["race"].propKnocked(index)) continue;
    for (const side of [Math.PI / 2, -Math.PI / 2]) {
      const yaw = turned + side;
      const [dx, dz] = [BEFORE_BENCH * detSin(yaw), BEFORE_BENCH * detCos(yaw)];
      // Level ground on both sides of it.
      if ([1, -1, -1.6].some((far) => Math.abs(heightAt(x + far * dx, z + far * dz) - heightAt(x, z)) > 0.02)) continue;
      rig.standAt(x - dx, z - dz, yaw);
      const at = rig.torso();
      if (rig.walker().state === "stand" && hypot2(at.x - x + dx, at.z - z + dz) < 0.05 && !rig.engine["openWorld"].wallBetween(at.x, at.y, at.z, x + 2 * dx, at.y, z + 2 * dz)) return { index, x, z, yaw };
    }
  }
  throw new Error("no bench to stand before");
}

beforeAll(async () => {
  rig = await OnFootRig.boot(LINK);
  rig.run(1);
});
beforeEach(() => {
  rig.engine["race"].resetProps();
  rig.engine["ragdolls"].clearProps();
  rig.freshAtWheel();
});
afterAll(() => rig.dispose());

describe("given the real engine in the open world, its player on foot on the road", () => {
  // mutation: sed -i 's/^    this.openWorld.ownDoes(leaps ? DOING.leap : interact.does()/    this.openWorld.ownDoes(interact.does()/' src/game/engine/engine.ts
  it("when Space, a pad's RB or the touch strip's Jump goes down, then he leaves the ground, the others are told he leaps, and he stands again where he was", () => {
    onRoad();
    const ways: [string, () => void][] = [["Space", () => rig.press("Space")], ["RB", () => press(PAD_BUTTON.rb, false)], ["the touch button", () => press(FOOT_TOUCH.jump, true)]];
    for (const [way, jump] of ways) {
      const from = rig.torso();
      jump();
      rig.run(0.5);
      expect(rig.walker().state, `${way}: half a second on`).toBe("leap");
      expect(rig.torso().y - from.y, `${way}: how far up (m)`).toBeGreaterThan(0.3);
      expect(says(), `${way}: what the others hear`).toBe(DOING.leap);
      rig.run(LEAP_S - 0.5);
      expect(rig.walker().state, `${way}: after it`).toBe("stand");
      expect(says(), `${way}: what they hear then`).toBe(DOING.none);
      expect(rig.torso().distanceTo(from), `${way}: how far off (m)`).toBeLessThan(0.15);
    }
  });

  // mutation: sed -i 's/^const WAIST = 1.15;/const WAIST = 0.4;/' src/game/present/walker-leap.ts
  it("when he presses Space before a street bench, then he goes over it and stands on its far side, and the bench stands where it stood", () => {
    const { index, x, z, yaw } = beforeBench();
    rig.press("Space");
    rig.run(0.3);
    expect(rig.walker().leap.kind, "a vault").toBe(LEAP.vault);
    rig.run(LEAP_S);
    const at = rig.torso();
    expect(rig.walker().state).toBe("stand");
    expect((at.x - x) * detSin(yaw) + (at.z - z) * detCos(yaw), "how far past its middle (m)").toBeGreaterThan(0.4);
    expect(rig.engine["race"].propKnocked(index), "it is knocked").toBe(false);
  });

  // mutation: sed -i 's/^      if (!runsDown(cars\[i\]!, _torso.x, _torso.z, feet)) continue;/      if (walker.state !== "stand" || !runsDown(cars[i]!, _torso.x, _torso.z, feet)) continue;/' src/game/engine/engine-onfoot.ts
  it("when a car meets him at the top of his jump, then it throws him as it does a man on the road", () => {
    const { x, z, yaw } = onRoad();
    const car = rig.cars()[1]!;
    rig.place(1, 0, 0);
    car.spawnFacing(x + CAR_FROM * detSin(yaw), z + CAR_FROM * detCos(yaw), yaw + Math.PI, CAR_MPS);
    let jumped = false;
    let met = "";
    for (let t = 0; t < 2 && met === ""; t += FRAME) {
      const gap = hypot2(car.group.position.x - x, car.group.position.z - z);
      if (!jumped && gap < JUMPS_AT) {
        rig.press("Space");
        jumped = true;
      }
      const before = rig.walker().state;
      rig.run(FRAME);
      if (jumped && rig.walker().state === "down") met = before;
    }
    expect(met, "what he was doing when it threw him").toBe("leap");
  });
});
