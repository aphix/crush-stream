import { describe, expect, it } from "vitest";
import { buildAfterFailure, buildAfterLoss, buildOn, FIRST_BUILD, RENDERER, rendererNamed, WEBGPU_REFUSED } from "./renderer-kind.ts";

/** The page's build once it draws with WebGPU. */
const ON_WEBGPU = buildOn(FIRST_BUILD, RENDERER.webgpu);

describe("given the text an address or this browser's storage holds for the renderer", () => {
  const testCases = [
    { it: "it is webgpu, then WebGPU is named", text: "webgpu", expected: "webgpu" },
    { it: "it is webgl, then WebGL is named", text: "webgl", expected: "webgl" },
    { it: "it is anything else, then none is named", text: "metal", expected: null },
    { it: "there is none, then none is named", text: null, expected: null },
  ] as const;
  for (const testCase of testCases) {
    it(`when ${testCase.it}`, () => {
      expect(rendererNamed(testCase.text), "the renderer named").toBe(testCase.expected);
    });
  }
});

describe("given a page that draws with WebGPU", () => {
  it("when its device is lost, then it builds WebGPU again on a new canvas; when it is lost again, then WebGPU is out for the visit and the reason says so", () => {
    const once = buildAfterLoss(ON_WEBGPU, true);
    expect(once.asked, "asked for after the first loss").toBe(RENDERER.webgpu);
    expect(once.refused, "refused after the first loss").toBeNull();
    expect(once.turn, "the canvas after the first loss").toBe(ON_WEBGPU.turn + 1);
    const twice = buildAfterLoss(once, true);
    expect(twice.refused, "refused after the second loss").toBe(WEBGPU_REFUSED.lost);
    expect(twice.turn, "the canvas after the second loss").toBe(once.turn + 1);
  });

  it("when its boot throws, the first or the one after a lost device, then the next try is WebGL's, on a new canvas", () => {
    for (const build of [ON_WEBGPU, buildAfterLoss(ON_WEBGPU, true)]) {
      const next = buildAfterFailure(build);
      expect(next?.refused, `why WebGPU is out after ${build.losses} losses`).toBe(WEBGPU_REFUSED.failed);
      expect(next?.turn, `the canvas after ${build.losses} losses`).toBe(build.turn + 1);
    }
  });
});

describe("given a page whose boot threw while WebGL drew", () => {
  it("when it never asked for WebGPU, or had already fallen back from it, then there is no other try and the error shows", () => {
    expect(buildAfterFailure(buildOn(FIRST_BUILD, RENDERER.webgl)), "a WebGL page").toBeNull();
    expect(buildAfterFailure(buildAfterLoss(buildAfterLoss(ON_WEBGPU, true), true)), "a page already on WebGL").toBeNull();
  });
});
