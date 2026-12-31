import { setImmediate } from "node:timers/promises";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import * as THREE from "three";
import "../kernel/rapier-node.test-util.ts";
import { HudStore } from "../hud/hud-store.ts";
import { setGround } from "../world/ground.ts";
import { CrashEngine } from "./engine.ts";
import { element, glRendererOfEngine, runSeconds, stubBrowser } from "./engine-headless.test-util.ts";
import { firstMismatch } from "../kernel/compare-arrays.test-util.ts";
import { DetailGovernor } from "../present/detail-governor.ts";
import { cloneOfFinished, scraped } from "../present/paint-scratch.test-util.ts";
import { FRAME_HZ } from "../kernel/constants.ts";
import { must } from "../kernel/must.test-util.ts";

/** What a finish program's key carries (`applyFinish`). */
const FINISH_KEY_MARK = "|finish-";
/** Every output the car finish must be linked and drawn for: plain paint on both, the finish into the HDR target only (it draws only at the post tiers). */
const FINISH_PASSES = "canvas plain,hdr finish,hdr plain";
/** The purse pool's program key (`Purses`) and the material class suffix every lit world material's key ends with: one program per output, the canvas and the HDR target. */
const PURSE_KEY = "purse-shapes|surf";
const OUTPUTS = 2;
/** One frame longer than any load window's settle: the window under way is past it. */
const PAST_SETTLE_MS = 60_000;
/** The FX tiers that draw into the HDR target. */
const POST_TIERS: readonly string[] = ["low", "high", "ultra"];

const isDrawn = (object: THREE.Object3D): boolean => {
  for (let node: THREE.Object3D | null = object; node; node = node.parent) if (!node.visible) return false;
  return true;
};

/** A stand-in canvas that keeps its listeners (three's and the engine's), so a row can play the browser's context events to them. */
function listeningCanvas(): { canvas: HTMLCanvasElement & HTMLElement; fire: (type: string) => void } {
  const canvas = element();
  const heard: { type: string; listener: (event: Event) => void }[] = [];
  Object.assign(canvas, { addEventListener: (type: string, listener: (event: Event) => void) => heard.push({ type, listener }) });
  const fire = (type: string): void => {
    for (const h of heard) if (h.type === type) h.listener(new Event(type, { cancelable: true }));
  };
  return { canvas, fire };
}

describe("given the engine warming its programs before the loop starts", () => {
  let engine: CrashEngine;
  let fire: (type: string) => void;
  const drawnDebugViews = new Set<string>();
  const compiledPasses = new Set<string>();
  /** Per pass of the game scene's compiles, what was linked: the scene, or meshes of it. */
  const compiledRoots: THREE.Object3D[] = [];
  const drawnPasses = new Set<string>();
  const drawnMaterials = new Set<THREE.Material>();
  /** Instanced meshes the main scene's draws issued an instance of (three issues no draw for none). */
  const drawnPools = new Set<THREE.Object3D>();
  /** Particle systems the main scene's draws issued vertices of. */
  const drawnPoints = new Set<THREE.Object3D>();
  const paintKey = (): string => engine["live"]()[0]!.lookMeshes().bodyPaint.customProgramCacheKey();
  /** The output the renderer is on and whether car 0's paint wears the finish now, e.g. "hdr finish". */
  const pass = (): string => `${engine["renderer"].getRenderTarget() === null ? "canvas" : "hdr"} ${paintKey().includes(FINISH_KEY_MARK) ? "finish" : "plain"}`;
  const render = (scene: THREE.Scene): void => {
    const main = scene === engine["scene"];
    if (main) drawnPasses.add(pass());
    // The real renderer runs this at the start of every render: the batches' own syncs hide what no car shows.
    if (main) (scene.onBeforeRender as (renderer: THREE.WebGLRenderer) => void)(glRendererOfEngine(engine));
    scene.traverse((object) => {
      if (!isDrawn(object)) return;
      if (object.parent?.name === "ragdoll-debug") drawnDebugViews.add(object.type);
      if (main) for (const m of [(object as THREE.Mesh).material ?? []].flat()) if (m.visible) drawnMaterials.add(m);
      if (main && (object as THREE.InstancedMesh).isInstancedMesh && (object as THREE.InstancedMesh).count > 0) drawnPools.add(object);
      if (main && (object as THREE.Points).isPoints && (object as THREE.Points).geometry.drawRange.count > 0) drawnPoints.add(object);
    });
  };
  beforeAll(async () => {
    stubBrowser();
    const listening = listeningCanvas();
    fire = listening.fire;
    engine = new CrashEngine(listening.canvas, new HudStore(), element());
    // Links for real (three's compile); its async poll is skipped, as the stand-in context has no KHR_parallel_shader_compile and three warns.
    const compile = engine["renderer"].compile.bind(engine["renderer"]);
    const compileAsync = async (scene: THREE.Object3D, camera: THREE.Camera, target?: THREE.Scene | null): Promise<THREE.Object3D> => {
      if (scene === engine["scene"] || target === engine["scene"]) {
        compiledPasses.add(pass());
        compiledRoots.push(scene);
      }
      compile(scene, camera, target);
      return scene;
    };
    Object.assign(engine["renderer"], { render, compileAsync });
    await engine.ready;
  });
  afterAll(() => {
    engine.dispose();
    setGround(null);
  });

  it("when the boot warm-up draws the scene, then the thrown dummies' rig lines and particle spheres are drawn too, and both views are off again after", () => {
    expect(firstMismatch([...drawnDebugViews].sort(), ["LineSegments", "Mesh"])).toBeUndefined();
    expect(engine["ragdolls"].debug.on).toBe(false);
  });

  it("when the boot warm-up draws the scene with no car cut, then every cover lane (cut doors, lids and panes, open bumpers' insides) is drawn and hidden again after: a cut car's first frame links nothing", () => {
    const lanes = engine["coverBatch"].meshes;
    expect(lanes.filter((mesh) => !drawnMaterials.has(mesh.material as THREE.Material)).map((mesh) => (mesh.material as THREE.Material).name), "lanes the warm-up never drew").toEqual([]);
    expect(lanes.map((mesh) => mesh.visible).join(), "hidden again after").toBe("false,false,false");
  });

  it("when the boot warm-up runs on a tier without the finish, then car paint is linked and drawn plain for both outputs and finished for the HDR target only, and is plain again after", () => {
    expect([...compiledPasses].sort().join(), "linked").toBe(FINISH_PASSES);
    expect([...drawnPasses].sort().join(), "drawn").toBe(FINISH_PASSES);
    expect(paintKey().includes(FINISH_KEY_MARK), `key ${paintKey()}`).toBe(false);
  });

  it("when physics is in after boot, then the purse pool its world adds is linked for both outputs and drawn before any throw", async () => {
    await engine["ragdolls"].preload();
    await engine.warmsIdle();
    const purses = engine["ragdolls"]["purses"];
    must(purses, "the purse pool was never built");
    const keys = (glRendererOfEngine(engine).info.programs ?? []).map((p) => String(p.cacheKey)).filter((k) => k.endsWith(PURSE_KEY));
    expect(keys.length, "purse programs").toBe(OUTPUTS);
    expect(drawnMaterials.has([purses.mesh.material].flat()[0]!), "the purse pool was not drawn").toBe(true);
    expect(drawnPools.has(purses.mesh), "the purse pool was drawn with no instance: three issues no draw").toBe(true);
    expect(purses.mesh.count, "the purse pool is empty again after the warm-up").toBe(0);
  });

  it("when the boot warm-up draws the scene, then the dummies' pool is drawn with an instance, and is empty again after", () => {
    expect(drawnPools.has(engine["ragdolls"].pickMesh), "the dummies' pool was drawn with no instance: its first real draw stalled the first throw").toBe(true);
    expect(engine["ragdolls"].pickMesh.count, "the dummies' pool is empty again after the warm-up").toBe(0);
  });

  it("when the boot warm-up has drawn the scene, whose draw seats the drivers, then the next frame draws every one of them", () => {
    const seated = engine["seated"];
    render(engine["scene"]);
    const drivers = seated["drawn"];
    expect(drivers, "the control: drivers are seated").toBeGreaterThan(0);
    expect(seated.mesh.count, "figures the draw goes up to").toBe(drivers);
  });

  it("when the boot warm-up draws the scene, then every particle system's points (the fountains' sparks, the lamps' glow) are drawn with vertices and the crash's pools (sparks, glass, metal, smoke, tire smoke) with something in them: none is skipped as empty", () => {
    const systems: THREE.Points[] = [];
    engine["scene"].traverse((o) => {
      if ((o as THREE.Points).isPoints) systems.push(o as THREE.Points);
    });
    expect(systems.length, "the control: the scene holds particle systems").toBeGreaterThan(0);
    expect(systems.filter((p) => !drawnPoints.has(p)).map((p) => [p.material].flat()[0]!.type), "particle systems the warm-up never drew").toEqual([]);
    expect(drawnMaterials.has(engine["sparks"]["mesh"].material), "the sparks").toBe(true);
    const pools = [engine["glassDots"]["mesh"], engine["debris"]["mesh"], engine["smoke"]["mesh"], engine["cine"].tyreSmoke["mesh"]];
    expect(pools.map((pool) => drawnPools.has(pool)).join(), "glass, metal, smoke, tire smoke").toBe("true,true,true,true");
  });

  it("when content with a new program joins the scene after boot, then the warm-up draws only the meshes wearing it", async () => {
    const material = new THREE.MeshBasicMaterial();
    material.customProgramCacheKey = () => "warm-test-late";
    const late = new THREE.Mesh(new THREE.BoxGeometry(), material);
    engine["scene"].add(late);
    drawnMaterials.clear();
    engine["queueWarm"]();
    await engine.warmsIdle();
    engine["scene"].remove(late);
    expect([...drawnMaterials].map((m) => (m === material ? "late" : m.name || m.type)).join()).toBe("late");
  });

  it("when the FX tier rises to High after boot and a car's paint is new since, then the switch links that car's body alone, plain for both outputs and finished for the HDR target only, and the paint keeps the finish after", async () => {
    await engine.warmsIdle();
    const { body, bodyPaint } = engine["live"]()[0]!.lookMeshes();
    const key = bodyPaint.customProgramCacheKey;
    bodyPaint.customProgramCacheKey = () => `warm-test-paint${key.call(bodyPaint)}`;
    bodyPaint.needsUpdate = true;
    compiledPasses.clear();
    compiledRoots.length = 0;
    engine.setFxTier("high");
    await engine.warmsIdle();
    expect([...compiledPasses].sort().join()).toBe(FINISH_PASSES);
    for (const root of compiledRoots) expect(root.children.includes(body) && root.children.every((mesh) => [(mesh as THREE.Mesh).material].flat().includes(bodyPaint)), "only the meshes in the new paint are linked").toBe(true);
    expect(body.parent, "the body on its car").not.toBe(null);
    expect(paintKey().includes(FINISH_KEY_MARK), `key ${paintKey()}`).toBeTruthy();
  });

  it("when the tier steps from High to Low in play with no paint new since the last warm-up, then nothing is looked up for it; when a course's art is queued in the same turn, then the whole scene is", async () => {
    engine.setFxTier("high");
    await engine.warmsIdle();
    compiledRoots.length = 0;
    engine.setFxTier("low");
    await engine.warmsIdle();
    expect(compiledRoots.length, "passes over the scene's programs").toBe(0);
    engine.setFxTier("high");
    engine["queueWarm"]();
    await engine.warmsIdle();
    expect(compiledRoots.length > 0 && compiledRoots.every((root) => root === engine["scene"]), "with a scene's warm-up in the same turn, the whole scene").toBe(true);
  });

  it("when every car is scratched at High and the tier steps down to Minimal and back up, then the scratch and each step's first frame link nothing, and no finish program is linked for the canvas", async () => {
    const framed = (): number => {
      const r = glRendererOfEngine(engine);
      const before = (r.info.programs ?? []).length;
      r.setRenderTarget(POST_TIERS.includes(engine["cine"].tier) ? engine["cine"].post.sceneRT : null);
      r.compile(engine["scene"], engine["camera"]);
      r.setRenderTarget(null);
      return (r.info.programs ?? []).length - before;
    };
    await engine.setFxTier("high");
    await engine.warmsIdle();
    framed();
    for (const car of engine["live"]()) scraped(car, [[0.5, -0.5]]);
    runSeconds(engine, 1 / FRAME_HZ);
    for (const car of engine["live"]()) for (const mesh of car.lookMeshes().bumpers) expect((mesh.material as THREE.Material).userData.shared, "the control: a bumper wears its own trim").toBe(false);
    expect(engine["live"]().flatMap((car) => car.lookMeshes().bumpers).filter((mesh) => cloneOfFinished(mesh.material as THREE.Material)).length, "the control: some bumper wears a finishing trim").toBeGreaterThan(0);
    expect(framed(), "programs the first frame after the scratch links").toBe(0);
    for (const tier of ["minimal", "high"] as const) {
      await engine.setFxTier(tier);
      await engine.warmsIdle();
      expect(framed(), `programs the first ${tier} frame links`).toBe(0);
    }
    const canvasFinish = (glRendererOfEngine(engine).info.programs ?? []).map((p) => String(p.cacheKey)).filter((key) => key.includes(FINISH_KEY_MARK) && !key.includes(",srgb-linear,"));
    expect(canvasFinish, "finish programs for the canvas").toEqual([]);
  });

  it("when the context is lost and restored, then the warm-up links and draws the whole scene again, every load window starts over (FX tier, distance detail, Auto render scale) and the player's quality knobs stay in force", async () => {
    const { scaleGov } = engine["quality"];
    must(scaleGov instanceof DetailGovernor, "WebGL's Auto scale walks its rungs");
    const windows = [engine["autoFx"]["win"], engine["detailGov"]["win"], scaleGov["win"]];
    for (const win of windows) win.add(PAST_SETTLE_MS, 0, 0, -1);
    engine.setDrawDistance("far");
    engine.setRenderScale("2");
    engine.setShadows("high");
    const knobs = (): string => `${engine["camera"].far} ${engine["renderer"].getPixelRatio()} ${engine["sun"].shadow.mapSize.x}`;
    const knobsBefore = knobs();
    await engine.warmsIdle();
    drawnMaterials.clear();
    fire("webglcontextlost");
    fire("webglcontextrestored");
    await engine.warmsIdle();
    expect(drawnMaterials.has(engine["live"]()[0]!.lookMeshes().bodyPaint), "car paint was not drawn again").toBe(true);
    expect(windows.map((win) => win.settling).join()).toBe("true,true,true");
    expect(knobsBefore, "the knobs were put in force").toBe("270 2 2048");
    expect(knobs(), "the knobs after the restore").toBe(knobsBefore);
  });

  it("when the warm-up is over but the first frames stall or an Ultra picked with the page is still built, then the start has not settled: it has once Ultra is in and no frame has stalled for 0.4 s", async () => {
    const clock = vi.spyOn(performance, "now");
    let now = 0;
    clock.mockImplementation(() => now);
    engine["loopDraws"] = true;
    let ultraIn = (): void => {};
    engine["ultraPicking"] = new Promise((resolve) => (ultraIn = resolve));
    let hasSettled = false;
    const drawn = async (ms: number, frames: number): Promise<boolean> => {
      for (let f = 0; f < frames; f++) {
        now += ms;
        engine["frameDrawn"]();
        await setImmediate();
      }
      return hasSettled;
    };
    try {
      void engine.settled().then(() => (hasSettled = true));
      expect(await drawn(10, 100), "a second of even frames while Ultra is built").toBe(false);
      ultraIn();
      await setImmediate();
      expect(await drawn(10, 35), "0.35 s of even frames").toBe(false);
      expect(await drawn(140, 1), "a frame that builds something").toBe(false);
      expect(await drawn(10, 35), "0.35 s after it").toBe(false);
      expect(await drawn(10, 10), "0.45 s after it").toBe(true);
    } finally {
      engine["loopDraws"] = false;
      engine["ultraPicking"] = Promise.resolve();
      clock.mockRestore();
    }
  });

  it("when something is to be done after the warms and one is queued, then it waits for that warm to end, and with none in flight it follows at once", async () => {
    await engine.warmsIdle();
    const ran: string[] = [];
    engine["queueWarm"]();
    const waited = engine["afterWarm"](() => ran.push("waited"));
    expect(ran, "while the warm is in flight").toEqual([]);
    await engine.warmsIdle();
    await waited;
    expect(ran, "after it").toEqual(["waited"]);
    await engine["afterWarm"](() => ran.push("idle"));
    expect(ran, "with none in flight").toEqual(["waited", "idle"]);
  });
});
