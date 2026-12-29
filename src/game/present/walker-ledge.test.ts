import { afterEach, describe, expect, it } from "vitest";
import { launch } from "../contact/crash-scenarios.test-util.ts";
import { GRAVITY } from "../kernel/constants.ts";
import { buildCar } from "../vehicle/drawn-body.test-util.ts";
import { HELD } from "../world/openworld/held-items.ts";
import type { FloorBox } from "./walker-floor.ts";
import { type Block, FRAME, LeapCourse } from "./walker-leap.test-util.ts";
import { STANDING } from "./walker-leap-moves.ts";
import { RUN_SPEED, SPRINT_SPEED, WALK_SPEED } from "./walker-locomotion.ts";
import { WALKER_SLOT } from "./ragdoll-pool.ts";

/** The roof he leaves is this high (m) and ends here (z, m). */
const ROOF = 7;
const EDGE = 6;
/** From here on (m down) nobody is still held upright. */
const LOOSE_BY = 3.2;

let course: LeapCourse | null = null;
afterEach(() => {
  course?.dispose();
  course = null;
});

/** A roof `top` m up and what stands beyond it. */
async function roofed(top: number, beyond: readonly Block[] = [], floors: readonly FloorBox[] = []): Promise<LeapCourse> {
  course?.dispose();
  course = await LeapCourse.of([{ x0: -8, x1: 8, z0: -3, z1: EDGE, top }, ...beyond], { start: top, floors });
  return course;
}

/** Two roofs with a gap `gap` m wide between them, the other one `rise` m higher. */
const roofs = (gap: number, rise: number): Promise<LeapCourse> => roofed(ROOF, [{ x0: -8, x1: 8, z0: EDGE + gap, z1: EDGE + gap + 16, top: ROOF + rise }]);

/** What came of leaving the roof: how high (m) the edge he caught stood over his feet as he caught it, how far (m) under the roof he went loose (NaN: he did not) and the most any part of him changed its speed by in that frame (m/s, gravity apart), what of him was in a solid, and how and where he ended. */
type Went = { caught: number; loose: number; jolt: number; inside: string; state: string; level: number; x: number };
/** At what speed (m/s) he leaves it and whether by a jump; what he steers for from then on, at `asked` m/s, and whether he holds the jump control. */
type Way = { speed: number; jumps?: boolean; heading?: number; asked?: number; holds?: boolean; seconds?: number; each?: (c: LeapCourse) => void };

const speeds = (c: LeapCourse) => c["sys"]["dolls"][WALKER_SLOT]!.bodies.map((body) => body.linvel()).map(({ x, y, z }) => ({ x, y, z }));

function leaves(c: LeapCourse, { speed, jumps = false, heading = 0, asked = speed, holds = false, seconds = 3, each }: Way): Went {
  const out: Went = { caught: NaN, loose: NaN, jolt: 0, inside: "", state: "", level: NaN, x: NaN };
  const top = c.walker.floor.level;
  c.goTo(jumps ? EDGE - 0.15 - 0.06 * speed : EDGE - 0.5, speed);
  if (jumps && !c.walker.jump()) throw new Error("he will not jump");
  let was = speeds(c);
  let left = false;
  c.run(seconds, () => {
    const { walker } = c;
    const { leap } = walker;
    left ||= walker.state === "leap" && leap.phase === "air";
    if (left) {
      walker.heading = heading;
      walker.command = walker.state === "leap" ? asked : 0;
    }
    if (holds) walker.holdsJump();
    if (walker.state === "leap") walker.ask();
    if (walker.state === "leap" && leap.caught >= 0 && Number.isNaN(out.caught)) out.caught = leap.top - leap.at[1]! + STANDING;
    const now = speeds(c);
    if (walker.state === "down" && Number.isNaN(out.loose)) {
      out.loose = top + STANDING - c.part(0).y;
      out.jolt = Math.max(...now.map((v, k) => Math.hypot(v.x - was[k]!.x, v.y - was[k]!.y + GRAVITY * FRAME, v.z - was[k]!.z)));
    }
    was = now;
    if (out.inside === "") out.inside = c.inside([0, 1]);
    each?.(c);
  });
  return Object.assign(out, { state: c.walker.state, level: c.walker.floor.level, x: c.part(0).x });
}

/** He caught it no lower than `least` over his feet, and stands on the other roof, `rise` m higher than his own. */
function standsOver(went: Went, rise: number, said = ""): void {
  expect(went.caught, `${said}: over his feet as he caught it (m)`).toBeLessThanOrEqual(2.1);
  expect(went.state, said).toBe("stand");
  expect(went.level, `${said}: what he stands on (m)`).toBeCloseTo(ROOF + rise, 2);
  expect(went.inside, said).toBe("");
}

describe("given a man who runs off a roof with another half a metre beyond it", () => {
  // mutation: sed -i 's/^const CATCH_LEAST = 1;/const CATCH_LEAST = 0.5;/' src/game/present/walker-leap-plan.ts
  it("when its edge comes up past him as he falls, then he does not take it at 0.6 m over his feet but at a metre, and stands on it", async () => {
    for (const rise of [0.2, 0.6]) {
      const went = leaves(await roofs(0.5, rise), { speed: RUN_SPEED });
      expect(went.caught, `${rise} m higher: over his feet (m)`).toBeGreaterThanOrEqual(1);
      expect(went.caught, `${rise} m higher: over his feet (m)`).toBeLessThan(1.2);
      standsOver(went, rise, `${rise} m higher`);
    }
  });

  // mutation: sed -i 's/^const CATCH_MOST = 2.1;/const CATCH_MOST = 1.4;/' src/game/present/walker-leap-plan.ts
  it("when it stands 1 m, 1.5 m or 2 m over his feet, then he catches it there and gets up on it", async () => {
    for (const rise of [1, 1.5, 2]) {
      const went = leaves(await roofs(0.5, rise), { speed: RUN_SPEED });
      expect(went.caught - rise, `${rise} m higher: how far he had come down (m)`).toBeLessThan(0.15);
      standsOver(went, rise, `${rise} m higher`);
    }
  });

  // mutation: sed -i 's/^const CATCH_MOST = 2.1;/const CATCH_MOST = 3;/' src/game/present/walker-leap-plan.ts
  it("when it stands 2.6 m over his feet, then he does not reach it, and falls", async () => {
    const went = leaves(await roofs(0.5, 2.6), { speed: RUN_SPEED });
    expect(went.caught).toBeNaN();
    expect(went.loose, "how far down he goes loose (m)").toBeLessThan(LOOSE_BY);
  });

  // mutation: sed -i 's/^    if (over <= 0) return;/    return;/' src/game/present/walker-leap.ts
  it("when it is 0.2 m higher over a gap of 0.8 m, then his legs do not throw him over on it at a run or a sprint", async () => {
    for (const speed of [RUN_SPEED, SPRINT_SPEED]) standsOver(leaves(await roofs(0.8, 0.2), { speed }), 0.2, `at ${speed} m/s`);
  });
});

describe("given a gap with nothing in it for seven metres down", () => {
  for (const { how, speed, gap } of [{ how: "a walk", speed: WALK_SPEED, gap: 1.5 }, { how: "a run", speed: RUN_SPEED, gap: 2.5 }, { how: "a sprint", speed: SPRINT_SPEED, gap: 5 }])
    // mutation: sed -i 's/^    this.top = other.top;/    this.top = other.top - 0.3;/' src/game/present/walker-leap-plan.ts
    it(`when he jumps over it from ${how} at an edge a metre higher, then he hangs on that edge by his hands and gets up on it`, async () => {
      let off = 0;
      const went = leaves(await roofs(gap, 1), {
        speed,
        jumps: true,
        each: (c) => {
          const { state, leap } = c.walker;
          if (state === "leap" && leap.caught > 0.15 && leap.caught < 0.4) off = Math.max(off, c.palmGap());
        },
      });
      standsOver(went, 1);
      expect(off, "his palm from the top as he hangs (m)").toBeLessThan(0.08);
    });

  // mutation: sed -i 's/^const HOLDS_MOST = 7;/const HOLDS_MOST = 99;/' src/game/present/walker-leap-plan.ts
  it("when the roof beyond it is 1 m lower, then he still catches its edge; 1.2 m lower it comes within his reach only as he falls faster than 7 m/s, and his fingers do not hold", async () => {
    const jump = { speed: WALK_SPEED, jumps: true };
    expect(leaves(await roofs(2, -1), jump).caught, "1 m lower: over his feet (m)").toBeGreaterThanOrEqual(1);
    expect(leaves(await roofs(2, -1.2), jump).caught, "1.2 m lower").toBeNaN();
  });
});

describe("given a man in the air before an edge he can reach", () => {
  // mutation: sed -i 's/ \&\& (asked > 0 || clings)) {/) {/' src/game/present/walker-leap.ts
  it("when he steers to it or holds the jump control down, then he catches it; when he does neither, or steers aside or back, he does not", async () => {
    const tries: readonly { said: string; way: Partial<Way>; catches: boolean }[] = [
      { said: "to it", way: {}, catches: true },
      { said: "nowhere, the jump held", way: { asked: 0, holds: true }, catches: true },
      { said: "nowhere", way: { asked: 0 }, catches: false },
      { said: "aside", way: { heading: Math.PI / 2 }, catches: false },
      { said: "back", way: { heading: Math.PI }, catches: false },
    ];
    for (const { said, way, catches } of tries) {
      const went = leaves(await roofs(0.9, 1), { speed: RUN_SPEED, ...way });
      expect(!Number.isNaN(went.caught), said).toBe(catches);
      expect(went.state === "stand", `${said}: up on it`).toBe(catches);
    }
  });

  // mutation: sed -i 's/^const BACK_OFF = -0.3;/const BACK_OFF = -9;/' src/game/present/walker-leap.ts
  it("when he hangs from it and steers back, then he lets go, falls and does not catch it again", async () => {
    let hung = 0;
    let after = 0;
    const went = leaves(await roofs(0.9, 1), {
      speed: RUN_SPEED,
      each: ({ walker }) => {
        if (walker.state === "leap" && walker.leap.caught >= 0) hung += FRAME;
        else if (hung > 0 && walker.state === "leap") after += FRAME;
        if (hung > 0.2) walker.heading = Math.PI;
      },
    });
    expect(went.caught, "control: he caught it").toBeGreaterThan(1);
    expect(hung, "how long he hung (s)").toBeLessThan(0.3);
    expect(after, "how long he then falls upright (s)").toBeGreaterThan(0.2);
    expect(went.state).toBe("down");
  });

  // mutation: sed -i 's/(hands === HANDS.both ? CATCH_MOST : CHEST)/CATCH_MOST/' src/game/present/walker-leap-plan.ts
  it("when he has a gun in one hand, then he catches what comes to his chest and nothing higher; with a bin in both he catches nothing", async () => {
    for (const { held, rise, catches } of [{ held: HELD.pistol, rise: 1, catches: true }, { held: HELD.pistol, rise: 1.8, catches: false }, { held: HELD.litterBin, rise: 1, catches: false }]) {
      const c = await roofs(0.6, rise);
      c.held = held;
      expect(!Number.isNaN(leaves(c, { speed: RUN_SPEED }).caught), `thing ${held} at ${rise} m`).toBe(catches);
    }
  });

  // mutation: sed -i 's/^    return this.free(x, top + STAND_CLEAR + STAND_HALF, z, 0, STAND_ACROSS, STAND_HALF, STAND_DEEP) ? top : NO_FLOOR;/    return top;/; s/^const STAND_HALF = 0.78;/const STAND_HALF = 0.01;/' src/game/present/walker-reach.ts
  it("when there is no room to stand on it, or it is a rail no foot stands on, then he does not catch it; a thin floor with nothing under it he does", async () => {
    const slab = (y0: number, y1: number, deep = 6): FloorBox => ({ x0: -8, x1: 8, z0: EDGE + 0.9, z1: EDGE + 0.9 + deep, y0, y1 });
    const floor = slab(ROOF + 0.94, ROOF + 1);
    for (const { said, floors, catches } of [
      { said: "a thin floor", floors: [floor], catches: true },
      { said: "the floor 1.4 m under a ceiling", floors: [floor, slab(ROOF + 2.4, ROOF + 2.6)], catches: false },
      { said: "a rail", floors: [slab(ROOF, ROOF + 1, 0.05)], catches: false },
    ])
      expect(!Number.isNaN(leaves(await roofed(ROOF, [], floors), { speed: RUN_SPEED }).caught), said).toBe(catches);
  });
});

describe("given a monster truck whose side a man jumps at from farther than he would climb it from", () => {
  /** Its middle is this far (m) beyond where he jumps. */
  const BEYOND = 2.9;
  /** He is at it, and it is before him, this long (s) after his jump. */
  const COMES_S = 0.6;

  /** He jumps at it as it goes across his way at `speed` m/s: how it went, and how far (m) along its way he was taken from when he caught it. */
  async function atTruck(speed: number): Promise<Went & { took: number }> {
    course?.dispose();
    const c = (course = await LeapCourse.of([]));
    const truck = buildCar("monster", "monster");
    let x = -speed * COMES_S;
    let caughtAt = NaN;
    launch(truck, x, EDGE + BEYOND, Math.PI / 2, speed, 0);
    c.cars.push(truck);
    const each = (): void => {
      x += speed * FRAME;
      launch(truck, x, EDGE + BEYOND, Math.PI / 2, speed, 0);
      if (c.walker.leap.caught >= 0 && Number.isNaN(caughtAt)) caughtAt = c.part(0).x;
    };
    const went = leaves(c, { speed: RUN_SPEED, jumps: true, seconds: 2.4, each });
    return { ...went, took: went.x - caughtAt };
  }

  // mutation: sed -i 's/^    if (hypot2(_drift\[0\]!, _drift\[1\]!) > RIDE_MOST) return false;//' src/game/present/walker-leap-plan.ts
  it("when it is parked, then he catches its top and gets up on it; when it creeps, it takes him along; when it drives, he does not catch it", async () => {
    const parked = await atTruck(0);
    expect(parked.caught, "its top over his feet (m)").toBeGreaterThan(1);
    expect([parked.state, parked.level > 1.5], "up on it").toEqual(["stand", true]);
    const creeping = await atTruck(1.5);
    expect([creeping.state, creeping.level > 1.5], "up on it as it creeps").toEqual(["stand", true]);
    expect(creeping.took, "how far it took him (m)").toBeGreaterThan(1.5);
    expect((await atTruck(5)).caught, "at 5 m/s").toBeNaN();
  });
});

describe("given a slot between two walls hardly wider than a man", () => {
  // mutation: sed -i 's/^    return before < 0 \&\& this.wayClear(top, OVER, 0, end) ? 0 : Infinity;/    return Infinity;/' src/game/present/walker-leap-plan.ts
  it("when he stands in it and jumps, then he is up on the wall before him", async () => {
    course?.dispose();
    const c = (course = await LeapCourse.of([{ x0: -6, x1: 6, z0: -3, z1: -0.175, top: 2.2 }, { x0: -6, x1: 6, z0: 0.175, z1: 3, top: 2.2 }]));
    const climb = c.leap(2.2, { stops: true });
    expect([climb.kinds, climb.state]).toEqual(["climb", "stand"]);
    expect(climb.level).toBeCloseTo(2.2, 2);
  });

  // mutation: sed -i 's/this.state === "getUp" || this.state === "leap" || (standing/this.state === "getUp" || (standing/' src/game/present/ragdoll-walker.ts
  it("when he sprints off a low ledge into one and over the wall behind it, a hand on it, then he stays on his feet", async () => {
    course?.dispose();
    const c = (course = await LeapCourse.of([{ x0: -8, x1: 8, z0: -3, z1: 0.5, top: 0.4 }, { x0: -8, x1: 8, z0: 0.9, z1: 1.3, top: 1 }], { start: 0.4 }));
    const over = c.sprint(2.5);
    expect(over.kinds).toBe("vault");
    expect(over.state).toBe("stand");
    expect(over.z, "how far on he is (m)").toBeGreaterThan(3);
  });
});

describe("given a man who leaves a roof with nothing before him", () => {
  // mutation: sed -i 's/^const LOOSE_AT = 3;/const LOOSE_AT = 2;/' src/game/present/walker-leap.ts
  it("when the ground is 2.5 m down, then he lands on his feet, staggers and stands", async () => {
    for (const jumps of [false, true]) {
      const went = leaves(await roofed(2.5), { speed: RUN_SPEED, jumps });
      expect(went.loose, jumps ? "by a jump" : "run off").toBeNaN();
      expect(went.state, jumps ? "by a jump" : "run off").toBe("stand");
    }
  });

  for (const drop of [3.5, 9])
    // mutation: sed -i 's/^    return down > LOOSE_AT || (down > LOOSE_FROM/    return down > 99 || (down > 99/' src/game/present/walker-leap.ts
    it(`when it is ${drop} m down, then he goes loose in the air before he is 3.2 m down, with no jolt to any part of him`, async () => {
      for (const jumps of [false, true])
        for (const speed of [WALK_SPEED, SPRINT_SPEED]) {
          const said = `${jumps ? "by a jump" : "off it"} at ${speed} m/s`;
          const went = leaves(await roofed(drop), { speed, jumps, seconds: 1.6 });
          expect(went.state, said).toBe("down");
          expect(went.loose, `${said}: how far down (m)`).toBeGreaterThan(0.9);
          expect(went.loose, `${said}: how far down (m)`).toBeLessThan(LOOSE_BY);
          expect(went.jolt, `${said}: the most a part's speed changed (m/s)`).toBeLessThan(0.3);
          expect(went.inside, said).toBe("");
        }
    });

  // mutation: sed -i 's/^const WHEEL_BY = 0.45;/const WHEEL_BY = 0;/' src/game/present/ragdoll-fall.ts
  it("when it is nine metres down, then his arms go on wheeling to the end of his fall: no pose is held", async () => {
    const heights: number[] = [];
    leaves(await roofed(9), { speed: RUN_SPEED, jumps: true, seconds: 1.5, each: (c) => void (c.walker.state === "down" && c.part(0).y > 3 && heights.push(c.part(3).y - c.part(0).y)) });
    expect(heights.length * FRAME, "how long he falls loose (s)").toBeGreaterThan(0.3);
    expect(Math.max(...heights) - Math.min(...heights), "how far his left forearm goes up and down beside him (m)").toBeGreaterThan(0.12);
  });

  // mutation: sed -i 's/ || (down > LOOSE_FROM \&\& this.fallsFree(LOOSE_AT - down))/ || down > LOOSE_FROM/' src/game/present/walker-leap.ts
  it("when another roof lies 2.4 m down on his way, then he is not loose before it, and lands on it on his feet", async () => {
    const went = leaves(await roofs(1, -2.4), { speed: RUN_SPEED });
    expect(went.loose).toBeNaN();
    expect(went.state).toBe("stand");
    expect(went.level).toBeCloseTo(ROOF - 2.4, 2);
  });
});
