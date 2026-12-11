import { describe, expect, it, vi } from "vitest";
import * as THREE from "three";
import { element, stubBrowser } from "../engine/engine-headless.test-util.ts";
import { GpuFrame, type FramePipeline } from "./gpu-frame.ts";
import { PostFX } from "./engine-post.ts";
import { FRAME_HZ } from "../kernel/constants.ts";

stubBrowser();

type Built = { upscaled: boolean; fraction: number; fractions: number[]; scene: THREE.Scene; renders: number; disposed: boolean };

/** A pipeline maker that counts what it is asked for and what its pipelines were told. */
function countingMaker(compile?: (record: Built) => Promise<void>) {
  const built: Built[] = [];
  const maker = (scene: THREE.Scene, _camera: THREE.Camera, upscaled: boolean, fraction: number): FramePipeline => {
    const record: Built = { upscaled, fraction, fractions: [], scene, renders: 0, disposed: false };
    built.push(record);
    return {
      render: () => void record.renders++,
      setFraction: (next) => void record.fractions.push(next),
      dispose: () => void (record.disposed = true),
      prepare: compile === undefined ? undefined : () => compile(record),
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
  it("when ten frames are drawn with nothing asked, then the pipeline was built once, native, and drew all ten", () => {
    const { built, maker } = countingMaker();
    const frame = new GpuFrame(maker);
    for (let drawn = 0; drawn < 10; drawn++) frame.draw(scene, camera);
    expect(`${built.length} ${built[0]!.renders} ${built[0]!.upscaled}`).toBe("1 10 false");
  });

  it("when the upscaled scene is asked at four fractions in a row, then one pipeline was built, at the first, and the live one was resized to each later fraction", () => {
    const { built } = drawAt(true, [0.5, 0.55, 0.6, 0.55, 0.5]);
    expect(built.length, "pipelines built").toBe(1);
    expect(`${built[0]!.fraction} ${built[0]!.renders} ${built[0]!.disposed}`).toBe("0.5 5 false");
    expect(built[0]!.fractions.join(","), "resized in place, once per change").toBe("0.55,0.6,0.55,0.5");
  });

  it("when the same fraction is asked again between frames, then the pass is not resized", () => {
    const { built } = drawAt(true, [0.5, 0.5, 0.5, 0.5]);
    expect(built[0]!.fractions.length).toBe(0);
  });

  it("when upscaling is switched on and off, then each switch builds a pipeline and lets the old one go", () => {
    const { built, maker } = countingMaker();
    const frame = new GpuFrame(maker);
    for (const upscaled of [false, true, false]) {
      frame.setRender(upscaled, 0.5);
      frame.draw(scene, camera);
    }
    expect(built.map((b) => b.upscaled).join(","), "built for").toBe("false,true,false");
    expect(built.map((b) => b.disposed).join(","), "let go").toBe("true,true,false");
  });

  it("when the fraction is asked past either end, then it is held to 0.1 and to 1", () => {
    const { built } = drawAt(true, [5, 0.01]);
    expect(`${built[0]!.fraction} ${built[0]!.fractions.join(",")}`).toBe("1 0.1");
  });

  it("when the scene drawn changes, then a pipeline is built for it", () => {
    const { built, maker } = countingMaker();
    const frame = new GpuFrame(maker);
    const other = new THREE.Scene();
    frame.draw(scene, camera);
    frame.draw(other, camera);
    expect(built.length, "pipelines built").toBe(2);
    expect(built[1]!.scene, "the second is for the other scene").toBe(other);
  });
});

describe("given the WebGPU frame switched to an upscaled pipeline whose compile takes a while", () => {
  /** A frame drawing native, with upscaling asked for and its compile held until `open`; `failure` makes the compile fail instead. */
  async function switching(failure: Error | null = null) {
    const compile = gate();
    const { built, maker } = countingMaker((record) => (record.upscaled ? compile.closed.then(() => (failure === null ? undefined : Promise.reject(failure))) : Promise.resolve()));
    const frame = new GpuFrame(maker);
    frame.draw(scene, camera);
    frame.setRender(true, 0.5);
    frame.draw(scene, camera);
    await settle();
    return { built, frame, open: compile.open };
  }

  it("when frames are drawn while it compiles, then the native pipeline draws every one and the upscaled one draws none", async () => {
    const { built, frame } = await switching();
    for (let drawn = 0; drawn < 5; drawn++) frame.draw(scene, camera);
    expect(`${built.map((b) => b.upscaled)} ${built.map((b) => b.renders)} ${built.map((b) => b.disposed)}`, "built, rendered, let go").toBe("false,true 7,0 false,false");
  });

  it("when the compile ends, then the next draw is the upscaled pipeline's at the fraction asked, and the native one is let go", async () => {
    const { built, frame, open } = await switching();
    frame.setRender(true, 0.75);
    open();
    await settle();
    frame.draw(scene, camera);
    frame.draw(scene, camera);
    expect(`${built.map((b) => b.renders)} ${built.map((b) => b.disposed)} ${built[1]!.fractions}`, "rendered, let go, resized").toBe("2,2 true,false 0.75");
  });

  it("when native is asked for again before the compile ends, then the upscaled pipeline is let go once it ends and never draws", async () => {
    const { built, frame, open } = await switching();
    frame.setRender(false, 1);
    frame.draw(scene, camera);
    open();
    await settle();
    frame.draw(scene, camera);
    expect(`${built.map((b) => b.renders)} ${built.map((b) => b.disposed)}`, "rendered, let go").toBe("4,0 false,true");
  });

  it("when the compile fails, then the failure is logged and the upscaled pipeline takes over all the same", async () => {
    const logged = vi.spyOn(console, "error").mockImplementation(() => {});
    const { built, frame, open } = await switching(new Error("compile failed"));
    open();
    await settle();
    frame.draw(scene, camera);
    expect(`${built.map((b) => b.renders)} ${logged.mock.calls.length}`, "rendered, logged").toBe("2,1 1");
    logged.mockRestore();
  });

  it("when the scene drawn changes while it compiles, then the new scene is drawn at once by a pipeline built for it", async () => {
    const { built, frame } = await switching();
    const other = new THREE.Scene();
    frame.draw(other, camera);
    expect(`${built[2]!.scene === other} ${built[2]!.renders} ${built[0]!.disposed}`, "built for the other scene, drew, native let go").toBe("true 1 true");
  });

  it("when upscaling is asked for, then the frame reports it switching with no swap until the compile ends, and a swap and no switching after", async () => {
    const { frame, open } = await switching();
    expect(`${frame.switching} ${frame.swaps}`, "while it compiles").toBe("true 0");
    open();
    await settle();
    frame.draw(scene, camera);
    expect(`${frame.switching} ${frame.swaps}`, "after the swap").toBe("false 1");
  });
});

describe("given the WebGPU frame told to keep an upscaled pipeline ready", () => {
  /** A frame that has drawn native twice with the spare's compile held until `open`. */
  async function warmed() {
    const compile = gate();
    const { built, maker } = countingMaker((record) => (record.upscaled ? compile.closed : Promise.resolve()));
    const frame = new GpuFrame(maker);
    frame.warmAhead();
    frame.draw(scene, camera);
    frame.draw(scene, camera);
    await settle();
    return { built, frame, open: compile.open };
  }

  it("when frames are drawn native, then an upscaled pipeline is made at half the canvas and prepared, and draws nothing", async () => {
    const { built, frame } = await warmed();
    frame.draw(scene, camera);
    expect(`${built.map((b) => b.upscaled)} ${built.map((b) => b.renders)} ${built[1]!.fraction} ${frame.switching}`, "built, rendered, spare's fraction, switching").toBe("false,true 3,0 0.5 false");
  });

  it("when upscaling is asked for after it is ready, then it takes over at once and no other pipeline is built", async () => {
    const { built, frame, open } = await warmed();
    open();
    await settle();
    frame.setRender(true, 0.75);
    frame.draw(scene, camera);
    expect(`${built.length} ${built.map((b) => b.renders)} ${built[1]!.fractions} ${frame.swaps}`, "built, rendered, resized, swaps").toBe("2 2,1 0.75 1");
  });

  it("when upscaling is asked for while it still compiles, then the native pipeline draws until it is ready and the swap is dated from then", async () => {
    const { built, frame, open } = await warmed();
    frame.setRender(true, 0.75);
    frame.draw(scene, camera);
    expect(`${built.map((b) => b.renders)} ${frame.switching} ${frame.swaps}`, "asked, not ready").toBe("3,0 true 0");
    open();
    await settle();
    frame.draw(scene, camera);
    expect(`${built.map((b) => b.renders)} ${frame.switching} ${frame.swaps}`, "ready").toBe("3,1 false 1");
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
    expect(built.length, "pipelines built").toBe(1);
    expect(built[0]!.renders, "frames the pipeline drew").toBe(1);
    expect(drawn, "draws by the WebGL renderer").not.toHaveBeenCalled();
    drawn.mockRestore();
  });

  it("when the scale is set across frames, then the pipeline is built native, then once for the upscaled scene, and later fractions resize it", () => {
    const { built, maker } = countingMaker();
    const post = new PostFX(renderer, 1, new GpuFrame(maker));
    post.render(scene, camera, frameSeconds);
    for (const fraction of [0.5, 0.5, 0.75]) {
      post.setRender(true, fraction);
      post.render(scene, camera, frameSeconds);
    }
    expect(built.map((pipeline) => pipeline.upscaled).join(","), "pipelines built").toBe("false,true");
    expect(built[1]!.fractions.join(","), "resized").toBe("0.75");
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
