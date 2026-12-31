import * as THREE from "three";
import type { DeformableCar } from "../vehicle/car.ts";
import { privacyPane } from "../vehicle/car-glass.ts";
import { getCrackMap, makeGlassMaterial } from "../vehicle/car-materials.ts";
import { applyCarFinish, finishedMaterials, finishForTier, finishKeysOf, finishMeshes, flipFinish } from "../vehicle/car-finish.ts";
import { scrapeOneOfEach } from "../present/paint-scratch.ts";
import { crashWarmWanted, warmCrashPath } from "./crash-warm.ts";
import { loadSkinKernel, skinKernel } from "../deform/skin-kernel.ts";
import { EngineCore } from "./engine-core.ts";
import type { Ultra } from "../present/ultra/ultra.ts";
import type { OtherLook } from "../present/look-chains.ts";
import type { WebGpuBoot } from "../present/gpu-frame.ts";

/** Ms between polls of a parallel link, three's `compileAsync` interval. */
const LINK_POLL_MS = 10;
// Executor form: the tsconfig lib predates `Promise.withResolvers`.
const sleep = (ms: number): Promise<void> => new Promise((resolve) => setTimeout(resolve, ms));
/** three's `WebGLProgram.isReady` (KHR_parallel_shader_compile's completion status), missing from its types. */
const isLinked = (program: unknown): boolean =>
  typeof program !== "object" || program === null || !("isReady" in program) || typeof program.isReady !== "function" || program.isReady() === true;
/**
 * New programs one step of an Ultra pick's warm-up links and draws. Where the GPU process links and builds a program's first draw on its
 * main thread (ANGLE over desktop GL), the frame waiting on a step stalls about 70 ms a program; all of Ultra's at once stalled it seconds.
 */
const ULTRA_STEP_PROGRAMS = 3;
/** Frames the loop draws after a step's draws before the next step: that GPU work lands in them, not in the next step's or the switch's. */
const ULTRA_STEP_FRAMES = 2;
/**
 * Passes an Ultra warm-up makes over the scene: the first, and one more for a key changed in the frames between its steps (a car's
 * first scratch). Not until a pass links nothing: in a race, cars scratch and are dressed between every pass, so that never came, and
 * the bench sat in its warm-up with the race never started (the strip's lights dark, 0:00.000).
 */
const ULTRA_PASSES = 2;
/** The frames drawn behind black before the player sees the scene, enough for each to have asked for what it still lacks. */
const OPENING_FRAMES = 3;
/** The longest (s) those frames and the shaders they ask for may keep the page black with nothing of the load moving. */
const OPENING_WAIT_S = 15;
/** The picture stands once no frame for this long (ms) took longer than `EVEN_FRAME_MS`. */
const EVEN_FOR_MS = 400;
const EVEN_FRAME_MS = 50;
/** The longest (s) uneven frames keep the page from a player: a machine that never runs evenly plays as it can. */
const EVEN_WAIT_S = 4;
/** How much of the boot's warm-up is over, by the clock, once what the first frame adds stands in the scene, once its shaders are compiled, and once WebGPU has drawn each post chain; the rest is the other tiers' looks. */
const WARMED = { laidOut: 0.2, compiled: 0.77, primed: 0.93 } as const;
/** The fewest vertices any primitive draws (a triangle's): what an idle particle system's geometry draws in the warm-up. */
const EMPTY_DRAW_VERTICES = 3;

/** The warm-up's share with `share` of its shaders compiled. */
const compiledShare = (share: number): number => WARMED.laidOut + (WARMED.compiled - WARMED.laidOut) * share;

/**
 * Gives what three would not draw at all (an instanced pool with none out, a geometry whose draw range is 0: the dummies' and the
 * purses' pools, the sparks, smoke and glass dots between crashes) one instance or a triangle's vertices, and pushes how to put it back
 * onto `undo`. A pool's first real draw stalled its frame 200-400 ms (the showcase's first throw, in Chromium on the host GPU).
 */
function fillEmpty(o: THREE.Object3D, undo: (() => void)[]): void {
  const pool = o as THREE.InstancedMesh;
  if (pool.isInstancedMesh && pool.count === 0 && pool.instanceMatrix.count > 0) {
    pool.count = 1;
    undo.push(() => (pool.count = 0));
  }
  const g = (o as THREE.Mesh).geometry as THREE.BufferGeometry | undefined;
  if (g instanceof THREE.InstancedBufferGeometry && g.instanceCount === 0) {
    g.instanceCount = 1;
    undo.push(() => (g.instanceCount = 0));
  }
  if (g === undefined || g.drawRange.count !== 0) return;
  if ((g.index?.count ?? g.getAttribute("position")?.count ?? 0) < EMPTY_DRAW_VERTICES) return;
  g.setDrawRange(g.drawRange.start, EMPTY_DRAW_VERTICES);
  undo.push(() => g.setDrawRange(g.drawRange.start, 0));
}


/**
 * Shader warm-up: links every program before the loop runs, then warms new scene content as it appears.
 */
export abstract class EngineWarm extends EngineCore {
  /** A warm-up is queued, and whether it is of the whole scene (else of the car paint alone). */
  private warmQueued = false;
  private wholeQueued = false;
  /** Each car paint's program keys (`finishKeysOf`) when a warm-up last linked it. */
  private readonly warmedPaint = new WeakMap<THREE.Material, string>();
  /** Queued or running `warmScene` calls, the boot's too; the scene-switch fade holds black while any is (`SceneFade`). */
  protected warmsInFlight = 0;
  /** Until the boot warm-up resolves (`ready`), the loop reads input only; after it, new scene content warms through `queueWarm`. */
  protected warming = true;
  /** How much of the boot's warm-up, or of a scene's that loads in play, is over (`WARMED`). */
  private warmed = 0;
  /** Counts the openings behind black: only the last one lifts it. */
  private openings = 0;
  /** A scene picked in play loads: from the pick until the black over it lifts. */
  protected sceneLoading = false;
  /** The last pick of Ultra, under way or over. */
  protected ultraPicking: Promise<void> = Promise.resolve();
  /** Frames the engine has drawn (`frameDrawn`). */
  protected framesDrawn = 0;
  /** Callers of `warmsIdle` parked until the last in-flight warm ends. */
  private readonly idleWaiters: (() => void)[] = [];
  /** Callers of `framesPass` parked until the frame count they wait for is drawn. */
  private readonly frameWaiters: { until: number; resolve: () => void }[] = [];
  /** True once a loop draws the frames (the page's animation loop, then the bench's own); tests and headless-frame draw theirs by hand. */
  protected loopDraws = false;
  /** Whether the WASM skin is loaded (else every car skins in JS). The probes read it from `window.__crush`. */
  get skinKernelReady(): boolean {
    return skinKernel() !== null;
  }

  abstract readonly ready: Promise<void>;

  /** How much of the boot's warm-up, or of the scene's that loads, is done, 0 to 1, by the city it builds and the shaders that are ready of those it asked for. */
  get startShare(): number {
    if (!this.warming && !this.sceneLoading) return 1;
    if (this.webgpu !== null || this.warmed === 0) return this.warmed;
    const programs = this.glRenderer.info.programs ?? [];
    return compiledShare(programs.filter(isLinked).length / Math.max(1, programs.length));
  }

  /** WebGPU: the boot's compile of the scene, a pipeline after another, telling `warmed` how far it is. */
  private async compileCounted({ frame, trail }: WebGpuBoot): Promise<void> {
    let ready = 0;
    let longest = 0;
    if (this.warming || this.sceneLoading) {
      trail.onCompiled = (done, listed) => {
        longest = Math.max(longest, listed);
        // The street the paint mirrors compiles its own few between them.
        if (2 * listed > longest) this.warmed = compiledShare(ready + done / listed / frame.pipelines);
      };
    }
    await frame.compile(this.scene, this.camera, (start) => this.withCrash(start), (share) => (ready = share));
    trail.onCompiled = null;
  }

  /** Resolves once the picture the player gets stands: the warm-up is over, an Ultra picked with the page is worn, and the frames come evenly (`EVEN_WAIT_S` at the longest); where no loop draws, with the warm-up. */
  async settled(): Promise<void> {
    await this.ready;
    await this.ultraPicking;
    await this.framesSettle();
  }

  protected async framesSettle(): Promise<void> {
    await Promise.race([this.framesEven(), sleep(EVEN_WAIT_S * 1000)]);
  }

  /** The new scene stands in the world: what is left of its load is its shaders. */
  protected sceneBuilt(): void {
    this.warmed = WARMED.laidOut;
  }

  /** A scene is picked: one that still opened gives way to it. */
  protected sceneAsked(): void {
    this.openings++;
    this.sceneLoading = true;
    this.warmed = 0;
  }

  private async framesEven(): Promise<void> {
    let last = performance.now();
    let evenSince = last;
    while (this.loopDraws && !this.disposed && last - evenSince < EVEN_FOR_MS) {
      await this.framesPass(1);
      const now = performance.now();
      const took = now - last;
      last = now;
      if (took > EVEN_FRAME_MS) evenSince = now;
    }
  }

  /**
   * Link every program play can reach before the loop starts: a first-use link stalls its frame 50–800 ms.
   * Waits for the studio env (part of every lit program's key), then warms the scene (`warmScene`) with three
   * stand-ins added: cracked glass (a pane gains the crack map mid-crash, `car.ts`), linked on a hidden mesh
   * that keeps the program alive; the torn-part material (`PartBatch.looseWarm`, hidden meshes engine.ts adds
   * to the scene); and the debug views (their helpers, and the thrown dummies' rig and particle
   * views, join the scene only while shown).
   * Night, wet and the lamp pool's lights only change uniforms: the light count is fixed.
   */
  protected async warmPrograms(env: Promise<void>): Promise<void> {
    // Already in when a test process preloaded it (scripts/test-setup.mjs): no fetch, which Node cannot do for a file URL.
    const kernel = skinKernel()
      ? null
      : loadSkinKernel(fetch(new URL("../deform/skin-kernel.wasm", import.meta.url))).catch((err: unknown) =>
          console.warn("Crush Stream skin kernel unavailable, skinning in JS", err),
        );
    await env;
    if (this.disposed) return;
    let linking: Promise<unknown> | null = null;
    if (this.webgpu !== null) await this.layOut();
    else if (this.showOpenWorld) {
      // The GPU process links what stands already while the page builds the city; sent with the city's, those links kept the start waiting after it.
      linking = this.linkScene();
      this.glRenderer.getContext().flush();
      await this.layOut();
    }
    if (this.disposed) return;
    this.warmed = WARMED.laidOut;
    const glass = makeGlassMaterial();
    glass.map = getCrackMap();
    // WebGPU keys a shader by its geometry's attributes too: some panes have a tone, some none.
    for (const toned of [false, true]) {
      const pane = new THREE.PlaneGeometry(0, 0);
      if (toned) privacyPane(pane, false);
      const cracked = new THREE.Mesh(pane, glass);
      cracked.name = "warm-cracked-glass";
      cracked.visible = false;
      this.scene.add(cracked);
    }
    this.ragdolls.debug.set(true, true);
    for (const car of this.live()) {
      car.setRigVisible(true);
      car.deform.setParticlesVisible(true, car.group);
    }
    this.warmsInFlight++;
    const scene = this.warmScene().finally(() => this.warmEnded());
    // While the GPU process compiles: the crush path's first run, unoptimised, cost 26–48 ms frames mid-race.
    // After the kernel is in (a 3 kB file, fetched since the start of this method), so the warm crash also runs the
    // WASM skin: its first calls and each style's tables land here, not on the first real crash.
    await kernel;
    if (crashWarmWanted()) warmCrashPath();
    await Promise.all([scene, linking]);
    this.ragdolls.debug.set(this.showRig, this.showParticles);
    for (const car of this.live()) {
      car.setRigVisible(this.showRig);
      car.deform.setParticlesVisible(this.showParticles, car.group);
    }
  }

  /**
   * Compile the scene async for both outputs plus every post pass and tier composite (`PostFX.warm`) and the
   * mark map's stamp and fade, then draw it with every mesh shown and unculled into both real outputs (the
   * canvas and the HDR target) and the mark map, through a zero-area scissor so nothing lands. Compiling alone
   * left each program's first draw mid-race to check its link and fetch its uniform locations: synchronous GPU
   * round trips, 110–340 ms frames. The draws also link what compile() skips (shadow-depth variants of hidden
   * or far meshes) and upload every texture. Both car finish states are warmed whatever the tier (`eachFinish`).
   */
  private async warmScene(): Promise<void> {
    if (this.webgpu !== null) {
      // While Ultra is worn no frame asks for the daylight, so leaving it prefiltered the sky in the frame of the switch. In other tiers the frames ask, once the stage has the hour's sun.
      if (this.cine.ultra?.isWorn === true && !this.studioScene()) {
        this.webgpu.frame.clean();
        this.daylightNow();
      }
      this.scene.unparkAll();
      await this.compileCounted(this.webgpu);
      if (this.disposed) return;
      if (this.warming) {
        const undo = this.castAsWrecks();
        await this.webgpu.frame.prime();
        for (const restore of undo) restore();
        this.cine.marks.warm(this.renderer);
        this.renderer.setRenderTarget(null);
        this.warmed = WARMED.primed;
      }
      this.notePaint(finishMeshes(this.scene));
      const { ultra } = this.cine;
      await this.webgpu.frame.compileLooks(this.otherLook(ultra?.isWorn === true ? ultra : null), this.lookStep(() => !this.disposed));
      // The street it mirrors builds beside the scene: under black, or in the frames between its shaders.
      await this.webgpu.mirror.settled();
      return;
    }
    const before = new Set(this.glRenderer.info.programs ?? []);
    await this.linkScene();
    if (this.disposed) return;
    // After boot every known program has drawn; a whole scene's draw costs the GPU process 0.2–1 s, so only the meshes
    // whose material gained a program draw (the purse pool, a course's art), and content that brought none skips it.
    const gained = this.warming ? null : this.materialsWithNewPrograms(this.scene, before);
    if (gained?.size === 0) return;
    this.drawWarm(gained);
  }

  /** WebGL: asks for every program of the scene as it stands, for both outputs and both car finishes, the post passes' and the mark map's; resolves once they have linked. */
  private linkScene(): Promise<unknown> {
    this.scene.unparkAll();
    const { post, marks } = this.cine;
    const jobs: Promise<unknown>[] = [];
    this.eachFinish(
      this.scene,
      () => jobs.push(post.warm(this.scene, this.camera, [[marks.scene, marks.camera]])),
      () => jobs.push(post.warmHdr(this.scene, this.camera, this.scene)),
    );
    this.notePaint(finishMeshes(this.scene));
    return Promise.all(jobs);
  }

  /**
   * `warmScene` for a switch of the car finish: of the scene's programs only the paint's change, and each paint's were linked in both states by
   * the last warm-up that saw it, so only the meshes in paint made or changed since are looked up (a car's first scratch, a traffic car's
   * colour). The whole scene's, three times over, cost 15-20 ms on every step of the Auto tier.
   */
  private async warmFinish(): Promise<void> {
    const fresh = finishMeshes(this.scene).filter((mesh) => [mesh.material].flat().some((m: THREE.Material) => finishKeysOf(m) !== this.warmedPaint.get(m)));
    if (fresh.length === 0) return;
    // WebGPU keeps no list of linked programs to read; its compile makes only the pipelines that are missing.
    if (this.webgpu !== null) return this.warmScene();
    const before = new Set(this.glRenderer.info.programs ?? []);
    // Listed, not added: `add` would take them off their cars.
    const painted = new THREE.Object3D();
    painted.children = fresh;
    const { post } = this.cine;
    const jobs: Promise<unknown>[] = [];
    this.eachFinish(
      painted,
      () => jobs.push(post.warmOutputs(painted, this.camera, this.scene)),
      () => jobs.push(post.warmHdr(painted, this.camera, this.scene)),
    );
    this.notePaint(fresh);
    await Promise.all(jobs);
    if (this.disposed) return;
    const gained = this.materialsWithNewPrograms(painted, before);
    if (gained.size === 0) return;
    this.scene.unparkAll();
    this.drawWarm(gained);
  }

  /**
   * Puts into the scene what its first frame adds to it (the open world's people, signs, rooms and litter; on WebGPU also the street the paint mirrors and the dummies' world), so the boot's warm-up has it.
   * Built in the frames that first drew it, that was ten seconds of play at nine frames a second on WebGPU, and on WebGL a freeze of 0.1 to 0.7 s as the loading screen went.
   */
  protected abstract layOut(): Promise<void>;

  /**
   * The first frames are drawn behind the scene fade's black, its sim held, until they ask for nothing more: a first draw still sends what no compile does (a picture's mips, a pool's buffers).
   * A scene picked in play opens so too, on either renderer. The wait ends when nothing of the load has moved for `OPENING_WAIT_S`, by the clock, not by the fade's frames: one of half a second counts as a tenth there, and a hidden tab draws none.
   */
  protected async openBehindBlack(): Promise<void> {
    const opening = ++this.openings;
    const drawn = this.framesPass(OPENING_FRAMES).then(() => this.warmsIdle());
    await Promise.race([drawn, this.loadStalls()]);
    if (opening !== this.openings) return;
    this.sceneLoading = false;
    this.sceneFade.lift();
  }

  private async loadStalls(): Promise<void> {
    for (let before = -1; before !== this.startShare && !this.disposed; ) {
      before = this.startShare;
      await sleep(OPENING_WAIT_S * 1000);
    }
  }

  /** WebGPU: the look a switch of FX tier would give a material: a car paint's finish on or off and, with `ultra`, a surface's photographs on or off. */
  private otherLook(ultra: Ultra | null): OtherLook {
    return (material) => ultra?.flip(material) ?? flipFinish(material);
  }

  /** WebGPU: what runs between two stretches of building looks: a frame is drawn (none is under the boot veil, where the page gets a turn), and it goes on while `going`. */
  private lookStep(going: () => boolean): () => Promise<boolean> {
    return async () => {
      await (this.warming ? sleep(0) : this.framesPass(1));
      return going();
    };
  }

  /** The paint of `meshes` was linked as it is now. */
  private notePaint(meshes: readonly THREE.Mesh[]): void {
    for (const mesh of meshes) {
      for (const material of [mesh.material].flat()) {
        const keys = finishKeysOf(material);
        if (keys !== undefined) this.warmedPaint.set(material, keys);
      }
    }
  }

  /**
   * Resolves once every program made since `before` has linked. three's `compileAsync` polls each material's current program, which a
   * frame drawing another look sets back to that look's, so it would resolve before a worn look's programs are in.
   */
  private async linkedSince(before: ReadonlySet<unknown>): Promise<void> {
    const renderer = this.glRenderer;
    const gl = renderer.getContext();
    while (!this.disposed && !gl.isContextLost() && (renderer.info.programs ?? []).some((p) => !before.has(p) && !isLinked(p))) await sleep(LINK_POLL_MS);
  }

  /** Every material under `root` holding a program that `before` did not (three keeps a material's programs by key). */
  private materialsWithNewPrograms(root: THREE.Object3D, before: ReadonlySet<unknown>): Set<THREE.Material> {
    const gained = new Set<THREE.Material>();
    root.traverse((o) => {
      for (const m of [(o as THREE.Mesh).material ?? []].flat()) {
        const built = this.glRenderer.properties.get(m);
        if (typeof built !== "object" || built === null || !("programs" in built) || !(built.programs instanceof Map)) continue;
        for (const program of built.programs.values()) if (!before.has(program)) gained.add(m);
      }
    });
    return gained;
  }

  /** The zero-scissor draws of `warmScene`: both finish states into the canvas and the HDR target, the post passes and the mark map. */
  private drawWarm(only: ReadonlySet<THREE.Material> | null): void {
    const r = this.glRenderer;
    const hdr = this.cine.post.sceneRT;
    this.staged(only, () => {
      this.eachFinish(
        this.scene,
        () => {
          for (const target of [null, hdr]) {
            r.setRenderTarget(target);
            r.render(this.scene, this.camera);
          }
        },
        () => {
          r.setRenderTarget(hdr);
          r.render(this.scene, this.camera);
        },
      );
      this.cine.post.prime();
    });
    this.cine.marks.warm(r);
    r.setRenderTarget(null);
  }

  /**
   * WebGPU: runs `start` with what a crash brings out in the scene's list of draws: three's compile leaves out what is hidden, off the camera's layer (a far car's parts) or an empty pool, and each of those built its
   * shader in the frame of the first torn hood, peeled panel or thrown dummy, 200 to 500 ms. No frame draws meanwhile: a compile takes its list before its first pause.
   */
  private withCrash<T>(start: () => T): T {
    const { scene } = this;
    const cars = this.live();
    scrapeOneOfEach(cars);
    const undo = cars.map((car) => car.stagePanel());
    const show = (o: THREE.Object3D): void => {
      if ((o as THREE.Light).isLight) return;
      if (!o.visible) {
        o.visible = true;
        undo.push(() => void (o.visible = false));
      }
      fillEmpty(o, undo);
    };
    for (const car of cars) {
      car.group.traverse((o) => {
        if (o.layers.isEnabled(0)) return;
        o.layers.enable(0);
        undo.push(() => o.layers.disable(0));
      });
    }
    // Only once the cars' batches have packed what is drawn now, as three asks the scene: each empties its count or hides itself with nothing out.
    const pack = scene.onBeforeRender;
    scene.onBeforeRender = (...asked) => {
      pack.apply(scene, asked);
      scene.traverse(show);
    };
    try {
      return start();
    } finally {
      scene.onBeforeRender = pack;
      for (const restore of undo) restore();
    }
  }

  /** WebGPU, under the boot veil: every car casts its shadow part by part, as once it is hit, and the hidden casters (the dummies, what they carry) are out: three's compile builds no shadow's shader, only a draw does. Returns how to put it back. */
  private castAsWrecks(): (() => void)[] {
    const undo: (() => void)[] = [];
    for (const car of this.live()) {
      for (const mesh of [car.body, ...car.flushCasters]) {
        if (mesh.castShadow) continue;
        mesh.castShadow = true;
        undo.push(() => void (mesh.castShadow = false));
      }
    }
    this.scene.traverse((o) => {
      if (o.visible || !o.castShadow) return;
      o.visible = true;
      undo.push(() => void (o.visible = false));
      fillEmpty(o, undo);
    });
    return undo;
  }

  /**
   * Run `draw` with a zero scissor on the canvas and the HDR target and every mesh shown and unculled, or with `only`, just the meshes
   * wearing one of those materials (the rest are muted by material, not object, so a drawn mesh under a muted one, the purse pool under
   * the dummies, still draws); then put it all back. A pool or particle system with nothing out draws something small (`fillEmpty`).
   */
  private staged(only: ReadonlySet<THREE.Material> | null, draw: () => void): void {
    const shown: THREE.Object3D[] = [];
    const culled: THREE.Object3D[] = [];
    const filled: (() => void)[] = [];
    const hiddenMats: THREE.Material[] = [];
    const mutedMats: THREE.Material[] = [];
    this.scene.traverse((o) => {
      if ((o as THREE.Light).isLight) return;
      if (!o.visible) {
        o.visible = true;
        shown.push(o);
      }
      if (o.frustumCulled) {
        o.frustumCulled = false;
        culled.push(o);
      }
      fillEmpty(o, filled);
      for (const m of [(o as THREE.Mesh).material ?? []].flat()) {
        const draws = only === null || only.has(m);
        if (m.visible === draws) continue;
        m.visible = draws;
        (draws ? hiddenMats : mutedMats).push(m);
      }
    });
    const r = this.renderer;
    const hdr = this.cine.post.sceneRT;
    r.setScissor(0, 0, 0, 0);
    r.setScissorTest(true);
    hdr.scissor.set(0, 0, 0, 0);
    hdr.scissorTest = true;
    // The cover lanes hide themselves in `scene.onBeforeRender` while no car is cut: this keeps them drawn for the warm's draws.
    this.coverBatch.warm = true;
    draw();
    this.coverBatch.warm = false;
    hdr.scissorTest = false;
    r.setScissorTest(false);
    for (const o of shown) o.visible = false;
    for (const o of culled) o.frustumCulled = true;
    for (const restore of filled) restore();
    for (const m of hiddenMats) m.visible = false;
    for (const m of mutedMats) m.visible = true;
  }

  /**
   * Run `off` with every car finish under `root` off, then `on` with it on, then put each material's own state back: an FX tier
   * switch (Auto steps down mid-race) then links nothing. The finish draws only at the post tiers, so `on` is for the HDR target alone.
   */
  private eachFinish(root: THREE.Object3D, off: () => void, on: () => void): void {
    const finished = finishedMaterials(root);
    applyCarFinish(root, false);
    off();
    applyCarFinish(root, true);
    on();
    applyCarFinish(root, finished);
  }

  /**
   * After boot, new scene content (a race course's art, a new car) warms once the current synchronous change
   * is complete (art in the scene, fog set, cars placed): setup menus and the countdown absorb the link, the race doesn't.
   */
  protected queueWarm(): void {
    if (this.warming || this.disposed) return;
    this.wholeQueued = true;
    this.queuePaintWarm();
  }

  /** `queueWarm` where only the car paint changed (`warmFinish`); queued with a whole scene's, that one covers it. */
  protected queuePaintWarm(): void {
    if (this.warming || this.disposed || this.warmQueued) return;
    this.warmQueued = true;
    this.warmsInFlight++;
    queueMicrotask(() => {
      const whole = this.wholeQueued;
      this.warmQueued = false;
      this.wholeQueued = false;
      // Surfaces added since (a course's art) wear the Ultra set before the compile, so their programs link with the rest.
      this.cine.ultra?.dress();
      (whole ? this.warmScene() : this.warmFinish())
        .catch((err: unknown) => console.error("Crush Stream program warm-up failed", err))
        .finally(() => this.warmEnded());
    });
  }

  /** Resolves once no warm is queued or running (at once when none is): the event the scene fade, the probes and the tests wait on. */
  warmsIdle(): Promise<void> {
    if (this.warmsInFlight === 0) return Promise.resolve();
    return new Promise((resolve) => this.idleWaiters.push(resolve));
  }

  /** Runs `done` once no warm is queued or running: a compile in flight holds the objects it was handed, and three reads them again after each await. */
  protected async afterWarm(done: () => void): Promise<void> {
    await this.warmsIdle();
    done();
  }

  /**
   * On WebGPU a car leaves the scene at once and is freed when no compile is in flight. One already running makes ready every draw it was handed, a freed car's too, and three would keep the car through those for good.
   * The one its replacement queues later in this same step (hence the microtask) takes over the shaders only this car wore; freed before it, they went and the next frame built them again.
   */
  protected override freeCar(car: DeformableCar): void {
    if (this.webgpu === null) {
      super.freeCar(car);
      return;
    }
    car.leaveScene();
    queueMicrotask(() => void this.afterWarm(() => super.freeCar(car)));
  }

  private warmEnded(): void {
    if (--this.warmsInFlight > 0) return;
    for (const resolve of this.idleWaiters.splice(0)) resolve();
  }

  /**
   * Link and draw `ultra`'s programs (its sky as the environment, its dressed surfaces, the car finish its tier draws) into the HDR target,
   * the only output its tier draws the scene into, while the frames still draw the current look: a few programs a step, with frames
   * between (`ULTRA_STEP_PROGRAMS`), so neither a step nor the switch after the last stalls a frame. The frames between steps run the
   * race, so a mesh added or a program key changed there (a car's first scratch) after its step went by is linked by a second pass over
   * the scene (`ULTRA_PASSES`); a pass that links nothing draws no frame, so the switch follows it. What changes after the last pass
   * the first Ultra frame links. Stops once `wanted` reads false, or once a context restore disposes `ultra` (the restore's pick loads another).
   * On WebGPU each surface's dressed look is built beside the one the frames draw (`GpuFrame.compileLooks`), a few ms a frame.
   */
  protected async warmUltra(ultra: Ultra, wanted: () => boolean): Promise<void> {
    this.warmsInFlight++;
    const going = (): boolean => wanted() && this.cine.ultra === ultra && !this.disposed;
    try {
      if (this.webgpu === null) await this.warmUltraSteps(ultra, going);
      else await this.webgpu.frame.compileLooks(this.otherLook(ultra), this.lookStep(going));
    } catch (err) {
      console.error("Crush Stream Ultra warm-up failed", err);
    } finally {
      this.warmEnded();
    }
  }

  private async warmUltraSteps(ultra: Ultra, going: () => boolean): Promise<void> {
    const hdr = this.cine.post.sceneRT;
    for (let pass = 0, linked = true; pass < ULTRA_PASSES && linked && going(); pass++) {
      linked = false;
      this.scene.unparkAll();
      const drawn: THREE.Object3D[] = [];
      this.scene.traverse((o) => {
        if ((o as THREE.Mesh).material !== undefined) drawn.push(o);
      });
      for (let next = 0; next < drawn.length && going(); ) {
        const before = new Set(this.glRenderer.info.programs ?? []);
        next = this.wearingUltra(ultra, () => this.compileInto(hdr, drawn, next, before.size + ULTRA_STEP_PROGRAMS));
        const gained = this.materialsWithNewPrograms(this.scene, before);
        if (gained.size === 0) continue;
        linked = true;
        await this.linkedSince(before);
        if (!going()) return;
        this.wearingUltra(ultra, () =>
          this.staged(gained, () => {
            this.renderer.setRenderTarget(hdr);
            this.renderer.render(this.scene, this.camera);
          }),
        );
        this.renderer.setRenderTarget(null);
        await this.framesPass(ULTRA_STEP_FRAMES);
      }
    }
  }

  /** Compile `objects` from `from` on for `target` until the renderer holds `programs` programs; the index it stopped at. */
  private compileInto(target: THREE.WebGLRenderTarget, objects: readonly THREE.Object3D[], from: number, programs: number): number {
    const r = this.glRenderer;
    const prev = r.getRenderTarget();
    r.setRenderTarget(target);
    let i = from;
    while (i < objects.length && (r.info.programs ?? []).length < programs) r.compile(objects[i++]!, this.camera, this.scene);
    r.setRenderTarget(prev);
    return i;
  }

  /** `fn` run wearing `ultra` and the car finish its tier draws, both put back before the next frame draws. */
  private wearingUltra<T>(ultra: Ultra, fn: () => T): T {
    const finished = finishedMaterials(this.scene);
    ultra.wear(true);
    applyCarFinish(this.scene, finishForTier("ultra"));
    try {
      return fn();
    } finally {
      applyCarFinish(this.scene, finished);
      ultra.wear(false);
    }
  }

  /** Resolves once the loop has drawn `frames` more frames; at once where no loop draws them. */
  private framesPass(frames: number): Promise<void> {
    if (!this.loopDraws || this.disposed) return Promise.resolve();
    const until = this.framesDrawn + frames;
    return new Promise((resolve) => this.frameWaiters.push({ until, resolve }));
  }

  /** One more frame drawn: counts it and releases the `framesPass` waiters whose frames are in. */
  protected frameDrawn(): void {
    this.framesDrawn++;
    for (let w = this.frameWaiters.length - 1; w >= 0; w--) {
      const waiter = this.frameWaiters[w]!;
      if (waiter.until > this.framesDrawn) continue;
      this.frameWaiters.splice(w, 1);
      waiter.resolve();
    }
  }

  /** The engine is disposed: no frame will come for the `framesPass` waiters, so they end. */
  protected releaseFrameWaiters(): void {
    for (const waiter of this.frameWaiters.splice(0)) waiter.resolve();
  }
}
