import { describe, expect, it } from "vitest";
import { FRAME_HZ } from "../kernel/constants.ts";
import { hypot2 } from "../kernel/physics-core.js";
import { layOutLots } from "../world/openworld/openworld-lots.ts";
import { roofPoint, roofsOf } from "../world/openworld/openworld-roofs.ts";
import { HOLES, isGateShut, type Patch, rangeSiteOf } from "../world/openworld/roof-range.ts";
import { EFFECT } from "../present/effect-synth.ts";
import { MiniGolf, PUTT_FASTEST } from "./mini-golf.ts";

const lots = layOutLots();
const roofs = roofsOf(lots);
const roof = roofs[rangeSiteOf(lots.places, roofs)!.course]!;
const FRAME = 1 / FRAME_HZ;
/** Longer (s) than the hardest putt rolls. */
const ROLLS_S = 6;

type Spot = { x: number; back: number };
const worldOf = ({ x, back }: Spot) => roofPoint(roof, roof.halfDepth - back, -x);

/** A round begun at hole `hole` at crowd second `from`, and where its ball lies in the world. */
function begun(hole: number, from = 0) {
  const heard: { kind: number; strength: number; x: number; z: number }[] = [];
  const golf = new MiniGolf(roof, { cityEffect: (kind, strength, x, _y, z) => void heard.push({ kind, strength, x, z }), cityHit: () => {}, cityLanding: () => {} });
  const at = new Float64Array(3);
  let seconds = from;
  golf.frame(seconds);
  const tee = worldOf(HOLES[hole]!.tee);
  golf.near(tee.x, roof.top, tee.z);
  /** He putts toward `target` at `speed` m/s, and it rolls `forSeconds`, seen by `watch` each frame. */
  const putt = (target: Spot, speed: number, forSeconds = ROLLS_S, watch = (): void => {}): void => {
    golf.drawnAt(at, 0);
    const to = worldOf(target);
    const far = hypot2(to.x - at[0]!, to.z - at[2]!);
    golf.putt(hole, (to.x - at[0]!) / far, (to.z - at[2]!) / far, speed);
    for (const until = seconds + forSeconds; seconds < until; ) {
      golf.frame((seconds += FRAME));
      golf.drawnAt(at, 0);
      watch();
    }
  };
  return { golf, at, putt, tee, heard };
}

/** Whether world point (x, z) is on one of `patches`, `margin` m past its edge at most. */
function isOn(patches: readonly Patch[], x: number, z: number, margin: number): boolean {
  return patches.some(({ x0, x1, back0, back1 }) => {
    const one = worldOf({ x: x0 - margin, back: back0 - margin });
    const other = worldOf({ x: x1 + margin, back: back1 + margin });
    return x >= Math.min(one.x, other.x) && x <= Math.max(one.x, other.x) && z >= Math.min(one.z, other.z) && z <= Math.max(one.z, other.z);
  });
}

describe("given a ball on the mini golf over the barbers' that is listened to", () => {
  it("when it is putted at a board, then the putter is heard at the ball, and the board after it, more quietly", () => {
    const { putt, tee, heard } = begun(0);
    putt({ x: HOLES[0]!.tee.x + 1, back: HOLES[0]!.tee.back }, PUTT_FASTEST / 2);
    expect(Math.hypot(heard[0]!.x - tee.x, heard[0]!.z - tee.z), "the putter, m from the ball").toBeLessThan(0.01);
    expect(heard.length, "sounds").toBeGreaterThan(1);
    expect(heard.every(({ kind }) => kind === EFFECT.tock), "knocks all").toBe(true);
    expect(heard[1]!.strength, "the board").toBeLessThan(heard[0]!.strength);
  });

  it("when it goes in, then it is last heard rattling in the cup, and one that stops short is not", () => {
    const { putt, heard } = begun(2);
    const { cup } = HOLES[2]!;
    putt({ x: 2.3, back: 8.6 }, 3.72);
    expect(heard.some(({ kind }) => kind === EFFECT.cup), "stopped short").toBe(false);
    putt(cup, 2.6);
    const last = heard.at(-1)!;
    expect(last.kind, "in the cup").toBe(EFFECT.cup);
    expect(Math.hypot(last.x - worldOf(cup).x, last.z - worldOf(cup).z), "m from it").toBeLessThan(0.1);
  });
});

describe("given a ball on the mini golf over the barbers'", () => {
  it("when it is putted as hard as can be any way at all, then it stays on its hole's felt", () => {
    const off: string[] = [];
    for (const [hole, { tee, felt }] of HOLES.entries()) {
      for (let way = 0; way < 24; way++) {
        const { at, putt } = begun(hole);
        putt({ x: tee.x + Math.cos((way * Math.PI) / 12), back: tee.back + Math.sin((way * Math.PI) / 12) }, PUTT_FASTEST);
        if (!isOn(felt, at[0]!, at[2]!, 0.01)) off.push(`hole ${hole + 1}, way ${way}`);
      }
    }
    expect(off).toEqual([]);
  });

  it("when it reaches the cup slowly, then it drops and the strokes are told; hit too hard, it runs over it", () => {
    const soft = begun(2);
    soft.putt({ x: 2.3, back: 8.6 }, 3.72);
    // The score is shown for a while only: looked at before that is over.
    soft.putt(HOLES[2]!.cup, 2.6, 3);
    expect(soft.golf.score, "in two, round the corner").toBe("in with 2 strokes");
    const hard = begun(2);
    hard.putt({ x: 2.3, back: 8.6 }, 3.72);
    let dropped = false;
    hard.putt(HOLES[2]!.cup, PUTT_FASTEST, 0.6, () => (dropped ||= hard.golf.score !== null));
    expect(dropped, "at the first pass").toBe(false);
  });

  it("when it is putted at the windmill, then it goes through the open gate and comes back off a blade", () => {
    const { tee, cup } = HOLES[1]!;
    const speed = 4.4;
    const through: boolean[] = [];
    for (let start = 0; start < 1.6; start += 0.1) {
      const round = begun(1, 100 + start);
      let far = 0;
      round.putt(cup, speed, ROLLS_S, () => (far = Math.max(far, hypot2(round.at[0]! - round.tee.x, round.at[2]! - round.tee.z))));
      through.push(round.golf.score !== null || far > 7 - tee.back);
    }
    expect(through.filter(Boolean).length, "of 16 putts, through").toBeGreaterThan(7);
    expect(through.filter((isThrough) => !isThrough).length, "of 16 putts, stopped by a blade").toBeGreaterThan(2);
    expect([0, 0.8].map((seconds) => isGateShut(seconds)), "a blade hangs before it at 0 s, none 0.8 s later").toEqual([true, false]);
  });

  it("when it has come to rest, then it is played from there, by somebody who stands at it", () => {
    const { golf, at, putt, tee } = begun(0);
    putt({ x: -3.6, back: 6 }, 2.4);
    expect(golf.near(at[0]!, roof.top, at[2]!), "at the ball").toBe(0);
    expect(golf.words(0)).toBe("putt, hole 1, stroke 2");
    expect(golf.near(tee.x, roof.top, tee.z), "back at the start").toBe(-1);
    expect(golf.near(at[0]!, 0, at[2]!), "on the sidewalk under it").toBe(-1);
  });
});
