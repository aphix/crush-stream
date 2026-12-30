import { describe, expect, it, vi } from "vitest";
import * as THREE from "three";
import { RenderPipeline, type WebGPURenderer } from "three/webgpu";
import { inTurn } from "../kernel/scalar.ts";
import { stubBrowser } from "../engine/engine-headless.test-util.ts";
import { standInRenderer } from "./gpu-device.test-util.ts";
import { effectsAsked } from "./frame-effects.ts";
import { PostDrive, type PostKind } from "./gpu-frame.ts";
import { LookChains } from "./look-chains.ts";
import { SceneEnvironment } from "./scene-environment.ts";
import { ServiceShells } from "./service-shells.ts";
import { StreetMirror } from "./street-mirror.ts";
import { backAttachments, endableCompiles, makeFramePipeline } from "./webgpu-boot.ts";

stubBrowser();

/** The day's haze, which the scene of these rows is cleared to and fogged with. */
const HAZE = 0xadc3c9;

/** A scene with `wall` in it, in the day's haze. */
function hazyScene(wall: THREE.Mesh): THREE.Scene {
  const scene = new THREE.Scene().add(wall);
  scene.background = new THREE.Color(HAZE);
  scene.fog = new THREE.FogExp2(HAZE, 0.002);
  return scene;
}

/** The native frame pipeline of `scene`, its pass drawn with `samples` of MSAA, on a page whose address asks for `asked`. */
function nativePipeline(renderer: WebGPURenderer, scene: THREE.Scene, samples = 0, asked = "") {
  return makeFramePipeline({ renderer, looks: new LookChains(renderer), environment: new SceneEnvironment(), mirror: new StreetMirror(), turn: inTurn(), effects: effectsAsked(asked) }, scene, new THREE.PerspectiveCamera(), false, 1, samples, "none", new PostDrive());
}

/** The native pipeline of a hazy scene with one wall, whose draws are noted and not made: which render pipeline each used, whether that one had to build its shader first, and the clear and fog colours it drew with. */
async function compiledFrame() {
  const { renderer } = await standInRenderer();
  const wall = new THREE.Mesh(new THREE.PlaneGeometry(), new THREE.MeshBasicMaterial());
  const scene = hazyScene(wall);
  const colours = (): string => `${(scene.background as THREE.Color).getHexString()} ${scene.fog!.color.getHexString()}`;
  const draws: { pipeline: RenderPipeline; builds: boolean; colours: string }[] = [];
  vi.spyOn(RenderPipeline.prototype, "render").mockImplementation(function (this: RenderPipeline) {
    draws.push({ pipeline: this, builds: this.needsUpdate, colours: colours() });
    this.needsUpdate = false;
  });
  const depthOf = (): number => Reflect.get(renderer, "_callDepth");
  const compiles: { depth: number; culled: boolean }[] = [];
  vi.spyOn(renderer, "compileAsync").mockImplementation(async () => void compiles.push({ depth: depthOf(), culled: wall.frustumCulled }));
  const frame = nativePipeline(renderer, scene);
  await frame.compile();
  return { frame, draws, compiles, wall, depthOf, colours };
}

describe("given a scene compiled again and again, as each warm-up does", () => {
  // mutation: sed -i 's/^    this.waiting.add(shell);/    shell.removeFromParent();/' src/game/present/service-shells.ts
  it("when no car is the bus or the rubbish truck at the first, which is shown what is hidden, and two cars are by the next, then that one finds every shader built", async () => {
    const { renderer, gpu } = await standInRenderer();
    const made = vi.spyOn(gpu, "createRenderPipeline");
    const shells = new ServiceShells();
    const cars = [new THREE.Group(), new THREE.Group()].map((group) => ({ group, crashed: false, deform: null as never }));
    shells.update(cars, Int32Array.of(-1, -1));
    const scene = new THREE.Scene().add(shells.waiting, ...cars.map(({ group }) => group));
    const frame = nativePipeline(renderer, scene);
    // As `EngineWarm.withCrash` does.
    await frame.compile((start) => {
      const hidden: THREE.Object3D[] = [];
      scene.traverse((object) => void (object.visible || hidden.push(object)));
      for (const object of hidden) object.visible = true;
      const list = start();
      for (const object of hidden) object.visible = false;
      return list;
    });
    const before = made.mock.calls.length;
    expect(before, "control: pipelines made by the first").toBeGreaterThan(0);
    shells.update(cars, Int32Array.of(0, 1));
    expect(cars.map(({ group }) => group.children.length).join(), "control: the bodies on the cars").toBe("1,1");
    await frame.compile();
    expect(made.mock.calls.length - before, "pipelines made by the next").toBe(0);
  });

  it("when the compiles have ended, then three counts its nested draws as before the first: it files every draw by that count, and one off, the next frame would make all its records anew", async () => {
    const { renderer } = await standInRenderer();
    const depthOf = (): number => Reflect.get(renderer, "_callDepth");
    const frame = nativePipeline(renderer, hazyScene(new THREE.Mesh(new THREE.PlaneGeometry(), new THREE.MeshBasicMaterial())));
    const before = depthOf();
    for (let warm = 0; warm < 3; warm++) await frame.compile();
    expect(depthOf()).toBe(before);
  });

  it("when its compiles are ended as the second of eight shaders is asked for, then that one still comes and no more are built, nor any by a later compile", async () => {
    const { renderer, gpu } = await standInRenderer();
    const end = endableCompiles(renderer);
    const make = gpu.createRenderPipelineAsync.bind(gpu);
    let made = 0;
    vi.spyOn(gpu, "createRenderPipelineAsync").mockImplementation(() => {
      if (++made === 2) end();
      return make();
    });
    const scene = hazyScene(new THREE.Mesh(new THREE.PlaneGeometry(), new THREE.MeshBasicMaterial()));
    // Eight shaders: each wall tests its alpha by another number of cut planes and faces.
    for (const side of [THREE.BackSide, THREE.DoubleSide]) for (const wireframe of [false, true]) for (const alphaTest of [0, 0.5]) scene.add(new THREE.Mesh(new THREE.PlaneGeometry(), new THREE.MeshBasicMaterial({ side, wireframe, alphaTest })));
    const frame = nativePipeline(renderer, scene);
    await frame.compile();
    await frame.compile();
    expect(made, "pipelines asked for").toBe(2);
  });
});

describe("given the WebGPU frame's pipeline once its scene is compiled", () => {
  it("when it is primed and the FX tiers' post chains are then drawn in turn, then none builds its shader again", async () => {
    const { frame, draws } = await compiledFrame();
    frame.prime(["none", "low", "high"]);
    expect(draws.filter(({ builds }) => builds).length, "chains built by the priming").toBe(3);
    draws.length = 0;
    const kinds: PostKind[] = ["high", "low", "none", "high"];
    for (const kind of kinds) {
      frame.setPost(kind);
      frame.render();
    }
    expect(draws.map(({ builds }) => builds).join(), "chains built by the switches").toBe("false,false,false,false");
    expect(new Set(draws.map(({ pipeline }) => pipeline)).size, "pipelines drawn").toBe(3);
  });

  it("when each post chain draws, then the one with no post draws the haze as the tone mapping's inverse has it, the others as it is, and the scene has its own colours back after each", async () => {
    const { frame, draws, colours } = await compiledFrame();
    const own = colours();
    const after: string[] = [];
    for (const kind of ["none", "low", "high"] as const) {
      frame.setPost(kind);
      frame.render();
      after.push(colours());
    }
    expect(own, "control: the scene's own").toBe("adc3c9 adc3c9");
    expect(draws.map((draw) => (draw.colours === own ? "own" : "inverted")).join(), "drawn with").toBe("inverted,own,own");
    expect(after.every((seen) => seen === own), `after each frame: ${after.join(", ")}`).toBe(true);
  });

  const recoveries = [
    { it: "a frame with no post chain", kind: "none", drawn: "inverted" },
    { it: "a frame of the high tier", kind: "high", drawn: "own" },
  ] as const;
  for (const testCase of recoveries) {
    it(`when a frame with no post chain fails midway and ${testCase.it} follows, then that one draws the haze ${testCase.drawn}, once, and the scene has its own colours back`, async () => {
      const { frame, draws, colours } = await compiledFrame();
      const own = colours();
      frame.render();
      const inverted = draws[0]!.colours;
      vi.spyOn(RenderPipeline.prototype, "render").mockImplementationOnce(() => {
        throw new Error("staged failure");
      });
      expect(() => frame.render()).toThrow("staged failure");
      expect(colours(), "control: the failed frame left the scene inverted").toBe(inverted);
      frame.setPost(testCase.kind);
      frame.render();
      expect(draws.at(-1)!.colours, "drawn with").toBe({ own, inverted }[testCase.drawn]);
      expect(colours(), "after it").toBe(own);
    });
  }

  it("when the scene is compiled, then it is one render deep, as the scene pass is inside the pipeline's quad, and the renderer's depth is put back", async () => {
    const { compiles, depthOf } = await compiledFrame();
    expect(compiles.map(({ depth }) => depth).join(), "depth of the compile").toBe(String(depthOf() + 1));
    expect(depthOf(), "depth after it: no render is open").toBe(-1);
  });

  it("when the scene is compiled, then nothing is left out for being outside the camera's view, and the frames cull again", async () => {
    const { compiles, wall } = await compiledFrame();
    expect(compiles.map(({ culled }) => culled).join(), "culled at the compile").toBe("false");
    expect(wall.frustumCulled, "culled by the frames").toBe(true);
  });
});

describe("given a browser that can keep a pass's multisampled textures without memory", () => {
  const TRANSIENT = 32;

  /** How many of the native pass's textures ask for no memory of their own, in a browser by `vendor` that names itself `userAgent`. */
  async function withoutMemory(vendor: string, userAgent = ""): Promise<number> {
    const { renderer, gpu } = await standInRenderer();
    vi.stubGlobal("GPUTextureUsage", { ...Object(Reflect.get(globalThis, "GPUTextureUsage")), TRANSIENT_ATTACHMENT: TRANSIENT });
    vi.stubGlobal("navigator", { userAgent, vendor });
    const made = vi.spyOn(gpu, "createTexture");
    try {
      backAttachments(gpu);
      await nativePipeline(renderer, hazyScene(new THREE.Mesh(new THREE.PlaneGeometry(), new THREE.MeshBasicMaterial())), 4).compile();
      return made.mock.calls.filter(([descriptor]) => (Number(Reflect.get(descriptor, "usage")) & TRANSIENT) !== 0).length;
    } finally {
      vi.unstubAllGlobals();
    }
  }

  const APPLE = "Apple Computer, Inc.";
  const safari = (version: string): string => `Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/${version} Safari/605.1.15`;

  it("when it is Safari 27.1 up to 28, or a WebKit that does not say which it is, then every texture has memory, as clearing one without loses the device there", async () => {
    for (const named of [safari("27.1"), safari("27.2.1"), ""]) expect(await withoutMemory(APPLE, named), named).toBe(0);
  });

  it("when it is another browser, or a Safari before or after those, then the multisampled ones go without memory", async () => {
    expect(await withoutMemory("Google Inc."), "Chrome").toBeGreaterThan(0);
    for (const version of ["26.7.2", "27.0.1", "28.0", "28.1"]) expect(await withoutMemory(APPLE, safari(version)), version).toBeGreaterThan(0);
  });
});

describe("given the WebGPU frame's native scene pass, whose targets three makes at its compile", () => {
  /** The textures three made on the GPU for a pass of `samples`, each its name and the samples of its texels, and what the pass keeps of its multisampled ones when it ends. */
  async function targetsOf(samples: number, asked?: string) {
    const { renderer, gpu } = await standInRenderer();
    const made = vi.spyOn(gpu, "createTexture");
    const kept: string[] = [];
    const compileAsync = renderer.compileAsync.bind(renderer);
    vi.spyOn(renderer, "compileAsync").mockImplementation((...asked) => {
      const target = renderer.getRenderTarget()!;
      kept.push(`colour ${target.storeMultisampledColorBuffer}, depth ${target.storeMultisampledDepthBuffer}, resolved colour ${target.resolveColorBuffer}`);
      return compileAsync(...asked);
    });
    await nativePipeline(renderer, hazyScene(new THREE.Mesh(new THREE.PlaneGeometry(), new THREE.MeshBasicMaterial())), samples, asked).compile();
    const textures = made.mock.calls.map(([descriptor]) => `${Reflect.get(descriptor, "label")} ${Reflect.get(descriptor, "sampleCount")}`).filter((name) => /^(output|depth|velocity)/.test(name));
    return { textures: textures.join(", "), kept: kept.join() };
  }

  it("when it has 4 samples, then three makes a 4-sample colour and depth beside the one-sample colour the post chain reads, resolves into that as the pass ends and keeps neither of the others", async () => {
    const { textures, kept } = await targetsOf(4);
    expect(textures).toBe("output 1, output-msaa 4, depth 4");
    expect(kept).toBe("colour false, depth false, resolved colour true");
  });

  it("when the address asks for the motion blur, then the pass writes the motion beside the colour, both resolved, and still keeps no multisampled texture", async () => {
    const { textures, kept } = await targetsOf(4, "?blur=1");
    expect(textures).toBe("output 1, output-msaa 4, velocity 1, velocity-msaa 4, depth 4");
    expect(kept).toBe("colour false, depth false, resolved colour true");
  });

  it("when the address asks for the motion blur, then no see-through material of any blending asks for the alpha of an output that has none: the browser refuses its pipeline, and it is not drawn", async () => {
    const { renderer, gpu } = await standInRenderer();
    const targets: { format: string; blend?: { color: { srcFactor: string; dstFactor: string } } }[] = [];
    const make = gpu.createRenderPipelineAsync.bind(gpu);
    vi.spyOn(gpu, "createRenderPipelineAsync").mockImplementation((...asked: unknown[]) => {
      const fragment: unknown = Reflect.get(Object(asked[0]), "fragment");
      targets.push(...Reflect.get(Object(fragment), "targets"));
      return make();
    });
    const seeThrough = { transparent: true, opacity: 0.5 };
    const scene = hazyScene(new THREE.Mesh(new THREE.PlaneGeometry(), new THREE.MeshPhysicalMaterial(seeThrough)));
    for (const blending of [THREE.NormalBlending, THREE.AdditiveBlending, THREE.MultiplyBlending] as const) {
      const material = { ...seeThrough, blending, premultipliedAlpha: blending === THREE.MultiplyBlending };
      scene.add(new THREE.Mesh(new THREE.PlaneGeometry(), new THREE.MeshBasicMaterial(material)), new THREE.Mesh(new THREE.PlaneGeometry(), new THREE.MeshStandardMaterial(material)));
      scene.add(new THREE.Line(new THREE.PlaneGeometry(), new THREE.LineBasicMaterial(material)), new THREE.Points(new THREE.PlaneGeometry(), new THREE.PointsMaterial(material)));
    }
    await nativePipeline(renderer, scene, 4, "?blur=1").compile();
    const blended = targets.filter(({ blend }) => blend !== undefined);
    expect(blended.length, "blended outputs, two a pipeline").toBeGreaterThanOrEqual(2 * 10);
    const refused = blended.filter(({ format, blend }) => !format.startsWith("rgba") && `${blend!.color.srcFactor} ${blend!.color.dstFactor}`.includes("src-alpha"));
    expect(refused.map(({ format }) => format).join(), "outputs with no alpha to blend by").toBe("");
  });

  it("when it has none, then three makes a one-sample colour and depth alone (guard)", async () => {
    expect((await targetsOf(0)).textures).toBe("output 1, depth 1");
  });
});
