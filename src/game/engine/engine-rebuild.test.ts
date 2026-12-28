import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import type * as THREE from "three";
import "../kernel/rapier-node.test-util.ts";
import { HudStore } from "../hud/hud-store.ts";
import { GpuFrame } from "../present/gpu-frame.ts";
import { StreetMirror } from "../present/street-mirror.ts";
import { shaderRenderer } from "../present/wgsl-build.test-util.ts";
import { setGround } from "../world/ground.ts";
import { CrashEngine } from "./engine.ts";
import { element, stubBrowser } from "./engine-headless.test-util.ts";

stubBrowser();

describe("given an engine on WebGPU that is disposed in its warm-up, its scene fade at black and the FPS panel up, as another renderer is picked", () => {
  const veil = element();
  const freed = { boots: 0, panels: 0, ragdolls: 0 };
  /** Draws and builds asked of the pipelines after the compile. */
  let warmed = 0;
  let engine: CrashEngine;

  beforeAll(async () => {
    const pipeline = { render() {}, setFraction() {}, setPost() {}, reset() {}, dispose() {}, compile: () => Promise.resolve(), prime: () => void warmed++, compileLooks: async () => void warmed++ };
    const renderer = Object.assign(shaderRenderer(element()), { setSize() {}, setPixelRatio() {}, getPixelRatio: () => 1, render() {}, setAnimationLoop() {} });
    engine = new CrashEngine(element(), new HudStore(), veil, {
      renderer, frame: new GpuFrame(() => pipeline), mirror: new StreetMirror(), adapterName: "stub", timed: false, onLost() {}, prefilter: (equirect) => equirect,
      dispose: async () => void freed.boots++,
    });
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
    expect(freed.boots).toBe(1);
  });

  it("when it is gone, then its scene and cars are in pieces, and a draw of the scene asks nothing of it: three may hold the last mesh it drew", () => {
    const asked = vi.spyOn(engine["wheels"], "sync");
    const { scene, camera } = { scene: engine["scene"], camera: engine["camera"] };
    scene.onBeforeRender(engine["renderer"] as THREE.WebGLRenderer, scene, camera, null as never, null as never, null as never);
    expect(asked).not.toHaveBeenCalled();
    expect(engine["cars"].length, "control: it had cars").toBeGreaterThan(0);
    expect([scene, ...engine["cars"].map((car) => car.group)].every(({ children }) => children.length === 0), "in pieces").toBe(true);
  });

  it("when its warm-up's compile has then ended, then nothing more is drawn or built on its dead renderer, and no ragdoll worker is started for it", () => {
    expect(warmed, "draws and builds after the compile").toBe(0);
    expect(freed.ragdolls, "ragdoll workers").toBe(0);
  });
});
