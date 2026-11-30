import { afterEach, describe, expect, it } from "vitest";
import * as THREE from "three";
import { FRAME_HZ } from "../kernel/constants.ts";
import { firstMismatch } from "../kernel/compare-arrays.test-util.ts";
import type { RagdollSystem } from "./engine-ragdoll.ts";
import { BODY_HIT_FLOATS, BODY_HIT_LOG } from "./ragdoll-step.ts";
import { flatSystem } from "./ragdoll-throws.test-util.ts";
import type { ResultMessage } from "./ragdoll-wire.ts";

const FRAME = 1 / FRAME_HZ;
const UP = new THREE.Quaternion();
const STILL = new THREE.Vector3();

let sys: RagdollSystem;
afterEach(() => sys.dispose());

/** The log's entries as [x, y, z, change, slot] rows. */
function entries(): number[][] {
  return Array.from({ length: sys.bodyHits }, (_, k) => Array.from(sys.bodyHitLog.subarray(k * BODY_HIT_FLOATS, (k + 1) * BODY_HIT_FLOATS)));
}

function answerWith(thuds: Float32Array | null): ResultMessage {
  return { type: "result", seq: 0, epoch: 0, dolls: new Float32Array(0), alpha: 0, lastSlot: 0, purses: new Float32Array(0), props: new Float32Array(0), propsReset: false, spawned: [], hits: [], wanted: new Uint8Array(32), active: false, stepMs: new Float64Array(0), colliders: 0, bodies: 0, ropes: new Float32Array(0), ropeCommand: 0, thuds };
}

describe("given the log of body hits", () => {
  it("when one doll's parts hit in turn and another doll's once, then the log holds the hardest hit of the first and the second's, one entry a doll", async () => {
    sys = await flatSystem();
    sys.logBodyHit(1, 0, 0, 5, 3);
    sys.logBodyHit(2, 0, 0, 9, 3);
    sys.logBodyHit(3, 0, 0, 6, 3);
    sys.logBodyHit(4, 0, 0, 5, 7);
    expect(firstMismatch(entries().flat(), [2, 0, 0, 9, 3, 4, 0, 0, 5, 7]), "x, y, z, change, slot of each entry").toBeUndefined();
  });

  it("when more dolls hit than the log holds, then the first BODY_HIT_LOG are kept and the rest dropped", async () => {
    sys = await flatSystem();
    for (let slot = 0; slot < BODY_HIT_LOG + 3; slot++) sys.logBodyHit(0, 0, 0, 5, slot);
    expect(sys.bodyHits).toBe(BODY_HIT_LOG);
  });

  it("when the world's hits are taken, then they come as BODY_HIT_FLOATS floats each and the log is empty, and taken again there are none", async () => {
    sys = await flatSystem();
    sys.logBodyHit(1, 2, 3, 6, 4);
    sys.logBodyHit(5, 6, 7, 8, 9);
    const taken = sys.takeBodyHits()!;
    expect(firstMismatch(Array.from(taken), [1, 2, 3, 6, 4, 5, 6, 7, 8, 9]), "the two hits").toBeUndefined();
    expect(sys.bodyHits, "emptied").toBe(0);
    expect(sys.takeBodyHits(), "none left: null, so the answer clones no array").toBeNull();
  });
});

describe("given a ragdoll world in the worker", () => {
  it("when its answer carries a doll's hits, then the main thread's log holds them, and a harder hit of the same doll in the next answer replaces its entry", async () => {
    sys = await flatSystem();
    sys["adopt"](answerWith(Float32Array.of(1, 0, 2, 6, 2, 5, 0, 5, 8, 3)));
    sys["adopt"](answerWith(Float32Array.of(9, 0, 9, 12, 2)));
    expect(firstMismatch(entries().flat(), [9, 0, 9, 12, 2, 5, 0, 5, 8, 3]), "the log after two answers").toBeUndefined();
  });

  it("when an answer carries no hits (null), then the main thread's log stays as it was", async () => {
    sys = await flatSystem();
    sys["adopt"](answerWith(null));
    expect(sys.bodyHits).toBe(0);
  });
});

describe("given a dummy dropped from 3 m onto flat ground", () => {
  it("when it lands, then the frame's log holds one hit, at the doll's slot, whatever number of its parts hit", async () => {
    sys = await flatSystem();
    const slot = sys.place(new THREE.Vector3(0, 3, 0), UP, STILL, STILL, Infinity, -1);
    let landed = 0;
    for (let f = 0; f < 120; f++) {
      sys.update(FRAME, [], true, false, null);
      if (sys.bodyHits === 0) continue;
      landed++;
      expect(firstMismatch(entries().map((e) => e[4]!), [slot]), `frame ${f}: the slots in the log`).toBeUndefined();
      sys.bodyHits = 0;
    }
    expect(landed, "frames that logged a hit").toBeGreaterThan(0);
  });
});
