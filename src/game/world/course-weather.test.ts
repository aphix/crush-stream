import { afterEach, describe, expect, it } from "vitest";
import { firstMismatch } from "../kernel/compare-arrays.test-util.ts";
import { QUIET_HZ } from "../kernel/constants.ts";
import { hypot2 } from "../kernel/physics-core.js";
import { applyDrive, idleDrive } from "../vehicle/car-drive.ts";
import { makeCar } from "../vehicle/ground-probe.test-util.ts";
import { blankAiCar } from "../ai/derby-ai.ts";
import { PoliceBrain } from "../ai/police.ts";
import { RaceBrain } from "../ai/race-ai.ts";
import { setGround } from "./ground.ts";
import { course, makeWorld, raceOnce } from "./race-world.test-util.ts";

const SLICE = 1 / QUIET_HZ;
const stunt = course("stunt");
const { path } = stunt;
const inTunnel = Array.from(path.tunnel.keys()).filter((k) => path.tunnel[k] === 1);
const middle = inTunnel[inTunnel.length >> 1]!;

afterEach(() => {
  stunt.ground().setFrost(0, 0);
  setGround(null);
});

/** Metres a sedan at 11 m/s, its brake down, goes from sample `k` of the course before it stands. */
function stopsFrom(k: number): number {
  setGround(stunt.ground());
  const car = makeCar("sedan");
  car.spawnFacing(path.x[k]!, path.z[k]!, Math.atan2(path.tx[k]!, path.tz[k]!), 11);
  const input = { ...idleDrive(), brake: 1 };
  for (let slice = 0; slice < 20 / SLICE && hypot2(car.velocity.x, car.velocity.z) > 0.3; slice++) {
    applyDrive(car, input, SLICE);
    car.integrate(SLICE);
  }
  return hypot2(car.group.position.x - path.x[k]!, car.group.position.z - path.z[k]!);
}

describe("given the stunt course, whose road runs through a tunnel", () => {
  // mutation: sed -i 's/(isDry ? DRY_GRIPS : w.grips)/w.grips/' src/game/world/surfaces.ts
  it.each([
    { name: "snow", ice: 0, snow: 1, most: 0.35 },
    { name: "ice", ice: 1, snow: 0, most: 0.25 },
    { name: "sleet", ice: 0.5, snow: 0.3, most: 0.625 },
    { name: "no ice or snow", ice: 0, snow: 0, most: 1 },
  ])("when $name lies on it, then its road grips $most of dry asphalt at most, and all across the tunnel's floor what it does in the dry", ({ ice, snow, most }) => {
    const ground = stunt.ground();
    ground.setFrost(ice, snow);
    let open = 0;
    for (let k = 0; k < path.count; k += 5) {
      const grip = ground.frictionAt(path.x[k]!, path.z[k]!, path.y[k]! + 0.3);
      if (path.tunnel[k] === 1 || path.tunnel[(k + 2) % path.count] === 1 || path.tunnel[(k - 3 + path.count) % path.count] === 1) continue;
      open++;
      expect(grip, `on the open road at sample ${k}`).toBeLessThanOrEqual(most);
    }
    expect(open, "samples of open road").toBeGreaterThan(100);
    for (const k of inTunnel.slice(2, -2)) {
      for (const across of [-path.half[k]!, 0, path.half[k]!]) {
        const x = path.x[k]! + path.tz[k]! * across;
        const z = path.z[k]! - path.tx[k]! * across;
        ground.setFrost(0, 0);
        const dry = ground.frictionAt(x, z);
        ground.setFrost(ice, snow);
        expect(ground.frictionAt(x, z), `${across.toFixed(1)} m across the tunnel at sample ${k}`).toBe(dry);
      }
    }
  });

  // mutation: sed -i 's/const slick = Math.max(activeGround().slick, wheelGrips \/ standing);/const slick = activeGround().slick;/' src/game/vehicle/car-drive.ts
  it("when snow lies on it and a car brakes, then in the tunnel it stops as in the dry and outside it needs over half as far again", () => {
    const start = 40;
    const dry = { inside: stopsFrom(middle), outside: stopsFrom(start) };
    stunt.ground().setFrost(0, 1);
    expect(stopsFrom(middle), "in the tunnel (m)").toBeCloseTo(dry.inside, 6);
    expect(stopsFrom(start), "outside (m)").toBeGreaterThan(1.5 * dry.outside);
  });

  // mutation: sed -i 's/ground.isUnderRoof(self.x, self.z) ? surf : roadNow(surf);/roadNow(surf);/' src/game/ai/cop-brain.ts
  it("when snow lies on it, then a patrol car's driver turns the wheel in the tunnel as in the dry and outside counts on less", () => {
    setGround(stunt.ground());
    const police = new PoliceBrain(stunt, new RaceBrain(stunt, 1), 1, 1, 7);
    const turnsAt = (k: number): number => {
      const self = { ...blankAiCar(1), x: path.x[k]!, y: path.y[k]!, z: path.z[k]!, vx: path.tx[k]! * 20, vz: path.tz[k]! * 20 };
      police.think(self, [blankAiCar(0), self], SLICE);
      return police["turnMax"];
    };
    const dry = { inside: turnsAt(middle), outside: turnsAt(40) };
    stunt.ground().setFrost(0, 1);
    expect(turnsAt(middle), "in the tunnel (rad/s)").toBe(dry.inside);
    expect(turnsAt(40), "outside (rad/s)").toBeLessThan(0.8 * dry.outside);
  });

  // mutation: sed -i 's/  return path.tunnel\[k\] === 1 ? surf : roadNow(surf);/  return surf;/' src/game/ai/race-ai.ts
  // mutation: sed -i 's/^const WARY = 0.7;/const WARY = 2.5;/' src/game/ai/road-grip.ts
  it("when eight AI drivers race on it in snow, then all are home with no car put back on the road, a tenth slower than in the dry at least and three fifths at most", () => {
    const world = makeWorld();
    world.skin = false;
    world.race.enter();
    const dry = raceOnce(world, stunt, 300, 7, 0.35, undefined, 7);
    stunt.ground().setFrost(0, 1);
    const snowed = raceOnce(world, stunt, 300, 7, 0.35, undefined, 7);
    world.race.exit();
    expect(snowed.finished, "cars home in snow").toBe(8);
    expect(snowed.respawns, "cars put back on the road in snow").toBe(0);
    expect(snowed.winner / dry.winner, `the winner's time over the dry one's (${dry.winner.toFixed(1)} s)`).toBeGreaterThan(1.1);
    expect(snowed.winner / dry.winner, "the winner's time over the dry one's").toBeLessThan(1.6);
  }, 120_000);
});

describe("given a course that lay under ice and snow and is dry again", () => {
  // mutation: sed -i 's/^    if (slick === 1) {/    if (slick === 2) {/; s/Math.min(DRY_GRIPS\[surface\]!, this.slick)/Math.min(0.99, this.slick)/' src/game/world/ground.ts
  it("when the race of before is run on it, then every car takes the same line, to the bit", () => {
    const eight = course("figure-8");
    const world = makeWorld();
    world.skin = false;
    world.race.enter();
    const linesOf = (): number[] => {
      const lines: number[] = [];
      raceOnce(world, eight, 60, 7, 0.35, (n) => void (n % 30 === 0 && lines.push(...world.live().flatMap(({ group, velocity }) => [group.position.x, group.position.z, velocity.x, velocity.z]))));
      return lines;
    };
    const before = linesOf();
    eight.ground().setFrost(1, 1);
    eight.ground().setFrost(0, 0);
    expect(firstMismatch(linesOf(), before), "the first number that differs").toBeUndefined();
    expect(before.length, "numbers compared").toBeGreaterThan(1000);
    world.race.exit();
  }, 120_000);
});
