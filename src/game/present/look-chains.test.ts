import { describe, expect, it, vi } from "vitest";
import * as THREE from "three";
import { stubBrowser } from "../engine/engine-headless.test-util.ts";
import { applyCarFinish, applyFinish, finishOn, flipFinish } from "../vehicle/car-finish.ts";
import { drawNextFrame, standInRenderer } from "./gpu-device.test-util.ts";
import { LookChains } from "./look-chains.ts";
import { ParkingScene } from "./parking-scene.ts";

stubBrowser();

/** Quads in `count` car paints whose finish is off, drawn by three's WebGPU renderer with their looks kept; `draw` answers how many shaders that frame built. */
async function paintedCar(count = 1) {
  const { renderer, gpu } = await standInRenderer();
  const nodes = Reflect.get(renderer, "_nodes");
  const shaderBuild = vi.spyOn(nodes, "getForRenderAsync");
  const looks = new LookChains(renderer);
  const paints = Array.from({ length: count }, () => applyFinish(new THREE.MeshStandardMaterial(), "paint"));
  const scene = new ParkingScene();
  const panels = paints.map((paint) => new THREE.Mesh(new THREE.PlaneGeometry(), paint));
  for (const panel of panels) {
    panel.frustumCulled = false;
    scene.add(panel);
  }
  const camera = new THREE.PerspectiveCamera();
  const builds = vi.spyOn(Object(renderer.backend), "createNodeBuilder");
  const draw = (): number => {
    builds.mockClear();
    drawNextFrame(renderer, scene, camera);
    return builds.mock.calls.length;
  };
  const into = { target: renderer.getRenderTarget()!, mrt: null };
  /** From this call on, which panels' geometry is made ready for the GPU, by their place in `panels`. */
  const watchGeometry = (): (() => string) => {
    const updates = vi.spyOn(Reflect.get(renderer, "_geometries"), "updateForRender");
    return () => updates.mock.calls.map(([drawn]) => panels.findIndex((panel) => panel === Object(drawn).object)).join();
  };
  /** Panel `at` is thrown away as a car's is: out of the scene, its geometry freed, its paint kept for the cars that share it. */
  const discard = (at: number): void => {
    scene.remove(panels[at]!);
    panels[at]!.geometry.dispose();
  };
  return { renderer, gpu, looks, paints, panels, scene, camera, into, draw, shaderBuild, watchGeometry, discard };
}

/** A clock on which every look at the time is 10 ms after the last, so each stretch of building is over after one material. */
function stubSlowClock(): void {
  let now = 0;
  vi.spyOn(performance, "now").mockImplementation(() => (now += 10));
}

describe("given a car paint drawn by WebGPU with its finish off", () => {
  it("when the finish goes on, off and on again, then only its first time on builds a shader", async () => {
    const { scene, draw } = await paintedCar();
    expect(draw(), "control: the first frame builds the paint").toBe(1);
    const built = [true, false, true].map((on) => {
      applyCarFinish(scene, on);
      return draw();
    });
    expect(built.join(), "shaders built by each switch").toBe("1,0,0");
  });

  it("when its roughness changes while the finish is on, then the draw with the finish off again reads the new one (guard)", async () => {
    const { gpu, paints, scene, draw } = await paintedCar();
    const reads = (value: number): boolean => gpu.drawn.at(-1)!.split("|").some((held) => new Float32Array(Uint8Array.from(Buffer.from(held, "base64")).buffer).includes(value));
    draw();
    applyCarFinish(scene, true);
    draw();
    paints[0]!.roughness = 0.3125;
    draw();
    expect(reads(0.3125), "control: read with the finish on").toBe(true);
    applyCarFinish(scene, false);
    draw();
    expect(reads(0.3125), "read with the finish off again").toBe(true);
  });
});

describe("given two car paints whose finished look is built beside the plain one they are drawn in", () => {
  it("when frames are drawn between the two, then both paints are plain in them, and the switch to the finish builds nothing", async () => {
    const { gpu, looks, paints, scene, into, draw } = await paintedCar(2);
    draw();
    stubSlowClock();
    const between: string[] = [];
    await looks.buildOthers(scene, into, flipFinish, async () => {
      between.push(`${paints.map(finishOn)} built ${draw()}`);
      return true;
    });
    expect(between.join(" / "), "the finishes and the shaders built in each frame between").toBe("false,false built 0 / false,false built 0");
    applyCarFinish(scene, true);
    gpu.forget();
    expect(draw(), "shaders built by the switch").toBe(0);
    expect(gpu.drawn.length, "paints drawn").toBe(2);
  });

  it("when the looks are asked for again, then a paint that has not changed is left alone and one that has is built again", async () => {
    const { looks, paints, scene, into, draw } = await paintedCar(2);
    draw();
    const asked: THREE.Material[] = [];
    const build = (): Promise<void> =>
      looks.buildOthers(
        scene,
        into,
        (material) => {
          asked.push(material);
          return flipFinish(material);
        },
        () => Promise.resolve(true),
      );
    await build();
    expect(asked.length, "control: paints built the first time").toBe(2);
    asked.length = 0;
    draw();
    await build();
    expect(asked.length, "paints built the second time").toBe(0);
    paints[1]!.needsUpdate = true;
    draw();
    await build();
    expect(asked.map((material) => paints.findIndex((paint) => paint === material)).join(), "the paint built after it changed").toBe("1");
  });

  it("when a car was thrown away before the warm-up, then its freed geometry is not sent again", async () => {
    const { looks, scene, into, draw, watchGeometry, discard } = await paintedCar(2);
    draw();
    discard(0);
    applyCarFinish(scene, true);
    draw();
    const updated = watchGeometry();
    await looks.buildOthers(scene, into, flipFinish, () => Promise.resolve(true));
    expect(updated(), "panels whose geometry was made ready").toBe("1");
  });

  it("when a car is thrown away between two stretches of the warm-up, then its freed geometry is not sent again", async () => {
    const { looks, scene, into, draw, watchGeometry, discard } = await paintedCar(2);
    draw();
    stubSlowClock();
    const updated = watchGeometry();
    await looks.buildOthers(scene, into, flipFinish, async () => {
      if (scene.children.length === 2) discard(1);
      return true;
    });
    expect(updated(), "panels whose geometry was made ready").toBe("0");
  });

  it("when a car is hidden and parked out of the graph, then its other look is still built (guard)", async () => {
    const { looks, panels, scene, into, draw, watchGeometry } = await paintedCar(2);
    draw();
    panels[1]!.visible = false;
    scene.sync(true);
    expect(panels[1]!.parent, "control: parked").toBeNull();
    const updated = watchGeometry();
    await looks.buildOthers(scene, into, flipFinish, () => Promise.resolve(true));
    expect(updated(), "panels whose geometry was made ready").toBe("0,1");
  });

  it("when a step says to stop, then no further paint is built", async () => {
    const { looks, paints, scene, into, draw } = await paintedCar(2);
    draw();
    stubSlowClock();
    let asked = 0;
    await looks.buildOthers(
      scene,
      into,
      (material) => {
        asked++;
        return flipFinish(material);
      },
      () => Promise.resolve(false),
    );
    expect(asked, "paints built").toBe(1);
    expect(paints.some(finishOn), "a finish left on").toBe(false);
  });
});

describe("given a car paint compiled by three a stage at a time", () => {
  it("when its shader is built while three's 8 ms are long over, then the page gets no turn before the shader is whole: a tier switched there would leave one half of each look", async () => {
    const { renderer, scene, camera, shaderBuild } = await paintedCar();
    stubSlowClock();
    const compiled = renderer.compileAsync(scene, camera);
    expect(shaderBuild, "control: the shader is being built").toHaveBeenCalledTimes(1);
    let turned = false;
    setImmediate(() => void (turned = true));
    await shaderBuild.mock.results[0]!.value;
    expect(turned, "the page had a turn").toBe(false);
    await compiled;
  });
});
