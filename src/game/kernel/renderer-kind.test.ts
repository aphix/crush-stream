import { describe, expect, it } from "vitest";
import { pickRendererKind, upscaleRatioOf } from "./renderer-kind.ts";

const kindCases = [
  { it: "when the page asks for webgpu and an adapter answers, then the frame is drawn by WebGPU", search: "?gpu=webgpu", hasAdapter: true, expected: "webgpu" },
  { it: "when the page asks for webgpu and no adapter answers, then the frame is drawn by WebGL", search: "?gpu=webgpu", hasAdapter: false, expected: "webgl" },
  { it: "when the page does not ask for webgpu but an adapter answers, then the frame is drawn by WebGL", search: "", hasAdapter: true, expected: "webgl" },
  { it: "when the page asks for another value, then the frame is drawn by WebGL", search: "?gpu=webgl", hasAdapter: true, expected: "webgl" },
  { it: "when webgpu is asked among other knobs, then the frame is drawn by WebGPU", search: "?draw=far&gpu=webgpu&up=2", hasAdapter: true, expected: "webgpu" },
] as const;

describe("given a page's address and whether the browser gave a WebGPU adapter", () => {
  for (const testCase of kindCases) {
    it(testCase.it, () => {
      expect(pickRendererKind(testCase.search, testCase.hasAdapter), "renderer kind").toBe(testCase.expected);
    });
  }
});

const ratioCases = [
  { it: "when no ratio is asked, then the upscale is off", search: "", expected: 1 },
  { it: "when the ratio is 2, then the upscale ratio is 2", search: "?up=2", expected: 2 },
  { it: "when the ratio is above 5, then it is held to 5", search: "?up=9", expected: 5 },
  { it: "when the ratio is below 1, then the upscale is off", search: "?up=0.5", expected: 1 },
  { it: "when the ratio is not a number, then the upscale is off", search: "?up=lots", expected: 1 },
] as const;

describe("given a page's upscale ratio knob", () => {
  for (const testCase of ratioCases) {
    it(testCase.it, () => {
      expect(upscaleRatioOf(testCase.search), "upscale ratio").toBe(testCase.expected);
    });
  }
});
