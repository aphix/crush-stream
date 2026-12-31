import { describe, expect, it, vi } from "vitest";
import * as THREE from "three";
import { element, stubBrowser } from "../engine/engine-headless.test-util.ts";
import { GpuFrame, PostChains, type FramePipeline, type PostKind } from "./gpu-frame.ts";
import { FX_TIERS, PostFX } from "./engine-post.ts";
import { FRAME_HZ } from "../kernel/constants.ts";
import { NO_MOTION } from "../vehicle/seat-motion.ts";

stubBrowser();

describe("given a pipeline's post chains", () => {
  it("when the FX tier goes low, high, low, high and back, then each kind's chain is built once and the same one is handed back, and all go with the pipeline", () => {
    const built: PostKind[] = [];
    const disposed: PostKind[] = [];
    const chains = new PostChains((kind) => (built.push(kind), { output: { kind }, dispose: () => void disposed.push(kind) }));
    const picked = (["low", "high", "low", "high", "low"] as const).map((kind) => chains.of(kind));
    expect(built.join(","), "chains built").toBe("low,high");
    expect(picked[2], "the low chain the second time").toBe(picked[0]);
    expect(picked[3], "the high chain the second time").toBe(picked[1]);
    expect(disposed.length, "disposed while the pipeline lives").toBe(0);
    chains.dispose();
    expect(disposed.join(","), "disposed with the pipeline").toBe("low,high");
  });
});

type Built = { upscaled: boolean; fraction: number; samples: number; fractions: number[]; posts: PostKind[]; primed: PostKind[]; scene: THREE.Scene; renders: number; compiles: number; resets: number; disposed: boolean };

/** A pipeline maker that counts what it is asked for and what its pipelines were told; `compile` is what each pipeline's compile does. */
function countingMaker(compile: (record: Built) => Promise<void> = () => Promise.resolve()) {
  const built: Built[] = [];
  const maker = (scene: THREE.Scene, _camera: THREE.Camera, upscaled: boolean, fraction: number, samples: number): FramePipeline => {
    const record: Built = { upscaled, fraction, samples, fractions: [], posts: [], primed: [], scene, renders: 0, compiles: 0, resets: 0, disposed: false };
    built.push(record);
    return {
      render: () => void record.renders++,
      setFraction: (next) => void record.fractions.push(next),
      setPost: (kind) => void record.posts.push(kind),
      compile: async () => {
        record.compiles++;
        await compile(record);
      },
      prime: (kinds) => void record.primed.push(...kinds),
      compileLooks: () => Promise.resolve(),
      reset: () => void record.resets++,
      dispose: () => void (record.disposed = true),
    };
  };
  return { built, maker };
}

/** A promise that stays open until `open` is called (executor form: the project's TS lib predates Promise.withResolvers). */
function gate() {
  let open: () => void = () => {};
  const closed = new Promise<void>((resolve) => void (open = resolve));
  return { closed, open };
}

/** Lets what waits on an already settled promise run. */
async function settle(): Promise<void> {
  for (let turn = 0; turn < 10; turn++) await Promise.resolve();
}

const scene = new THREE.Scene();
const camera = new THREE.PerspectiveCamera();

/** A frame that is asked for `upscaled` at each of `fractions` in turn, one draw after each. */
function drawAt(upscaled: boolean, fractions: readonly number[]) {
  const { built, maker } = countingMaker();
  const frame = new GpuFrame(maker);
  for (const fraction of fractions) {
    frame.setRender(upscaled, fraction);
    frame.draw(scene, camera);
  }
  return { built, frame };
}

describe("given the WebGPU frame drawing a scene every frame", () => {
  it("when ten frames are drawn with nothing asked, then a native and an upscaled pipeline were built, and the native one drew all ten", () => {
    const { built, maker } = countingMaker();
    const frame = new GpuFrame(maker);
    for (let drawn = 0; drawn < 10; drawn++) frame.draw(scene, camera);
    expect(`${built.map((b) => b.upscaled)} ${built.map((b) => b.renders)}`).toBe("false,true 10,0");
  });

  it("when the upscaled scene is asked at four fractions in a row, then no more pipelines were built, the upscaled one drew every frame and was resized to each later fraction", () => {
    const { built } = drawAt(true, [0.5, 0.55, 0.6, 0.55, 0.5]);
    expect(built.length, "pipelines built").toBe(2);
    expect(`${built[1]!.fraction} ${built.map((b) => b.renders)} ${built.map((b) => b.disposed)}`).toBe("0.5 0,5 false,false");
    expect(built[1]!.fractions.join(","), "resized in place, once per change").toBe("0.55,0.6,0.55,0.5");
  });

  it("when the same fraction is asked again between frames, then the pass is not resized", () => {
    const { built } = drawAt(true, [0.5, 0.5, 0.5, 0.5]);
    expect(built[1]!.fractions.length).toBe(0);
  });

  it("when upscaling is switched on and off, then no pipeline is built or let go: each switch only picks the one that draws", () => {
    const { built, maker } = countingMaker();
    const frame = new GpuFrame(maker);
    for (const upscaled of [false, true, false]) {
      frame.setRender(upscaled, 0.5);
      frame.draw(scene, camera);
    }
    expect(`${built.length} ${built.map((b) => b.renders)} ${built.map((b) => b.disposed)}`, "built, drawn, let go").toBe("2 2,1 false,false");
  });

  it("when frames are drawn upscaled, native and upscaled, then each upscaled one has a number of its own, one more a frame, and the native one has none", () => {
    const { maker } = countingMaker();
    const frame = new GpuFrame(maker);
    const numbers = [true, true, false, true].map((upscaled) => {
      frame.setRender(upscaled, 0.5);
      frame.draw(scene, camera);
      return frame.motionFrame;
    });
    expect(numbers[2], "the native one").toBe(NO_MOTION);
    expect(numbers.filter((number) => number !== NO_MOTION).join(), "the upscaled ones").toBe("1,2,4");
  });

  it("when every pipeline writes the scene's motion, as the motion blur has it, then a native frame has a number of its own too", () => {
    const frame = new GpuFrame(countingMaker().maker, true);
    frame.setRender(false, 1);
    frame.draw(scene, camera);
    frame.draw(scene, camera);
    expect(frame.motionFrame).toBe(2);
  });

  it("when the fraction is asked past either end, then it is held to 0.1 and to 1", () => {
    const { built } = drawAt(true, [5, 0.01]);
    expect(`${built[1]!.fraction} ${built[1]!.fractions.join(",")}`).toBe("1 0.1");
  });

  it("when the scene drawn changes, then both pipelines are built again for it and the old ones are let go", () => {
    const { built, maker } = countingMaker();
    const frame = new GpuFrame(maker);
    const other = new THREE.Scene();
    frame.draw(scene, camera);
    frame.draw(other, camera);
    expect(built.length, "pipelines built").toBe(4);
    expect(built.map((b) => b.disposed).join(","), "let go").toBe("true,true,false,false");
    expect(built[2]!.scene, "the new ones are for the other scene").toBe(other);
  });

  it("when the post chain is changed, then only the pipeline that draws is told, once, and none is built", () => {
    const { built, maker } = countingMaker();
    const frame = new GpuFrame(maker);
    frame.draw(scene, camera);
    frame.setPost("high");
    frame.draw(scene, camera);
    frame.draw(scene, camera);
    expect(`${built.length} ${built.map((b) => b.posts)}`).toBe("2 high,");
  });
});

describe("given the WebGPU frame compiled for the scene before it draws", () => {
  it("when it is compiled, then each pipeline's compile runs once, the native one's first, before anything has drawn", async () => {
    const order: boolean[] = [];
    const { built, maker } = countingMaker(async (record) => void order.push(record.upscaled));
    const frame = new GpuFrame(maker);
    await frame.compile(scene, camera);
    expect(`${built.map((b) => b.compiles)} ${order} ${built.map((b) => b.renders)}`).toBe("1,1 false,true 0,0");
  });

  it("when the loading bar follows it, then it hears half once the native pipeline is ready and all once both are", async () => {
    const heard: string[] = [];
    const { maker } = countingMaker(async ({ upscaled }) => void heard.push(upscaled ? "upscaled" : "native"));
    await new GpuFrame(maker).compile(scene, camera, undefined, (share) => heard.push(String(share)));
    expect(heard.join()).toBe("native,0.5,upscaled,1");
  });

  it("when it is compiled twice at once, then the second waits for the first, so two compiles never run together", async () => {
    const hold = gate();
    let running = 0;
    let most = 0;
    const { maker } = countingMaker(async () => {
      most = Math.max(most, ++running);
      await hold.closed;
      running--;
    });
    const frame = new GpuFrame(maker);
    const both = Promise.all([frame.compile(scene, camera), frame.compile(scene, camera)]);
    await settle();
    hold.open();
    await both;
    expect(most, "compiles running together").toBe(1);
  });

  it("when it is ended while its first pipeline compiles, then the end waits for that compile, and neither the other pipeline nor any asked for later is compiled", async () => {
    const hold = gate();
    const { built, maker } = countingMaker(() => hold.closed);
    const frame = new GpuFrame(maker);
    const compiling = frame.compile(scene, camera);
    await settle();
    let over = false;
    const ending = frame.end().then(() => void (over = true));
    await settle();
    expect(over, "ended with the compile under way").toBe(false);
    hold.open();
    await Promise.all([compiling, ending, frame.compile(scene, camera)]);
    expect(built.map((b) => b.compiles).join(), "compiles, by pipeline").toBe("1,0");
  });

  it("when one pipeline's compile fails, then the failure is logged and the other is still compiled", async () => {
    const logged = vi.spyOn(console, "error").mockImplementation(() => {});
    const { built, maker } = countingMaker((record) => (record.upscaled ? Promise.resolve() : Promise.reject(new Error("compile failed"))));
    const frame = new GpuFrame(maker);
    await frame.compile(scene, camera);
    expect(`${built.map((b) => b.compiles)} ${logged.mock.calls.length}`).toBe("1,1 1");
    logged.mockRestore();
  });

  it("when the frame is cleaned, then the renderer is put back once", () => {
    const { built, maker } = countingMaker();
    const frame = new GpuFrame(maker);
    frame.draw(scene, camera);
    frame.clean();
    expect(built.map((b) => b.resets).reduce((a, b) => a + b, 0)).toBe(1);
  });
});

describe("given the post chain handed the WebGPU frame", () => {
  const renderer = new THREE.WebGLRenderer({ canvas: element() });
  const frameSeconds = 1 / FRAME_HZ;

  it("when it renders a frame, then the WebGPU pipeline draws it and the WebGL renderer draws nothing", () => {
    const { built, maker } = countingMaker();
    const post = new PostFX(renderer, 1, new GpuFrame(maker));
    const drawn = vi.spyOn(renderer, "render");
    post.render(scene, camera, frameSeconds);
    expect(built.length, "pipelines built").toBe(2);
    expect(built[0]!.renders, "frames the pipeline drew").toBe(1);
    expect(drawn, "draws by the WebGL renderer").not.toHaveBeenCalled();
    drawn.mockRestore();
  });

  it("when the scale is set across frames, then no pipeline is built after the first frame and later fractions resize the upscaled one", () => {
    const { built, maker } = countingMaker();
    const post = new PostFX(renderer, 1, new GpuFrame(maker));
    post.render(scene, camera, frameSeconds);
    for (const fraction of [0.5, 0.5, 0.75]) {
      post.setRender(true, fraction);
      post.render(scene, camera, frameSeconds);
    }
    expect(built.map((pipeline) => pipeline.upscaled).join(","), "pipelines built").toBe("false,true");
    expect(built[1]!.fractions.join(","), "resized").toBe("0.5,0.75");
  });

  /** A desktop's WebGPU post chain, and the MSAA samples of the pass that draws a frame at `tier`, as the pipeline that drew it was made and as the chain tells the bench card. */
  const desktop = (deviceRatio: number, upscaled: boolean) => {
    const { built, maker } = countingMaker();
    const frame = new GpuFrame(maker);
    const post = new PostFX(renderer, deviceRatio, frame);
    post.setRender(upscaled, 0.5);
    const samplesAt = (tier: (typeof FX_TIERS)[number]): string => {
      const before = built.map(({ renders }) => renders);
      post.setTier(tier);
      post.render(scene, camera, frameSeconds);
      const drew = built.filter(({ renders }, at) => renders > (before[at] ?? 0)).map(({ samples }) => samples);
      return `${tier} ${drew.join()} told ${post.gpuSamples}`;
    };
    return { built, frame, post, samplesAt };
  };
  // The native counts are what WebGL's frame has: its scene target's at the post tiers, its canvas's 4 at the plain tiers on a device of ratio 1.
  const samplesCases = [
    { it: "at native size on a device of pixel ratio 1", deviceRatio: 1, upscaled: false, expected: "off 4 told 4, minimal 4 told 4, low 4 told 4, high 4 told 4, ultra 4 told 4" },
    { it: "at native size on a device of pixel ratio 2", deviceRatio: 2, upscaled: false, expected: "off 0 told 0, minimal 0 told 0, low 0 told 0, high 4 told 4, ultra 4 told 4" },
    { it: "upscaled on a device of pixel ratio 1", deviceRatio: 1, upscaled: true, expected: "off 0 told 0, minimal 0 told 0, low 0 told 0, high 0 told 0, ultra 0 told 0" },
    { it: "upscaled on a device of pixel ratio 2", deviceRatio: 2, upscaled: true, expected: "off 0 told 0, minimal 0 told 0, low 0 told 0, high 0 told 0, ultra 0 told 0" },
  ] as const;
  for (const testCase of samplesCases) {
    it(`when each FX tier draws a frame ${testCase.it}, then its scene has the samples ${testCase.expected}`, () => {
      const { samplesAt } = desktop(testCase.deviceRatio, testCase.upscaled);
      expect(FX_TIERS.map(samplesAt).join(", ")).toBe(testCase.expected);
    });
  }

  it("when the FX tier goes up and down on a device of pixel ratio 2, where tiers differ in samples, then the three pipelines made with the first frame draw every tier and none is made or let go", () => {
    const { built, samplesAt } = desktop(2, false);
    for (const tier of [...FX_TIERS, ...FX_TIERS]) samplesAt(tier);
    expect(built.map(({ upscaled, samples }) => `${upscaled ? "upscaled" : "native"} ${samples}`).join(", "), "pipelines made").toBe("native 0, native 4, upscaled 0");
    expect(built.map(({ renders }) => renders).join(), "frames each drew").toBe("6,4,0");
    expect(built.filter(({ disposed }) => disposed), "let go").toHaveLength(0);
  });

  it("when that frame is compiled and primed at boot, then every pipeline is compiled once and draws only the post chains it can be asked for", async () => {
    const { built, frame } = desktop(2, false);
    await frame.compile(scene, camera);
    await frame.prime();
    expect(built.map(({ compiles }) => compiles).join(), "compiles").toBe("1,1,1");
    expect(built.map(({ primed }) => primed.join("+")).join(", "), "chains drawn").toBe("none+low, high, none+low+high");
  });

  it("when the device is a phone, then no tier has samples and one native pipeline draws them all", () => {
    const { built, post, samplesAt } = desktop(1, false);
    post.phone = true;
    expect(FX_TIERS.map(samplesAt).join(", ")).toBe("off 0 told 0, minimal 0 told 0, low 0 told 0, high 0 told 0, ultra 0 told 0");
    expect(built.map(({ upscaled, renders }) => `${upscaled} ${renders}`).join(), "pipelines made, and the frames each drew").toBe("false 5");
  });

  it("when a phone's frames are first to be upscaled, then the native pipeline draws on until the upscaled one is compiled, once, and that one draws from then on", async () => {
    const hold = gate();
    const { built, maker } = countingMaker(({ upscaled }) => (upscaled ? hold.closed : Promise.resolve()));
    const frame = new GpuFrame(maker);
    const post = new PostFX(renderer, 2, frame);
    post.phone = true;
    await frame.compile(scene, camera);
    post.render(scene, camera, frameSeconds);
    post.setRender(true, 0.5);
    for (let drawn = 0; drawn < 3; drawn++) post.render(scene, camera, frameSeconds);
    await settle();
    expect(built.map(({ upscaled, compiles, renders }) => `${upscaled} ${compiles} ${renders}`).join(), "while it compiles").toBe("false 1 4,true 1 0");
    expect(post.preparing, "told to Auto").toBe(true);
    expect(frame.motionFrame, "told to the cars' batches").toBe(NO_MOTION);
    hold.open();
    await settle();
    post.render(scene, camera, frameSeconds);
    expect(built.map(({ renders }) => renders).join(), "after it").toBe("4,1");
    expect(post.preparing).toBe(false);
  });

  it("when a phone starts with a scale that upscales, then both pipelines are made and compiled with the first and the upscaled one draws at once", async () => {
    const { built, frame, post } = desktop(2, true);
    post.phone = true;
    await frame.compile(scene, camera);
    post.render(scene, camera, frameSeconds);
    expect(built.map(({ compiles, renders }) => `${compiles} ${renders}`).join()).toBe("1 0,1 1");
  });

  it("when the phone's page lets its frame go while the upscaled pipeline compiles, then the end waits for it and it never draws", async () => {
    const hold = gate();
    const { built, maker } = countingMaker(() => hold.closed);
    const frame = new GpuFrame(maker);
    frame.upscalerAtOnce = () => false;
    frame.setRender(true, 0.5);
    frame.setRender(false, 1);
    frame.draw(scene, camera);
    frame.setRender(true, 0.5);
    frame.draw(scene, camera);
    await settle();
    const ending = frame.end();
    frame.dispose();
    hold.open();
    await ending;
    expect(built.map(({ disposed }) => disposed).join(), "let go").toBe("true,true");
    expect(frame.preparing).toBe(false);
  });

  it("when the page draws with WebGL and the ratio is set, then nothing happens and the renderer draws the frame", () => {
    const post = new PostFX(renderer, 1);
    const drawn = vi.spyOn(renderer, "render").mockImplementation(() => {});
    post.setRender(true, 0.5);
    post.render(scene, camera, frameSeconds);
    expect(drawn, "draws by the WebGL renderer").toHaveBeenCalledTimes(1);
    drawn.mockRestore();
  });
});
