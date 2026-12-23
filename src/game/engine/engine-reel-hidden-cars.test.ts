import { afterAll, beforeAll, describe, expect, it } from "vitest";
import "../kernel/rapier-node.test-util.ts";
import { FRAME_HZ } from "../kernel/constants.ts";
import { hypot3 } from "../kernel/physics-core.js";
import type { HighlightClip } from "../match/highlights.ts";
import { blankEjection } from "../vehicle/ejection.ts";
import { setGround } from "../world/ground.ts";
import type { CrashEngine } from "./engine.ts";
import { bootEngine, stubBrowser } from "./engine-headless.test-util.ts";
import { recordFlat, type Spawn } from "./replay-fidelity.test-util.ts";

const FRAME = 1 / FRAME_HZ;
/** Wall seconds from one look at the reel to the next: until the second clip's driver is out, and while he is. */
const SKIP_S = 0.25;
const LOOK_S = 0.1;
/** Sim seconds the second clip's driver is watched from his throw, and the looks before the reel is given up on. */
const WATCH_S = 0.2;
const MAX_LOOKS = 400;
/** A car within this far (m) of him is in his way. */
const NEAR_M = 4;
const HEAD_ON: Spawn[] = [
  { x: 0, z: 0, yaw: Math.PI / 2, speed: 25, throttle: 1 },
  { x: 80, z: 0, yaw: -Math.PI / 2, speed: 25, throttle: 1 },
];

/** The recorded head-on with car 0's driver thrown up out of it in the step it meets the other: the flat recording's cars throw nobody. */
function headOnWithThrow(): HighlightClip {
  const { clip } = recordFlat(HEAD_ON, 8, true, [], undefined, null, false, true);
  let step = 0;
  for (let at = clip.h[0]!; at < clip.firstImpact; at += clip.h[step]!) step++;
  const e = blankEjection();
  e.pos.set(clip.x - 1.5, 1.3, clip.z);
  e.rel.set(0, 3, 0);
  e.dir.set(1, 0, 0);
  return { ...clip, ejections: [{ step, e, own: true }] };
}

/** `clip` on the oval with its cars in the slots from `first` on. */
const inSlots = (clip: HighlightClip, first: number): HighlightClip => ({ ...clip, trackId: "oval", cars: clip.cars.map((car, k) => ({ ...car, slot: first + k })) });

/** The two clips play as a results reel on the engine, on a clock of the test's own, which it returns the hand of. */
function startReel(engine: CrashEngine, clips: HighlightClip[]): { now: number } {
  engine.toggleRace();
  for (const clip of clips) engine["dressForClip"](clip);
  // No race of this engine's finished behind the reel, which the engine would stop it for.
  Object.assign(engine, { stopReel: () => {} });
  const reel = engine["highlights"];
  const clock = { now: 0 };
  const frame = reel.frame.bind(reel);
  reel.stepBudgetMs = Infinity;
  reel.frame = () => frame(clock.now);
  reel.play({ clips, seed: 1 }, 0);
  return clock;
}

/** The second clip's thrown driver, a look every `LOOK_S` for `WATCH_S`: the looks with a car of the first clip in his way, those with such a car a body in the dummies' world, and those with his own car one. */
function watchSecondThrow(engine: CrashEngine, clock: { now: number }, firstSlots: readonly number[]): { inHisWay: number; solid: number; ownSolid: number } {
  const ragdolls = engine["ragdolls"];
  const seen = { inHisWay: 0, solid: 0, ownSolid: 0 };
  for (let look = 0; look < MAX_LOOKS; look++) {
    const him = engine["highlights"]["pass"] === 1 ? ragdolls["dolls"].find((doll) => doll.live) : undefined;
    clock.now += him ? LOOK_S : SKIP_S;
    engine.advance(FRAME, { frameDt: FRAME });
    if (!him) continue;
    if (him.age > WATCH_S) return seen;
    const { on } = ragdolls["proxies"];
    const near = (slot: number): boolean => {
      const { x, y, z } = engine["cars"][slot]!.group.position;
      return hypot3(x - him.cur[0]!, y - him.cur[1]!, z - him.cur[2]!) < NEAR_M;
    };
    if (firstSlots.some(near)) seen.inHisWay++;
    if (firstSlots.some((slot) => on[slot] === 1)) seen.solid++;
    if (on[him.car] === 1) seen.ownSolid++;
  }
  throw new Error("the second clip threw nobody");
}

describe("given a results reel of two clips, the second the first's own crash with two other cars, on the same spot", () => {
  let engine: CrashEngine;
  let clips: HighlightClip[];

  beforeAll(async () => {
    setGround(null);
    const clip = headOnWithThrow();
    clips = [inSlots(clip, 0), inSlots(clip, HEAD_ON.length)];
    stubBrowser();
    engine = await bootEngine({ pacer: true });
    await engine["ragdolls"].preload();
  });
  afterAll(() => {
    engine.dispose();
    setGround(null);
  });

  // mutation: sed -i '/^      this.ragdolls.drawnOnly = reelDt !== null;/d' src/game/engine/engine.ts
  it("when the second clip throws its driver past the first clip's hidden wrecks, then none of them is a body to him while his own car is one", () => {
    const seen = watchSecondThrow(engine, startReel(engine, clips), [0, 1]);
    expect(seen.inHisWay, "control: looks with a hidden wreck within 4 m of him").toBeGreaterThan(0);
    expect(seen.ownSolid, "control: looks with his own car a body").toBeGreaterThan(0);
    expect(seen.solid, "looks with a hidden wreck a body").toBe(0);
  });
});
