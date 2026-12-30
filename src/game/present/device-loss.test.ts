import { describe, expect, it, vi } from "vitest";
import { element, stubBrowser } from "../engine/engine-headless.test-util.ts";
import { standInDevice } from "./gpu-device.test-util.ts";
import type { DeviceLoss } from "./gpu-frame.ts";
import { GpuTrail } from "./gpu-trail.ts";
import { bootWebGpu, watchDeviceLoss } from "./webgpu-boot.ts";
import { shaderRenderer } from "./wgsl-build.test-util.ts";

stubBrowser();

/** What three hands its renderer when the browser reports a lost device. */
const lost = (message: string, reason: string | null) => ({ api: "WebGPU" as const, message, reason, originalEvent: undefined });

describe("given the game's own boot on a device it asked for", () => {
  it("when the device is lost before the WebGPU code is loaded, then the page, which can only ask once its engine stands, is told as soon as it asks", async () => {
    const warned = vi.spyOn(console, "warn").mockImplementation(() => {});
    const device = Object.assign(standInDevice(), { lost: Promise.resolve({ message: "the tab slept", reason: "unknown" }) });
    const boot = await bootWebGpu(element(), { name: "stand-in", device, trail: new GpuTrail("stand-in") });
    const heard: DeviceLoss[] = [];
    boot.onLost((loss) => heard.push(loss));
    expect(heard.map((loss) => `${loss.reason}: ${loss.message}`), "heard").toEqual(["unknown: the tab slept"]);
    await boot.dispose();
    warned.mockRestore();
  });

  it("when it is disposed, twice, then three's renderer is freed first, the device is destroyed once, and the window holds its cost reader no more", async () => {
    const warned = vi.spyOn(console, "warn").mockImplementation(() => {});
    const device = standInDevice();
    const boot = await bootWebGpu(element(), { name: "stand-in", device, trail: new GpuTrail("stand-in") });
    expect(Reflect.has(window, "__crushGpuCost"), "control: the reader is up").toBe(true);
    let destroyedAtFree = -1;
    const free = boot.renderer.dispose.bind(boot.renderer);
    vi.spyOn(boot.renderer, "dispose").mockImplementation(async () => {
      destroyedAtFree = device.destroyed;
      await free();
    });
    const heard = vi.fn();
    boot.onLost(heard);
    await Promise.all([boot.dispose(), boot.dispose()]);
    boot.renderer.onDeviceLost(lost("destroyed", "destroyed"));
    expect(heard, "the page, told of a renderer it has let go").not.toHaveBeenCalled();
    expect([destroyedAtFree, device.destroyed], "destroyed as three frees, and after").toEqual([0, 1]);
    expect(Reflect.has(window, "__crushGpuCost"), "the reader").toBe(false);
    warned.mockRestore();
  });

  it("when a second boot has put its own cost reader up, then disposing the first leaves it there", async () => {
    const warned = vi.spyOn(console, "warn").mockImplementation(() => {});
    const [first, second] = [await bootWebGpu(element(), { name: "one", device: standInDevice(), trail: new GpuTrail("one") }), await bootWebGpu(element(), { name: "two", device: standInDevice(), trail: new GpuTrail("two") })];
    const reader: unknown = Reflect.get(window, "__crushGpuCost");
    await first.dispose();
    expect(Reflect.get(window, "__crushGpuCost") === reader, "the second's reader").toBe(true);
    await second.dispose();
    warned.mockRestore();
  });
});

describe("given the WebGPU renderer whose device is lost (the counterpart of the WebGL context lost and restored)", () => {
  it("when the browser reports it, then the reason and message are warned, the renderer is marked lost so it draws nothing, and every listener hears it once", () => {
    const renderer = shaderRenderer(element());
    const listen = watchDeviceLoss(renderer);
    const heard: DeviceLoss[] = [];
    listen((loss) => heard.push(loss));
    listen((loss) => heard.push(loss));
    const warned = vi.spyOn(console, "warn").mockImplementation(() => {});
    renderer.onDeviceLost(lost("the GPU hung", "unknown"));
    expect(warned.mock.calls.map((call) => String(call[0])), "warnings").toEqual(["WebGPU device lost (unknown): the GPU hung"]);
    expect(Reflect.get(renderer, "_isDeviceLost"), "marked lost").toBe(true);
    expect(heard.map((loss) => `${loss.reason}: ${loss.message}`), "heard").toEqual(["unknown: the GPU hung", "unknown: the GPU hung"]);
    warned.mockRestore();
  });

  it("when the browser gives no reason, then the warning says so and the listener hears a null reason", () => {
    const renderer = shaderRenderer(element());
    const heard: DeviceLoss[] = [];
    watchDeviceLoss(renderer)((loss) => heard.push(loss));
    const warned = vi.spyOn(console, "warn").mockImplementation(() => {});
    renderer.onDeviceLost(lost("gone", null));
    expect(String(warned.mock.calls[0]![0]), "warning").toBe("WebGPU device lost (no reason given): gone");
    expect(heard[0]!.reason, "reason").toBeNull();
    warned.mockRestore();
  });
});
