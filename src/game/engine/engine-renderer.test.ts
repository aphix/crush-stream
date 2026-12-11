import { afterEach, describe, expect, it, vi } from "vitest";
import { element } from "./engine-headless.test-util.ts";
import { openWebGpu } from "./engine-renderer.ts";

/** A browser whose adapter answers and whose device request does as `device` says. */
function stubGpu(device: () => Promise<object>): void {
  vi.stubGlobal("navigator", { gpu: { requestAdapter: async () => ({ info: { description: "Test GPU" }, features: [], requestDevice: device }) } });
}

describe("given a page that asks for WebGPU on a browser whose adapter cannot give a device", () => {
  afterEach(() => vi.unstubAllGlobals());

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

/** The options each adapter request carried, on a browser of `platform` whose adapter cannot give a device. */
async function adapterRequests(platform: string): Promise<object[]> {
  const requested: object[] = [];
  vi.stubGlobal("navigator", {
    userAgentData: { platform },
    gpu: {
      requestAdapter: async (options: object) => {
        requested.push(options);
        return { info: { vendor: "nvidia", architecture: "ada", description: "Test GPU" }, features: [], requestDevice: () => Promise.reject(new Error("no device")) };
      },
    },
  });
  await openWebGpu(element(), "?gpu=webgpu");
  return requested;
}

describe("given a page that asks for WebGPU and gets an adapter", () => {
  afterEach(() => {
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  // mutation: sed -i 's/runsOnWindows() ? {} : /false ? {} : /' src/game/engine/engine-renderer.ts
  it("when the browser is Chrome on Windows, then the adapter is asked for with no power preference, since Chrome ignores it and warns", async () => {
    vi.spyOn(console, "warn").mockImplementation(() => {});
    const requests = await adapterRequests("Windows");
    expect(requests, "adapter requests made").toHaveLength(1);
    expect(Object.keys(requests[0]!), "options on Windows").toHaveLength(0);
  });

  it("when the browser is Chrome on Linux, then the adapter is asked for the high-performance GPU", async () => {
    vi.spyOn(console, "warn").mockImplementation(() => {});
    const requests = await adapterRequests("Linux");
    expect(requests, "adapter requests made").toHaveLength(1);
    expect(Reflect.get(requests[0]!, "powerPreference"), "power preference off Windows").toBe("high-performance");
  });

  // mutation: sed -i '/console.info(`WebGPU adapter: /d' src/game/engine/engine-renderer.ts
  it("when the adapter answers, then its vendor, architecture and description are logged once", async () => {
    vi.spyOn(console, "warn").mockImplementation(() => {});
    const info = vi.spyOn(console, "info").mockImplementation(() => {});
    await adapterRequests("Linux");
    const lines = info.mock.calls.map(([text]) => String(text)).filter((text) => text.startsWith("WebGPU adapter:"));
    expect(lines, "adapter lines logged").toHaveLength(1);
    expect(lines[0], "what the line names").toContain('vendor "nvidia", architecture "ada", description "Test GPU"');
    info.mockRestore();
  });
});
