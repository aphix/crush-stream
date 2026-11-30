#!/usr/bin/env node
/**
 * Build `public/audio/motor-worklet.js`, the engine-sound worklet the game loads, and the repo commits.
 * npm run build:motor
 *
 * One file: the committed engine kernel (`kernels/engine/engine-kernel.wasm`, base64), the voice layers
 * (`kernels/motor/motor-layers.js`), then the processor (`kernels/motor/motor-processor.js`). Rebuild the kernel first
 * (`npm run build:engine`) when its Rust changed.
 */
import { readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");

/** The worklet's text for the three sources (the test builds it the same way). */
export function workletSource(kernel, layers, processor) {
  return `const ENGINE_KERNEL_B64 = "${kernel.toString("base64")}";\n${layers.replace(/^\n/, "")}${processor.replace(/^\n/, "")}`;
}

/** Builds the worklet from the files in the repo. */
export function buildWorklet() {
  const read = (path) => readFileSync(join(ROOT, path));
  return workletSource(read("kernels/engine/engine-kernel.wasm"), read("kernels/motor/motor-layers.js").toString("utf8"), read("kernels/motor/motor-processor.js").toString("utf8"));
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const out = join(ROOT, "public/audio/motor-worklet.js");
  writeFileSync(out, buildWorklet());
  console.log(`wrote ${out}`);
}
