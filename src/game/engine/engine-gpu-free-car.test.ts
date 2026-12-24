import { EventEmitter, once } from "node:events";
import { setImmediate } from "node:timers/promises";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type * as THREE from "three";
import type { WebGPURenderer } from "three/webgpu";
import "../kernel/rapier-node.test-util.ts";
import { HudStore } from "../hud/hud-store.ts";
import { GpuFrame } from "../present/gpu-frame.ts";
import { StreetMirror } from "../present/street-mirror.ts";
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

/** An engine drawing with WebGPU whose compiles, once `hold` was called, end only at `release`; `begun` resolves when the next one starts. */
type HeldEngine = { boot(): CrashEngine; begun(): Promise<unknown>; hold(): void; release(): void };

function heldEngine(): HeldEngine {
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
      gate.emit("begun");
      if (holding) await once(gate, "end");
    },
  };
  return {
    boot: () => new CrashEngine(element(), new HudStore(), element(), { renderer: silentRenderer(), frame: new GpuFrame(() => pipeline), mirror: new StreetMirror(), adapterName: "stub", timed: false, onLost() {}, prefilter: (equirect) => equirect }),
    begun: () => once(gate, "begun"),
    hold: () => void (holding = true),
    release: () => {
      holding = false;
      gate.emit("end");
    },
  };
}

/** Rebuilds car 0 and counts how often the one it replaces is freed. */
function rebuild(engine: CrashEngine): { freed: number } {
  const seen = { freed: 0 };
  engine["cars"][0]!.lookMeshes().body.geometry.addEventListener("dispose", () => void seen.freed++);
  engine["rebuildCar"](0);
  return seen;
}

/** `rebuild`, once the replacement's own compile has begun; it is held there. */
async function rebuildHeld(held: HeldEngine, engine: CrashEngine): Promise<{ freed: number }> {
  held.hold();
  const begun = held.begun();
  const replaced = rebuild(engine);
  await begun;
  await setImmediate();
  return replaced;
}

describe("given a page drawing with WebGPU that is still in its first compile", () => {
  const held = heldEngine();
  let engine: CrashEngine;

  beforeAll(async () => {
    held.hold();
    const begun = held.begun();
    engine = held.boot();
    await begun;
  });

  it("when a car is replaced, then the old one is freed once that compile has ended, and not before", async () => {
    const replaced = rebuild(engine);
    await setImmediate();
    expect(replaced.freed, "during the compile").toBe(0);
    held.release();
    await engine.ready;
    await engine.warmsIdle();
    expect(replaced.freed, "once the page is ready").toBe(1);
  });

  it("when the page is left while a replaced car waits for its compile, then the car is still freed when that ends", async () => {
    await engine.warmsIdle();
    const replaced = await rebuildHeld(held, engine);
    engine.dispose();
    setGround(null);
    expect(replaced.freed, "as the page is left").toBe(0);
    held.release();
    await setImmediate();
    expect(replaced.freed, "after the compile").toBe(1);
  });
});

describe("given a page drawing with WebGPU, booted, whose replaced cars wait for the compiles in flight", () => {
  const held = heldEngine();
  let engine: CrashEngine;

  beforeAll(async () => {
    engine = held.boot();
    await engine.ready;
    await engine.warmsIdle();
  });

  afterAll(() => {
    engine.dispose();
    setGround(null);
  });

  it("when a car is replaced with no compile in flight, then the old one is freed only once its replacement is compiled, and once: the shaders only it wore pass to the new car", async () => {
    const replaced = await rebuildHeld(held, engine);
    expect(replaced.freed, "while its replacement compiles").toBe(0);
    held.release();
    await engine.warmsIdle();
    await setImmediate();
    expect(replaced.freed, "after").toBe(1);
  });

  it("when a car with a part torn off is replaced, then the car and the part are out of the scene at once", () => {
    const old = engine["cars"][0]!;
    const part = old["parts"][0]!;
    old["detachPart"](part, 0);
    expect(part.object.parent, "control: the part lies in the world").toBe(engine["scene"]);
    engine["rebuildCar"](0);
    expect(part.object.parent, "the part").toBeNull();
    expect(old.group.parent, "the car").toBeNull();
  });

  it("when a car is replaced twice in one step, then both the old one and the one that never drew are freed", async () => {
    const first = rebuild(engine);
    const second = rebuild(engine);
    await engine.warmsIdle();
    await setImmediate();
    expect([first.freed, second.freed]).toEqual([1, 1]);
  });
});
