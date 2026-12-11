import { describe, expect, it, vi } from "vitest";
import * as THREE from "three";
import { element, stubBrowser } from "../engine/engine-headless.test-util.ts";
import { GpuFrame, type FramePipeline } from "./gpu-frame.ts";
import { PostFX } from "./engine-post.ts";
import { FRAME_HZ } from "../kernel/constants.ts";

stubBrowser();

type Built = { upscaled: boolean; fraction: number; fractions: number[]; scene: THREE.Scene; renders: number; disposed: boolean };

/** A pipeline maker that counts what it is asked for and what its pipelines were told. */
function countingMaker() {
  const built: Built[] = [];
  const maker = (scene: THREE.Scene, _camera: THREE.Camera, upscaled: boolean, fraction: number): FramePipeline => {
    const record: Built = { upscaled, fraction, fractions: [], scene, renders: 0, disposed: false };
    built.push(record);
    return {
      render: () => void record.renders++,
      setFraction: (next) => void record.fractions.push(next),
      dispose: () => void (record.disposed = true),
    };
  };
  return { built, maker };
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

  // mutation: sed -i 's/    if (this.upscaled === this.builtUpscaled) this.pipeline?.setFraction(next);/    this.pipeline = null;/' src/game/present/gpu-frame.ts
  it("when the upscaled scene is asked at four fractions in a row, then one pipeline was built, at the first, and the live one was resized to each later fraction", () => {
    const { built } = drawAt(true, [0.5, 0.55, 0.6, 0.55, 0.5]);
    expect(built.length, "pipelines built").toBe(1);
    expect(`${built[0]!.fraction} ${built[0]!.renders} ${built[0]!.disposed}`).toBe("0.5 5 false");
    expect(built[0]!.fractions.join(","), "resized in place, once per change").toBe("0.55,0.6,0.55,0.5");
  });

  // mutation: sed -i 's/    if (next === this.fraction) return;/    this.fraction = next;/' src/game/present/gpu-frame.ts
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
