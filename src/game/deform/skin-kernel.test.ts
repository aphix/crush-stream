import { readFileSync } from "node:fs";
import { describe, expect, it, vi } from "vitest";
import { detSin } from "../kernel/physics-core.js";
import { assertSameNumbers } from "../vehicle/test-support.ts";
import { must } from "../kernel/must.test-util.ts";
import type * as SkinKernelModule from "./skin-kernel.ts";

/** The wrinkle's argument (rad) stays under this, and is sampled this often. */
const ARGUMENT_MAX = 46;
const SAMPLES = 200_000;

describe("given the compiled skin as it is loaded", () => {
  it("when the sine it is handed is read over the wrinkle's arguments, then it is the JS skin's to the bit, the same in every browser", async () => {
    // The setup file has loaded this process's kernel, and a loaded module loads no second one: Node's loader makes another copy of the module for another query, a specifier no static import can name.
    const own = new URL("./skin-kernel.ts?own-copy", import.meta.url).href;
    const { loadSkinKernel, skinKernel } = (await import(own)) as typeof SkinKernelModule;
    expect(skinKernel(), "the copy starts with no kernel").toBeNull();
    const instantiate = vi.spyOn(WebAssembly, "instantiate");
    await loadSkinKernel(readFileSync(new URL("./skin-kernel.wasm", import.meta.url)));
    expect(skinKernel(), "the copy loaded its kernel").not.toBeNull();
    const sin: unknown = instantiate.mock.calls[0]?.[1]?.m?.sin;
    must(typeof sin === "function", "the kernel was handed no sine");
    const at = Array.from({ length: SAMPLES }, (_, i) => ARGUMENT_MAX * ((2 * i) / SAMPLES - 1));
    assertSameNumbers(at.map((x) => Number(Reflect.apply(sin as (x: number) => number, null, [x]))), at.map((x) => detSin(x)), "the wrinkle's sine");
  });
});
