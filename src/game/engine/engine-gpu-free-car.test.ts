import { EventEmitter, once } from "node:events";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type * as THREE from "three";
import { setImmediate } from "node:timers/promises";
import type { WebGPURenderer } from "three/webgpu";
import "../kernel/rapier-node.test-util.ts";
import { HudStore } from "../hud/hud-store.ts";
import { GpuFrame } from "../present/gpu-frame.ts";
import { shaderRenderer } from "../present/wgsl-build.test-util.ts";
import { setGround } from "../world/ground.ts";
import { CrashEngine } from "./engine.ts";
import { element, stubBrowser } from "./engine-headless.test-util.ts";

stubBrowser();

/** A WebGPU renderer that draws and compiles nothing. */
function silentRenderer(): WebGPURenderer {
  const silent = { setSize() {}, setPixelRatio() {}, getDrawingBufferSize: (size: THREE.Vector2) => size.set(64, 64), getPixelRatio: () => 1, render() {}, resolveTimestampsAsync: () => Promise.resolve(), setAnimationLoop() {}, dispose() {} };
  return Object.assign(shaderRenderer(element()), silent);
}

describe("given a page drawing with WebGPU, where a compile in flight makes ready every draw it was handed", () => {
  let engine: CrashEngine;
  /** While `holding`, a compile ends only at the gate's "end". */
  const gate = new EventEmitter();
  let holding = false;
  const pipeline = {
    render() {},
    setFraction() {},
    setPost() {},
    reset() {},
    dispose() {},
    prime() {},
    compileLooks: () => Promise.resolve(),
    compile: async () => {
      if (holding) await once(gate, "end");
    },
  };

  /** Rebuilds car 0 and counts, from then on, how often the one it replaced is freed again. */
  const rebuild = (): { freedAgain: number } => {
    const { body } = engine["cars"][0]!.lookMeshes();
    engine["rebuildCar"](0);
    const seen = { freedAgain: 0 };
    body.geometry.addEventListener("dispose", () => void seen.freedAgain++);
    return seen;
  };

  beforeAll(async () => {
    engine = new CrashEngine(element(), new HudStore(), element(), { renderer: silentRenderer(), frame: new GpuFrame(() => pipeline), adapterName: "stub", timed: false, onLost() {}, prefilter: (equirect) => equirect });
    await engine.ready;
    await engine.warmsIdle();
  });

  afterAll(() => {
    engine.dispose();
    setGround(null);
  });

  it("when a car is rebuilt during the compile, then the one it replaced is freed again once the compile ends, and not before", async () => {
    holding = true;
    engine["queueWarm"]();
    await setImmediate();
    expect(gate.listenerCount("end"), "control: the compile is in flight").toBe(1);
    const replaced = rebuild();
    await setImmediate();
    expect(replaced.freedAgain, "during the compile").toBe(0);
    holding = false;
    gate.emit("end");
    await engine.warmsIdle();
    expect(replaced.freedAgain, "after it").toBe(1);
  });

  it("when a car is rebuilt with no compile in flight, then the one it replaced is not freed twice (guard)", async () => {
    await engine.warmsIdle();
    const replaced = rebuild();
    await engine.warmsIdle();
    expect(replaced.freedAgain).toBe(0);
  });
});
