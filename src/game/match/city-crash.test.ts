import { describe, expect, it } from "vitest";
import { FRAME_HZ } from "../kernel/constants.ts";
import { CLASSES } from "../vehicle/vehicle-classes.ts";
import { CityCrashGate, SpeedLoss } from "./city-crash.ts";

const DT = 1 / FRAME_HZ;
/** The barrier speed (m/s) that wrecks a sedan. */
const WRECK_MPS = 15.6;

describe("given the car the player drives in the open world, no crash behind it", () => {
  const cases = [
    { it: "when its driver is thrown out of a car that lost no speed, then the crash earns the cinematic", thrown: true, lost: 0, earned: true },
    { it: "when it loses as much speed as the crash that wrecks it, then the crash earns it", thrown: false, lost: WRECK_MPS, earned: true },
    { it: "when it loses a little less than that, then the crash does not", thrown: false, lost: WRECK_MPS - 0.1, earned: false },
    { it: "when it bumps a fender at walking pace, then the crash does not", thrown: false, lost: 1.5, earned: false },
  ] as const;

  // mutation: sed -i 's/!(thrown || lost >= wreck)/!(lost >= 0)/' src/game/match/city-crash.ts
  for (const testCase of cases) {
    it(testCase.it, () => {
      expect(new CityCrashGate().earns(10, testCase.thrown, testCase.lost, WRECK_MPS), "earned").toBe(testCase.earned);
    });
  }
});

describe("given a crash that has just earned the cinematic", () => {
  // mutation: sed -i 's/now - this.last < CITY_CINE_REST || //' src/game/match/city-crash.ts
  it("when its driver is thrown a second later, then that earns no second one, and a crash six seconds later does", () => {
    const gate = new CityCrashGate();
    expect(gate.earns(10, false, 20, WRECK_MPS), "the first").toBe(true);
    expect(gate.earns(11, true, 0, WRECK_MPS), "a second later").toBe(false);
    expect(gate.earns(16, false, 20, WRECK_MPS), "six seconds later").toBe(true);
  });

  // mutation: sed -i '/^  ended(now: number): void {/,/^  }/s/this.last = now;/void now;/' src/game/match/city-crash.ts
  it("when the cinematic runs for eight seconds, then the rest is counted from its end", () => {
    const gate = new CityCrashGate();
    gate.earns(10, true, 0, WRECK_MPS);
    gate.ended(18);
    expect(gate.earns(20, true, 0, WRECK_MPS), "two seconds after the end").toBe(false);
    expect(gate.earns(24, true, 0, WRECK_MPS), "six seconds after the end").toBe(true);
  });
});

/** The most speed (m/s) counted as lost to a crash while a car slows from `from` m/s at `rate` m/s² to a stand. */
function mostLost(from: number, rate: number): number {
  const loss = new SpeedLoss();
  loss.begin(from);
  let most = 0;
  for (let slowed = 0; slowed < from; ) {
    slowed = Math.min(from, slowed + rate * DT);
    most = Math.max(most, loss.step(from - slowed, DT));
  }
  return most;
}

describe("given a car at 40 m/s", () => {
  // mutation: sed -i 's/^const BRAKING = 30;/const BRAKING = 5;/' src/game/match/city-crash.ts
  it("when it brakes to a stand as hard as the hardest-braking class can, then it has lost nothing to a crash", () => {
    const hardest = Math.max(...Object.values(CLASSES).map((stats) => stats.brake));
    expect(hardest, "a brake to test with (m/s²)").toBeGreaterThan(20);
    expect(mostLost(40, hardest), "speed lost to a crash (m/s)").toBeLessThan(1);
  });

  // mutation: sed -i 's/^    return this.kept - speed;/    return 0;/' src/game/match/city-crash.ts
  it("when a wall stops it in a tenth of a second, then nearly all its speed is lost to the crash", () => {
    expect(mostLost(40, 400), "speed lost to the crash (m/s)").toBeGreaterThan(35);
  });
});
