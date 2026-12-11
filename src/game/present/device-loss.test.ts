import { describe, expect, it, vi } from "vitest";
import { element, stubBrowser } from "../engine/engine-headless.test-util.ts";
import type { DeviceLoss } from "./gpu-frame.ts";
import { watchDeviceLoss } from "./webgpu-boot.ts";
import { shaderRenderer } from "./wgsl-build.test-util.ts";

stubBrowser();

/** What three hands its renderer when the browser reports a lost device. */
const lost = (message: string, reason: string | null) => ({ api: "WebGPU" as const, message, reason, originalEvent: undefined });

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
