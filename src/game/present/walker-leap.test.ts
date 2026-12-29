import { afterEach, describe, expect, it } from "vitest";
import { launch, makeCar } from "../contact/crash-scenarios.test-util.ts";
import { runsDown } from "../scenes/figure-strike.ts";
import { WALL } from "../world/surfaces.ts";
import { HELD } from "../world/openworld/held-items.ts";
import { across, type Block, FRAME, LeapCourse } from "./walker-leap.test-util.ts";
import { RUN_SPEED, SPRINT_SPEED, WALK_SPEED } from "./walker-locomotion.ts";
import { WALKER_SLOT } from "./ragdoll-pool.ts";

/** Where the thing before him begins (m along his way). */
const EDGE = 6;
/** A torso's centre stands this high (m) over his feet. */
const STANDING = 1.11;

let course: LeapCourse | null = null;

async function onCourse(...args: Parameters<typeof LeapCourse.of>): Promise<LeapCourse> {
  course?.dispose();
  course = await LeapCourse.of(...args);
  return course;
}

afterEach(() => {
  course?.dispose();
  course = null;
});

describe("given a man who is stood up with his toes at a bench or a wall", () => {
  for (const top of [0.45, 0.8])
    // Two limits keep its top from being his floor, a step over his soles and a fall's height under his chest: either alone is enough here.
    // mutation: sed -i 's/this.reach.footing(x, z, yaw, soles + WALK_STEP, to)/this.reach.footing(x, z, yaw, from, to)/; s/doll: Doll, yaw: number, under = FALL_HEIGHT)/doll: Doll, yaw: number, under = HIPS)/' src/game/present/ragdoll-walker.ts
    it(`when it is ${top} m high, then he stands before it on the ground, not on it, and stays on his feet`, async () => {
      const c = await onCourse([across(0.1, 0.5, top)]);
      c.restand();
      expect(c.walker.floor.level, "his floor (m)").toBeCloseTo(0, 2);
      c.run(1);
      expect(c.walker.state).toBe("stand");
    });

  // mutation: sed -i 's/this.reach.footing(x, z, yaw, soles + WALK_STEP, to)/this.reach.footing(x, z, yaw, from, to)/' src/game/present/ragdoll-walker.ts
  it("when he jumps on the spot with his heels at a low wall, then he comes down on the ground before it, not on it, and stays on his feet", async () => {
    const c = await onCourse([across(-0.56, 0.5, 0.8)]);
    const jump = c.leap(1.5);
    expect(jump.kinds, "control: he jumps").toBe("jump");
    expect(jump.level, "his floor (m)").toBeCloseTo(0, 2);
    expect(jump.state).toBe("stand");
  });
});

describe("given a man who is stood up where something stands already", () => {
  // mutation: sed -i 's/doll: Doll, yaw: number, under = FALL_HEIGHT)/doll: Doll, yaw: number, under = HIPS)/' src/game/present/ragdoll-walker.ts
  it("when it is a bench's seat, then he is on his feet all along and out beside it a second later", async () => {
    const c = await onCourse([across(-0.25, 0.5, 0.48)]);
    c.restand();
    let falls = false;
    c.run(1, () => {
      falls ||= c.walker.state !== "stand";
    });
    expect(falls, "he falls").toBe(false);
    expect(c.walker.floor.level, "his floor (m)").toBeCloseTo(0, 2);
    expect(Math.abs(c.part(0).z), "his middle off the bench's (m)").toBeGreaterThan(0.25);
  });

  // mutation: sed -i 's/doll: Doll, yaw: number, under = FALL_HEIGHT)/doll: Doll, yaw: number, under = HIPS)/' src/game/present/ragdoll-walker.ts
  it("when it is a car's bonnet, then he does not take it for his floor and fall off it", async () => {
    const c = await onCourse([]);
    const car = makeCar();
    launch(car, 0, 2, Math.PI, 0, 0);
    c.cars.push(car);
    // The car's body is in the dummies' world while somebody is near it.
    c.run(0.5);
    c.restand();
    let falls = false;
    c.run(2, () => {
      falls ||= c.walker.state !== "stand";
    });
    expect(falls, "he falls").toBe(false);
  });
});

describe("given a walker with nothing before him", () => {
  // mutation: sed -i 's/^export const JUMP = 3.1;/export const JUMP = 6;/' src/game/present/walker-leap-moves.ts
  it("when he jumps standing, then his feet go half a metre up and he is back where he stood inside 1.2 s", async () => {
    const c = await onCourse([]);
    const jump = c.leap(1.2, { stops: true });
    expect(jump.kinds).toBe("jump");
    expect(jump.peak - STANDING, "how far up (m)").toBeGreaterThan(0.45);
    expect(jump.peak - STANDING, "how far up (m)").toBeLessThan(0.65);
    expect(jump.state).toBe("stand");
    expect(Math.abs(jump.z), "how far off (m)").toBeLessThan(0.1);
  });

  // mutation: sed -i 's/^    loco.speed = leap.level;/    loco.speed = 0;/' src/game/present/ragdoll-walker.ts
  it("when he jumps at a run, then he clears 2 to 3.5 m and runs on without a stumble", async () => {
    const c = await onCourse([]);
    c.goTo(3, RUN_SPEED);
    const from = c.part(0).z;
    const jump = c.leap(1);
    expect(jump.landedZ - from, "how far (m)").toBeGreaterThan(2);
    expect(jump.landedZ - from, "how far (m)").toBeLessThan(3.5);
    expect(jump.least, "strength after it").toBe(1);
    expect(c.walker.loco.speed, "his speed after it (m/s)").toBeGreaterThan(0.9 * RUN_SPEED);
  });

  // mutation: sed -i 's/this.state === "stand" \&\& this.strength >= LEAP_STRENGTH/this.strength >= LEAP_STRENGTH/' src/game/present/ragdoll-walker.ts
  it("when he is asked to jump again in the air, then nothing comes of it", async () => {
    const c = await onCourse([]);
    c.walker.jump();
    c.run(0.4);
    expect(c.walker.state).toBe("leap");
    expect(c.walker.jump(), "a jump off nothing").toBe(false);
  });
});

describe("given a walker who has just asked to jump", () => {
  // mutation: sed -i 's/^    this.leaping = false;$/    void this.leaping;/' src/game/present/ragdoll-walker.ts
  it("when a blow fells him before he is off the ground, then he does not jump by himself once he is up again", async () => {
    const c = await onCourse([]);
    expect(c.walker.jump(), "control: the jump is taken").toBe(true);
    c.walker.drop();
    let leaps = false;
    c.run(12, () => {
      c.walker.ask();
      leaps ||= c.walker.state === "leap";
    });
    expect(c.walker.state, "up again").toBe("stand");
    expect(leaps, "he leaps").toBe(false);
  });
});

describe("given something up to his waist before a runner", () => {
  const things: readonly { it: string; blocks: readonly Block[]; hand: boolean }[] = [
    { it: "a railing", blocks: [across(EDGE, 0.06, 1)], hand: true },
    { it: "a low wall", blocks: [across(EDGE, 0.3, 0.5)], hand: false },
    { it: "a bench with a back", blocks: [across(EDGE, 0.45, 0.45), across(EDGE + 0.45, 0.1, 0.85)], hand: true },
    { it: "a bench from behind", blocks: [across(EDGE, 0.1, 0.85), across(EDGE + 0.1, 0.45, 0.45)], hand: true },
    { it: "a car's bonnet", blocks: [across(EDGE, 1.6, 0.95)], hand: true },
  ];
  for (const { it: what, blocks, hand } of things)
    // mutation: sed -i 's/^export const WAIST = 1.15;/export const WAIST = 0.4;/' src/game/ai/openworld-crime/hurdles.ts
    it(`when he leaps at ${what}, then he is over it at a run, ${hand ? "a hand on it, " : ""}and runs on beyond`, async () => {
      const c = await onCourse(blocks);
      c.goTo(EDGE - 1.3, RUN_SPEED);
      const vault = c.leap(1.6);
      expect(vault.kinds).toBe("vault");
      expect(vault.slowest, "his slowest on the way (m/s)").toBeGreaterThan(0.6 * RUN_SPEED);
      expect(vault.landedZ, "where he came down (m)").toBeGreaterThan(blocks.at(-1)!.z1 + 0.3);
      if (hand) expect(vault.palmGap, "his palm from the top (m)").toBeLessThan(0.08);
      expect(vault.inside).toBe("");
      expect(vault.state).toBe("stand");
      expect(vault.least, "strength after it").toBe(1);
      expect(c.walker.loco.speed, "his speed after it (m/s)").toBeGreaterThan(0.9 * RUN_SPEED);
    });

  // mutation: sed -i 's/^const ROOM_BEYOND_S = 0.2;/const ROOM_BEYOND_S = 0.001;/' src/game/present/walker-leap-plan.ts
  it("when it is a crate with a high wall half a metre behind it, then a sprinter gets up on the crate and does not run into the wall", async () => {
    const c = await onCourse([across(EDGE, 0.8, 0.8), across(EDGE + 1.3, 0.4, 2.6)]);
    c.goTo(EDGE - 2, SPRINT_SPEED);
    const climb = c.leap(1.5, { stops: true });
    expect(climb.kinds).toBe("climb");
    expect(climb.level, "what he stands on (m)").toBeCloseTo(0.8, 2);
    expect(climb.state).toBe("stand");
    expect(climb.least, "strength after it").toBeGreaterThan(0.9);
  });

  // mutation: sed -i 's/^const DROP_MOST = 3.5;/const DROP_MOST = 60;/' src/game/present/walker-leap-plan.ts
  it("when it is a parapet with the street eight metres under it, then he gets up on it and stands there", async () => {
    const c = await onCourse([across(-5, 10, 8), across(5, 0.25, 8.45)], { start: 8 });
    c.goTo(4.4, WALK_SPEED);
    const climb = c.leap(1.5, { stops: true });
    expect(climb.kinds).toBe("climb");
    expect(climb.state).toBe("stand");
    expect(climb.level, "what he stands on (m)").toBeCloseTo(8.45, 2);
  });

  // mutation: sed -i 's/^    this.staysIn(dt);//' src/game/present/ragdoll-walker.ts
  it("when it is a course's wall, then he does not get over it, from the ground or from what stands before it", async () => {
    const wall = across(EDGE, 0.4, 1.1, WALL);
    for (const blocks of [[wall], [across(EDGE - 1.5, 1.5, 0.9), wall]]) {
      const c = await onCourse(blocks);
      c.goTo(EDGE - 2.6, RUN_SPEED);
      if (blocks.length > 1) c.leap(1.2, { stops: true });
      c.walker.command = RUN_SPEED;
      const at = c.leap(2.5);
      expect(at.z, `with ${blocks.length} blocks: where he ends (m)`).toBeLessThan(EDGE);
    }
  });
});

describe("given something over his waist before him", () => {
  for (const { it: what, top, deep } of [{ it: "a wall up to his chest", top: 1.35, deep: 3 }, { it: "a wall he just reaches", top: 2.2, deep: 3 }, { it: "a thin garden wall", top: 1.7, deep: 0.25 }])
    // mutation: sed -i 's/^const FINGERS = 2.3;/const FINGERS = 1.2;/' src/game/present/walker-leap-plan.ts
    it(`when he jumps at ${what}, then he pulls himself up by its edge and stands on it`, async () => {
      const c = await onCourse([across(EDGE, deep, top)]);
      c.goTo(EDGE - 1, WALK_SPEED);
      const climb = c.leap(2.2, { stops: true });
      expect(climb.kinds).toBe("climb");
      expect(climb.palmGap, "his palm from its edge (m)").toBeLessThan(0.08);
      expect(climb.state).toBe("stand");
      expect(climb.level, "what he stands on (m)").toBeCloseTo(top, 2);
      expect(climb.y - top, "his torso over it (m)").toBeCloseTo(STANDING, 1);
      expect(c.inside(), "in the wall").toBe("");
    });

  // mutation: sed -i 's/^    return this.free(x, top + STAND_CLEAR + STAND_HALF, z, 0, STAND_ACROSS, STAND_HALF, STAND_DEEP) ? top : NO_FLOOR;/    return top;/' src/game/present/walker-reach.ts
  it("when there is no room on top for him to stand, or it is higher than he reaches, then he only jumps, and stays on his side of it", async () => {
    /** A wall up to his chest with a shelf `room` m over it: 1.2 m he does not get in under, 1.5 m he does, but not upright. */
    const shelved = (room: number) => ({ blocks: [across(EDGE, 2, 1.4)], floors: [{ x0: -4, x1: 4, z0: EDGE, z1: EDGE + 2, y0: 1.4 + room, y1: 1.8 + room }] });
    for (const { blocks, floors } of [{ blocks: [across(EDGE, 2, 3)], floors: [] }, shelved(1.2), shelved(1.5)]) {
      const c = await onCourse(blocks, { floors });
      c.goTo(EDGE - 0.8, WALK_SPEED);
      const jump = c.leap(1.5);
      expect(jump.kinds).toBe("jump");
      expect(jump.z, "where he ends (m)").toBeLessThan(EDGE);
      expect(jump.state).toBe("stand");
    }
  });
});

describe("given a walker with something in his hands", () => {
  // mutation: sed -i 's/^    return heldItem(this.held).hands === 2 ? HANDS.full : HANDS.one;/    return HANDS.both;/' src/game/present/ragdoll-walker.ts
  it("when it is a gun, then he still goes over a railing and up a chest-high wall, and not up a wall that takes both hands; when it is a bin, he only hops", async () => {
    const tries = [
      { held: HELD.pistol, top: 1, deep: 0.06, kinds: "vault" },
      { held: HELD.pistol, top: 1.35, deep: 3, kinds: "climb" },
      { held: HELD.pistol, top: 2.1, deep: 3, kinds: "jump" },
      { held: HELD.litterBin, top: 1, deep: 0.06, kinds: "jump" },
    ];
    for (const { held, top, deep, kinds } of tries) {
      const c = await onCourse([across(EDGE, deep, top)]);
      c.held = held;
      c.goTo(EDGE - 0.9, WALK_SPEED);
      const leap = c.leap(1.4);
      expect(leap.kinds, `thing ${held} at ${top} m`).toBe(kinds);
      if (held === HELD.litterBin) expect(leap.peak - STANDING, "his hop (m)").toBeLessThan(0.3);
    }
  });
});

describe("given a walker who runs off an edge", () => {
  for (const { drop, state, from, to } of [{ drop: 0.9, state: "stand", from: 1, to: 1 }, { drop: 2.6, state: "stand", from: 0.3, to: 0.8 }, { drop: 5, state: "down", from: 0, to: 0 }])
    // mutation: sed -i 's/^const HARD = 8;/const HARD = 80;/; s/^const SOFT = 5.5;/const SOFT = 1;/' src/game/present/walker-leap.ts
    it(`when the edge is ${drop} m high, then he ${state === "down" ? "comes down as a ragdoll" : from === 1 ? "runs on" : "staggers and runs on"}`, async () => {
      const c = await onCourse([across(-5, 8, drop)], { start: drop });
      c.goTo(2, RUN_SPEED);
      const fall = c.leap(1.6, { jumps: false });
      expect(fall.kinds).toBe("fall");
      expect(fall.state).toBe(state);
      expect(fall.least, "his least strength").toBeGreaterThanOrEqual(from);
      expect(fall.least, "his least strength").toBeLessThanOrEqual(to);
      expect(fall.inside).toBe("");
    });
});

describe("given a course of walls, crates and railings a walker leaps at from every side", () => {
  // mutation: sed -i 's/limb.setCollisionGroups(on ? passes : solid);/limb.setCollisionGroups(passes);/' src/game/present/ragdoll-walker.ts
  // mutation: sed -i 's/for (let k = FIRST_LIMB; k < bodies.length; k++) {/for (let k = 0; k < bodies.length; k++) {/' src/game/present/ragdoll-walker.ts
  it("when he has come down each time and walks up against what he leapt at, then his torso and head were never in a solid and no part of him is left in one", async () => {
    const things = [[across(EDGE, 0.06, 1)], [across(EDGE, 0.8, 0.8), across(EDGE + 1.3, 0.4, 2.6)], [{ x0: -0.3, x1: 0.5, z0: EDGE, z1: EDGE + 0.7, top: 1.3 }], [across(EDGE, 0.3, 0.6), across(EDGE + 0.9, 0.06, 1.1)]];
    for (const [k, blocks] of things.entries())
      for (const heading of [-0.5, 0, 0.45])
        for (const speed of [WALK_SPEED, SPRINT_SPEED]) {
          const c = await onCourse(blocks);
          const said = `course ${k}, heading ${heading}, ${speed} m/s`;
          c.goTo(EDGE - 0.35 - 0.25 * speed, speed, heading);
          const leap = c.leap(2.5, { stops: true });
          expect(leap.inside, said).toBe("");
          expect(leap.state, said).not.toBe("leap");
          expect(c.inside(), `${said}: when he is down`).toBe("");
          if (speed === SPRINT_SPEED) continue;
          // His limbs passed through it on his way over: they are to be solid again.
          c.walker.heading = c.part(0).z > EDGE + 0.3 ? Math.PI : 0;
          c.walker.command = WALK_SPEED;
          c.run(1.2, () => c.walker.ask());
          c.walker.command = 0;
          c.run(0.6);
          expect(c.inside(), `${said}: standing against it`).toBe("");
        }
  });
});

describe("given a car standing across a walker's way", () => {
  /** He gets up on its roof and stands there. */
  async function onRoof(): Promise<LeapCourse> {
    const c = await onCourse([]);
    const car = makeCar();
    launch(car, 0, 5, Math.PI / 2, 0, 0);
    c.cars.push(car);
    c.goTo(3.2, WALK_SPEED);
    expect(c.leap(2, { stops: true }).level, "the roof he stands on (m)").toBeGreaterThan(1.1);
    return c;
  }

  // mutation: sed -i 's/^    this.gait.shift(ride\[0\]! \* dt, ride\[1\]! \* dt);//' src/game/present/ragdoll-walker.ts
  it("when he stands on its roof and it creeps off, then he goes with it; when it drives off, he loses his footing", async () => {
    for (const { speed, state } of [{ speed: 1.5, state: "stand" }, { speed: 8, state: "down" }]) {
      const c = await onRoof();
      const car = c.cars[0]!;
      const from = c.part(0).x;
      let on = true;
      c.run(1, () => {
        launch(car, car.group.position.x + speed * FRAME, 5, Math.PI / 2, speed, 0);
        on &&= c.walker.state === "stand";
      });
      expect(on ? "stand" : "down", `at ${speed} m/s`).toBe(state);
      if (on) expect(c.part(0).x - from, "how far it took him (m)").toBeCloseTo(speed, 0);
    }
  });

  // mutation: sed -i 's/ || (over > ON_CAR \&\& hypot2(car.velocity.x, car.velocity.z) < ON_CAR_SPEED)//' src/game/scenes/figure-strike.ts
  it("when it creeps under him, then it does not run him down; when it does so on the road, or comes fast, it does; one under the bridge he is on does not", () => {
    const car = makeCar();
    launch(car, 0, 0, 0, 0, 2.5);
    expect(runsDown(car, 0, 0.5, 0.9), "his feet on it at 2.5 m/s").toBe(false);
    expect(runsDown(car, 0, 0.5, 0), "on the road at 2.5 m/s").toBe(true);
    launch(car, 0, 0, 0, 0, 12);
    expect(runsDown(car, 0, 0.5, 0.9), "his feet over it at 12 m/s").toBe(true);
    expect(runsDown(car, 0, 0.5, 5), "on a bridge over it").toBe(false);
  });
});

describe("given another player's walker told of his leaps", () => {
  const OTHER = WALKER_SLOT + 1;
  /** Records a second, and how old (s) one is when it is heard. */
  const RECORDS_HZ = 15;
  const HEARD_AFTER = 4;

  // mutation: sed -i 's/^    if (this.told >= 0) leap.mirror(/    if (this.told >= 9e9) leap.mirror(/' src/game/present/ragdoll-walker.ts
  it("when he goes over a railing, then the other goes over it the same way a moment later, and stands beyond", async () => {
    const c = await onCourse([across(EDGE, 0.06, 1)]);
    c.stand(OTHER, 2);
    c.run(0.5);
    c.goTo(EDGE - 0.6, WALK_SPEED);
    // The other has walked beside him, a little behind.
    const other = c.walkerIn(OTHER);
    other.heading = 0;
    other.command = WALK_SPEED;
    c.walker.command = 0;
    c.run(8, () => (other.command = c.part(0, OTHER).z < EDGE - 0.75 ? WALK_SPEED : 0));
    c.walker.command = WALK_SPEED;
    const heard: { at: number; word: number; x: number; y: number; z: number; vx: number; vy: number; vz: number; heading: number }[] = [];
    let frame = 0;
    let furthest = 0;
    let vaulted = false;
    const his: number[] = [];
    c.walker.jump();
    c.run(1.5, () => {
      const at = c.part(0);
      his.push(at.y);
      if (frame % (60 / RECORDS_HZ) === 0) heard.push({ at: frame + HEARD_AFTER, word: c.walker.state === "leap" ? c.walker.leap.word : -1, x: at.x + 2, y: at.y, z: at.z, vx: 0, vy: 0, vz: c.speedZ(), heading: c.walker.facing });
      const now = heard.filter((record) => record.at <= frame).at(-1);
      if (now !== undefined) other.mirrors(now, now.word);
      vaulted ||= other.state === "leap" && other.leap.kind === c.walker.leap.kind;
      if (frame > 2 * HEARD_AFTER && other.state === "leap") furthest = Math.max(furthest, Math.abs(c.part(0, OTHER).y - his[frame - HEARD_AFTER - 3]!));
      frame++;
    });
    expect(vaulted, "the same move").toBe(true);
    expect(other.state).toBe("stand");
    expect(c.part(0, OTHER).z, "where the other stands (m)").toBeGreaterThan(EDGE + 0.3);
    expect(furthest, "how far (m) his height was off").toBeLessThan(0.3);
  });
});
