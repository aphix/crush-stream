import * as THREE from "three";
import { beforeEach, describe, expect, it } from "vitest";
import { element, stubBrowser } from "./engine-headless.test-util.ts";
import { makeRenderer } from "./engine-renderer.ts";

const LOOKED_AT_EACH_FRAME = 1;

/** A canvas whose context writes down, in order, each buffer it is sent and each draw. */
function recordingCanvas(log: string[]): HTMLCanvasElement {
  const canvas = element();
  const context = canvas.getContext("webgl2")!;
  const recorded = new Proxy(context, {
    get: (target, name) => {
      const call: unknown = Reflect.get(target, name);
      if (name !== "bufferSubData" && name !== "drawElements") return call;
      return (...args: unknown[]) => {
        log.push(name);
        return typeof call === "function" ? Reflect.apply(call, target, args) : undefined;
      };
    },
  });
  return Object.assign(canvas, { getContext: () => recorded });
}

/** A box that casts the sun's shadow, and how often its positions were looked at for new data. */
function watchedCaster(): { box: THREE.Mesh; looks: () => number } {
  const box = new THREE.Mesh(new THREE.BoxGeometry(), new THREE.MeshStandardMaterial());
  box.castShadow = true;
  let looks = 0;
  Object.defineProperty(box.geometry.getAttribute("position"), "version", { get: () => (looks++, 0) });
  return { box, looks: () => looks };
}

describe("given the page's renderer and a sunlit scene with one box that casts a shadow", () => {
  let renderer: THREE.WebGLRenderer;
  let scene: THREE.Scene;
  let camera: THREE.PerspectiveCamera;

  beforeEach(() => {
    stubBrowser();
    renderer = makeRenderer(element());
    scene = new THREE.Scene();
    camera = new THREE.PerspectiveCamera();
    camera.position.z = 5;
    const sun = new THREE.DirectionalLight();
    sun.castShadow = true;
    scene.add(sun);
  });

  it("when the scene's own hook moves the box's vertices as each frame starts, as the cars' batches do, then they go up before the shadow is drawn from them, every frame", () => {
    const log: string[] = [];
    const recording = makeRenderer(recordingCanvas(log));
    const box = new THREE.Mesh(new THREE.BoxGeometry(), new THREE.MeshStandardMaterial());
    box.castShadow = true;
    scene.add(box);
    recording.render(scene, camera);
    scene.onBeforeRender = () => (box.geometry.getAttribute("position").needsUpdate = true);
    for (let frame = 1; frame <= 3; frame++) {
      recording.render(new THREE.Scene(), camera);
      log.length = 0;
      recording.render(scene, camera);
      expect(log.join(), `frame ${frame}: the vertices, then the shadow's draw and the box's`).toBe("bufferSubData,drawElements,drawElements");
    }
  });

  it("when the page has lost its context and got it back, then the box's vertices are still looked at once a frame, not once a pass", () => {
    const restored: (() => void)[] = [];
    const canvas = Object.assign(element(), { addEventListener: (name: string, heard: () => void) => void (name === "webglcontextrestored" && restored.push(heard)) });
    const page = makeRenderer(canvas);
    for (const heard of restored) heard();
    const { box, looks } = watchedCaster();
    scene.add(box);
    page.render(scene, camera);
    page.render(new THREE.Scene(), camera);
    const before = looks();
    page.render(scene, camera);
    expect(looks() - before, "looks at the box's vertices in a frame").toBe(LOOKED_AT_EACH_FRAME);
  });

  const cases = [
    { it: "when a frame draws the box and its shadow, then its vertices are looked at for new data once, not once a pass", offCamera: false },
    { it: "when the box stands behind the camera and only its shadow is drawn, then its vertices are still looked at every frame", offCamera: true },
  ];

  for (const testCase of cases) {
    it(testCase.it, () => {
      const { box, looks } = watchedCaster();
      if (testCase.offCamera) camera.lookAt(0, 0, 10);
      scene.add(box);
      renderer.render(scene, camera);
      expect(renderer.info.render.calls, "draws of the first frame: the shadow's, and the box's own when the camera sees it").toBe(testCase.offCamera ? 1 : 2);
      // A frame ends in post passes, each a render of its own.
      renderer.render(new THREE.Scene(), camera);
      const before = looks();
      renderer.render(scene, camera);
      expect(looks() - before, "looks at the box's vertices in the second frame").toBe(LOOKED_AT_EACH_FRAME);
    });
  }
});
