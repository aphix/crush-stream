import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import * as THREE from "three";
import "../kernel/rapier-node.test-util.ts";
import type { CivilianCrowd } from "../ai/civilians/civilian-crowd.ts";
import { CROWD_TIER_SCALE, POPULATION_TIER } from "../ai/civilians/civilian-crowd-constants.ts";
import { HudStore } from "../hud/hud-store.ts";
import { FRAME_HZ } from "../kernel/constants.ts";
import { DRIVER_CARS } from "../match/types.ts";
import { RagdollSystem } from "../present/engine-ragdoll.ts";
import { finishOn } from "../vehicle/car-finish.ts";
import { setGround } from "../world/ground.ts";
import { CrashEngine } from "./engine.ts";
import { cityMissing, element, glRendererOfEngine, runSeconds, stubBrowser } from "./engine-headless.test-util.ts";

const FRAME = 1 / FRAME_HZ;
/** Frames drawn while the eye turns once round. */
const TURN_FRAMES = 120;

const programsOf = (engine: CrashEngine): number => (glRendererOfEngine(engine).info.programs ?? []).length;

/** The real engine on the stand-in context with three's own `compile`, booted on the open world: the boot warm-up and every drawn frame link what they reach, and `info.programs` counts them. `asked` hears of each time the game's scene is to be linked. */
async function bootLinking(asked: (scene: THREE.Object3D, engine: CrashEngine) => void = () => {}): Promise<CrashEngine> {
  globalThis.location.hash = "#scene=openworld&seed=1";
  const engine = new CrashEngine(element(), new HudStore(), element());
  const compile = engine["renderer"].compile.bind(engine["renderer"]);
  const drawn = (scene: THREE.Object3D, camera: THREE.Camera): void => void (scene === engine["scene"] && compile(scene, camera));
  const compileAsync = async (scene: THREE.Object3D, camera: THREE.Camera, target?: THREE.Scene | null): Promise<THREE.Object3D> => {
    if (scene === engine["scene"]) asked(scene, engine);
    compile(scene, camera, target);
    return scene;
  };
  Object.assign(engine["renderer"], { render: drawn, compileAsync });
  await engine.ready;
  engine.fadeScenes = false;
  let tick = 0;
  Object.assign(engine.pace, { now: () => (tick += 0.001) });
  return engine;
}

describe("given a page that opens on the open world with WebGL, where Rapier never arrives", () => {
  it("when it is ready, then the city its first frame makes stands already, with no time gone; what stood before it was sent to link first; and the first drawn frame links nothing", async () => {
    stubBrowser();
    const physics = vi.spyOn(RagdollSystem.prototype, "preload").mockReturnValue(new Promise(() => {}));
    const cityStood: boolean[] = [];
    const engine = await bootLinking((scene) => void cityStood.push(cityMissing(scene).length === 0));
    try {
      expect(cityMissing(engine["scene"]).join(), "missing from the city").toBe("");
      expect(engine["elapsedWall"], "seconds gone").toBe(0);
      expect([cityStood.at(0), cityStood.at(-1)], "the city stood as the first and as the last link was asked for").toEqual([false, true]);
      const before = programsOf(engine);
      expect(before, "the control: the boot linked").toBeGreaterThan(0);
      engine.advance(FRAME, { frameDt: FRAME, render: true });
      expect(programsOf(engine) - before, "programs linked by the first frame").toBe(0);
    } finally {
      physics.mockRestore();
      engine.dispose();
      setGround(null);
    }
  });
});

describe("given a page that builds the city under its loading screen", () => {
  beforeEach(stubBrowser);
  afterEach(() => setGround(null));

  // mutation: sed -i 's/^    if (fxParam === "ultra") this.ultraWanted = true;$//' src/game/engine/engine.ts
  it("when its address asks for Ultra by `?fx=`, then the city has Ultra's people from the first frame on", async () => {
    globalThis.location.search = "?fx=ultra";
    // Ultra's textures, fetched after the warm-up, are not here.
    const picks = vi.spyOn(CrashEngine.prototype, "setFxTier").mockResolvedValue();
    // The stand-in GL makes it a phone, whose city knows no tiers; the first link is asked for before the city is made.
    const engine = await bootLinking((_, booting) => void Object.defineProperty(booting, "deviceClass", { value: "desktop", configurable: true }));
    try {
      expect(Math.floor(engine["openWorld"].seed / CROWD_TIER_SCALE), "the city's population tier").toBe(POPULATION_TIER.ultra);
      expect(picks, "control: Ultra itself is picked after it").toHaveBeenCalledWith("ultra");
    } finally {
      picks.mockRestore();
      globalThis.location.search = "";
      engine.dispose();
    }
  });

  // mutation: sed -i 's/^    if (this.showOpenWorld \&\& !this.warming) this.openWorld.restart();/    if (this.showOpenWorld) this.openWorld.restart();/' src/game/engine/engine.ts
  it("when the player's saved car comes once the city stands and the warm-up still runs, then that city is kept and he is in that car", async () => {
    let city: CivilianCrowd | null = null;
    let saved = DRIVER_CARS[0]!;
    const engine = await bootLinking((scene, booting) => {
      if (city !== null || cityMissing(scene).length > 0) return;
      city = booting["openWorld"].city;
      const boots = booting["live"]()[0]!.style.id;
      saved = DRIVER_CARS.find(({ style }) => style !== boots)!;
      booting.setDriver("Mike", saved.id);
    });
    try {
      expect(city, "control: the city stood in the warm-up").not.toBeNull();
      expect(engine["openWorld"].city === city, "the same city").toBe(true);
      expect(engine["live"]()[0]!.style.id, "his car's body").toBe(saved.style);
    } finally {
      engine.dispose();
    }
  });
});

describe("given the open world warmed on a renderer that links what it draws", () => {
  let engine: CrashEngine;
  const programs = (): number => programsOf(engine);

  beforeAll(async () => {
    stubBrowser();
    engine = await bootLinking();
    // The city is built on the director's first frames; its art queues the warm that links it.
    runSeconds(engine, 1);
    await engine.warmsIdle();
  });
  afterAll(() => {
    engine.dispose();
    setGround(null);
  });

  it("when the eye turns a full circle over the city, then no program links during play", async () => {
    expect(engine["sceneId"], "the control: the open world").toBe("openworld");
    const before = programs();
    const view = engine["view"];
    view.enterFree();
    for (let frame = 0; frame < TURN_FRAMES; frame++) {
      view.free.yaw = (2 * Math.PI * frame) / TURN_FRAMES;
      engine.advance(FRAME, { frameDt: FRAME, render: true });
    }
    view.leaveFree();
    await engine.warmsIdle();
    expect(before, "the control: the warm-up linked the city").toBeGreaterThan(0);
    expect(programs() - before, "programs linked while the eye turned").toBe(0);
    const fresh = new THREE.Mesh(new THREE.BoxGeometry(), new THREE.ShaderMaterial({ vertexShader: "void main() { gl_Position = vec4(position, 1.0); }", fragmentShader: "void main() { gl_FragColor = vec4(0.123, 0.456, 0.789, 1.0); }" }));
    engine["scene"].add(fresh);
    const linked = programs();
    engine.advance(FRAME, { frameDt: FRAME, render: true });
    engine["scene"].remove(fresh);
    expect(programs() - linked, "the control: a new material drawn in play links its program").toBeGreaterThanOrEqual(1);
  });

  // mutation: sed -i 's/^    this.mesh.visible = strength > 0;/    this.mesh.visible = strength > 0;\n    this.mesh.material.fog = true;\n    this.mesh.material.needsUpdate = true;/' src/game/present/bolt.ts
  it("when a thunderstorm breaks over it by night and lightning strikes near, then rain, the lamps' glow and the bolt are drawn and no program links during play", async () => {
    const draw = (frames: number): void => {
      for (let frame = 0; frame < frames; frame++) engine.advance(FRAME, { frameDt: FRAME, render: true });
    };
    engine["openWorld"].setHour(0);
    draw(5);
    await engine.warmsIdle();
    const before = programs();
    engine.setWeather("storm");
    draw(2 * FRAME_HZ);
    engine["weatherArt"].strike({ at: 0, x: 300, z: 0, hasBolt: true });
    draw(1);
    const art = engine["weatherArt"]["art"]!;
    engine.setWeather("clear");
    expect([art.rain.mesh.visible, art.lamps.points.visible, art.bolt.mesh.visible], "control: rain, lamps and bolt were in the picture").toEqual([true, true, true]);
    expect(programs() - before, "programs linked as it broke").toBe(0);
  });

  /** Five of the city's cars are the bus, the trucks, the sweeper and the ambulance: each with its body's panels. */
  const cityCars = () => {
    const cars = engine["live"]();
    engine["openWorld"]["serviceArt"]!.update(cars, Int32Array.of(1, 2, 3, 4), 0, 0, 0, 0, 5, false);
    return ["service-bus", "service-truck", "service-sweeper", "service-tow", "service-ambulance"].map((name, at) => {
      const panels = engine["scene"].getObjectByName(name) as THREE.Mesh<THREE.BufferGeometry, THREE.Material>;
      expect(panels.parent === cars[at + 1]!.group, `control: ${name} is on its car`).toBe(true);
      return { name, panels, cab: cars[at + 1]!.lookMeshes().bodyPaint };
    });
  };

  // mutation: sed -i 's/^    this.waiting.add(shell);/    shell.removeFromParent();/' src/game/present/service-shells.ts
  it("when five of its cars become the bus, the trucks, the sweeper and the ambulance, then no program links as their bodies come", () => {
    const before = programs();
    cityCars();
    engine["renderer"].render(engine["scene"], engine["camera"]);
    expect(programs() - before, "programs linked").toBe(0);
  });

  // mutation: sed -i 's/^        applyCarFinish(shells.waiting, finishForTier(this.cine.tier));/        void 0;/' src/game/engine/engine.ts
  it("when it is made anew on the high tier, then those bodies' panels wear the paint finish their cabs do", async () => {
    await engine.setFxTier("high");
    engine["openWorld"].restart();
    runSeconds(engine, 1);
    await engine.warmsIdle();
    for (const { name, panels, cab } of cityCars()) {
      expect(finishOn(cab), "control: the cab's finish").toBe(true);
      expect(finishOn(panels.material), `${name}'s`).toBe(true);
    }
  });
});
