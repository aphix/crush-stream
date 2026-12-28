import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import * as THREE from "three";
import "../kernel/rapier-node.test-util.ts";
import { HudStore } from "../hud/hud-store.ts";
import { FRAME_HZ } from "../kernel/constants.ts";
import { RagdollSystem } from "../present/engine-ragdoll.ts";
import { setGround } from "../world/ground.ts";
import { CrashEngine } from "./engine.ts";
import { cityMissing, element, glRendererOfEngine, runSeconds, stubBrowser } from "./engine-headless.test-util.ts";

const FRAME = 1 / FRAME_HZ;
/** Frames drawn while the eye turns once round. */
const TURN_FRAMES = 120;

const programsOf = (engine: CrashEngine): number => (glRendererOfEngine(engine).info.programs ?? []).length;

/** The real engine on the stand-in context with three's own `compile`, booted on the open world: the boot warm-up and every drawn frame link what they reach, and `info.programs` counts them. `asked` hears of each time the game's scene is to be linked. */
async function bootLinking(asked: (scene: THREE.Object3D) => void = () => {}): Promise<CrashEngine> {
  globalThis.location.hash = "#scene=openworld&seed=1";
  const engine = new CrashEngine(element(), new HudStore(), element());
  const compile = engine["renderer"].compile.bind(engine["renderer"]);
  const drawn = (scene: THREE.Object3D, camera: THREE.Camera): void => void (scene === engine["scene"] && compile(scene, camera));
  const compileAsync = async (scene: THREE.Object3D, camera: THREE.Camera, target?: THREE.Scene | null): Promise<THREE.Object3D> => {
    if (scene === engine["scene"]) asked(scene);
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
});
