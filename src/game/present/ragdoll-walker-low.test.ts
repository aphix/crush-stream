import { afterEach, describe, expect, it } from "vitest";
import { type Block, FRAME, LeapCourse } from "./walker-leap.test-util.ts";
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

describe("given a man set down with his middle in the side of a building", () => {
  /** He is set down `deep` m in, facing `yaw`, and goes at `speed` m/s from the first frame, for a second. */
  async function setDown(deep: number, yaw: number, speed: number): Promise<LeapCourse> {
    course?.dispose();
    course = await LeapCourse.of([{ x0: -2, x1: 2, z0: -3, z1: deep, top: 5 }]);
    // Stood up again once the world has stepped: from his first frame he sees what he is in.
    course.frame(FRAME);
    course.restand();
    course.walker.heading = yaw;
    course.walker.command = speed;
    return course;
  }

  // mutation: sed -i 's/^    const leash = inWall ? 0 : LEASH \* this.size;/    const leash = LEASH * this.size;/' src/game/present/ragdoll-walker.ts
  it("when he is 4 cm or 10 cm in it and stands or walks any way from the first frame, then it puts him out and he stays on his feet", async () => {
    for (const deep of [0.04, 0.1]) {
      for (const speed of [0, WALK_SPEED]) {
        for (let way = 0; way < 8; way++) {
          const c = await setDown(deep, (way * Math.PI) / 4, speed);
          let state = "stand";
          c.run(1, () => {
            if (speed > 0) c.walker.ask();
            if (state === "stand") state = c.walker.state;
          });
          const where = `${deep} m in, ${speed} m/s, way ${way}`;
          expect(state, where).toBe("stand");
          expect(c.part(0).z, `${where}: his chest's middle (m)`).toBeGreaterThan(deep + 0.05);
        }
      }
    }
  });

  // mutation: sed -i 's/^    if (middle === 0) {/    if (false) {/' src/game/present/ragdoll-walker.ts
  it("when he walks straight out of it, then nothing holds him back: he is over 0.9 m out after a second", async () => {
    for (const deep of [0.04, 0.1]) {
      const c = await setDown(deep, 0, WALK_SPEED);
      c.run(1, () => c.walker.ask());
      expect(c.part(0).z - deep, `${deep} m in`).toBeGreaterThan(0.9);
    }
  });
});

describe("given a man whose frames are 4 ms long but for one of 80 ms every fifth of a second", () => {
  // mutation: sed -i 's/^    return this.late === dt ? last : now + (last - now) \* (dt \/ this.late);/    return last;/' src/game/present/walker-gait.ts
  it("when he walks, runs or sprints on aslant and into a wall, then no frame reads as a blow: he stays on his feet at over nine tenths of his strength", async () => {
    for (const speed of [WALK_SPEED, RUN_SPEED, SPRINT_SPEED]) {
      const c = await before({ x0: -8, x1: 8, z1: FACE + 3, top: 5 });
      let least = 1;
      let time = 0;
      for (let frame = 0; time < FACE / speed + 1.5; frame++) {
        const dt = frame % 30 === 29 ? 0.08 : FRAME / 4;
        time += dt;
        c.walker.heading = 0.4;
        c.walker.command = speed;
        c.walker.ask();
        c.frame(dt);
        least = Math.min(least, c.walker.strength);
      }
      expect(c.walker.state, `${speed} m/s`).toBe("stand");
      expect(FACE - c.part(0).z, `${speed} m/s: control, he came up to the wall (m)`).toBeLessThan(0.35);
      expect(least, `${speed} m/s: his least strength`).toBeGreaterThan(0.9);
    }
  });
});

describe("given a man who sprints aslant at a long low fence, his frames 4 ms long but for one of 80 ms now and then", () => {
  // mutation: sed -i 's/^    dz -= swung \* this.keptOff\[1\]!;/    void swung;/' src/game/present/ragdoll-walker.ts
  it("when it keeps him off and he goes on along it, then his own step aside is no blow: he keeps over nine tenths of his strength", async () => {
    for (const heading of [0.8, 1, 1.2]) {
      const c = await before({ x0: -8, x1: 40, z0: 1, z1: 1.05, top: 0.45 });
      let least = 1;
      let time = 0;
      for (let frame = 0; time < 2.5; frame++) {
        const dt = frame % 20 === 19 ? 0.08 : FRAME / 4;
        time += dt;
        c.walker.heading = heading;
        c.walker.command = SPRINT_SPEED;
        c.walker.ask();
        c.frame(dt);
        least = Math.min(least, c.walker.strength);
      }
      expect(1 - c.part(0).z, `heading ${heading}: control, he goes along it (m off)`).toBeLessThan(0.4);
      expect(least, `heading ${heading}: his least strength`).toBeGreaterThan(0.9);
    }
  });
});

describe("given a man who has walked up to a wall and is struck there", () => {
  // mutation: sed -i 's/^const HIT_SPAN = 3;/const HIT_SPAN = 30;/' src/game/present/ragdoll-walker.ts
  it("when the blow is 1600 N·s along the wall, then he goes down; of 200 N·s he keeps his feet", async () => {
    for (const way of [1, -1]) {
      for (const [push, state] of [[200, "stand"], [1600, "down"]] as const) {
        const c = await before({ x0: -8, x1: 8, z1: FACE + 3, top: 5 });
        pushes(c, WALK_SPEED);
        c.walker.command = 0;
        c.run(0.5);
        c.strike(way, 0, push);
        c.run(0.2);
        expect(c.walker.state, `${push} N·s, way ${way}`).toBe(state);
      }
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
