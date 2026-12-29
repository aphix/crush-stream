import { afterEach, describe, expect, it } from "vitest";
import { type Block, LeapCourse } from "./walker-leap.test-util.ts";
import { RUN_SPEED, SPRINT_SPEED, WALK_SPEED } from "./walker-locomotion.ts";

/** The near face of what stands before him (z, m), and half its width (m): a headstone's. */
const FACE = 4;
const HALF = 0.28;
/** The first of his legs' parts (`PARTS`), and the last. */
const LEGS = [6, 7, 8, 9, 10, 11] as const;

let course: LeapCourse | null = null;
afterEach(() => {
  course?.dispose();
  course = null;
});

async function before(block: Partial<Block> & { top: number }): Promise<LeapCourse> {
  course?.dispose();
  course = await LeapCourse.of([{ x0: -HALF, x1: HALF, z0: FACE, z1: FACE + 0.22, ...block }]);
  return course;
}

/** He pushes along `heading` at `speed` m/s until he is at it and 3 s more: how near (m) the middle of his chest came to its face, how far (m) a leg of his stands past it within its width at the end, and how he ended. */
function pushes(c: LeapCourse, speed: number, heading = 0): { chest: number; past: number; state: string } {
  let chest = Infinity;
  c.run(FACE / speed + 3, () => {
    c.walker.heading = heading;
    c.walker.command = speed;
    c.walker.ask();
    if (Math.abs(c.part(0).x) < HALF) chest = Math.min(chest, FACE - c.part(0).z);
  });
  const legs = LEGS.map((part) => c.part(part)).filter(({ x }) => Math.abs(x) < HALF);
  return { chest, past: Math.max(...legs.map(({ z }) => z - FACE)), state: c.walker.state };
}

describe("given something too high to step on and too low to meet his chest", () => {
  for (const top of [0.5, 0.6, 0.85, 0.95, 1.1])
    // mutation: sed -i 's/^    if (!this.met) return;/    return;/' src/game/present/ragdoll-walker.ts
    it(`when it is ${top} m high and he walks, runs or sprints on against it, then he stops before it, no leg past its face`, async () => {
      for (const speed of [WALK_SPEED, RUN_SPEED, SPRINT_SPEED]) {
        const { chest, past, state } = pushes(await before({ top }), speed);
        expect(chest, `at ${speed} m/s: his chest's middle from its face (m)`).toBeGreaterThan(0.15);
        expect(chest, `at ${speed} m/s: control, he came up to it (m)`).toBeLessThan(0.3);
        expect(past, `at ${speed} m/s: a leg past its face (m)`).toBeLessThan(0);
        expect(state).toBe("stand");
      }
    });

  // mutation: sed -i 's/^    this.along = Math.abs(detSin(turn));/    this.along = 0;/' src/game/present/ragdoll-walker.ts
  it("when it is a long low wall and he goes at it aslant, then he goes along it and does not come nearer", async () => {
    const c = await before({ x0: -8, x1: 8, top: 0.8 });
    let nearest = Infinity;
    c.run(5, () => {
      c.walker.heading = 0.8;
      c.walker.command = WALK_SPEED;
      c.walker.ask();
      nearest = Math.min(nearest, FACE - c.part(0).z);
    });
    expect(nearest, "his chest's middle from its face (m)").toBeGreaterThan(0.13);
    const from = c.part(0).x;
    c.run(1, () => c.walker.ask());
    expect(c.part(0).x - from, "how far along it he goes in a second (m)").toBeGreaterThan(0.6);
  });

  // mutation: sed -i 's/^const SLOWS = 12;/const SLOWS = 0.1;/' src/game/present/ragdoll-walker.ts
  it("when he stands at it and jumps, then he is over it as before", async () => {
    const c = await before({ top: 0.85 });
    pushes(c, WALK_SPEED);
    c.walker.command = WALK_SPEED;
    const over = c.leap(1.6);
    expect(over.kinds).toBe("vault");
    expect(over.z, "how far on he is (m)").toBeGreaterThan(FACE + 0.5);
    expect(over.state).toBe("stand");
  });

  // mutation: sed -i 's/^const FACE_FROM = WALK_STEP + 0.02;/const FACE_FROM = 0.2;/; /private steps(/s/$/ if (this.level > -9) return false;/' src/game/present/ragdoll-walker.ts
  it("when it is a kerb's height or a stair's, then nothing stops him", async () => {
    const c = await before({ x0: -8, x1: 8, z1: FACE + 6, top: 0.28 });
    c.run(FACE / WALK_SPEED + 3, () => {
      c.walker.heading = 0;
      c.walker.command = WALK_SPEED;
      c.walker.ask();
    });
    expect(c.part(0).z, "how far on he is (m)").toBeGreaterThan(FACE + 1);
    expect(c.walker.floor.level).toBeCloseTo(0.28, 2);
  });
});

describe("given a wall higher than he is, as the next house's over a roof", () => {
  // mutation: sed -i 's/^    if (!this.met) return;/    return;/' src/game/present/ragdoll-walker.ts
  it("when he walks, runs or sprints on against it, then his chest's middle stays 0.14 m or more before it and no leg is past its face", async () => {
    for (const speed of [WALK_SPEED, RUN_SPEED, SPRINT_SPEED]) {
      const { chest, past, state } = pushes(await before({ x0: -8, x1: 8, z1: FACE + 3, top: 5 }), speed);
      expect(chest, `at ${speed} m/s: his chest's middle from its face (m)`).toBeGreaterThan(0.14);
      expect(chest, `at ${speed} m/s: control, he came up to it (m)`).toBeLessThan(0.3);
      expect(past, `at ${speed} m/s: a leg past its face (m)`).toBeLessThan(0);
      expect(state).toBe("stand");
    }
  });
});

describe("given a fence 5 cm thick and 0.45 m high, as round the park's trees", () => {
  // mutation: sed -i 's/^const FACE_FROM = WALK_STEP + 0.02;/const FACE_FROM = 0.49;/' src/game/present/ragdoll-walker.ts
  it("when he walks at it square and aslant, then no leg of his is over 3 cm in it at any time", async () => {
    for (const heading of [0, 0.8]) {
      const c = await before({ x0: -8, x1: 8, z1: FACE + 0.05, top: 0.45 });
      let deepest = -Infinity;
      c.run(5, () => {
        c.walker.heading = heading;
        c.walker.command = WALK_SPEED;
        c.walker.ask();
        // A shin or shoe reaches this far (m) about its middle at the least.
        for (const part of LEGS) if (c.part(part).y < 0.45) deepest = Math.max(deepest, c.part(part).z + 0.04 - FACE);
      });
      expect(deepest, `heading ${heading}: how far in a leg came (m)`).toBeLessThan(0.03);
      expect(deepest, `heading ${heading}: control, he came up to it (m)`).toBeGreaterThan(-0.2);
    }
  });
});
