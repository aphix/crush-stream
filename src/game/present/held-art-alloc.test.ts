import * as THREE from "three";
import { describe, expect, it } from "vitest";
import { emptyPoses } from "./civilian-art.test-util.ts";
import { allocatedBytes, untilQuiet } from "../kernel/alloc-sample.test-util.ts";
import { HELD } from "../world/openworld/held-items.ts";
import { type Bodies, poseHeld } from "./hand-grips.ts";
import { HeldArt } from "./held-art.ts";

const TABLE_TOP = 0.75;
const FRAMES = 600;
/** What a few of the profiler's own objects weigh; one boxed double a frame is 7,200. */
const MOST_BYTES = 4096;

describe("given three people at a table, each with a plate, a drink beside it and a thing in the hand", () => {
  const poses = emptyPoses(3);
  poses.plate.fill(1);
  poses.beside.fill(HELD.cup);
  poses.tableTop.fill(TABLE_TOP);
  poses.tableAhead.fill(0.5);
  poses.left.fill(0.6);
  for (let row = 0; row < 3; row++) poses.yaw[row] = 0.7 + row;
  const bodies: Bodies = { partPoint: (_body, _part, rest, out) => out.copy(rest), closeHand: () => {}, palmRest: (_body, out) => void out.copy(PALM) };
  const holder = { yaw: 0.7, use: 0.3, left: 0.6, table: TABLE_TOP, atBall: false };

  // mutation: sed -i 's/^    _turn.fromArray(_quaternion);/    _turn.fromArray([..._quaternion]);/' src/game/present/hand-grips.ts
  it("when 600 frames of them are drawn, then they allocate nothing", () => {
    const art = new HeldArt();
    const matrix = new THREE.Matrix4();
    const draw = (): void => {
      for (let frame = 0; frame < FRAMES; frame++) {
        art.begin();
        for (let row = 0; row < 3; row++) {
          art.setTable(poses, row);
          holder.yaw = poses.yaw[row]!;
          for (let at = 0; at < THINGS.length; at++) if (poseHeld(bodies, row, THINGS[at]!, holder, matrix)) art.add(THINGS[at]!, matrix);
        }
        art.end();
      }
    };
    for (let warm = 0; warm < 5; warm++) draw();
    expect(untilQuiet(() => allocatedBytes(draw), MOST_BYTES), "bytes").toBeLessThanOrEqual(MOST_BYTES);
    expect(art.drawn(HELD.cup), "control: the drinks beside the plates and in the hands").toBe(6);
  });
});

const PALM = new THREE.Vector3(-0.24, 0.79, 0);
const THINGS = [HELD.cup, HELD.burger] as const;
