import { describe, expect, it, vi } from "vitest";
import * as THREE from "three";
import { element, stubBrowser } from "../engine/engine-headless.test-util.ts";
import { GpuFrame, type FramePipeline } from "./gpu-frame.ts";
import { PostFX } from "./engine-post.ts";
import { FRAME_HZ } from "../kernel/constants.ts";

stubBrowser();

/** A pipeline maker that counts what it is asked for and what its pipelines were told. */
function countingMaker() {
  const built: { ratio: number; scene: THREE.Scene; renders: number; disposed: boolean }[] = [];
  const maker = (scene: THREE.Scene, _camera: THREE.Camera, ratio: number): FramePipeline => {
    const record = { ratio, scene, renders: 0, disposed: false };
    built.push(record);
    return {
      render: () => void record.renders++,
      dispose: () => void (record.disposed = true),
    };
  };
  return { built, maker };
}

const scene = new THREE.Scene();
const camera = new THREE.PerspectiveCamera();

describe("given the WebGPU frame drawing a scene every frame", () => {
  it("when ten frames are drawn at one ratio, then the pipeline was built once and drew all ten", () => {
    const { built, maker } = countingMaker();
    const frame = new GpuFrame(maker);
    for (let drawn = 0; drawn < 10; drawn++) frame.draw(scene, camera);
    expect(built.length, "pipelines built").toBe(1);
    expect(built[0]!.renders, "frames the pipeline drew").toBe(10);
    expect(built[0]!.ratio, "its ratio before any is asked: no upscale").toBe(1);
  });

  it("when the same ratio is asked again and again between frames, then no pipeline is rebuilt", () => {
    const { built, maker } = countingMaker();
    const frame = new GpuFrame(maker);
    frame.setUpscale(2);
    frame.draw(scene, camera);
    for (let drawn = 0; drawn < 5; drawn++) {
      frame.setUpscale(2);
      frame.draw(scene, camera);
    }
    expect(built.length, "pipelines built").toBe(1);
    expect(built[0]!.ratio, "its ratio").toBe(2);
    expect(built[0]!.renders, "frames drawn").toBe(6);
  });

  it("when the ratio changes, then the next frame is drawn by a new pipeline at that ratio and the old one is let go", () => {
    const { built, maker } = countingMaker();
    const frame = new GpuFrame(maker);
    frame.setUpscale(2);
    frame.draw(scene, camera);
    frame.setUpscale(3);
    frame.draw(scene, camera);
    expect(built.map((pipeline) => pipeline.ratio).join(","), "ratios built, in order").toBe("2,3");
    expect(built[0]!.disposed, "the first pipeline is let go").toBe(true);
    expect(built[1]!.disposed, "the second is kept").toBe(false);
    expect(built[1]!.renders, "the second drew the frame").toBe(1);
  });

  it("when the ratio is asked past either end, then it is held to 1 (no upscale) and to 5", () => {
    const { built, maker } = countingMaker();
    const frame = new GpuFrame(maker);
    frame.setUpscale(9);
    frame.draw(scene, camera);
    frame.setUpscale(0.2);
    frame.draw(scene, camera);
    expect(built.map((pipeline) => pipeline.ratio).join(","), "ratios built").toBe("5,1");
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

  it("when the upscale ratio is set twice to 2 and once to 3 across frames, then the pipeline was built for 1, 2 and 3 only", () => {
    const { built, maker } = countingMaker();
    const post = new PostFX(renderer, 1, new GpuFrame(maker));
    post.render(scene, camera, frameSeconds);
    post.setUpscale(2);
    post.render(scene, camera, frameSeconds);
    post.setUpscale(2);
    post.render(scene, camera, frameSeconds);
    post.setUpscale(3);
    post.render(scene, camera, frameSeconds);
    expect(built.map((pipeline) => pipeline.ratio).join(","), "ratios built").toBe("1,2,3");
  });

  it("when the page draws with WebGL and the ratio is set, then nothing happens and the renderer draws the frame", () => {
    const post = new PostFX(renderer, 1);
    const drawn = vi.spyOn(renderer, "render").mockImplementation(() => {});
    post.setUpscale(2);
    post.render(scene, camera, frameSeconds);
    expect(drawn, "draws by the WebGL renderer").toHaveBeenCalledTimes(1);
    drawn.mockRestore();
  });
});
