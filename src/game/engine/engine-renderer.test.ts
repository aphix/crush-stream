import { afterEach, describe, expect, it, vi } from "vitest";
import { element } from "./engine-headless.test-util.ts";
import { openWebGpu } from "./engine-renderer.ts";

/** A browser whose adapter answers and whose device request does as `device` says. */
function stubGpu(device: () => Promise<object>): void {
  vi.stubGlobal("navigator", { gpu: { requestAdapter: async () => ({ info: { description: "Test GPU" }, features: [], requestDevice: device }) } });
}

describe("given a page that asks for WebGPU on a browser whose adapter cannot give a device", () => {
  afterEach(() => vi.unstubAllGlobals());

  // mutation: sed -i 's/device: await adapter.requestDevice({ requiredFeatures: \[...adapter.features\] })/device: {}/' src/game/engine/engine-renderer.ts
  it("when the renderer is opened, then it is null before three sees the canvas, and the page says it draws with WebGL", async () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    stubGpu(() => Promise.reject(new Error("no device")));
    expect(await openWebGpu(element(), "?gpu=webgpu")).toBeNull();
    expect(warn.mock.calls.some(([text]) => String(text).includes("drawing with WebGL")), "said").toBe(true);
    warn.mockRestore();
  });

  it("when the page does not ask for WebGPU, then no adapter is requested (guard)", async () => {
    const requested = vi.fn();
    vi.stubGlobal("navigator", { gpu: { requestAdapter: requested } });
    expect(await openWebGpu(element(), "")).toBeNull();
    expect(requested).not.toHaveBeenCalled();
  });
});
