import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { buildWorklet } from "./build-motor-worklet.mjs";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");
const read = (path) => readFileSync(join(ROOT, path), "utf8");

describe("given the engine-sound worklet shipped to the game", () => {
  it("when the worklet is built again from its sources, then the shipped file is unchanged", () => {
    expect(read("public/audio/motor-worklet.js")).toBe(buildWorklet());
  });

  it("when the worklet is read, then it carries the committed engine kernel as base64 and no other wasm", () => {
    const shipped = read("public/audio/motor-worklet.js");
    const kernel = readFileSync(join(ROOT, "kernels/engine/engine-kernel.wasm")).toString("base64");
    expect(shipped.startsWith(`const ENGINE_KERNEL_B64 = "${kernel}";`)).toBe(true);
    expect(shipped.match(/ENGINE_KERNEL_B64 =/g)).toHaveLength(1);
  });

  it("when the patched processor is read, then it keeps upstream's licence header and registers the same processor name", () => {
    const processor = read("kernels/motor/motor-processor.js");
    expect(processor).toMatch(/Copyright \(c\) 2021-2022 Antonio-R1/);
    expect(processor).toMatch(/registerProcessor\("engine-sound-processor", EngineSoundGenerator\)/);
    expect(processor).toMatch(/Modified for crash-deformer-test/);
  });
});
