import { afterEach, describe, expect, it } from "vitest";
import { launch, makeCar } from "../contact/crash-scenarios.test-util.ts";
import { across, type Block, FRAME, LeapCourse } from "./walker-leap.test-util.ts";
import { SPRINT_SPEED } from "./walker-locomotion.ts";

/** What he meets begins here (m along his way): far enough off that he is at his full speed there. */
const FAR = 12;
/** A torso's centre stands this high (m) over his feet, and so near it (m) while he runs. */
const STANDING = 1.11;
const BOB = 0.2;
/** Long enough (s) to run up to it, take it and run on. */
const RUN_S = 3.2;

type Thing = { what: string; blocks: Block[]; start?: number; heading?: number };
const roofTo = (z: number, top: number): Block => across(-5, 5 + z, top);

const VAULTED: readonly Thing[] = [
  { what: "a railing", blocks: [across(FAR, 0.06, 1)] },
  { what: "a bench with a back", blocks: [across(FAR, 0.45, 0.45), across(FAR + 0.45, 0.1, 0.85)] },
  { what: "a car's bonnet", blocks: [across(FAR, 1.6, 0.95)] },
  { what: "a parapet with a roof a metre lower behind it", blocks: [roofTo(FAR, 8), across(FAR, 0.25, 8.45), across(FAR + 0.25, 12, 7)], start: 8 },
];
const TOO_DEEP: readonly Thing[] = [
  { what: "a railing with the ground 3 m down behind it", blocks: [roofTo(FAR + 0.06, 3), across(FAR, 0.06, 4)], start: 3 },
  { what: "a parapet with the street 8 m under it", blocks: [roofTo(FAR, 8), across(FAR, 0.25, 8.45)], start: 8 },
];
const BESIDE: readonly Thing[] = [
  { what: "a fence, 30 degrees off its line", blocks: [{ ...across(FAR / 2, 0.06, 1), x0: -30, x1: 30 }], heading: Math.PI / 3 },
  { what: "a bench at his side", blocks: [{ x0: 0.16, x1: 2, z0: FAR, z1: FAR + 0.5, top: 0.8 }] },
];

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

/** He sprints at `thing`, nothing pressed, and leaves it alone: on his feet, as high as he set out. */
async function leavesAlone({ blocks, start = 0, heading = 0 }: Thing): Promise<number> {
  const ran = (await onCourse(blocks, { start })).sprint(RUN_S, heading);
  expect(ran.kinds, "moves").toBe("");
  expect(ran.state).toBe("stand");
  expect(Math.abs(ran.y - start - STANDING), "his torso off its height (m)").toBeLessThan(BOB);
  return ran.z;
}

/** He sprints at a car's nose, which stands before him or comes at him at `speed` m/s, or at its side, `aside` m off its middle: whether he takes it, and how he is then. */
async function atCar(speed: number, atDoor: boolean, aside = 0): Promise<string> {
  const c = await onCourse([]);
  const car = makeCar();
  let z = FAR + (speed > 0 ? 9 : 0);
  launch(car, aside, z, aside === 0 ? Math.PI : Math.PI / 2, 0, -speed);
  c.cars.push(car);
  c.atDoor = atDoor;
  c.sprints = true;
  c.walker.command = SPRINT_SPEED;
  let takes = false;
  c.run(speed > 0 ? 2.1 : RUN_S, () => {
    c.walker.ask();
    takes ||= c.walker.state === "leap";
    z -= speed * FRAME;
    if (speed > 0) launch(car, 0, z, Math.PI, 0, -speed);
  });
  return `${takes ? "takes it" : "leaves it"}, ${c.walker.state}`;
}

describe("given a walker who sprints, nothing pressed", () => {
  for (const { what, blocks, start } of VAULTED)
    // mutation: sed -i 's/const passes = solid \& ~0xffff;/const passes = solid;/' src/game/present/ragdoll-walker.ts
    // mutation: sed -i 's/(this.sprinting \&\& this.mayLeap/(this.leaping \&\& this.mayLeap/' src/game/present/ragdoll-walker.ts
    it(`when he runs at ${what}, then he goes over it by himself and hardly slows`, async () => {
      const took = (await onCourse(blocks, { start })).sprint(RUN_S);
      expect(took.kinds.split(" ")[0], "the move").toBe("vault");
      expect(took.state).toBe("stand");
      expect(took.slowest, "his slowest over it (m/s)").toBeGreaterThan(0.9 * SPRINT_SPEED);
      expect(took.least, "strength after it").toBeGreaterThan(0.95);
      expect(took.inside, "in a solid").toBe("");
    });

  // mutation: sed -i 's/    return this.ontoIt(floor, speed) \&\& this.softBeyond/    return this.count > 0 \&\& this.softBeyond/' src/game/present/walker-leap-plan.ts
  it("when it is a chest-high wall, then he gets up on it", async () => {
    const took = (await onCourse([across(FAR, 3, 1.35)])).sprint(RUN_S);
    expect(took.kinds).toBe("climb");
    expect(took.level, "what he stands on (m)").toBeCloseTo(1.35, 2);
  });

  // mutation: sed -i 's/^    if (!this.edgeAhead(floor, takesOff + LOOK_ON)) return false;/    if (!this.edgeAhead(floor, takesOff + LOOK_ON)) return true;/' src/game/present/walker-leap-plan.ts
  it("when nothing is before him, then he sprints on and never hops", async () => {
    expect(await leavesAlone({ what: "", blocks: [] }), "how far he came (m)").toBeGreaterThan(17);
  });

  for (const thing of TOO_DEEP)
    // mutation: sed -i 's/^const SOFT_DROP = 1.9;/const SOFT_DROP = 60;/' src/game/present/walker-leap-plan.ts
    it(`when it is too deep behind it: ${thing.what}, then he stays on this side, where a press would take him`, async () => {
      expect(await leavesAlone(thing), "how far he came (m)").toBeGreaterThan(FAR - 1);
      const c = await onCourse(thing.blocks, { start: thing.start });
      c.goTo(FAR - 1.5, SPRINT_SPEED);
      expect(c.leap(1).kinds, "pressed").toMatch(/^(vault|climb)/);
    });

  for (const thing of BESIDE)
    // mutation: sed -i 's/^    if (!this.runsAt(floor) || /    if (/' src/game/present/walker-leap-plan.ts
    it(`when he runs along or past it: ${thing.what}, then it stays beside him`, async () => {
      await leavesAlone(thing);
    });

  // mutation: sed -i 's/^const LOOK_AGAIN = 0.5;/const LOOK_AGAIN = 0;/' src/game/present/walker-leap-plan.ts
  it("when a wall he cannot take has stopped him, then he does not leap at it, nor look at it again while he runs against it", async () => {
    const c = await onCourse([across(FAR, 2, 3)]);
    expect(c.sprint(3).kinds).toBe("");
    const { reach } = c.walker;
    const ahead = reach.ahead.bind(reach);
    let looks = 0;
    reach.ahead = (...way) => {
      looks++;
      return ahead(...way);
    };
    c.run(1, () => c.walker.ask());
    expect(looks, "looks in a second").toBeLessThanOrEqual(2);
  });

  // mutation: sed -i 's/(this.sprinting \&\& this.mayLeap \&\& /(this.sprinting \&\& /' src/game/present/ragdoll-walker.ts
  it("when blows keep him too weak for a press, then the railing stops him", async () => {
    const c = await onCourse([across(FAR, 0.06, 1)]);
    c.sprints = true;
    c.walker.command = SPRINT_SPEED;
    let leaps = false;
    c.run(RUN_S, () => {
      c.walker.ask();
      // His strength is back in 0.6 s: one blow would be over before he is there.
      c.walker.stagger(0.4);
      leaps ||= c.walker.state === "leap";
    });
    expect(c.walker.jump(), "a press").toBe(false);
    expect(c.part(0).z, "how far he came (m)").toBeGreaterThan(FAR - 1);
    expect(leaps, "he leaps").toBe(false);
  });

  // mutation: sed -i 's/^    return atDoor || hypot2(/    return hypot2(/' src/game/present/walker-leap-plan.ts
  it("when it is a standing car, then he goes over it and is on his feet, but not while its door is offered to him: he means to get in", async () => {
    expect(await atCar(0, false), "no door offered").toBe("takes it, stand");
    expect(await atCar(0, true), "at its door").toBe("leaves it, stand");
  });

  // mutation: sed -i 's/^    if (soles + WALK_STEP > to) top = /    if (this.leaping) top = /' src/game/present/ragdoll-walker.ts
  it("when he gets up on a car's side where its shoulder meets its cabin, then the gap between them does not throw him", async () => {
    expect(await atCar(0, false, 0.5)).toBe("takes it, stand");
  });

  // mutation: sed -i 's/^const PARKED = 1;/const PARKED = 99;/' src/game/present/walker-leap-plan.ts
  it("when the car comes at him, then he does not run up it", async () => {
    expect(await atCar(3, false)).toMatch(/^leaves it/);
  });
});

describe("given a walker who runs as fast, no sprint held", () => {
  // mutation: sed -i 's/(this.sprinting \&\& this.mayLeap \&\& /(this.mayLeap \&\& /' src/game/present/ragdoll-walker.ts
  it("when he comes to a railing, then it stops him as before", async () => {
    const c = await onCourse([across(FAR, 0.06, 1)]);
    c.walker.command = SPRINT_SPEED;
    expect(c.leap(RUN_S, { jumps: false }).kinds).toBe("");
  });

  // mutation: sed -i 's/^    if (!onCar \&\& this.keptFrom(x, z)) {/    if (this.leaping) {/' src/game/present/ragdoll-walker.ts
  it("when he runs on against a parapet as high as his knee, eight metres up, then he stays on the roof", async () => {
    const c = await onCourse([roofTo(FAR, 8), across(FAR, 0.25, 8.45)], { start: 8 });
    c.walker.command = SPRINT_SPEED;
    c.run(5, () => c.walker.ask());
    expect(c.walker.state).toBe("stand");
    expect(Math.abs(c.part(0).y - 8 - STANDING), "his torso off its height (m)").toBeLessThan(BOB);
  });
});
