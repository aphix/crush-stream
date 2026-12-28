import { afterAll, beforeAll, describe, expect, it } from "vitest";
import * as THREE from "three";
import type { WebGPURenderer } from "three/webgpu";
import "../kernel/rapier-node.test-util.ts";
import { HudStore } from "../hud/hud-store.ts";
import { provideFountainNodes } from "../present/fountain-nodes.ts";
import { GpuFrame, type Staged } from "../present/gpu-frame.ts";
import { providePointQuads } from "../present/point-quad-nodes.ts";
import { StreetMirror } from "../present/street-mirror.ts";
import { shaderRenderer } from "../present/wgsl-build.test-util.ts";
import { setGround } from "../world/ground.ts";
import { COURSE_LOOK } from "../world/openworld/openworld-constants.ts";
import { CrashEngine } from "./engine.ts";
import { element, runSeconds, stubBrowser } from "./engine-headless.test-util.ts";

stubBrowser();

/** The open world's noon: the day's own light, no sunset warmth and no night. */
const NOON = 12;
/** The default day's sun, which a stage with no course art standing wears (`DAY.sun`, `engine-world.ts`). */
const DEFAULT_SUN = "f2f5ff";

/** A WebGPU renderer that draws and compiles nothing. */
function silentRenderer(): WebGPURenderer {
  const silent = { setSize() {}, setPixelRatio() {}, getDrawingBufferSize: (size: THREE.Vector2) => size.set(64, 64), getPixelRatio: () => 1, render() {}, resolveTimestampsAsync: () => Promise.resolve(), setAnimationLoop() {}, dispose() {} };
  return Object.assign(shaderRenderer(element()), silent);
}

/** The open world's clock set to noon: it skips only once the crowd has drawn a frame, and the stage takes the hour on the frames after. */
function setToNoon(engine: CrashEngine): void {
  runSeconds(engine, 1);
  expect(engine["openWorld"].setHour(NOON), "the clock skipped to noon").toBe(true);
  runSeconds(engine, 1);
}

describe("given a page drawing the open world with WebGPU, whose first course's art is disposed after the warm-up", () => {
  let engine: CrashEngine;

  beforeAll(async () => {
    globalThis.location.hash = "#scene=openworld&seed=beef";
    const pipeline = { render() {}, setFraction() {}, setPost() {}, reset() {}, dispose() {}, compile: () => Promise.resolve(), prime() {}, compileLooks: () => Promise.resolve() };
    engine = new CrashEngine(element(), new HudStore(), element(), { renderer: silentRenderer(), frame: new GpuFrame(() => pipeline), mirror: new StreetMirror(), adapterName: "stub", timed: false, onLost() {}, prefilter: (equirect) => equirect, dispose: async () => {} });
    await engine.ready;
    engine.fadeScenes = false;
    await engine.warmsIdle();
  });

  afterAll(() => {
    engine.dispose();
    setGround(null);
  });

  it("when the open world is lit at noon after the warm-up, then its sun, sky light, sky and fog are the city's golden-hour colours, not the default day's", () => {
    setToNoon(engine);
    const city = (hex: string): string => new THREE.Color(hex).getHexString();
    expect(engine["stage"].sun.color.getHexString(), "sun").toBe(city(COURSE_LOOK.sun));
    expect(engine["stage"]["hemi"].color.getHexString(), "sky light").toBe(city(COURSE_LOOK.hemi));
    expect((engine["scene"].background as THREE.Color).getHexString(), "sky").toBe(city(COURSE_LOOK.sky));
    expect(engine["scene"].fog!.color.getHexString(), "fog, the horizon's haze").toBe(city(COURSE_LOOK.sky));
  });

  it("when the fleet is picked and then the open world again, then the fleet wears the default day and the open world the city's light again", async () => {
    engine["setScene"]("fleet");
    await engine.warmsIdle();
    expect(engine["stage"].sun.color.getHexString(), "the fleet's sun").toBe(DEFAULT_SUN);
    engine["setScene"]("openworld");
    await engine.warmsIdle();
    setToNoon(engine);
    expect(engine["stage"].sun.color.getHexString(), "the open world's sun").toBe(new THREE.Color(COURSE_LOOK.sun).getHexString());
  });
});

describe("given a page booting with WebGPU into the open world, whose first frame makes its people, signs, rooms and litter, and whose empty pools hide themselves", () => {
  /** What the city's first frame puts into the scene. */
  const CITY = ["feed-signs", "openworld-dogs", "city-litter", "interior-shells", "door-leaves", "cell-doors", "openworld-shop-signs", "service-bus", "service-truck"] as const;

  it("when the boot warm-up compiles the scene, then all of it stands there behind a black page with no time gone, the pools are shown to the compile with something to draw, and hidden again when the post chains draw and after it", async () => {
    globalThis.location.hash = "#scene=openworld&seed=beef";
    provideFountainNodes();
    providePointQuads();
    const veil = element();
    let opening: { missing: string[]; veil: string; seconds: number } | null = null;
    /** The pools that hide themselves while empty: the quads of the sparks, the glass dots and the fountains, and the sparks' streaks. */
    const pools = (e: CrashEngine): (THREE.LineSegments | THREE.Mesh)[] => [e["sparks"]["quads"]!, e["glassDots"]["quads"]!, e["fountains"].jets["quads"]!, e["sparks"]["streaks"]];
    const drawsSome = ({ visible, geometry }: THREE.LineSegments | THREE.Mesh): boolean => visible && (geometry instanceof THREE.InstancedBufferGeometry ? geometry.instanceCount : geometry.drawRange.count) > 0;
    let atCompile: boolean[] = [];
    const atPrime: boolean[] = [];
    let engine: CrashEngine | null = null;
    const pipeline = {
      render() {},
      setFraction() {},
      setPost() {},
      prime: () => {
        if (engine !== null) atPrime.push(...pools(engine).map((o) => o.visible));
      },
      compileLooks: () => Promise.resolve(),
      reset() {},
      dispose() {},
      compile: (staged?: Staged) => {
        staged?.(() => {
          if (engine === null || atCompile.length > 0) return;
          // As three's compile asks the scene before it lists it.
          engine["scene"].onBeforeRender(engine["renderer"] as THREE.WebGLRenderer, engine["scene"], engine["camera"], null as never, null as never, null as never);
          atCompile = pools(engine).map(drawsSome);
          opening = { missing: CITY.filter((name) => engine!["scene"].getObjectByName(name) === undefined), veil: veil.style.opacity, seconds: engine["elapsedWall"] };
        });
        return Promise.resolve();
      },
    };
    engine = new CrashEngine(element(), new HudStore(), veil, { renderer: silentRenderer(), frame: new GpuFrame(() => pipeline), mirror: new StreetMirror(), adapterName: "stub", timed: false, onLost() {}, prefilter: (equirect) => equirect, dispose: async () => {} });
    try {
      await engine.ready;
      expect(JSON.stringify(opening), "the city at the compile").toBe(JSON.stringify({ missing: [], veil: "1", seconds: 0 }));
      runSeconds(engine, 1);
      expect(veil.style.opacity, "the veil a second after").toBe("");
      expect(atCompile.length, "control: the pools were read at the boot compile").toBe(4);
      expect(atCompile.every(Boolean), "each pool shown to the compile").toBe(true);
      expect(atPrime.length, "control: the pools were read as both pipelines' post chains drew").toBe(8);
      expect(atPrime.some(Boolean), "an empty pool drawn by them").toBe(false);
      expect(pools(engine).some((o) => o.visible), "hidden again after it").toBe(false);
    } finally {
      engine.dispose();
      setGround(null);
    }
  });
});
