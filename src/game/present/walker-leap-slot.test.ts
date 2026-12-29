import { afterEach, describe, expect, it } from "vitest";
import { HELD } from "../world/openworld/held-items.ts";
import { type Block, FRAME, LeapCourse } from "./walker-leap.test-util.ts";
import { RUN_SPEED, SPRINT_SPEED, WALK_SPEED } from "./walker-locomotion.ts";

/** The ledge ends here (m, z), and the slot begins. */
const EDGE = 0.5;
const HEIGHTS = [0.4, 0.6, 0.8, 1.2, 1.6, 2, 2.5] as const;
const GAPS = [0.2, 0.3, 0.4, 0.5, 0.6, 0.7, 0.8] as const;
/** He is out of it again in this long (s). */
const OUT_S = 2;

let course: LeapCourse | null = null;
afterEach(() => {
  course?.dispose();
  course = null;
});

/** He stands on a ledge `height` m up, `deep` m deep behind him; beyond a slot `gap` m wide stands a wall `over` m higher than the ledge (higher than he reaches) and `thick` m deep, which ends at x = `ends`. */
async function onLedge(height: number, gap: number, { deep = 3, over = 2.5, thick = 0.4, ends = 12 } = {}): Promise<LeapCourse> {
  course?.dispose();
  const ledge: Block = { x0: -12, x1: 12, z0: -deep, z1: EDGE, top: height };
  course = await LeapCourse.of([ledge, { x0: -12, x1: ends, z0: EDGE + gap, z1: EDGE + gap + thick, top: height + over }], { start: height });
  return course;
}

/** He goes at `speed` m/s along `heading`, the stick held, for `seconds`: how long (s) he is off his feet, whether he goes limp, and what of him was in a solid. */
function goes(c: LeapCourse, speed: number, heading: number, seconds: number): { off: number; limp: boolean; inside: string } {
  const out = { off: 0, limp: false, inside: "" };
  c.run(seconds, () => {
    c.walker.heading = heading;
    c.walker.command = speed;
    c.walker.ask();
    if (c.walker.state !== "stand") out.off += FRAME;
    out.limp ||= c.walker.state === "down";
    if (out.inside === "") out.inside = c.inside([0, 1]);
  });
  return out;
}

describe("given a ledge with a slot between it and a wall, too narrow for a man or barely wide enough", () => {
  for (const height of HEIGHTS)
    // mutation: sed -i 's/^const BACK_MOST = 0.9;/const BACK_MOST = 0;/' src/game/present/walker-leap-plan.ts
    // mutation: sed -i 's/this.slotFor > 0 \&\& this.slotAhead(x, z, yaw)/this.slotFor > 9/' src/game/present/ragdoll-walker.ts
    it(`when he goes off it ${height} m up, whatever the slot's width, then he is on his feet within 2 s, on the ledge or beside it on the ground, and stays there with the stick held`, async () => {
      for (const gap of GAPS)
        for (const speed of [WALK_SPEED, RUN_SPEED]) {
          const said = `a slot of ${gap} m at ${speed} m/s`;
          const c = await onLedge(height, gap);
          const went = goes(c, speed, 0, 4);
          expect(went.off, `${said}: off his feet (s)`).toBeLessThan(OUT_S);
          expect(went.limp, `${said}: goes limp`).toBe(false);
          expect(went.inside, said).toBe("");
          expect(c.walker.state, said).toBe("stand");
          const { level } = c.walker.floor;
          expect(Math.min(Math.abs(level), Math.abs(level - height)), `${said}: he stands ${level.toFixed(2)} m up`).toBeLessThan(0.05);
          c.walker.command = 0;
          c.run(0.5);
          expect(c.inside(), `${said}: standing still`).toBe("");
        }
    });
});

describe("given a ledge with a slot before something no higher than his hips", () => {
  // mutation: sed -i 's/this.near <= BACK_MOST \&\& stand/this.near <= 0 \&\& stand/' src/game/present/walker-leap-plan.ts
  it("when he sprints into it with both hands full, so that he catches nothing, and hangs with his chest over that, then he gets back onto the ledge and does not go limp", async () => {
    for (const over of [0.5, 0.6]) {
      const c = await onLedge(2.5, 0.4, { over, thick: 6 });
      c.held = HELD.litterBin;
      c.sprints = true;
      const went = goes(c, SPRINT_SPEED, 0, 3);
      expect(went.off, `${over} m over the ledge: control, he leaves it (s)`).toBeGreaterThan(0.5);
      expect(went.limp, `${over} m over the ledge: goes limp`).toBe(false);
      expect(went.inside, `${over} m over the ledge`).toBe("");
      expect([c.walker.state, c.walker.floor.level > 2.4], `${over} m over the ledge`).toEqual(["stand", true]);
    }
  });
});

describe("given a man who has just got back onto a ledge out of the slot before it, the stick still held", () => {
  async function backOut(more: Parameters<typeof onLedge>[2]): Promise<LeapCourse> {
    const c = await onLedge(0.8, 0.3, more);
    // His hands are full: he does not catch the wall.
    c.held = HELD.litterBin;
    goes(c, WALK_SPEED, 0, 3);
    c.held = HELD.none;
    expect([c.walker.state, c.walker.floor.level > 0.7], "control: he stands on the ledge").toEqual(["stand", true]);
    return c;
  }

  // mutation: sed -i 's/    if (ahead <= 0 || ahead > SLOT_AHEAD/    if (ahead > SLOT_AHEAD/' src/game/present/ragdoll-walker.ts
  it("when he turns round, then he walks off the ledge's other side at once", async () => {
    const c = await backOut({ deep: 0.4 });
    goes(c, WALK_SPEED, Math.PI, 2);
    expect(c.part(0).z, "past its other edge (m)").toBeLessThan(-0.4);
    expect([c.walker.state, c.walker.floor.level < 0.1]).toEqual(["stand", true]);
  });

  // mutation: sed -i 's/^const SLOT_ASIDE = 0.3;/const SLOT_ASIDE = 9;/' src/game/present/ragdoll-walker.ts
  it("when he goes along it to where the wall has ended, then he walks off there at once", async () => {
    const c = await backOut({ ends: 0.4 });
    const along = goes(c, WALK_SPEED, Math.PI / 2, 0.8);
    expect(along.off, "off his feet going along it (s)").toBe(0);
    expect(c.part(0).x, "how far along (m)").toBeGreaterThan(0.75);
    goes(c, WALK_SPEED, 0, 1.6);
    expect(c.part(0).z, "past the ledge (m)").toBeGreaterThan(EDGE + 0.5);
    expect([c.walker.state, c.walker.floor.level < 0.1]).toEqual(["stand", true]);
  });

  // mutation: sed -i 's/^    if (this.leaping) this.leap.begin(/    if (this.leaping \&\& this.slotFor === 0) this.leap.begin(/' src/game/present/ragdoll-walker.ts
  it("when he jumps, then he goes over slot and wall, the wall no higher than his waist", async () => {
    const c = await backOut({ over: 0.9 });
    c.walker.command = WALK_SPEED;
    const leap = c.leap(2);
    expect(leap.kinds.split(" ")[0]).toBe("vault");
    expect(leap.z, "past the wall (m)").toBeGreaterThan(EDGE + 0.7);
    expect(leap.state).toBe("stand");
  });
});
