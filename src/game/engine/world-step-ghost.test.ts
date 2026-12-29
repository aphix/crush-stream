import { describe, expect, it } from "vitest";
import { launch, makeCar } from "../contact/crash-scenarios.test-util.ts";
import { QUIET_HZ } from "../kernel/constants.ts";
import { INPUT_BYTES } from "../match/highlights.ts";
import { agreement, recordFlat } from "./replay-fidelity.test-util.ts";
import { dispose } from "./world-step-lone.test-util.ts";
import { newWorld, stepWorld } from "./world-step.ts";

const STEP = 1 / QUIET_HZ;
const CLOSING_MPS = 25;

/** A car standing on the road and one driving at it from 12 m off, a second and a half later. */
function driveAt(ghost: boolean) {
  const cars = [makeCar("shape"), makeCar("shape")];
  launch(cars[0]!, 0, 0, 0, 0, 0);
  launch(cars[1]!, 0, -12, 0, 0, CLOSING_MPS);
  cars[0]!.ghost = ghost;
  const w = newWorld(cars);
  w.lone = true;
  const standing = cars[0]!.group.position.clone();
  let climbed = 0;
  for (let s = 0; s < 1.5 * QUIET_HZ; s++) {
    stepWorld(w, STEP);
    climbed = Math.max(climbed, cars[0]!.group.position.y - standing.y, cars[1]!.group.position.y - standing.y);
  }
  const out = { crashed: cars.some((car) => car.crashed), moved: cars[0]!.group.position.distanceTo(standing), speed: cars[1]!.velocity.length(), climbed };
  dispose(cars);
  return out;
}

describe("given a car a reset has just put back on the road and one that drives straight at it at 25 m/s", () => {
  // mutation: sed -i 's/ || cars\[a\]!.ghost || cars\[b\]!.ghost) continue;/) continue;/' src/game/engine/world-step.ts
  it("when they meet, then the one passes through the other: neither is wrecked, pushed or lifted onto the other's roof; without the reset both are wrecked", () => {
    const soft = driveAt(true);
    expect(soft.crashed, "a wreck").toBe(false);
    expect(soft.moved, "metres the standing one moved").toBeLessThan(0.05);
    expect(soft.climbed, "metres either rose").toBeLessThan(0.05);
    expect(soft.speed, "the other drove on (m/s)").toBeGreaterThan(CLOSING_MPS - 3);
    expect(driveAt(false).crashed, "control").toBe(true);
  });
});

describe("given a head-on of two cars and a third, just put back, that drives through the wrecks", () => {
  // mutation: sed -i '/^        cars\[j\]!.ghost = (inp\[o + 3\]! \& 16) !== 0;/d' src/game/engine/engine-replay.ts
  it("when its clip is replayed, then the third passes through them again and every car is where it was, to the bit", () => {
    const rec = recordFlat([{ x: 0, z: -14, yaw: 0, speed: 22 }, { x: 0.3, z: 14, yaw: Math.PI, speed: 22 }, { x: -20, z: 1, yaw: Math.PI / 2, speed: 16, ghostFor: 2.2 }], 9, true, [], undefined, null, false, true);
    const { clip } = rec;
    const third = clip.cars.findIndex((car) => car.slot === 2);
    expect(third, "the third car is in the clip").toBeGreaterThanOrEqual(0);
    let soft = 0;
    for (let s = 0; s < clip.h.length; s++) if ((clip.inputs[(s * clip.cars.length + third) * INPUT_BYTES + 3]! & 16) !== 0) soft++;
    expect(soft, "steps it passed through the others").toBeGreaterThan(50);
    const a = agreement(rec);
    expect(a.wreckMismatch, "car-steps a wreck in one run only").toBe(0);
    expect(a.pose.max, "metres off the live run").toBe(0);
    expect(a.vel.max, "m/s off the live run").toBe(0);
  });
});
