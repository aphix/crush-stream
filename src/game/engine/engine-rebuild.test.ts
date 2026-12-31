import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import type * as THREE from "three";
import "../kernel/rapier-node.test-util.ts";
import { HudStore } from "../hud/hud-store.ts";
import { GpuFrame } from "../present/gpu-frame.ts";
import { GpuTrail } from "../present/gpu-trail.ts";
import { StreetMirror } from "../present/street-mirror.ts";
import { shaderRenderer } from "../present/wgsl-build.test-util.ts";
import { setGround } from "../world/ground.ts";
import { CrashEngine } from "./engine.ts";
import { element, stubBrowser } from "./engine-headless.test-util.ts";

stubBrowser();

/** An engine on a WebGPU boot that draws and builds nothing; what is asked of the boot is counted in `asked`. */
function bootStub(veil: HTMLElement, asked: { boots: number; warmed: number }): CrashEngine {
  const pipeline = { render() {}, setFraction() {}, setPost() {}, reset() {}, dispose() {}, compile: () => Promise.resolve(), prime: () => void asked.warmed++, compileLooks: async () => void asked.warmed++ };
  const renderer = Object.assign(shaderRenderer(element()), { setSize() {}, setPixelRatio() {}, getPixelRatio: () => 1, render() {}, setAnimationLoop() {} });
  return new CrashEngine(element(), new HudStore(), veil, {
    renderer, frame: new GpuFrame(() => pipeline), mirror: new StreetMirror(), trail: new GpuTrail("stub"), adapterName: "stub", timed: false, onLost() {}, prefilter: (equirect) => equirect,
    dispose: async () => void asked.boots++,
  });
}

describe("given an engine on WebGPU that opens behind black, on a slow card that goes on building shaders", () => {
  const veil = element();
  let engine: CrashEngine;
  beforeAll(async () => {
    engine = bootStub(veil, { boots: 0, warmed: 0 });
    await engine.ready;
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
  });
  afterAll(() => {
    vi.useRealTimers();
    engine.dispose();
    setGround(null);
  });

  it("when 15 s have passed by the clock, at two frames a second, then the start is over and the black goes, and not before", async () => {
    // A build that does not end.
    engine["warmsInFlight"]++;
    engine["sceneFade"].cover();
    let over = false;
    void engine["openBehindBlack"]().then(() => void (over = true));
    const second = async (): Promise<void> => {
      engine.advance(1, { frameDt: 0.5 });
      await vi.advanceTimersByTimeAsync(1000);
    };
    for (let s = 0; s < 14; s++) await second();
    expect([over, veil.style.opacity], "after 14 s: over, the veil").toEqual([false, "1"]);
    await second();
    expect(over, "after 15 s").toBe(true);
    for (let s = 0; s < 3; s++) await second();
    expect(veil.style.opacity, "the veil 3 s later").toBe("");
    engine["warmsInFlight"]--;
  });

  it("when a scene picked in play still builds after 8 s, then it stays black with no time passing in it and the page is not told that it opens; once it is built, he sees it", async () => {
    const told: string[] = [];
    engine.onSceneLoad(({ opened }) => void opened.then(() => told.push("opened")));
    engine["loopDraws"] = true;
    engine.fadeScenes = true;
    try {
      engine["setScene"]("showcase");
      engine["warmsInFlight"]++;
      const second = async (): Promise<void> => {
        for (let f = 0; f < 10; f++) {
          engine.advance(0.1, { frameDt: 0.1 });
          await vi.advanceTimersByTimeAsync(100);
        }
      };
      await second();
      const began = engine["elapsedWall"];
      for (let s = 0; s < 7; s++) await second();
      expect([engine["sceneId"], veil.style.opacity, engine["elapsedWall"] - began, told.length], "after 8 s: the scene, the veil, seconds played, told").toEqual(["showcase", "1", 0, 0]);
      engine["warmsInFlight"]++;
      engine["warmEnded"]();
      engine["warmEnded"]();
      for (let s = 0; s < 2; s++) await second();
      expect([veil.style.opacity, told.join()], "2 s after it is built").toEqual(["", "opened"]);
    } finally {
      engine["loopDraws"] = false;
      engine.fadeScenes = false;
    }
  });
});

describe("given an engine on WebGPU that is disposed in its warm-up, its scene fade at black and the FPS panel up, as another renderer is picked", () => {
  const veil = element();
  const freed = { panels: 0, ragdolls: 0 };
  /** The boot freed, and the draws and builds asked of its pipelines after the compile. */
  const asked = { boots: 0, warmed: 0 };
  let engine: CrashEngine;

  beforeAll(async () => {
    engine = bootStub(veil, asked);
    vi.spyOn(engine["ragdolls"], "preload").mockImplementation(async () => void freed.ragdolls++);
    Object.assign(engine, { stats: { begin() {}, end() {}, dom: { remove: () => void freed.panels++, children: [] } } });
    engine["showVeil"](1);
    expect(veil.style.opacity, "control: the page is black").toBe("1");
    engine.dispose();
    await engine.ready;
  });
  afterAll(() => setGround(null));

  it("when it is gone, then the page's veil is clear again and the panel is off the page", () => {
    expect(veil.style.opacity, "the veil").toBe("");
    expect(freed.panels, "panels taken off").toBe(1);
  });

  it("when it is gone, then its renderer is freed with its device, by the boot that made both", () => {
    expect(asked.boots).toBe(1);
  });

  it("when it is gone, then its scene and cars are in pieces, and a draw of the scene asks nothing of it: three may hold the last mesh it drew", () => {
    const synced = vi.spyOn(engine["wheels"], "sync");
    const { scene, camera } = { scene: engine["scene"], camera: engine["camera"] };
    scene.onBeforeRender(engine["renderer"] as THREE.WebGLRenderer, scene, camera, null as never, null as never, null as never);
    expect(synced).not.toHaveBeenCalled();
    expect(engine["cars"].length, "control: it had cars").toBeGreaterThan(0);
    expect([scene, ...engine["cars"].map((car) => car.group)].every(({ children }) => children.length === 0), "in pieces").toBe(true);
  });

  it("when its warm-up's compile has then ended, then nothing more is drawn or built on its dead renderer, and no ragdoll worker is started for it", () => {
    expect(asked.warmed, "draws and builds after the compile").toBe(0);
    expect(freed.ragdolls, "ragdoll workers").toBe(0);
  });
});
