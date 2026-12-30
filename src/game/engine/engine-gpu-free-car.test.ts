import { EventEmitter, once } from "node:events";
import { setImmediate } from "node:timers/promises";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import * as THREE from "three";
import type { WebGPURenderer } from "three/webgpu";
import "../kernel/rapier-node.test-util.ts";
import { HudStore } from "../hud/hud-store.ts";
import { GpuFrame, type Staged } from "../present/gpu-frame.ts";
import { GpuTrail } from "../present/gpu-trail.ts";
import { StreetMirror } from "../present/street-mirror.ts";
import { shaderRenderer } from "../present/wgsl-build.test-util.ts";
import { FITTING_ATTRIBUTE } from "../vehicle/constants.ts";
import { PART_KIND } from "../vehicle/part-geometry.ts";
import { setGround } from "../world/ground.ts";
import { CrashEngine } from "./engine.ts";
import { element, stubBrowser } from "./engine-headless.test-util.ts";

stubBrowser();

/** A WebGPU renderer that draws and compiles nothing. */
function silentRenderer(): WebGPURenderer {
  const silent = { setSize() {}, setPixelRatio() {}, getDrawingBufferSize: (size: THREE.Vector2) => size.set(64, 64), getPixelRatio: () => 1, render() {}, resolveTimestampsAsync: () => Promise.resolve(), setAnimationLoop() {}, dispose() {} };
  return Object.assign(shaderRenderer(element()), silent);
}

/** An engine drawing with WebGPU whose compiles, once `hold` was called, end only at `release`; `begun` resolves when the next one starts. `seen`: called as a compile takes its list of draws, and as the boot's frames draw. */
type HeldEngine = { boot(): CrashEngine; begun(): Promise<unknown>; hold(): void; release(): void; seen: { listing?(): void; drawing?(): void } };

function heldEngine(): HeldEngine {
  const gate = new EventEmitter();
  let holding = false;
  const seen: HeldEngine["seen"] = {};
  const pipeline = {
    render() {},
    setFraction() {},
    setPost() {},
    reset() {},
    dispose() {},
    prime: () => seen.drawing?.(),
    compileLooks: () => Promise.resolve(),
    compile: async (staged?: Staged) => {
      staged?.(() => seen.listing?.());
      gate.emit("begun");
      if (holding) await once(gate, "end");
    },
  };
  return {
    seen,
    boot: () => {
      const frame = new GpuFrame(() => pipeline);
      // Left, it compiles nothing more, as the real one (`openWebGpu`'s dispose).
      return new CrashEngine(element(), new HudStore(), element(), { renderer: silentRenderer(), frame, mirror: new StreetMirror(), trail: new GpuTrail("stub"), adapterName: "stub", timed: false, onLost() {}, prefilter: (equirect) => equirect, dispose: () => frame.end() });
    },
    begun: () => once(gate, "begun"),
    hold: () => void (holding = true),
    release: () => {
      holding = false;
      gate.emit("end");
    },
  };
}

/** What of a crash three would list to draw of `engine`'s scene now, as its compile and its render ask: shown, on the camera's layer, with vertices and an instance out. */
function crashDraws(engine: CrashEngine): string {
  const scene = engine["scene"];
  const camera = engine["camera"];
  scene.onBeforeRender(engine["renderer"] as THREE.WebGLRenderer, scene, camera, null as never, null as never, null as never);
  const drawn = new Set<THREE.Object3D>();
  const visit = (o: THREE.Object3D): void => {
    if (!o.visible) return;
    if (o instanceof THREE.Mesh && o.layers.test(camera.layers) && (o.geometry.getAttribute("position")?.count ?? 0) > 0 && !(o instanceof THREE.InstancedMesh && o.count === 0)) drawn.add(o);
    for (const child of o.children) visit(child);
  };
  visit(scene);
  const car = engine["cars"][0]!;
  const shown = [
    engine["coverBatch"].meshes.every((mesh) => drawn.has(mesh)) && "far cars' shared panels",
    drawn.has(engine["partBatch"].kinds[PART_KIND.crashBar]!) && "the steel behind a lost bumper",
    car["parts"].some((part) => part.region !== null && drawn.has(part.object)) && "a peeled panel",
    drawn.has(car["hood"]) && "a far car's hood",
  ];
  return shown.filter(Boolean).join(", ");
}

const ALL_DRAWS = "far cars' shared panels, the steel behind a lost bumper, a peeled panel, a far car's hood";

/** A bumper's make: its trim's shader and whether lamps are set in it; "worn" where it draws its own trim, as after its first scrape. */
function bumperMakes(engine: CrashEngine, worn: boolean): string {
  const makes = new Set<string>();
  for (const car of engine["cars"]) {
    for (const { geometry, material } of car.lookMeshes().bumpers) {
      const trim = material as THREE.Material;
      if (!worn || trim.userData.sharedTrim !== undefined) makes.add(`${geometry.hasAttribute(FITTING_ATTRIBUTE)} ${trim.customProgramCacheKey()}`);
    }
  }
  return [...makes].sort().join("\n");
}

/** Takes the first car's hood off the camera, as `CarDetail` does with a far car's. */
const asFarCar = (engine: CrashEngine): void => engine["cars"][0]!["hood"].layers.disable(0);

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
  let atBoot = "";

  beforeAll(async () => {
    held.hold();
    const begun = held.begun();
    held.seen.listing = () => void (atBoot = crashDraws(engine));
    engine = held.boot();
    await begun;
    held.seen.listing = undefined;
  });

  // mutation: sed -i 's/^    const undo = cars.map((car) => car.stagePanel());$/    const undo: (() => void)[] = [];/' src/game/engine/engine-warm.ts
  it("when that compile takes its list of draws with every car whole, then what the first crash brings out is on it, and off the scene again at once: nothing torn off builds a shader mid-race", () => {
    expect(atBoot, "listed").toBe(ALL_DRAWS);
    asFarCar(engine);
    expect(crashDraws(engine), "in the scene once the list is taken").toBe("");
    engine["cars"][0]!["hood"].layers.enable(0);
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

describe("given the open world drawn with WebGPU while a compile holds its list of draws", () => {
  // mutation: sed -i 's/^            else void this.afterWarm(() => pieces.dispose());/            else pieces.dispose();/' src/game/engine/engine.ts
  it("when the scene is reset, then the old city's litter is out of the scene at once and freed only once that compile has ended", async () => {
    globalThis.location.hash = "#scene=openworld&seed=1";
    const held = heldEngine();
    const engine = held.boot();
    try {
      await engine.ready;
      await engine.warmsIdle();
      const litter = engine["scene"].getObjectByName("city-litter") as THREE.BatchedMesh;
      let freed = 0;
      litter.geometry.addEventListener("dispose", () => void freed++);
      held.hold();
      const begun = held.begun();
      engine["queueWarm"]();
      await begun;
      engine.reset();
      await setImmediate();
      expect(engine["scene"].getObjectByName("city-litter") === litter, "the old litter in the scene").toBe(false);
      expect(freed, "during the compile").toBe(0);
      held.release();
      await engine.warmsIdle();
      await setImmediate();
      expect(freed, "after it").toBe(1);
    } finally {
      held.release();
      engine.dispose();
      setGround(null);
      globalThis.location.hash = "";
    }
  });
});

describe("given a page drawing with WebGPU, booted, whose replaced cars wait for the compiles in flight", () => {
  const held = heldEngine();
  let engine: CrashEngine;
  /** In the boot's drawn frames: the first car's parts that cast no shadow of their own, and the casters that are hidden (the dummies until one is thrown). */
  let uncast = -1;

  beforeAll(async () => {
    held.seen.drawing = () => {
      const car = engine["cars"][0]!;
      uncast = [car.body, ...car.flushCasters].filter((mesh) => !mesh.castShadow).length;
      engine["scene"].traverse((o) => void (uncast += o.castShadow && !o.visible ? 1 : 0));
    };
    engine = held.boot();
    await engine.ready;
    await engine.warmsIdle();
  });

  // mutation: sed -i 's/^    scrapeOneOfEach(cars);$//' src/game/engine/engine-warm.ts
  it("when the page is ready with no car hit yet, then one bumper of each make wears its own trim, as its first scrape gives it: that scrape builds no shader", () => {
    expect(bumperMakes(engine, false), "control: the bumpers' makes").not.toBe("");
    expect(bumperMakes(engine, true)).toBe(bumperMakes(engine, false));
  });

  // mutation: sed -i 's/const undo = this.castAsWrecks();/const undo: (() => void)[] = [];/' src/game/engine/engine-warm.ts
  it("when the boot drew its frames, then each part of a car cast its own shadow in them, as once it is hit, and every hidden caster was out; a whole car's parts cast none now", () => {
    const car = engine["cars"][0]!;
    expect(uncast, "parts and hidden casters without a shadow in the boot's frames").toBe(0);
    expect([car.body, ...car.flushCasters].filter((mesh) => mesh.castShadow).length, "parts of a whole car with a shadow of their own, after").toBe(0);
  });

  // mutation: sed -i 's/^    for (const car of cars) {$/    for (const car of this.warming ? cars : []) {/' src/game/engine/engine-warm.ts
  it("when a race's cars replace the boot's, one of them far off, then its compile lists what a crash brings out of the new car too", async () => {
    let listed = "";
    held.seen.listing = () => {
      listed = crashDraws(engine);
    };
    engine["rebuildCar"](0);
    asFarCar(engine);
    await engine.warmsIdle();
    held.seen.listing = undefined;
    expect(listed, "listed").toBe(ALL_DRAWS);
    expect(crashDraws(engine), "in the scene after").toBe("");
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
