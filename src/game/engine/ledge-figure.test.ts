import { afterEach, describe, expect, it } from "vitest";
import { BODY_POSTURE, type BodyMotion } from "../net/body-codec.ts";
import { WALKER_SLOT } from "../present/ragdoll-pool.ts";
import { FRAME, LeapCourse } from "../present/walker-leap.test-util.ts";
import { RUN_SPEED } from "../present/walker-locomotion.ts";
import { FASTEST, FOLLOW, followAnchor } from "./body-follow.ts";
import { RagdollBodyHost } from "./ragdoll-body-host.ts";

const FIGURE = WALKER_SLOT + 1;
/** The figure another machine has for him goes this far (m) beside him here, and hears of him every so many frames, so many late. */
const BESIDE = 3;
const EVERY = 4;
const LATE = 4;
const ROOF = 9;
const EDGE = 6;

let course: LeapCourse | null = null;
afterEach(() => {
  course?.dispose();
  course = null;
});

const blank = (): BodyMotion => ({ x: 0, y: 0, z: 0, vx: 0, vy: 0, vz: 0, heading: 0, posture: 0 });

/** What the figure did beside what he did: whether it hung, how high (m) its torso was when it went loose, the farthest (m) it was from where he had been, how often it was stood up anew, and how it ended. */
type Seen = { hung: boolean; loose: number; furthest: number; restood: number; state: string; level: number };

/** He runs off a roof, the next one `gap` m off and `rise` m higher (null: none), and a figure follows his records as a guest's machine has it (`followAnchor`, `RagdollBodyHost.leap`). */
async function followed(gap: number, rise: number | null, seconds: number): Promise<Seen> {
  const beyond = rise === null ? [] : [{ x0: -8, x1: 8, z0: EDGE + gap, z1: EDGE + gap + 16, top: ROOF + rise }];
  course = await LeapCourse.of([{ x0: -8, x1: 8, z0: -3, z1: EDGE, top: ROOF }, ...beyond], { start: ROOF });
  const c = course;
  const host = new RagdollBodyHost(() => c["sys"]);
  c.stand(FIGURE, BESIDE, ROOF);
  const figure = c.walkerIn(FIGURE);
  const records: { at: number; motion: BodyMotion; word: number }[] = [];
  const his: { y: number; z: number }[] = [];
  const target = blank();
  const seen: Seen = { hung: false, loose: NaN, furthest: 0, restood: 0, state: "", level: NaN };
  let frame = 0;
  const follow = (): void => {
    const { walker } = c;
    if (walker.state !== "stand") walker.ask();
    his.push(c.part(0));
    if (frame % EVERY === 0) {
      const motion = blank();
      host.motion(WALKER_SLOT, motion);
      records.push({ at: frame, motion, word: walker.state === "leap" ? walker.leap.word : -1 });
    }
    const heard = records.filter((record) => record.at <= frame - LATE).at(-1);
    if (heard !== undefined) {
      const age = (frame - LATE - heard.at) * FRAME;
      const { motion, word } = heard;
      Object.assign(target, motion, { x: motion.x + BESIDE + motion.vx * age, y: motion.y + motion.vy * age, z: motion.z + motion.vz * age });
      if (followAnchor(host, FIGURE, target, FASTEST) === FOLLOW.restand) seen.restood++;
      host.leap(FIGURE, target, motion.posture === BODY_POSTURE.stand ? word : -1);
      const at = c.part(0, FIGURE);
      const was = his[frame - LATE]!;
      if (walker.state !== "stand") seen.furthest = Math.max(seen.furthest, Math.hypot(at.y - was.y, at.z - was.z));
      if (figure.state === "down" && Number.isNaN(seen.loose)) seen.loose = at.y;
      seen.hung ||= figure.state === "leap" && figure.leap.caught > 0.2;
    }
    frame++;
  };
  c.walker.heading = 0;
  c.walker.command = RUN_SPEED;
  c.run(seconds, () => {
    if (c.part(0).z > EDGE + 1 && c.walker.state === "stand") c.walker.command = 0;
    follow();
  });
  return Object.assign(seen, { state: figure.state, level: figure.floor.level });
}

describe("given another player's figure of a man who runs off a roof", () => {
  // mutation: sed -i 's/(this.caught < 0 ? WORD_PHASES.indexOf(this.phase) : WORD_CAUGHT)/WORD_PHASES.indexOf(this.phase)/' src/game/present/walker-leap.ts
  it("when he catches the edge of the next roof, then the figure hangs from it as he does and stands up there", async () => {
    const seen = await followed(1.2, 0.8, 5);
    expect(seen.hung, "it hangs").toBe(true);
    expect(seen.furthest, "the farthest it is from where he was (m)").toBeLessThan(0.45);
    expect(seen.loose, "it goes loose").toBeNaN();
    expect([seen.state, seen.restood]).toEqual(["stand", 0]);
    expect(seen.level, "what it stands on (m)").toBeCloseTo(ROOF + 0.8, 2);
  });

  // mutation: sed -i 's/^    return down > LOOSE_AT || (down > LOOSE_FROM/    return down > 99 || (down > 99/' src/game/present/walker-leap.ts
  it("when there is none and he falls loose, then the figure falls loose in the air with him", async () => {
    const seen = await followed(1, null, 3.2);
    expect(seen.loose, "its torso's height as it goes loose (m)").toBeGreaterThan(ROOF - 3);
    expect(seen.furthest, "the farthest it is from where he was (m)").toBeLessThan(0.8);
    expect([seen.state, seen.restood]).toEqual(["down", 0]);
  });
});
