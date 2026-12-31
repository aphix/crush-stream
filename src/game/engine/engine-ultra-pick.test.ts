import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { setImmediate as yieldToLoop } from "node:timers/promises";
import * as THREE from "three";
import "../kernel/rapier-node.test-util.ts";
import { FRAME_HZ } from "../kernel/constants.ts";
import { HudStore } from "../hud/hud-store.ts";
import { tagSurface } from "../present/ultra/surface-tag.ts";
import { setGround } from "../world/ground.ts";
import { CrashEngine } from "./engine.ts";
import { element, glRendererOfEngine, stubBrowser } from "./engine-headless.test-util.ts";
import { PageWorker } from "./page-worker.test-util.ts";
import { cloneOfFinished, scraped } from "../present/paint-scratch.test-util.ts";
import { servePublic } from "./page-files.test-util.ts";

/** The extension that links programs off the main thread, and its query (three's `WebGLProgram.isReady`). */
const PARALLEL_LINK = "KHR_parallel_shader_compile";
const COMPLETION_STATUS_KHR = 0x91b1;
/** Frames drawn while the pick's programs are held linking: more than one, so a switch a frame late is caught too. */
const HELD_FRAMES = 3;
/** Ms the warm waits between polls of a program still linking (`LINK_POLL_MS` in engine-warm.ts), which the held rows pass by hand on a mocked clock. */
const LINK_POLL_MS = 10;
/** Polls the held warm sits through between two batches of frames: an early resolve would switch in before the second. */
const HELD_POLLS = 4;
/** A pick that never settles ends its row here and not the run: no deadline waits for it, only this guard. */
const HANG_GUARD_MS = 30_000;
/** New programs one step of Ultra's warm-up links (`ULTRA_STEP_PROGRAMS` in engine-warm.ts), and the frames drawn after its draws (`ULTRA_STEP_FRAMES`). */
const STEP_PROGRAMS = 3;
const STEP_FRAMES = 2;
/** Course surfaces Ultra never wore, added before the stepped pick: more new programs than two steps link. */
const FRESH_SURFACES = 8;
/** What a finish program's key carries (`applyFinish`). */
const FINISH_KEY_MARK = "|finish-";

/**
 * The headless context with parallel linking: a program made while `hold(true)` is on reads as still linking (`COMPLETION_STATUS_KHR`
 * false) until `hold(false)`, the way a GPU process answers while it links.
 */
function linkingCanvas(): { canvas: HTMLCanvasElement & HTMLElement; hold(on: boolean): void } {
  const stub = element().getContext("webgl2")!;
  const made = new Set<unknown>();
  let linked: ReadonlySet<unknown> | null = null;
  const gl = new Proxy(stub, {
    get: (target, key) => {
      if (key === "getExtension") return (name: string) => (name === PARALLEL_LINK ? {} : target.getExtension(name));
      if (key === "createProgram")
        return () => {
          const program = target.createProgram();
          made.add(program);
          return program;
        };
      if (key === "getProgramParameter")
        return (program: WebGLProgram, name: number) => (name === COMPLETION_STATUS_KHR ? linked === null || linked.has(program) : target.getProgramParameter(program, name));
      if (key === "isContextLost") return () => false;
      return Reflect.get(target, key);
    },
  });
  const canvas = element();
  const ctx2d = canvas.getContext("2d");
  Object.assign(canvas, { getContext: (kind: string) => (kind === "2d" ? ctx2d : gl) });
  return { canvas, hold: (on) => void (linked = on ? new Set(made) : null) };
}

/** three's `WebGLProgram.isReady`, which its types leave out. */
const isLinked = (program: unknown): boolean =>
  typeof program === "object" && program !== null && "isReady" in program && typeof program.isReady === "function" && program.isReady() === true;
/** Whether the program a material's renderer state (`renderer.properties`) last picked has linked. */
const drawsLinked = (built: unknown): boolean => typeof built === "object" && built !== null && "currentProgram" in built && isLinked(built.currentProgram);

/** A course surface Ultra dresses (an asphalt tile 4 m to a UV unit), with a program key of its own. */
function surface(key: string): THREE.Mesh<THREE.PlaneGeometry, THREE.MeshStandardMaterial> {
  const material = new THREE.MeshStandardMaterial({ map: tagSurface(new THREE.CanvasTexture(element()), "asphalt", 4) });
  material.customProgramCacheKey = () => key;
  return new THREE.Mesh(new THREE.PlaneGeometry(1, 1), material);
}

stubBrowser();
servePublic();
Object.assign(globalThis, { Worker: PageWorker });

describe("given a page with Ultra loaded (a second pick, or the bench's Ultra arm, finds it so) on a GPU that links programs in parallel", () => {
  let engine: CrashEngine;
  let hold: (on: boolean) => void;
  let framing = false;
  /** What the frames drawn while `framing` drew: the materials whose program had not linked yet, the programs they made and drew. */
  const drawn = { unlinked: new Set<string>(), made: 0, programs: new Set<unknown>() };
  /** Frames drawn, and the frame count when the warm-up last drew the scene (its zero-scissor draws, outside a frame). */
  const tally = { frames: 0, warmDrawAt: -1 };
  const programCount = (): number => (glRendererOfEngine(engine).info.programs ?? []).length;
  /** The pick, started with its programs held linking; one loop turn drains the microtasks it runs on its own, so it is parked on its first link poll after it. */
  const pickHeld = async (): Promise<{ picking: Promise<void> }> => {
    hold(true);
    const picking = engine.setFxTier("ultra");
    await yieldToLoop();
    return { picking };
  };
  /** `polls` link polls of the held warm, each its interval of the mocked clock and the microtasks it starts. */
  const passLinkPolls = async (polls: number): Promise<void> => {
    for (let poll = 0; poll < polls; poll++) {
      vi.advanceTimersByTime(LINK_POLL_MS);
      await yieldToLoop();
    }
  };
  /** Draw `frames` engine frames; the materials they drew unlinked (names, joined) and the programs they made (`drawn.programs`: drew). */
  const drawFrames = (frames: number): { unlinked: string; made: number } => {
    drawn.unlinked.clear();
    drawn.made = 0;
    drawn.programs.clear();
    framing = true;
    engine.advance(frames / FRAME_HZ, { frameDt: 1 / FRAME_HZ, render: true });
    tally.frames += frames;
    framing = false;
    return { unlinked: [...drawn.unlinked].sort().join(), made: drawn.made };
  };
  /** `picking` ends, a frame drawn per loop turn the way a running loop would (`beforeFrame` run before each); the programs made between two frames are pushed to `between`. */
  const framesUntilSettled = async (picking: Promise<void>, between: number[], beforeFrame = (): void => {}): Promise<void> => {
    let settled = false;
    void picking.then(() => void (settled = true));
    let last = programCount();
    while (!settled) {
      await yieldToLoop();
      between.push(programCount() - last);
      if (settled) return;
      beforeFrame();
      drawFrames(1);
      last = programCount();
    }
  };

  beforeAll(async () => {
    const linking = linkingCanvas();
    hold = linking.hold;
    engine = new CrashEngine(linking.canvas, new HudStore(), element());
    const compile = glRendererOfEngine(engine).compile.bind(glRendererOfEngine(engine));
    // A frame's draw links what it draws: the main scene's programs as three picks them for this frame's state.
    const render = (scene: THREE.Scene, camera: THREE.Camera): void => {
      if (scene !== engine["scene"]) return;
      if (!framing) {
        tally.warmDrawAt = tally.frames;
        return;
      }
      const before = programCount();
      for (const m of compile(scene, camera)) {
        const built = glRendererOfEngine(engine).properties.get(m);
        if (!drawsLinked(built)) drawn.unlinked.add(m.name || m.type);
        if (typeof built === "object" && built !== null && "currentProgram" in built) drawn.programs.add(built.currentProgram);
      }
      drawn.made += programCount() - before;
    };
    Object.assign(engine["renderer"], { render });
    await engine.ready;
    await engine["ragdolls"].preload();
    engine["scene"].add(surface("ultra-pick-course"));
    engine.setFxTier("high");
    expect(await engine.loadUltra(), "Ultra loaded").toBe(true);
    await engine.warmsIdle();
  });
  afterAll(() => {
    engine.dispose();
    setGround(null);
  });

  afterEach(() => vi.useRealTimers());

  it("when Ultra is picked while its programs link, then the frames meanwhile draw High's look, and the first Ultra frame after links nothing and draws only linked programs", { timeout: HANG_GUARD_MS }, async () => {
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    const { picking } = await pickHeld();
    const heldFirst = drawFrames(HELD_FRAMES);
    await passLinkPolls(HELD_POLLS);
    const heldLater = drawFrames(HELD_FRAMES);
    const heldTier = engine["cine"].tier;
    hold(false);
    vi.advanceTimersByTime(LINK_POLL_MS);
    await picking;
    await engine.warmsIdle();
    const first = drawFrames(1);
    expect(`${heldFirst.unlinked}|${heldLater.unlinked}`, "materials drawn while their program was linking").toBe("|");
    expect(heldTier, "tier while the programs linked").toBe("high");
    expect(engine["cine"].tier, "tier after the programs linked").toBe("ultra");
    expect(first.unlinked, "materials the first Ultra frame drew unlinked").toBe("");
    expect(first.made, "programs the first Ultra frame linked").toBe(0);
  });

  it("when the renderer is changed or the page reloaded while a picked Ultra is still being built, then the address the new engine reads names Ultra, and another pick takes its place there", { timeout: HANG_GUARD_MS }, async () => {
    await engine.setFxTier("high");
    await engine.warmsIdle();
    engine.setFxAuto();
    engine["scene"].add(surface("ultra-pick-address"));
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    const { picking } = await pickHeld();
    const { fx } = engine["shareState"]();
    const drawnTier = engine["cine"].tier;
    await engine.setFxTier("low");
    hold(false);
    vi.advanceTimersByTime(LINK_POLL_MS);
    vi.useRealTimers();
    await picking;
    await engine.warmsIdle();
    expect(drawnTier, "control: Ultra is not in yet").toBe("high");
    expect([fx, engine["shareState"]().fx], "while it is built, after the other pick").toEqual(["ultra", "low"]);
  });

  it("when another tier is picked while Ultra's programs link, then Ultra never switches in and the scene is left as that tier wears it", { timeout: HANG_GUARD_MS }, async () => {
    await engine.setFxTier("high");
    await engine.warmsIdle();
    const env = engine["scene"].environment;
    const late = surface("ultra-pick-late");
    const ownMap = late.material.map;
    engine["scene"].add(late);
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    const { picking } = await pickHeld();
    await engine.setFxTier("low");
    hold(false);
    vi.advanceTimersByTime(LINK_POLL_MS);
    vi.useRealTimers();
    await picking;
    await engine.warmsIdle();
    expect(engine["cine"].tier).toBe("low");
    expect(engine["scene"].environment, "the scene's environment is the tier's own").toBe(env);
    expect(late.material.map, "the late surface wears its own map").toBe(ownMap);
  });

  it("when Ultra is picked from Low (no car finish) on a running loop, then no two frames have more than a step's programs linked between them, frames are drawn between the warm-up's last draws and the switch, and the pick makes only programs the Ultra frames draw", { timeout: HANG_GUARD_MS }, async () => {
    await engine.setFxTier("low");
    await engine.warmsIdle();
    for (let i = 0; i < FRESH_SURFACES; i++) engine["scene"].add(surface(`ultra-pick-step-${i}`));
    drawFrames(1);
    const before = new Set(glRendererOfEngine(engine).info.programs ?? []);
    const madeBetweenFrames: number[] = [];
    engine["loopDraws"] = true;
    try {
      await framesUntilSettled(engine.setFxTier("ultra"), madeBetweenFrames);
    } finally {
      engine["loopDraws"] = false;
    }
    const framesBeforeSwitch = tally.frames - tally.warmDrawAt;
    const first = drawFrames(1);
    const made = (glRendererOfEngine(engine).info.programs ?? []).filter((p) => !before.has(p));
    expect(made.length, `programs the pick made: ${made.length}, more than two steps link`).toBeGreaterThan(2 * STEP_PROGRAMS);
    expect(Math.max(...madeBetweenFrames), `programs made between two frames: ${madeBetweenFrames.join()}`).toBeLessThanOrEqual(STEP_PROGRAMS);
    expect(framesBeforeSwitch, `frames between the warm-up's last draws and the switch: ${framesBeforeSwitch}`).toBeGreaterThanOrEqual(STEP_FRAMES);
    expect(made.filter((p) => !drawn.programs.has(p)).length, "programs the pick made that the first Ultra frame does not draw").toBe(0);
    expect(first.made, "programs the first Ultra frame linked").toBe(0);
  });

  it("when a surface's program key changes in the frames after the pick's step linked it (a car's first scratch), then the pick links its new program too and the first Ultra frame links nothing", { timeout: HANG_GUARD_MS }, async () => {
    await engine.setFxTier("low");
    await engine.warmsIdle();
    const scratched = surface("ultra-pick-scratch");
    let mark = "";
    scratched.material.customProgramCacheKey = () => `ultra-pick-scratch${mark}`;
    // First in the scene: the pick's first step links it, and the steps after start past it.
    engine["scene"].add(scratched);
    engine["scene"].children.unshift(engine["scene"].children.pop()!);
    drawFrames(1);
    engine["loopDraws"] = true;
    try {
      await framesUntilSettled(engine.setFxTier("ultra"), [], () => {
        if (mark !== "") return;
        mark = "|scratch";
        scratched.material.needsUpdate = true;
      });
    } finally {
      engine["loopDraws"] = false;
    }
    expect(mark, "the key changed while the pick ran").toBe("|scratch");
    expect(engine["cine"].tier, "tier after the pick").toBe("ultra");
    expect(drawFrames(1).made, "programs the first Ultra frame linked").toBe(0);
  });

  it("when every car was scratched at Low and Ultra is picked, then each bumper's own trim wears the finish at Ultra, its program linked by the pick, and the first Ultra frame links nothing", { timeout: HANG_GUARD_MS }, async () => {
    await engine.setFxTier("low");
    await engine.warmsIdle();
    for (const car of engine["live"]()) scraped(car, [[0.5, -0.5]]);
    drawFrames(1);
    engine["loopDraws"] = true;
    try {
      await framesUntilSettled(engine.setFxTier("ultra"), []);
    } finally {
      engine["loopDraws"] = false;
    }
    let finishable = 0;
    for (const car of engine["live"]()) {
      for (const mesh of car.lookMeshes().bumpers) {
        const material = mesh.material as THREE.Material;
        expect(material.userData.shared, "the control: the bumper wears its own trim").toBe(false);
        const wears = cloneOfFinished(material);
        if (wears) finishable++;
        expect(material.customProgramCacheKey().includes(FINISH_KEY_MARK), "the bumper's program key: finished only where its trim has a finish").toBe(wears);
      }
    }
    expect(finishable, "the control: some bumper wears a finishing trim").toBeGreaterThan(0);
    expect(drawFrames(1).made, "programs the first Ultra frame linked").toBe(0);
  });

  it("when a surface's program key changes before every frame the pick runs through (a race: cars scratched and dressed between its steps), then the pick still settles within two passes over the scene and switches to Ultra", { timeout: HANG_GUARD_MS }, async () => {
    await engine.setFxTier("low");
    await engine.warmsIdle();
    const churned = surface("ultra-pick-churn");
    let mark = 0;
    churned.material.customProgramCacheKey = () => `ultra-pick-churn${mark}`;
    engine["scene"].add(churned);
    engine["scene"].children.unshift(engine["scene"].children.pop()!);
    drawFrames(1);
    engine["loopDraws"] = true;
    let frames = 0;
    // Two passes over a scene of this size: well under this many frames. A pick that re-passes until a pass links nothing never ends.
    const FRAMES_CAP = 60;
    const picked = engine.setFxTier("ultra");
    try {
      await framesUntilSettled(picked, [], () => {
        // Past the cap the pick is called off (`ultraWanted`), so a never-settling pick ends the row, not the run.
        if (++frames > FRAMES_CAP) engine["ultraWanted"] = false;
        mark++;
        churned.material.needsUpdate = true;
      });
    } finally {
      engine["loopDraws"] = false;
    }
    expect(frames, `frames the pick ran through (${FRAMES_CAP} is the cap: the pick never settled)`).toBeLessThanOrEqual(FRAMES_CAP);
    expect(engine["cine"].tier, "tier after the pick").toBe("ultra");
  });

  it("when the page's loop ran and the bench then takes it over (it draws its frames itself, only once a setting is in force), then an Ultra pick settles with no frame drawn: it never waits for frames nobody draws", { timeout: HANG_GUARD_MS }, async () => {
    await engine.setFxTier("low");
    await engine.warmsIdle();
    engine["loopDraws"] = true;
    engine.stop();
    let settled = false;
    void engine.setFxTier("ultra").then(() => void (settled = true));
    // Loop turns, no frames: the pick's links resolve on the loop; a pick waiting for frames never does.
    for (let turn = 0; turn < 2000 && !settled; turn++) await yieldToLoop();
    expect(settled, "the pick settled with no frame drawn").toBe(true);
    expect(engine["cine"].tier, "tier after the pick").toBe("ultra");
  });
});
