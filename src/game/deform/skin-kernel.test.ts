import { afterEach, describe, expect, it, vi } from "vitest";
import { detSin } from "../kernel/physics-core.js";
import { assertSameNumbers } from "../vehicle/test-support.ts";

/** The wrinkle's argument (rad) stays under this, and is sampled this often. */
const ARGUMENT_MAX = 46;
const SAMPLES = 200_000;

afterEach(() => vi.restoreAllMocks());

describe("given the compiled skin as it is loaded", () => {
  it("when the sine it is handed is read over the wrinkle's arguments, then it is the JS skin's to the bit, the same in every browser", async () => {
    // The setup file has loaded the kernel of this process: a fresh copy of the module loads its own.
    vi.resetModules();
    const instantiate = vi.spyOn(WebAssembly, "instantiate");
    const { loadSkinKernelForTest } = await import("./skin-kernel.test-util.ts");
    await loadSkinKernelForTest();
    const sin = instantiate.mock.calls[0]![1]!.m!.sin as (x: number) => number;
    const at = Array.from({ length: SAMPLES }, (_, i) => ARGUMENT_MAX * ((2 * i) / SAMPLES - 1));
    assertSameNumbers(at.map((x) => sin(x)), at.map((x) => detSin(x)), "the wrinkle's sine");
  });
});
