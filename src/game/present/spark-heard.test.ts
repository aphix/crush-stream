import { afterAll, beforeAll, describe, expect, it } from "vitest";
import * as THREE from "three";
import { firstMismatch } from "../kernel/compare-arrays.test-util.ts";
import { POOF_LOG, SparkSystem } from "./engine-fx.ts";

const ctx = { createRadialGradient: () => ({ addColorStop() {} }), fillRect() {}, fillStyle: "" };
const CANVAS = { createElement: () => ({ width: 0, height: 0, getContext: () => ctx }) };
const AT = new THREE.Vector3(1, 2, 3);
const UP = new THREE.Vector3(0, 1, 0);

beforeAll(() => {
  Object.defineProperty(globalThis, "document", { value: CANVAS, configurable: true });
});
afterAll(() => {
  Reflect.deleteProperty(globalThis, "document");
});

const alive = (sys: SparkSystem): number => sys["life"].filter((life) => life > 0).length;

describe("given the spark log the audio hears", () => {
  it("when a shower of no drawn sparks (particle density 0) is poofed at the contact's own count of 56, then 56 is logged and nothing is drawn", () => {
    const sys = new SparkSystem(new THREE.Scene());
    sys.poof(AT, UP, 0, 56);
    expect(sys.poofs).toBe(1);
    expect(firstMismatch(Array.from(sys.poofLog.subarray(0, 4)), [1, 2, 3, 56])).toBeUndefined();
    expect(alive(sys), "sparks drawn").toBe(0);
  });

  it("when a shower is poofed with heard 0 (a pre-impact fudge), then sparks are drawn and nothing is logged", () => {
    const sys = new SparkSystem(new THREE.Scene());
    sys.poof(AT, UP, 10, 0);
    expect(alive(sys), "sparks drawn").toBeGreaterThan(0);
    expect(sys.poofs, "showers logged").toBe(0);
  });

  it("when a contact the camera does not see is heard, then it is logged and no spark is drawn; past the log's size the rest are dropped", () => {
    const sys = new SparkSystem(new THREE.Scene());
    for (let k = 0; k < POOF_LOG + 2; k++) sys.hear(AT, 20);
    expect(sys.poofs).toBe(POOF_LOG);
    expect(alive(sys), "sparks drawn").toBe(0);
    const none = new SparkSystem(new THREE.Scene());
    none.hear(AT, 0);
    expect(none.poofs, "a shower of none").toBe(0);
  });
});
