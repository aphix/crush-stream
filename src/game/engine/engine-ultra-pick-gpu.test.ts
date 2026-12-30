import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import * as THREE from "three";
import type { WebGPURenderer } from "three/webgpu";
import "../kernel/rapier-node.test-util.ts";
import { HudStore } from "../hud/hud-store.ts";
import { FRAME_HZ } from "../kernel/constants.ts";
import { endParts, frameParts, PART, startParts } from "../kernel/frame-parts.ts";
import { GpuFrame, type FramePipeline } from "../present/gpu-frame.ts";
import { GpuTrail } from "../present/gpu-trail.ts";
import { StreetMirror } from "../present/street-mirror.ts";
import { tagSurface } from "../present/ultra/surface-tag.ts";
import { Ultra } from "../present/ultra/ultra.ts";
import { shaderRenderer } from "../present/wgsl-build.test-util.ts";
import { CrashEngine } from "./engine.ts";
import { element, runSeconds, stubBrowser } from "./engine-headless.test-util.ts";

/** What the scene wore at one moment of the pick. */
type Worn = { sky: boolean; photographs: boolean };

stubBrowser();

/** A WebGPU renderer that draws and compiles nothing. */
function silentRenderer(): WebGPURenderer {
  const silent = {
    setSize() {},
    setPixelRatio() {},
    getDrawingBufferSize: (size: THREE.Vector2) => size.set(64, 64),
    getPixelRatio: () => 1,
    render() {},
    resolveTimestampsAsync: () => Promise.resolve(),
  };
  return Object.assign(shaderRenderer(element()), silent);
}

/** Images stood in for by empty compressed textures, and the sky by a bare one: the pick's code runs, its downloads do not. */
function standInImages(sky: THREE.Texture): void {
  const photo = () => new THREE.CompressedTexture([], 4, 4);
  const set = () => ({ diff: photo(), nor: photo(), arm: photo(), gain: new THREE.Color(1, 1, 1) });
  vi.spyOn(Ultra, "create").mockImplementation(async (host) => Reflect.construct(Ultra, [host, sky, { asphalt: set(), concrete: set(), ground: set() }]));
}

describe("given a page drawing with WebGPU, and Ultra's images stood in for by textures that load at once", () => {
  const sky = new THREE.Texture();
  /** What was worn before the switch while the asphalt's other look was built, and what the frames between two stretches of building drew. */
  const built: Worn[] = [];
  const between: Worn[] = [];
  const asphalt = new THREE.MeshStandardMaterial({ map: tagSurface(new THREE.CanvasTexture(element()), "asphalt", 4) });
  const worn = (): Worn => ({ sky: engine["scene"].environment === sky, photographs: asphalt.map instanceof THREE.CompressedTexture });
  const pipeline: FramePipeline = {
    render() {},
    setFraction() {},
    setPost() {},
    reset() {},
    dispose() {},
    compile: () => Promise.resolve(),
    prime() {},
    compileLooks: async (other, step) => {
      const takeOff = other(asphalt);
      const during = worn();
      takeOff?.();
      if (engine["cine"].tier !== "ultra") {
        built.push(during);
        between.push(worn());
      }
      await step();
    },
  };
  const frame = new GpuFrame(() => pipeline);
  let prefiltered = 0;
  let engine: CrashEngine;

  beforeAll(async () => {
    engine = new CrashEngine(element(), new HudStore(), element(), { renderer: silentRenderer(), frame, mirror: new StreetMirror(), trail: new GpuTrail("stub"), adapterName: "stub", timed: false, onLost() {}, prefilter: (equirect) => (prefiltered++, equirect), dispose: async () => {} });
    await engine.ready;
    await engine.warmsIdle();
    engine["scene"].add(new THREE.Mesh(new THREE.PlaneGeometry(1, 1), asphalt));
    built.length = 0;
    between.length = 0;
  });

  // The config restores spies before each row, so the stand-in is made for each, not once.
  beforeEach(() => standInImages(sky));

  afterAll(() => vi.restoreAllMocks());

  it("when Ultra is picked, then it loads, its surfaces are built in its photographs while the frames draw the look before it, and the tier switches to Ultra", async () => {
    await engine.setFxTier("ultra");
    expect(engine["cine"].tier, "tier").toBe("ultra");
    expect(built.some((seen) => seen.photographs), "the photographs worn while the look is built").toBe(true);
    expect(between.some((seen) => seen.photographs || seen.sky), "Ultra drawn before the switch").toBe(false);
    expect(worn(), "worn after the switch").toEqual({ sky: true, photographs: true });
  });

  it("when another tier is picked, then Ultra is taken off: the surface has its own map and the sky is no longer the environment", async () => {
    await engine.setFxTier("high");
    expect(engine["cine"].tier, "tier").toBe("high");
    expect(engine["scene"].environment, "environment").not.toBe(sky);
    expect(asphalt.map, "the surface's own map").not.toBeInstanceOf(THREE.CompressedTexture);
  });

  const studio = new THREE.Texture();

  /** Picks Ultra in the garage, `change` happening and a frame choosing its environment while the look compiles. */
  async function pickWhile(change: "the first frame is drawn" | "the scene goes outdoors" | "the night comes" | "Low is picked"): Promise<void> {
    engine["envMap"] = studio;
    engine["sceneId"] = "garage";
    engine["stage"].setNight(false);
    engine["chooseEnvironment"]();
    expect(engine["scene"].environment, "control: the garage's studio before the pick").toBe(studio);
    let compiles = 0;
    vi.spyOn(pipeline, "compileLooks").mockImplementation(async () => {
      if (compiles++ > 0) return undefined;
      if (change === "the first frame is drawn") engine["envChoice"] = -2;
      else engine["sceneId"] = "fleet";
      if (change === "the night comes") engine["stage"].setNight(true);
      if (change === "Low is picked") void engine.setFxTier("low");
      engine["chooseEnvironment"]();
      return undefined;
    });
    await engine.setFxTier("ultra");
    expect(compiles, "control: compiles").toBeGreaterThan(0);
    engine["chooseEnvironment"]();
  }

  for (const change of ["the first frame is drawn", "the scene goes outdoors", "the night comes"] as const) {
    it(`when ${change} while Ultra's look is still being compiled, then the tier switches with Ultra's sky as the environment, and the scene's own is back once another tier is picked`, async () => {
      await pickWhile(change);
      expect(engine["cine"].tier, "tier").toBe("ultra");
      expect(engine["scene"].environment, "Ultra's sky").toBe(sky);
      await engine.setFxTier("high");
      engine["sceneId"] = "garage";
      engine["chooseEnvironment"]();
      expect(engine["scene"].environment, "the garage's studio at the plain tier").toBe(studio);
      engine["sceneId"] = "fleet";
      engine["stage"].setNight(false);
      engine["chooseEnvironment"]();
      const outdoors = engine["scene"].environment;
      expect(outdoors !== null && outdoors !== sky && outdoors !== studio, "the daylight outdoors").toBe(true);
    });
  }

  it("when Low is picked while Ultra's look is still being compiled, then the tier stays Low, with the daylight and not Ultra's sky as the environment (guard)", async () => {
    await pickWhile("Low is picked");
    expect(engine["cine"].tier, "tier").toBe("low");
    const outdoors = engine["scene"].environment;
    expect(outdoors !== null && outdoors !== sky && outdoors !== studio, "the daylight outdoors").toBe(true);
    await engine.setFxTier("high");
  });

  it("when a course's art is warmed outdoors while Ultra is worn, then the daylight is prefiltered there, and the tier after Ultra takes it with no other", async () => {
    engine["envMap"] = studio;
    engine["sceneId"] = "fleet";
    await engine.setFxTier("ultra");
    engine["daylight"]?.dispose();
    engine["daylight"] = null;
    engine["chooseEnvironment"]();
    prefiltered = 0;
    engine["queueWarm"]();
    await engine.warmsIdle();
    expect(prefiltered, "prefiltered by the warm-up").toBe(1);
    expect(engine["scene"].environment, "Ultra's sky still").toBe(sky);
    await engine.setFxTier("high");
    engine["chooseEnvironment"]();
    expect(engine["scene"].environment, "the daylight").toBe(engine["daylightNow"]());
    expect(prefiltered, "prefiltered once the tier is left").toBe(1);
  });

  // mutation: sed -i 's/ || (tier === "high" \&\& !this.stage.phone);/;/' src/game/engine/engine.ts
  it("when a frame is drawn on each tier, then the watched car mirrors the street on Ultra and on a desktop's High, and not on Low, on a phone's High or with the setting off", async () => {
    const course = new THREE.Group();
    vi.spyOn(engine["race"], "courseGroup", "get").mockReturnValue(course);
    const aim = vi.spyOn(engine["webgpu"]!.mirror, "aim");
    const mirrored = async (tier: "low" | "high" | "ultra"): Promise<boolean> => {
      await engine.setFxTier(tier);
      aim.mockClear();
      runSeconds(engine, 1 / FRAME_HZ);
      expect(aim.mock.calls.length, "control: frames that aimed the mirror").toBeGreaterThan(0);
      return aim.mock.calls.every(([aimed, , shown]) => aimed === course && shown === true);
    };
    const stage = engine["stage"];
    const { phone } = stage;
    stage.phone = false;
    try {
      expect([await mirrored("low"), await mirrored("ultra"), await mirrored("high")], "Low, Ultra, High").toEqual([false, true, true]);
      engine.setReflections(false);
      expect(await mirrored("high"), "High with the setting off").toBe(false);
      engine.setReflections(true);
      stage.phone = true;
      expect(await mirrored("high"), "a phone's High").toBe(false);
    } finally {
      stage.phone = phone;
      engine.setReflections(true);
    }
  });

  it("when frames were drawn and a submission is sent, then it carries what WebGPU did last, the tier it drew at too", async () => {
    const kept = new Map<string, string>();
    vi.stubGlobal("localStorage", { getItem: (key: string) => kept.get(key) ?? null, setItem: (key: string, value: string) => void kept.set(key, value), removeItem() {} });
    await engine.setFxTier("low");
    runSeconds(engine, 1 / FRAME_HZ);
    expect(engine.submitContext().settings.gpuTrail).toMatch(/stub: drew \d+ s at low/);
    vi.unstubAllGlobals();
  });

  it("when a frame draws the scene and, inside that, its shadow map, then the cars' batches are synced once, and the time in the shadow map is the shadow's", () => {
    const scene = engine["scene"];
    const syncs = [vi.spyOn(engine["wheels"], "sync"), vi.spyOn(engine["lampBatch"], "sync"), vi.spyOn(engine["partBatch"], "sync"), vi.spyOn(engine["seated"], "sync"), vi.spyOn(engine["coverBatch"], "sync")];
    const pass = (seen: THREE.Camera, inside: () => void): void => {
      Reflect.apply(scene.onBeforeRender, scene, [null, scene, seen]);
      inside();
      Reflect.apply(scene.onAfterRender, scene, [null, scene, seen]);
    };
    let now = 0;
    const clock = vi.spyOn(performance, "now").mockImplementation(() => now);
    const before = frameParts.ms.slice();
    startParts(now);
    try {
      pass(engine["camera"], () => {
        now += 3;
        pass(engine["sun"].shadow.camera, () => (now += 5));
      });
    } finally {
      endParts(now);
      clock.mockRestore();
    }
    expect(syncs.map((sync) => sync.mock.calls.length).join(), "syncs of each batch").toBe("1,1,1,1,1");
    expect(frameParts.ms[PART.main]! - before[PART.main]!, "ms in the main pass before its shadow map").toBeCloseTo(3, 5);
    expect(frameParts.ms[PART.shadow]! - before[PART.shadow]!, "ms in the shadow map").toBeCloseTo(5, 5);
  });

  it("when the cars move between two upscaled frames, each drawn in a main and a shadow pass, then their lamps and their trim know where the first frame drew them", async () => {
    const moved = 2;
    const scene = engine["scene"];
    vi.spyOn(pipeline, "render").mockImplementation(() => {
      scene.updateMatrixWorld();
      for (let pass = 0; pass < 2; pass++) Reflect.apply(scene.onBeforeRender, scene, []);
    });
    frame.setRender(true, 0.5);
    frame.draw(scene, engine["camera"]);
    await vi.waitFor(() => expect(frame.preparing, "this phone's upscaler is still being made").toBe(false));
    frame.draw(scene, engine["camera"]);
    for (const car of engine["live"]()) car.group.position.x += moved;
    frame.draw(scene, engine["camera"]);
    /** The first seat's x: element 12 of its matrix, which starts the texture. */
    const placeOf = (seats: THREE.DataTexture): number => seats.image.data![12]!;
    for (const [name, draw] of [["lamps", engine["lampBatch"].draw], ["trim", engine["partBatch"].styled]] as const) {
      expect(draw.count, `control: ${name} drawn`).toBeGreaterThan(0);
      expect(placeOf(draw.texture) - placeOf(draw["lastTexture"]()), `${name}: moved since the frame before (m)`).toBeCloseTo(moved, 3);
    }
  });
});
