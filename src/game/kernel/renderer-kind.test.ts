import { describe, expect, it } from "vitest";
import * as rendererKind from "./renderer-kind.ts";
import { drawsWithWebGpuAfter, lossesAfterFailedBoot, pickRendererKind } from "./renderer-kind.ts";

const kindCases = [
  { it: "when the page asks for webgpu and an adapter answers, then the frame is drawn by WebGPU", search: "?gpu=webgpu", hasAdapter: true, expected: "webgpu" },
  { it: "when the page asks for webgpu and no adapter answers, then the frame is drawn by WebGL", search: "?gpu=webgpu", hasAdapter: false, expected: "webgl" },
  { it: "when the page does not ask for webgpu but an adapter answers, then the frame is drawn by WebGL", search: "", hasAdapter: true, expected: "webgl" },
  { it: "when the page asks for another value, then the frame is drawn by WebGL", search: "?gpu=webgl", hasAdapter: true, expected: "webgl" },
  { it: "when webgpu is asked among other knobs, then the frame is drawn by WebGPU", search: "?draw=far&gpu=webgpu&scale=0.5", hasAdapter: true, expected: "webgpu" },
] as const;

describe("given a page's address and whether the browser gave a WebGPU adapter", () => {
  for (const testCase of kindCases) {
    it(testCase.it, () => {
      expect(pickRendererKind(testCase.search, testCase.hasAdapter), "renderer kind").toBe(testCase.expected);
    });
  }
});

describe("given the page's address with the old upscale value", () => {
  it("when it asks ?up=2 on WebGPU, then the renderer kind is unchanged and the module has no upscale reading left", () => {
    expect(pickRendererKind("?gpu=webgpu&up=2", true)).toBe("webgpu");
    expect(Object.keys(rendererKind).filter((name) => /up(scale)?/i.test(name) && name !== "pickRendererKind").length).toBe(0);
  });
});

describe("given a page whose WebGPU device has been lost", () => {
  it("when it was lost the first time, then the page builds WebGPU again on a new device; when it is lost again, then it draws with WebGL", () => {
    expect([0, 1, 2, 3].map((losses) => drawsWithWebGpuAfter(losses))).toEqual([true, true, false, false]);
  });
});

describe("given a page whose boot threw", () => {
  it("when the boot was WebGPU's (the first, or the rebuild after a lost device), then the next try draws with WebGL", () => {
    for (const losses of [0, 1]) {
      const next = lossesAfterFailedBoot("?gpu=webgpu", losses);
      expect(next, `after ${losses} losses`).not.toBeNull();
      expect(drawsWithWebGpuAfter(next ?? 0), `after ${losses} losses, the next try is WebGPU`).toBe(false);
    }
  });

  it("when the boot was WebGL's (the page never asked for WebGPU, or it had already fallen back), then there is no other try", () => {
    expect(lossesAfterFailedBoot("", 0), "a WebGL page").toBeNull();
    expect(lossesAfterFailedBoot("?gpu=webgpu", 2), "a WebGPU page already on WebGL").toBeNull();
  });
});
