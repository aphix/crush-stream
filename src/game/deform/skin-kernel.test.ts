import { readFileSync } from "node:fs";
import { describe, expect, it, vi } from "vitest";
import { detSin } from "../kernel/physics-core.js";
import type * as SkinKernelModule from "./skin-kernel.ts";

describe("given the compiled skin as it is loaded", () => {
  it("when its imports are read, then the sine it is handed is the JS skin's own function, the same in every browser", async () => {
    // The setup file has loaded this process's kernel, and a loaded module loads no second one: Node's loader makes another copy of the module for another query, a specifier no static import can name.
    const own = new URL("./skin-kernel.ts?own-copy", import.meta.url).href;
    const { loadSkinKernel, skinKernel } = (await import(own)) as typeof SkinKernelModule;
    expect(skinKernel(), "the copy starts with no kernel").toBeNull();
    const instantiate = vi.spyOn(WebAssembly, "instantiate");
    await loadSkinKernel(readFileSync(new URL("./skin-kernel.wasm", import.meta.url)));
    expect(skinKernel(), "the copy loaded its kernel").not.toBeNull();
    const sin: unknown = instantiate.mock.calls[0]?.[1]?.m?.sin;
    // Its identity, not its bits: V8's own sine gives the same bits, another browser's does not.
    expect(sin, "the wrinkle's sine").toBe(detSin);
  });
});
