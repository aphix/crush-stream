import { describe, expect, it } from "vitest";
import * as THREE from "three";
import { ACTIVITY, isHop } from "../ai/civilians/civilian-activity.ts";
import type { CrowdPoses } from "../ai/civilians/crowd-poses.ts";
import { harness } from "../ai/openworld-crime/crime-fixture.test-util.ts";
import { Hurdles } from "../ai/openworld-crime/hurdles.ts";
import { SUBJECT_MODE } from "../ai/openworld-crime/case-table.ts";
import { PREFAB } from "../world/constants.ts";
import type { PropCollider } from "../world/placements.ts";
import { PoseSmoothing } from "./civilian-anim-smoothing.ts";
import { poseCivilian } from "./civilian-pose.ts";
import { PARTS } from "./ragdoll-body.ts";
import { DummyMesh } from "./ragdoll-mesh.ts";

const RUNNER = 1;
const HZ = 60;
const SECONDS = 11;
/** Where the rail stands on the line city's street (m), and how far either side of it a crossing is timed. */
const RAIL_X = 75;
const EITHER_SIDE = 3;
/** The right forearm's part, and the middle of the palm at its end in the standing body (m). */
const FOREARM_R = 3;
const PALM = new THREE.Vector3(-0.24, 0.715, 0);
const FEET = [10, 11];

type Rail = { top: number; thick: number; yaw?: number; start?: number; age?: number; drunk?: number; is?: "standing" | "knocked over" };

/** What was drawn of one of them: how deep (m) any part of the body was in the rail, how high (m) the lower foot was over its top as the feet passed it, how near (m) the right palm came to the top, when the rail's two sides were passed (s), where the hop began (m) and how long it took (s). */
type Drawn = { deepest: number; feetOver: number; palm: number; before: number; after: number; from: number; hop: number; clips: Set<number> };

const _point = new THREE.Vector3();

/** A runner and the officer behind her on a street with a rail across it, drawn frame by frame. */
function chaseOver({ top, thick, yaw = 0, start = 60, age = 30, drunk = 0, is = "standing" }: Rail): { runner: Drawn; officer: Drawn } {
  const rail: PropCollider = { index: 0, prefab: PREFAB.hoopFence, body: "knock", x: RAIL_X, z: 0, yaw, kind: "box", r: 0, hx: thick / 2, hz: 3, mass: 8, base: 0, top, ends: 3 };
  const run = harness([40, 0, 0], { hurdles: new Hurdles([rail], [{}], Uint8Array.of(is === "standing" ? 0 : 1)) });
  run.offences.x[RUNNER] = start;
  run.offences.commitCrime(RUNNER);
  run.offences.nerves[RUNNER]!.drunk = drunk;
  run.offences.edges[RUNNER]!.age = age;
  const drawn = (poses: CrowdPoses, row: number) => ({ poses, row, mesh: new DummyMesh(1), smoothing: new PoseSmoothing(poses.count), out: { deepest: 0, feetOver: Infinity, palm: Infinity, before: NaN, after: NaN, from: NaN, hop: 0, clips: new Set<number>() } as Drawn });
  const runner = drawn(run.poses, RUNNER);
  const officer = drawn(run.scene.copPoses, 0);
  for (let frame = 1; frame < SECONDS * HZ; frame++) {
    run.poses.shown.set(run.offences.present);
    run.poses.x.set(run.offences.x);
    run.poses.activity.fill(ACTIVITY.none);
    run.scene.step(frame / HZ, true, run.poses, []);
    // Once he has her they stand where they are, on the rail or not.
    const flees = run.scene.foot.table.mode[0] === SUBJECT_MODE.fleeing;
    for (const it of [runner, officer]) {
      const { poses, row, mesh, smoothing, out } = it;
      smoothing.begin(frame, 1 / HZ);
      poseCivilian(mesh, 0, poses, row, smoothing, null);
      const x = poses.x[row]!;
      if (Number.isNaN(out.before) && x >= RAIL_X - EITHER_SIDE) out.before = frame / HZ;
      if (Number.isNaN(out.after) && x >= RAIL_X + EITHER_SIDE) out.after = frame / HZ;
      if (!isHop(poses.activity[row]!)) {
        if (!flees) continue;
      } else {
        out.clips.add(poses.activity[row]!);
        if (out.hop === 0) out.from = x;
        out.hop += 1 / HZ;
      }
      mesh.partPoint(0, FOREARM_R, PALM, _point);
      if (Math.abs(_point.x - RAIL_X) < thick / 2) out.palm = Math.min(out.palm, Math.abs(_point.y - top));
      for (const [k, part] of PARTS.entries()) {
        for (let corner = 0; corner < 125; corner++) {
          _point.set(part.c[0] + part.h[0] * ((corner % 5) / 2 - 1), part.c[1] + part.h[1] * ((Math.floor(corner / 5) % 5) / 2 - 1), part.c[2] + part.h[2] * (Math.floor(corner / 25) / 2 - 1));
          mesh.partPoint(0, k, _point, _point);
          const across = Math.abs((_point.x - RAIL_X) * Math.cos(yaw) - _point.z * Math.sin(yaw));
          if (across >= thick / 2) continue;
          out.deepest = Math.max(out.deepest, top - _point.y);
          if (FEET.includes(k)) out.feetOver = Math.min(out.feetOver, _point.y - top);
        }
      }
    }
  }
  return { runner: runner.out, officer: officer.out };
}

const RAILS: readonly (Rail & { it: string })[] = [
  { it: "a hoop fence", top: 0.45, thick: 0.06 },
  { it: "a bench", top: 0.48, thick: 0.5 },
  { it: "a railing", top: 0.85, thick: 0.1 },
  { it: "a railing as high as her waist", top: 1.15, thick: 0.06 },
  { it: "a fence at 45 degrees to the street", top: 0.45, thick: 0.06, yaw: Math.PI / 4 },
];

describe("given a runner and the officer after her with something low across the street", () => {
  // mutation: sed -i 's/^const CLEAR = 0.05;/const CLEAR = -0.2;/' src/game/present/civilian-anim-clips-hop.ts
  // mutation: sed -i '/^  for (const group of \[MAIN, OTHER\]) tracks.push(hold(legPart(group, "rolled"), 0));/d' src/game/present/civilian-anim-clips-hop.ts
  it.each(RAILS)("when they come to $it, then both go over it at the same place, no part of either in it at any frame and their feet over its top", (rail) => {
    const { runner, officer } = chaseOver(rail);
    for (const [who, one] of Object.entries({ runner, officer })) {
      expect(one.hop, `${who}: seconds over it`).toBeGreaterThan(0.3);
      expect(one.deepest, `${who}: metres of body in it`).toBeLessThan(0.005);
      expect(one.feetOver, `${who}: lower foot over its top (m)`).toBeGreaterThan(0);
      expect([...one.clips].join(), `${who}: one clip`).toBe(String(rail.top > 0.62 ? ACTIVITY.vault : ACTIVITY.hop));
    }
    expect(Math.abs(officer.from - runner.from), "metres between where they took off").toBeLessThan(0.6);
  });

  // mutation: sed -i 's/^const RISE_SECONDS = 0.25;/const RISE_SECONDS = 2.5;/' src/game/ai/openworld-crime/foot-walkers.ts
  it("when they go over a railing, then neither loses or gains a second by it on one who finds it knocked over", () => {
    const over = chaseOver({ top: 0.85, thick: 0.1 });
    const free = chaseOver({ top: 0.85, thick: 0.1, is: "knocked over" });
    expect(free.runner.hop + free.officer.hop, "control: nobody hops over a railing that lies").toBe(0);
    expect(Math.min(over.runner.hop, over.officer.hop), "control: seconds each is over one that stands").toBeGreaterThan(0.3);
    for (const who of ["runner", "officer"] as const) expect(Math.abs(over[who].after - over[who].before - (free[who].after - free[who].before)), `${who}: seconds`).toBeLessThan(0.5);
    expect(Math.abs(over.officer.after - over.runner.after - (free.officer.after - free.runner.after)), "the officer on her (s)").toBeLessThan(1);
  });

  // mutation: sed -i 's/  if (onHand) {/  if (!onHand) {/' src/game/present/civilian-anim-clips-hop.ts
  it("when the railing is as high as a hand needs, then her palm is on its top", () => {
    const { runner } = chaseOver({ top: 0.85, thick: 0.1 });
    expect(runner.hop, "control: seconds over it").toBeGreaterThan(0.3);
    expect(runner.palm, "metres from its top").toBeLessThan(0.08);
  });

  // mutation: sed -i 's/^const ROOM_TO_RISE = 1;/const ROOM_TO_RISE = 0;/' src/game/ai/openworld-crime/foot-walkers.ts
  it("when she starts with the fence at her knees, then she steps back and goes over it, no part of her in it", () => {
    const { runner } = chaseOver({ top: 0.45, thick: 0.06, start: RAIL_X - 0.5 });
    expect(runner.hop, "seconds over it").toBeGreaterThan(0.3);
    expect(runner.deepest, "metres of body in it").toBeLessThan(0.005);
  });

  // mutation: sed -i 's/^    this.walkers.nimble\[.*$//' src/game/ai/openworld-crime/suspects.ts
  it.each([
    { who: "a child", age: 8, drunk: 0 },
    { who: "an old woman", age: 80, drunk: 0 },
    { who: "a very drunk one", age: 30, drunk: 0.9 },
  ])("when the runner is $who, then she is longer over it than a grown one", ({ age, drunk }) => {
    const grown = chaseOver({ top: 0.45, thick: 0.06 }).runner.hop;
    expect(chaseOver({ top: 0.45, thick: 0.06, age, drunk }).runner.hop - grown, "seconds longer").toBeGreaterThan(0.2);
  });

  // mutation: sed -i 's/^export const WAIST = 1.15;/export const WAIST = 5;/' src/game/ai/openworld-crime/hurdles.ts
  it("when it is higher than her waist, then nobody goes over it", () => {
    const { runner, officer } = chaseOver({ top: 1.3, thick: 0.06 });
    expect(runner.hop + officer.hop, "seconds over it").toBe(0);
  });
});

describe("given an officer who runs over a flat roof with a low rail on his way in the street under it", () => {
  // mutation: sed -i 's/hurdles === null || this.y\[walker\]! > 0 || pace/hurdles === null || pace/' src/game/ai/openworld-crime/foot-walkers.ts
  it("when he passes over it, then he does not hop; in the street he does", () => {
    const rail: PropCollider = { index: 0, prefab: PREFAB.hoopFence, body: "knock", x: 5, z: 0, yaw: 0, kind: "box", r: 0, hx: 0.03, hz: 3, mass: 8, base: 0, top: 0.45, ends: 3 };
    const hops = (y: number): boolean => {
      const { walkers } = harness([0], { hurdles: new Hurdles([rail], [{}]) }).scene.foot;
      walkers.y[0] = y;
      let hopped = false;
      for (let step = 0; step < 20; step++) {
        walkers.snapshot();
        walkers.flyOn(0.1);
        if (!walkers.isOver(0)) walkers.moveToward(0, 10, 0, 0.48, 0.1);
        hopped ||= walkers.isOver(0);
      }
      return hopped;
    };
    expect(hops(0), "in the street").toBe(true);
    expect(hops(6), "on the roof").toBe(false);
  });
});
