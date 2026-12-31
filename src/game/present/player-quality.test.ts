import { describe, expect, it } from "vitest";
import * as THREE from "three";
import { autoScaleRungs, PlayerQuality, RENDER_SCALES, SHADOW_LEVELS } from "./player-quality.ts";

type Host = ConstructorParameters<typeof PlayerQuality>[0];

/** The pixel ratio a three renderer starts at, before the quality knobs set it. */
const RENDERER_START_RATIO = 1;

/** A booted page: the quality knobs, the real camera and scene they act on, and what they sent the stage (shadow map edges), the car detail (reaches) and the post chain (resizes). */
interface Page {
  quality: PlayerQuality;
  camera: THREE.PerspectiveCamera;
  scene: THREE.Scene;
  sent: { maps: number[]; reaches: number[]; postSizes: number; renders: string[]; preparing: boolean };
}

/** A page on `deviceRatio` drawn by WebGPU (`upscales`) or WebGL: a real camera (far 180 m), scene and exponential fog (0.008) as the sandbox has them; the renderer, stage, car detail and post chain only record. */
function boot(deviceRatio: number, upscales = false): Page {
  let ratio = RENDERER_START_RATIO;
  const camera = new THREE.PerspectiveCamera(50, 1, 0.1, 180);
  const scene = new THREE.Scene();
  scene.fog = new THREE.FogExp2(0, 0.008);
  const sent = { maps: [] as number[], reaches: [] as number[], postSizes: 0, renders: [] as string[], preparing: false };
  const host: Host = {
    renderer: {
      getPixelRatio: () => ratio,
      setPixelRatio: (next) => {
        ratio = next;
      },
    },
    camera,
    scene,
    stage: { setShadowLevel: (level) => void sent.maps.push(level.map) },
    detail: { setReach: (reach) => void sent.reaches.push(reach) },
    post: { isWashed: false, setSize: () => void sent.postSizes++, setRender: (upscaled, fraction) => void sent.renders.push(`${upscaled ? "up" : "native"} ${Math.round(fraction * 1000) / 1000} canvas ${ratio}`), get preparing() { return sent.preparing; } },
    upscales,
  };
  return { quality: new PlayerQuality(host, deviceRatio), camera, scene, sent };
}

/** The far plane (m) and the fog's density the view is drawn with. */
const viewReads = ({ camera, scene }: Page): string => `${camera.far} ${(scene.fog as THREE.FogExp2).density}`;

const bootCases = [
  { it: "when the device's pixel ratio is 2, then it draws at 1.5", deviceRatio: 2, expected: "1.5" },
  { it: "when the device's pixel ratio is 1, then it draws at 1", deviceRatio: 1, expected: "1" },
  { it: "when the device's pixel ratio is 1.25, then it draws at 1.25: never above the screen's own", deviceRatio: 1.25, expected: "1.25" },
  { it: "when the device's pixel ratio is 3, then it draws at 1.5: Auto's top rung", deviceRatio: 3, expected: "1.5" },
] as const;

describe("given a page booting on Auto", () => {
  for (const testCase of bootCases) {
    it(testCase.it, () => {
      expect(String(boot(testCase.deviceRatio).quality.pixelRatio)).toBe(testCase.expected);
    });
  }
});

describe("given a desktop at pixel ratio 1", () => {
  it("when the player picks 2 and then Auto, then it draws at 2 with the post targets resized once, then at 1 again", () => {
    const { quality, sent } = boot(1);
    quality.setScale("2");
    expect(`${quality.pixelRatio} ${sent.postSizes}`, "picked 2").toBe("2 1");
    quality.setScale("auto");
    expect(`${quality.pixelRatio} ${sent.postSizes}`, "back to Auto").toBe("1 2");
  });
});

describe("given the sandbox (180 m, fog 0.008)", () => {
  it("when Draw distance goes to max, a course authored at 900 m / 0.0035 loads, and Draw distance goes back to auto, then the view reads 360/0.004, 1800/0.00175, 900/0.0035 and the car detail's reach 2 then 1", () => {
    const page = boot(1);
    page.quality.setDraw("max");
    expect(viewReads(page), "the sandbox at max").toBe("360 0.004");
    // A course's load: its own fog stands in the scene, then its far plane and fog density are authored.
    page.scene.fog = new THREE.FogExp2(0, 0.0035);
    page.quality.view.author(900, 0.0035);
    expect(viewReads(page), "the course at max").toBe("1800 0.00175");
    page.quality.setDraw("auto");
    expect(viewReads(page), "the course at auto").toBe("900 0.0035");
    expect(page.sent.reaches.join(","), "the car detail's reach").toBe("2,1");
  });
});

describe("given the page's URL pinned draw max", () => {
  it("when this browser's saved knobs say far / 1.5 / high, then draw stays max and the other two take the saved values; and when the player picks far and the saved knobs then say auto, then draw follows them: the pick cleared the pin", () => {
    const { quality } = boot(1);
    quality.pinFromPage("max", null, null);
    quality.setSaved("far", "1.5", "high");
    expect(`${quality.draw} ${quality.scale} ${quality.shadow} | ${quality.pinnedKnobs}`, "the pin holds draw").toBe("max 1.5 high | draw");
    quality.setDraw("far");
    quality.setSaved("auto", "auto", "auto");
    expect(`${quality.draw}|${quality.pinnedKnobs}`, "the pick cleared the pin").toBe("auto|");
  });
});

describe("given the URL arms max / 2 / max", () => {
  it("when Auto starts over (a bench step's fresh page), then the arms stay and it still draws at 2", () => {
    const { quality } = boot(2);
    quality.pinFromPage("max", "2", "max");
    quality.restartAuto();
    expect(`${quality.draw} ${quality.scale} ${quality.shadow} | ${quality.pinnedKnobs} | ${quality.pixelRatio}`).toBe("max 2 max | draw scale shadow | 2");
  });
});

const LADDER_CASES = [
  { scale: "0.25", webgl: "native 1 canvas 0.25", webgpu: "up 0.25 canvas 1" },
  { scale: "0.33", webgl: "native 1 canvas 0.33", webgpu: "up 0.33 canvas 1" },
  { scale: "0.5", webgl: "native 1 canvas 0.5", webgpu: "up 0.5 canvas 1" },
  { scale: "0.75", webgl: "native 1 canvas 0.75", webgpu: "up 0.75 canvas 1" },
  { scale: "1", webgl: "native 1 canvas 1", webgpu: "native 1 canvas 1" },
  { scale: "1.5", webgl: "native 1 canvas 1.5", webgpu: "native 1 canvas 1.5" },
  { scale: "2", webgl: "native 1 canvas 2", webgpu: "native 1 canvas 2" },
] as const;

describe("given each Scale rung on each renderer", () => {
  it("when it is picked on WebGPU, then under 1 the scene is upscaled from that share of a canvas of ratio 1, and from 1 up it is drawn natively at that canvas ratio", () => {
    for (const { scale, webgpu } of LADDER_CASES) {
      const { quality, sent } = boot(2.6, true);
      quality.setScale(scale);
      expect(sent.renders.at(-1), `scale ${scale}`).toBe(webgpu);
      expect(quality.pixelRatio, `scale ${scale} reads as itself`).toBe(Number(scale));
    }
  });

  it("when it is picked on WebGL, then the drawing buffer takes that ratio and the upscaler is never asked for", () => {
    for (const { scale, webgl } of LADDER_CASES) {
      const { quality, sent } = boot(2.6, false);
      quality.setScale(scale);
      expect(sent.renders.at(-1), `scale ${scale}`).toBe(webgl);
      expect(sent.renders.every((made) => made.startsWith("native")), `scale ${scale}: ${sent.renders.join("; ")}`).toBe(true);
    }
  });

  it("when the picks are listed, then they are Auto and the eight rungs of the owner's ladder, and an old saved value still loads", () => {
    expect(RENDER_SCALES.join(",")).toBe("auto,0.25,0.33,0.5,0.75,1,1.5,2");
    const { quality } = boot(1);
    quality.setSaved("auto", "1.5", "auto");
    expect(quality.scale).toBe("1.5");
  });

  it("when Auto starts on WebGPU on a phone of pixel ratio 2.6, then the canvas is at 1.5 and the scene is drawn natively at it, until Auto lowers the scale", () => {
    expect(boot(2.6, true).sent.renders.at(-1)).toBe("native 1 canvas 1.5");
  });
});

describe("given Auto's ladder", () => {
  it("when it is built for a desktop and a phone, then it runs from the screen's own ratio (at most 1.5) to 0.25 in steps finer than 0.25", () => {
    for (const [deviceRatio, top] of [[1, 1], [2.6, 1.5]] as const) {
      const rungs = autoScaleRungs(deviceRatio, true);
      expect(`${rungs[0]} ${rungs.at(-1)}`, `device ${deviceRatio}`).toBe(`${top} 0.25`);
      expect(rungs.length, "rungs").toBeGreaterThan(top === 1 ? 15 : 20);
      for (let at = 1; at < rungs.length; at++) expect(rungs[at - 1]! - rungs[at]!, `step ${at}`).toBeLessThan(0.25);
      // Every step, the last onto the floor included, is at least half the ladder's ratio (1.08): no sliver the governor would gain nothing from.
      for (let at = 1; at < rungs.length; at++) expect(rungs[at - 1]! / rungs[at]!, `ratio of step ${at}`).toBeGreaterThan(1.03);
    }
  });

  it("when it is built for WebGL, then it is the three rungs it always had: 1.5, 1.25 and 1 on a phone, 1 alone on a desktop, the screen's own ratio where that is under 1", () => {
    expect(autoScaleRungs(2.6, false), "phone").toEqual([1.5, 1.25, 1]);
    expect(autoScaleRungs(1.3, false), "a scaled laptop screen").toEqual([1.3, 1.25, 1]);
    expect(autoScaleRungs(1, false), "desktop").toEqual([1]);
    expect(autoScaleRungs(0.8, false), "a zoomed-out page").toEqual([0.8]);
  });
});

/** GPU cost of a frame at scale s (ms): 28 ms at 1×, the fill cost going with s². */
const gpuAt = (scale: number): number => 28 * scale * scale;

/** Runs Auto for `seconds` on `quality` with frames costing `gpuMs(scale)` of GPU and `workMs` on the main thread (no GPU timer when `timer` is false); the number of times the scale changed. */
function runAuto(quality: PlayerQuality, seconds: number, gpuMs: (scale: number) => number, workMs: number, timer = true): number {
  let changes = 0;
  for (let t = 0; t < seconds * 1000; ) {
    const gpu = gpuMs(quality.pixelRatio);
    const wall = Math.max(1000 / 60, gpu, workMs);
    t += wall;
    if (quality.govern(wall, workMs, workMs, timer ? gpu : -1, true, true)) changes++;
  }
  return changes;
}

describe("given a WebGL page on a device of pixel ratio 2 in a match, whose player picked nothing", () => {
  /** Every ratio Auto steps to in 60 s of frames `ms` long, 4 ms of it the main thread's, `gpuMs` the timer's reading (-1: no timer). */
  const steps = (quality: PlayerQuality, ms: number, gpuMs: number, tierAuto = true): string => {
    const ratios: number[] = [];
    for (let t = 0; t < 60_000; t += ms) if (quality.govern(ms, 4, 4, gpuMs, true, tierAuto)) ratios.push(quality.pixelRatio);
    return ratios.join(",");
  };

  it("when it is GPU-bound (25 ms frames, no GPU timer) and Render scale is Auto, then it steps 1.5 → 1.25 → 1; when it is picked at 1.5, then it never moves", () => {
    const auto = boot(2).quality;
    expect(steps(auto, 25, -1), "Auto walks down its rungs").toBe("1.25,1");
    const picked = boot(2).quality;
    picked.setScale("1.5");
    expect(steps(picked, 25, -1), "the picked scale never moves").toBe("");
    expect(String(picked.pixelRatio), "and it is still 1.5").toBe("1.5");
  });

  it("when it holds 60 fps, by a GPU of 15 ms, with no timer to tell, or at 90 fps on a faster screen, then the scale never moves and the canvas is sized once", () => {
    for (const [what, ms, gpuMs] of [["a full GPU", 1000 / 60, 15], ["no timer", 1000 / 60, -1], ["90 fps", 1000 / 90, 1000 / 90]] as const) {
      const { quality, sent } = boot(2);
      expect(steps(quality, ms, gpuMs), what).toBe("");
      expect(sent.postSizes, `${what}: sizes`).toBe(1);
    }
  });

  it("when he has picked the FX tier by hand, then Auto scale stays where it is on WebGL and still moves on WebGPU", () => {
    expect(steps(boot(2).quality, 25, -1, false), "WebGL").toBe("");
    expect(steps(boot(2, true).quality, 25, 21, false), "WebGPU").not.toBe("");
  });
});

describe("given Auto in a match on a screen of pixel ratio 2.6 whose GPU takes 63 ms a frame at the top scale", () => {
  it("when Auto has scanned and settled on WebGPU, then the canvas never leaves 1.5 and the scene is drawn small and upscaled at a scale that holds 60 fps", () => {
    const { quality, sent } = boot(2.6, true);
    expect(runAuto(quality, 120, gpuAt, 4), "changes").toBeGreaterThan(3);
    expect(sent.renders.every((made) => made.endsWith("canvas 1.5")), "canvas ratios").toBe(true);
    expect(sent.postSizes, "the post chain was sized once, for the first canvas").toBe(1);
    const [kind, fraction] = sent.renders.at(-1)!.split(" ");
    expect(kind, "upscaled").toBe("up");
    expect(Number(fraction), "the scene's share of the canvas").toBeCloseTo(quality.pixelRatio / 1.5, 2);
    expect(gpuAt(quality.pixelRatio), "frame cost at the settled scale (ms)").toBeLessThanOrEqual(1000 / 60 + 1);
  });

  it("when it does the same on WebGL, then the drawing buffer itself takes each scale, with no upscaler, and never goes under native though that GPU still misses 60 fps there", () => {
    const { quality, sent } = boot(2.6, false);
    expect(runAuto(quality, 120, gpuAt, 4), "changes").toBeGreaterThan(1);
    expect(sent.renders.every((made) => made.startsWith("native 1")), "never upscaled").toBe(true);
    expect(Math.min(...sent.renders.map((made) => Number(made.split(" ").at(-1)))), "the lowest canvas ratio Auto drew at").toBe(1);
    expect(sent.renders.at(-1), "the canvas is the scale, and it settled on native").toBe("native 1 canvas 1");
  });

  it("when the upscaler it first asks for takes 20 s to be made and native frames are drawn meanwhile, then Auto waits for it and settles where it would have", () => {
    const { quality, sent } = boot(2.6, true);
    const at = boot(2.6, true).quality;
    runAuto(at, 120, gpuAt, 4);
    for (let t = 0; t < 60_000 && !sent.renders.at(-1)!.startsWith("up"); t += 63) quality.govern(63, 4, 4, 63, true, true);
    const asked = quality.pixelRatio;
    expect(asked, "control: it asked for the upscaler").toBeLessThan(1.5);
    sent.preparing = true;
    expect(runAuto(quality, 20, () => 63, 4), "changes while it is made").toBe(0);
    expect(quality.pixelRatio).toBe(asked);
    sent.preparing = false;
    runAuto(quality, 120, gpuAt, 4);
    expect(quality.pixelRatio).toBe(at.pixelRatio);
  });

  it("when the main thread is the limit instead (22 ms of work, a GPU of 3 ms or no timer), then Auto never lowers the scale", () => {
    for (const timer of [true, false]) {
      const quality = boot(2.6, true).quality;
      expect(runAuto(quality, 60, () => 3, 22, timer), `timer ${timer}: changes`).toBe(0);
      expect(quality.pixelRatio).toBe(1.5);
    }
  });
});

describe("given a stage whose shadows the knob sets", () => {
  it("when Shadows go high then max then auto, then the stage gets 2048, 4096, 1024", () => {
    const { quality, sent } = boot(1);
    expect(sent.maps.join(","), "the constructor leaves the stage's shadows as built").toBe("");
    quality.setShadow("high");
    quality.setShadow("max");
    quality.setShadow("auto");
    expect(sent.maps.join(",")).toBe("2048,4096,1024");
  });
});

describe("given the shadow levels", () => {
  it("when the phone level is read, then it is a 512 map, an 18 m box and a 28 m reach, under Auto's", () => {
    expect(SHADOW_LEVELS.phone).toEqual({ map: 512, half: 18, reach: 28 });
  });
});
